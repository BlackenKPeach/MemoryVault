import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {Vault} from '../src/vault.mjs';
import {parseMemory, exists} from '../src/util.mjs';
import {freshVault, tempDir, writeMemory, memoryMarkdown, readIfExists, hasStatus} from './helpers.mjs';

test('open creates roots, manifest and a writer lock; close releases it', async t => {
  const {vault, dir} = await freshVault(t);
  for (const name of ['全局记忆', '项目记忆', '待确认']) {
    assert.ok(await exists(path.join(dir, name, '.folder.json')), `${name} 缺少目录元数据`);
  }
  const manifest = JSON.parse(await fs.readFile(path.join(dir, 'vault.json'), 'utf8'));
  assert.equal(manifest.format, 'memory-vault');
  assert.equal(manifest.format_version, '2.0.0');
  assert.match(manifest.vault_id, /^vault_/);
  assert.equal(vault.state.revision, 0);
  await vault.close();
  assert.equal(await exists(path.join(dir, '.memory', 'writer.lock')), false, '关闭后应释放写入锁');
});

test('a second writer is refused with 409', async t => {
  const {vault, dir} = await freshVault(t);
  await assert.rejects(new Vault(dir).open(), hasStatus(409));
  assert.equal(vault.locked, true);
});

test('a stale lock from a dead process is taken over', async t => {
  const dir = await tempDir();
  t.after(() => fs.rm(dir, {recursive: true, force: true}));
  await fs.mkdir(path.join(dir, '.memory'), {recursive: true});
  await fs.writeFile(path.join(dir, '.memory', 'writer.lock'), JSON.stringify({pid: 99999999, started: '2020-01-01T00:00:00.000Z'}));
  const vault = await new Vault(dir).open();
  t.after(() => vault.close());
  assert.equal(vault.locked, true);
  const lock = JSON.parse(await fs.readFile(path.join(dir, '.memory', 'writer.lock'), 'utf8'));
  assert.equal(lock.pid, process.pid);
});

test('an interrupted transaction is replayed on open', async t => {
  const dir = await tempDir();
  t.after(() => fs.rm(dir, {recursive: true, force: true}));
  await fs.mkdir(path.join(dir, '全局记忆'), {recursive: true});
  await fs.mkdir(path.join(dir, '.memory'), {recursive: true});
  const state = {revision: 5, events: {}, jobs: [], forgotten: [], usage: [], connectors: {}};
  await fs.writeFile(path.join(dir, '.memory', 'transaction.json'), JSON.stringify({
    id: 'tx_test', at: '2026-11-02T00:00:00.000Z',
    operations: [
      {path: '全局记忆/恢复的记忆.md', text: memoryMarkdown({id: 'mem_recovered', title: '恢复的记忆'})},
      {path: '.memory/state.json', text: JSON.stringify(state, null, 2) + '\n'},
    ],
  }));
  const vault = await new Vault(dir).open();
  t.after(() => vault.close());
  assert.equal(vault.state.revision, 5, '恢复后应沿用日志中的 revision');
  assert.ok(vault.memories.some(m => m.id === 'mem_recovered'), '日志中的写入应被重放');
  assert.equal(await exists(path.join(dir, '.memory', 'transaction.json')), false, '日志应在恢复后删除');
});

test('create writes global, project and candidate memories with correct scope', async t => {
  const {vault} = await freshVault(t);
  const project = await vault.createFolder('项目记忆', '记忆库软件', {project: true});
  const sub = await vault.createFolder(project.path, '需求与约定');

  const global = await vault.create({folder: '全局记忆', title: '全局偏好', body: '偏好深色主题'});
  assert.equal(global.scope, 'global');
  assert.equal(global.status, 'active');
  assert.equal(global.receipt.status, 'durable');
  assert.equal(global.path, '全局记忆/全局偏好.md');

  const scoped = await vault.create({folder: sub.path, title: '核心流程', body: '后台静默识别'});
  assert.equal(scoped.scope, 'project');
  assert.equal(scoped.project_id, project.project_id);

  const candidate = await vault.create({folder: '待确认', title: '待定', body: '证据不足'});
  assert.equal(candidate.scope, null);
  assert.equal(candidate.status, 'candidate');
  assert.equal(candidate.path, '待确认/待定.md');
  assert.equal(parseMemory(await fs.readFile(path.join(vault.root, candidate.path), 'utf8')).protected, false);

  await assert.rejects(vault.create({folder: '全局记忆', title: '空', body: '   '}), /记忆正文须为/);
  await assert.rejects(vault.create({folder: '不存在的目录', title: 'x', body: 'y'}), /目标文件夹不存在/);
});

test('folder rules: duplicate names and project roots are enforced', async t => {
  const {vault} = await freshVault(t);
  const folder = await vault.createFolder('全局记忆', '个人背景');
  assert.equal(folder.path, '全局记忆/个人背景');
  await assert.rejects(vault.createFolder('全局记忆', '个人背景'), hasStatus(409));
  await assert.rejects(vault.createFolder('项目记忆', '随便'), /项目根目录下需创建项目/);
  const project = await vault.createFolder('项目记忆', '项目甲', {project: true});
  assert.match(project.project_id, /^project_/);
  await assert.rejects(vault.createFolder('不存在的父目录', 'x'), /父目录不存在/);
});

test('scan reports scope mismatches and duplicate ids instead of loading them', async t => {
  const {vault, dir} = await freshVault(t);
  await vault.create({folder: '全局记忆', title: '正常', body: '正常内容'});
  await writeMemory(dir, '全局记忆/错位.md', {id: 'mem_mismatch', title: '错位', scope: 'project', project_id: 'project_x'});
  await writeMemory(dir, '全局记忆/重复甲.md', {id: 'mem_dup', title: '重复甲'});
  await writeMemory(dir, '全局记忆/重复乙.md', {id: 'mem_dup', title: '重复乙'});
  await writeMemory(dir, '全局记忆/损坏.md', {id: 'mem_bad'});
  await fs.writeFile(path.join(dir, '全局记忆', '损坏.md'), '# 没有元数据');
  await vault.scan();

  const messages = vault.errors.map(e => e.error).join(' | ');
  assert.match(messages, /作用范围不一致/);
  assert.match(messages, /重复记忆 ID/);
  assert.match(messages, /缺少元数据/);
  assert.equal(vault.memories.some(m => m.id === 'mem_dup'), true);
  assert.equal(vault.memories.filter(m => m.id === 'mem_dup').length, 1, '重复 ID 只应加载一次');
  assert.equal(vault.memories.some(m => m.id === 'mem_mismatch'), false, '错位记忆不应进入可用集合');
});

test('search is scoped to global plus the current project', async t => {
  const {vault} = await freshVault(t);
  const a = await vault.createFolder('项目记忆', '项目甲', {project: true});
  const b = await vault.createFolder('项目记忆', '项目乙', {project: true});
  await vault.create({folder: '全局记忆', title: 'alpha 全局', body: 'alpha 全局内容'});
  await vault.create({folder: a.path, title: 'alpha 甲', body: 'alpha 甲内容'});
  await vault.create({folder: b.path, title: 'alpha 乙', body: 'alpha 乙内容'});

  const scoped = vault.search('alpha', {project_id: a.project_id});
  const paths = scoped.map(m => m.path).sort();
  assert.deepEqual(paths, ['全局记忆/alpha 全局.md', '项目记忆/项目甲/alpha 甲.md']);
  assert.equal(vault.search('alpha', {all: true}).length, 3);
  assert.equal(vault.search('alpha', {project_id: null}).length, 1, '无项目上下文时只应返回全局记忆');
  assert.equal(vault.search('完全不存在').length, 0);
  assert.equal(vault.search('', {all: true}).length, 3, '空查询返回可读全集');
});

test('revise keeps history, enforces base_revision and can move scope', async t => {
  const {vault, dir} = await freshVault(t);
  const project = await vault.createFolder('项目记忆', '项目甲', {project: true});
  const created = await vault.create({folder: project.path, title: '目标', body: '第一版'});

  await assert.rejects(vault.revise(created.id, {base_revision: 'rev_wrong', body: '第二版'}), hasStatus(409));

  const updated = await vault.revise(created.id, {base_revision: created.revision, body: '第二版', folder: '全局记忆'});
  assert.equal(updated.body, '第二版');
  assert.equal(updated.scope, 'global');
  assert.equal(updated.project_id, null);
  assert.equal(updated.parent_revision, created.revision);
  assert.equal(updated.path, '全局记忆/目标.md');
  assert.equal(await exists(path.join(dir, '项目记忆', '项目甲', '目标.md')), false, '移动后旧文件应消失');

  const history = await vault.history(created.id);
  assert.equal(history.length, 1);
  assert.equal(history[0].body, '第一版');
  assert.equal(history[0].revision, created.revision);

  const renamed = await vault.revise(created.id, {title: '新标题'});
  assert.equal(renamed.path, '全局记忆/新标题.md');
  assert.equal(await exists(path.join(dir, '全局记忆', '目标.md')), false);
});

test('forget removes the memory, blocks recall and records a tombstone', async t => {
  const {vault, dir} = await freshVault(t);
  const created = await vault.create({folder: '全局记忆', title: '临时', body: '要被忘记的内容', source_ids: ['msg_1']});
  const receipt = await vault.forget(created.id);
  assert.equal(receipt.status, 'forgotten');
  assert.equal(await exists(path.join(dir, created.path)), false);
  assert.equal(vault.search('要被忘记', {all: true}).length, 0);
  assert.equal(vault.list('全局记忆').some(m => m.id === created.id), false);
  assert.throws(() => vault.get(created.id), hasStatus(404));

  const tombstone = vault.state.forgotten.at(-1);
  assert.equal(tombstone.id, created.id);
  assert.deepEqual(tombstone.source_ids, ['msg_1']);
  assert.match(tombstone.fingerprint, /^[0-9a-f]{64}$/);

  const history = await vault.history(created.id);
  assert.equal(history.length, 1);
  assert.equal(history[0].status, 'forgotten');
});

test('context injects scoped memories with source ids and respects budget', async t => {
  const {vault} = await freshVault(t);
  const project = await vault.createFolder('项目记忆', '项目甲', {project: true});
  const other = await vault.createFolder('项目记忆', '项目乙', {project: true});
  const keep = await vault.create({folder: project.path, title: '构建命令', body: '构建使用 npm test 验证核心行为。', protected: true});
  await vault.create({folder: other.path, title: '构建别名', body: '构建使用 npm test 验证核心行为。'});

  const result = await vault.context('构建命令', {project_id: project.project_id, client: 'manual'});
  assert.match(result.text, /相关历史资料/);
  assert.match(result.text, new RegExp(keep.id));
  assert.ok(result.text.includes('构建使用 npm test 验证核心行为。'));
  assert.equal(result.text.includes('项目乙'), false, '其他项目不得混入');
  assert.deepEqual(result.usage.provided, [keep.id]);
  assert.equal(result.usage.stage, 'retrieved');
  assert.equal(vault.state.usage.at(-1).id, result.usage.id);

  await vault.recordProvided(result.usage.id);
  assert.equal(vault.state.usage.at(-1).stage, 'provided_to_connector');

  const tiny = await vault.context('构建命令', {project_id: project.project_id, budget: 20});
  assert.equal(tiny.text, '');
  assert.deepEqual(tiny.usage.provided, []);
  assert.equal(tiny.usage.matched.length >= 1, true);
});

test('every turn includes protected globals regardless of query, while non-protected globals follow search and budget',async t=>{
 const {vault}=await freshVault(t);
 const protectedGlobals=[];
 for(const [title,body] of [['个人信息','称呼为小墨，居住甲城。'],['边界规则','每轮回复前读取全部核心全局记忆。']])protectedGlobals.push(await vault.create({folder:'全局记忆',title,body,protected:true}));
 const optionalGlobal=await vault.create({folder:'全局记忆',title:'偏好',body:'偏好深色主题与简洁输出。',protected:false});
 const expired=await vault.create({folder:'全局记忆',title:'旧背景',body:'失效内容',protected:true});await vault.revise(expired.id,{status:'expired'});
 const deleted=await vault.create({folder:'全局记忆',title:'已遗忘',body:'遗忘内容',protected:true});await vault.forget(deleted.id);
 const candidate=await vault.create({folder:'待确认',title:'待确认信息',body:'候选内容'});
 const project=await vault.createFolder('项目记忆','甲',{project:true}),other=await vault.createFolder('项目记忆','乙',{project:true});
 const relevant=await vault.create({folder:project.path,title:'构建命令',body:'构建使用 npm test。'});
 const unrelated=await vault.create({folder:project.path,title:'数据库',body:'采用 SQLite。'});
 const hidden=await vault.create({folder:other.path,title:'构建命令',body:'其他项目秘密'});
 for(const query of ['我叫什么','你好','完全不相关词汇','']){
  const context=await vault.context(query,{client:'dsh',session_id:'repeat-global'});
  assert.deepEqual(new Set(context.usage.provided),new Set(protectedGlobals.map(m=>m.id)));
  for(const m of protectedGlobals){assert.ok(context.text.includes(m.body));assert.ok(context.text.includes(m.path));}
  for(const m of [optionalGlobal,expired,deleted,candidate,relevant,unrelated,hidden])assert.ok(!context.text.includes(m.id));
 }
 const matchedGlobal=await vault.context('深色主题',{client:'dsh',session_id:'matched-global'});
 assert.deepEqual(new Set(matchedGlobal.usage.provided),new Set([...protectedGlobals.map(m=>m.id),optionalGlobal.id]));
 const context=await vault.context('构建命令',{project_id:project.project_id});
 assert.deepEqual(new Set(context.usage.provided),new Set([...protectedGlobals.map(m=>m.id),relevant.id]));assert.ok(!context.text.includes(hidden.id));assert.ok(!context.text.includes(unrelated.id));
});

test('protected globals are never truncated by budget, while non-protected globals respect budget',async t=>{
 const {vault}=await freshVault(t);const protectedGlobals=[];
 for(let i=0;i<31;i++)protectedGlobals.push(await vault.create({folder:'全局记忆',title:'核心'+i,body:'完整核心'.repeat(65)+'结束'+i,protected:true}));
 const optionalGlobal=await vault.create({folder:'全局记忆',title:'可选背景',body:'可选背景补充说明。',protected:false});
 const project=await vault.createFolder('项目记忆','项目',{project:true});const relevant=await vault.create({folder:project.path,title:'核心构建',body:'核心构建命令'});
 const full=await vault.context('核心',{project_id:project.project_id,budget:20000});assert.ok(full.usage.provided.includes(relevant.id),'protected globals must not crowd project hits out of the search limit');
 const tiny=await vault.context('可选背景',{project_id:project.project_id,budget:20});assert.equal(tiny.usage.provided.length,31);assert.ok(tiny.text.length>6500);
 for(const m of protectedGlobals)assert.ok(tiny.text.includes(m.body));assert.ok(!tiny.usage.provided.includes(optionalGlobal.id));assert.ok(!tiny.usage.provided.includes(relevant.id));
});

test('all user input is durable and queued for AI; phrasing does not choose a write action',async t=>{
 const {vault,dir}=await freshVault(t);
 for(const [i,text] of ['请记住：我偏好深色主题','以后改用浅色','不要保存这个例子','你管我叫小墨就行','请记住这个'].entries()){
  const receipt=await vault.ingest({client:'manual',role:'user',event_id:'event-'+i,text});assert.equal(receipt.status,'durable');assert.equal(receipt.processing,'pending');assert.ok(receipt.job_id);assert.equal(receipt.memory_id,undefined);
  const source=JSON.parse(await fs.readFile(path.join(dir,'.memory/sources',receipt.source_id+'.json'),'utf8'));assert.equal(source.text,text);
 }
 assert.equal(vault.memories.length,0);assert.equal(vault.state.jobs.length,5);
 const again=await vault.ingest({client:'manual',role:'user',event_id:'event-0',text:'请记住：我偏好深色主题'});assert.equal(again.duplicate,true);assert.equal(vault.state.jobs.length,5);
 await vault.ingest({client:'manual',role:'assistant',event_id:'assistant',text:'助手建议'});assert.equal(vault.state.jobs.length,5);
});

test('ingest respects pause and client validation', async t => {
  const {vault} = await freshVault(t);
  const event = {client: 'manual', session_id: 's', turn_id: 't', role: 'user', text: '请记住：暂停期间的内容'};
  const paused = await vault.ingest(event, {paused: true});
  assert.deepEqual(paused, {status: 'paused'});
  assert.equal(vault.memories.length, 0);
  assert.equal(Object.keys(vault.state.events).length, 0, '暂停时不应记录事件，恢复后可重放');

  const resumed = await vault.ingest(event);
  assert.equal(resumed.status, 'durable');
  assert.equal(vault.memories.length, 0);assert.equal(vault.state.jobs.length,1);

  await assert.rejects(vault.ingest({...event, client: 'unknown'}), /客户端无效/);
  await assert.rejects(vault.ingest({...event, text: 'x'.repeat(50001)}), /消息无效/);
});

test('long explicit messages preserve the complete source and return a durable memory',async t=>{
 const {vault,dir}=await freshVault(t);const text='请记住：'+ '重要的长期约定。'.repeat(3000);
 const receipt=await vault.ingest({client:'manual',event_id:'long_explicit',role:'user',text});
 assert.equal(receipt.status,'durable');assert.ok(receipt.job_id);assert.equal(vault.memories.length,0);
 const source=JSON.parse(await fs.readFile(path.join(dir,'.memory/sources',receipt.source_id+'.json'),'utf8'));
 assert.equal(source.text,text);
 const trailing=await vault.ingest({client:'manual',event_id:'trailing_title',role:'user',text:'请记住.......................'});
 assert.equal(trailing.status,'durable');
});

test('summaries are rebuilt from the current tree', async t => {
  const {vault, dir} = await freshVault(t);
  const folder = await vault.createFolder('全局记忆', '个人背景');
  await vault.create({folder: folder.path, title: '开发身份', body: '面向企业的独立开发者。'});
  const abstract = await fs.readFile(path.join(dir, '全局记忆', '个人背景', '.abstract.md'), 'utf8');
  assert.match(abstract, /开发身份/);
  const overview = await fs.readFile(path.join(dir, '全局记忆', '个人背景', '.overview.md'), 'utf8');
  assert.match(overview, /^# 个人背景/);
  assert.match(overview, /面向企业的独立开发者/);
  const summary = await vault.summary(folder.path);
  assert.equal(summary.abstract, abstract);
  await assert.rejects(vault.summary('不存在的目录'), /目录不存在/);
});

test('list exposes folder counts and hides forgotten memories', async t => {
  const {vault} = await freshVault(t);
  const folder = await vault.createFolder('全局记忆', '个人背景');
  const first = await vault.create({folder: folder.path, title: '一', body: '一'});
  await vault.create({folder: folder.path, title: '二', body: '二'});
  const roots = vault.list(null);
  const root = roots.find(f => f.path === '全局记忆');
  assert.equal(root.count, 1, '根目录直接子项为 1 个文件夹');
  const children = vault.list('全局记忆');
  assert.deepEqual(children.map(c => c.name).sort(), ['个人背景']);
  assert.equal(children[0].count, 2);
  await vault.forget(first.id);
  assert.equal(vault.list('全局记忆').find(c => c.path === folder.path).count, 1);
});

test('projectFor picks the longest matching binding', async t => {
  const {vault} = await freshVault(t);
  const bindings = [
    {directory: 'D:/Workspace', project_id: 'p_root'},
    {directory: 'D:/Workspace/memory-vault', project_id: 'p_child'},
  ];
  assert.equal(vault.projectFor('D:/Workspace/memory-vault/src', bindings), 'p_child');
  assert.equal(vault.projectFor('D:/Workspace/other', bindings), 'p_root');
  assert.equal(vault.projectFor('D:/Elsewhere', bindings), null);
  assert.equal(vault.projectFor('', bindings), null);
});

test('external edits are picked up by rescanning, not by stale state', async t => {
  const {vault, dir} = await freshVault(t);
  await writeMemory(dir, '全局记忆/外部写入.md', {id: 'mem_external', title: '外部写入', body: '由用户直接编辑'});
  assert.equal(vault.memories.some(m => m.id === 'mem_external'), false);
  await vault.scan();
  assert.equal(vault.memories.some(m => m.id === 'mem_external'), true);
  await vault.summaries();
  assert.match(await readIfExists(path.join(dir, '全局记忆', '.abstract.md')), /外部写入/);
});

test('compact purges history, orphan sources, forgotten tombstones and expired memories while preserving active memories', async t => {
  const {vault, dir} = await freshVault(t);
  const kept = await vault.create({folder: '全局记忆', title: '保留记忆', body: '第一版', source_ids: ['msg_keep']});
  await vault.revise(kept.id, {body: '第二版'});
  const expired = await vault.create({folder: '全局记忆', title: '已失效', body: '过期内容', source_ids: ['msg_expired']});
  await vault.revise(expired.id, {status: 'expired'});
  const deleted = await vault.create({folder: '全局记忆', title: '已遗忘', body: '遗忘内容', source_ids: ['msg_del']});
  await vault.forget(deleted.id);
  const candidate = await vault.create({folder: '待确认', title: '候选', body: '待确认内容', source_ids: ['msg_cand']});
  const pendingIngest = await vault.ingest({client: 'manual', role: 'user', event_id: 'ev_pending', text: '仍在排队的消息'});

  const sourcesDir = path.join(dir, '.memory/sources');
  await fs.mkdir(sourcesDir, {recursive: true});
  await fs.writeFile(path.join(sourcesDir, 'msg_keep.json'), '{"id":"msg_keep"}');
  await fs.writeFile(path.join(sourcesDir, 'msg_cand.json'), '{"id":"msg_cand"}');
  await fs.writeFile(path.join(sourcesDir, 'msg_orphan.json'), '{"id":"msg_orphan"}');
  await vault.recordUsage({client: 'antigravity', action: 'get', matched: [], provided: []});

  const first = await vault.compact({clearCandidates: false});
  assert.equal(first.activeMemories, 1);
  assert.equal(first.keptMemories, 2);
  assert.equal(first.removedExpired, 1);
  assert.equal(first.removedCandidates, 0);
  assert.ok(first.removedHistoryFiles >= 2);
  assert.ok(first.removedOrphanSources >= 1);
  assert.equal(first.clearedForgotten, 1);
  assert.equal(vault.get(kept.id).parent_revision, null);
  assert.equal(await exists(path.join(sourcesDir, 'msg_keep.json')), true);
  assert.equal(await exists(path.join(sourcesDir, 'msg_cand.json')), true);
  assert.equal(await exists(path.join(sourcesDir, pendingIngest.source_id + '.json')), true);
  assert.equal(await exists(path.join(sourcesDir, 'msg_orphan.json')), false);
  assert.equal((await vault.history(kept.id)).length, 0);
  assert.equal(vault.state.forgotten.length, 0);
  assert.equal(vault.state.usage.length, 0);
  assert.equal(vault.state.jobs.length, 1, '排队中任务应保留');

  const second = await vault.compact({clearCandidates: true});
  assert.equal(second.removedCandidates, 1);
  assert.equal(second.keptMemories, 1);
  assert.equal(await exists(path.join(sourcesDir, 'msg_cand.json')), false);
  assert.equal(await exists(path.join(dir, candidate.path)), false);
  assert.equal(vault.get(kept.id).body, '第二版');
});
