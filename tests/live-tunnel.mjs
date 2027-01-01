// Opt-in external integration smoke test. Only generated, nonsensitive content
// is exposed, for the lifetime of the test; the real URL is never printed.
import {mkdtemp,writeFile,mkdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {serveStatic} from '../src/static.js';
import {QuickTunnel} from '../src/tunnel.js';
const dir=await mkdtemp(join(tmpdir(),'devlaunch-live-')),root=join(dir,'sample');
await mkdir(root);await writeFile(join(root,'index.html'),'<h1>DevLaunch Cloudflare smoke test</h1>');await writeFile(join(root,'style.css'),'body{color:blue}');await writeFile(join(root,'secret.json'),'PRIVATE_FIXTURE');
const s=await serveStatic({root,publicShare:true});const tunnel=new QuickTunnel(join(dir,'cache'));
try{
 const url=await tunnel.start(new URL(s.url).origin);console.log('Cloudflare allocated and registered an accountless tunnel.');
 for(let n=0;n<30&&tunnel.status==='warming';n++)await new Promise(ok=>setTimeout(ok,5000));
 if(tunnel.status!=='public')throw Error('Tunnel registered, but external DNS/HTTPS was not reachable during the test.');
 const r=await fetch(url,{signal:AbortSignal.timeout(15000)});if(!r.ok||!(await r.text()).includes('DevLaunch Cloudflare smoke test'))throw Error('Public preview content mismatch');
 const origin=new URL(url).origin,css=await fetch(origin+'/style.css',{signal:AbortSignal.timeout(15000)});if(!css.ok||!(await css.text()).includes('color:blue'))throw Error('Public asset unavailable');
 const secret=await fetch(origin+'/secret.json',{signal:AbortSignal.timeout(15000)});if(secret.status===200)throw Error('Private fixture was exposed');
 console.log('Live Cloudflare HTTPS HTML, linked assets and sensitive-file rejection passed.');
 await tunnel.stop();await s.close();console.log('Tunnel and isolated origin stopped.');
}catch(e){console.error('Live Cloudflare smoke failed:',e.message);process.exitCode=1;}
finally{await tunnel.stop();await s.close().catch(()=>{});await rm(dir,{recursive:true,force:true});}
