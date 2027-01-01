import {mkdir,cp,readFile,writeFile} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
const dir=dirname(fileURLToPath(import.meta.url)),root=resolve(dir,'..');
await mkdir(resolve(dir,'app-src'),{recursive:true});await mkdir(resolve(dir,'build'),{recursive:true});await cp(resolve(root,'public'),resolve(dir,'public'),{recursive:true});
for(const f of ['server.js','manager.js','detect.js','static.js','tunnel.js','updates.js'])await cp(resolve(root,'src',f),resolve(dir,'app-src',f));
await writeFile(resolve(dir,'app-src/package.json'),JSON.stringify({type:'module'}));await cp(resolve(root,'LICENSE'),resolve(dir,'LICENSE'));await writeFile(resolve(dir,'build/icon.png'),Buffer.from((await readFile(resolve(dir,'icon.base64'),'utf8')).trim(),'base64'));
console.log('DevLaunch desktop source staged.');
