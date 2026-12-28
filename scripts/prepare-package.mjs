import fs from 'node:fs/promises';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {appRoot} from '../src/paths.mjs';
import './prepare-windows.mjs';
if(process.platform!=='win32'||process.arch!=='x64')throw new Error('请在 Windows x64 构建安装包');
const directory=path.join(appRoot,'build/runtime');
await fs.mkdir(directory,{recursive:true});
await fs.copyFile(process.execPath,path.join(directory,'node.exe'));
// Keep the license from the matching official Windows distribution.
const licenseFile=path.join(directory,'NODE-LICENSE.txt');
const versionFile=path.join(directory,'NODE-VERSION');
if(await fs.readFile(versionFile,'utf8').catch(()=>'')!==process.version||!await fs.stat(licenseFile).then(s=>s.size>1000,()=>false)){
 const archive=path.join(directory,'node-official.zip');
 const filename='node-'+process.version+'-win-x64.zip';
 const extract=()=>spawnSync('tar.exe',['-xOf',archive,'node-'+process.version+'-win-x64/LICENSE'],{encoding:'utf8',windowsHide:true,maxBuffer:4*1024*1024});
 let result=extract();
 let downloaded=result.status===0&&result.stdout.length>1000;
 for(const base of downloaded?[]:['https://nodejs.org/dist/','https://cdn.npmmirror.com/binaries/node/']){
  try{const res=await fetch(base+process.version+'/'+filename,{signal:AbortSignal.timeout(30000)});if(!res.ok)continue;await fs.writeFile(archive,Buffer.from(await res.arrayBuffer()));downloaded=true;break;}catch{}
 }
 if(!downloaded)throw new Error('无法下载 Node.js 对应版本的许可证');
 result=extract();
 if(result.status!==0||result.stdout.length<1000)throw new Error('Node.js 许可证提取失败');
 await fs.writeFile(licenseFile,result.stdout);
 await fs.writeFile(versionFile,process.version);
}
console.log('独立 Node.js 运行环境已准备：'+process.version);
