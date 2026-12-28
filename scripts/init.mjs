import path from 'node:path';
import {fileURLToPath} from 'node:url';
import fs from 'node:fs/promises';
import {Vault} from '../src/vault.mjs';
import {exists,atomic,writeJson} from '../src/util.mjs';

const app=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const root=process.env.MEMORY_VAULT_DIR||path.resolve(app,'../Memories');
const v=await new Vault(root).open();
try{
  const folder=async(parent,name,project=false)=>{const rel=parent+'/'+name;if(!v.folders.some(f=>f.path===rel))await v.createFolder(parent,name,{project});return rel;};
  const profile=await folder('全局记忆','个人背景');await folder('全局记忆','偏好与习惯');
  const project=await folder('项目记忆','记忆库软件',true);const requirements=await folder(project,'需求与约定');const development=await folder(project,'开发记录');
  const seed=async(title,body,dest,origin='explicit')=>{if(!v.memories.some(m=>m.title===title&&m.parent===dest))await v.create({folder:dest,title,body,origin,protected:origin==='explicit',source_ids:['conversation-2026-11-02']});};
  await seed('开发身份','面向企业的独立开发者，也开发个人小工具。',profile,'automatic');
  await seed('当前使用概况','当前会用 AI 处理游戏问题、代码开发与学习 AI。这些是使用举例，不限制未来用途；学习偏好与习惯需有实际证据。',profile,'automatic');
  await seed('核心流程','后台静默识别有价值内容；明确强调的要求优先可靠保存。回答前在 Codex 与 DSH 自动取得相关记忆，帮助理解当前命令。全局与项目隔离。',requirements);
  await seed('前台入口','树状记忆、待确认记忆、记忆迁移、设置四页。逐层翻阅真实目录；分类随内容增长，不为游戏或学习等使用举例建立固定业务入口。',requirements);
  await seed('运行与配置','本地后台服务与托盘常驻，管理窗口按需打开。记忆整理 API 与 Embedding API 分别配置；支持外部服务或本地模型。无模型时原文、强调保存、全文搜索与迁移仍可用。',requirements);
  await seed('开发记录规则','开发关键内容现在记录到 当前记忆库目录。只保留核心要求、重要决策、验证结果与待办状态；精简，不存冗长过程或密钥。',development);
  await seed('存储决策','当前正式记忆使用真实文件夹与 Markdown 元数据；正文为事实来源，搜索索引和目录摘要可重建。保留稳定身份、来源与修订历史，便于导入导出。保留现有 Obsidian 配置。',development);
  const source=path.join(root,'.memory/sources/conversation-2026-11-02.json');if(!await exists(source))await writeJson(source,{id:'conversation-2026-11-02',client:'codex',type:'user_confirmed_summary',note:'本项目会话中的已确定要求与用户自述摘要，非完整对话转录。'});
  if(!await exists(path.join(root,'FORMAT.md')))await atomic(path.join(root,'FORMAT.md'),'# 记忆库格式\n\n正式记忆位于全局记忆和项目记忆，使用带 YAML 元数据的 Markdown。待确认不作为确定事实调用。.memory 保存来源、修订与恢复记录；.obsidian 保留用户配置。密钥与搜索运行状态不在此库。\n');
  await v.summaries();
  const settingsDir=path.join(app,'.runtime');await fs.mkdir(settingsDir,{recursive:true});const local=path.join(settingsDir,'settings.json');if(!await exists(local)){const project_id=v.folders.find(f=>f.path===project).project_id;await writeJson(local,{version:1,vault:root,paused:false,bindings:[{directory:path.resolve(app,'..'),project_id}],processing:{provider:'off',url:'',model:'',keyProtected:''},embedding:{provider:'off',url:'',model:'',keyProtected:''}});}
  console.log(JSON.stringify({vault:root,memories:v.memories.length,project_id:v.folders.find(f=>f.path===project).project_id}));
}finally{await v.close();}
