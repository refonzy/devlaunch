import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {mkdir,readFile,writeFile,rename,mkdtemp,rm} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';

export const CLOUDFLARED_VERSION='2026.12.2';
const packages={
 'darwin-x64':['cloudflared-darwin-amd64.tgz',22082726,'f64432dc7b116f78f70853900cc2bb2fd8bc2d9b38acd704b23dcdce2cacfa97'],
 'darwin-arm64':['cloudflared-darwin-arm64.tgz',20120113,'9a01239dc2fbdb1af4b7ea7230db612069ae2e6a2ca4466ee70e18b04b7156e3'],
 'linux-x64':['cloudflared-linux-amd64',40733367,'758796d8fdea3c095a6899865e50a7a80b99d12d63a6e0e881ac14dcb1da51c2'],
 'linux-arm64':['cloudflared-linux-arm64',38129246,'4dcab96c353485a9b7f3919c2762f2875560553469460c821a696b6f16e2d947'],
 'win32-x64':['cloudflared-windows-amd64.exe',56006800,'6957105acaf646bd45a85f651057bde93738a7124dc41d6324f8abfe530a7264'],
};
export const tunnelHostname=/^https:\/\/[a-z0-9]+(?:-[a-z0-9]+)*\.trycloudflare\.com$/;
export function verifiedPackage(bytes,expectedSize,digest){return bytes.length===expectedSize&&createHash('sha256').update(bytes).digest('hex')===digest;}
export function unpackCloudflared(archive){
 const tar=gunzipSync(archive,{maxOutputLength:90*1024*1024});let found=null;
 for(let offset=0;offset+512<=tar.length;){
  const header=tar.subarray(offset,offset+512);if(header.every(n=>n===0))break;
  const name=header.subarray(0,100).toString().split('\0')[0];
  const prefix=header.subarray(345,500).toString().split('\0')[0];
  const sizeText=header.subarray(124,136).toString().replace(/\0/g,'').trim();
  if(!/^[0-7]+$/.test(sizeText))throw Error('Invalid Cloudflare archive.');
  const size=parseInt(sizeText,8),type=header[156],start=offset+512;
  if(size>tar.length-start)throw Error('Truncated Cloudflare archive.');
  if(!prefix&&['cloudflared','./cloudflared'].includes(name)&&(type===0||type===48)){if(found)throw Error('Duplicate Cloudflare binary.');found=tar.subarray(start,start+size);}
  offset=start+Math.ceil(size/512)*512;
 }
 if(!found||found.length<1024)throw Error('Cloudflare executable missing in archive.');
 return found;
}
async function fetchVerified(cache,signal){
 const spec=packages[process.platform+'-'+process.arch];if(!spec)throw Error('Cloudflare Quick Tunnel is not packaged for this architecture.');
 const [name,size,hash]=spec;
 const file=resolve(cache,name);await mkdir(cache,{recursive:true,mode:0o700});
 let bytes=await readFile(file).catch(()=>null);
 if(bytes&&verifiedPackage(bytes,size,hash))return {bytes,name};
 // Pin the official release and verify the complete bytes before extracting or running.
 const url='https://github.com/cloudflare/cloudflared/releases/download/'+CLOUDFLARED_VERSION+'/'+name;
 const response=await fetch(url,{signal:AbortSignal.any([signal,AbortSignal.timeout(120000)])});
 if(!response.ok||!response.body)throw Error('Cloudflare download failed (HTTP '+response.status+').');
 let n=0;const chunks=[];for await(const chunk of response.body){n+=chunk.length;if(n>size)throw Error('Unexpected Cloudflare download size.');chunks.push(chunk);}
 bytes=Buffer.concat(chunks);if(!verifiedPackage(bytes,size,hash))throw Error('Cloudflare download checksum mismatch.');
 const temp=file+'.'+randomUUID()+'.tmp';try{await writeFile(temp,bytes,{mode:0o600,flag:'wx'});await rename(temp,file);}finally{await rm(temp,{force:true}).catch(()=>{});}
 return {bytes,name};
}
export async function installCloudflared(dataDir,signal){
 const cache=resolve(dataDir,'cloudflared',CLOUDFLARED_VERSION);
 // Use an isolated executable and configuration per tunnel. Never use the user's
 // named-tunnel credentials/config or auto-update the verified binary.
 const {bytes,name}=await fetchVerified(cache,signal);signal.throwIfAborted();
 const dir=await mkdtemp(join(tmpdir(),'devlaunch-tunnel-'));
 try{const exe=join(dir,process.platform==='win32'?'cloudflared.exe':'cloudflared');
  await writeFile(exe,name.endsWith('.tgz')?unpackCloudflared(bytes):bytes,{mode:0o700,flag:'wx'});
  const config=join(dir,'config.yml');await writeFile(config,'{}\n',{mode:0o600,flag:'wx'});
  return {exe,config,dir,cleanup:()=>rm(dir,{recursive:true,force:true})};
 }catch(e){await rm(dir,{recursive:true,force:true});throw e;}
}
export function parseTunnelURL(text){
 const match=String(text).match(/https:\/\/[a-z0-9]+(?:-[a-z0-9]+)*\.trycloudflare\.com(?=[\s|"'\x1b]|$)/i);
 return match&&tunnelHostname.test(match[0])?match[0]:null;
}
const pause=ms=>new Promise(ok=>setTimeout(ok,ms));
export class QuickTunnel{
 constructor(dataDir,{install=installCloudflared,spawnProcess=spawn,verify=async(url,signal)=>{const r=await fetch(url,{method:'HEAD',redirect:'manual',signal:AbortSignal.any([signal,AbortSignal.timeout(5000)])});return r.ok;}}={}){
  this.dataDir=dataDir;this.install=install;this.spawnProcess=spawnProcess;this.verify=verify;this.controller=new AbortController();this.child=null;this.bundle=null;this.status='starting';this.url=null;this.error=null;this.finished=false;
 }
 async start(origin,path='/'){
  const target=new URL(origin);if(target.protocol!=='http:'||target.hostname!=='127.0.0.1'||!target.port||target.pathname!=='/'||target.search||target.hash)throw Error('Only an isolated local preview can be shared.');
  if(typeof path!=='string'||!path.startsWith('/')||path.startsWith('//'))throw Error('Invalid preview path.');
  const signal=this.controller.signal;
  try{
   this.bundle=await this.install(this.dataDir,signal);signal.throwIfAborted();
   const env={...process.env};for(const key of Object.keys(env))if(/^(?:TUNNEL_|CF_|CLOUDFLARED_)/i.test(key))delete env[key];
   const args=['tunnel','--config',this.bundle.config,'--no-autoupdate','--url',target.origin,'--http-host-header',target.host];
   const child=this.spawnProcess(this.bundle.exe,args,{cwd:this.bundle.dir,env,shell:false,windowsHide:true,stdio:['ignore','pipe','pipe']});this.child=child;
   let output='',hostname=null,connected=false;
   const capture=chunk=>{output=(output+String(chunk)).slice(-12000);hostname||=parseTunnelURL(output);connected||=/Registered tunnel connection/i.test(output);if(/network is unreachable|no such host|failed to request quick tunnel|connection refused/i.test(output))this.error='Cloudflare connection failed. Check internet access and try again.';};
   child.stdout?.on('data',capture);child.stderr?.on('data',capture);
   child.once('error',e=>{this.error='Cloudflare process error: '+e.message;this.finished=true;});
   child.once('exit',()=>{this.finished=true;this.url=null;if(this.status!=='stopping'&&this.status!=='stopped'){this.status='error';this.error||='Cloudflare tunnel stopped.';}void this.cleanup();});
   const deadline=Date.now()+60000;while(!signal.aborted&&!this.finished&&Date.now()<deadline){
    if(hostname&&connected){
     const url=hostname+path;this.url=url;this.status='warming';this.error=null;
     // The connector is registered; DNS can lag behind. Do not destroy a
     // successful tunnel because this machine cannot resolve its new hostname.
     try{if(await this.verify(url,signal)&&!signal.aborted&&!this.finished)this.status='public';}catch{}
     signal.throwIfAborted();if(this.finished)throw Error('Cloudflare tunnel stopped.');
     if(this.status==='warming')void this.monitorReachability(url);
     return url;
    }
    await pause(500);
   }
   signal.throwIfAborted();throw Error(this.error||'Cloudflare did not register a tunnel within 60 seconds.');
  }catch(e){if(!signal.aborted){this.status='error';this.error=e.message;}await this.stop({preserveError:!signal.aborted});throw e;}
 }
 async monitorReachability(url){
  const signal=this.controller.signal,start=Date.now();
  while(!signal.aborted&&!this.finished&&this.status==='warming'){
   const ms=Date.now()-start<180000?5000:30000;
   await new Promise(ok=>{const timer=setTimeout(done,ms);timer.unref?.();function done(){clearTimeout(timer);signal.removeEventListener('abort',done);ok();}signal.addEventListener('abort',done,{once:true});});
   if(signal.aborted||this.finished)return;
   try{if(await this.verify(url,signal)&&!signal.aborted&&!this.finished){this.status='public';this.error=null;return;}}catch{}
  }
 }
 async cleanup(){const bundle=this.bundle;this.bundle=null;if(bundle)await bundle.cleanup().catch(()=>{});}
 async stop({preserveError=false}={}){
  this.controller.abort();this.url=null;if(!preserveError)this.status='stopping';
  const child=this.child;
  if(child&&!this.finished&&child.exitCode===null&&child.signalCode===null){
   try{child.kill('SIGTERM');}catch{}
   const deadline=Date.now()+2000;while(!this.finished&&child.exitCode===null&&child.signalCode===null&&Date.now()<deadline)await pause(100);
   if(!this.finished&&child.exitCode===null&&child.signalCode===null){try{child.kill('SIGKILL');}catch{}}
  }
  await this.cleanup();if(!preserveError)this.status='stopped';
 }
}
