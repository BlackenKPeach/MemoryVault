import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';

const dependencies=new Set(['fflate','yaml']);
const scripts=new Set(['start.mjs','install-connectors.mjs','protect-secret.ps1','autostart.ps1']);
const roots=new Set(['package.json','installed.json','README.md','LICENSE','THIRD_PARTY_NOTICES.txt']);
const resourceFiles=new Set(['node.exe','NODE-LICENSE.txt','default_app.asar','elevate.exe']);
const runtimeFiles=new Set(['MemoryVault.exe','chrome_100_percent.pak','chrome_200_percent.pak','d3dcompiler_47.dll','dxcompiler.dll','electron_wer.dll','ffmpeg.dll','icudtl.dat','LICENSE.electron.txt','LICENSES.chromium.html','resources.pak','snapshot_blob.bin','v8_context_snapshot.bin','version','vk_swiftshader_icd.json','vk_swiftshader.dll','vulkan-1.dll']);
export async function verifyPackage(appOutDir){
 const resources=path.join(appOutDir,'resources'),app=path.join(resources,'app'),files=[];
 for(const entry of await fs.readdir(appOutDir,{withFileTypes:true})){
  assert.ok(!entry.isSymbolicLink(),'制品含符号链接：'+entry.name);
  if(entry.isDirectory())assert.ok(['resources','locales'].includes(entry.name),'制品包含非白名单目录：'+entry.name);
  else assert.ok(entry.isFile()&&runtimeFiles.has(entry.name),'制品包含非白名单运行文件：'+entry.name);
 }
 const locales=path.join(appOutDir,'locales');
 if(await fs.access(locales).then(()=>true,()=>false))for(const entry of await fs.readdir(locales,{withFileTypes:true}))assert.ok(entry.isFile()&&/^[a-zA-Z0-9_-]+\.pak$/.test(entry.name),'非白名单语言资源：'+entry.name);
 for(const entry of await fs.readdir(resources,{withFileTypes:true})){
  assert.ok(!entry.isSymbolicLink(),'制品含符号链接：'+entry.name);
  assert.ok(entry.name==='app'?entry.isDirectory():resourceFiles.has(entry.name)&&entry.isFile(),'制品包含非白名单资源：'+entry.name);
 }
 const walk=async(directory,relative='')=>{
  for(const entry of await fs.readdir(directory,{withFileTypes:true})){
   const name=relative?relative+'/'+entry.name:entry.name;
   assert.ok(!entry.isSymbolicLink(),'制品含符号链接：'+name);
   assert.ok(!/(^|\/)(?:\.runtime|\.memory|\.obsidian|Memories|test-output|\.env(?:\..*)?|token|settings\.json|service\.json|connectors\.json)(\/|$)/i.test(name),'制品包含用户数据：'+name);
   const parts=name.split('/');let allowed=false;
   if(parts[0]==='node_modules')allowed=parts.length===1||dependencies.has(parts[1]);
   else if(entry.isDirectory())allowed=parts.length===1&&['src','desktop','web','connectors','scripts'].includes(name);
   else allowed=roots.has(name)||name==='desktop/icon.png'||/^(src|desktop|connectors)\/[a-z0-9-]+\.(mjs|cjs)$/.test(name)||/^web\/(index\.html|app\.js|style\.css)$/.test(name)||(parts[0]==='scripts'&&parts.length===2&&scripts.has(parts[1]));
   assert.ok(allowed,'制品包含非白名单文件：'+name);
   if(entry.isDirectory())await walk(path.join(directory,entry.name),name);else files.push(name);
  }
 };
 await walk(app);
 for(const name of ['node.exe','NODE-LICENSE.txt'])await fs.access(path.join(resources,name));
 const pkg=JSON.parse(await fs.readFile(path.join(app,'package.json'),'utf8'));
 assert.equal(pkg.devDependencies,undefined,'制品不可携带开发依赖配置');
 assert.deepEqual(Object.keys(pkg.dependencies).sort(),[...dependencies].sort());
 assert.equal(JSON.parse(await fs.readFile(path.join(app,'installed.json'),'utf8')).format,'memory-vault-installed');
 for(const file of ['desktop/main.mjs','desktop/preload.cjs','src/server.mjs','web/index.html','LICENSE','THIRD_PARTY_NOTICES.txt'])assert.ok(files.includes(file),'制品缺少必需文件：'+file);
 return{status:'passed',version:pkg.version,userDataIncluded:false,shippedDependencies:[...dependencies],files:files.sort()};
}

export default async function afterPack(context){
 const report=await verifyPackage(context.appOutDir);
 const output=path.join(context.packager.projectDir,'build/package-privacy.json');
 await fs.writeFile(output,JSON.stringify(report,null,2)+'\n');
 console.log('无数据检查通过：仅包含程序文件和运行依赖。');
}
