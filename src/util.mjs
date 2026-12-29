import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import YAML from 'yaml';

export const now = () => new Date().toISOString();
export const id = prefix => `${prefix}_${crypto.randomUUID()}`;
export const hash = value => {
  const data = typeof value === 'string' ? value
    : ArrayBuffer.isView(value) ? Buffer.from(value.buffer, value.byteOffset, value.byteLength)
    : JSON.stringify(value);
  return crypto.createHash('sha256').update(data).digest('hex');
};
export const clone = value => structuredClone(value);
export const exists = file => fs.access(file).then(() => true, () => false);
export function assert(condition, message, status = 400) { if (!condition) throw Object.assign(new Error(message), {status}); }
export function safeRelative(value) {
  assert(typeof value === 'string' && value.length < 600, '路径无效');
  const rel = value.replaceAll('\\', '/').normalize('NFC');
  assert(!rel.startsWith('/') && !rel.includes('\0') && !/[:]/.test(rel), '路径不允许绝对地址或盘符');
  assert(rel.split('/').every(p => p && p !== '.' && p !== '..' && !/[<>"|?*]/.test(p) && !/[. ]$/.test(p)), '路径包含非法部分');
  return rel;
}
export function filename(value) { const v = String(value || '').normalize('NFC').trim(); assert(v && v.length <= 90 && !/[\\/:*?"<>|\x00-\x1f]/.test(v) && !/[. ]$/.test(v), '名称无效'); assert(!/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(v), '名称为系统保留名'); return v; }
export async function inside(root, rel) {
  const valid = safeRelative(rel); const target = path.resolve(root, valid);
  assert(target.startsWith(path.resolve(root) + path.sep), '路径超出记忆库');
  let current = path.resolve(root);
  for (const part of valid.split('/')) { current = path.join(current, part); try { const st = await fs.lstat(current); assert(!st.isSymbolicLink(), '不支持符号链接路径'); } catch (e) { if (e.code !== 'ENOENT') throw e; } }
  return target;
}
export async function atomic(file, data) {
  await fs.mkdir(path.dirname(file), {recursive: true}); const temp = `${file}.${crypto.randomUUID()}.tmp`;
  const handle = await fs.open(temp, 'wx'); try { await handle.writeFile(data); await handle.sync(); } finally { await handle.close(); }
  try { await fs.rename(temp, file); } catch (e) { await fs.rm(temp, {force:true}); throw e; }
}
export const writeJson = (file, data) => atomic(file, JSON.stringify(data, null, 2) + '\n');
export async function readJson(file, fallback) {
  try {
    const raw = (await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, '');
    if (!raw.trim() && fallback !== undefined) return clone(fallback);
    return JSON.parse(raw);
  } catch (e) {
    if (e.code === 'ENOENT' && fallback !== undefined) return clone(fallback);
    throw e;
  }
}
export async function append(file, value) { await fs.mkdir(path.dirname(file),{recursive:true}); const h = await fs.open(file,'a');try{await h.writeFile(JSON.stringify(value)+'\n');await h.sync();}finally{await h.close();} }
export async function lines(file) { if(!await exists(file))return []; const text=await fs.readFile(file,'utf8');return text.split('\n').filter(Boolean).map((line,index)=>{try{return JSON.parse(line);}catch{throw new Error(`记录损坏：${path.basename(file)} 第 ${index+1} 行`);}}); }
export function parseMemory(text) { const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]*)$/); assert(match, 'Markdown 缺少元数据');const meta = YAML.parse(match[1],{maxAliasCount:0});assert(meta && typeof meta === 'object' && meta.schema_version === 1,'记忆元数据无效');for(const key of ['id','revision'])assert(typeof meta[key]==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(meta[key]),'记忆身份无效');assert(typeof meta.title==='string'&&meta.title.trim()&&meta.title.length<=90,'记忆标题无效');assert(['global','project',null].includes(meta.scope),'记忆范围无效');assert(meta.scope!=='project'||typeof meta.project_id==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(meta.project_id),'项目身份无效');assert(['active','candidate','superseded','expired','forgotten'].includes(meta.status),'记忆状态无效');assert(!meta.source_ids||Array.isArray(meta.source_ids)&&meta.source_ids.every(x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x)),'来源身份无效');return {...meta,body:match[2].trim()}; }
export function encodeMemory(memory) { const {body, path:unused, raw:unusedRaw,type:unusedType,name:unusedName,parent:unusedParent,score:unusedScore, ...meta} = memory; return `---\n${YAML.stringify(meta).trim()}\n---\n\n${String(body).trim()}\n`; }
export function tokens(text) { const v=String(text).toLowerCase(); const words=v.match(/[a-z0-9_]{2,}|[\p{Script=Han}]+/gu)||[];return [...new Set(words.flatMap(w=>/[\p{Script=Han}]/u.test(w)?[w,...Array.from({length:Math.max(0,w.length-1)},(_,i)=>w.slice(i,i+2))]:[w]))]; }
