import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {Vault} from './vault.mjs';
import {syncRuleFiles} from './catalog.mjs';
import {Settings} from './settings.mjs';
import {Processor,testModel} from './models.mjs';
import {Migration} from './migration.mjs';
import {setAutostart} from './windows.mjs';
import {assert,now,writeJson,readJson,exists,inside,parseMemory} from './util.mjs';

import {appRoot,defaultRuntime,connectorNode} from './paths.mjs';
export {appRoot};
export async function createApplication({runtime=defaultRuntime,port=43127,settingsOverride,onQuit}={}){
 await fs.mkdir(runtime,{recursive:true});
 const settings=await new Settings(runtime).open();if(settingsOverride)settings.value={...settings.value,...settingsOverride};
 const v=await new Vault(settings.value.vault).open();
 let syncChain=Promise.resolve();
 const syncCatalogTargets=()=>{
  const task=syncChain.then(async()=>{
   if(process.env.MEMORY_VAULT_CATALOG_SYNC==='0')return{synced:false,results:[]};
   const installation=await readJson(path.join(runtime,'connectors.json'),{});
   const targets=installation?.catalog_sync?.enabled&&Array.isArray(installation.catalog_sync.targets)?installation.catalog_sync.targets:[];
   if(!targets.length)return{synced:false,results:[]};
   const cat=v.catalog({includeProjects:true});
   const results=await syncRuleFiles(targets,cat.markdown,{backup:false});
   return{synced:true,results};
  }).catch(()=>({synced:false,results:[]}));
  syncChain=task;
  return task;
 };
 v.onCatalogDirty=()=>{syncCatalogTargets().catch(()=>{});};
 await v.summaries();await syncCatalogTargets();
 const processor=new Processor(v,settings,runtime),migration=new Migration(v);
 const tokenFile=path.join(runtime,'token');let token;if(await exists(tokenFile))token=(await fs.readFile(tokenFile,'utf8')).trim();else{token=crypto.randomBytes(32).toString('hex');await fs.writeFile(tokenFile,token,{mode:0o600});}
 const equal=value=>{if(typeof value!=='string'||!/^[0-9a-f]{64}$/.test(value))return false;return crypto.timingSafeEqual(Buffer.from(value),Buffer.from(token));};
 const json=(res,code,data)=>{res.writeHead(code,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});res.end(JSON.stringify(data));};
 const readBody=async req=>{let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;assert(size<36*1024*1024,'请求过大',413);chunks.push(chunk);}if(!chunks.length)return{};try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{assert(false,'JSON 请求无效');}};
 let lastScan=0;
 const server=http.createServer(async(req,res)=>{try{
   const host=req.headers.host||'';assert(/^127\.0\.0\.1:\d+$/.test(host),'只允许本机访问',403);const url=new URL(req.url,'http://'+host);const route=url.pathname;const method=req.method;
   res.setHeader('x-content-type-options','nosniff');res.setHeader('referrer-policy','no-referrer');res.setHeader('content-security-policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
   if(route==='/health'){json(res,200,{app:'memory-vault',version:'0.1.0',running:true});return;}
   if(route.startsWith('/api/')){
     const origin=req.headers.origin;if(origin)assert(origin==='http://'+host,'请求来源不允许',403);
     const header=req.headers.authorization?.replace(/^Bearer /,'');const cookie=(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('mv_session='))?.slice(11);
     if(route==='/api/session'&&method==='POST'){const body=await readBody(req);assert(equal(body.token),'访问凭据无效',401);res.setHeader('set-cookie',`mv_session=${token}; HttpOnly; SameSite=Strict; Path=/`);json(res,200,{ok:true});return;}
     assert(equal(header)||equal(cookie),'请从启动入口打开管理界面',401);
     if(method!=='GET'&&!header)assert(req.headers['x-memory-request']==='1','缺少请求标记',403);
     const body=method==='GET'?{}:await readBody(req);
     if(Date.now()-lastScan>2000&&['GET'].includes(method)){await v.refresh();lastScan=Date.now();}
     let result;
     if(route==='/api/state'&&method==='GET')result={vault:v.root,manifest:v.manifest,revision:v.state.revision,roots:v.list(),folders:v.folders,pending:v.memories.filter(m=>m.status==='candidate'),errors:v.errors,paused:settings.value.paused,queue:{pending:v.state.jobs.filter(j=>['pending','retry'].includes(j.status)).length,failed:v.state.jobs.filter(j=>j.status==='failed').length},processor:{busy:processor.busy,error:processor.lastError,lastSuccess:processor.lastSuccess},connectors:v.state.connectors,installation:await readJson(path.join(runtime,'connectors.json'),{}),usage:v.state.usage.slice(-20).reverse()};
     else if(route==='/api/tree'&&method==='GET')result={items:v.list(url.searchParams.get('parent')),summary:url.searchParams.get('parent')?await v.summary(url.searchParams.get('parent')):null};
     else if((route==='/api/remember'||route==='/api/memories'&&body.origin==='explicit'&&body.protected===undefined)&&method==='POST'){const loc=await v.location(body.folder+'/item.md');result=await v.ingest({client:body.client||'manual',role:'user',text:body.body,project_id:loc.project_id,requested_folder:body.folder,requested_title:body.title,event_id:body.event_id});processor.tick().catch(()=>{});}
     else if(route==='/api/memories'&&method==='POST')result=await v.create(body);
     else if(route==='/api/job'&&method==='GET'){result=v.state.jobs.find(j=>j.id===url.searchParams.get('id'));assert(result,'整理任务不存在',404);}
     else if(route==='/api/memory'&&method==='GET'){result=v.get(url.searchParams.get('id'));const client=url.searchParams.get('client');if(client)await v.recordUsage({client,action:'get',project_id:result.project_id||null,matched:[{id:result.id,path:result.path}],provided:[result.id],stage:'provided_to_connector'});}
     else if(route==='/api/memory'&&method==='PATCH')result=await v.revise(body.id,body);
     else if(route==='/api/forget'&&method==='POST')result=await v.forget(body.id);
     else if(route==='/api/history'&&method==='GET')result=await v.history(url.searchParams.get('id'));
     else if(route==='/api/raw'&&method==='GET'){const m=v.get(url.searchParams.get('id'));result={text:await fs.readFile(await inside(v.root,m.path),'utf8')};}
     else if(route==='/api/source'&&method==='GET'){const m=v.get(url.searchParams.get('id'));result=[];for(const source of m.source_ids||[])result.push(await readJson(await inside(v.root,'.memory/sources/'+source+'.json'),{id:source,status:'missing'}));}
     else if(route==='/api/folders'&&method==='POST')result=await v.createFolder(body.parent,body.name,{project:body.parent==='项目记忆'});
     else if(route==='/api/search'&&method==='GET')result=v.search(url.searchParams.get('q')||'',{all:true,limit:100});
     else if(route==='/api/catalog'&&method==='GET'){await v.refresh();const project_id=url.searchParams.get('project_id')||v.projectFor(url.searchParams.get('cwd'),settings.value.bindings);const includeProjects=url.searchParams.get('include_projects')!=='0';result=v.catalog({project_id,includeProjects});const client=url.searchParams.get('client');if(client){const action=url.searchParams.get('action')==='initialize'?'initialize':'catalog';const listed=[...result.global,...result.projects.flatMap(p=>p.items)];await v.recordUsage({client,action,project_id,matched:listed.map(m=>({id:m.id,path:m.path})),provided:listed.map(m=>m.id),stage:'provided_to_connector'});}}
     else if(route==='/api/settings'&&method==='GET')result=settings.public();
     else if(route==='/api/settings'&&method==='PUT'){result=await settings.save(body);processor.tick().catch(()=>{});}
     else if(route==='/api/autostart'&&method==='POST'){assert(typeof body.enabled==='boolean','开关无效');result=await setAutostart(body.enabled);await settings.save({autostart:body.enabled});}
     else if(route==='/api/test-model'&&method==='POST'){assert(['processing','embedding'].includes(body.kind),'模型类别无效');result=await testModel(settings.config(body.kind,body.config),body.kind);}
     else if(route==='/api/ingest'&&method==='POST'){body.project_id||=v.projectFor(body.cwd,settings.value.bindings);result=await v.ingest(body,{paused:settings.value.paused});processor.tick().catch(()=>{});}
     else if(route==='/api/context'&&method==='POST'){
       const project_id=body.project_id||v.projectFor(body.cwd,settings.value.bindings);result=await v.context(body.query||'',{project_id,client:body.client,session_id:body.session_id,budget:6500});
       if(settings.value.embedding.provider!=='off')try{const ranked=await processor.semantic(body.query||'',project_id);for(const m of ranked){if(!result.usage.provided.includes(m.id)&&result.text.length+m.body.length<6500){result.text+=`\n[${m.id}] ${m.path}\n${m.body}\n`;result.usage.provided.push(m.id);}}}catch{result.warning='语义检索暂不可用，已使用全文检索';}
     }
     else if(route==='/api/context/provided'&&method==='POST'){await v.recordProvided(body.usage_id);result={ok:true};}
     else if(route==='/api/jobs/retry'&&method==='POST'){for(const j of v.state.jobs)if(j.status==='failed'){j.status='pending';j.attempts=0;delete j.retry_at;}await processor.persistState();processor.tick().catch(()=>{});result={ok:true};}
     else if(route==='/api/reindex'&&method==='POST'){await v.refresh();await v.summaries();await syncCatalogTargets();await processor.clearVectors();result={memories:v.memories.length,errors:v.errors};}
     else if(route==='/api/mcp-config'&&method==='GET'){const serverConfig={command:connectorNode,args:[path.join(appRoot,'connectors','mcp.mjs')],env:{MEMORY_VAULT_RUNTIME:runtime.replaceAll('\\','/')}};result={mcpServers:{memory_vault:serverConfig},json:JSON.stringify({mcpServers:{memory_vault:serverConfig}},null,2)};}
     else if(route==='/api/compact'&&method==='POST'){result=await v.compact({clearCandidates:!!body.clearCandidates});await processor.clearVectors();await syncCatalogTargets();}
     else if(route==='/api/export'&&method==='POST'){const output=await migration.export(body);res.writeHead(200,{'content-type':'application/zip','content-disposition':'attachment; filename="MyMemory.memory.zip"'});res.end(output.buffer);return;}
     else if(route==='/api/import/preview'&&method==='POST')result=await migration.preview(Buffer.from(body.data||'','base64'));
     else if(route==='/api/import/apply'&&method==='POST')result=await migration.apply(body.id,body.policy);
     else if(route==='/api/quit'&&method==='POST'){json(res,200,{ok:true});setTimeout(()=>onQuit?onQuit():application.close().then(()=>process.exit(0),()=>process.exit(1)),50);return;}
     else assert(false,'接口不存在',404);
     json(res,200,result);return;
   }
   const files={'/':'index.html','/app.js':'app.js','/style.css':'style.css'};assert(files[route],'页面不存在',404);const file=files[route];let content;try{content=await fs.readFile(path.join(appRoot,'web',file));}catch(e){if(e.code==='ENOENT')assert(false,'页面资源不存在',404);throw e;}res.writeHead(200,{'content-type':file.endsWith('.js')?'text/javascript; charset=utf-8':file.endsWith('.css')?'text/css; charset=utf-8':'text/html; charset=utf-8','cache-control':'no-store'});res.end(content);
 }catch(e){if(!res.headersSent)json(res,e.status||500,{error:e.status?e.message:'操作未完成：'+String(e.message).replace(/Bearer\s+\S+/g,'[redacted]').slice(0,180)});else res.end();}});
 try{await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});}catch(e){await v.close();throw e;}
 const address=`http://127.0.0.1:${server.address().port}`;await writeJson(path.join(runtime,'service.json'),{pid:process.pid,url:address,vault:v.root,started_at:now()});processor.start();
 const application={v,settings,processor,migration,server,token,url:address,async close(){processor.stop();await syncChain.catch(()=>{});await new Promise(r=>server.close(r));await v.close();}};return application;
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const app=await createApplication({port:Number(process.env.MEMORY_VAULT_PORT||43127)});console.log('Memory Vault listening at '+app.url);
 let stopping=false;for(const signal of ['SIGINT','SIGTERM'])process.on(signal,async()=>{if(stopping)return;stopping=true;await app.close();process.exit(0);});
}
