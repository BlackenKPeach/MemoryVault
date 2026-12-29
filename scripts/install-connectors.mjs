import fs from 'node:fs/promises';
import {defaultRuntime,defaultVault,connectorNode} from '../src/paths.mjs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {configureDsh} from '../src/connector-config.mjs';
import {buildCatalog,scanCatalogFromDisk,resolveRuleTargets,planRuleFileSync,syncRuleFiles} from '../src/catalog.mjs';
import {exists,writeJson,readJson,atomic,now} from '../src/util.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');

async function loadCatalog(){
 try{
  const service=await readJson(path.join(defaultRuntime,'service.json'),null);
  const token=(await fs.readFile(path.join(defaultRuntime,'token'),'utf8').catch(()=>'')).trim();
  if(service?.url&&/^http:\/\/127\.0\.0\.1:\d+$/.test(service.url)&&token){
   const res=await fetch(service.url+'/api/catalog?include_projects=1',{headers:{authorization:'Bearer '+token},signal:AbortSignal.timeout(1200)});
   if(res.ok){
    const data=await res.json();
    if(typeof data?.markdown==='string')return data;
   }
  }
 }catch{}
 try{
  const settings=await readJson(path.join(defaultRuntime,'settings.json'),{});
  const vaultDir=settings?.vault||defaultVault;
  if(vaultDir&&await exists(vaultDir)){
   return await scanCatalogFromDisk(vaultDir,{includeProjects:true});
  }
 }catch{}
 return buildCatalog([],[],0);
}

async function readJsonObject(file,label){
 if(!await exists(file))return{exists:false,raw:'',data:null};
 const raw=await fs.readFile(file,'utf8');
 const cleaned=raw.replace(/^\uFEFF/,'');
 if(!cleaned.trim())return{exists:true,raw,data:{}};
 try{
  const parsed=JSON.parse(cleaned);
  if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw new Error('根节点必须是 JSON 对象');
  return{exists:true,raw,data:parsed};
 }catch(e){
  throw new Error(label+'解析失败，未修改：'+file+'（'+e.message+'）');
 }
}

async function install(){
 const home=process.env.MEMORY_CONNECTOR_HOME||os.homedir();
 const hookFile=path.join(home,'.codex/hooks.json');
 const plans=[];
 for(const profile of ['desktop','web']){
  const file=path.join(home,'.dsh/profiles',profile,'cordis.patch.yml');
  if(!await exists(file))continue;
  const text=await fs.readFile(file,'utf8');
  const next=configureDsh(text,path.join(root,'connectors/dsh-plugin.mjs').replaceAll('\\','/'),file).text;
  plans.push({profile,file,text,next});
 }

 const codexHooksState=await readJsonObject(hookFile,'Codex Hooks 配置');
 if(codexHooksState.data){
  const h=codexHooksState.data.hooks;
  if(h!==undefined&&h!==null&&(typeof h!=='object'||Array.isArray(h))){
   throw new Error('Codex Hooks 配置解析失败，未修改：'+hookFile+'（hooks 必须是 JSON 对象）');
  }
  if(h&&typeof h==='object'){
   for(const event of ['UserPromptSubmit','Stop','SessionStart']){
    const groups=h[event];
    if(groups!==undefined&&groups!==null&&!Array.isArray(groups)){
     throw new Error('Codex Hooks 配置解析失败，未修改：'+hookFile+'（hooks.'+event+' 必须是数组）');
    }
   }
  }
 }

 const geminiDir=path.join(home,'.gemini');
 const geminiPresent=await exists(geminiDir);
 const geminiMcpFile=path.join(geminiDir,'config','mcp_config.json');
 const geminiHooksFile=path.join(geminiDir,'config','hooks.json');
 let geminiMcpState={exists:false,raw:'',data:null};
 let geminiHooksState={exists:false,raw:'',data:null};
 if(geminiPresent){
  geminiMcpState=await readJsonObject(geminiMcpFile,'Antigravity MCP 配置');
  if(geminiMcpState.data){
   const servers=geminiMcpState.data.mcpServers;
   if(servers!==undefined&&servers!==null&&(typeof servers!=='object'||Array.isArray(servers))){
    throw new Error('Antigravity MCP 配置解析失败，未修改：'+geminiMcpFile+'（mcpServers 必须是 JSON 对象）');
   }
  }
  geminiHooksState=await readJsonObject(geminiHooksFile,'Antigravity Hooks 配置');
 }

 const preflightTargets=await resolveRuleTargets(home);
 const catalog=await loadCatalog();
 await planRuleFileSync(preflightTargets,catalog.markdown);

 const hooks=codexHooksState.data?structuredClone(codexHooksState.data):{hooks:{}};
 if(!hooks.hooks||typeof hooks.hooks!=='object'||Array.isArray(hooks.hooks))hooks.hooks={};
 const command=`"${connectorNode}" "${path.join(root,'connectors/codex-hook.mjs')}"`;
 for(const event of ['UserPromptSubmit','Stop','SessionStart']){
  const groups=Array.isArray(hooks.hooks[event])?hooks.hooks[event]:[];
  const nextGroups=[];
  for(const group of groups){
   if(!group||typeof group!=='object')continue;
   const orig=Array.isArray(group.hooks)?group.hooks:[];
   const hadOurs=orig.some(h=>String(h?.command||'').includes('codex-hook.mjs'));
   const kept=orig.filter(h=>!String(h?.command||'').includes('codex-hook.mjs'));
   if(hadOurs&&kept.length===0)continue;
   group.hooks=kept;
   nextGroups.push(group);
  }
  nextGroups.push({hooks:[{type:'command',command,timeout:8,...(event==='Stop'?{}:{additionalContextLimit:2500})}]});
  hooks.hooks[event]=nextGroups;
 }
 const nextCodexHooks=JSON.stringify(hooks,null,2)+'\n';
 if(nextCodexHooks!==codexHooksState.raw){
  if(codexHooksState.exists)await fs.copyFile(hookFile,hookFile+'.memory-vault-backup-'+Date.now());
  await atomic(hookFile,nextCodexHooks);
 }

 const codexConfig=path.join(home,'.codex/config.toml');
 const existingConfig=await fs.readFile(codexConfig,'utf8').catch(e=>{if(e.code==='ENOENT')return'';throw e;});
 const header='[mcp_servers.memory_vault]';
 const entries='command = '+JSON.stringify(connectorNode)+'\nargs = ['+JSON.stringify(path.join(root,'connectors/mcp.mjs'))+']\n';
 const section=/^\[mcp_servers\.memory_vault\]\s*\r?\n([\s\S]*?)(?=^\[|(?![\s\S]))/m;
 const updated=section.test(existingConfig)?existingConfig.replace(section,(_all,body)=>header+'\n'+body.replace(/^(?:command|args)\s*=.*(?:\r?\n|$)/gm,'').trimEnd()+'\n'+entries):existingConfig.trimEnd()+'\n\n'+header+'\n'+entries;
 if(updated!==existingConfig){
  if(await exists(codexConfig))await fs.copyFile(codexConfig,codexConfig+'.memory-vault-backup-'+Date.now());
  await atomic(codexConfig,updated);
 }

 let antigravityStatus=null;
 if(geminiPresent){
  const config=geminiMcpState.data?structuredClone(geminiMcpState.data):{};
  const existingServers=config.mcpServers&&typeof config.mcpServers==='object'&&!Array.isArray(config.mcpServers)?config.mcpServers:{};
  config.mcpServers={...existingServers,memory_vault:{command:connectorNode,args:[path.join(root,'connectors/mcp.mjs')],env:{MEMORY_VAULT_RUNTIME:defaultRuntime.replaceAll('\\','/'),MEMORY_VAULT_CLIENT:'antigravity'}}};
  const nextGemini=JSON.stringify(config,null,2)+'\n';
  const mcpChanged=nextGemini!==geminiMcpState.raw;
  if(mcpChanged){
   if(geminiMcpState.raw)await fs.copyFile(geminiMcpFile,geminiMcpFile+'.memory-vault-backup-'+Date.now());
   await atomic(geminiMcpFile,nextGemini);
  }

  const antigravityHookPath=path.join(root,'connectors/antigravity-hook.mjs');
  const runtimeArg=defaultRuntime.replaceAll('\\','/');
  const agHookCmd=process.platform==='win32'
   ? `call "${connectorNode}" "${antigravityHookPath}" --runtime "${runtimeArg}"`
   : `"${connectorNode}" "${antigravityHookPath}" --runtime "${runtimeArg}"`;
  const hooksConfig=geminiHooksState.data?structuredClone(geminiHooksState.data):{};
  hooksConfig['memory-vault']={
   enabled:true,
   PreInvocation:[{type:'command',command:agHookCmd,timeout:8}],
   SessionStart:[{type:'command',command:agHookCmd,timeout:8}]
  };
  const nextGeminiHooks=JSON.stringify(hooksConfig,null,2)+'\n';
  const hooksChanged=nextGeminiHooks!==geminiHooksState.raw;
  if(hooksChanged){
   if(geminiHooksState.raw)await fs.copyFile(geminiHooksFile,geminiHooksFile+'.memory-vault-backup-'+Date.now());
   await atomic(geminiHooksFile,nextGeminiHooks);
  }

  antigravityStatus={
   status:(mcpChanged||hooksChanged)?'installed_restart_required':'already_installed',
   file:geminiMcpFile,
   hooks_file:geminiHooksFile,
   hooks_status:hooksChanged?'installed_restart_required':'already_installed'
  };
 }

 const profiles=[];
 for(const {profile,file,text,next} of plans){
  if(next!==text){await fs.copyFile(file,file+'.memory-vault-backup-'+Date.now());await atomic(file,next);}
  profiles.push({profile,status:next!==text?'installed_restart_required':'already_installed'});
 }

 const targets=await resolveRuleTargets(home);
 const ruleResults=await syncRuleFiles(targets,catalog.markdown,{backup:true});

 await writeJson(path.join(defaultRuntime,'connectors.json'),{
  codex:{status:'installed_trust_required',file:hookFile},
  dsh:profiles,
  ...(antigravityStatus?{antigravity:antigravityStatus}:{}),
  catalog_sync:{enabled:true,targets:targets.map(t=>({client:t.client,file:t.file})),results:ruleResults},
  at:now()
 });
 console.log(JSON.stringify({codex:'Hooks 已配置，需在 Codex /hooks 审阅信任；重开会话后生效',dsh:profiles,...(antigravityStatus?{antigravity:antigravityStatus}:{}),catalog_sync:ruleResults}));
}
install().catch(error=>{console.error(error.message);process.exitCode=1;});
