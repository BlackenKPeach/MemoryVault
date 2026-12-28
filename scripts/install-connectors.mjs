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

 const geminiDir=path.join(home,'.gemini');
 const geminiPresent=await exists(geminiDir);
 const geminiMcpFile=path.join(geminiDir,'config','mcp_config.json');
 let geminiMcpExisting='',geminiMcpData=null;
 if(geminiPresent&&await exists(geminiMcpFile)){
  geminiMcpExisting=await fs.readFile(geminiMcpFile,'utf8');
  try{
   const parsed=JSON.parse(geminiMcpExisting);
   if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw new Error('根节点必须是 JSON 对象');
   if(parsed.mcpServers!==undefined&&(!parsed.mcpServers||typeof parsed.mcpServers!=='object'||Array.isArray(parsed.mcpServers)))throw new Error('mcpServers 必须是 JSON 对象');
   geminiMcpData=parsed;
  }catch(e){
   throw new Error('Antigravity MCP 配置解析失败，未修改：'+geminiMcpFile+'（'+e.message+'）');
  }
 }

 const preflightTargets=await resolveRuleTargets(home);
 const catalog=await loadCatalog();
 await planRuleFileSync(preflightTargets,catalog.markdown);

 const hooks=await readJson(hookFile,{hooks:{}});
 hooks.hooks||={};
 const command=`"${connectorNode}" "${path.join(root,'connectors/codex-hook.mjs')}"`;
 if(await exists(hookFile))await fs.copyFile(hookFile,hookFile+'.memory-vault-backup-'+Date.now());
 for(const event of ['UserPromptSubmit','Stop','SessionStart']){
  const groups=hooks.hooks[event]||=[];
  const nextGroups=[];
  for(const group of groups){
   const orig=Array.isArray(group.hooks)?group.hooks:[];
   const hadOurs=orig.some(h=>String(h.command).includes('codex-hook.mjs'));
   const kept=orig.filter(h=>!String(h.command).includes('codex-hook.mjs'));
   if(hadOurs&&kept.length===0)continue;
   group.hooks=kept;
   nextGroups.push(group);
  }
  nextGroups.push({hooks:[{type:'command',command,timeout:8,...(event==='Stop'?{}:{additionalContextLimit:2500})}]});
  hooks.hooks[event]=nextGroups;
 }
 await writeJson(hookFile,hooks);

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
  const config=geminiMcpData?structuredClone(geminiMcpData):{};
  config.mcpServers={...(config.mcpServers||{}),memory_vault:{command:connectorNode,args:[path.join(root,'connectors/mcp.mjs')],env:{MEMORY_VAULT_RUNTIME:defaultRuntime.replaceAll('\\','/'),MEMORY_VAULT_CLIENT:'antigravity'}}};
  const nextGemini=JSON.stringify(config,null,2)+'\n';
  const changed=nextGemini!==geminiMcpExisting;
  if(changed){
   if(geminiMcpExisting)await fs.copyFile(geminiMcpFile,geminiMcpFile+'.memory-vault-backup-'+Date.now());
   await atomic(geminiMcpFile,nextGemini);
  }
  antigravityStatus={status:changed?'installed_restart_required':'already_installed',file:geminiMcpFile};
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
