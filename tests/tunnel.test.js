import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,mkdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {createHash} from 'node:crypto';
import {QuickTunnel,parseTunnelURL,verifiedPackage,unpackCloudflared} from '../src/tunnel.js';
import {gzipSync} from 'node:zlib';
import {startDashboard} from '../src/server.js';
import {compareVersions,checkUpdate,RELEASE_API} from '../src/updates.js';
const tick=ms=>new Promise(r=>setTimeout(r,ms));
test('official package pin and checksum verification',()=>{
 const b=Buffer.from('official fixture'),hash=createHash('sha256').update(b).digest('hex');
 assert.equal(verifiedPackage(b,b.length,hash),true);assert.equal(verifiedPackage(b,b.length+1,hash),false);assert.equal(verifiedPackage(Buffer.from('changed fixture'),b.length,hash),false);
 const exe=Buffer.alloc(2048,7),head=Buffer.alloc(512);head.write('cloudflared');head.write(exe.length.toString(8).padStart(11,'0')+'\0',124);head[156]=48;assert.deepEqual(unpackCloudflared(gzipSync(Buffer.concat([head,exe,Buffer.alloc(1024)]))),exe);
});
test('tunnel URL parsing rejects arbitrary or lookalike hosts',()=>{
 assert.equal(parseTunnelURL('| https://fast-clean-site.trycloudflare.com |'),'https://fast-clean-site.trycloudflare.com');
 for(const input of ['http://bad.trycloudflare.com','https://evil.com','https://evil.trycloudflare.com.evil.com','https://evil.trycloudflare.com@evil.com','https://evil.trycloudflare.com:9999'])assert.equal(parseTunnelURL(input),null,input);
});
test('QuickTunnel uses isolated verified process, real readiness check, and terminates',async()=>{
 const child=new EventEmitter();child.stdout=new PassThrough();child.stderr=new PassThrough();child.exitCode=null;child.signalCode=null;let stopped=false,cleaned=false,ready=0,argv;
 child.kill=()=>{stopped=true;child.exitCode=0;child.emit('exit',0);return true;};
 const t=new QuickTunnel('/test',{install:async()=>({exe:'/verified/cloudflared',config:'/test/config.yml',dir:'/test',cleanup:async()=>{cleaned=true;}}),spawnProcess:(exe,args,opts)=>{assert.equal(exe,'/verified/cloudflared');assert.equal(opts.shell,false);argv=args;setTimeout(()=>child.stderr.write('https://clean-test.trycloudflare.com \nRegistered tunnel connection'),20);return child;},verify:async(url)=>{ready++;assert.equal(url,'https://clean-test.trycloudflare.com/page.html');return true;}});
 await assert.rejects(t.start('https://example.com','/'),/isolated/);
 assert.equal(await t.start('http://127.0.0.1:19999','/page.html'),'https://clean-test.trycloudflare.com/page.html');
 assert.equal(t.status,'public');assert.ok(ready);assert.ok(argv.includes('--http-host-header'));assert.ok(argv.includes('127.0.0.1:19999'));
 await t.stop();assert.equal(t.url,null);assert.equal(stopped,true);assert.equal(cleaned,true);
});
test('private by default, public origin is separate, agent cannot publish, stop revokes',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'devlaunch-public-'));const project=join(dir,'project');await mkdir(project);await writeFile(join(project,'demo.html'),'<h1>Public fixture only</h1>');await writeFile(join(project,'style.css'),'body{color:blue}');await writeFile(join(project,'secret.json'),'secret');await writeFile(join(project,'notes.txt'),'private notes');
 let originURL=null,stopCount=0;
 const d=await startDashboard({port:0,dataDir:join(dir,'data'),managerOptions:{tunnelFactory:()=>({status:'starting',url:null,error:null,async start(origin,path){originURL=origin+path;assert.match(await(await fetch(originURL)).text(),/Public fixture/);this.url='https://clean-test.trycloudflare.com'+path;this.status='public';},async stop(){stopCount++;this.status='stopped';this.url=null;}})}});
 t.after(async()=>{await d.close();await rm(dir,{recursive:true,force:true});});
 const token=(await(await fetch(d.url+'/api/session',{headers:{'Sec-Fetch-Site':'same-origin'}})).json()).token,agent=(await import('node:fs/promises')).readFile;const agentToken=JSON.parse(await agent(d.sessionFile,'utf8')).token;
 async function api(path,method='GET',body,auth=token){let r=await fetch(d.url+'/api/'+path,{method,headers:{Authorization:'Bearer '+auth,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});return {code:r.status,data:await r.json()};}
 const p=(await api('projects','POST',{path:join(project,'demo.html')})).data.project;const id='projects/'+p.id;
 let s=(await api(id+'/start','POST',{})).data.project;const privateURL=s.url;assert.equal(s.publicState,'private');assert.equal(s.publicURL,null);assert.equal(originURL,null);
 await api(id+'/allow','POST',{allow:true});assert.notEqual((await api(id+'/share','POST',{approved:true},agentToken)).code,200);assert.equal((await api(id+'/share','POST',{})).code,400);
 assert.equal((await api(id+'/share','POST',{approved:true})).code,200);
 for(let n=0;n<40&&s.publicState!=='public';n++){await tick(50);s=(await api('projects')).data.projects[0];}assert.equal(s.publicState,'public');assert.match(s.publicURL,/trycloudflare\.com\/demo.html$/);
 assert.notEqual(new URL(originURL).port,new URL(privateURL).port);
 const pub=new URL(originURL).origin;assert.equal((await fetch(pub+'/style.css')).status,200);assert.equal((await fetch(pub+'/secret.json')).status,403);assert.equal((await fetch(pub+'/notes.txt')).status,403);assert.equal((await fetch(pub+'/api/session')).status,404);assert.equal((await fetch(pub+'/demo.html',{method:'POST'})).status,405);assert.equal((await api('projects','GET',undefined,agentToken)).data.projects[0].publicURL,undefined);
 await api(id+'/unshare','POST',{});assert.equal(stopCount,1);await assert.rejects(fetch(originURL));assert.equal((await fetch(privateURL)).status,200);
 await api(id+'/share','POST',{approved:true});for(let n=0;n<40;n++){await tick(30);if((await api('projects')).data.projects[0].publicState==='public')break;}
 await api(id+'/stop','POST',{});assert.equal(stopCount,2);await assert.rejects(fetch(privateURL));await assert.rejects(fetch(originURL));
});
test('manual update check compares semantic versions and uses only official release page',async()=>{
 assert.equal(compareVersions('0.10.0','0.2.0'),1);assert.equal(compareVersions('v0.2.1','0.2.1'),0);assert.equal(compareVersions('0.1.9','0.2.0'),-1);
 const r=await checkUpdate(async url=>{assert.equal(url,RELEASE_API);return {ok:true,json:async()=>({tag_name:'v0.3.0',html_url:'https://evil.example/'})};});assert.equal(r.available,true);assert.equal(r.url,'https://github.com/refonzy/devlaunch/releases/latest');
});

test('registered tunnel remains alive while DNS warms, and remains immediately revocable',async()=>{
 const c=new EventEmitter();c.stdout=new PassThrough();c.stderr=new PassThrough();c.exitCode=null;c.signalCode=null;let killed=false;
 c.kill=()=>{killed=true;c.exitCode=0;c.emit('exit',0);return true;};
 const t=new QuickTunnel('/test',{install:async()=>({exe:'/verified/cloudflared',config:'/test/config.yml',dir:'/test',cleanup:async()=>{}}),spawnProcess:()=>{setTimeout(()=>c.stderr.write('https://warming-link.trycloudflare.com \nRegistered tunnel connection'),20);return c;},verify:async()=>false});
 const url=await t.start('http://127.0.0.1:12345','/');assert.equal(url,'https://warming-link.trycloudflare.com/');assert.equal(t.status,'warming');assert.equal(killed,false);await t.stop();assert.equal(killed,true);assert.equal(t.url,null);
});
