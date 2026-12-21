import {createServer} from 'node:http';
import {createReadStream} from 'node:fs';
import {stat} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
const root=process.cwd(),port=Number(process.env.PORT||4277);
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.glb':'model/gltf-binary','.txt':'text/plain'};
createServer(async(req,res)=>{try{const host=req.headers.host;if(![`127.0.0.1:${port}`,`localhost:${port}`].includes(host)){res.writeHead(403).end();return}let p=new URL(req.url,`http://${host}`).pathname;if(p==='/')p='/index.html';if(!(/^\/(index\.html|app\.js|scene\.js|style\.css)$/.test(p)||/^\/assets\/(mentor\.glb|Rocketbox-LICENSE\.txt)$/.test(p)||/^\/three\/(build|examples\/jsm)\/[a-zA-Z0-9_./-]+\.js$/.test(p))||p.includes('..')){res.writeHead(404).end();return}let file=resolve(root,p.startsWith('/three/')?'node_modules'+p:'.'+p),info=await stat(file);res.writeHead(200,{'Content-Type':types[extname(file)]||'application/octet-stream','Content-Length':info.size,'Cache-Control':'no-store'});if(req.method==='HEAD')res.end();else createReadStream(file).pipe(res)}catch{res.writeHead(404).end()}}).listen(port,'127.0.0.1',()=>console.log(`http://127.0.0.1:${port}`));
