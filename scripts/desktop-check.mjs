import {_electron} from 'playwright';
import electronExecutable from 'electron';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createApplication,appRoot} from '../src/server.mjs';

const work=await fs.mkdtemp(path.join(os.tmpdir(),'mv-desktop-'));
const runtime=path.join(work,'runtime'),output=path.join(appRoot,'test-output');
let service,desktop;
try{
 await fs.mkdir(output,{recursive:true});service=await createApplication({runtime,port:0,settingsOverride:{vault:path.join(work,'vault')}});
 await service.v.createFolder('项目记忆','桌面窗口验收',{project:true});
 desktop=await _electron.launch({executablePath:electronExecutable,args:[path.join(appRoot,'desktop/main.mjs'),'--runtime',runtime],timeout:20000});
 const page=await desktop.firstWindow({timeout:15000}),errors=[];page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(e.message));
 await page.getByRole('heading',{name:'桌面窗口验收',exact:true}).waitFor();
 assert.equal(await page.locator('#desktop-titlebar').isVisible(),true);
 assert.equal(await page.locator('[data-native-menu]').count(),4);
 assert.equal(await page.evaluate(()=>typeof window.require),'undefined');
 assert.equal(await page.evaluate(()=>typeof window.memoryDesktop.menu),'function');
 assert.equal(new URL(page.url()).hash,'');
 for(const dark of [false,true]){
  await desktop.evaluate(({nativeTheme},dark)=>{nativeTheme.themeSource=dark?'dark':'light';},dark);await page.emulateMedia({colorScheme:dark?'dark':'light'});await page.waitForTimeout(240);
  const color=await page.locator('#desktop-titlebar').evaluate(e=>getComputedStyle(e).backgroundColor);
  assert.equal(color,dark?'rgb(28, 30, 34)':'rgb(243, 244, 241)');
  await page.screenshot({path:path.join(output,dark?'desktop-dark.png':'desktop-light.png')});
 }
 const original=await desktop.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];const bounds=w.getBounds();w.maximize();return bounds;});
 await page.waitForTimeout(200);assert.equal(await desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isMaximized()),true);
 await desktop.evaluate(({BrowserWindow},bounds)=>{const w=BrowserWindow.getAllWindows()[0];w.unmaximize();w.setBounds(bounds);},original);
 await desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].minimize());await page.waitForTimeout(100);
 assert.equal(await desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isMinimized()),true);
 await desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].restore());
 await desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.send('memory:action','migration'));
 await page.getByRole('heading',{name:'记忆迁移',exact:true}).waitFor();
 await page.waitForTimeout(180);await page.screenshot({path:path.join(output,'desktop-migration.png')});
 const exportFile=path.join(work,'desktop.memory.zip');
 await desktop.evaluate(({BrowserWindow},target)=>{const session=BrowserWindow.getAllWindows()[0].webContents.session;session.removeAllListeners('will-download');globalThis.memoryTestDownload=new Promise(resolve=>session.once('will-download',(_event,item)=>{item.setSavePath(target);item.once('done',(_event,state)=>resolve(state));}));},exportFile);
 await page.locator('[data-action="export"]').click();
 const downloadState=await desktop.evaluate(async()=>Promise.race([globalThis.memoryTestDownload,new Promise(resolve=>setTimeout(()=>resolve('timed_out'),12000))]));assert.equal(downloadState,'completed');
 assert.equal((await fs.readFile(exportFile)).subarray(0,2).toString(),'PK');
 await desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].close());await desktop.waitForEvent('close');desktop=null;
 assert.equal((await fetch(service.url+'/health')).ok,true,'关闭窗口不停止后台服务');
 assert.deepEqual(errors,[]);
 await fs.writeFile(path.join(output,'desktop-result.json'),JSON.stringify({status:'passed',checks:['原生标题栏覆盖','四个应用菜单入口','明暗主题衔接','预加载隔离','最大化与恢复','最小化与恢复','原生窗口内真实迁移下载','关闭窗口后后台运行'],errors},null,2));
 console.log('Desktop window acceptance passed.');
}finally{
 await desktop?.close();await service?.close();const resolved=path.resolve(work);assert.ok(resolved.startsWith(path.resolve(os.tmpdir())+path.sep));await fs.rm(resolved,{recursive:true,force:true});
}
