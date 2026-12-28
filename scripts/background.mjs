import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn,spawnSync} from 'node:child_process';
import {readJson,exists} from '../src/util.mjs';

const app=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),runtime=path.join(app,'.runtime');
async function hiddenScript(name){const result=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-File',path.join(app,'scripts/launch-helper.ps1'),'-RuntimeDirectory',runtime,'-ScriptName',name],{encoding:'utf8',windowsHide:true,timeout:10000});if(result.status!==0)throw new Error('无法启动 '+name+'，请查看运行日志');return{exitCode:null};}
const alive=async()=>{try{const service=await readJson(path.join(runtime,'service.json'));const response=await fetch(service.url+'/health',{signal:AbortSignal.timeout(700)});return response.ok&&(await response.json()).app==='memory-vault'?service:null;}catch{return null;}};
await fs.mkdir(runtime,{recursive:true});
let service=await alive();if(!service){const child=spawn(process.execPath,[path.join(app,'scripts/start.mjs'),'--no-open','--quiet'],{detached:true,stdio:'ignore',windowsHide:true});child.unref();for(let i=0;i<40&&!service;i++){await new Promise(r=>setTimeout(r,150));service=await alive();}if(!service)throw new Error('后台服务未启动，请在终端运行 npm run serve 查看错误。');}
if(process.platform==='win32'){
 const pidFile=path.join(runtime,'tray.pid');let trayAlive=false;try{const pid=Number(await fs.readFile(pidFile,'utf8'));process.kill(pid,0);trayAlive=true;}catch{}
 if(!trayAlive){const tray=await hiddenScript('tray');for(let i=0;i<40&&!trayAlive;i++){await new Promise(r=>setTimeout(r,100));try{const pid=Number(await fs.readFile(pidFile,'utf8'));process.kill(pid,0);trayAlive=true;}catch{}if(tray.exitCode!==null&&tray.exitCode!==0)break;}if(!trayAlive)throw new Error('托盘未启动，请查看 .runtime/tray.log');}
 if(process.argv.includes('--open'))await hiddenScript('open-ui');
}
console.log('记忆库后台服务已就绪。');
