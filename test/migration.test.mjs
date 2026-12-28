import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {zipSync, unzipSync} from 'fflate';
import {Vault} from '../src/vault.mjs';
import {Migration} from '../src/migration.mjs';
import {hash, exists} from '../src/util.mjs';
import {freshVault, hasStatus} from './helpers.mjs';

async function seeded(t) {
  const {vault, dir} = await freshVault(t);
  const project = await vault.createFolder('项目记忆', '项目甲', {project: true});
  const global = await vault.create({folder: '全局记忆', title: '全局偏好', body: '偏好深色主题，命令优先。', source_ids: ['msg_g']});
  const scoped = await vault.create({folder: project.path, title: '项目目标', body: '完成记忆库软件首版。', source_ids: ['msg_p']});
  const migration = new Migration(vault);
  return {vault, dir, project, global, scoped, migration};
}

function rezip(buffer, mutate) {
  const entries = unzipSync(new Uint8Array(buffer));
  mutate(entries);
  return Buffer.from(zipSync(entries, {level: 6}));
}

test('export produces a manifest that matches the files it carries', async t => {
  const {vault, migration, global, scoped} = await seeded(t);
  await fs.mkdir(path.join(vault.root, '.obsidian'), {recursive: true});
  await fs.writeFile(path.join(vault.root, '.obsidian', 'app.json'), '{}');

  const {buffer, manifest} = await migration.export();
  assert.equal(manifest.format, 'memory-vault-export');
  assert.equal(manifest.scope, 'all');
  assert.equal(manifest.readable, false);
  const entries = unzipSync(new Uint8Array(buffer));
  const names = Object.keys(entries);
  assert.ok(names.includes('vault.json'));
  assert.ok(names.includes(global.path));
  assert.ok(names.includes(scoped.path));
  assert.ok(names.includes('export.json'));
  assert.ok(names.includes('checksums.sha256'));
  assert.equal(names.some(n => n.startsWith('.obsidian')), false, 'Obsidian 配置不进入导出包');
  for (const [name, meta] of Object.entries(manifest.files)) {
    assert.equal(hash(Buffer.from(entries[name])), meta.sha256, `${name} 校验值不一致`);
    assert.equal(meta.bytes, entries[name].length);
  }
  const checksums = Buffer.from(entries['checksums.sha256']).toString();
  assert.match(checksums, new RegExp(manifest.files[global.path].sha256));
});

test('project export keeps other projects out and clips sources', async t => {
  const {vault, migration, project, global} = await seeded(t);
  const {buffer, manifest} = await migration.export({project_id: project.project_id});
  assert.equal(manifest.scope, project.project_id);
  assert.equal(manifest.source_policy, 'scoped excerpts');
  const names = Object.keys(manifest.files);
  assert.equal(names.includes(global.path), false, '其他范围不得进入项目包');
  assert.ok(names.some(n => n.startsWith(project.path + '/')));
  const entries = unzipSync(new Uint8Array(buffer));
  const excerpt = JSON.parse(Buffer.from(entries['.memory/sources/msg_p.json']).toString());
  assert.equal(excerpt.redacted, true);
  assert.equal(excerpt.type, 'scoped_excerpt');
  assert.equal(await exists(path.join(vault.root, '.memory', 'sources', 'msg_g.json')), false, '本库不应被导出过程改动');
  await assert.rejects(migration.export({project_id: 'project_missing'}), /项目不存在/);
});

test('a round-trip import restores memories, then reports duplicates', async t => {
  const {migration} = await seeded(t);
  const {buffer} = await migration.export();

  const {vault: target} = await freshVault(t);
  const targetMigration = new Migration(target);
  const preview = await targetMigration.preview(buffer);
  assert.deepEqual(preview.counts, {new: 2, duplicate: 0, conflict: 0, forgotten: 0});
  assert.equal(preview.records.every(r => r.action === 'new'), true);

  const applied = await targetMigration.apply(preview.id, 'keep');
  assert.equal(applied.status, 'applied');
  assert.equal(target.memories.length, 2);
  assert.equal(target.memories.some(m => m.title === '全局偏好'), true);

  const second = await targetMigration.preview(buffer);
  assert.deepEqual(second.counts, {new: 0, duplicate: 2, conflict: 0, forgotten: 0});
  await targetMigration.apply(second.id, 'keep');
  assert.equal(target.memories.length, 2, '重复导入不得制造重复记忆');
  await assert.rejects(targetMigration.apply('import_bogus', 'keep'), /预览已过期/);
});

test('tampered payloads and unsafe paths are rejected', async t => {
  const {migration, global} = await seeded(t);
  const {buffer} = await migration.export();

  const tampered = rezip(buffer, entries => {
    entries[global.path] = new TextEncoder().encode(Buffer.from(entries[global.path]).toString().replace('深色主题', '浅色主题'));
  });
  await assert.rejects(migration.preview(tampered), /完整性校验失败/);

  const traversal = rezip(buffer, entries => {
    entries['../evil.md'] = new TextEncoder().encode('# 越界');
    entries['checksums.sha256'] = new TextEncoder().encode(Buffer.from(entries['checksums.sha256']).toString() + hash(Buffer.from('# 越界')) + '  ../evil.md\n');
  });
  await assert.rejects(migration.preview(traversal), /导入检查失败/);

  await assert.rejects(migration.preview(Buffer.from('not a zip')), /导入检查失败/);

  const missing = rezip(buffer, entries => { delete entries[global.path]; });
  await assert.rejects(migration.preview(missing), /导入检查失败|缺少文件/);
});

test('archive directory entries from other tools are ignored, not fatal', async t => {
  const {migration} = await seeded(t);
  const {buffer} = await migration.export();
  const withDirs = rezip(buffer, entries => {
    entries['全局记忆/'] = new Uint8Array(0);
    entries['项目记忆/项目甲/'] = new Uint8Array(0);
  });
  const {vault: target} = await freshVault(t);
  const targetMigration = new Migration(target);
  const preview = await targetMigration.preview(withDirs);
  assert.equal(preview.counts.new, 2);
  assert.equal(preview.counts.duplicate, 0);
  const applied = await targetMigration.apply(preview.id, 'keep');
  assert.equal(applied.status, 'applied');
  assert.equal(target.memories.length, 2);
});

test('a diverging revision of the same id becomes a candidate, never an overwrite', async t => {
  const {migration, global} = await seeded(t);
  const {buffer} = await migration.export();
  const {vault: target} = await freshVault(t);
  const targetMigration = new Migration(target);
  const first = await targetMigration.preview(buffer);
  await targetMigration.apply(first.id, 'keep');
  const before = target.memories.find(m => m.id === global.id);
  assert.ok(before, '首次导入后应存在该记忆');

  const fork = rezip(buffer, entries => {
    entries[global.path] = new TextEncoder().encode(Buffer.from(entries[global.path]).toString().replace('revision: ' + global.revision, 'revision: rev_imported_other'));
  });
  const fixed = rezip(fork, entries => {
    const manifest = JSON.parse(Buffer.from(entries['export.json']).toString());
    for (const [name, bytes] of Object.entries(entries)) {
      if (['export.json', 'checksums.sha256'].includes(name)) continue;
      manifest.files[name] = {sha256: hash(Buffer.from(bytes)), bytes: bytes.length};
    }
    entries['export.json'] = new TextEncoder().encode(JSON.stringify(manifest, null, 2));
  });

  const preview = await targetMigration.preview(fixed);
  assert.equal(preview.records.find(r => r.id === global.id).action, 'conflict');
  assert.equal(preview.counts.conflict, 1);
  const applied = await targetMigration.apply(preview.id, 'candidate');
  assert.equal(applied.counts.conflict, 1);

  const candidate = target.memories.find(m => m.import_conflict_of === global.id);
  assert.ok(candidate, '冲突应保存为待确认副本');
  assert.equal(candidate.scope, null);
  assert.equal(candidate.status, 'candidate');
  assert.match(candidate.path, /^待确认\//);
  const kept = target.memories.find(m => m.id === global.id);
  assert.equal(kept.revision, before.revision, '本地版本不得被覆盖');
  assert.equal(kept.body, before.body);

  const again = await targetMigration.preview(fixed);
  await targetMigration.apply(again.id, 'keep');
  assert.equal(target.memories.filter(m => m.import_conflict_of === global.id).length, 1, 'keep 策略不应再产生副本');
});

test('an older package cannot resurrect a forgotten memory', async t => {
  const {migration: sourceMigration} = await seeded(t);
  const {buffer} = await sourceMigration.export();
  const {vault: target} = await freshVault(t);
  const targetMigration = new Migration(target);
  const first = await targetMigration.preview(buffer);
  await targetMigration.apply(first.id, 'keep');
  const victim = target.memories[0];
  await target.forget(victim.id);
  assert.equal(target.memories.some(m => m.id === victim.id), false);

  const stale = await targetMigration.preview(buffer);
  const record = stale.records.find(r => r.id === victim.id);
  assert.equal(record.action, 'forgotten', '旧包中的已遗忘记忆应被标记为 forgotten');
  const result = await targetMigration.apply(stale.id, 'keep');
  assert.equal(result.status, 'applied');
  assert.equal(target.memories.some(m => m.id === victim.id), false, '遗忘标记应压过旧包');
  assert.equal(await exists(path.join(target.root, victim.path)), false, '遗忘内容不得重新落盘');
  assert.equal(target.state.forgotten.some(f => f.id === victim.id), true);
});

test('a corrupted entry is refused before anything is written', async t => {
  const {migration} = await seeded(t);
  const {buffer} = await migration.export();
  const truncated = buffer.subarray(0, Math.floor(buffer.length / 2));
  await assert.rejects(migration.preview(truncated), /导入检查失败/);
});

test('import refuses a stale preview and never restores a memory forgotten after preview',async t=>{
 const {migration,global}=await seeded(t);const {buffer}=await migration.export();const {vault:target}=await freshVault(t);const transfer=new Migration(target);
 const initial=await transfer.preview(buffer);await transfer.apply(initial.id,'keep');
 const stale=await transfer.preview(buffer);await target.revise(global.id,{body:'预览后用户刚修改的内容'});
 await assert.rejects(transfer.apply(stale.id,'replace'),e=>e.status===409);
 assert.equal(target.get(global.id).body,'预览后用户刚修改的内容');
 const pending=await transfer.preview(buffer);await target.forget(global.id);await transfer.apply(pending.id,'replace');
 assert.equal(target.memories.some(m=>m.id===global.id),false);
});
