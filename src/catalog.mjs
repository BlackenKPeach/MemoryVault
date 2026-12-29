import fs from 'node:fs/promises';
import path from 'node:path';
import {atomic, exists, parseMemory, readJson, safeRelative} from './util.mjs';

export const CATALOG_START = '<!-- memory-vault:catalog:start -->';
export const CATALOG_END = '<!-- memory-vault:catalog:end -->';

const RULE_TARGET_DEFS = [
  {client: 'antigravity', dir: '.gemini', rel: 'GEMINI.md'},
  {client: 'codex', dir: '.codex', rel: 'AGENTS.md'},
  {client: 'claude', dir: '.claude', rel: 'CLAUDE.md'},
];

export function summarizeBody(body, maxLen = 72) {
  const text = String(body || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map(line => line.replace(/^[-*#>\s]+/, '').trim())
    .filter(Boolean)
    .join('；')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return '';
  return text.length > maxLen ? text.slice(0, maxLen).trimEnd() + '…' : text;
}

function renderCatalogMarkdown({revision, global, projects, summaryMode = 'all'}) {
  const lines = [
    '## MemoryVault 记忆目录（自动同步）',
    `> 以下为记忆库目录摘要（版本 r${revision}）；对话涉及相关主题时，请调用 \`memory_get(id)\` 读取完整正文，或 \`memory_search(query)\` 检索。当用户表达长期偏好、个人信息、项目约定或关键决定时，可主动调用 \`memory_remember\` 提交后台 AI 整理与复核（不确定项会进入待确认，不直接覆盖正式记忆）。当前用户指令优先。`,
  ];
  if (!global.length && !projects.length) {
    lines.push('');
    lines.push('当前记忆库暂无已确认记忆；涉及历史背景时可先用 `memory_search` 检索，遇到有长期价值的偏好、决定或项目信息时可调用 `memory_remember` 提交后台整理。');
    return lines.join('\n');
  }
  if (global.length) {
    lines.push('');
    lines.push('### 全局记忆');
    const groups = new Map();
    for (const item of global) {
      const key = item.parent || '全局记忆';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(item);
    }
    for (const [folder, items] of groups) {
      const label = folder === '全局记忆' ? '全局记忆' : folder.replace(/^全局记忆\//, '');
      lines.push(`#### ${label}`);
      for (const m of items) {
        if (m.protected && summaryMode !== 'none' && m.summary) {
          lines.push(`- \`${m.id}\` **${m.title}**：${m.summary}`);
        } else if (summaryMode === 'all' && m.summary) {
          lines.push(`- \`${m.id}\` ${m.title}：${m.summary}`);
        } else {
          lines.push(`- \`${m.id}\` ${m.title}`);
        }
      }
    }
  }
  if (projects.length) {
    lines.push('');
    lines.push('### 项目记忆');
    for (const project of projects) {
      lines.push(`#### ${project.name}`);
      for (const m of project.items) {
        lines.push(`- \`${m.id}\` ${m.title}`);
      }
    }
  }
  return lines.join('\n');
}

export function buildCatalog(memories, folders, revision = 0, {project_id = null, includeProjects = false, maxChars = 3200} = {}) {
  const active = (Array.isArray(memories) ? memories : []).filter(m => m && m.status === 'active');
  const folderList = Array.isArray(folders) ? folders : [];

  const global = active
    .filter(m => m.scope === 'global')
    .sort((a, b) => a.path.localeCompare(b.path))
    .map(m => ({
      id: m.id,
      title: m.title,
      path: m.path,
      parent: m.parent || path.posix.dirname(m.path),
      protected: !!m.protected,
      summary: summarizeBody(m.body),
    }));

  const projectMemories = project_id
    ? active.filter(m => m.scope === 'project' && m.project_id === project_id)
    : includeProjects
      ? active.filter(m => m.scope === 'project')
      : [];

  const projectGroups = new Map();
  for (const m of projectMemories) {
    const pid = m.project_id || m.path.split('/')[1] || 'unknown';
    if (!projectGroups.has(pid)) {
      const folder = folderList.find(f => f.project_id === pid && f.parent === '项目记忆')
        || folderList.find(f => f.project_id === pid);
      const name = folder?.name || m.path.split('/')[1] || pid;
      projectGroups.set(pid, {project_id: pid, name, items: []});
    }
    projectGroups.get(pid).items.push({
      id: m.id,
      title: m.title,
      path: m.path,
      parent: m.parent || path.posix.dirname(m.path),
      protected: !!m.protected,
    });
  }

  const projects = [...projectGroups.values()]
    .map(group => ({...group, items: group.items.sort((a, b) => a.path.localeCompare(b.path))}))
    .sort((a, b) => a.name.localeCompare(b.name));

  const total = global.length + projects.reduce((sum, p) => sum + p.items.length, 0);
  let markdown = renderCatalogMarkdown({revision, global, projects, summaryMode: 'all'});
  if (markdown.length > maxChars) {
    markdown = renderCatalogMarkdown({revision, global, projects, summaryMode: 'protected'});
  }
  if (markdown.length > maxChars) {
    markdown = renderCatalogMarkdown({revision, global, projects, summaryMode: 'none'});
  }
  if (markdown.length > maxChars) {
    const suffix = `\n- …（共 ${total} 条，更多请用 \`memory_search\` 检索）`;
    const limit = Math.max(0, maxChars - suffix.length);
    const kept = [];
    let len = 0;
    for (const line of markdown.split('\n')) {
      const add = kept.length ? line.length + 1 : line.length;
      if (len + add > limit) break;
      kept.push(line);
      len += add;
    }
    markdown = kept.join('\n') + suffix;
  }

  return {revision, global, projects, markdown};
}

export async function scanCatalogFromDisk(vaultDir, opts = {}) {
  const root = path.resolve(vaultDir);
  const state = await readJson(path.join(root, '.memory', 'state.json'), {revision: 0});
  const revision = Number.isFinite(state?.revision) ? state.revision : 0;
  const memories = [];
  const folders = [];
  const seen = new Set();

  const walk = async (rel, projectId = null) => {
    const absolute = path.join(root, ...rel.split('/'));
    if (!await exists(absolute)) return;
    const meta = await readJson(path.join(absolute, '.folder.json'), {});
    const parts = safeRelative(rel).split('/');
    const currentProjectId = parts[0] === '项目记忆' && parts.length === 2 ? (meta.project_id || null) : projectId;
    const parent = parts.length > 1 ? parts.slice(0, -1).join('/') : null;
    folders.push({
      id: meta.id || 'unmanaged:' + rel,
      path: rel,
      name: path.basename(rel),
      parent,
      project_id: currentProjectId,
      type: 'folder',
    });
    const entries = await fs.readdir(absolute, {withFileTypes: true}).catch(() => []);
    for (const e of entries) {
      if (e.name.startsWith('.') || e.isSymbolicLink()) continue;
      const sub = rel + '/' + e.name;
      if (e.isDirectory()) {
        await walk(sub, currentProjectId);
      } else if (e.isFile() && e.name.endsWith('.md')) {
        try {
          const text = await fs.readFile(path.join(absolute, e.name), 'utf8');
          const m = parseMemory(text);
          if (seen.has(m.id)) continue;
          const expectedScope = parts[0] === '全局记忆' ? 'global' : 'project';
          const expectedProjectId = expectedScope === 'project' ? currentProjectId : null;
          if (expectedScope === 'project' && !expectedProjectId) continue;
          if (m.scope !== expectedScope || (m.project_id || null) !== (expectedProjectId || null)) continue;
          seen.add(m.id);
          memories.push({...m, path: sub, parent: rel});
        } catch {
          // Ignore malformed markdown during read-only scan.
        }
      }
    }
  };

  for (const name of ['全局记忆', '项目记忆']) {
    await walk(name, null);
  }
  return buildCatalog(memories, folders, revision, opts);
}

export function mergeManagedBlock(existingText, innerMarkdown) {
  const existing = String(existingText || '');
  const inner = String(innerMarkdown || '').trim();
  const block = `${CATALOG_START}\n${inner}\n${CATALOG_END}`;
  const start = existing.indexOf(CATALOG_START);
  const end = existing.indexOf(CATALOG_END);
  if ((start >= 0) !== (end >= 0) || (start >= 0 && end < start)) {
    throw new Error('记忆目录标记不完整，未修改目标文件');
  }
  if (start >= 0) {
    const merged = existing.slice(0, start) + block + existing.slice(end + CATALOG_END.length);
    return merged.endsWith('\n') ? merged : merged + '\n';
  }
  if (!existing.trim()) {
    return block + '\n';
  }
  return `${existing.trimEnd()}\n\n${block}\n`;
}

export async function resolveRuleTargets(home) {
  const targets = [];
  for (const def of RULE_TARGET_DEFS) {
    const dir = path.join(home, def.dir);
    if (await exists(dir)) {
      targets.push({client: def.client, file: path.join(dir, def.rel)});
    }
  }
  return targets;
}

export async function planRuleFileSync(targets, markdown) {
  const plans = [];
  for (const entry of targets || []) {
    const client = typeof entry === 'string' ? '' : (entry.client || '');
    const file = typeof entry === 'string' ? entry : entry.file;
    if (!file) continue;
    if (!await exists(path.dirname(file))) {
      plans.push({client, file, status: 'skipped'});
      continue;
    }
    const existing = await fs.readFile(file, 'utf8').catch(e => {
      if (e.code === 'ENOENT') return '';
      throw e;
    });
    let next;
    try {
      next = mergeManagedBlock(existing, markdown);
    } catch (e) {
      throw new Error(`${e.message}：${file}`);
    }
    plans.push({client, file, existing, next, status: next === existing ? 'unchanged' : 'update'});
  }
  return plans;
}

export async function syncRuleFiles(targets, markdown, {backup = false} = {}) {
  const plans = await planRuleFileSync(targets, markdown);
  const results = [];
  for (const plan of plans) {
    if (plan.status === 'skipped' || plan.status === 'unchanged') {
      results.push({client: plan.client, file: plan.file, status: plan.status});
      continue;
    }
    if (backup && plan.existing && !plan.existing.includes(CATALOG_START)) {
      await fs.copyFile(plan.file, plan.file + '.memory-vault-backup-' + Date.now());
    }
    await atomic(plan.file, plan.next);
    results.push({client: plan.client, file: plan.file, status: 'updated'});
  }
  return results;
}
