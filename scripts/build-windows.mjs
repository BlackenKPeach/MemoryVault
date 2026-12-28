import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
import crypto from 'node:crypto';
import {appRoot} from '../src/paths.mjs';
const build=path.join(appRoot,'build');await fs.mkdir(build,{recursive:true});
const lock=path.join(build,'package.lock');
let handle;
try{handle=await fs.open(lock,'wx');}catch(error){
 if(error.code!=='EEXIST')throw error;
 const previous=JSON.parse(await fs.readFile(lock,'utf8'));
 let alive=true;try{process.kill(previous.pid,0);}catch(e){if(e.code==='ESRCH')alive=false;}
 if(alive)throw new Error('另一个打包任务正在运行，请等待完成。');
 await fs.rm(lock);handle=await fs.open(lock,'wx');
}
await handle.writeFile(JSON.stringify({pid:process.pid}));await handle.close();
try{
await import('./prepare-package.mjs');
const temp=path.join(build,'tmp');await fs.mkdir(temp,{recursive:true});
const env={...process.env,TEMP:temp,TMP:temp,
 ELECTRON_BUILDER_CACHE:process.env.ELECTRON_BUILDER_CACHE||path.join(appRoot,'build/cache'),
 ELECTRON_BUILDER_BINARIES_MIRROR:process.env.ELECTRON_BUILDER_BINARIES_MIRROR||'https://cdn.npmmirror.com/binaries/electron-builder-binaries/'};
const args=[path.join(appRoot,'node_modules/electron-builder/cli.js'),'--win',process.argv.includes('--dir')?'--dir':'nsis','--x64','--config.electronDist=node_modules/electron/dist'];
const child=spawn(process.execPath,args,{cwd:appRoot,env,stdio:'inherit',windowsHide:true});
await new Promise((resolve,reject)=>{child.on('error',reject);child.on('exit',code=>code===0?resolve():reject(new Error('打包工具退出，代码：'+code)));});
const report=JSON.parse(await fs.readFile(path.join(build,'package-privacy.json'),'utf8'));
if(!process.argv.includes('--dir')){
 const version=report.version;
 if(!/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(version))throw new Error('制品版本号无效');
 const filename=`MemoryVault-Setup-${version}-x64.exe`;
 const target=path.join(appRoot,'dist',filename),contents=await fs.readFile(target);
 const sha256=crypto.createHash('sha256').update(contents).digest('hex');
 await fs.writeFile(target+'.sha256',sha256+'  '+filename+'\n');
 Object.assign(report,{installer:filename,bytes:contents.length,sha256});
 console.log('安装包：'+target);
}
await fs.writeFile(path.join(appRoot,'dist',process.argv.includes('--dir')?'unpacked-privacy.json':'package-privacy.json'),JSON.stringify(report,null,2)+'\n');
console.log('打包完成。未启动服务、未读取或写入现有记忆库。');
}finally{await fs.rm(lock,{force:true});}
