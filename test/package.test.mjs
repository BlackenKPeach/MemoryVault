import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {verifyPackage} from '../scripts/verify-package.mjs';

test('package privacy check rejects private data and unexpected dependencies',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'mv-package-policy-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const app=path.join(root,'resources/app');
 const write=async(name,data='')=>{const file=path.join(app,name);await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,data);return file;};
 await write('package.json',JSON.stringify({dependencies:{fflate:'1',yaml:'1'}}));
 await write('installed.json',JSON.stringify({format:'memory-vault-installed'}));
 for(const file of ['desktop/main.mjs','desktop/preload.cjs','src/server.mjs','web/index.html','LICENSE','THIRD_PARTY_NOTICES.txt','node_modules/fflate/package.json','node_modules/yaml/package.json'])await write(file);
 for(const file of ['node.exe','NODE-LICENSE.txt'])await fs.writeFile(path.join(root,'resources',file),'runtime');
 assert.equal((await verifyPackage(root)).userDataIncluded,false);
 for(const name of ['LICENSE','THIRD_PARTY_NOTICES.txt']){
  const file=path.join(app,name);await fs.rm(file);
  await assert.rejects(verifyPackage(root),/制品缺少必需文件/);
  await write(name);
 }
 for(const name of ['.runtime/token','Memories/private.md','src/settings.json','src/.env','node_modules/playwright/package.json','personal-export.zip']){
  const file=await write(name,'DO_NOT_SHIP');await assert.rejects(verifyPackage(root),/用户数据|非白名单/);await fs.rm(file);
  // Test fixture folders only; no production data path is ever used.
  if(name.includes('/')){const directory=path.join(app,name.split('/')[0]);if(['.runtime','Memories'].includes(name.split('/')[0]))await fs.rm(directory,{recursive:true});}
  if(name.startsWith('node_modules/playwright'))await fs.rm(path.join(app,'node_modules/playwright'),{recursive:true});
 }
 await fs.writeFile(path.join(root,'resources/private.zip'),'secret');await assert.rejects(verifyPackage(root),/非白名单资源/);
 await fs.rm(path.join(root,'resources/private.zip'));
 await fs.writeFile(path.join(root,'user-data.zip'),'secret');await assert.rejects(verifyPackage(root),/非白名单运行文件/);
});
