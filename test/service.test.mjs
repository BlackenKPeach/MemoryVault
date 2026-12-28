// End-to-end acceptance for the real service: launcher, port, auth, HTTP surface.
// Everything runs against throwaway directories; the live vault is never touched.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {spawn, spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const launcher = path.join(appRoot, 'scripts', 'start.mjs');

function rawRequest(port, {path: route = '/api/state', method = 'GET', headers = {}}) {
  return new Promise((resolve, reject) => {
    const req = http.request({host: '127.0.0.1', port, path: route, method, headers}, res => {
      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => resolve({status: res.statusCode, headers: res.headers, body}));
    });
    req.on('error', reject);
    req.end();
  });
}

async function waitForHealth(port, timeout = 20000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/health`);
      if (res.ok) return await res.json();
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error('服务未在预期时间内就绪');
}

test('the launcher hosts the full HTTP surface end to end', async t => {
  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'mv-service-'));
  const runtime = path.join(work, 'runtime');
  const vault = path.join(work, 'vault');
  const log = await fs.open(path.join(work, 'launcher.log'), 'a');
  const port = 43000 + Math.floor(Math.random() * 900);

  const seeded = spawnSync(process.execPath, [path.join(appRoot, 'scripts', 'init.mjs')], {
    env: {...process.env, MEMORY_VAULT_DIR: vault}, stdio: 'ignore', timeout: 60000,
  });
  assert.equal(seeded.status, 0, '初始化测试记忆库失败');

  const child = spawn(process.execPath, [launcher, '--no-open', '--quiet', '--port', String(port), '--runtime', runtime, '--vault', vault], {
    cwd: appRoot, stdio: ['ignore', log.fd, log.fd],
  });
  let stopped = false;
  child.on('exit', () => { stopped = true; });
  t.after(async () => {
    if (!stopped) child.kill();
    await log.close();
    await fs.rm(work, {recursive: true, force: true});
  });

  const health = await waitForHealth(port);
  assert.equal(health.app, 'memory-vault');
  assert.equal(health.running, true);

  const token = (await fs.readFile(path.join(runtime, 'token'), 'utf8')).trim();
  assert.match(token, /^[0-9a-f]{64}$/);
  const service = JSON.parse(await fs.readFile(path.join(runtime, 'service.json'), 'utf8'));
  assert.equal(service.url, `http://127.0.0.1:${port}`);
  assert.equal(service.vault, path.resolve(vault));

  // 主机名限制：非 127.0.0.1 的 Host 必须被拒绝
  const foreignHost = await rawRequest(port, {headers: {host: 'evil.example:80'}});
  assert.equal(foreignHost.status, 403);

  // 未携带凭据的接口访问被拒绝
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/state`)).status, 401);
  const wrongToken = await fetch(`http://127.0.0.1:${port}/api/session`, {
    method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({token: 'f'.repeat(64)}),
  });
  assert.equal(wrongToken.status, 401);

  const boot = await fetch(`http://127.0.0.1:${port}/api/session`, {
    method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({token}),
  });
  assert.equal(boot.status, 200);
  const cookie = boot.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
  assert.match(cookie, /^mv_session=/);

  const api = async (route, {method = 'GET', body, headers = {}} = {}) => {
    const res = await fetch(`http://127.0.0.1:${port}/api/${route}`, {
      method,
      headers: {cookie, ...(body ? {'content-type': 'application/json', 'x-memory-request': '1'} : {}), ...headers},
      body: body ? JSON.stringify(body) : undefined,
    });
    const type = res.headers.get('content-type') || '';
    return {status: res.status, type, data: type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer())};
  };

  const state = await api('state');
  assert.equal(state.status, 200);
  assert.equal(state.data.vault, path.resolve(vault));
  assert.deepEqual(state.data.roots.map(item => item.name).sort(), ['全局记忆', '待确认', '项目记忆']);
  assert.equal(state.data.paused, false);
  assert.equal(state.data.processor.busy, false);
  assert.deepEqual(state.data.errors, []);

  // 写操作需要请求标记
  const noMarker = await fetch(`http://127.0.0.1:${port}/api/memories`, {
    method: 'POST', headers: {cookie, 'content-type': 'application/json'},
    body: JSON.stringify({folder: '全局记忆', title: '缺少标记', body: '不应写库'}),
  });
  assert.equal(noMarker.status, 403);
  assert.match((await noMarker.json()).error, /请求标记/);

  const created = await api('memories', {method: 'POST', body: {folder: '全局记忆', title: '端到端记忆', body: '通过 HTTP 写入的记忆。'}});
  assert.equal(created.status, 200);
  assert.equal(created.data.receipt.status, 'durable');
  assert.equal(created.data.scope, 'global');

  const fetched = await api(`memory?id=${encodeURIComponent(created.data.id)}`);
  assert.equal(fetched.data.body, '通过 HTTP 写入的记忆。');

  const revised = await api('memory', {method: 'PATCH', body: {id: created.data.id, body: '修订后的内容。', base_revision: created.data.revision}});
  assert.equal(revised.status, 200);
  assert.equal(revised.data.body, '修订后的内容。');
  const conflict = await api('memory', {method: 'PATCH', body: {id: created.data.id, body: '过期写入', base_revision: created.data.revision}});
  assert.equal(conflict.status, 409);

  const history = await api(`history?id=${encodeURIComponent(created.data.id)}`);
  assert.equal(history.data.length, 1);
  const raw = await api(`raw?id=${encodeURIComponent(created.data.id)}`);
  assert.match(raw.data.text, /^---/);
  const sources = await api(`source?id=${encodeURIComponent(created.data.id)}`);
  assert.deepEqual(sources.data, []);

  const tree = await api('tree');
  assert.ok(tree.data.items.some(item => item.path === '全局记忆'));
  const folderTree = await api('tree?parent=' + encodeURIComponent('全局记忆'));
  assert.ok(folderTree.data.items.some(item => item.path === '全局记忆/端到端记忆.md'));
  assert.ok(folderTree.data.summary.abstract.length > 0);

  const search = await api('search?q=' + encodeURIComponent('端到端'));
  assert.ok(search.data.some(item => item.id === created.data.id));

  const context = await api('context', {method: 'POST', body: {query: '端到端记忆', client: 'manual'}});
  assert.equal(context.status, 200);
  assert.ok(context.data.usage.provided.includes(created.data.id));
  assert.match(context.data.text, /相关历史资料/);
  const provided = await api('context/provided', {method: 'POST', body: {usage_id: context.data.usage.id}});
  assert.equal(provided.data.ok, true);

  const ingested = await api('ingest', {method: 'POST', body: {client: 'manual', session_id: 'e2e', turn_id: '1', role: 'user', text: '请记住：端到端测试的偏好是深色主题'}});
  assert.equal(ingested.data.status, 'durable');
  assert.equal(ingested.data.processing, 'pending', '语义归属由 AI 判断');
  const pending = await api('state');
  assert.equal(pending.data.queue.pending, 1);
  assert.equal(pending.data.connectors.manual.events, 1);

  const folder = await api('folders', {method: 'POST', body: {parent: '全局记忆', name: '端到端分类'}});
  assert.equal(folder.status, 200);
  assert.equal(folder.data.path, '全局记忆/端到端分类');

  const exported = await api('export', {method: 'POST', body: {readable: false}});
  assert.equal(exported.status, 200);
  assert.equal(exported.type, 'application/zip');
  assert.equal(exported.data.subarray(0, 2).toString(), 'PK');
  const preview = await api('import/preview', {method: 'POST', body: {data: exported.data.toString('base64')}});
  assert.equal(preview.data.counts.new + preview.data.counts.duplicate, preview.data.records.length);
  assert.ok(preview.data.records.length >= 8);
  const applied = await api('import/apply', {method: 'POST', body: {id: preview.data.id, policy: 'keep'}});
  assert.equal(applied.data.status, 'applied');

  const reindexed = await api('reindex', {method: 'POST', body: {}});
  assert.ok(reindexed.data.memories >= 8);

  const mcpCfg = await api('mcp-config');
  assert.equal(mcpCfg.status, 200);
  assert.ok(mcpCfg.data.mcpServers.memory_vault.command);
  assert.match(mcpCfg.data.mcpServers.memory_vault.args[0], /connectors[\\/]mcp\.mjs$/);
  assert.deepEqual(JSON.parse(mcpCfg.data.json).mcpServers.memory_vault, mcpCfg.data.mcpServers.memory_vault);

  const compacted = await api('compact', {method: 'POST', body: {clearCandidates: false}});
  assert.equal(compacted.status, 200);
  assert.ok(compacted.data.activeMemories >= 7);
  assert.equal(compacted.data.clearedUsage >= 1, true);

  const settings = await api('settings');
  assert.equal(settings.data.processing.hasKey, false);
  assert.equal(settings.data.embedding.provider, 'off');
  assert.equal(settings.data.vault, path.resolve(vault));
  const paused = await api('settings', {method: 'PUT', body: {paused: true}});
  assert.equal(paused.data.paused, true);
  const resumed = await api('settings', {method: 'PUT', body: {paused: false}});
  assert.equal(resumed.data.paused, false);

  const badModel = await api('test-model', {method: 'POST', body: {kind: 'processing', config: {provider: 'off'}}});
  assert.equal(badModel.status, 400);
  assert.match(badModel.data.error, /未启用/);
  const badKind = await api('test-model', {method: 'POST', body: {kind: 'nonsense', config: {provider: 'off'}}});
  assert.equal(badKind.status, 400);
  assert.match(badKind.data.error, /模型类别无效/);

  assert.equal((await api('jobs/retry', {method: 'POST', body: {}})).data.ok, true);
  assert.equal((await api('forget', {method: 'POST', body: {id: created.data.id}})).data.status, 'forgotten');
  assert.equal((await api('does-not-exist')).status, 404);

  const missingPage = await fetch(`http://127.0.0.1:${port}/nope`);
  assert.equal(missingPage.status, 404);

  // 第二个启动器实例必须拒绝启动，避免两个写入者
  const second = spawnSync(process.execPath, [launcher, '--no-open', '--quiet', '--port', String(port + 1), '--runtime', runtime, '--vault', vault], {cwd: appRoot, stdio: 'ignore', timeout: 30000});
  assert.equal(second.status, 1, '重复启动应被拒绝');

  child.kill('SIGTERM');
  const deadline = Date.now() + 15000;
  while (!stopped && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(stopped, true, '启动器应响应停止信号');
  await new Promise(resolve => setTimeout(resolve, 300));
  const alive = await rawRequest(port, {}).then(() => true, () => false);
  assert.equal(alive, false, '退出后端口应已关闭');

  // Windows 无法向子进程投递可捕获信号，强制终止会留下锁文件；
  // 下一次启动必须能识别死进程并接管，而不是永久拒绝启动。
  const restart = spawn(process.execPath, [launcher, '--no-open', '--quiet', '--port', String(port), '--runtime', runtime, '--vault', vault], {
    cwd: appRoot, stdio: ['ignore', log.fd, log.fd],
  });
  let restarted = false;
  restart.on('exit', () => { restarted = true; });
  const secondHealth = await waitForHealth(port);
  assert.equal(secondHealth.running, true, '残留锁应被下一次启动接管');
  restart.kill();
  const restartDeadline = Date.now() + 10000;
  while (!restarted && Date.now() < restartDeadline) await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(restarted, true, '重启的启动器应能停止');
});
