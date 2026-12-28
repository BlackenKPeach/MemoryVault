// Real configured model, isolated vault. No credentials or live memories in output.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {Vault} from '../src/vault.mjs';
import {Settings} from '../src/settings.mjs';
import {Processor} from '../src/models.mjs';
import {defaultRuntime,appRoot} from '../src/paths.mjs';

const settings=await new Settings(defaultRuntime).open();
assert.notEqual(settings.value.processing.provider,'off','真实 AI 未配置');
const root=await fs.mkdtemp(path.join(os.tmpdir(),'mv-ai-'));
const v=await new Vault(root).open();const p=new Processor(v,settings,root);const checks=[];
try{
 const project=await v.createFolder('项目记忆','测试工程',{project:true});
 const other=await v.createFolder('项目记忆','隔离工程',{project:true});
 const protectedOther=await v.create({folder:other.path,title:'部署配置',body:'数据库 SQLite，部署区域北京。'});
 const config=await v.create({folder:project.path,title:'部署配置',body:'数据库 PostgreSQL，部署区域上海。',source_ids:['seed'],protected:true});
 const run=async(text,project_id=null)=>{
  const receipt=await v.ingest({client:'manual',role:'user',text,project_id,event_id:'ai-'+v.state.jobs.length});
  const job=v.state.jobs.find(j=>j.id===receipt.job_id);
  for(let attempt=0;attempt<3;attempt++){delete job.retry_at;await p.tick();if(job.status!=='retry')break;}
  assert.equal(job.status,'done',job.error);console.log('AI 场景 '+v.state.jobs.length+' 通过（重试 '+job.attempts+' 次）');return job;
 };
 await run('数据库已经切换到 MySQL，部署区域维持原样，请更新工程约定。',project.project_id);
 assert.match(v.get(config.id).body,/MySQL/);assert.match(v.get(config.id).body,/上海/);assert.ok(!v.get(config.id).body.includes('PostgreSQL'));assert.equal(v.memories.filter(m=>m.project_id===project.project_id).length,1);checks.push('项目配置更新原 ID，保留未变信息');
 assert.equal(v.get(protectedOther.id).revision,protectedOther.revision);checks.push('其他项目不受影响');
 await run('补充一下，这个工程的备份每天凌晨三点执行。',project.project_id);assert.ok(v.memories.some(m=>/三点|3点|03:00|3:00/.test(m.body)));checks.push('新信息由模型决定补充或新增');
 const count=v.memories.length;await run('再确认一次：数据库用 MySQL，部署在上海。',project.project_id);assert.equal(v.memories.length,count);checks.push('不同表达的重复事实不新建');
 await run('下面只是虚构例句，不要记忆：我是一名飞行员，住在火星。');assert.equal(v.memories.length,count);checks.push('虚构内容不存为用户事实');
 await v.createFolder('全局记忆','个人背景');
 const identity=await v.create({folder:'全局记忆/个人背景',title:'个人身份',body:'称呼：长风。职业：独立开发者。',source_ids:['identity-seed']});
 await v.create({folder:'全局记忆/个人背景',title:'称呼偏好',body:'用户希望被称为小墨。',source_ids:['duplicate-seed']});
 await run('你管我叫小墨就行。把原来的身份背景一起保留。');
 assert.match(v.get(identity.id).body,/小墨/);assert.match(v.get(identity.id).body,/独立开发者/);assert.ok(!v.get(identity.id).body.includes('长风'));assert.equal(v.memories.filter(m=>m.scope==='global').length,1);checks.push('模型合并重复背景，沿用原身份 ID');
 const configBeforeAmbiguous=v.get(config.id).revision;
 await run('更新工程部署配置：数据库换成那个新方案，部署区域还是上海。',project.project_id);
 assert.ok(v.memories.some(m=>m.status==='candidate'));assert.equal(v.get(config.id).revision,configBeforeAmbiguous);checks.push('长期配置变更缺少关键值时进入待确认，不猜测修改');
 const status=await v.create({folder:project.path,title:'开发状态',body:'当前版本 0.1.1。回归失败。仍需发布者签名。部署区域上海。',source_ids:['status-seed'],protected:true});
 await run('新验收结果：0.1.2 已通过全部回归，之前失败的问题已修复。发布者签名还没有完成，部署区域不变。请更新开发状态，只保留当前情况，不记录版本流水账。',project.project_id);
 const updated=v.get(status.id);assert.match(updated.body,/0\.1\.2/);assert.match(updated.body,/签名/);assert.match(updated.body,/上海/);assert.doesNotMatch(updated.body,/0\.1\.1|回归失败/);assert.equal((await v.history(status.id))[0].body,status.body);checks.push('新状态替代旧版本与失败结论，保留有效约束及原 ID 和历史');
 const before=v.memories.map(m=>[m.id,m.revision]);
 for(const text of ['开发状态记忆我觉得有些繁杂，你做一下问题查询，看看是不是有什么问题。','帮我看一下日志，查查怎么回事。','请检查这个页面有没有显示问题。']){
  const job=await run(text,project.project_id);assert.deepEqual(job.result_ids,[]);assert.deepEqual(v.memories.map(m=>[m.id,m.revision]),before);
 }
 checks.push('三种临时排查请求均不新增正式或待确认记忆');
 await run('下面是助手的猜测，还没有验证，也不是我的决定：可能需要改用 MongoDB。先帮我查证。',project.project_id);
 assert.deepEqual(v.memories.map(m=>[m.id,m.revision]),before);checks.push('未验证的助手诊断不转成用户事实或待确认任务');
 const result={status:'passed',model:settings.value.processing.model,checks,at:new Date().toISOString()};await fs.mkdir(path.join(appRoot,'test-output'),{recursive:true});await fs.writeFile(path.join(appRoot,'test-output/ai-result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}finally{await v.close();const resolved=path.resolve(root);assert.ok(resolved.startsWith(path.resolve(os.tmpdir())+path.sep));await fs.rm(resolved,{recursive:true,force:true});}
