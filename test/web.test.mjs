// Guards the front end: it must exist, stay inside the CSP contract, only call
// routes the server really implements, and be served correctly.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createApplication, appRoot} from '../src/server.mjs';
import {tempDir} from './helpers.mjs';

const web = path.join(appRoot, 'web');
const readWeb = name => fs.readFile(path.join(web, name), 'utf8');
const exists = file => fs.access(file).then(() => true, () => false);

test('the four-page front end exists and obeys the content-security contract', async t => {
  for (const name of ['index.html', 'app.js', 'style.css']) {
    assert.equal(await exists(path.join(web, name)), true, `缺少 web/${name}`);
  }
  const [html, js, css] = await Promise.all([readWeb('index.html'), readWeb('app.js'), readWeb('style.css')]);

  assert.match(html, /<script[^>]+src="\/app\.js"/, 'index.html 必须引用 /app.js');
  assert.match(html, /<link[^>]+href="\/style\.css"/, 'index.html 必须引用 /style.css');
  assert.equal(/<script(?![^>]*\bsrc=)/i.test(html), false, '不允许内联脚本（CSP 会拦截）');
  assert.equal(/\son[a-z]+\s*=/i.test(html), false, '不允许内联事件处理器（CSP 会拦截）');
  assert.equal(/javascript:/i.test(html + js), false, '不允许 javascript: 协议');

  for (const [name, text] of [['index.html', html], ['app.js', js], ['style.css', css]]) {
    const external = text.match(/https?:\/\/[^\s"'`)]+/gi) || [];
    const remote = external.filter(url => !/^https?:\/\/(127\.0\.0\.1|localhost)\b/i.test(url));
    assert.deepEqual(remote, [], `${name} 不得引用外部资源（离线与 CSP 都要求自包含）`);
  }
  assert.equal(/\beval\s*\(|new Function\s*\(/.test(js), false, '不允许 eval/new Function');

  const checked = spawnSync(process.execPath, ['--check', path.join(web, 'app.js')], {stdio: 'ignore', timeout: 30000});
  assert.equal(checked.status, 0, 'web/app.js 语法检查未通过');
});

test('every interface the front end calls actually exists on the server', async t => {
  const js = await readWeb('app.js');
  const server = await fs.readFile(path.join(appRoot, 'src', 'server.mjs'), 'utf8');

  const called = new Set();
  for (const match of js.matchAll(/["'`]\/?api\/([a-z0-9/_-]+)/gi)) called.add(match[1].replace(/\/$/, ''));
  const declared = new Set();
  for (const match of server.matchAll(/route==='\/api\/([a-z0-9/_-]+)'/gi)) declared.add(match[1]);

  const missing = [...called].filter(route => !declared.has(route)).sort();
  assert.deepEqual(missing, [], 'app.js 调用了服务端不存在的接口');
  assert.ok(called.size >= 10, `界面只调用了 ${called.size} 个接口，疑似未接真实后端`);
  for (const route of ['state', 'tree', 'memory', 'memories', 'settings', 'export', 'import/preview', 'import/apply', 'test-model', 'forget', 'folders', 'search']) {
    assert.equal(called.has(route), true, `界面未接入 /api/${route}`);
  }
});

test('the front end is served with the right types and headers', async t => {
  const runtime = await tempDir('mv-web-runtime-');
  const vault = await tempDir('mv-web-vault-');
  t.after(() => fs.rm(runtime, {recursive: true, force: true}));
  t.after(() => fs.rm(vault, {recursive: true, force: true}));

  let application;
  for (let attempt = 0; attempt < 10 && !application; attempt++) {
    const port = 44000 + Math.floor(Math.random() * 1000);
    try {
      application = await createApplication({runtime, port, settingsOverride: {vault}});
    } catch (e) {
      if (e.code !== 'EADDRINUSE') throw e;
    }
  }
  assert.ok(application, '无法在测试端口上启动服务');
  t.after(() => application.close());

  const get = route => fetch(application.url + route);
  const page = await get('/');
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /text\/html/);
  assert.match(await page.text(), /<html/i);
  assert.match(page.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');

  const script = await get('/app.js');
  assert.equal(script.status, 200);
  assert.match(script.headers.get('content-type'), /javascript/);
  assert.equal((await script.text()).length > 0, true);

  const style = await get('/style.css');
  assert.equal(style.status, 200);
  assert.match(style.headers.get('content-type'), /text\/css/);

  assert.equal((await get('/missing-page')).status, 404);
  assert.equal((await get('/api/state')).status, 401, '未登录的接口访问必须被拒绝');
});
