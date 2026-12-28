import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {freshVault,readIfExists} from './helpers.mjs';
import {snapshot,applyPlan} from '../src/planner.mjs';

test('AI plan that changes a title renames the file, matching manual revision',async t=>{
 const {vault,dir}=await freshVault(t);
 const folder=await vault.createFolder('全局记忆','个人背景');
 const old=await vault.create({folder:folder.path,title:'家所在城市',body:'家所在城市：北城。',source_ids:['seed']});
 assert.equal(old.path,'全局记忆/个人背景/家所在城市.md');
 await vault.ingest({client:'manual',role:'user',text:'其实北城不是我家，我只是现在在北城。'});
 const job=vault.state.jobs[0],view=snapshot(vault,job);
 await applyPlan(vault,job,view,{actions:[{action:'update',id:old.id,base_revision:old.revision,title:'所在城市',body:'当前人在北城；家所在城市未说明。',reason:'用户明确纠正，替换过时事实'}]},new Set([old.id]));
 const updated=vault.get(old.id);
 assert.equal(updated.title,'所在城市');
 assert.equal(updated.path,'全局记忆/个人背景/所在城市.md');
 assert.equal(await readIfExists(path.join(dir,'全局记忆','个人背景','家所在城市.md')),null);
 assert.equal((await vault.history(old.id))[0].body,'家所在城市：北城。');
});

test('AI plan updates and merges any topic while preserving ID, valid context, sources and history',async t=>{
 const {vault}=await freshVault(t);
 const target=await vault.create({folder:'全局记忆',title:'工作背景',body:'独立开发者，居住甲城。',source_ids:['old']});
 const duplicate=await vault.create({folder:'全局记忆',title:'居住信息',body:'现居乙城。',source_ids:['newer']});
 const receipt=await vault.ingest({client:'manual',role:'user',text:'核对现有背景并整理重复资料。'}),job=vault.state.jobs[0];
 const view=snapshot(vault,job);
 await applyPlan(vault,job,view,{actions:[{action:'merge',id:target.id,base_revision:target.revision,merge_ids:[duplicate.id],body:'独立开发者，现居乙城。',reason:'新来源明确更新居住信息，保留职业背景'}]},new Set([target.id,duplicate.id]));
 assert.equal(vault.memories.length,1);assert.equal(vault.get(target.id).body,'独立开发者，现居乙城。');
 assert.deepEqual(vault.get(target.id).source_ids,['old','newer',receipt.source_id]);
 assert.equal(job.status,'done');assert.deepEqual(job.result_ids,[target.id]);
 assert.equal((await vault.history(target.id))[0].body,target.body);
 assert.equal((await vault.history(duplicate.id))[0].merged_into,target.id);
 assert.equal(vault.state.forgotten.find(m=>m.id===duplicate.id).reason,'merged');
});

test('invalid or stale plans apply nothing, and another project is invisible',async t=>{
 const {vault}=await freshVault(t),project=await vault.createFolder('项目记忆','其他项目',{project:true});
 const other=await vault.create({folder:project.path,title:'约定',body:'其他项目的决定'});
 const original=await vault.create({folder:'全局记忆',title:'背景',body:'原文'});
 await vault.ingest({client:'manual',role:'user',text:'一段输入'});const job=vault.state.jobs[0],view=snapshot(vault,job);
 assert.ok(!view.memories.some(m=>m.id===other.id));
 await assert.rejects(applyPlan(vault,job,view,{actions:[{action:'create',title:'不应落盘',body:'第一项',folder:'全局记忆',reason:'测试事务'},{action:'update',id:other.id,base_revision:other.revision,body:'越界',reason:'无效'}]},new Set([other.id])),/本范围/);
 assert.equal(vault.memories.length,2);assert.equal(job.status,'pending');
 await vault.revise(original.id,{body:'用户手动修改'});
 await assert.rejects(applyPlan(vault,job,view,{actions:[]},new Set()),/已变化/);
 assert.equal(vault.get(original.id).body,'用户手动修改');
});
