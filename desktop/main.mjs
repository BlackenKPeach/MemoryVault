import {app,BrowserWindow,Menu,ipcMain,nativeTheme,shell,dialog,Tray,nativeImage} from 'electron';
import {readFileSync} from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {defaultRuntime,connectorNode} from '../src/paths.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const pkg=JSON.parse(readFileSync(path.join(root,'package.json'),'utf8'));
const runtimeIndex=process.argv.indexOf('--runtime');
const runtime=path.resolve(runtimeIndex>=0?process.argv[runtimeIndex+1]:defaultRuntime);
app.setName('记忆库');
app.setAppUserModelId('MemoryVault.Desktop');
app.setPath('userData',path.join(runtime,'desktop-profile'));
let window,origin,service,application,tray,quitting=false;
const quit=()=>app.quit();
app.on('before-quit',event=>{
 if(!application||quitting)return;
 event.preventDefault();quitting=true;
 application.close().finally(()=>{tray?.destroy();app.quit();});
});
async function installConnectors(){
 const child=spawn(connectorNode,[path.join(root,'scripts/install-connectors.mjs')],{windowsHide:true,env:{...process.env,MEMORY_VAULT_RUNTIME:runtime},stdio:['ignore','ignore','pipe']});
 let detail='';child.stderr.on('data',data=>{detail=(detail+data.toString()).slice(-4000);});
 child.on('error',()=>dialog.showErrorBox('接入配置失败','无法启动配置工具。'));
 child.on('close',async code=>{
  if(code!==0){if(code!==null)dialog.showErrorBox('接入配置失败',detail.trim()||'配置工具未完成，退出代码：'+code);return;}
  const info=await fs.readFile(path.join(runtime,'connectors.json'),'utf8').then(text=>JSON.parse(text)).catch(()=>null);
  const profiles=info?.dsh??null;
  const dshDetail=!profiles?'无法读取 DSH 配置结果。':profiles.length?'DSH 请重启客户端。':'未找到 DSH 配置，请先安装并启动 DSH，再重新配置。';
  const agDetail=info?.antigravity?'\nAntigravity MCP 与自动采集 Hooks 已配置，请重开新对话生效。':'';
  const syncedCount=info?.catalog_sync?.targets?.length||0;
  const catalogDetail=syncedCount?`\n已同步记忆目录到 ${syncedCount} 个客户端规则文件（记忆变动时自动更新）。`:'';
  await dialog.showMessageBox({type:'info',message:'接入配置结果',detail:'请在 Codex 审阅并信任 Hooks，再重开会话。\n'+dshDetail+agDetail+catalogDetail});
 });
}
function createTray(){
 let trayImage=nativeImage.createFromPath(path.join(root,'desktop/icon.png'));
 if(trayImage.isEmpty()){
  const pixels=Buffer.alloc(32*32*4);
  for(let y=0;y<32;y++)for(let x=0;x<32;x++){const i=(y*32+x)*4;const mark=x>8&&x<23&&y>7&&y<25&&(x<12||x>19||y<12);pixels[i]=mark?245:90;pixels[i+1]=mark?245:125;pixels[i+2]=mark?245:65;pixels[i+3]=(x-16)**2+(y-16)**2<230?255:0;}
  trayImage=nativeImage.createFromBitmap(pixels,{width:32,height:32});
 }else trayImage=trayImage.resize({width:32,height:32});
 tray=new Tray(trayImage);tray.setToolTip('记忆库');
 const update=()=>tray.setContextMenu(Menu.buildFromTemplate([
 {label:'打开记忆库',click:focus},
 {label:application.settings.value.paused?'恢复采集':'暂停采集',click:async()=>{await application.settings.save({paused:!application.settings.value.paused});update();}},
 {label:'配置 Codex / DSH 接入…',click:installConnectors},
 {type:'separator'},{label:'退出记忆库',click:quit}
 ]));update();tray.on('double-click',focus);
}
const colors=()=>nativeTheme.shouldUseDarkColors?{color:'#1c1e22',symbolColor:'#e7e8ed',background:'#181a1e'}:{color:'#f3f4f1',symbolColor:'#292d35',background:'#fafaf8'};
const focus=()=>{if(window){if(window.isMinimized())window.restore();window.show();window.focus();}};
const validSender=event=>!!window&&event.sender===window.webContents&&event.senderFrame===window.webContents.mainFrame&&new URL(event.senderFrame.url).origin===origin;
const action=name=>window?.webContents.send('memory:action',name);
const showMenu=name=>{
 const templates={
  file:[{label:'树状记忆',click:()=>action('tree')},{label:'待确认记忆',click:()=>action('pending')},{label:'记忆迁移…',click:()=>action('migration')},{type:'separator'},{label:'打开记忆文件夹',click:()=>shell.openPath(service.vault)},{label:'设置…',click:()=>action('settings')},{type:'separator'},{label:'关闭窗口',accelerator:'Alt+F4',click:()=>window.close()}],
  edit:[{role:'undo',label:'撤销'},{role:'redo',label:'重做'},{type:'separator'},{role:'cut',label:'剪切'},{role:'copy',label:'复制'},{role:'paste',label:'粘贴'},{role:'selectAll',label:'全选'}],
  view:[{label:'展开 / 收起侧栏',click:()=>action('toggle-sidebar')},{label:'搜索记忆',click:()=>action('search')},{type:'separator'},{role:'reload',label:'重新加载'},{role:'resetZoom',label:'实际大小'},{role:'zoomIn',label:'放大'},{role:'zoomOut',label:'缩小'},{type:'separator'},{role:'togglefullscreen',label:'全屏'}],
  help:[...(app.isPackaged?[{label:'配置 Codex / DSH 接入…',click:installConnectors},{type:'separator'}]:[]),{label:'使用说明',click:()=>action('help')},{label:'关于记忆库',click:async()=>{
   const repoUrl='https://github.com/BlackenKPeach/MemoryVault';
   const {response}=await dialog.showMessageBox(window,{type:'info',title:'关于记忆库',message:'MemoryVault · 记忆库',detail:[`版本：v${pkg.version}`,'本地优先的个人与项目记忆管理系统 · 关闭窗口后后台服务继续运行。','','Copyright (c) 2026 BlackenKPeach',`开源协议：${pkg.license||'MIT'} License（第三方许可见安装目录 THIRD_PARTY_NOTICES.txt）`,`项目主页：${repoUrl}`].join('\n'),buttons:['知道了','打开项目主页'],defaultId:0,cancelId:0});
   if(response===1)await shell.openExternal(repoUrl);
  }}]
 };
 if(templates[name])Menu.buildFromTemplate(templates[name]).popup({window});
};

if(!app.requestSingleInstanceLock())app.quit();
else{
 app.on('second-instance',focus);
 app.whenReady().then(async()=>{
 if(app.isPackaged){
  const {createApplication}=await import('../src/server.mjs');
  application=await createApplication({runtime,port:0,onQuit:quit});
  createTray();
 }
 service=JSON.parse(await fs.readFile(path.join(runtime,'service.json'),'utf8'));
 const parsed=new URL(service.url);if(parsed.protocol!=='http:'||parsed.hostname!=='127.0.0.1')throw new Error('只允许打开本机记忆服务');origin=parsed.origin;
 const token=(await fs.readFile(path.join(runtime,'token'),'utf8')).trim();
 if(!/^[0-9a-f]{64}$/.test(token))throw new Error('本机访问凭据无效');
 const palette=colors();
 window=new BrowserWindow({width:1320,height:900,minWidth:760,minHeight:540,show:false,title:'记忆库',icon:path.join(root,'desktop/icon.png'),backgroundColor:palette.background,titleBarStyle:'hidden',titleBarOverlay:{color:palette.color,symbolColor:palette.symbolColor,height:34},autoHideMenuBar:true,webPreferences:{additionalArguments:app.isPackaged?['--memory-vault-installed']:[],preload:path.join(root,'desktop/preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true,spellcheck:false}});
 Menu.setApplicationMenu(null);
 window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
 window.webContents.on('will-navigate',(event,url)=>{if(new URL(url).origin!==origin)event.preventDefault();});
 window.webContents.session.setPermissionRequestHandler((_webContents,_permission,callback)=>callback(false));
 window.webContents.session.setPermissionCheckHandler(()=>false);
 window.webContents.session.on('will-download',(_event,item)=>{item.setSaveDialogOptions({title:'保存记忆迁移包',defaultPath:path.join(app.getPath('downloads'),item.getFilename())});});
 ipcMain.on('memory:configure-connectors',event=>{if(app.isPackaged&&validSender(event))void installConnectors();});
 ipcMain.on('memory:menu',(event,name)=>{if(validSender(event)&&typeof name==='string')showMenu(name);});
 nativeTheme.on('updated',()=>{if(!window?.isDestroyed()){const c=colors();window.setTitleBarOverlay({color:c.color,symbolColor:c.symbolColor,height:34});window.setBackgroundColor(c.background);}});
 window.once('ready-to-show',()=>{if(!process.argv.includes('--background'))focus();});
 window.on('close',event=>{if(app.isPackaged&&!quitting){event.preventDefault();window.hide();}});
 window.on('closed',()=>{window=null;});
 await window.loadURL(origin+'/#'+token);
 app.on('window-all-closed',()=>{if(!app.isPackaged)app.quit();});
 }).catch(error=>{if(app.isPackaged)dialog.showErrorBox('记忆库无法启动',String(error.message));console.error('记忆库窗口未能启动：'+String(error.message).replace(/#[a-f0-9]{64}/g,'#[redacted]'));app.exit(1);});
}
