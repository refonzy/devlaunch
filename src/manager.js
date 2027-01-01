import net from 'node:net';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomUUID} from 'node:crypto';
import {resolve,parse} from 'node:path';
import {homedir} from 'node:os';
import {QuickTunnel} from './tunnel.js';
import {readFile,writeFile,mkdir,rename,unlink} from 'node:fs/promises';
import {inspectPath,commandFor,describePlan} from './detect.js';
import {serveStatic} from './static.js';
const exec=promisify(execFile);
const wait=ms=>new Promise(r=>setTimeout(r,ms));
function portNumber(p){if(p===undefined||p===null||p===''||p===0)return 0;if(!Number.isInteger(p)||p<1024||p>65535)throw Error('Choose a port from 1024 to 65535, or Auto.');return p;}
async function reserve(port){const s=net.createServer();await new Promise((ok,no)=>{s.once('error',no);s.listen(port,'127.0.0.1',ok);});const p=s.address().port;await new Promise(ok=>s.close(ok));return p;}
function cleaned(s){return String(s).replace(/\x1B\[[0-?]*[ -/]*[@-~]/g,'').replace(/[\x00-\x08\x0b-\x1f\x7f]/g,'').slice(0,8192);}
export class LaunchManager{
 constructor(dataDir,{tunnelFactory=(dir)=>new QuickTunnel(dir)}={}){this.dataDir=dataDir;this.tunnelFactory=tunnelFactory;this.projects=new Map();this.sessions=new Map();this.approved=new Set();this.persistQueue=Promise.resolve();this.inflight=new Set();this.closed=false;}
 async init(){await mkdir(this.dataDir,{recursive:true,mode:0o700});let records=[];try{records=JSON.parse(await readFile(resolve(this.dataDir,'projects.json'),'utf8'));if(!Array.isArray(records))records=[];}catch{}for(const r of records.slice(0,100)){if(typeof r.id==='string'&&typeof r.path==='string'){try{let p=await inspectPath(r.path,r.mode);this.projects.set(r.id,{id:r.id,mode:r.mode,...p});}catch{/* Removed or unsupported projects aren't automatically run. */}}}return this;}
 async persist(){const p=resolve(this.dataDir,'projects.json');const records=Array.from(this.projects.values()).map(({id,path,mode})=>({id,path,mode}));const work=this.persistQueue.then(async()=>{const tmp=p+'.'+randomUUID()+'.tmp';try{await writeFile(tmp,JSON.stringify(records,null,2),{flag:'wx',mode:0o600});await rename(tmp,p);}finally{await unlink(tmp).catch(()=>{});}});this.persistQueue=work.catch(()=>{});return work;}
 async register(path,mode='auto'){if(this.closed)throw Error('Launcher is closing');const p=await inspectPath(path,mode);const found=Array.from(this.projects.values()).find(x=>x.path===p.path&&x.mode===mode);if(found){Object.assign(found,p);return this.projectView(found);}if(this.projects.size>=100)throw Error('100 project limit. Remove an unused entry.');const record={id:randomUUID(),mode,...p};this.projects.set(record.id,record);await this.persist();return this.projectView(record);}
 projectView(p,redact=false){const s=this.sessions.get(p.id);return {id:p.id,name:p.name,kind:p.kind,detail:p.detail,...(!redact?{path:p.path,plan:describePlan(p),mode:p.mode}:{}),ready:p.ready!==false,allowMCP:this.approved.has(p.id),status:s?.status||'stopped',url:s?.url||null,port:s?.port||null,pid:s?.child&&s.child.exitCode===null&&s.child.signalCode===null?s.child.pid:null,note:s?.note||null,started:s?.started||null,...(!redact?{publicState:s?.share?.tunnel?.status|| (s?.share?'starting':'private'),publicURL:s?.share?.tunnel?.url||null,publicError:s?.share?.tunnel?.error||null,shareRoot:p.kind==='static'?p.root:null}: {})};}
 list(redact=false){return Array.from(this.projects.values()).filter(p=>!redact||this.approved.has(p.id)).map(p=>this.projectView(p,redact));}
 get(id){const p=this.projects.get(id);if(!p)throw Error('Project not found.');return p;}
 isAllowed(id){return this.approved.has(id);}
 allow(id,value){this.get(id);if(value===true)this.approved.add(id);else this.approved.delete(id);return this.projectView(this.get(id));}
 async remove(id){const p=this.get(id);const s=this.sessions.get(id);if(s&&(['running','starting','stopping'].includes(s.status)||(s.child&&s.child.exitCode===null&&s.child.signalCode===null)))throw Error('Stop this project before removing it.');this.approved.delete(id);this.sessions.delete(id);this.projects.delete(p.id);await this.persist();return true;}
 append(s,msg){for(const line of cleaned(msg).split('\n').filter(Boolean)){s.logs.push(new Date().toISOString().slice(11,19)+' '+line);}while(s.logs.length>250||s.logs.reduce((n,x)=>n+x.length,0)>64000)s.logs.shift();}
 logs(id){this.get(id);return this.sessions.get(id)?.logs||[];}
 async start(id,opts={}){if(this.inflight.has(id))throw Error('Project start is already in progress.');this.inflight.add(id);try{return await this._start(id,opts);}finally{this.inflight.delete(id);}}
 async _start(id,{port=0,approved=false,agent=false}={}){
 if(this.closed)throw Error('Launcher is closing');
 const p=this.get(id);if(agent&&!this.isAllowed(id))throw Error('Project is not enabled for MCP.');
 const prev=this.sessions.get(id);if(prev&&['starting','running','stopping'].includes(prev.status))return this.projectView(p,agent);if(prev?.child&&prev.child.exitCode===null&&prev.child.signalCode===null)throw Error('Stop the existing process before restarting it.');
 // Re-inspect the exact saved selection. Do not persist approval for new code.
 const fresh=await inspectPath(p.path,p.mode);if(fresh.kind!==p.kind){this.approved.delete(id);Object.assign(p,fresh);throw Error('Project type changed. Review and launch again.');}Object.assign(p,fresh);
 if(p.kind!=='static'&&approved!==true)throw Error('Review the plan and approve running trusted local project code.');
 if(p.ready===false)throw Error('Required local framework dependency or entry point is missing.');
 const s={status:'starting',logs:[],started:Date.now(),port:null,url:null,note:null,child:null,static:null,cancel:false};this.sessions.set(id,s);
 try{const want=portNumber(port);if(p.kind==='static'){
  try{s.static=await serveStatic({root:p.root,entry:p.entry,port:want,onLog:m=>this.append(s,m)});}
  catch(e){if(want&&e.code==='EADDRINUSE'){s.note='Requested port occupied; a free port was selected.';s.static=await serveStatic({root:p.root,entry:p.entry,onLog:m=>this.append(s,m)});}else throw e;}
  if(s.cancel){await s.static.close();s.status='stopped';return this.projectView(p,agent);}
  s.port=s.static.port;s.url=s.static.url;s.status='running';this.append(s,'Listening at '+s.url);return this.projectView(p,agent);
 }
 let available;try{available=await reserve(want);}catch(e){if(want&&e.code==='EADDRINUSE'){available=await reserve(0);s.note='Requested port occupied; a free port was selected.';}else throw e;}
 s.port=available;s.url='http://127.0.0.1:'+available+'/';const cmd=await commandFor(p,available);if(s.cancel){s.status='stopped';return this.projectView(p,agent);}
 this.append(s,cmd.exe+' '+cmd.args.join(' '));
 const child=spawn(cmd.exe,cmd.args,{cwd:p.root,env:{...process.env,...cmd.env},shell:false,windowsHide:true,detached:process.platform!=='win32',stdio:['ignore','pipe','pipe']});s.child=child;
 child.stdout.on('data',d=>this.append(s,d));child.stderr.on('data',d=>this.append(s,d));child.once('error',e=>{s.status='error';s.note=e.message;this.append(s,e.message);});child.once('exit',(code,signal)=>{s.status=s.cancel||code===0?'stopped':'error';s.note=s.cancel?'Stopped':`Exited (${code??signal})`;this.append(s,s.note);s.url=null;});
 // Poll a real HTTP response, not just a spawned process; do not open the URL until ready.
 void this.monitor(s);
 return this.projectView(p,agent);
 }catch(e){s.status='error';s.note=e.message;s.url=null;this.append(s,e.message);throw e;}
 }
 async monitor(s){const deadline=Date.now()+45000;while(s.status==='starting'&&!s.cancel&&Date.now()<deadline){if(s.child?.exitCode!==null)return;try{const r=await fetch(s.url,{method:'HEAD',redirect:'manual',signal:AbortSignal.timeout(1000)});if(s.status!=='starting'||s.cancel)return;s.status='running';this.append(s,'HTTP response '+r.status+' at '+s.url);return;}catch{}await wait(400);}if(s.status==='starting'&&!s.cancel){s.note='No HTTP response within 45 seconds. Inspect logs or stop the process.';s.status='error';this.append(s,s.note);}}
 async share(id,approved){
  const p=this.get(id),s=this.sessions.get(id);
  if(this.closed||!s||s.status!=='running'||!s.static)throw Error('Launch a static HTML or built project in Private mode first.');
  if(approved!==true)throw Error('Confirm which folder will be publicly accessible.');
  if(s.share){if(['starting','warming','public'].includes(s.share.tunnel?.status||'starting'))return this.projectView(p);await this.unshare(id);}
  const home=resolve(homedir()),root=resolve(p.root);
  const wide=[parse(root).root,home,...['Desktop','Documents','Downloads','Pictures','Music','Movies'].map(x=>resolve(home,x))];
  if(wide.some(x=>process.platform==='win32'?x.toLowerCase()===root.toLowerCase():x===root))throw Error('Move the HTML and its assets into a dedicated project folder before sharing publicly.');
  const share={cancel:false,server:null,tunnel:this.tunnelFactory(this.dataDir)};s.share=share;
  void (async()=>{
   try{
    share.server=await serveStatic({root:p.root,entry:p.entry,publicShare:true,onLog:m=>this.append(s,'Public '+m)});
    if(share.cancel||s.cancel||s.share!==share){await share.server.close();return;}
    const preview=new URL(share.server.url);
    await share.tunnel.start(preview.origin,preview.pathname);
    if(share.cancel||s.cancel||s.share!==share){await share.tunnel.stop();await share.server.close();return;}
    this.append(s,share.tunnel.status==='public'?'Public tunnel ready':'Cloudflare tunnel registered; public DNS may still be initializing.');
   }catch(e){
    if(!share.cancel){share.tunnel.status='error';share.tunnel.error=e.message;this.append(s,'Public sharing failed: '+e.message);}
    if(share.server)await share.server.close().catch(()=>{});
   }
  })();
  return this.projectView(p);
 }
 async unshare(id){
  const p=this.get(id),s=this.sessions.get(id),share=s?.share;if(!share)return this.projectView(p);
  share.cancel=true;s.share=null;await share.tunnel.stop();if(share.server)await share.server.close().catch(()=>{});
  this.append(s,'Public sharing stopped');return this.projectView(p);
 }
 async stop(id,{agent=false}={}){const p=this.get(id);if(agent&&!this.isAllowed(id))throw Error('Project is not enabled for MCP.');const s=this.sessions.get(id);if(!s)return this.projectView(p,agent);s.cancel=true;await this.unshare(id);
 if(s.static){s.status='stopping';await s.static.close();s.static=null;s.status='stopped';s.url=null;return this.projectView(p,agent);}
 if(s.child&&s.child.exitCode===null&&s.child.signalCode===null&&s.child.pid){s.status='stopping';const pid=s.child.pid;
 try{if(process.platform==='win32'){const taskkill=resolve(process.env.SystemRoot||'C:/Windows','System32/taskkill.exe');await exec(taskkill,['/PID',String(pid),'/T'],{timeout:3000,windowsHide:true}).catch(()=>{});}else process.kill(-pid,'SIGTERM');}catch{}
 await Promise.race([new Promise(ok=>s.child.once('exit',ok)),wait(2500)]);
 if(s.child.exitCode===null&&s.child.signalCode===null){try{if(process.platform==='win32'){const taskkill=resolve(process.env.SystemRoot||'C:/Windows','System32/taskkill.exe');await exec(taskkill,['/PID',String(pid),'/T','/F'],{timeout:3000,windowsHide:true});}else process.kill(-pid,'SIGKILL');}catch(e){s.note=e.message;}}
 }
 if(s.child&&s.child.exitCode===null&&s.child.signalCode===null){await wait(200);if(s.child.exitCode===null&&s.child.signalCode===null){s.status='error';s.note='Process did not confirm exit';return this.projectView(p,agent);}}
 s.status='stopped';s.url=null;return this.projectView(p,agent);}
 async metrics(id){const s=this.sessions.get(id);if(!s||s.status!=='running')return null;if(s.static)return {scope:'shared static dashboard process',cpu:null,ramBytes:process.memoryUsage().rss};const pid=s.child?.pid;if(!Number.isInteger(pid)||s.child.exitCode!==null)return null;
 try{if(process.platform==='win32'){const ps=resolve(process.env.SystemRoot||'C:/Windows','System32/WindowsPowerShell/v1.0/powershell.exe');const {stdout}=await exec(ps,['-NoProfile','-NonInteractive','-Command',`$p=Get-Process -Id ${pid} -ErrorAction Stop; "$($p.CPU.ToString([Globalization.CultureInfo]::InvariantCulture)) $($p.WorkingSet64)"`],{timeout:2500,windowsHide:true});const [cpu,bytes]=stdout.trim().split(/\s+/).map(Number);const now=Date.now();const percent=s.lastSample?Math.max(0,(cpu-s.lastSample.cpu)*100000/(now-s.lastSample.now)):null;s.lastSample={cpu,now};return {scope:'root process only',cpu:percent,ramBytes:bytes};}
 const {stdout}=await exec('/bin/ps',['-p',String(pid),'-o','%cpu=','-o','rss='],{timeout:2000});const [cpu,kib]=stdout.trim().split(/\s+/).map(Number);return Number.isFinite(cpu)&&Number.isFinite(kib)?{scope:'root process only',cpu,ramBytes:kib*1024}:null;
 }catch{return null;}}
 async close(){this.closed=true;await Promise.allSettled(Array.from(this.sessions.keys()).map(id=>this.stop(id)));}
}
