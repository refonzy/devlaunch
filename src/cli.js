import {resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {LaunchManager} from './manager.js';
const args=process.argv.slice(2);if(!args.length||args.includes('--help')){console.log('Usage: node src/cli.js <HTML file or project folder> [--port 3000] [--mode static|vite|next|cra|django|flask|fastapi] [--trust]\n--trust explicitly permits executing a local framework project. Static HTML requires no trust flag.');process.exit(0);}
const path=resolve(args[0]);let port=0,mode='auto',trust=false;for(let i=1;i<args.length;i++){if(args[i]==='--port')port=Number(args[++i]);else if(args[i]==='--mode')mode=args[++i];else if(args[i]==='--trust')trust=true;else throw Error('Unknown option '+args[i]);}
const temp=await mkdtemp(join(tmpdir(),'devlaunch-cli-')),m=await new LaunchManager(temp).init();let closing=false;async function close(code=0){if(closing)return;closing=true;clearInterval(timer);await m.close();await rm(temp,{recursive:true,force:true});process.exit(code);}let timer;
try{const p=await m.register(path,mode);console.log(p.plan);const s=await m.start(p.id,{port,approved:trust});if(s.status==='running')console.log(s.url);let last=s.status;timer=setInterval(()=>{const p=m.list()[0];if(p.status!==last){last=p.status;if(p.status==='running')console.log(p.url);else if(p.status==='error'||p.status==='stopped'){console.error(m.logs(p.id).join('\n'));void close(p.status==='error'?1:0);}}},350);for(const sig of ['SIGINT','SIGTERM'])process.on(sig,()=>void close());}catch(e){console.error(e.message);await close(1);}
