import {chromium} from 'playwright';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {createApplication,appRoot} from '../src/server.mjs';
import {parseMemory} from '../src/util.mjs';

const work=await fs.mkdtemp(path.join(os.tmpdir(),'mv-browser-'));
const output=path.join(appRoot,'test-output');await fs.mkdir(output,{recursive:true});
let app,browser,mock;
try{
 mock=http.createServer(async(req,res)=>{for await(const ignored of req){}res.setHeader('content-type','application/json');res.end(JSON.stringify(req.url.endsWith('/embeddings')?{data:[{embedding:[0.1,0.2,0.3]}]}:{choices:[{message:{content:'OK'}}]}));});await new Promise(r=>mock.listen(0,'127.0.0.1',r));
 app=await createApplication({runtime:path.join(work,'runtime'),port:0,settingsOverride:{vault:path.join(work,'vault')}});
 const project=await app.v.createFolder('项目记忆','浏览器验收',{project:true});await app.v.create({folder:'全局记忆',title:'全局背景',body:'仅用于浏览器验收的临时数据。'});
 browser=await chromium.launch({headless:true,channel:process.env.PLAYWRIGHT_CHANNEL||'msedge'});
 const page=await browser.newPage({viewport:{width:1280,height:900}}),errors=[];
 page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.text().includes('Content Security Policy'))errors.push(m.text());});
 await page.goto(app.url+'/#'+app.token);
 await page.getByRole('heading',{name:'浏览器验收',exact:true}).waitFor();
 assert.equal(new URL(page.url()).hash,'','访问凭据应从地址中移除');
 const action=a=>page.locator(`[data-action="${a}"]`).click();
 const tab=async name=>{const target=page.locator(`[data-tab="${name}"]`);if(!await target.isVisible())await page.getByRole('button',{name:'展开侧栏',exact:true}).click();await target.click();if(name==='tree')await page.locator('.reader').waitFor();else await page.getByRole('heading',{name:{pending:'待确认记忆',migration:'记忆迁移',settings:'设置'}[name],exact:true}).waitFor();};
 const save=()=>page.locator('[data-modal-action="save"]').click();
 const screenshot=async name=>{await page.waitForTimeout(180);return page.screenshot({path:path.join(output,name+'.png'),fullPage:true});};
 await screenshot('real-folder');
 await page.getByRole('button',{name:'收起侧栏',exact:true}).click();assert.equal(await page.locator('#sidebar').isVisible(),false);
 await page.keyboard.press('Control+k');assert.equal(await page.locator('#sidebar').isVisible(),true);assert.equal(await page.locator('#search-input').evaluate(e=>e===document.activeElement),true);
 await action('new-memory');await page.locator('#edit-title').fill('实际保存验收');await page.locator('#edit-body').fill('通过真实前台保存到文件。');await save();
 await page.getByRole('heading',{name:'实际保存验收',exact:true}).waitFor();
 let m=app.v.memories.find(m=>m.title==='实际保存验收');assert.ok(m);assert.equal(parseMemory(await fs.readFile(path.join(app.v.root,m.path),'utf8')).body,'通过真实前台保存到文件。');
 await action('edit');await page.locator('#edit-body').fill('真实修订后的正文。');await save();await page.locator('.body-text').filter({hasText:'真实修订后的正文。'}).waitFor();assert.equal((await app.v.history(m.id)).length,1);
 await action('raw');await page.locator('#modal-body .code').filter({hasText:'schema_version: 1'}).waitFor();await page.locator('[data-modal-action="close"]').click();
 await screenshot('real-tree');
 await page.locator('#search-input').fill('全局背景');await page.getByRole('heading',{name:'搜索结果'}).waitFor();await page.locator('.item[data-memory]').click();await page.getByRole('heading',{name:'全局背景',exact:true}).waitFor();
 const pending=await app.v.create({folder:'待确认',title:'临时验收',body:'本条临时验收记忆需要确认归属。'});
 await tab('pending');await page.locator('#pending-body').waitFor();await screenshot('real-pending');await page.locator('#pending-folder').selectOption(project.path);await action('confirm-pending');await page.waitForFunction(()=>document.querySelector('#main').textContent.includes('当前没有待确认'));assert.equal(app.v.get(pending.id).scope,'project');
 await tab('settings');await page.locator('#processing-provider').selectOption('local');await page.locator('#processing-url').fill(`http://127.0.0.1:${mock.address().port}/v1`);await page.locator('#processing-model').fill('qa-model');await page.locator('#processing-key').fill('FAKE_QA_KEY');
 await page.locator('[data-action="test-model"][data-kind="processing"]').click();await page.locator('#processing-result').filter({hasText:'连接成功'}).waitFor();
 await page.locator('[data-action="save-api"][data-kind="processing"]').click();await page.locator('#processing-result').filter({hasText:'配置已保存'}).waitFor();assert.equal(await page.locator('#processing-key').inputValue(),'');assert.equal(app.settings.public().processing.hasKey,true);
 const stored=await fs.readFile(path.join(work,'runtime/settings.json'),'utf8');assert.equal(stored.includes('FAKE_QA_KEY'),false);
 await screenshot('real-settings');
 await tab('migration');await screenshot('real-migration');const downloadPromise=page.waitForEvent('download');await action('export');const download=await downloadPromise,file=path.join(work,'export.zip');await download.saveAs(file);assert.equal((await fs.readFile(file)).subarray(0,2).toString(),'PK');
 await page.locator('#import-file').setInputFiles(file);await action('import-preview');await page.getByRole('heading',{name:'导入预览'}).waitFor();await page.locator('#import-policy').selectOption('keep');await action('import-apply');await page.locator('#toast').filter({hasText:'导入已完成'}).waitFor();
 await action('open-diagnostics');await page.getByRole('heading',{name:'运行状态与诊断'}).waitFor();await page.locator('[data-modal-action="close"]').click();
 for(const width of[1280,900,736,390,320]){await page.setViewportSize({width,height:900});for(const name of['tree','pending','migration','settings']){await tab(name);await page.waitForTimeout(80);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,`页面溢出 ${name}/${width}`);}}
 await screenshot('real-mobile');await page.setViewportSize({width:1280,height:900});await page.emulateMedia({colorScheme:'dark'});await page.waitForTimeout(200);await screenshot('real-dark');
 assert.deepEqual(errors,[]);await fs.writeFile(path.join(output,'browser-result.json'),JSON.stringify({status:'passed',checks:['真实保存与落盘','修订历史','原文读取','搜索定位','待确认归档','模型实际 HTTP 测试（本机测试服务）','密钥加密','ZIP下载与导入','四页窄屏','CSP'],widths:[1280,900,736,390,320],errors,limitation:'使用临时库和本机模型测试服务；未证明真实模型供应商或 Codex/DSH 接入'},null,2));
 console.log('Browser acceptance passed; screenshots and results are in test-output.');
}finally{
 await browser?.close();await app?.close();if(mock)await new Promise(r=>mock.close(r));
 const resolved=path.resolve(work);assert.ok(resolved.startsWith(path.resolve(os.tmpdir())+path.sep)&&path.basename(resolved).startsWith('mv-browser-'));await fs.rm(resolved,{recursive:true,force:true});
}
