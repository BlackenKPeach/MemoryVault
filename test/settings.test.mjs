import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {Settings} from '../src/settings.mjs';
import {exists} from '../src/util.mjs';
import {tempDir} from './helpers.mjs';

const baseline = {
  version: 1,
  vault: 'D:/Workspace/Memories',
  paused: false,
  bindings: [],
  processing: {provider: 'off', url: '', model: '', keyProtected: ''},
  embedding: {provider: 'off', url: '', model: '', keyProtected: ''},
};

async function freshSettings(t) {
  const dir = await tempDir('mv-settings-');
  t.after(() => fs.rm(dir, {recursive: true, force: true}));
  await fs.writeFile(path.join(dir, 'settings.json'), JSON.stringify(baseline, null, 2));
  const settings = await new Settings(dir).open();
  return {settings, dir};
}

test('a missing settings file falls back to usable defaults', async t => {
  const dir = await tempDir('mv-settings-empty-');
  t.after(() => fs.rm(dir, {recursive: true, force: true}));
  const settings = await new Settings(dir).open();
  assert.equal(settings.value.paused, false);
  assert.equal(settings.value.processing.provider, 'off');
  assert.equal(settings.value.embedding.provider, 'off');
  assert.deepEqual(settings.value.bindings, []);
  assert.equal(path.isAbsolute(settings.value.vault), true);
  assert.equal(path.basename(settings.value.vault), 'Memories');
  const saved = await settings.save({paused: true});
  assert.equal(saved.paused, true);
  assert.equal(await exists(path.join(dir, 'settings.json')), true);
});

test('a partially written settings file is repaired on open', async t => {
  const dir = await tempDir('mv-settings-partial-');
  t.after(() => fs.rm(dir, {recursive: true, force: true}));
  await fs.writeFile(path.join(dir, 'settings.json'), JSON.stringify({version: 1, vault: 'D:/Custom/Vault', processing: {provider: 'external', url: 'https://api.example.com/v1', model: 'm'}}));
  const settings = await new Settings(dir).open();
  assert.equal(settings.value.vault, 'D:/Custom/Vault');
  assert.equal(settings.value.processing.provider, 'external');
  assert.equal(settings.value.processing.keyProtected, '', '缺失字段应补默认值');
  assert.equal(settings.value.embedding.provider, 'off');
  assert.deepEqual(settings.value.bindings, []);
});

test('the two API groups are configured and reported independently', async t => {
  const {settings} = await freshSettings(t);
  const saved = await settings.save({
    processing: {provider: 'external', url: 'https://api.example.com/v1/', model: 'chat-model'},
  });
  assert.equal(saved.processing.provider, 'external');
  assert.equal(saved.processing.url, 'https://api.example.com/v1');
  assert.equal(saved.processing.model, 'chat-model');
  assert.equal(saved.processing.hasKey, false);
  assert.equal(saved.embedding.provider, 'off', '配置整理模型不得影响 Embedding');
  assert.equal('keyProtected' in saved.processing, false, '对外状态不得暴露密钥字段');

  const second = await settings.save({embedding: {provider: 'local', url: 'http://127.0.0.1:11434/v1', model: 'bge-m3'}});
  assert.equal(second.embedding.provider, 'local');
  assert.equal(second.processing.model, 'chat-model', 'Embedding 配置不得覆盖整理模型');
});

test('invalid endpoints and missing fields are rejected', async t => {
  const {settings} = await freshSettings(t);
  const cases = [
    {provider: 'external', url: 'not-a-url', model: 'm'},
    {provider: 'external', url: 'https://user:pass@example.com/v1', model: 'm'},
    {provider: 'external', url: 'https://example.com/v1?key=x', model: 'm'},
    {provider: 'external', url: 'ftp://example.com/v1', model: 'm'},
    {provider: 'external', url: 'https://example.com/v1', model: ''},
    {provider: 'sideways', url: 'https://example.com/v1', model: 'm'},
  ];
  for (const config of cases) {
    await assert.rejects(settings.save({processing: config}), /服务地址|模型名称|运行方式|不含凭据/, JSON.stringify(config));
  }
  const off = await settings.save({processing: {provider: 'off', url: '', model: ''}});
  assert.equal(off.processing.provider, 'off');
});

test('bindings are resolved to absolute directories', async t => {
  const {settings} = await freshSettings(t);
  const saved = await settings.save({bindings: [{directory: '.', project_id: 'project_1'}]});
  assert.equal(path.isAbsolute(saved.bindings[0].directory), true);
  assert.equal(saved.bindings[0].project_id, 'project_1');
  await assert.rejects(settings.save({bindings: 'nope'}), /绑定无效/);
});

test('pause state persists and config() returns the usable runtime shape', async t => {
  const {settings, dir} = await freshSettings(t);
  await settings.save({paused: true});
  assert.equal(settings.value.paused, true);
  const reloaded = await new Settings(dir).open();
  assert.equal(reloaded.value.paused, true);
  const config = reloaded.config('processing');
  assert.deepEqual(config, {provider: 'off', url: '', model: '', key: ''});
});

test('API keys are stored through Windows DPAPI, never in plaintext', {skip: process.platform !== 'win32'}, async t => {
  const {settings, dir} = await freshSettings(t);
  const secret = 'sk-test-' + Math.random().toString(36).slice(2);
  const saved = await settings.save({processing: {provider: 'external', url: 'https://api.example.com/v1', model: 'm', key: secret}});
  assert.equal(saved.processing.hasKey, true);

  const raw = await fs.readFile(path.join(dir, 'settings.json'), 'utf8');
  assert.equal(raw.includes(secret), false, '密钥不得明文落盘');
  assert.match(JSON.parse(raw).processing.keyProtected, /^[A-Za-z0-9+/=]+$/);

  assert.equal(settings.config('processing').key, secret, 'DPAPI 往返应还原密钥');
  assert.equal(settings.config('processing', {key: 'draft-key'}).key, 'draft-key', '草稿配置优先使用输入密钥');

  const cleared = await settings.save({processing: {provider: 'external', url: 'https://api.example.com/v1', model: 'm', clearKey: true}});
  assert.equal(cleared.processing.hasKey, false);
  assert.equal(settings.config('processing').key, '');
});
