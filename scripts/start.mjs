import fs from 'node:fs/promises';
import {defaultRuntime} from '../src/paths.mjs';
import {rmSync} from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {createApplication, appRoot} from '../src/server.mjs';
import {readJson, exists, atomic, now} from '../src/util.mjs';

// Single entry point for the background service plus its on-demand window.
// The window is opened by handing the browser a one-time fragment token; the
// server turns it into an HttpOnly session cookie and the UI clears it.
const args = process.argv.slice(2);
const flag = name => args.includes('--' + name);
const value = name => {
  const index = args.indexOf('--' + name);
  return index >= 0 && args[index + 1] && !args[index + 1].startsWith('--') ? args[index + 1] : undefined;
};

if (flag('help')) {
  console.log(`用法：node scripts/start.mjs [选项]

  --open            启动后用默认浏览器打开管理界面（默认）
  --no-open         只启动服务
  --port <端口>     监听端口，默认 43127，被占用时自动换用空闲端口
  --runtime <目录>  运行数据目录（令牌、设置、状态），默认 <工程>/.runtime
  --vault <目录>    记忆库目录，覆盖设置中的路径
  --quiet           不打印启动横幅

服务只监听 127.0.0.1。关闭窗口不影响后台运行，请用退出接口或 Ctrl+C 停止。`);
  process.exit(0);
}

const runtime = path.resolve(value('runtime') || defaultRuntime);
const requestedPort = Number(value('port') || process.env.MEMORY_VAULT_PORT || 43127);
const openBrowser = !flag('no-open');

await fs.mkdir(runtime, {recursive: true});
const lockFile = path.join(runtime, 'launcher.lock');
if (await exists(lockFile)) {
  const previous = await readJson(lockFile, {});
  let alive = false;
  if (previous.pid) {
    try {
      process.kill(previous.pid, 0);
      alive = previous.pid !== process.pid;
    } catch (e) {
      alive = e.code !== 'ESRCH';
    }
  }
  if (alive) {
    const service = await readJson(path.join(runtime, 'service.json'), null);
    console.error(`记忆库服务已在运行（pid ${previous.pid}${service?.url ? '，' + service.url : ''}）。`);
    console.error('如需重启，请先退出既有服务；窗口可直接用上面的地址打开。');
    process.exit(1);
  }
  await fs.rm(lockFile, {force: true});
}
await atomic(lockFile, JSON.stringify({pid: process.pid, started: now()}));

// Pick a free port when the preferred one is taken by something else.
const probe = port => new Promise(resolve => {
  const tester = spawn(process.execPath, ['-e', `const s=require('net').createServer();s.once('error',()=>process.exit(1));s.listen(${port},'127.0.0.1',()=>{s.close(()=>process.exit(0))});`], {stdio: 'ignore', windowsHide: true});
  tester.on('exit', code => resolve(code === 0));
});
let port = requestedPort;
if (!(await probe(port))) {
  let candidate = null;
  for (let attempt = 0; attempt < 20 && !candidate; attempt++) {
    const next = requestedPort + 1 + attempt;
    if (await probe(next)) candidate = next;
  }
  if (!candidate) throw new Error('找不到可用端口');
  console.error(`端口 ${requestedPort} 已被占用，改用 ${candidate}。`);
  port = candidate;
}

const override = value('vault') ? {vault: path.resolve(value('vault'))} : undefined;
const application = await createApplication({runtime, port, settingsOverride: override});

const banner = `记忆库服务已启动
  地址：${application.url}
  记忆库：${application.v.root}
  运行数据：${runtime}
  停止：Ctrl+C，或在设置页选择退出`;
if (!flag('quiet')) console.log(banner);

if (openBrowser) {
  const target = `${application.url}/#${application.token}`;
  const opener = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', target]]
    : process.platform === 'darwin' ? ['open', [target]]
    : ['xdg-open', [target]];
  spawn(opener[0], opener[1], {detached: true, stdio: 'ignore', windowsHide: true}).unref();
}

let stopping = false;
const shutdown = async signal => {
  if (stopping) return;
  stopping = true;
  if (!flag('quiet')) console.log(`收到 ${signal}，正在停止…`);
  await application.close().catch(() => {});
  await fs.rm(lockFile, {force: true}).catch(() => {});
  process.exit(0);
};
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => shutdown(signal));
process.on('exit', () => { try { rmSync(lockFile, {force: true}); } catch {} });
