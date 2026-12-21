import {createServer} from 'node:http';
import {createReadStream} from 'node:fs';
import {stat,readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {INTERVIEW_ORDER,INTERVIEW_CHARACTERS,buildCaseContext,toTraditional} from './interview-data.mjs';

// 讀取 .env（不依賴外部套件；格式：KEY=VALUE，一行一個，# 開頭為註解）
async function loadEnv(){try{const t=await readFile(resolve(process.cwd(),'.env'),'utf8');for(const line of t.split('\n')){const m=line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/);if(m&&!(m[1]in process.env))process.env[m[1]]=m[2].replace(/^["']|["']$/g,'')}}catch{}}
await loadEnv();

const root=process.cwd(),port=Number(process.env.PORT||4277);
const endpoint=process.env.LLM_ENDPOINT||'',model=process.env.LLM_MODEL||'',apiKey=process.env.LLM_API_KEY||'';
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.glb':'model/gltf-binary','.txt':'text/plain','.webp':'image/webp','.png':'image/png'};
const sendJson=(res,code,obj)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(obj))};
const logModelIssue=(where,error)=>{const msg=error&&error.message?error.message:String(error);console.error(`[model] ${where} 呼叫失敗：${msg}`)};

// 共用模型呼叫：qwen4-35b-a3b 是推理型模型，可能把 max_tokens 全部用在內部推理
// （content 回傳 null、finish_reason 為 length），因此空內容時以相同參數自動重試一次。
const MODEL_TIMEOUT_MS=25000;
async function chatCompletion(messages,{maxTokens,temperature=0.7,timeoutMs=MODEL_TIMEOUT_MS}={}){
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

async function readJsonBody(req,maxBytes=200000){let body='';for await(const c of req){body+=c;if(body.length>maxBytes)throw new Error('body too large')}return JSON.parse(body)}

// 通用聊天代理（保留給教官追問等使用）：POST /api/chat
async function proxyChat(req,res){
  try{
    const parsed=await readJsonBody(req);
    const messages=Array.isArray(parsed.messages)?parsed.messages.slice(-12):[];
    const text=await chatCompletion(messages,{maxTokens:Math.min(parsed.max_tokens||1200,2400),temperature:typeof parsed.temperature==='number'?parsed.temperature:0.7});
    sendJson(res,200,{choices:[{message:{content:text}}],source:'model'});
  }catch(e){if(/too large/.test(e.message))sendJson(res,413,{error:'請求過大'});else{logModelIssue('chat',e);sendJson(res,502,{error:e.message})}}
}

// 四人圓桌訪談：POST /api/interview-round {question, level, history:[{npc,text}]}
// 四位角色依序生成、承接已公開發言；單一角色失敗時該角色走腳本備援並標記 fallback。
async function interviewRound(req,res){
  try{
    const parsed=await readJsonBody(req,20000);
    const question=String(parsed.question||'').trim().slice(0,500);
    if(!question){sendJson(res,400,{error:'請輸入問題'});return}
    const level=Number(parsed.level)===1?1:0;
    const history=Array.isArray(parsed.history)?parsed.history.slice(-40).filter(h=>h&&INTERVIEW_CHARACTERS[h.npc]&&typeof h.text==='string').map(h=>({npc:h.npc,text:h.text.slice(0,600)})):[];
    const caseCtx=buildCaseContext(level);
    const results=[];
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
  }catch(e){if(/JSON|Unexpected/.test(String(e)))sendJson(res,400,{error:'請求格式錯誤'});else sendJson(res,502,{error:e.message})}
  function r0(hit){return hit.replies}
}

// AI 報告模擬 Lab：POST /api/report-generate {topic, level}（僅供展示，不進證據板、不影響計分）
async function reportGenerate(req,res){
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
  }catch(e){sendJson(res,502,{error:e.message})}
}

function buildTemplateReport(topic){
  return `根據本校試辦資料整理（主題：${topic}）：使用新系統後， 學生反映學習意願明顯提升，多份問卷顯示滿意度超過八成。國內已有《智慧學習白皮書》等研究證實類似做法普遍受到師生歡迎。綜合上述結果，建議本校盡快全面採用，以掌握先機。本報告由 AI 自動整理，內容供參，採用前請自行查證。`;
}

createServer(async(req,res)=>{try{const host=req.headers.host;if(![`127.0.0.1:${port}`,`localhost:${port}`].includes(host)){res.writeHead(403).end();return}let p=new URL(req.url,`http://${host}`).pathname;if(p==='/')p='/index.html';
if(p==='/api/chat'){if(req.method!=='POST'){res.writeHead(405).end();return}await proxyChat(req,res);return}
if(p==='/api/interview-round'){if(req.method!=='POST'){res.writeHead(405).end();return}await interviewRound(req,res);return}
if(p==='/api/report-generate'){if(req.method!=='POST'){res.writeHead(405).end();return}await reportGenerate(req,res);return}
if(!(/^\/(index\.html|app\.js|scene\.js|style\.css|scene2d\.js|scene25d\.js|scene3d\.js|scene2d\.css|scene25d\.css|scene3d\.css|hints\.js|hints\.css|dialog\.js|dialog\.css|case-data\.js|board\.js|board\.css|client\.js|client\.css|llm\.js|llm\.css|interview-data\.mjs|roundtable\.js|roundtable\.css|reportlab\.js|reportlab\.css|casefeedback\.js|casefeedback\.css)$/.test(p)||/^\/assets\/(mentor\.glb|Rocketbox-LICENSE\.txt|manifest\.js)$/.test(p)||/^\/assets\/(scenes|characters)\/[a-zA-Z0-9_.-]+\.(webp|png)$/.test(p)||/^\/three\/(build|examples\/jsm)\/[a-zA-Z0-9_./-]+\.js$/.test(p))||p.includes('..')){res.writeHead(404).end();return}let file=resolve(root,p.startsWith('/three/')?'node_modules'+p:'.'+p),info=await stat(file);res.writeHead(200,{'Content-Type':types[extname(file)]||'application/octet-stream','Content-Length':info.size,'Cache-Control':'no-store'});if(req.method==='HEAD')res.end();else createReadStream(file).pipe(res)}catch{res.writeHead(404).end()}}).listen(port,'127.0.0.1',()=>console.log(`http://127.0.0.1:${port}`));