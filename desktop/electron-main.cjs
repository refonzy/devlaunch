const {app,BrowserWindow,dialog,session,ipcMain,shell}=require('electron');
const {join}=require('node:path');
const {pathToFileURL}=require('node:url');
const {mkdtempSync,rmSync}=require('node:fs');
const {writeFile}=require('node:fs/promises');
const {tmpdir}=require('node:os');
const smoke=process.argv.includes('--smoke'),smokeDir=smoke?mkdtempSync(join(tmpdir(),'devlaunch-smoke-')):null;
if(smokeDir)app.setPath('userData',smokeDir);
let dashboard,win,quitting=false;
if(!smoke&&!app.requestSingleInstanceLock())app.quit();
else{
 app.on('second-instance',()=>{if(win?.isMinimized())win.restore();win?.focus();});
 app.on('window-all-closed',()=>{if(!smoke&&process.platform!=='darwin')app.quit();});
 app.on('activate',()=>{if(!smoke&&dashboard&&!win&&!quitting){createWindow();win.loadURL(dashboard.url);}});
 app.on('before-quit',e=>{if(quitting||!dashboard)return;e.preventDefault();quitting=true;dashboard.close().finally(()=>app.quit());});
 app.whenReady().then(async()=>{
  const {startDashboard}=await import(pathToFileURL(join(__dirname,'app-src/server.js')));
  dashboard=await startDashboard({port:smoke?0:5186,dataDir:join(app.getPath('userData'),'manager'),publicDir:join(__dirname,'public')});
  session.defaultSession.setPermissionRequestHandler((_w,_p,cb)=>cb(false));session.defaultSession.setPermissionCheckHandler(()=>false);
  const trusted=e=>win&&e.sender===win.webContents&&new URL(e.senderFrame.url).origin===dashboard.url;
  ipcMain.handle('devlaunch:choose',async(e,kind)=>{if(!trusted(e)||!['file','folder'].includes(kind))throw Error('Invalid picker request');const r=await dialog.showOpenDialog(win,kind==='file'?{properties:['openFile'],filters:[{name:'HTML files',extensions:['html','htm']}]}:{properties:['openDirectory']});return r.canceled?null:r.filePaths[0];});
  ipcMain.handle('devlaunch:open',async(e,url)=>{if(!trusted(e)||typeof url!=='string'||!dashboard.manager.list().some(p=>p.status==='running'&&(p.url===url||(['public','warming'].includes(p.publicState)&&p.publicURL===url))))throw Error('URL is not an active DevLaunch project');await shell.openExternal(url);return true;});
  ipcMain.handle('devlaunch:releases',async(e)=>{if(!trusted(e))throw Error('Invalid request');await shell.openExternal('https://github.com/refonzy/devlaunch/releases/latest');return true;});
  if(smoke){const file=join(smokeDir,'index.html');await writeFile(file,'<h1>DevLaunch smoke</h1><link rel="stylesheet" href="style.css">');await writeFile(join(smokeDir,'style.css'),'body{color:green}');const p=await dashboard.manager.register(file);const s=await dashboard.manager.start(p.id);const res=await fetch(s.url,{signal:AbortSignal.timeout(10000)});if(!res.ok||!(await res.text()).includes('DevLaunch smoke'))throw Error('Static preview smoke failed');}
  createWindow();await win.loadURL(dashboard.url);
  if(smoke){const ready=await win.webContents.executeJavaScript(`new Promise(resolve=>{let n=0;const tick=()=>{const ok=document.title.includes('DevLaunch')&&!!document.querySelector('#start')&&!!document.querySelector('input[name=visibility][value=public]')&&document.querySelector('#counts')?.textContent?.includes('1 running');if(ok||n++>40)resolve(!!ok);else setTimeout(tick,250);};tick();})`);if(!ready)throw Error('Packaged dashboard did not initialize');console.log('DevLaunch native dashboard and real HTTP preview passed');await finish(0);}
 }).catch(async e=>{if(smoke){console.error(e.stack||e.message);await finish(1);}else{dialog.showErrorBox('DevLaunch could not start',e.message);app.quit();}});
}
function createWindow(){win=new BrowserWindow({width:1180,height:840,minWidth:700,minHeight:550,title:'DevLaunch',backgroundColor:'#101820',show:false,webPreferences:{preload:join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true}});win.webContents.setWindowOpenHandler(()=>({action:'deny'}));const guard=(e,url)=>{if(new URL(url).origin!==dashboard.url)e.preventDefault();};win.webContents.on('will-navigate',guard);win.webContents.on('will-redirect',guard);if(!smoke)win.once('ready-to-show',()=>win?.show());win.on('closed',()=>win=null);}
async function finish(code){quitting=true;win?.destroy();if(dashboard)await dashboard.close();try{rmSync(smokeDir,{recursive:true,force:true});}catch{}app.exit(code);}
