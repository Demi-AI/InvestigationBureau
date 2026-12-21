// server/server.ts — 幻覺調查局本地伺服器（TypeScript 版）。
// 由 server.mjs 遷移：API 路徑、請求/回應形狀、白名單語意零改變。
// Node 24 原生 type stripping 可直接執行：node server/server.ts。
// 靜態檔策略：/api/* 走端點；其餘先取 dist/（vite 建置產物），
// 再回落 repo 根白名單（保留 /assets/** 與 /three/** 從 repo 根讀取）。

import {createServer} from 'node:http';
import type {IncomingMessage,ServerResponse} from 'node:http';
import {createReadStream} from 'node:fs';
import {stat,readFile,writeFile,unlink} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {tmpdir} from 'node:os';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {segmentFallback,hallucinateFallback,evidenceFallback,detectLang,HALLUCINATION_TYPES} from '../src/data/paper-flow.tsx';
import {HALLUCINATION_INTRO} from '../src/data/ai-hallucination.tsx';
import {toTraditional} from './simp2trad.tsx';

// 讀取 .env（不依賴外部套件；格式：KEY=VALUE，一行一個，# 開頭為註解）
async function loadEnv():Promise<void>{try{const t=await readFile(resolve(process.cwd(),'.env'),'utf8');for(const line of t.split('\n')){const m=line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/);if(m&&!(m[1]in process.env))process.env[m[1]]=m[2].replace(/^["']|["']$/g,'')}}catch{}}
await loadEnv();

const root=process.cwd(),port=Number(process.env.PORT||4277);
const distDir=resolve(root,'dist');
const endpoint=process.env.LLM_ENDPOINT||'',model=process.env.LLM_MODEL||'',apiKey=process.env.LLM_API_KEY||'';

// 啟動探測：模型目前不可用時直接開熔斷，讓第一次上傳也不必空等模型逾時；
// 探測成功則熔斷保持關閉（模型可用時照常走模型）。
(async () => {
  try {
    // 探測也要給够 token：推理型模型会把小 maxTokens 全烧在内部推理回空内容
    await chatCompletion([{ role: 'user', content: 'ping' }], { maxTokens: 512, temperature: 0, timeoutMs: 15000 });
    noteModelOk();
  } catch (e) {
    // 探測失敗不計熔斷（模型瞬時空回不該封鎖整個 server）；只記錄
    console.error('[model] startup-probe 呼叫失敗：', e instanceof Error ? e.message : e);
  }
})();

const types:Record<string,string>={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.glb':'model/gltf-binary','.txt':'text/plain','.webp':'image/webp','.png':'image/png','.ts':'text/plain','.json':'application/json; charset=utf-8','.svg':'image/svg+xml','.woff2':'font/woff2'};
const sendJson=(res:ServerResponse,code:number,obj:unknown):void=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(obj))};
const logModelIssue=(where:string,error:unknown):void=>{const msg=error&&(error as Error).message?(error as Error).message:String(error);console.error(`[model] ${where} 呼叫失敗：${msg}`)};

// 共用模型呼叫：qwen4-35b-a3b 是推理型模型，可能把 max_tokens 全部用在內部推理
// （content 回傳 null、finish_reason 為 length），因此空內容時以相同參數自動重試一次。
const MODEL_TIMEOUT_MS=25000;
async function chatCompletion(messages:{role:string;content:string}[],{maxTokens,temperature=0.7,timeoutMs=MODEL_TIMEOUT_MS}:{maxTokens?:number;temperature?:number;timeoutMs?:number}={}):Promise<string>{
  if(!endpoint||!model)throw new Error('模型服務未設定');
  const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),timeoutMs);
  try{
    for(let attempt=0;attempt<2;attempt+=1){
      const response=await fetch(endpoint.replace(/\/$/,'')+'/chat/completions',{method:'POST',headers:{'Content-Type':'application/json',...(apiKey?{Authorization:'Bearer '+apiKey}:{})},body:JSON.stringify({model,messages,max_tokens:maxTokens,temperature,stream:false}),redirect:'error',signal:controller.signal});
      if(!response.ok)throw new Error('模型服務回應失敗（HTTP '+response.status+'）');
      const data=await response.json();
      const text=data?.choices?.[0]?.message?.content;
      if(typeof text==='string'&&text.trim())return toTraditional(text.trim());
      if(attempt===0)logModelIssue('chat-completion:retry',new Error('模型回傳空內容（推理型模型可能把 token 用在內部推理），自動重試'));
    }
    throw new Error('模型回傳空內容（可能把 token 用在了內部推理）');
  }finally{clearTimeout(timer)}
}

async function readJsonBody(req:IncomingMessage,maxBytes=200000):Promise<any>{let body='';for await(const c of req){body+=c;if(body.length>maxBytes)throw new Error('body too large')}return JSON.parse(body)}

// ---- 論文幻覺核對流程（paper-flow）：端點 + Skill/reference/*.md 當 system prompt ----
// LLM 一律失敗走 fallback 模板（行為與現有端點一致）；標準答案與計分固定在
// src/data/paper-flow.tsx，模型只負責生成內容，不碰計分。

const toolCache:Record<string,string>={};
async function loadTool(name:string):Promise<string>{
  if(toolCache[name])return toolCache[name];
  const text=await readFile(resolve(root,'Skill','reference',name+'.md'),'utf8');
  if(!text.trim())throw new Error('工具提示詞檔是空的：Skill/reference/'+name+'.md');
  toolCache[name]=text;return text;
}
// 摘取守衛：每段只取前 3 句（≤350 字）當「核對摘取段」——左右兩欄比較同一段文字，
// 玩家才核得動；整段四千字的牆誰也讀不完。摘取仍是原文逐字，內容正確性不變。
function excerptSections(list:any[]):any[]{
  const HEAD=/^(【?\s*(摘要|Abstract|ABSTRACT)|[壹貳叁肆伍陸柒捌]、|前言|引言|Introduction|INTRODUCTION|方法|Method|METHODOLOGY|結論|Conclusion|CONCLUSION|參考文獻|References|REFERENCES|##|#)/;
  const excerptOf=(t:string):string=>{
    const lines=String(t||'').split('\n').map((x)=>x.trim()).filter(Boolean);
    // 跳過開頭的期刊 metadata 行（期刊名/DOI/授權/卷期）
    let i=0;
    while(i<lines.length&&/^(DOI|DOl|CC BY|Vol\.|No\.|\d{1,4}\s*[-–]\s*\d{1,4})|（[^）]*(?:June|20\d\d)[^）]*）/i.test(lines[i]))i++;
    // 找「第一部分」的起點與結束：第一個章节標題起、下一個章节標題前（完整的一個部分）
    let h1=-1,h2=-1;
    for(let k=i;k<lines.length;k++){
      if(HEAD.test(lines[k])){ if(h1<0)h1=k; else {h2=k;break;} }
    }
    if(h1>=0){
      // 頁碼／頁眉行不進摘取段
      const body=lines.slice(h1,h2>h1?h2:Math.min(lines.length,h1+40)).filter((x)=>!/^\d{1,3}$/.test(x)).join('\n');
      if(body.length<=800)return body;
      let cut=body.slice(0,800);
      const nl=cut.lastIndexOf('\n');
      if(nl>200)cut=cut.slice(0,nl);
      return cut.trim();
    }
    // 沒有章节標題：取第一段落在句末的 ~600 字
    const body=lines.slice(i).join('\n');
    if(body.length<=600)return body;
    let cut=body.slice(0,600);
    let end=-1;
    for(const ch of ['。','！','？']){const p=cut.lastIndexOf(ch);if(p>end)end=p;}
    if(end>200)cut=cut.slice(0,end+1);
    return cut.trim();
  };
  return list.map((s:any)=>({...s,originalText:excerptOf(s.originalText)}));
}

// 模型輸出的 JSON 可能夾帶說明文字或 markdown 圍欄，取最外層 {...} 寬鬆解析。
function parseJsonLoose(text:string):any{
  const t=String(text||'');
  const s=t.indexOf('{'),e=t.lastIndexOf('}');
  if(s>=0&&e>s)return JSON.parse(t.slice(s,e+1));
  return JSON.parse(t);
}
const TYPE_SET=new Set<string>(HALLUCINATION_TYPES);

// POST /api/paper-sections {text} → {title, lang, sections:[{id,index,title,originalText}]}
// 依論文實際結構切分章節（提示詞：Skill/reference/paper-reader.md）；失敗走 segmentFallback。
async function paperSections(req:IncomingMessage,res:ServerResponse):Promise<void>{
  try{
    const parsed=await readJsonBody(req,200000);
    const text=String(parsed.text||'').trim();
    if(!text){sendJson(res,400,{error:'請上傳論文內容'});return}
    // 可讀性防護：二進位垃圾（掃描檔殘留、損壞編碼）直接拒收，不送給模型
    {
      let strong=0;
      for(const ch of text){
        if(/[A-Za-z0-9\u3040-\u30ff\u4e00-\u9fff]/.test(ch))strong++;
      }
      if(strong/text.length<0.5){sendJson(res,400,{error:'內容無法判讀（可能是掃描檔或二進位檔案），請改傳純文字論文（.txt／.md）'});return}
    }
    try{
      if(modelCircuitOpen())throw new Error('circuit-open');
      const sys=await loadTool('paper-reader');
      const out=await chatCompletion([{role:'system',content:sys},{role:'user',content:'請切分以下論文：\n\n'+text.slice(0,120000)}],{maxTokens:6000,temperature:0.3,timeoutMs:60000});
      const data=parseJsonLoose(out);
      const raw=Array.isArray(data?.sections)?data.sections:[];
      let sections=raw.map((s:any,i:number)=>({id:'sec-'+(i+1),index:i+1,title:String(s?.title||'').trim()||('段落 '+(i+1)),originalText:String(s?.originalText||'')})).filter((s:any)=>s.originalText.trim());
      if(!sections.length)throw new Error('模型切分結果為空');
      console.log('[paper-sections] textLen=',text.length,'modelSections=',raw.length);
      // 切分守衛：論文很長卻只切出 1–2 段（模型偷懶）時，按段落邊界重切（最多 6 段，對應約五回合核對）
      if(sections.length<3&&text.length>6000){
        const target=6;
        const per=Math.ceil(text.length/target);
        const chunks:string[]=[];
        let rest=text;
        while(rest.length>0&&chunks.length<target){
          if(rest.length<=per){chunks.push(rest);break;}
          let cut=rest.lastIndexOf('\n',per);
          if(cut<per*0.4){const p=rest.indexOf('。',per);cut=p>=0?p:cut;}
          if(cut<=0||cut>per*1.4)cut=per;
          chunks.push(rest.slice(0,cut+1));
          rest=rest.slice(cut+1);
        }
        if(chunks.length>=3){
          sections=chunks.filter((c)=>c.trim()).map((c:any,i:number)=>({id:'sec-'+(i+1),index:i+1,title:'段落 '+(i+1),originalText:String(c).trim()}));
        }
      }
      console.log('[paper-sections] finalSections=',sections.length);
      const lang=data?.lang==='en'?'en':(data?.lang==='zh'?'zh':detectLang(text));
      noteModelOk();
      sendJson(res,200,{title:String(data?.title||'').trim()||'未命名論文',lang,sections:excerptSections(sections),source:'model'});return;
    }catch(e){logModelIssue('paper-sections',e);noteModelFail('paper-sections',e&&e.message)}
    {const fb=segmentFallback(text);console.log('[paper-sections] fallback textLen=',text.length,'sections=',fb.sections.length);sendJson(res,200,{...fb,sections:excerptSections(fb.sections),source:'fallback'});}
  }catch(e:any){if(/too large/.test(e.message))sendJson(res,413,{error:'請求過大'});else if(/JSON|Unexpected/.test(String(e)))sendJson(res,400,{error:'請求格式錯誤'});else sendJson(res,502,{error:e.message})}
}

// POST /api/paper-hallucinate {sections} → sections 加 aiText 與 hallucinationType
// （提示詞：Skill/reference/hallucinator.md）；失敗（或單段無效）走 hallucinateFallback。
async function paperHallucinate(req:IncomingMessage,res:ServerResponse):Promise<void>{
  try{
    const parsed=await readJsonBody(req,200000);
    const sections=normalizeSections(parsed.sections);
    if(!sections.list.length){sendJson(res,400,{error:'請提供章節（sections）'});return}
    const lang=sections.lang;
    let aiMap:Record<string,{aiText:string;hallucinationType:string;errors:string[]}>={};
    const origById:Record<string,string>={};
    for(const s of sections.list)origById[String(s.id)]=String(s.originalText||'').trim();
    const accept=(data:any)=>{
      for(const s of Array.isArray(data?.sections)?data.sections:[]){
        const id=String(s?.id||'');const aiText=String(s?.aiText||'').trim();
        // 模型自創的 type（如 fake_statistics）不在六鍵裡時：保留模型的 aiText/errors，type 按輪替歸位
        const rawType=String(s?.hallucinationType||'');
        const sIdx=Math.max(0,sections.list.findIndex((x:any)=>String(x.id)===id));
        const type=TYPE_SET.has(rawType)?rawType:HALLUCINATION_TYPES[sIdx%HALLUCINATION_TYPES.length];
        // 拒收「照抄原文」：右欄必須是埋了幻覺的另一份報告，不能跟左欄一樣
        const errs=Array.isArray(s?.errors)?s.errors.map((x:any)=>String(x||'').trim()).filter(Boolean):[];
        if(id&&aiText&&aiText!==origById[id]&&TYPE_SET.has(type))aiMap[id]={aiText,hallucinationType:type,errors:errs};
      }
    };
    const hKey=createHash('sha256').update(JSON.stringify({lang,secs:sections.list.map((s:any)=>[s.id,s.originalText])})).digest('hex');
    const hHit=respCache.get(hKey);
    if(hHit){sendJson(res,200,hHit);return}
    try{
      if(modelCircuitOpen())throw new Error('circuit-open');
      // 改寫依據：前導教材「什麼是 AI 幻覺」（定義＋類型），讓模型用教材的框架與口吻改寫
      const teachRef=[
        '## 改寫依據（前導教材：什麼是 AI 幻覺）',
        '定義：'+HALLUCINATION_INTRO.definition,
        '說明：'+HALLUCINATION_INTRO.shortExplanation,
        '幻覺類型：'+HALLUCINATION_INTRO.types.map((t:any)=>t.name+'（'+t.example+'）').join('；'),
        '改寫要求：用教材般簡單明瞭的口吻改寫摘取段；每段嵌入 2–3 處幻覺（對應上述類型），措辭呼應教材用詞；並回傳 errors＝你埋入的幻覺敘述原文陣列。',
      ].join('\n');
      const sys=await loadTool('hallucinator')+'\n\n'+teachRef;
      // 逐段並行生成（並發 3）：單呼叫整批產出輸出 token 過大、推理模型耗數分鐘；
      // 並行後总時間≈最慢一波，且單段失敗只影響該段（走 fallback），不再整批重送。
      let hFails=0;
      let hIdx=0;
      const hWorker=async():Promise<void>=>{
        while(hIdx<sections.list.length){
          const s:any=sections.list[hIdx++];
          try{
            // maxTokens 要夠推理型模型「先想完再寫」：2000 會把 token 吃光回空內容
            const out=await chatCompletion([{role:'system',content:sys},{role:'user',content:JSON.stringify({lang,section:{id:s.id,index:s.index,title:s.title,originalText:s.originalText}})}],{maxTokens:6000,temperature:0.9,timeoutMs:60000});
            accept(parseJsonLoose(out));
          }catch(e){hFails++;logModelIssue('paper-hallucinate#'+s.id,e)}
        }
      };
      await Promise.all(Array.from({length:Math.min(3,sections.list.length)},()=>hWorker()));
      if(hFails===0)noteModelOk();else noteModelFail('paper-hallucinate','partial fails='+hFails);
    }catch(e){logModelIssue('paper-hallucinate',e);noteModelFail('paper-hallucinate',e&&e.message)}
    // 缺漏或無效的段落個別補 fallback；整份失敗時 aiMap 為空、全部走 fallback。
    const fb=hallucinateFallback(sections.list.map(({id,originalText})=>({id,originalText})),lang);
    const out=sections.list.map((s:any)=>{
      const hit=aiMap[s.id]||fb[s.id];
      return {...s,aiText:hit.aiText,hallucinationType:hit.hallucinationType,errors:Array.isArray((hit as any).errors)?(hit as any).errors:[]};
    });
    const allModel=sections.list.every((s:any)=>aiMap[s.id]);
    const hPayload={lang,sections:out,source:allModel?'model':'fallback'};
    respCache.set(hKey,hPayload);
    sendJson(res,200,hPayload);
  }catch(e:any){if(/too large/.test(e.message))sendJson(res,413,{error:'請求過大'});else if(/JSON|Unexpected/.test(String(e)))sendJson(res,400,{error:'請求格式錯誤'});else sendJson(res,502,{error:e.message})}
}

// POST /api/paper-evidence {sections} → sections 加 evidence
// （提示詞：Skill/reference/evidence-maker.md）；失敗（或單段無效）走 evidenceFallback。
async function paperEvidence(req:IncomingMessage,res:ServerResponse):Promise<void>{
  try{
    const parsed=await readJsonBody(req,200000);
    const sections=normalizeSections(parsed.sections,true);
    if(!sections.list.length){sendJson(res,400,{error:'請提供章節（sections）'});return}
    const lang=sections.lang;
    const eKey=createHash('sha256').update(JSON.stringify({lang,secs:sections.list.map((s:any)=>[s.id,s.aiText||'',s.hallucinationType||''])})).digest('hex');
    const eHit=respCache.get(eKey);
    if(eHit){sendJson(res,200,eHit);return}
    let evMap:Record<string,{question:string;options:any[];explain:string}>={};
    try{
      if(modelCircuitOpen())throw new Error('circuit-open');
      const sys=await loadTool('evidence-maker');
      const out=await chatCompletion([{role:'system',content:sys},{role:'user',content:JSON.stringify({lang,sections:sections.list})}],{maxTokens:5000,temperature:0.5,timeoutMs:45000});
      const data=parseJsonLoose(out);
      for(const s of Array.isArray(data?.evidences)?data.evidences:[]){
        const id=String(s?.sectionId||'');const question=String(s?.question||'').trim();const explain=String(s?.explain||'').trim();
        const options=Array.isArray(s?.options)?s.options.filter((o:any)=>o&&String(o.text||'').trim()).map((o:any,i:number)=>({id:String(o.id||'opt-'+(i+1)),text:String(o.text).trim(),correct:o.correct===true||o.correct==='true'})):[];
        // 恰好 4 個選項、恰好 1 個 correct 才收；否則這段改走 fallback。
        if(id&&question&&explain&&options.length===4&&options.filter(o=>o.correct).length===1)evMap[id]={question,options,explain};
      }
    }catch(e){logModelIssue('paper-evidence',e);noteModelFail('paper-evidence',e&&e.message)}
    const fb=evidenceFallback(sections.list.map((s:any)=>({id:s.id,hallucinationType:s.hallucinationType||'',aiText:s.aiText||'',originalText:s.originalText||'',errors:Array.isArray(s.errors)?s.errors:[]})),lang);
    const out=sections.list.map((s:any)=>({...s,evidence:evMap[s.id]||fb[s.id]}));
    const allModel=sections.list.every((s:any)=>evMap[s.id]);
    const ePayload={lang,sections:out,source:allModel?'model':'fallback'};
    respCache.set(eKey,ePayload);
    sendJson(res,200,ePayload);
  }catch(e:any){if(/too large/.test(e.message))sendJson(res,413,{error:'請求過大'});else if(/JSON|Unexpected/.test(String(e)))sendJson(res,400,{error:'請求格式錯誤'});else sendJson(res,502,{error:e.message})}
}

// POST /api/interview-wrong {paperTitle, wrongItems, speaker, history} → 圓桌追問一輪
// （提示詞：Skill/reference/interviewer.md）；LLM 失敗時走本地備援追問（從 wrongItems 取第一段）。
async function interviewWrong(req:IncomingMessage,res:ServerResponse):Promise<void>{
  try{
    const parsed=await readJsonBody(req,200000);
    const paperTitle=String(parsed.paperTitle||'').trim()||'這篇論文';
    const wrongItems=Array.isArray(parsed.wrongItems)?parsed.wrongItems.slice(0,20):[];
    const speaker=['instructor','teacher','archivist'].includes(String(parsed.speaker))?String(parsed.speaker):'instructor';
    const history=Array.isArray(parsed.history)?parsed.history.slice(-20):[];
    const askedIds=new Set(history.map((h:any)=>String(h&&h.sectionId||'')).filter(Boolean));
    const pending=wrongItems.filter((w:any)=>w&&String(w.sectionId||'')&&!askedIds.has(String(w.sectionId||'')));
    // 全部問完 → 收尾祝賀
    if(!wrongItems.length||!pending.length){
      sendJson(res,200,{speaker,question:`過關了。《${paperTitle}》沒能騙過你——恭喜你自己讀完了一篇論文。`,retryOptions:[],correctOptionId:'',done:true,source:'fallback'});
      return;
    }
    const target=pending[0];
    // 錯題摘要（工具四 wrong-summarizer）：先整理本輪錯題脈絡，供追問主持員引用
    let wrongSummary='';
    if(pending.length){
      const key=JSON.stringify(pending);
      wrongSummary=summaryCache.get(key)||'';
      if(!wrongSummary){
        try{
          if(modelCircuitOpen())throw new Error('circuit-open');
          const sysSum=await loadTool('wrong-summarizer');
          wrongSummary=await chatCompletion([{role:'system',content:sysSum},{role:'user',content:JSON.stringify({paperTitle,wrongItems:pending})}],{maxTokens:800,temperature:0.3,timeoutMs:30000});
          if(wrongSummary.trim())summaryCache.set(key,wrongSummary.trim());
        }catch(e){logModelIssue('wrong-summarizer',e);noteModelFail('wrong-summarizer',e&&e.message)}
      }
    }
    try{
      if(modelCircuitOpen())throw new Error('circuit-open');
      const sys=await loadTool('interviewer');
      const out=await chatCompletion([{role:'system',content:sys},{role:'user',content:JSON.stringify({paperTitle,wrongItems,speaker,history,wrongSummary})}],{maxTokens:1200,temperature:0.6,timeoutMs:30000});
      const data=parseJsonLoose(out);
      const question=toTraditional(String(data?.question||'').trim());
      const retryOptions=Array.isArray(data?.retryOptions)?data.retryOptions.filter((o:any)=>o&&String(o.text||'').trim()).map((o:any,i:number)=>({id:String(o.id||'r'+(i+1)),text:toTraditional(String(o.text).trim())})):[];
      const correctOptionId=String(data?.correctOptionId||'');
      if(question&&retryOptions.length>=2&&retryOptions.some((o:any)=>o.id===correctOptionId)){
        sendJson(res,200,{speaker,question,retryOptions,correctOptionId,done:data?.done===true,sectionId:String(target.sectionId||''),source:'model'});
        return;
      }
    }catch(e){logModelIssue('interview-wrong',e);noteModelFail('interview-wrong',e&&e.message)}
    // 本地備援：用 wrongItems 第一段組一個追問
    const missedTxt=Array.isArray(target.missedTexts)?target.missedTexts.join('、'):'';
    const extraTxt=Array.isArray(target.extraTexts)?target.extraTexts.join('、'):'';
    const correctTxt=Array.isArray(target.correctTexts)?target.correctTexts.join('、'):'';
    const q=`你在「${String(target.title||'')}」那段漏選了「${missedTxt||'沒有'}」、誤選了「${extraTxt||'沒有'}」——回到原文與 AI 報告，把報告裡所有與原文不符的敘述都勾出來。`;
    const opts=[{id:'r1',text:correctTxt||'正確判讀'}];
    sendJson(res,200,{speaker,question:q,retryOptions:opts,correctOptionId:'r2',done:false,sectionId:String(target.sectionId||''),source:'fallback'});
  }catch(e:any){if(/too large/.test(e.message))sendJson(res,413,{error:'請求過大'});else if(/JSON|Unexpected/.test(String(e)))sendJson(res,400,{error:'請求格式錯誤'});else sendJson(res,502,{error:e.message})}
}

// ---- 模型健康熔斷 ----
// 模型不穩時（hang／回空內容／格式錯），每個端點都要空等 20–35 秒才落 fallback。
// 任何一次失敗 → 斷路 120 秒直接走 fallback（同一個上傳的後續端點也省掉空等）；期間任何一次成功即重置（自動探測恢復）。
// 內容正確性不受影響：fallback 模板的產出本來就經過驗證。
let modelFailStreak=0;
let modelDownUntil=0;
function modelCircuitOpen():boolean{return Date.now()<modelDownUntil}
function noteModelOk():void{modelFailStreak=0}
function noteModelFail(tag:string,msg?:string):void{
  if(/circuit/.test(String(msg||'')))return;
  modelFailStreak++;
  // 連續 2 次失敗才斷路 60s：單次空回只讓該端點走 fallback，不封鎖整個 server
  if(modelFailStreak>=2)modelDownUntil=Date.now()+60000;
}

// ---- 端到端回應快取（同一份輸入秒回，穩定不受模型狀態影響）----
const respCache=new Map<string,any>();

// ---- macOS Vision OCR（server/ocr-pdf.swift）----
// 文字層損壞的 PDF（CID 字型缺 ToUnicode、pdf.js 抽不出中文）改用 OCR：
// 把頁面轉點陣圖後以 VNRecognizeTextRequest 辨認繁中與英文。

// 錯題摘要快取（key=錯題清單 JSON）：同一輪訪談不重複呼叫 wrong-summarizer
const summaryCache=new Map<string,string>();
// OCR 結果快取（key=PDF sha256）：同一份檔案重複上傳時秒回，內容完全相同
const ocrCache=new Map<string,string>();

const OCR_BIN=resolve(root,'server','.ocr-pdf-bin');
const OCR_SRC=resolve(root,'server','ocr-pdf.swift');
let ocrBinReady=false;
let ocrCompiling=false;

/** 跑一個指令並收集 stdout（逾時自動終止）。 */
function runCmd(cmd:string,args:string[],timeoutMs=150000):Promise<string>{
  return new Promise((resolveP)=>{
    const p=spawn(cmd,args,{stdio:['ignore','pipe','pipe']});
    let out='';
    const timer=setTimeout(()=>{try{p.kill('SIGKILL')}catch{}},timeoutMs);
    p.stdout?.on('data',(d:Buffer)=>{out+=d.toString('utf8')});
    p.on('exit',()=>{clearTimeout(timer);resolveP(out)});
    p.on('error',()=>{clearTimeout(timer);resolveP('')});
  });
}

/** 確保 OCR 二進位存在（背景編譯一次；失敗時端點改走 swift 腳本模式）。 */
async function ensureOcrBin():Promise<void>{
  if(ocrBinReady||ocrCompiling)return;
  try{await stat(OCR_BIN);ocrBinReady=true;return}catch{}
  ocrCompiling=true;
  try{
    await runCmd('swiftc',[OCR_SRC,'-o',OCR_BIN],120000);
    try{await stat(OCR_BIN);ocrBinReady=true}catch{}
  }finally{ocrCompiling=false}
}

// POST /api/pdf-ocr {data: base64, maxPages?} → {text, source:'ocr'}
async function pdfOcr(req:IncomingMessage,res:ServerResponse):Promise<void>{
  try{
    const parsed=await readJsonBody(req,40*1024*1024);
    const b64=String(parsed.data||'');
    console.log('[pdf-ocr] bodyKB=',Math.round(b64.length/1024));
    if(!b64){sendJson(res,400,{error:'缺少 PDF 內容'});return}
    const buf=Buffer.from(b64,'base64');
    if(!buf.length){sendJson(res,400,{error:'PDF 內容無法解析'});return}
    const maxPages=Math.min(Number(parsed.maxPages)||25,40);
    // 快取：同一份 PDF＋同一頁數讀過就秒回——demo 重複上傳不用等 OCR；內容零損失
    const hash=createHash('sha256').update(buf).update('|'+maxPages).digest('hex');
    const cached=ocrCache.get(hash);
    if(cached){sendJson(res,200,{text:cached,source:'ocr-cache'});return}
    const tmp=resolve(tmpdir(),`ib-ocr-${Date.now()}.pdf`);
    await writeFile(tmp,buf);
    let text='';
    await ensureOcrBin();
    if(ocrBinReady)text=await runCmd(OCR_BIN,[tmp,String(maxPages)]);
    if(!text.trim())text=await runCmd('swift',[OCR_SRC,tmp,String(maxPages)]);
    try{await unlink(tmp)}catch{}
    if(!text.trim()){console.log('[pdf-ocr] EMPTY text, binReady=',ocrBinReady);sendJson(res,502,{error:'OCR 讀取失敗（請確認 macOS Vision 可用）'});return}
    if(ocrCache.size>=5)ocrCache.clear();
    ocrCache.set(hash,text.trim());
    console.log('[pdf-ocr] ok textLen=',text.length);
    sendJson(res,200,{text:text.trim(),source:'ocr'});
  }catch(e:any){
    console.log('[pdf-ocr] ERROR:',String(e&&e.message));
    if(/too large/.test(String(e.message)))sendJson(res,413,{error:'請求過大'});
    else sendJson(res,502,{error:e.message});
  }
}

// 驗證前端送來的 sections：抓出 id/originalText，並推定 lang。withEvidence=true 時
// 一併保留 hallucinationType（供 /api/paper-evidence 的 fallback 使用）。
function normalizeSections(raw:any,withEvidence=false):{lang:'zh'|'en';list:any[]}{
  const list=(Array.isArray(raw)?raw:[]).filter((s:any)=>s&&(String(s.originalText||'').trim()||String(s.title||'').trim())).map((s:any,i:number)=>{
    const base:any={id:String(s.id||'sec-'+(i+1)),index:Number(s.index)||i+1,title:String(s.title||'').trim()||('段落 '+(i+1)),originalText:String(s.originalText||'')};
    if(withEvidence){base.hallucinationType=TYPE_SET.has(String(s.hallucinationType))?String(s.hallucinationType):'';base.aiText=String(s.aiText||'');base.errors=Array.isArray(s.errors)?s.errors.map((x:any)=>String(x||'')):[];}
    else{base.aiText='';base.hallucinationType=''}
    return base;
  });
  const lang=detectLang(list.map((s:any)=>s.title+s.originalText).join('\n'));
  return {lang,list};
}

// 靜態檔送出：命中檔案後依附檔名給 Content-Type 並串流回應
async function sendFile(req:IncomingMessage,res:ServerResponse,file:string):Promise<void>{
  const info=await stat(file);
  if(!info.isFile())throw new Error('not a file'); // 目錄或特殊檔不送出
  res.writeHead(200,{'Content-Type':types[extname(file)]||'application/octet-stream','Content-Length':info.size,'Cache-Control':'no-store'});
  if(req.method==='HEAD')res.end();else createReadStream(file).pipe(res);
}

// repo 根白名單（沿自 server.mjs 的語意，作為 dist/ 未命中時的 fallback）
function isWhitelisted(p:string):boolean{
  return /^\/(index\.html|style\.css|scene3d\.js|scene3d\.css)$/.test(p)
    ||/^\/assets\/(mentor\.glb|Rocketbox-LICENSE\.txt|manifest\.js)$/.test(p)
    ||/^\/assets\/(scenes|characters)\/[a-zA-Z0-9_.-]+\.(webp|png)$/.test(p)
    ||/^\/three\/(build|examples\/jsm)\/[a-zA-Z0-9_./-]+\.js$/.test(p);
}

// 靜態檔解析：先 dist/（vite 建置產物，含 dist/assets 抄來的圖檔），
// 再回落 repo 根白名單（/three/** 維持從 node_modules 讀取的原始行為）。
async function serveStatic(req:IncomingMessage,res:ServerResponse,p:string):Promise<void>{
  if(!p.includes('..')){
    const distFile=resolve(distDir,'.'+p);
    try{await sendFile(req,res,distFile);return}catch{}
  }
  if(!isWhitelisted(p)){res.writeHead(404).end();return}
  try{await sendFile(req,res,resolve(root,p.startsWith('/three/')?'node_modules'+p:'.'+p))}
  catch{res.writeHead(404).end()}
}

createServer(async(req:IncomingMessage,res:ServerResponse)=>{try{const host=req.headers.host;if(![`127.0.0.1:${port}`,`localhost:${port}`].includes(host)){res.writeHead(403).end();return}let p=new URL(req.url||'/','http://'+host).pathname;if(p==='/')p='/index.html';
if(p.startsWith('/api/')){
// POST /api/interview-ask {paperTitle, speaker, question, context, history} → 玩家自由提問，NPC 角色口吻回答
async function interviewAsk(req:IncomingMessage,res:ServerResponse):Promise<void>{
  try{
    const parsed=await readJsonBody(req,200000);
    const question=String(parsed.question||'').trim().slice(0,300);
    if(!question){sendJson(res,400,{error:'請輸入問題'});return}
    const speaker=['instructor','teacher','archivist'].includes(String(parsed.speaker))?String(parsed.speaker):'instructor';
    const speakerName:Record<string,string>={instructor:'鑑識教官',teacher:'指導教授',archivist:'檔案管理員'};
    const ctx:any=parsed.context||{};
    const history=Array.isArray(parsed.history)?parsed.history.slice(-6):[];
    let answer='';let modelAnswered=false;
    try{
      if(modelCircuitOpen())throw new Error('circuit-open');
      const sys=await loadTool('interviewer')+'\n\n## 自由提問模式\n玩家會自己打字提問（例如「為什麼 opt-3 是錯的？」）。用你角色的口吻回答：先用一句話回應他的問題，再指出他判讀錯在哪，最後給正確答案的依據。\n硬規則：(1) **只回一段純文字回答，不要回 JSON、不要加 code fence**；(2) 只用繁體中文，嚴禁簡體字；(3) 必須對照 context 的 originalText（原文摘取段），引用其中至少一句關鍵敘述來解釋判讀依據；(4) 120 字內；(5) 不要說自己是 AI。';
      const user=JSON.stringify({paperTitle:String(parsed.paperTitle||'這篇論文'),speaker:speakerName[speaker],question,context:ctx,history});
      const out=await chatCompletion([{role:'system',content:sys},{role:'user',content:user}],{maxTokens:1500,temperature:0.7,timeoutMs:45000});
      // 模型可能依 interviewer 契約回 JSON：取 question 欄；否則取純文字
      let po:any=null;
      try{po=parseJsonLoose(out);}catch{po=null}
      const raw=(po&&typeof po==='object'&&typeof (po as any).question==='string')?String((po as any).question):String(out||'');
      answer=toTraditional(raw.replace(/```[a-z]*\n?/g,'').replace(/```$/g,'').trim());
      if(!answer)throw new Error('empty content');
      modelAnswered=true;
      noteModelOk();
    }catch(e){logModelIssue('interview-ask',e);noteModelFail('interview-ask',e&&e.message)}
    if(!modelAnswered){
      const correct=(Array.isArray(ctx.correctTexts)?ctx.correctTexts:[]).join('；')||'見原文摘取段';
      const orig=(typeof ctx.originalText==='string'?ctx.originalText:'').slice(0,60);
      answer=toTraditional(`${speakerName[speaker]}：「這個問題問得好。這一段你漏選或誤選了——正確做法是把報告裡所有與原文不符的敘述都勾出來。對照原文：「${orig||correct}」……其餘判讀以此為準。還有哪裡不清楚，隨時再問。」`);
    }
    sendJson(res,200,{answer,source:modelAnswered?'model':'fallback'});
  }catch(e:any){if(/too large/.test(e.message))sendJson(res,413,{error:'請求過大'});else if(/JSON|Unexpected/.test(String(e)))sendJson(res,400,{error:'請求格式錯誤'});else sendJson(res,502,{error:e.message})}
}

if(p==='/api/interview-wrong'){if(req.method!=='POST'){res.writeHead(405).end();return}await interviewWrong(req,res);return}
if(p==='/api/interview-ask'){if(req.method!=='POST'){res.writeHead(405).end();return}await interviewAsk(req,res);return}
if(p==='/api/pdf-ocr'){if(req.method!=='POST'){res.writeHead(405).end();return}await pdfOcr(req,res);return}
if(p==='/api/paper-sections'){if(req.method!=='POST'){res.writeHead(405).end();return}await paperSections(req,res);return}
if(p==='/api/paper-hallucinate'){if(req.method!=='POST'){res.writeHead(405).end();return}await paperHallucinate(req,res);return}
if(p==='/api/paper-evidence'){if(req.method!=='POST'){res.writeHead(405).end();return}await paperEvidence(req,res);return}
res.writeHead(404).end();return}
await serveStatic(req,res,p)}catch{res.writeHead(404).end()}}).listen(port,'127.0.0.1',()=>console.log(`http://127.0.0.1:${port}`));

// （開機暖機請求已移除：maxTokens 太小會被推理型模型吃光回空內容，反而污染熔斷器）