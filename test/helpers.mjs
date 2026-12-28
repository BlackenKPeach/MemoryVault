import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Vault} from '../src/vault.mjs';
import {encodeMemory} from '../src/util.mjs';

export async function tempDir(prefix = 'mv-test-') {
  return await fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

/** Opens a Vault in a throwaway directory and cleans it up after the test. */
export async function freshVault(t) {
  const dir = await tempDir();
  const vault = await new Vault(dir).open();
  t.after(async () => {
    await vault.close().catch(() => {});
    await fs.rm(dir, {recursive: true, force: true});
  });
  return {vault, dir};
}

export function memoryMarkdown(overrides = {}) {
  const memory = {
    schema_version: 1,
    id: 'mem_test',
    revision: 'rev_1',
    parent_revision: null,
    title: '测试记忆',
    scope: 'global',
    project_id: null,
    origin: 'manual',
    status: 'active',
    evidence: 'user_stated',
    protected: false,
    source_ids: [],
    created_at: '2026-11-02T00:00:00.000Z',
    updated_at: '2026-11-02T00:00:00.000Z',
    conditions: [],
    body: '测试正文',
    ...overrides,
  };
  const {body, ...meta} = memory;
  return encodeMemory({...meta, body});
}

export async function writeMemory(root, rel, overrides) {
  const file = path.join(root, ...rel.split('/'));
  await fs.mkdir(path.dirname(file), {recursive: true});
  await fs.writeFile(file, memoryMarkdown(overrides));
  return file;
}

export async function readIfExists(file) {
  try {
    return await fs.readFile(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}

export const hasStatus = status => error => error.status === status;
