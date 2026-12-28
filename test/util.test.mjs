import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {safeRelative, filename, inside, parseMemory, encodeMemory, tokens, atomic, hash} from '../src/util.mjs';
import {tempDir, memoryMarkdown} from './helpers.mjs';

test('safeRelative accepts ordinary relative paths', () => {
  assert.equal(safeRelative('全局记忆/个人背景/身份.md'), '全局记忆/个人背景/身份.md');
  assert.equal(safeRelative('a\\b.md'), 'a/b.md');
  assert.equal(safeRelative('.memory/state.json'), '.memory/state.json');
});

test('safeRelative rejects absolute paths, drive letters and traversal', () => {
  for (const bad of ['/abs/x.md', 'C:/x.md', 'a/../../b.md', 'a//b.md', './a.md', 'a/b.md ', 'a/b. ', 'a/<b>.md', 'a|b.md', '']) {
    assert.throws(() => safeRelative(bad), /路径/, `应拒绝：${JSON.stringify(bad)}`);
  }
  assert.throws(() => safeRelative('a\0b'), /路径/);
  assert.throws(() => safeRelative('x'.repeat(600)), /路径/);
});

test('filename rejects reserved device names and bad characters', () => {
  assert.equal(filename('正常名称'), '正常名称');
  assert.equal(filename('尾部空格 '), '尾部空格', '两端空白应被裁掉');
  assert.throws(() => filename('CON'), /保留名/);
  assert.throws(() => filename('lpt1.txt'), /保留名/);
  assert.throws(() => filename('a/b'), /名称无效/);
  assert.throws(() => filename('星号*名'), /名称无效/);
  assert.throws(() => filename('   '), /名称无效/);
  assert.throws(() => filename('x'.repeat(91)), /名称无效/);
});

test('inside blocks escapes and symlinked directories', async t => {
  const root = await tempDir();
  t.after(() => fs.rm(root, {recursive: true, force: true}));
  await fs.mkdir(path.join(root, '全局记忆'), {recursive: true});
  assert.equal(await inside(root, '全局记忆'), path.join(root, '全局记忆'));
  await assert.rejects(inside(root, '../outside'), /路径/);

  const outside = path.join(await tempDir(), 'target');
  t.after(() => fs.rm(path.dirname(outside), {recursive: true, force: true}));
  await fs.mkdir(outside, {recursive: true});
  const link = path.join(root, '全局记忆', 'link');
  try {
    await fs.symlink(outside, link, 'junction');
  } catch (e) {
    t.diagnostic('无法创建 junction，跳过符号链接检查：' + e.code);
    return;
  }
  await assert.rejects(inside(root, '全局记忆/link/x.md'), /符号链接/);
});

test('parseMemory and encodeMemory round-trip metadata and body', () => {
  const text = memoryMarkdown({title: '往返', body: '第一行\n\n第二行', source_ids: ['msg_1'], protected: true});
  const memory = parseMemory(text);
  assert.equal(memory.title, '往返');
  assert.equal(memory.body, '第一行\n\n第二行');
  assert.deepEqual(memory.source_ids, ['msg_1']);
  assert.equal(memory.protected, true);
  const again = parseMemory(encodeMemory({...memory, path: '全局记忆/x.md', type: 'file', name: 'x.md', parent: '全局记忆'}));
  assert.equal(again.body, '第一行\n\n第二行');
  assert.equal(again.path, undefined, '派生字段不得写回文件');
  assert.equal(again.type, undefined);
});

test('parseMemory rejects markdown without valid metadata', () => {
  assert.throws(() => parseMemory('# 没有元数据'), /缺少元数据/);
  assert.throws(() => parseMemory('---\ntitle: 无 id\n---\n\n正文'), /元数据无效/);
  assert.throws(() => parseMemory('---\nid: mem_1\nrevision: rev_1\nschema_version: 2\n---\n\n正文'), /元数据无效/);
});

test('tokens splits Chinese into bigrams and dedupes', () => {
  const list = tokens('记忆库 memory 记忆库');
  assert.ok(list.includes('记忆库'));
  assert.ok(list.includes('记忆'));
  assert.ok(list.includes('忆库'));
  assert.ok(list.includes('memory'));
  assert.equal(list.filter(t => t === '记忆库').length, 1);
  assert.equal(tokens('').length, 0);
});

test('atomic writes replace content without leaving temp files', async t => {
  const root = await tempDir();
  t.after(() => fs.rm(root, {recursive: true, force: true}));
  const file = path.join(root, 'nested', 'value.txt');
  await atomic(file, 'first');
  await atomic(file, 'second');
  assert.equal(await fs.readFile(file, 'utf8'), 'second');
  assert.deepEqual(await fs.readdir(path.dirname(file)), ['value.txt']);
});

test('hash is stable for strings and objects', () => {
  assert.equal(hash('abc'), hash('abc'));
  assert.notEqual(hash('abc'), hash('abd'));
  assert.equal(hash({a: 1}), hash({a: 1}));
});
