import './prepare-windows.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {spawnSync} from 'node:child_process';
const require=createRequire(import.meta.url),directory=path.dirname(require.resolve('electron/package.json'));
const executable=path.join(directory,'dist',process.platform==='win32'?'electron.exe':process.platform==='darwin'?'Electron.app/Contents/MacOS/Electron':'electron');
if(!await fs.access(executable).then(()=>true,()=>false)){
 const installed=spawnSync(process.execPath,[path.join(directory,'install.js')],{stdio:'inherit',windowsHide:true,timeout:180000,env:{...process.env,ELECTRON_MIRROR:process.env.ELECTRON_MIRROR||'https://cdn.npmmirror.com/binaries/electron/'}});
 if(installed.status!==0)throw new Error('桌面组件下载未完成，请重试 npm install 或配置 ELECTRON_MIRROR。');
}
await fs.access(executable);
console.log('桌面窗口组件已就绪。');
