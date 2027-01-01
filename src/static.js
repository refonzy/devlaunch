import http from 'node:http';
import {realpath,stat} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {resolve,relative,extname,isAbsolute,sep} from 'node:path';
const MIME={'.html':'text/html; charset=utf-8','.htm':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.json':'application/json','.map':'application/json','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.gif':'image/gif','.ico':'image/x-icon','.avif':'image/avif','.glb':'model/gltf-binary','.gltf':'model/gltf+json','.bin':'application/octet-stream','.obj':'text/plain','.mtl':'text/plain','.ktx2':'image/ktx2','.basis':'application/octet-stream','.hdr':'application/octet-stream','.wasm':'application/wasm','.woff':'font/woff','.woff2':'font/woff2','.ttf':'font/ttf','.otf':'font/otf','.mp3':'audio/mpeg','.wav':'audio/wav','.ogg':'audio/ogg','.mp4':'video/mp4','.webm':'video/webm','.txt':'text/plain; charset=utf-8','.xml':'application/xml','.csv':'text/csv; charset=utf-8','.webmanifest':'application/manifest+json'};
const blocked=new Set(['node_modules','package.json','package-lock.json','yarn.lock','pnpm-lock.yaml','requirements.txt','pyproject.toml','dockerfile','docker-compose.yml','credentials.json','secrets.json','id_rsa','id_ed25519']);
export const within=(root,p)=>{const q=relative(root,p);return q===''||(!q.startsWith('..'+sep)&&q!=='..'&&!isAbsolute(q));};
function blockedPath(parts){return parts.some(x=>x.startsWith('.')||blocked.has(x.toLowerCase())||/(?:^|[_.-])(?:password|credentials|secrets?|private[-_]?key|api[-_]?key|token)(?:[_.-]|$)/i.test(x)||/\.(pem|key|p12|pfx|env|sqlite|db)$/i.test(x));}
export async function serveStatic({root,entry,port=0,onLog=()=>{},publicShare=false}){
 root=await realpath(root);entry=entry?await realpath(entry):null;if(entry&&!within(root,entry))throw Error('Entry must be inside the selected folder');
 const server=http.createServer(async(req,res)=>{
  const end=(code,msg)=>{res.writeHead(code,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(msg);};
  try{const current=server.address().port;const host=req.headers.host;if(host!=='127.0.0.1:'+current&&host!=='localhost:'+current)return end(403,'Invalid host');if(!['GET','HEAD'].includes(req.method))return end(405,'Read-only preview');
   const raw=req.url.split('?')[0];let pathname;try{pathname=decodeURIComponent(raw);}catch{return end(400,'Invalid URL');}
   if(!pathname.startsWith('/')||pathname.includes('\\')||pathname.includes('\0'))return end(400,'Invalid URL');
   const parts=pathname.split('/').filter(Boolean);if(parts.includes('..')||blockedPath(parts))return end(403,'Not available');
   let file=parts.length?resolve(root,...parts):entry||resolve(root,'index.html');if(!within(root,file))return end(403,'Not available');
   try{let info=await stat(file);if(info.isDirectory()){file=resolve(file,'index.html');info=await stat(file);}if(!info.isFile())return end(404,'Not found');
   const actual=await realpath(file);if(!within(root,actual)||blockedPath(relative(root,actual).split(sep)))return end(403,'Not available');const ext=extname(actual).toLowerCase();if(publicShare&&['.map','.txt','.csv','.xml'].includes(ext))return end(403,'Not publicly available');const type=MIME[ext];if(!type)return end(415,'Unsupported preview file type');
   let start=0,finish=info.size-1,status=200;const range=req.headers.range;
   if(range){const m=/^bytes=(\d*)-(\d*)$/.exec(range);if(!m||(!m[1]&&!m[2])||info.size===0){res.writeHead(416,{'Content-Range':'bytes */'+info.size});return res.end();}if(!m[1])start=Math.max(0,info.size-Number(m[2]));else{start=Number(m[1]);finish=m[2]?Math.min(finish,Number(m[2])):finish;}if(!Number.isSafeInteger(start)||!Number.isSafeInteger(finish)||start<0||start>finish||start>=info.size){res.writeHead(416,{'Content-Range':'bytes */'+info.size});return res.end();}status=206;}
   res.writeHead(status,{'Content-Type':type,'Content-Length':Math.max(0,finish-start+1),'Accept-Ranges':'bytes','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',...(status===206?{'Content-Range':`bytes ${start}-${finish}/${info.size}`}:{})});
   onLog(req.method+' '+pathname+' '+status);
   if(req.method==='HEAD'||info.size===0)return res.end();
   const stream=createReadStream(actual,{start,end:finish});stream.on('error',()=>res.destroy());res.on('close',()=>stream.destroy());stream.pipe(res);
   }catch(e){if(!res.headersSent)end(e.code==='ENOENT'||e.code==='ENOTDIR'?404:403,'Not available');else res.destroy();}
  }catch{if(!res.headersSent)end(400,'Bad request');else res.destroy();}
 });
 server.requestTimeout=15000;server.headersTimeout=10000;
 await new Promise((ok,no)=>{server.once('error',no);server.listen(port,'127.0.0.1',ok);});const actual=server.address().port;
 const entryPath=entry?'/'+relative(root,entry).split(sep).map(encodeURIComponent).join('/'):'/';
 return {server,port:actual,url:`http://127.0.0.1:${actual}${entryPath}`,close:async()=>{server.closeAllConnections();await new Promise(ok=>server.close(ok));}};
}
