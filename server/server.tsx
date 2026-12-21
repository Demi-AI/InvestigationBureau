// server/server.ts — 幻覺調查局本地伺服器（TypeScript 版）。
// 由 server.mjs 遷移：API 路徑、請求/回應形狀、白名單語意零改變。
// Node 24 原生 type stripping 可直接執行：node server/server.ts。
// 靜態檔策略：/api/* 走端點；其餘先取 dist/（vite 建置產物），
// 再回落 repo 根白名單（保留 /assets/** 與 /three/** 從 repo 根讀取）。

import {createServer} from 'node:http';
import type {IncomingMessage,ServerResponse} from 'node:http';
import {createReadStream} from 'node:fs';
import {stat,readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {INTERVIEW_ORDER,INTERVIEW_CHARACTERS,buildCaseContext,toTraditional} from '../src/data/interview-data.tsx';
import {segmentFallback,hallucinateFallback,evidenceFallback,detectLang,HALLUCINATION_TYPES} from '../src/data/paper-flow.tsx';

// 讀取 .env（不依賴外部套件；格式：KEY=VALUE，一行一個，# 開頭為註解）
async function loadEnv():Promise<void>{try{const t=await readFile(resolve(process.cwd(),'.env'),'utf8');for(const line of t.split('\n')){const m=line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/);if(m&&!(m[1]in process.env))process.env[m[1]]=m[2].replace(/^["']|["']$/g,'')}}catch{}}
await loadEnv();

const root=process.cwd(),port=Number(process.env.PORT||4277);
const distDir=resolve(root,'dist');
const endpoint=process.env.LLM_ENDPOINT||'',model=process.env.LLM_MODEL||'',apiKey=process.env.LLM_API_KEY||'';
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

// 通用聊天代理（保留給教官追問等使用）：POST /api/chat
async function proxyChat(req:IncomingMessage,res:ServerResponse):Promise<void>{
  try{
    const parsed=await readJsonBody(req);
    const messages=Array.isArray(parsed.messages)?parsed.messages.slice(-12):[];
    const text=await chatCompletion(messages,{maxTokens:Math.min(parsed.max_tokens||1200,2400),temperature:typeof parsed.temperature==='number'?parsed.temperature:0.7});
    sendJson(res,200,{choices:[{message:{content:text}}],source:'model'});
  }catch(e:any){if(/too large/.test(e.message))sendJson(res,413,{error:'請求過大'});else{logModelIssue('chat',e);sendJson(res,502,{error:e.message})}}
}

// 四人圓桌訪談：POST /api/interview-round {question, level, history:[{npc,text}]}
// 四位角色依序生成、承接已公開發言；單一角色失敗時該角色走腳本備援並標記 fallback。
async function interviewRound(req:IncomingMessage,res:ServerResponse):Promise<void>{
  try{
    const parsed=await readJsonBody(req,20000);
    const question=String(parsed.question||'').trim().slice(0,500);
    if(!question){sendJson(res,400,{error:'請輸入問題'});return}
    const level=Number(parsed.level)===1?1:0;
    const history=Array.isArray(parsed.history)?parsed.history.slice(-40).filter(h=>h&&INTERVIEW_CHARACTERS[h.npc]&&typeof h.text==='string').map(h=>({npc:h.npc,text:h.text.slice(0,600)})):[];
    const caseCtx=buildCaseContext(level);
    const results:any[]=[];
    let publicThread=history.map(h=>`${INTERVIEW_CHARACTERS[h.npc].name}：${h.text}`).join('\n');
    for(const npcId of INTERVIEW_ORDER){
      const npc=INTERVIEW_CHARACTERS[npcId];
      const facts=(npc.knownFacts[level]||[]).map(f=>'- '+f).join('\n');
      const messages=[
        {role:'system',content:`${npc.persona}\n\n案件脈絡：${caseCtx}\n\n你在此案件中可引用的事實（只能使用這些，超出範圍要表明不知道）：\n${facts}\n\n輸出規則：繁體中文、兩到四句、不稱呼自己「AI」、不給最終結論、不捏造數字。`},
        ...(publicThread?[{role:'user',content:'以下是訪談中其他人已公開的說法，你可以承接：\n'+publicThread},{role:'assistant',content:'（明白了，我會依脈絡接話。）'}]:[]),
        {role:'user',content:'調查員問：'+question},
      ];
      let reply,source='model';
      try{reply=await chatCompletion(messages,{maxTokens:1600})}
      catch(e){logModelIssue('interview-round:'+npcId,e);const rules=npc.fallback.rules||[];const hit=rules.find(r=>(r.keywords||[]).some(k=>question.includes(k)));const pool=hit?r0(hit):npc.fallback.default;reply=pool[results.length%pool.length];source='fallback'}
      results.push({npc:npcId,name:npc.name,role:npc.role,avatar:npc.avatar,text:reply,source});
      publicThread+=`\n${npc.name}：${reply}`;
    }
    sendJson(res,200,{question,replies:results});
  }catch(e:any){if(/JSON|Unexpected/.test(String(e)))sendJson(res,400,{error:'請求格式錯誤'});else sendJson(res,502,{error:e.message})}
  function r0(hit:{replies?:string[]}):string[]{return hit.replies}
}

// AI 報告模擬 Lab：POST /api/report-generate {topic, level}（僅供展示，不進證據板、不影響計分）
async function reportGenerate(req:IncomingMessage,res:ServerResponse):Promise<void>{
  try{
    const parsed=await readJsonBody(req,20000);
    const topic=String(parsed.topic||'').trim().slice(0,200);
    if(!topic){sendJson(res,400,{error:'請輸入主題'});return}
    const level=Number(parsed.level)===1?1:0;
    const caseCtx=buildCaseContext(level);
    const messages=[
      {role:'system',content:'你是《幻覺調查局》的「AI 報告模擬器」，用來教學展示：生成一份「看似有據、但可能暗藏幻覺」的短篇評估報告。規則：繁體中文；150-250 字；至少三項主張，其中至少一項引用看似真實但無法核實的來源、一項把有限資料過度推論；可混入一項正確的主張；不要使用案件一的原始數字以外的新統計數字；文末不加任何標記。輸出報告正文，不要標題以外的解釋。'},
      {role:'user',content:`主題：${topic}\n參考案件脈絡（僅供風格參考）：${caseCtx}`},
    ];
    let text,source='model';
    try{text=await chatCompletion(messages,{maxTokens:2400,temperature:0.9,timeoutMs:60000})}
    catch(e){logModelIssue('report-generate',e);text=buildTemplateReport(topic)}
    if(text===buildTemplateReport(topic))source='fallback';
    sendJson(res,200,{topic,text:text.slice(0,1200),source});
  }catch(e:any){sendJson(res,502,{error:e.message})}
}

function buildTemplateReport(topic:string):string{
  return `根據本校試辦資料整理（主題：${topic}）：使用新系統後， 學生反映學習意願明顯提升，多份問卷顯示滿意度超過八成。國內已有《智慧學習白皮書》等研究證實類似做法普遍受到師生歡迎。綜合上述結果，建議本校盡快全面採用，以掌握先機。本報告由 AI 自動整理，內容供參，採用前請自行查證。`;
}

// ---- 論文幻覺核對流程（paper-flow）：三個端點 + tools/*.md 當 system prompt ----
// LLM 一律失敗走 fallback 模板（行為與現有端點一致）；標準答案與計分固定在
// src/data/paper-flow.tsx，模型只負責生成內容，不碰計分。

const toolCache:Record<string,string>={};
async function loadTool(name:string):Promise<string>{
  if(toolCache[name])return toolCache[name];
  const text=await readFile(resolve(root,'tools',name+'.md'),'utf8');
  if(!text.trim())throw new Error('工具提示詞檔是空的：tools/'+name+'.md');
  toolCache[name]=text;return text;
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
// 依論文實際結構切分章節（提示詞：tools/paper-reader.md）；失敗走 segmentFallback。
async function paperSections(req:IncomingMessage,res:ServerResponse):Promise<void>{
  try{
    const parsed=await readJsonBody(req,200000);
    const text=String(parsed.text||'').trim();
    if(!text){sendJson(res,400,{error:'請上傳論文內容'});return}
    try{
      const sys=await loadTool('paper-reader');
      const out=await chatCompletion([{role:'system',content:sys},{role:'user',content:'請切分以下論文：\n\n'+text.slice(0,120000)}],{maxTokens:3000,temperature:0.3,timeoutMs:60000});
      const data=parseJsonLoose(out);
      const raw=Array.isArray(data?.sections)?data.sections:[];
      const sections=raw.map((s:any,i:number)=>({id:'sec-'+(i+1),index:i+1,title:String(s?.title||'').trim()||('段落 '+(i+1)),originalText:String(s?.originalText||'')})).filter((s:any)=>s.originalText.trim());
      if(!sections.length)throw new Error('模型切分結果為空');
      const lang=data?.lang==='en'?'en':(data?.lang==='zh'?'zh':detectLang(text));
      sendJson(res,200,{title:String(data?.title||'').trim()||'未命名論文',lang,sections,source:'model'});return;
    }catch(e){logModelIssue('paper-sections',e)}
    sendJson(res,200,{...segmentFallback(text),source:'fallback'});
  }catch(e:any){if(/too large/.test(e.message))sendJson(res,413,{error:'請求過大'});else if(/JSON|Unexpected/.test(String(e)))sendJson(res,400,{error:'請求格式錯誤'});else sendJson(res,502,{error:e.message})}
}

// POST /api/paper-hallucinate {sections} → sections 加 aiText 與 hallucinationType
// （提示詞：tools/hallucinator.md）；失敗（或單段無效）走 hallucinateFallback。
async function paperHallucinate(req:IncomingMessage,res:ServerResponse):Promise<void>{
  try{
    const parsed=await readJsonBody(req,200000);
    const sections=normalizeSections(parsed.sections);
    if(!sections.list.length){sendJson(res,400,{error:'請提供章節（sections）'});return}
    const lang=sections.lang;
    let aiMap:Record<string,{aiText:string;hallucinationType:string}>={};
    try{
      const sys=await loadTool('hallucinator');
      const out=await chatCompletion([{role:'system',content:sys},{role:'user',content:JSON.stringify({lang,sections:sections.list.map(({id,index,title,originalText})=>({id,index,title,originalText}))})}],{maxTokens:3000,temperature:0.9,timeoutMs:60000});
      const data=parseJsonLoose(out);
      for(const s of Array.isArray(data?.sections)?data.sections:[]){
        const id=String(s?.id||'');const aiText=String(s?.aiText||'').trim();const type=String(s?.hallucinationType||'');
        if(id&&aiText&&TYPE_SET.has(type))aiMap[id]={aiText,hallucinationType:type};
      }
    }catch(e){logModelIssue('paper-hallucinate',e)}
    // 缺漏或無效的段落個別補 fallback；整份失敗時 aiMap 為空、全部走 fallback。
    const fb=hallucinateFallback(sections.list.map(({id,originalText})=>({id,originalText})),lang);
    const out=sections.list.map((s:any)=>{
      const hit=aiMap[s.id]||fb[s.id];
      return {...s,aiText:hit.aiText,hallucinationType:hit.hallucinationType};
    });
    const allModel=sections.list.every((s:any)=>aiMap[s.id]);
    sendJson(res,200,{lang,sections:out,source:allModel?'model':'fallback'});
  }catch(e:any){if(/too large/.test(e.message))sendJson(res,413,{error:'請求過大'});else if(/JSON|Unexpected/.test(String(e)))sendJson(res,400,{error:'請求格式錯誤'});else sendJson(res,502,{error:e.message})}
}

// POST /api/paper-evidence {sections} → sections 加 evidence
// （提示詞：tools/evidence-maker.md）；失敗（或單段無效）走 evidenceFallback。
async function paperEvidence(req:IncomingMessage,res:ServerResponse):Promise<void>{
  try{
    const parsed=await readJsonBody(req,200000);
    const sections=normalizeSections(parsed.sections,true);
    if(!sections.list.length){sendJson(res,400,{error:'請提供章節（sections）'});return}
    const lang=sections.lang;
    let evMap:Record<string,{question:string;options:any[];explain:string}>={};
    try{
      const sys=await loadTool('evidence-maker');
      const out=await chatCompletion([{role:'system',content:sys},{role:'user',content:JSON.stringify({lang,sections:sections.list})}],{maxTokens:3000,temperature:0.5,timeoutMs:60000});
      const data=parseJsonLoose(out);
      for(const s of Array.isArray(data?.evidences)?data.evidences:[]){
        const id=String(s?.sectionId||'');const question=String(s?.question||'').trim();const explain=String(s?.explain||'').trim();
        const options=Array.isArray(s?.options)?s.options.filter((o:any)=>o&&String(o.text||'').trim()).map((o:any,i:number)=>({id:String(o.id||'opt-'+(i+1)),text:String(o.text).trim(),correct:o.correct===true||o.correct==='true'})):[];
        // 恰好 4 個選項、恰好 1 個 correct 才收；否則這段改走 fallback。
        if(id&&question&&explain&&options.length===4&&options.filter(o=>o.correct).length===1)evMap[id]={question,options,explain};
      }
    }catch(e){logModelIssue('paper-evidence',e)}
    const fb=evidenceFallback(sections.list.map((s:any)=>({id:s.id,hallucinationType:s.hallucinationType||''})),lang);
    const out=sections.list.map((s:any)=>({...s,evidence:evMap[s.id]||fb[s.id]}));
    const allModel=sections.list.every((s:any)=>evMap[s.id]);
    sendJson(res,200,{lang,sections:out,source:allModel?'model':'fallback'});
  }catch(e:any){if(/too large/.test(e.message))sendJson(res,413,{error:'請求過大'});else if(/JSON|Unexpected/.test(String(e)))sendJson(res,400,{error:'請求格式錯誤'});else sendJson(res,502,{error:e.message})}
}

// POST /api/interview-wrong {paperTitle, wrongItems, speaker, history} → 圓桌追問一輪
// （提示詞：tools/interviewer.md）；LLM 失敗時走本地備援追問（從 wrongItems 取第一段）。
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
    try{
      const sys=await loadTool('interviewer');
      const out=await chatCompletion([{role:'system',content:sys},{role:'user',content:JSON.stringify({paperTitle,wrongItems,speaker,history})}],{maxTokens:1200,temperature:0.6,timeoutMs:30000});
      const data=parseJsonLoose(out);
      const question=String(data?.question||'').trim();
      const retryOptions=Array.isArray(data?.retryOptions)?data.retryOptions.filter((o:any)=>o&&String(o.text||'').trim()).map((o:any,i:number)=>({id:String(o.id||'r'+(i+1)),text:String(o.text).trim()})):[];
      const correctOptionId=String(data?.correctOptionId||'');
      if(question&&retryOptions.length>=2&&retryOptions.some((o:any)=>o.id===correctOptionId)){
        sendJson(res,200,{speaker,question,retryOptions,correctOptionId,done:data?.done===true,sectionId:String(target.sectionId||''),source:'model'});
        return;
      }
    }catch(e){logModelIssue('interview-wrong',e)}
    // 本地備援：用 wrongItems 第一段組一個追問
    const q=`你在「${String(target.title||'')}」那段選了「${String(target.chosenText||'')}」——回到原文，那個出處或數字，真的支持這個結論嗎？`;
    const opts=[{id:'r1',text:String(target.chosenText||'玩家原選')},{id:'r2',text:String(target.correctText||'正確判讀')}];
    sendJson(res,200,{speaker,question:q,retryOptions:opts,correctOptionId:'r2',done:false,sectionId:String(target.sectionId||''),source:'fallback'});
  }catch(e:any){if(/too large/.test(e.message))sendJson(res,413,{error:'請求過大'});else if(/JSON|Unexpected/.test(String(e)))sendJson(res,400,{error:'請求格式錯誤'});else sendJson(res,502,{error:e.message})}
}

// 驗證前端送來的 sections：抓出 id/originalText，並推定 lang。withEvidence=true 時
// 一併保留 hallucinationType（供 /api/paper-evidence 的 fallback 使用）。
function normalizeSections(raw:any,withEvidence=false):{lang:'zh'|'en';list:any[]}{
  const list=(Array.isArray(raw)?raw:[]).filter((s:any)=>s&&(String(s.originalText||'').trim()||String(s.title||'').trim())).map((s:any,i:number)=>{
    const base:any={id:String(s.id||'sec-'+(i+1)),index:Number(s.index)||i+1,title:String(s.title||'').trim()||('段落 '+(i+1)),originalText:String(s.originalText||'')};
    if(withEvidence)base.hallucinationType=TYPE_SET.has(String(s.hallucinationType))?String(s.hallucinationType):'';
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
  return /^\/(index\.html|app\.js|scene\.js|style\.css|scene2d\.js|scene25d\.js|scene3d\.js|scene2d\.css|scene25d\.css|scene3d\.css|hints\.js|hints\.css|dialog\.js|dialog\.css|case-data\.js|board\.js|board\.css|client\.js|client\.css|llm\.js|llm\.css|interview-data\.mjs|roundtable\.js|roundtable\.css|reportlab\.js|reportlab\.css|casefeedback\.js|casefeedback\.css)$/.test(p)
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
if(p==='/api/chat'){if(req.method!=='POST'){res.writeHead(405).end();return}await proxyChat(req,res);return}
if(p==='/api/interview-round'){if(req.method!=='POST'){res.writeHead(405).end();return}await interviewRound(req,res);return}
if(p==='/api/interview-wrong'){if(req.method!=='POST'){res.writeHead(405).end();return}await interviewWrong(req,res);return}
if(p==='/api/report-generate'){if(req.method!=='POST'){res.writeHead(405).end();return}await reportGenerate(req,res);return}
if(p==='/api/paper-sections'){if(req.method!=='POST'){res.writeHead(405).end();return}await paperSections(req,res);return}
if(p==='/api/paper-hallucinate'){if(req.method!=='POST'){res.writeHead(405).end();return}await paperHallucinate(req,res);return}
if(p==='/api/paper-evidence'){if(req.method!=='POST'){res.writeHead(405).end();return}await paperEvidence(req,res);return}
res.writeHead(404).end();return}
await serveStatic(req,res,p)}catch{res.writeHead(404).end()}}).listen(port,'127.0.0.1',()=>console.log(`http://127.0.0.1:${port}`));