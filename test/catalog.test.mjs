import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {CATALOG_START, CATALOG_END, buildCatalog, mergeManagedBlock, scanCatalogFromDisk, syncRuleFiles} from '../src/catalog.mjs';
import {freshVault, tempDir} from './helpers.mjs';

test('buildCatalog filters inactive entries, groups scopes, and degrades cleanly under maxChars', async () => {
  const folders = [
    {path: '全局记忆', name: '全局记忆', parent: null, project_id: null},
    {path: '全局记忆/个人信息', name: '个人信息', parent: '全局记忆', project_id: null},
    {path: '项目记忆/甲项目', name: '甲项目', parent: '项目记忆', project_id: 'project_a'},
  ];
  const memories = [
    {id: 'mem_1', title: '身份', path: '全局记忆/个人信息/身份.md', parent: '全局记忆/个人信息', scope: 'global', status: 'active', protected: true, body: '- 称呼为小墨\n- 偏好简单解释'},
    {id: 'mem_2', title: '设计风格', path: '全局记忆/设计风格.md', parent: '全局记忆', scope: 'global', status: 'active', protected: false, body: '偏好简洁白底界面'},
    {id: 'mem_3', title: '待定', path: '待确认/待定.md', parent: '待确认', scope: null, status: 'candidate', protected: false, body: '不应出现'},
    {id: 'mem_4', title: '已过期', path: '全局记忆/已过期.md', parent: '全局记忆', scope: 'global', status: 'expired', protected: true, body: '不应出现'},
    {id: 'mem_5', title: '已遗忘', path: '全局记忆/已遗忘.md', parent: '全局记忆', scope: 'global', status: 'forgotten', protected: true, body: '不应出现'},
    {id: 'mem_6', title: '部署方式', path: '项目记忆/甲项目/部署方式.md', parent: '项目记忆/甲项目', scope: 'project', project_id: 'project_a', status: 'active', protected: false, body: '离线部署'},
  ];

  const cat = buildCatalog(memories, folders, 12, {includeProjects: true});
  assert.equal(cat.revision, 12);
  assert.deepEqual(cat.global.map(m => m.id), ['mem_1', 'mem_2']);
  assert.equal(cat.projects.length, 1);
  assert.equal(cat.projects[0].name, '甲项目');
  assert.deepEqual(cat.projects[0].items.map(m => m.id), ['mem_6']);
  assert.match(cat.markdown, /称呼为小墨；偏好简单解释/);
  assert.match(cat.markdown, /`mem_2` 设计风格：偏好简洁白底界面/);
  assert.match(cat.markdown, /`mem_6` 部署方式/);
  assert.match(cat.markdown, /可主动调用 `memory_remember`/);
  assert.doesNotMatch(cat.markdown, /未经用户确认不擅自调用/);
  assert.doesNotMatch(cat.markdown, /待定|已过期|已遗忘/);

  const noProj = buildCatalog(memories, folders, 12, {includeProjects: false});
  assert.equal(noProj.projects.length, 0);
  assert.doesNotMatch(noProj.markdown, /甲项目/);

  const mixed = [
    {id: 'mem_p', title: '核心项', path: '全局记忆/核心项.md', parent: '全局记忆', scope: 'global', status: 'active', protected: true, body: '重要保护摘要内容'},
    ...Array.from({length: 12}, (_, i) => ({
      id: `mem_u_${i}`,
      title: `普通项${i}`,
      path: `全局记忆/普通项${i}.md`,
      parent: '全局记忆',
      scope: 'global',
      status: 'active',
      protected: false,
      body: '普通摘要填充文本'.repeat(8),
    })),
  ];
  const allMode = buildCatalog(mixed, folders, 2, {maxChars: 4000});
  assert.match(allMode.markdown, /重要保护摘要内容/);
  assert.match(allMode.markdown, /普通摘要填充文本/);

  const protectedOnly = buildCatalog(mixed, folders, 2, {maxChars: 900});
  assert.ok(protectedOnly.markdown.length <= 900);
  assert.match(protectedOnly.markdown, /重要保护摘要内容/);
  assert.doesNotMatch(protectedOnly.markdown, /普通摘要填充文本/);

  const many = Array.from({length: 40}, (_, i) => ({
    id: `mem_big_${i}`,
    title: `条目${i}`,
    path: `全局记忆/条目${i}.md`,
    parent: '全局记忆',
    scope: 'global',
    status: 'active',
    protected: true,
    body: '非常长的摘要说明'.repeat(12),
  }));
  const degraded = buildCatalog(many, folders, 2, {maxChars: 1300});
  assert.ok(degraded.markdown.length <= 1300);
  assert.doesNotMatch(degraded.markdown, /非常长的摘要说明/);
  assert.match(degraded.markdown, /`mem_big_0` 条目0/);

  const truncated = buildCatalog(many, folders, 2, {maxChars: 350});
  assert.ok(truncated.markdown.length <= 350);
  assert.match(truncated.markdown, /共 40 条/);
});

test('mergeManagedBlock handles empty, append, idempotent update, and malformed markers', () => {
  const created = mergeManagedBlock('', '## 目录\n- A');
  assert.equal(created, `${CATALOG_START}\n## 目录\n- A\n${CATALOG_END}\n`);

  const base = '# 用户自定义规则\n必须保留这一行。\n';
  const appended = mergeManagedBlock(base, '## 目录\n- 第一版');
  assert.match(appended, /必须保留这一行。/);
  assert.match(appended, /- 第一版/);

  const updated = mergeManagedBlock(appended + '\n尾部自定义内容\n', '## 目录\n- 第二版');
  assert.match(updated, /必须保留这一行。/);
  assert.match(updated, /尾部自定义内容/);
  assert.doesNotMatch(updated, /- 第一版/);
  assert.match(updated, /- 第二版/);

  assert.equal(mergeManagedBlock(updated, '## 目录\n- 第二版'), updated);
  assert.throws(() => mergeManagedBlock(CATALOG_START + '\n缺失结束标记', '内容'), /标记不完整/);
  assert.throws(() => mergeManagedBlock(`${CATALOG_END}\n${CATALOG_START}`, '内容'), /标记不完整/);
});

test('scanCatalogFromDisk reads live vault read-only while writer.lock is held', async t => {
  const {vault, dir} = await freshVault(t);
  const project = await vault.createFolder('项目记忆', '测试工程', {project: true});
  await vault.create({folder: '全局记忆', title: '称呼', body: '称呼为小墨', protected: true});
  await vault.create({folder: project.path, title: '构建', body: '使用 npm test'});
  await vault.create({folder: '待确认', title: '候选', body: '不应出现'});

  const beforeState = await fs.readFile(path.join(dir, '.memory/state.json'), 'utf8');
  const beforeLock = await fs.readFile(path.join(dir, '.memory/writer.lock'), 'utf8');

  const cat = await scanCatalogFromDisk(dir, {includeProjects: true});
  assert.equal(cat.global.length, 1);
  assert.equal(cat.global[0].title, '称呼');
  assert.equal(cat.projects.length, 1);
  assert.equal(cat.projects[0].items[0].title, '构建');
  assert.doesNotMatch(cat.markdown, /候选/);

  assert.equal(await fs.readFile(path.join(dir, '.memory/state.json'), 'utf8'), beforeState);
  assert.equal(await fs.readFile(path.join(dir, '.memory/writer.lock'), 'utf8'), beforeLock);
});

test('syncRuleFiles backs up pre-existing rule files only once before marker injection', async t => {
  const dir = await tempDir('mv-rule-sync-');
  t.after(() => fs.rm(dir, {recursive: true, force: true}));
  const file = path.join(dir, 'GEMINI.md');
  await fs.writeFile(file, '# 我的规则\n');

  const first = await syncRuleFiles([{client: 'antigravity', file}], '## 目录\n- 一', {backup: true});
  assert.equal(first[0].status, 'updated');
  const backupsAfterFirst = (await fs.readdir(dir)).filter(n => n.includes('memory-vault-backup'));
  assert.equal(backupsAfterFirst.length, 1);

  const second = await syncRuleFiles([{client: 'antigravity', file}], '## 目录\n- 二', {backup: true});
  assert.equal(second[0].status, 'updated');
  const backupsAfterSecond = (await fs.readdir(dir)).filter(n => n.includes('memory-vault-backup'));
  assert.equal(backupsAfterSecond.length, 1);
  assert.match(await fs.readFile(file, 'utf8'), /# 我的规则/);
  assert.match(await fs.readFile(file, 'utf8'), /- 二/);
});
