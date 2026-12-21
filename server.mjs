import {createServer} from 'node:http';
import {createReadStream} from 'node:fs';
import {stat,readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';

// 讀取 .env（不依賴外部套件；格式：KEY=VALUE，一行一個，# 開頭為註解）
async function loadEnv(){try{const t=await readFile(resolve(process.cwd(),'.env'),'utf8');for(const line of t.split('\n')){const m=line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/);if(m&&!(m[1]in process.env))process.env[m[1]]=m[2].replace(/^["']|["']$/g,'')}}catch{}}
await loadEnv();

const root=process.cwd(),port=Number(process.env.PORT||4277);
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.glb':'model/gltf-binary','.txt':'text/plain','.webp':'image/webp','.png':'image/png'};

// LLM 代理：POST /api/chat → 轉發到 OpenAI 相容端點（key 只留在伺服器側）
async function proxyChat(req,res){
  const endpoint=process.env.LLM_ENDPOINT,model=process.env.LLM_MODEL,key=process.env.LLM_API_KEY;
  if(!endpoint||!model){res.writeHead(503,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify({error:'LLM 尚未設定：請在 .env 填入 LLM_ENDPOINT 與 LLM_MODEL'}));return}
  let body='';for await(const c of req){body+=c;if(body.length>200000){res.writeHead(413).end();return}}
  let parsed;try{parsed=JSON.parse(body)}catch{res.writeHead(400,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify({error:'請求格式錯誤'}));return}
  const messages=Array.isArray(parsed.messages)?parsed.messages.slice(-12):[];
  const ctrl=new AbortController();const timer=setTimeout(()=>ctrl.abort(),60000);
  try{
    const upstream=await fetch(endpoint.replace(/\/$/,'')+'/chat/completions',{method:'POST',signal:ctrl.signal,headers:{'Content-Type':'application/json',...(key?{Authorization:`Bearer ${key}`}:{})},body:JSON.stringify({model,messages,temperature:typeof parsed.temperature==='number'?parsed.temperature:0.7,max_tokens:400,stream:false})});
    const data=await upstream.json();
    res.writeHead(upstream.status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
    res.end(JSON.stringify(data));
  }catch(e){res.writeHead(502,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify({error:e.name==='AbortError'?'LLM 回應逾時':'無法連線到 LLM 端點'}))}finally{clearTimeout(timer)}
}

createServer(async(req,res)=>{try{const host=req.headers.host;if(![`127.0.0.1:${port}`,`localhost:${port}`].includes(host)){res.writeHead(403).end();return}let p=new URL(req.url,`http://${host}`).pathname;if(p==='/')p='/index.html';if(p==='/api/chat'){if(req.method!=='POST'){res.writeHead(405).end();return}await proxyChat(req,res);return}if(!(/^\/(index\.html|app\.js|scene\.js|style\.css|scene2d\.js|scene25d\.js|scene3d\.js|scene2d\.css|scene25d\.css|scene3d\.css|hints\.js|hints\.css|dialog\.js|dialog\.css|case-data\.js|board\.js|board\.css|client\.js|client\.css|llm\.js|llm\.css)$/.test(p)||/^\/assets\/(mentor\.glb|Rocketbox-LICENSE\.txt|manifest\.js)$/.test(p)||/^\/assets\/(scenes|characters)\/[a-zA-Z0-9_.-]+\.(webp|png)$/.test(p)||/^\/three\/(build|examples\/jsm)\/[a-zA-Z0-9_./-]+\.js$/.test(p))||p.includes('..')){res.writeHead(404).end();return}let file=resolve(root,p.startsWith('/three/')?'node_modules'+p:'.'+p),info=await stat(file);res.writeHead(200,{'Content-Type':types[extname(file)]||'application/octet-stream','Content-Length':info.size,'Cache-Control':'no-store'});if(req.method==='HEAD')res.end();else createReadStream(file).pipe(res)}catch{res.writeHead(404).end()}}).listen(port,'127.0.0.1',()=>console.log(`http://127.0.0.1:${port}`));