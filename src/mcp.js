import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js';
import {z} from 'zod';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {homedir} from 'node:os';
const sessionFile=process.env.DEVLAUNCH_SESSION_FILE||resolve(homedir(),'.devlaunch/session.json');
async function api(path,method='GET',body){const {url,token}=JSON.parse(await readFile(sessionFile,'utf8'));const u=new URL(url);if(u.protocol!=='http:'||u.hostname!=='127.0.0.1'||!u.port||u.username||u.password||u.pathname!=='/'||u.search||u.hash||!/^[a-f0-9]{64}$/.test(token))throw Error('Invalid DevLaunch session');const r=await fetch(url+'/api/'+path,{method,headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(15000),redirect:'error'});const data=await r.json();if(!r.ok)throw Error(data.error||'Local API failed');return data;}
const wrap=fn=>async a=>{try{return {content:[{type:'text',text:JSON.stringify(await fn(a),null,2)}]};}catch(e){return {isError:true,content:[{type:'text',text:e.message}]};}};
const id=z.string().uuid(),port=z.number().int().min(1024).max(65535).optional();
const s=new McpServer({name:'devlaunch',version:'0.1.0'});
s.registerTool('projects_list',{description:'List only projects explicitly enabled for MCP in the local dashboard, including current status and URL when running.',inputSchema:{},annotations:{readOnlyHint:true}},wrap(()=>api('projects')));
s.registerTool('project_launch',{description:'Launch one already enabled trusted local project by exact ID. No arbitrary paths or shell commands. For a framework server, poll projects_list until status is running.',inputSchema:{id,port},annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false}},wrap(a=>api('projects/'+a.id+'/start','POST',{port:a.port||0})));
s.registerTool('project_stop',{description:'Stop one DevLaunch-owned project by ID. Does not stop unrelated processes. Confirm with the user if the project is in use.',inputSchema:{id},annotations:{readOnlyHint:false,destructiveHint:true,openWorldHint:false}},wrap(a=>api('projects/'+a.id+'/stop','POST',{})));
await s.connect(new StdioServerTransport());
