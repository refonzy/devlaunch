import http from 'node:http';
import {homedir} from 'node:os';
import {readFile,writeFile,mkdir,rename,unlink} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import {LaunchManager} from './manager.js';
import {checkUpdate} from './updates.js';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const token=()=>randomBytes(32).toString('hex');
const equal=(a,b)=>typeof a==='string'&&/^[a-f0-9]{64}$/.test(a)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const reply=(res,code,data)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data));};
async function readBody(req){if(req.headers['content-type']?.split(';')[0]!=='application/json')throw Error('JSON content type required');const chunks=[];let size=0;for await(const c of req){size+=c.length;if(size>128*1024)throw Error('Request too large');chunks.push(c);}return JSON.parse(Buffer.concat(chunks).toString('utf8'));}
export async function startDashboard({port=5185,dataDir=resolve(homedir(),'.devlaunch'),publicDir=resolve(root,'public'),managerOptions={},updateCheck=checkUpdate}={}){
 dataDir=resolve(dataDir);await mkdir(dataDir,{recursive:true,mode:0o700});
 const manager=await new LaunchManager(dataDir,managerOptions).init(),browserToken=token(),agentToken=token();
 const assets={'/':['index.html','text/html; charset=utf-8'],'/app.js':['app.js','text/javascript; charset=utf-8'],'/style.css':['style.css','text/css; charset=utf-8'],'/logo.svg':['logo.svg','image/svg+xml']};
 const server=http.createServer(async(req,res)=>{try{
 const host='127.0.0.1:'+server.address().port,origin='http://'+host;
 if(req.headers.host!==host)return reply(res,403,{error:'Use '+origin});
 if(req.headers.origin&&req.headers.origin!==origin)return reply(res,403,{error:'Foreign origin rejected'});
 const path=new URL(req.url,origin).pathname,method=req.method;
 if(!path.startsWith('/api/')){
  if(method!=='GET'&&method!=='HEAD')return reply(res,405,{error:'Read-only static route'});
  if(!Object.hasOwn(assets,path))return reply(res,404,{error:'Not found'});
  const [name,mime]=assets[path],bytes=await readFile(resolve(publicDir,name));
  res.writeHead(200,{'Content-Type':mime,'Content-Length':bytes.length,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'"});return res.end(method==='HEAD'?undefined:bytes);
 }
 if(path==='/api/session'&&method==='GET'){
  if(req.headers['sec-fetch-site']!=='same-origin')return reply(res,403,{error:'Open the local dashboard first'});
  return reply(res,200,{token:browserToken,sessionFile:resolve(dataDir,'session.json')});
 }
 const auth=req.headers.authorization?.startsWith('Bearer ')?req.headers.authorization.slice(7):'',browser=equal(auth,browserToken),agent=equal(auth,agentToken);
 if(!browser&&!agent)return reply(res,401,{error:'Invalid session'});
 if(path==='/api/update'&&method==='GET'&&browser)return reply(res,200,await updateCheck());
 if(path==='/api/projects'&&method==='GET')return reply(res,200,{projects:manager.list(agent)});
 if(path==='/api/projects'&&method==='POST'&&browser){const d=await readBody(req);return reply(res,201,{project:await manager.register(d.path,d.mode)});}
 const m=/^\/api\/projects\/([0-9a-f-]{36})(?:\/(start|stop|allow|logs|metrics|share|unshare))?$/.exec(path);
 if(!m)return reply(res,404,{error:'Not found'});
 const [,id,act]=m;if(agent&&!manager.isAllowed(id))return reply(res,403,{error:'Project not enabled for MCP'});
 if(!act&&method==='DELETE'&&browser){await manager.remove(id);return reply(res,200,{ok:true});}
 if(act==='start'&&method==='POST'){const d=await readBody(req);return reply(res,200,{project:await manager.start(id,{port:d.port,approved:agent||d.approved===true,agent})});}
 if(act==='stop'&&method==='POST')return reply(res,200,{project:await manager.stop(id,{agent})});
 if(act==='share'&&method==='POST'&&browser){const d=await readBody(req);return reply(res,200,{project:await manager.share(id,d.approved)});}
 if(act==='unshare'&&method==='POST'&&browser)return reply(res,200,{project:await manager.unshare(id)});
 if(act==='allow'&&method==='POST'&&browser){const d=await readBody(req);if(typeof d.allow!=='boolean')throw Error('Invalid approval');return reply(res,200,{project:manager.allow(id,d.allow)});}
 if(act==='logs'&&method==='GET'&&browser)return reply(res,200,{logs:manager.logs(id)});
 if(act==='metrics'&&method==='GET'&&browser)return reply(res,200,{metrics:await manager.metrics(id)});
 return reply(res,404,{error:'Operation unavailable'});
 }catch(e){if(!res.headersSent)reply(res,400,{error:e.message});else res.end();}});
 server.requestTimeout=15000;server.headersTimeout=10000;
 await new Promise((ok,no)=>{server.once('error',no);server.listen(port,'127.0.0.1',ok);});
 const url='http://127.0.0.1:'+server.address().port,sessionFile=resolve(dataDir,'session.json'),temp=sessionFile+'.'+token().slice(0,8)+'.tmp';
 try{await writeFile(temp,JSON.stringify({url,token:agentToken}),{mode:0o600,flag:'wx'});await rename(temp,sessionFile);}catch(e){server.close();throw e;}finally{await unlink(temp).catch(()=>{});}
 let closed=false;return {server,manager,url,sessionFile,async close(){if(closed)return;closed=true;await manager.close();server.closeAllConnections();await new Promise(ok=>server.close(ok));}};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const port=Number(process.env.DEVLAUNCH_PORT||5185);if(!Number.isInteger(port)||port<1024||port>65535)throw Error('Invalid DEVLAUNCH_PORT');
 const app=await startDashboard({port,dataDir:process.env.DEVLAUNCH_DATA_DIR});console.log('DevLaunch: '+app.url+'\nMCP session: '+app.sessionFile+'\nPress Ctrl+C to stop all DevLaunch sessions.');let closing=false;for(const sig of ['SIGINT','SIGTERM'])process.on(sig,async()=>{if(closing)return;closing=true;await app.close();process.exit(0);});
}
