import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {freshVault} from './helpers.mjs';
import {Vault} from '../src/vault.mjs';
import {encodeMemory} from '../src/util.mjs';

test('external body edits advance the watermark and keep the previous revision',async t=>{
 const {vault,dir}=await freshVault(t);
 const original=await vault.create({folder:'全局记忆',title:'外部编辑',body:'旧内容'}),before=vault.state.revision;
 await fs.writeFile(path.join(dir,original.path),encodeMemory({...original,body:'用户在编辑器修改后的内容'}));
 await vault.refresh();const current=vault.get(original.id);
 assert.equal(current.body,'用户在编辑器修改后的内容');assert.notEqual(current.revision,original.revision);assert.equal(current.parent_revision,original.revision);assert.equal(vault.state.revision,before+1);
 assert.equal((await vault.history(original.id))[0].body,'旧内容');
 await vault.refresh();assert.equal(vault.state.revision,before+1,'重复扫描不产生新版本');
 await assert.rejects(()=>vault.revise(original.id,{body:'过期覆盖',base_revision:original.revision}),e=>e.status===409);
});
test('edits made while the service is closed are reconciled on the next open',async t=>{
 const {vault,dir}=await freshVault(t);const original=await vault.create({folder:'全局记忆',title:'离线编辑',body:'旧内容'});const before=vault.state.revision;
 await vault.close();await fs.writeFile(path.join(dir,original.path),encodeMemory({...original,body:'停机后修改'}));
 const reopened=await new Vault(dir).open();t.after(()=>reopened.close());
 assert.equal(reopened.get(original.id).body,'停机后修改');assert.equal(reopened.state.revision,before+1);assert.equal((await reopened.history(original.id)).length,1);
 await reopened.close();
});
test('external deletion creates a tombstone and prevents old files from reviving memory',async t=>{
 const {vault,dir}=await freshVault(t);const original=await vault.create({folder:'全局记忆',title:'外部删除',body:'应停止调用'});
 await fs.unlink(path.join(dir,original.path));await vault.refresh();assert.equal(vault.state.forgotten.some(t=>t.id===original.id),true);
 await fs.writeFile(path.join(dir,original.path),encodeMemory(original));await vault.refresh();assert.equal(vault.search('停止调用',{all:true}).length,0);await assert.rejects(fs.access(path.join(dir,original.path)));
});

test('a temporarily invalid file keeps its last known revision across unrelated commits',async t=>{
 const {vault,dir}=await freshVault(t);const original=await vault.create({folder:'全局记忆',title:'编辑中的文件',body:'修改前'});
 await fs.writeFile(path.join(dir,original.path),'暂时缺少元数据');await vault.refresh();
 await vault.create({folder:'全局记忆',title:'其他记忆',body:'不能丢失编辑前版本'});
 await fs.writeFile(path.join(dir,original.path),encodeMemory({...original,body:'修复后的正文'}));await vault.refresh();
 assert.equal(vault.get(original.id).parent_revision,original.revision);
 assert.equal((await vault.history(original.id))[0].body,'修改前');
});
