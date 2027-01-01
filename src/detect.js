import {stat,realpath,readFile,access} from 'node:fs/promises';
import {resolve,dirname,basename,extname,isAbsolute,delimiter,join} from 'node:path';
import {constants} from 'node:fs';
import {within} from './static.js';
async function file(p){try{return (await stat(p)).isFile();}catch{return false;}}
async function json(p){try{const s=await stat(p);if(s.size>1024*1024)return {};return JSON.parse(await readFile(p,'utf8'));}catch{return {};}}
function framework(pkg){const d={...pkg.dependencies,...pkg.devDependencies};if(d.vite)return 'vite';if(d.next)return 'next';if(d['react-scripts'])return 'cra';return null;}
export async function inspectPath(path,mode='auto'){
 if(typeof path!=='string'||!isAbsolute(path)||path.length>4096||!['auto','static','vite','next','cra','django','flask','fastapi'].includes(mode))throw Error('Choose an absolute project path and a valid mode.');
 const full=await realpath(path);const s=await stat(full);
 if(s.isFile()){if(!['.html','.htm'].includes(extname(full).toLowerCase()))throw Error('Individual file support is for .html or .htm. Choose a project folder for other frameworks.');return {path:full,root:dirname(full),entry:full,kind:'static',name:basename(full),detail:'HTML file and neighboring assets'};}
 if(!s.isDirectory())throw Error('Choose an HTML file or folder.');
 const pkg=await json(resolve(full,'package.json')),fw=framework(pkg);
 let kind=mode==='auto'?fw:mode;
 if(mode==='auto'&&!kind){if(await file(resolve(full,'manage.py')))kind='django';else{const rp=resolve(full,'requirements.txt');const req=await stat(rp).then(s=>s.size<1024*1024?readFile(rp,'utf8'):'').catch(()=> '');if(/\bflask\b/i.test(req)&&await file(resolve(full,'app.py')))kind='flask';else if(/\b(?:fastapi|uvicorn)\b/i.test(req)&&await file(resolve(full,'main.py')))kind='fastapi';}}
 if(kind&&kind!=='static'){
  const modules={vite:'node_modules/vite/bin/vite.js',next:'node_modules/next/dist/bin/next',cra:'node_modules/react-scripts/bin/react-scripts.js'};
  if(modules[kind]){const module=resolve(full,modules[kind]);return {path:full,root:full,kind,name:basename(full),detail:kind==='vite'?'Vite / React':kind==='next'?'Next.js':'Create React App',module,ready:await file(module),trust:true};}
  const entry=kind==='django'?'manage.py':kind==='flask'?'app.py':'main.py';return {path:full,root:full,kind,name:basename(full),detail:kind==='django'?'Django':kind==='flask'?'Flask':'FastAPI / Uvicorn',ready:await file(resolve(full,entry)),trust:true};
 }
 for(const dir of [full,resolve(full,'dist'),resolve(full,'build'),resolve(full,'public')])if(await file(resolve(dir,'index.html'))&&within(full,await realpath(dir)))return {path:full,root:await realpath(dir),entry:null,kind:'static',name:basename(full),detail:dir===full?'Static folder':'Built static site ('+basename(dir)+')'};
 throw Error('No supported framework or index.html found. Choose a specific HTML file, a built folder, or a supported Python mode.');
}
async function executable(names){const search=(process.env.PATH||'').split(delimiter).filter(Boolean);if(process.platform==='darwin')search.push('/opt/homebrew/bin','/usr/local/bin','/usr/bin');if(process.platform==='win32'&&process.env.ProgramFiles)search.push(join(process.env.ProgramFiles,'nodejs'));for(const n of names){if(isAbsolute(n)){try{await access(n,constants.X_OK);return n;}catch{}continue;}for(const d of search){const p=join(d,n);try{await access(p,constants.X_OK);if((await stat(p)).isFile())return p;}catch{}}}return null;}
export async function commandFor(p,port){
 if(!p.ready)throw Error('Project dependencies or entry point are missing. Install them yourself, then refresh the project.');
 if(['vite','next','cra'].includes(p.kind)){
  const node=await executable(process.platform==='win32'?['node.exe']:['node']);if(!node)throw Error('Install Node.js and make it available on PATH.');
  const args=p.kind==='vite'?[p.module,'--host','127.0.0.1','--port',String(port),'--strictPort']:p.kind==='next'?[p.module,'dev','--hostname','127.0.0.1','--port',String(port)]:[p.module,'start'];return {exe:node,args,env:{HOST:'127.0.0.1',PORT:String(port),BROWSER:'none',CI:'true'}};
 }
 const venv=process.platform==='win32'?resolve(p.root,'.venv/Scripts/python.exe'):resolve(p.root,'.venv/bin/python');const py=await executable([venv,...(process.platform==='win32'?['python.exe']:['python3','python'])]);if(!py)throw Error('Install Python or create a .venv in the selected folder.');
 const args=p.kind==='django'?['manage.py','runserver','127.0.0.1:'+port,'--noreload']:p.kind==='flask'?['-m','flask','--app','app','run','--host','127.0.0.1','--port',String(port),'--no-reload']:['-m','uvicorn','main:app','--host','127.0.0.1','--port',String(port)];return {exe:py,args,env:{PYTHONUNBUFFERED:'1'}};
}
export function describePlan(p){return p.kind==='static'?'Serve only supported files in '+p.root+' on a loopback address. No project code is executed by the launcher.':p.kind==='vite'?'Run the installed Vite CLI with --host 127.0.0.1 and a free port. Project config/plugins can execute code.':p.kind==='next'?'Run the installed Next.js CLI with --hostname 127.0.0.1. Project code can execute.':p.kind==='cra'?'Run installed react-scripts with HOST=127.0.0.1 and a free port. Project code can execute.':'Run the installed Python framework without reload, bound to 127.0.0.1. Project code can execute.';}
