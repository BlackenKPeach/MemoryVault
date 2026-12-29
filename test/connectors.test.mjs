import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createApplication,appRoot} from '../src/server.mjs';
import {tempDir} from './helpers.mjs';
import YAML from 'yaml';

async function child(script,input,env={}){return new Promise((resolve,reject)=>{const p=spawn(process.execPath,[path.join(appRoot,script)],{env:{...process.env,...env},stdio:['pipe','pipe','pipe'],windowsHide:true});let out='',err='';p.stdout.on('data',c=>out+=c);p.stderr.on('data',c=>err+=c);p.on('error',reject);const timer=setTimeout(()=>{p.kill();reject(new Error('适配器超时'));},15000);p.on('exit',code=>{clearTimeout(timer);code===0?resolve(out):reject(new Error(err||'适配器失败'));});p.stdin.end(input);});}

test('Codex Hook and MCP use the live local service with durable events and scoped context',async t=>{
 const work=await tempDir('mv-connectors-'),runtime=path.join(work,'runtime');let app;
 t.after(async()=>{await app?.close();const resolved=path.resolve(work);assert.ok(resolved.startsWith(path.resolve(os.tmpdir())+path.sep));await fs.rm(resolved,{recursive:true,force:true});});
 app=await createApplication({runtime,port:0,settingsOverride:{vault:path.join(work,'vault')}});
 const project=await app.v.createFolder('项目记忆','接入测试',{project:true});await app.settings.save({bindings:[{directory:work,project_id:project.project_id}]});
 const payload={hook_event_name:'UserPromptSubmit',session_id:'hook-contract',turn_id:'turn-1',cwd:work,prompt:'请记住：接入测试项目使用离线部署。'};
 const text=await child('connectors/codex-hook.mjs',JSON.stringify(payload),{MEMORY_VAULT_RUNTIME:runtime});const output=JSON.parse(text.trim());assert.match(output.hookSpecificOutput.additionalContext,/离线部署/);assert.match(output.systemMessage,/原文已可靠保存/);
 assert.equal(app.v.state.jobs.filter(m=>m.event.project_id===project.project_id).length,1);assert.equal(app.v.state.usage.at(-1).stage,'provided_to_connector');
 await child('connectors/codex-hook.mjs',JSON.stringify(payload),{MEMORY_VAULT_RUNTIME:runtime});assert.equal(app.v.state.jobs.length,1,'重复轮次不重复整理任务');
 for(const prompt of ['第一条普通输入','第二条普通输入']){const native={...payload,prompt};delete native.turn_id;await child('connectors/codex-hook.mjs',JSON.stringify(native),{MEMORY_VAULT_RUNTIME:runtime});}
 assert.equal(app.v.state.connectors.codex.events,3,'缺少轮次 ID 时仍逐条捕获输入');
 const legacy=await fetch(app.url+'/api/memories',{method:'POST',headers:{authorization:'Bearer '+app.token,'content-type':'application/json'},body:JSON.stringify({title:'背景更新',body:'补充背景信息',folder:project.path,origin:'explicit'})});const queued=await legacy.json();assert.ok(queued.job_id,'已运行旧 MCP 的保存请求也必须走 AI');assert.equal(queued.memory_id,undefined);assert.equal(app.v.memories.length,0);

 const globalMem=await app.v.create({folder:'全局记忆',title:'用户称呼',body:'称呼为小墨',protected:true});
 const projMem=await app.v.create({folder:project.path,title:'部署方式',body:'接入测试项目使用离线部署。'});
 const mcp=[
  {jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2024-11-05',clientInfo:{name:'antigravity-client',version:'1.0'}}},
  {jsonrpc:'2.0',id:2,method:'tools/list'},
  {jsonrpc:'2.0',id:3,method:'tools/call',params:{name:'memory_catalog',arguments:{cwd:work}}},
  {jsonrpc:'2.0',id:4,method:'tools/call',params:{name:'memory_get',arguments:{id:projMem.id}}},
  {jsonrpc:'2.0',id:5,method:'tools/call',params:{name:'memory_search',arguments:{query:'离线部署',cwd:work}}},
  {jsonrpc:'2.0',id:6,method:'tools/call',params:{name:'memory_remember',arguments:{title:'新记忆',body:'通过 MCP 记录一条信息',folder:project.path}}},
 ].map(x=>JSON.stringify(x)).join('\n')+'\n';
 const replies=(await child('connectors/mcp.mjs',mcp,{MEMORY_VAULT_RUNTIME:runtime})).trim().split('\n').map(x=>JSON.parse(x));
 assert.equal(replies[0].result.serverInfo.name,'memory-vault');
 assert.match(replies[0].result.instructions,/用户称呼/);
 assert.match(replies[0].result.instructions,new RegExp(globalMem.id));
 assert.equal(replies[1].result.tools.length,6);
 assert.ok(replies[1].result.tools.some(tool=>tool.name==='memory_catalog'));
 const catPayload=JSON.parse(replies[2].result.content[0].text);
 assert.equal(catPayload.global[0].id,globalMem.id);
 assert.equal(catPayload.projects[0].items[0].title,'部署方式');
 assert.equal('markdown' in catPayload,false,'memory_catalog 不应重复返回 markdown');
 const getPayload=JSON.parse(replies[3].result.content[0].text);
 assert.equal(getPayload.id,projMem.id);
 assert.equal(getPayload.title,'部署方式');
 assert.ok(getPayload.revision);
 assert.match(getPayload.body,/离线部署/);
 for(const extra of ['source_ids','quote','decision_reason','parent_revision']){
  assert.equal(extra in getPayload,false,`memory_get 不应返回冗余字段 ${extra}`);
 }
 const searchPayload=JSON.parse(replies[4].result.content[0].text);
 assert.ok(Number.isFinite(searchPayload.revision));
 assert.match(searchPayload.text,/离线部署/);
 assert.equal('usage' in searchPayload,false,'memory_search 不应返回内部 usage 统计');
 assert.ok(JSON.parse(replies[5].result.content[0].text).job_id);
 assert.ok(app.v.state.connectors.antigravity);
 assert.ok(app.v.state.connectors.antigravity.calls>=4,'应统计 MCP 调用次数');
 assert.ok(app.v.state.connectors.antigravity.events>=1,'应统计 MCP 写入事件');
 const agUsage=app.v.state.usage.filter(u=>u.client==='antigravity');
 for(const action of ['initialize','catalog','get','search']){
  assert.ok(agUsage.some(u=>u.action===action&&u.stage==='provided_to_connector'),`缺少 antigravity 的 ${action} 调用记录`);
 }
 const persisted=JSON.parse(await fs.readFile(path.join(work,'vault','.memory','state.json'),'utf8'));
 assert.ok(persisted.connectors.antigravity?.calls>=4,'connector 调用统计应落盘持久化');
 assert.ok(persisted.usage.some(u=>u.client==='antigravity'&&u.action==='get'),'usage 调用记录应落盘持久化');
});

test('installer preserves unrelated hooks, MCP servers, rules and DSH content and is idempotent',async t=>{
 const home=await tempDir('mv-installer-');t.after(async()=>{const resolved=path.resolve(home);assert.ok(resolved.startsWith(path.resolve(os.tmpdir())+path.sep));await fs.rm(resolved,{recursive:true,force:true});});
 await fs.mkdir(path.join(home,'.codex'),{recursive:true});
 await fs.writeFile(path.join(home,'.codex/hooks.json'),JSON.stringify({hooks:{Stop:[{hooks:[{type:'command',command:'"old-node" "old/codex-hook.mjs"'}]},{hooks:[{type:'command',command:'keep-me'}]}],UserPromptSubmit:[{hooks:[{type:'command',command:'"old-node" "old/codex-hook.mjs"'}]}]}}));
 await fs.writeFile(path.join(home,'.codex/config.toml'),'model = "existing-model"\n[mcp_servers.memory_vault]\ncommand = "old-node"\nargs = ["old-mcp"]\nenabled = true\n');
 await fs.mkdir(path.join(home,'.gemini/config'),{recursive:true});
 await fs.writeFile(path.join(home,'.gemini/config/mcp_config.json'),JSON.stringify({mcpServers:{other_server:{command:'other',args:[]}}},null,2));
 await fs.writeFile(path.join(home,'.gemini/GEMINI.md'),'# 我的自定义规则\n永远保留这一句。\n');
 for(const profile of ['desktop','web']){const dir=path.join(home,'.dsh/profiles',profile);await fs.mkdir(dir,{recursive:true});await fs.writeFile(path.join(dir,'cordis.patch.yml'),'# Existing comment\n- id: example\n  config:\n    enabled: true\n- insert:\n    - id: memory-vault-local\n      name: old-plugin-path\n');}
 for(let i=0;i<2;i++)await child('scripts/install-connectors.mjs','',{MEMORY_CONNECTOR_HOME:home,MEMORY_VAULT_RUNTIME:path.join(home,'runtime')});
 const hooks=JSON.parse(await fs.readFile(path.join(home,'.codex/hooks.json'),'utf8'));
 assert.equal(hooks.hooks.Stop.flatMap(x=>x.hooks).filter(x=>x.command.includes('codex-hook')).length,1);
 assert.ok(hooks.hooks.Stop.flatMap(x=>x.hooks).some(x=>x.command==='keep-me'));
 assert.equal(hooks.hooks.UserPromptSubmit.filter(g=>g.hooks.length===0).length,0,'不应累积空的 Codex hook 分组');
 assert.equal(hooks.hooks.Stop.filter(g=>g.hooks.length===0).length,0,'不应累积空的 Codex hook 分组');
 const toml=await fs.readFile(path.join(home,'.codex/config.toml'),'utf8');assert.match(toml,/existing-model/);assert.match(toml,/enabled = true/);assert.ok(!toml.includes('old-mcp'));assert.ok(!toml.includes('old-node'));assert.equal(toml.match(/\[mcp_servers\.memory_vault\]/g).length,1);
 const geminiMcp=JSON.parse(await fs.readFile(path.join(home,'.gemini/config/mcp_config.json'),'utf8'));
 assert.deepEqual(geminiMcp.mcpServers.other_server,{command:'other',args:[]});
 assert.match(geminiMcp.mcpServers.memory_vault.args[0],/connectors[\\/]mcp\.mjs$/);
 assert.equal(geminiMcp.mcpServers.memory_vault.env.MEMORY_VAULT_CLIENT,'antigravity');
 const geminiHooks=JSON.parse(await fs.readFile(path.join(home,'.gemini/config/hooks.json'),'utf8'));
 assert.equal(geminiHooks['memory-vault'].enabled,true);
 assert.match(geminiHooks['memory-vault'].PreInvocation[0].command,/antigravity-hook\.mjs/);
 assert.match(geminiHooks['memory-vault'].SessionStart[0].command,/antigravity-hook\.mjs/);
 const geminiRule=await fs.readFile(path.join(home,'.gemini/GEMINI.md'),'utf8');
 assert.match(geminiRule,/永远保留这一句。/);
 assert.match(geminiRule,/memory-vault:catalog:start/);
 assert.equal(geminiRule.match(/memory-vault:catalog:start/g).length,1);
 const codexRule=await fs.readFile(path.join(home,'.codex/AGENTS.md'),'utf8');
 assert.match(codexRule,/memory-vault:catalog:start/);
 const patch=await fs.readFile(path.join(home,'.dsh/profiles/desktop/cordis.patch.yml'),'utf8');assert.ok(patch.startsWith('# Existing comment'));assert.ok(!patch.includes('old-plugin-path'));assert.ok(patch.includes('dsh-plugin.mjs'));assert.equal(patch.match(/id: memory-vault-local/g).length,1);
});

test('server automatically syncs client rule files when memories are created, revised, and forgotten',async t=>{
 const work=await tempDir('mv-autosync-'),home=path.join(work,'home'),runtime=path.join(work,'runtime'),vaultDir=path.join(work,'vault');
 let app;
 t.after(async()=>{await app?.close();await fs.rm(work,{recursive:true,force:true});});
 await fs.mkdir(path.join(home,'.gemini'),{recursive:true});
 await fs.mkdir(path.join(home,'.codex'),{recursive:true});
 const geminiFile=path.join(home,'.gemini/GEMINI.md'),codexFile=path.join(home,'.codex/AGENTS.md');
 await fs.writeFile(geminiFile,'# Gemini 自定义\n保留这段文字。\n');
 await fs.writeFile(codexFile,'# Codex 自定义\n同样保留。\n');
 await child('scripts/install-connectors.mjs','',{MEMORY_CONNECTOR_HOME:home,MEMORY_VAULT_RUNTIME:runtime,MEMORY_VAULT_DATA:vaultDir});

 app=await createApplication({runtime,port:0,settingsOverride:{vault:vaultDir}});
 const waitFor=async(file,pattern)=>{
  for(let i=0;i<50;i++){
   const text=await fs.readFile(file,'utf8');
   if(pattern.test(text))return text;
   await new Promise(r=>setTimeout(r,50));
  }
  assert.fail(`${file} 未在预期时间内匹配 ${pattern}`);
 };

 const created=await app.v.create({folder:'全局记忆',title:'同步测试条目',body:'第一版内容',protected:true});
 const afterCreateGemini=await waitFor(geminiFile,/同步测试条目/);
 assert.match(afterCreateGemini,/保留这段文字。/);
 assert.match(afterCreateGemini,/第一版内容/);
 assert.match(await waitFor(codexFile,/同步测试条目/),/同样保留。/);

 await app.v.revise(created.id,{title:'同步改名条目',body:'第二版内容'});
 const afterRevise=await waitFor(geminiFile,/同步改名条目/);
 assert.match(afterRevise,/第二版内容/);
 assert.doesNotMatch(afterRevise,/同步测试条目/);
 assert.match(await waitFor(codexFile,/同步改名条目/),/第二版内容/);

 await app.v.forget(created.id);
 const afterForget=await waitFor(geminiFile,/暂无已确认记忆/);
 assert.match(afterForget,/保留这段文字。/);
 assert.doesNotMatch(afterForget,/同步改名条目/);
 assert.match(await waitFor(codexFile,/暂无已确认记忆/),/同样保留。/);
});

test('installer handles empty, flow and legacy broken DSH lists without duplicate plugins',async t=>{
 const home=await tempDir('mv-yaml-');t.after(()=>fs.rm(home,{recursive:true,force:true}));
 const file=path.join(home,'.dsh/profiles/web/cordis.patch.yml');await fs.mkdir(path.dirname(file),{recursive:true});
 const variants=['','\uFEFF# empty profile\r\n[]\r\n','---\n[]\n','# comment\n- id: unrelated\n  config: !<tag:yaml.org,2002:js> return true\n','[{id: unrelated}]\n','[]\n\n# Memory Vault: automatic capture and context\n- insert:\n    - id: memory-vault-local\n      name: D:/old-install/memory-vault/connectors/dsh-plugin.mjs\n'];
 for(const before of variants){
  await fs.writeFile(file,before);
  await child('scripts/install-connectors.mjs','',{MEMORY_CONNECTOR_HOME:home,MEMORY_VAULT_RUNTIME:path.join(home,'runtime')});
  const after=await fs.readFile(file,'utf8');const doc=YAML.parseDocument(after,{customTags:[{tag:'tag:yaml.org,2002:js',resolve:s=>s}]});assert.equal(doc.errors.length,0);assert.ok(YAML.isSeq(doc.contents));
  const plugins=doc.contents.items.flatMap(row=>row.get?.('insert',true)?.items||[]).filter(row=>row.get?.('id')==='memory-vault-local');assert.equal(plugins.length,1);assert.equal(plugins[0].get('name'),path.join(appRoot,'connectors/dsh-plugin.mjs').replaceAll('\\','/'));
  if(before.includes('unrelated'))assert.equal(doc.contents.items[0].get('id'),'unrelated');
  if(before.includes('!<')){assert.equal(doc.contents.items[0].get('config',true).tag,'tag:yaml.org,2002:js');assert.equal(doc.contents.items[0].get('config'),'return true');}
  await child('scripts/install-connectors.mjs','',{MEMORY_CONNECTOR_HOME:home,MEMORY_VAULT_RUNTIME:path.join(home,'runtime')});assert.equal(await fs.readFile(file,'utf8'),after);
 }
});

test('invalid DSH configuration is reported before any client config is changed',async t=>{
 const home=await tempDir('mv-invalid-yaml-');t.after(()=>fs.rm(home,{recursive:true,force:true}));
 for(const profile of ['desktop','web'])await fs.mkdir(path.join(home,'.dsh/profiles',profile),{recursive:true});
 const desktop=path.join(home,'.dsh/profiles/desktop/cordis.patch.yml'),web=path.join(home,'.dsh/profiles/web/cordis.patch.yml');
 await fs.writeFile(desktop,'[]\n');await fs.writeFile(web,'- config: [broken\n');
 await assert.rejects(child('scripts/install-connectors.mjs','',{MEMORY_CONNECTOR_HOME:home,MEMORY_VAULT_RUNTIME:path.join(home,'runtime')}),/DSH 配置解析失败.*web/);
 assert.equal(await fs.readFile(desktop,'utf8'),'[]\n');assert.equal(await fs.readFile(web,'utf8'),'- config: [broken\n');assert.equal(await fs.access(path.join(home,'.codex/hooks.json')).then(()=>true,()=>false),false);
 await fs.writeFile(web,'setting: wrong-root\n');
 await assert.rejects(child('scripts/install-connectors.mjs','',{MEMORY_CONNECTOR_HOME:home,MEMORY_VAULT_RUNTIME:path.join(home,'runtime')}),/必须是 YAML 列表/);
});

test('Antigravity Hook captures turns on invocationNum 0, deduplicates, injects via injectSteps, and fails open',async t=>{
 const work=await tempDir('mv-ag-hook-'),runtime=path.join(work,'runtime');let app;
 t.after(async()=>{await app?.close();await fs.rm(work,{recursive:true,force:true});});
 app=await createApplication({runtime,port:0,settingsOverride:{vault:path.join(work,'vault')}});
 const project=await app.v.createFolder('项目记忆','反重力测试',{project:true});
 await app.settings.save({bindings:[{directory:work,project_id:project.project_id}]});
 await app.v.create({folder:'全局记忆',title:'称呼',body:'用户称呼为黑桃。',protected:true});
 await app.v.create({folder:project.path,title:'构建命令',body:'该项目使用 npm test 验证。'});

 const runHook=(payload,extraArgs=[],env={})=>new Promise((resolve,reject)=>{
  const p=spawn(process.execPath,[path.join(appRoot,'connectors/antigravity-hook.mjs'),...extraArgs],{env:{...process.env,...env},stdio:['pipe','pipe','pipe'],windowsHide:true});
  let out='',err='';p.stdout.on('data',c=>out+=c);p.stderr.on('data',c=>err+=c);p.on('error',reject);
  const timer=setTimeout(()=>{p.kill();reject(new Error('适配器超时'));},15000);
  p.on('exit',code=>{clearTimeout(timer);code===0?resolve({out,err}):reject(new Error(err||`exit ${code}`));});
  p.stdin.end(typeof payload==='string'?payload:JSON.stringify(payload));
 });

 const base={hookEventName:'PreInvocation',conversationId:'conv-1',cwd:work,invocationNum:0,initialNumSteps:3,lastUserInput:'帮我看下构建命令'};
 const first=JSON.parse((await runHook(base,['--runtime',runtime])).out.trim());
 assert.deepEqual(Object.keys(first),['injectSteps']);
 assert.match(first.injectSteps[0].systemMessage.systemMessage,/黑桃/);
 assert.match(first.injectSteps[0].systemMessage.systemMessage,/npm test/);
 assert.equal(app.v.state.connectors.antigravity.events,1);
 assert.equal(app.v.state.jobs.length,1);
 assert.equal(app.v.state.usage.at(-1).stage,'provided_to_connector');

 const followUp=JSON.parse((await runHook({...base,invocationNum:1},['--runtime',runtime])).out.trim());
 assert.deepEqual(followUp,{});
 assert.equal(app.v.state.connectors.antigravity.events,1,'invocationNum > 0 不应重复采集');

 await runHook(base,['--runtime',runtime]);
 assert.equal(app.v.state.jobs.length,1,'同轮次重复调用应去重');

 const startRes=JSON.parse((await runHook({hookEventName:'SessionStart',conversationId:'conv-2',cwd:work},['--runtime',runtime])).out.trim());
 assert.deepEqual(Object.keys(startRes),['injectSteps']);
 assert.match(startRes.injectSteps[0].systemMessage.systemMessage,/黑桃/);

 const broken=JSON.parse((await runHook('{invalid-json',['--runtime',runtime])).out.trim());
 assert.deepEqual(broken,{});
});

test('installer tolerates BOM, empty JSON, mcpServers null, YAML null/~, preserves unrelated Gemini hooks, and preflights invalid hooks',async t=>{
 const home=await tempDir('mv-resilient-');t.after(()=>fs.rm(home,{recursive:true,force:true}));
 const codexDir=path.join(home,'.codex'),geminiCfg=path.join(home,'.gemini/config'),dshWeb=path.join(home,'.dsh/profiles/web');
 await fs.mkdir(codexDir,{recursive:true});
 await fs.mkdir(geminiCfg,{recursive:true});
 await fs.mkdir(dshWeb,{recursive:true});

 await fs.writeFile(path.join(codexDir,'hooks.json'),'\uFEFF');
 await fs.writeFile(path.join(geminiCfg,'mcp_config.json'),'\uFEFF{"mcpServers": null}\n');
 await fs.writeFile(path.join(geminiCfg,'hooks.json'),'\uFEFF'+JSON.stringify({'other-hook':{enabled:true,PreInvocation:[{type:'command',command:'echo hi'}]}},null,2));
 await fs.writeFile(path.join(dshWeb,'cordis.patch.yml'),'null\n');
 await child('scripts/install-connectors.mjs','',{MEMORY_CONNECTOR_HOME:home,MEMORY_VAULT_RUNTIME:path.join(home,'runtime')});

 const hooks1=JSON.parse(await fs.readFile(path.join(geminiCfg,'hooks.json'),'utf8'));
 assert.deepEqual(hooks1['other-hook'].PreInvocation,[{type:'command',command:'echo hi'}]);
 assert.equal(hooks1['memory-vault'].enabled,true);
 const beforeSecond=await fs.readFile(path.join(geminiCfg,'hooks.json'),'utf8');
 await child('scripts/install-connectors.mjs','',{MEMORY_CONNECTOR_HOME:home,MEMORY_VAULT_RUNTIME:path.join(home,'runtime')});
 assert.equal(await fs.readFile(path.join(geminiCfg,'hooks.json'),'utf8'),beforeSecond,'hooks.json 应幂等');

 await fs.writeFile(path.join(dshWeb,'cordis.patch.yml'),'~\n');
 await fs.writeFile(path.join(geminiCfg,'mcp_config.json'),'   \n');
 await fs.writeFile(path.join(geminiCfg,'hooks.json'),'');
 await child('scripts/install-connectors.mjs','',{MEMORY_CONNECTOR_HOME:home,MEMORY_VAULT_RUNTIME:path.join(home,'runtime')});
 assert.equal(JSON.parse(await fs.readFile(path.join(geminiCfg,'hooks.json'),'utf8'))['memory-vault'].enabled,true);

 const preflightHome=await tempDir('mv-preflight-');t.after(()=>fs.rm(preflightHome,{recursive:true,force:true}));
 await fs.mkdir(path.join(preflightHome,'.codex'),{recursive:true});
 await fs.mkdir(path.join(preflightHome,'.gemini/config'),{recursive:true});
 await fs.writeFile(path.join(preflightHome,'.codex/hooks.json'),'{bad json');
 await fs.writeFile(path.join(preflightHome,'.gemini/config/mcp_config.json'),'{}');
 await assert.rejects(child('scripts/install-connectors.mjs','',{MEMORY_CONNECTOR_HOME:preflightHome,MEMORY_VAULT_RUNTIME:path.join(preflightHome,'runtime')}),/Codex Hooks 配置解析失败/);
 assert.equal(await fs.readFile(path.join(preflightHome,'.gemini/config/mcp_config.json'),'utf8'),'{}','预检失败不应修改其他配置');

 await fs.writeFile(path.join(preflightHome,'.codex/hooks.json'),'{}');
 await fs.writeFile(path.join(preflightHome,'.gemini/config/hooks.json'),'[1,2,3]');
 await assert.rejects(child('scripts/install-connectors.mjs','',{MEMORY_CONNECTOR_HOME:preflightHome,MEMORY_VAULT_RUNTIME:path.join(preflightHome,'runtime')}),/Antigravity Hooks 配置解析失败/);
 assert.equal(await fs.readFile(path.join(preflightHome,'.codex/hooks.json'),'utf8'),'{}','Antigravity Hooks 预检失败不应修改 Codex 配置');
});
