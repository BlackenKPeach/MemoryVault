'use strict';

const $ = selector => document.querySelector(selector);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const button = (label, action, cls='') => `<button type="button" class="button ${cls}" data-action="${action}">${label}</button>`;
const stamp = value => value ? new Date(value).toLocaleString('zh-CN') : '暂无记录';
const originLabel = origin => ({explicit:'强调保存',manual:'手动记忆',automatic:'自动整理',imported:'导入记忆'}[origin]||'已保存');
const icons = {folder:'<path d="M3 8V6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8Z"/>',file:'<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-6-6Z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>',chevron:'<path d="m9 6 6 6-6 6"/>'};
const icon = name => `<svg viewBox="0 0 24 24" class="line-icon" aria-hidden="true">${icons[name]||icons.file}</svg>`;
const ui = {tab:'tree', state:null, settings:null, directory:null, memory:null, cache:new Map(), open:new Set(), pendingId:null, preview:null, request:0};
const narrowSidebar = window.matchMedia('(max-width: 736px)');
let sidebarOpen = !narrowSidebar.matches;
try { if(!narrowSidebar.matches)sidebarOpen=localStorage.getItem('memory-vault-sidebar')!=='closed'; } catch {}
let modalCommit = null, modalReturn = null, searchTimer;
if(window.memoryDesktop){
  document.documentElement.classList.add('desktop-shell');$('#desktop-titlebar').hidden=false;
  window.memoryDesktop.onAction(name=>{
    if(['tree','pending','migration','settings'].includes(name)){document.querySelector(`[data-tab="${name}"]`).click();return;}
    if(name==='toggle-sidebar'){$('.sidebar-toggle').click();return;}
    if(name==='search'){sidebarOpen=true;syncSidebar();$('#search-input').focus();return;}
    if(name==='help')modal('使用记忆库','<p>在左侧逐层翻阅记忆；使用 Ctrl+K 搜索。待确认页可调整内容和归属，迁移页可导出或导入 ZIP，API 在设置中修改。</p><p class="note">拖动顶部空白处可移动窗口，双击可最大化。关闭窗口后后台继续运行，退出服务请使用系统托盘或左下角的退出按钮。</p>',null);
  });
}

function syncSidebar(){
  $('#app').classList.toggle('sidebar-collapsed',!sidebarOpen);
  $('.sidebar-scrim').hidden=!sidebarOpen||!narrowSidebar.matches;
  $('#sidebar').inert=!sidebarOpen;
  $('.content').inert=narrowSidebar.matches&&sidebarOpen;
  document.querySelectorAll('[data-action="toggle-sidebar"]').forEach(b=>b.setAttribute('aria-expanded',String(sidebarOpen)));
}
function closeMobileSidebar(){if(narrowSidebar.matches){sidebarOpen=false;syncSidebar();}}
narrowSidebar.addEventListener('change',()=>{sidebarOpen=!narrowSidebar.matches;syncSidebar();});

async function api(route, body, method=body === undefined ? 'GET' : 'POST') {
  const response = await fetch(route, {method, credentials:'same-origin', headers:body === undefined ? {} : {'content-type':'application/json','x-memory-request':'1'}, ...(body === undefined ? {} : {body:JSON.stringify(body)})});
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `请求失败 (${response.status})`);
  return data;
}
function toast(text, kind='') { $('#toast').className='toast '+kind; $('#toast').textContent=text; $('#toast').hidden=false; }
function error(e) { toast(e.message || String(e),'bad'); }
function closeModal() { $('#modal').hidden=true; $('#modal-body').replaceChildren(); $('#modal-actions').replaceChildren(); modalCommit=null; modalReturn?.focus(); }
function modal(title, body, save, label='保存') {
  modalReturn=document.activeElement;
  $('#modal-title').textContent=title;
  $('#modal-body').innerHTML=body+'<p class="note bad" id="modal-error" role="alert"></p>';
  $('#modal-actions').innerHTML=save?`<button class="button primary" type="button" data-modal-action="save">${label}</button>`:'';
  modalCommit=save;$('#modal').hidden=false;
  $('#modal-body').querySelector('input,textarea,select')?.focus();
}
function header() {
  document.querySelectorAll('[data-tab]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.tab===ui.tab)));
  $('#nav-pending-count').textContent=String(ui.state?.pending.length || 0);
  $('#nav-pending-count').hidden=!ui.state?.pending.length;
  $('#footer-vault').textContent=ui.state?.vault || '';
  $('#footer-vault').title=ui.state?.vault || '';
  const chip=$('#status-chip');chip.textContent=ui.state?.paused?'采集已暂停':'本地服务运行中';chip.className='chip '+(ui.state?.paused?'warn':'good');
  $('#workspace-title').textContent=({tree:'树状记忆',pending:'待确认记忆',migration:'记忆迁移',settings:'设置'})[ui.tab];
  $('#workspace-detail').textContent=ui.tab==='tree'?(ui.memory?.title||ui.directory?.split('/').at(-1)||'所有记忆'):'';
  $('.service-row').classList.toggle('paused',!!ui.state?.paused);
}
async function reload() {
  [ui.state,ui.settings]=await Promise.all([api('/api/state'),api('/api/settings')]);ui.cache.clear();header();
}
async function folderData(directory) {
  if (!ui.cache.has(directory)) ui.cache.set(directory,await api('/api/tree'+(directory?'?parent='+encodeURIComponent(directory):'')));
  return ui.cache.get(directory);
}
function folderOptions(selected, {formal=false}={}) {
  return ui.state.folders.filter(f=>f.path!=='项目记忆'&&(!formal||f.path!=='待确认'&&!f.path.startsWith('待确认/'))).map(f=>`<option value="${esc(f.path)}" ${f.path===selected?'selected':''}>${esc(f.path)}</option>`).join('');
}
function breadcrumbs(directory) {
  const parts=(directory||'').split('/').filter(Boolean);
  return `<div class="breadcrumbs"><button type="button" class="crumb" data-directory="">我的记忆库</button>${parts.map((part,i)=>`<span>/</span><button type="button" class="crumb" data-directory="${esc(parts.slice(0,i+1).join('/'))}">${esc(part)}</button>`).join('')}</div>`;
}
function treeRows(parent=null) {
  const items=ui.cache.get(parent)?.items || [];
  return items.map(n=>`<li><div class="tree-row ${ui.memory?.id===n.id||!ui.memory&&ui.directory===n.path?'selected':''}">${n.type==='folder'?`<button type="button" class="disclosure ${ui.open.has(n.path)?'expanded':''}" data-expand="${esc(n.path)}" aria-label="${ui.open.has(n.path)?'折叠':'展开'} ${esc(n.name)}" aria-expanded="${ui.open.has(n.path)}">${icon('chevron')}</button>`:'<span class="disclosure"></span>'}<button type="button" class="node" title="${esc(n.path)}" ${n.type==='folder'?`data-directory="${esc(n.path)}"`:`data-memory="${esc(n.id)}"`}>${icon(n.type==='folder'?'folder':'file')}<span class="node-label">${esc(n.title||n.name)}</span></button></div>${n.type==='folder'&&ui.open.has(n.path)?`<ul class="tree-list">${treeRows(n.path)}</ul>`:''}</li>`).join('');
}
async function renderSidebar(){await folderData(null);for(const folder of [...ui.open])await folderData(folder);$('#sidebar-tree').innerHTML=`<ul class="tree-list">${treeRows()}</ul>`;syncSidebar();}
async function treePage() {
  const request=++ui.request;await folderData(null);
  for (const folder of [...ui.open]) await folderData(folder);
  const data=ui.memory?null:await folderData(ui.directory);
  if(request!==ui.request)return;
  const m=ui.memory;
  const content=m ? `${breadcrumbs(m.parent)}<div class="reader-top"><div><p class="eyebrow">${icon('file')}记忆文档</p><h1>${esc(m.title)}</h1><div class="meta"><span>${esc(m.scope==='global'?'全局记忆':m.scope==='project'?'项目记忆':'待确认')}</span><span>${esc(originLabel(m.origin))}</span><span>${m.protected?'重要记忆 · 已保护':''}</span></div></div><div class="actions">${button('编辑 / 移动','edit')}${button('忘记','forget','quiet danger')}</div></div><article class="document"><div class="body-text">${esc(m.body)}</div></article><details><summary>原话与适用条件</summary><div class="quote">${esc(m.quote||'未保留独立原话')}</div><p class="small muted">${esc((m.conditions||[]).join('；')||'未附加条件')} · 更新于 ${stamp(m.updated_at)}</p></details><div class="actions document-tools">${button('查看来源','source','quiet')}${button('查看修订','history','quiet')}${button('查看原文件','raw','quiet')}</div>`
  : `${breadcrumbs(ui.directory)}<div class="reader-top"><div><p class="eyebrow">${icon('folder')}${ui.directory?.startsWith('项目记忆/')?'项目空间':'记忆空间'}</p><h1>${esc(ui.directory?.split('/').at(-1)||'我的记忆库')}</h1><p class="note tight">${data.items.filter(n=>n.type==='folder').length} 个文件夹<span class="separator">·</span>${data.items.filter(n=>n.type==='file').length} 条记忆</p></div><div class="actions">${ui.directory?button(ui.directory==='项目记忆'?'新建项目':'新建文件夹','new-folder'):''}${ui.directory&&ui.directory!=='项目记忆'?button('强调保存','new-memory','primary'):''}</div></div>${data.summary?`<div class="summary"><div class="summary-label">目录摘要</div><p>${esc(data.summary.abstract||'暂无摘要')}</p></div>`:''}<div class="items"><div class="list-heading"><span>名称</span><span>内容 / 状态</span></div>${data.items.length?data.items.map(n=>`<button type="button" class="item" ${n.type==='folder'?`data-directory="${esc(n.path)}"`:`data-memory="${esc(n.id)}"`}><span class="item-content"><span class="item-icon">${icon(n.type==='folder'?'folder':'file')}</span><span><span class="item-name">${esc(n.title||n.name)}</span><span class="item-sub">${esc(n.type==='folder'?'文件夹':n.name)}</span></span></span><span class="item-trailing"><span class="${n.type==='folder'?'item-count':'chip'}">${n.type==='folder'?n.count+' 个子项':esc(originLabel(n.origin))}</span>${icon('chevron')}</span></button>`).join(''):`<div class="empty-state">${icon('folder')}<h3>这里还没有记忆</h3><p>创建文件夹，或将值得记住的内容保存在这里。</p></div>`}</div>`;
  $('#main').innerHTML=`<div class="body"><section class="reader ${m?'document-reader':'folder-reader'}">${content}</section></div>`;
}
async function chooseDirectory(value) { ui.memory=null;ui.directory=value||null;ui.tab='tree';$('#search-input').value='';$('#search-clear').hidden=true;const parts=(value||'').split('/');for(let i=1;i<parts.length;i++)ui.open.add(parts.slice(0,i).join('/'));closeMobileSidebar();await render(); }
async function chooseMemory(id) { ui.memory=await api('/api/memory?id='+encodeURIComponent(id));ui.directory=ui.memory.parent;ui.tab='tree';const parts=ui.directory.split('/');for(let i=1;i<=parts.length;i++)ui.open.add(parts.slice(0,i).join('/'));$('#search-input').value='';$('#search-clear').hidden=true;closeMobileSidebar();await render(); }

function pendingPage() {
  const items=ui.state.pending, m=items.find(x=>x.id===ui.pendingId)||items[0];ui.pendingId=m?.id;
  $('#main').innerHTML=`<section class="page"><h1>待确认记忆</h1><p class="note tight">处理归属、证据与含义不明确的条目；确认后才作为正式记忆调用。</p>${m?`<div class="review-layout"><div>${items.map(x=>`<button type="button" class="candidate ${x.id===m.id?'selected':''}" data-pending="${esc(x.id)}"><h3>${esc(x.title)}</h3><p class="small muted space">${esc(x.body.slice(0,100))}</p></button>`).join('')}</div><div class="review"><h2>${esc(m.title)}</h2><div class="quote">${esc(m.quote||'暂无原话')}</div><label class="label space" for="pending-body">确认后的正文</label><textarea class="field" id="pending-body" rows="6">${esc(m.body)}</textarea><label class="label space" for="pending-folder">归入正式目录</label><select class="field" id="pending-folder">${folderOptions('全局记忆',{formal:true})}</select><div class="actions">${button('确认归档','confirm-pending','primary')}${button('忽略 / 忘记','ignore-pending')}</div><p class="note">请核对来源与范围，不将本次例外泛化为长期习惯。</p></div></div>`:'<p class="empty">当前没有待确认记忆。</p>'}</section>`;
}
function migrationPage() {
  const projects=ui.state.folders.filter(f=>f.project_id);
  $('#main').innerHTML=`<section class="page"><h1>记忆迁移</h1><p class="note tight">导出真实数据，导入前核对重复、冲突与项目身份。</p><div class="migration-grid"><section class="box"><h2>导出记忆</h2><label class="label space" for="export-scope">范围</label><select class="field" id="export-scope"><option value="">完整记忆库</option>${projects.map(p=>`<option value="${esc(p.project_id)}">${esc(p.name)}</option>`).join('')}</select><label class="label space" for="export-format">内容</label><select class="field" id="export-format"><option value="full">完整恢复包</option><option value="readable">可阅读 Markdown 副本（不含完整来源与历史）</option></select><div class="actions">${button('下载 ZIP','export','primary')}</div></section><section class="box"><h2>导入与恢复</h2><label class="label space" for="import-file">选择本软件导出的 ZIP（最大 24MB）</label><input class="field" id="import-file" type="file" accept=".zip"><div class="actions">${button('检查并预览','import-preview')}</div><p class="note">检查前不会修改当前记忆库。</p></section></div><div id="import-result" class="space"></div><div class="actions">${button('重建目录摘要','reindex')}${button('清理历史与残留','compact','quiet danger')}</div><p class="note">当前记忆目录：${esc(ui.state.vault)}。原始目录可直接复制保存；不要让两个服务同时写入同一库。</p></section>`;
}
function apiForm(kind,title,note) {
  const c=ui.settings[kind],off=c.provider==='off';
  return `<section class="box space" data-api-form="${kind}"><div class="reader-top"><div><h2>${title}</h2><p class="note tight">${note}</p></div><span class="chip">${off?'未启用':'已保存配置'}</span></div><label class="label" for="${kind}-provider">运行方式</label><select class="field" id="${kind}-provider"><option value="off" ${off?'selected':''}>暂不启用</option><option value="external" ${c.provider==='external'?'selected':''}>外部 API · 兼容接口</option><option value="local" ${c.provider==='local'?'selected':''}>本地模型服务</option></select><label class="label space" for="${kind}-url">服务地址 · Base URL</label><input class="field" id="${kind}-url" type="url" value="${esc(c.url)}" placeholder="填写服务提供方的 Base URL" ${off?'disabled':''}><div class="fields"><label><span class="label">API Key${c.hasKey?' · 已加密保存，留空保留':''}</span><input class="field" id="${kind}-key" type="password" autocomplete="new-password" placeholder="按服务要求填写" ${off?'disabled':''}></label><label><span class="label">模型名称 · Model ID</span><input class="field" id="${kind}-model" value="${esc(c.model)}" ${off?'disabled':''}></label></div><label class="checkline"><input type="checkbox" id="${kind}-clear">清除已保存的密钥</label><div class="actions"><button type="button" class="button" data-action="test-model" data-kind="${kind}" ${off?'disabled':''}>测试连接</button><button type="button" class="button primary" data-action="save-api" data-kind="${kind}">保存配置</button></div><p class="note" id="${kind}-result" role="status" aria-live="polite">${off?(kind==='embedding'?'关闭语义检索，仍支持全文搜索。':'保留原文与强调记忆，自动整理任务等待启用。'):'连接测试会向配置的服务发出一次测试请求。'}</p></section>`;
}
function settingsBase() {
  const projects=ui.state.folders.filter(f=>f.project_id);
  $('#main').innerHTML=`<section class="page"><h1>设置</h1><p class="note tight">配置保存在本机；API 密钥加密保存，不随记忆导出。</p>${apiForm('processing','记忆提取与整理 API','发现有价值内容，提取并整理到全局或项目记忆。')}${apiForm('embedding','Embedding API','增强语义检索，可以与整理模型使用不同服务。')}<section class="box space"><h2>项目绑定</h2><p class="note tight">将工作目录及其子目录绑定到同一项目，供两端使用。</p><div id="bindings-list">${ui.settings.bindings.map((b,i)=>`<div class="row small">${esc(b.directory)} → ${esc(projects.find(p=>p.project_id===b.project_id)?.name||b.project_id)} <button type="button" class="link" data-remove-binding="${i}">移除</button></div>`).join('')||'<p class="empty">暂无绑定。</p>'}</div><div class="fields"><label><span class="label">工作目录</span><input class="field" id="binding-directory" placeholder="本机绝对目录"></label><label><span class="label">项目</span><select class="field" id="binding-project">${projects.map(p=>`<option value="${esc(p.project_id)}">${esc(p.name)}</option>`).join('')}</select></label></div><div class="actions">${button('添加绑定','add-binding')}</div></section><section class="box space"><h2>后台与连接</h2><p class="note tight">${ui.state.paused?'当前已暂停采集。':'当前允许采集；只有安装并运行的接入器才会提供对话。'}关闭管理窗口不停止本地服务。</p><div class="actions">${button(ui.state.paused?'恢复采集':'暂停采集','pause')}${button('查看诊断','open-diagnostics')}${button('预览同步目录','preview-catalog')}${button('复制通用 MCP 配置','copy-mcp-config')}${button('重试失败整理','retry-jobs')}</div></section></section>`;
}
function settingsPage(){settingsBase();$('#main .page').insertAdjacentHTML('beforeend',`<section class="box space"><h2>系统启动</h2><label class="checkline space"><input type="checkbox" id="autostart-enabled" ${ui.settings.autostart?'checked':''}>登录 Windows 后静默启动后台与托盘</label><div class="actions">${button('保存启动设置','save-autostart')}</div><p class="note">仅在你保存后修改当前用户的启动项。</p></section>${window.memoryDesktop?.configureConnectors?`<section class="box space"><h2>客户端接入</h2><p>为当前 Windows 用户配置 Codex、DSH、Antigravity MCP 及客户端记忆目录自动同步。</p><div class="actions">${button('配置 Codex Hooks / DSH','configure-connectors')}</div></section>`:''}`);}
async function render() {header();await renderSidebar();if(ui.tab==='tree')await treePage();else{++ui.request;if(ui.tab==='pending')pendingPage();else if(ui.tab==='migration')migrationPage();else settingsPage();}}
function apiDraft(kind){return{provider:$('#'+kind+'-provider').value,url:$('#'+kind+'-url').value.trim(),model:$('#'+kind+'-model').value.trim(),key:$('#'+kind+'-key').value,clearKey:$('#'+kind+'-clear').checked};}
function memoryForm(m) {
  const folder=m?.parent || ui.directory || '全局记忆';
  modal(m?'编辑 / 移动记忆':'强调保存',`<label class="label" for="edit-title">标题</label><input class="field" id="edit-title" maxlength="90" value="${esc(m?.title||'')}"><label class="label space" for="edit-body">正文</label><textarea class="field" id="edit-body" rows="7">${esc(m?.body||'')}</textarea><label class="label space" for="edit-folder">保存目录</label><select class="field" id="edit-folder">${folderOptions(folder)}</select><label class="checkline space"><input type="checkbox" id="edit-protected" ${!m||m.protected?'checked':''}>重要记忆保护</label>`,async()=>{const data={title:$('#edit-title').value.trim(),body:$('#edit-body').value.trim(),folder:$('#edit-folder').value,protected:$('#edit-protected').checked};if(!data.title||!data.body)throw new Error('请填写标题与正文。');const result=m?await api('/api/memory',{...data,id:m.id,base_revision:m.revision},'PATCH'):await api('/api/memories',{...data,origin:'explicit'});closeModal();await reload();await chooseMemory(result.id);toast('已保存到 '+result.path+' · 正式版本 '+ui.state.revision);});
}
async function diagnostics(){await reload();const clientLabels={antigravity:'Antigravity',codex:'Codex',dsh:'DeepSeek Harness',claude:'Claude Code',mcp:'MCP 客户端',manual:'手动 / 通用',development:'开发测试'};const clientLabel=name=>clientLabels[name]||name;const actionLabels={initialize:'握手目录',catalog:'读取目录',search:'检索记忆',get:'读取正文'};const actionLabel=name=>actionLabels[name]||'检索记忆';const clients=[...new Set(['antigravity','codex','dsh',...Object.keys(ui.state.connectors||{})])];const cs=clients.map(name=>{const c=ui.state.connectors[name];return`<div class="row"><h3>${esc(clientLabel(name))}</h3><p class="small muted">${c?'已收到 '+(c.events||0)+' 条对话 · '+(c.calls||0)+' 次调用；最近 '+stamp(c.last_seen):'尚未收到调用或对话事件'}</p></div>`;}).join('');modal('运行状态与诊断',`<p class="small">记忆库版本 ${ui.state.revision} · 待整理 ${ui.state.queue.pending} · 失败 ${ui.state.queue.failed}</p>${cs}<div class="row small">整理模型：${esc(ui.settings.processing.provider)}；Embedding：${esc(ui.settings.embedding.provider)}</div>${ui.state.processor.error?`<p class="notice bad">${esc(ui.state.processor.error)}</p>`:''}${ui.state.errors.map(e=>`<p class="notice warn">${esc(e.path)}：${esc(e.error)}</p>`).join('')}<details><summary>安装状态</summary><pre class="code">${esc(JSON.stringify(ui.state.installation,null,2))}</pre></details><details><summary>最近记忆调用</summary>${ui.state.usage.length?ui.state.usage.map(u=>`<div class="row small">${esc(clientLabel(u.client))} · ${esc(actionLabel(u.action))} · ${stamp(u.at)} · ${esc(u.stage)}<br>提供 ${u.provided.length} 条 / 命中 ${u.matched.length} 条<br>${u.matched.filter(m=>u.provided.includes(m.id)).map(m=>esc(m.path)).join('<br>')}</div>`).join(''):'<p class="note">暂无调用记录。</p>'}</details>`,null);}

document.addEventListener('click',async event=>{
  const trigger=event.target.closest('button');if(!trigger)return;
  try {
    if(trigger.dataset.nativeMenu){window.memoryDesktop?.menu(trigger.dataset.nativeMenu);return;}
    if(trigger.dataset.modalAction==='close'){closeModal();return;}
    if(trigger.dataset.modalAction==='save'){trigger.disabled=true;try{await modalCommit?.();}catch(e){$('#modal-error').textContent=e.message;}finally{trigger.disabled=false;}return;}
    if(trigger.dataset.action==='toggle-sidebar'){sidebarOpen=!sidebarOpen;try{if(!narrowSidebar.matches)localStorage.setItem('memory-vault-sidebar',sidebarOpen?'open':'closed');}catch{}syncSidebar();(sidebarOpen?$('#search-input'):$('.sidebar-open')).focus();return;}
    if(trigger.dataset.tab){ui.tab=trigger.dataset.tab;$('#search-input').value='';$('#search-clear').hidden=true;$('#toast').hidden=true;closeMobileSidebar();await reload();await render();return;}
    if(trigger.hasAttribute('data-directory')){await chooseDirectory(trigger.dataset.directory);return;}
    if(trigger.dataset.memory){await chooseMemory(trigger.dataset.memory);return;}
    if(trigger.dataset.expand){const dir=trigger.dataset.expand;ui.open.has(dir)?ui.open.delete(dir):ui.open.add(dir);await render();return;}
    if(trigger.dataset.pending){ui.pendingId=trigger.dataset.pending;pendingPage();return;}
    if(trigger.dataset.removeBinding!==undefined){const bindings=ui.settings.bindings.filter((_,i)=>i!==Number(trigger.dataset.removeBinding));ui.settings=await api('/api/settings',{bindings},'PUT');settingsPage();toast('项目绑定已更新。');return;}
    const action=trigger.dataset.action;
    if(action==='reload'){await reload();await render();toast('已刷新真实状态。');}
    else if(action==='search-clear')await chooseDirectory(ui.directory);
    else if(action==='new-memory')memoryForm(null);
    else if(action==='edit')memoryForm(ui.memory);
    else if(action==='new-folder')modal(ui.directory==='项目记忆'?'新建项目':'新建文件夹','<label class="label" for="folder-name">名称</label><input class="field" id="folder-name" maxlength="90">',async()=>{const result=await api('/api/folders',{parent:ui.directory,name:$('#folder-name').value});closeModal();await reload();ui.open.add(ui.directory);await chooseDirectory(result.path);toast('目录已创建。');},'创建');
    else if(action==='forget'||action==='ignore-pending'){const m=action==='forget'?ui.memory:ui.state.pending.find(x=>x.id===ui.pendingId);modal('忘记这条记忆',`<p>停止召回「${esc(m.title)}」，并抑制其旧来源再次自动生成。历史版本仍保留。</p>`,async()=>{await api('/api/forget',{id:m.id});closeModal();await reload();if(action==='forget')await chooseDirectory(m.parent);else{ui.tab='pending';await render();}toast('已停止召回本条记忆。');},'确认忘记');}
    else if(action==='confirm-pending'){const m=ui.state.pending.find(x=>x.id===ui.pendingId);await api('/api/memory',{id:m.id,base_revision:m.revision,body:$('#pending-body').value,folder:$('#pending-folder').value,status:'active'},'PATCH');await reload();await render();toast('已确认并归入正式目录。');}
    else if(['source','history','raw'].includes(action)){const route=action==='source'?'/api/source':action==='history'?'/api/history':'/api/raw';const data=await api(route+'?id='+encodeURIComponent(ui.memory.id));modal({source:'原文来源',history:'修订历史',raw:'原始 Markdown'}[action],`<pre class="code">${esc(action==='raw'?data.text:JSON.stringify(data,null,2))}</pre>`,null);}
    else if(action==='save-api'||action==='test-model'){trigger.disabled=true;const kind=trigger.dataset.kind;const target=$('#'+kind+'-result');try{target.textContent=action==='test-model'?'正在向服务发送测试请求…':'正在加密保存…';if(action==='test-model'){const result=await api('/api/test-model',{kind,config:apiDraft(kind)});target.textContent=result.message;target.className='note good';}else{ui.settings=await api('/api/settings',{[kind]:apiDraft(kind)},'PUT');settingsPage();$('#'+kind+'-result').textContent='配置已保存到本机，后续任务使用新配置。';}}catch(e){target.textContent=e.message;target.className='note bad';}finally{trigger.disabled=false;}}
    else if(action==='add-binding'){const directory=$('#binding-directory').value.trim(),project_id=$('#binding-project').value;if(!directory||!project_id)throw new Error('请填写绝对目录并选择项目。');ui.settings=await api('/api/settings',{bindings:[...ui.settings.bindings.filter(b=>b.directory!==directory),{directory,project_id}]},'PUT');settingsPage();toast('项目绑定已保存。');}
    else if(action==='pause'){ui.settings=await api('/api/settings',{paused:!ui.state.paused},'PUT');await reload();await render();toast(ui.state.paused?'采集已暂停。':'采集已恢复。');}
    else if(action==='retry-jobs'){await api('/api/jobs/retry',{});await reload();toast('失败任务已重新排队。');}
    else if(action==='configure-connectors')window.memoryDesktop?.configureConnectors?.();
    else if(action==='save-autostart'){trigger.disabled=true;try{await api('/api/autostart',{enabled:$('#autostart-enabled').checked});await reload();settingsPage();toast('当前用户的启动设置已更新。');}finally{trigger.disabled=false;}}
    else if(action==='open-diagnostics')await diagnostics();
    else if(action==='preview-catalog'){const data=await api('/api/catalog?include_projects=1');const total=data.global.length+data.projects.reduce((n,p)=>n+p.items.length,0);modal('当前同步给 AI 的记忆目录',`<p class="small">版本 r${data.revision} · 共 ${total} 条正式记忆 · 约 ${data.markdown.length} 字符</p><pre class="code">${esc(data.markdown)}</pre><p class="note">勾选“重要记忆保护”的全局记忆会附带一句简短摘要；其余记忆只列 ID 与标题，对话用到时按需拉取正文。</p>`,null);}
    else if(action==='copy-mcp-config'){const data=await api('/api/mcp-config');modal('通用 MCP 配置',`<p class="note">适用于 Cursor、Windsurf、Cline、Cherry Studio、Claude Desktop 等任意支持 MCP 的客户端：</p><pre class="code">${esc(data.json)}</pre>`,async()=>{await navigator.clipboard.writeText(data.json);closeModal();toast('已复制通用 MCP 配置到剪贴板。');},'复制配置');}
    else if(action==='compact')modal('清理历史与非活跃残留',`<p>将清除所有历史修订文件、无主原文来源、遗忘黑名单、已完成任务、旧调用记录及已失效条目；<strong>不会删除正式存活记忆</strong>。</p><label class="checkline space"><input type="checkbox" id="compact-candidates">同时清除“待确认”中的未归档条目</label>`,async()=>{const clearCandidates=$('#compact-candidates').checked;const r=await api('/api/compact',{clearCandidates});closeModal();await reload();migrationPage();toast('清理完成：保留 '+r.activeMemories+' 条正式记忆，清理 '+r.removedHistoryFiles+' 个历史文件与 '+r.removedOrphanSources+' 个孤立来源。');},'确认清理');
    else if(action==='export'){trigger.disabled=true;try{const response=await fetch('/api/export',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json','x-memory-request':'1'},body:JSON.stringify({project_id:$('#export-scope').value||null,readable:$('#export-format').value==='readable'})});if(!response.ok)throw new Error((await response.json()).error);const url=URL.createObjectURL(await response.blob());const a=document.createElement('a');a.href=url;a.download='MyMemory-'+new Date().toISOString().slice(0,10)+'.memory.zip';a.click();setTimeout(()=>URL.revokeObjectURL(url),10000);toast('迁移包已生成，下载由浏览器处理。');}finally{trigger.disabled=false;}}
    else if(action==='import-preview'){const file=$('#import-file').files[0];if(!file)throw new Error('请选择 ZIP 文件。');if(file.size>24*1024*1024)throw new Error('文件超过 24MB。');trigger.disabled=true;try{const data=await file.arrayBuffer();const bytes=new Uint8Array(data);let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));ui.preview=await api('/api/import/preview',{data:btoa(binary)});const p=ui.preview;$('#import-result').innerHTML=`<section class="box"><h2>导入预览</h2><p class="note tight">新增 ${p.counts.new} · 重复 ${p.counts.duplicate} · 冲突 ${p.counts.conflict} · 已忘记 ${p.counts.forgotten}</p>${p.projectMappings.map(m=>`<p class="notice warn">${esc(m.from)} → ${esc(m.to)}：${esc(m.reason)}</p>`).join('')}<details><summary>查看条目与路径</summary>${p.records.map(r=>`<div class="row small">${esc(r.path)} · ${esc(r.action)}</div>`).join('')}</details><label class="label space" for="import-policy">冲突策略</label><select class="field" id="import-policy"><option value="candidate">保留双方，导入版本进入待确认</option><option value="keep">保留当前版本</option><option value="replace">采用导入版本，保留当前历史</option></select><div class="actions">${button('确认导入','import-apply','primary')}</div></section>`;}finally{trigger.disabled=false;}}
    else if(action==='import-apply'){if(!ui.preview)throw new Error('请先检查并预览。');trigger.disabled=true;try{const result=await api('/api/import/apply',{id:ui.preview.id,policy:$('#import-policy').value});ui.preview=null;await reload();migrationPage();toast('导入已完成，记忆库版本 '+result.revision+(result.warnings.length?'；有 '+result.warnings.length+' 项需查看诊断':''));}finally{trigger.disabled=false;}}
    else if(action==='reindex'){const result=await api('/api/reindex',{});await reload();toast('已重新扫描 '+result.memories+' 条记忆并更新摘要。');}
    else if(action==='quit')modal('退出服务','<p>停止本地服务后，实时检索将不可用。仅关闭窗口可保留服务运行。</p>',async()=>{await api('/api/quit',{});closeModal();$('#status-chip').textContent='服务已退出';$('#status-chip').className='chip warn';toast('服务已退出，可以关闭窗口。');},'退出服务');
  } catch(e) { error(e); }
});
document.addEventListener('change',event=>{const e=event.target;if(e.id.endsWith('-provider')){const kind=e.id.replace('-provider',''),off=e.value==='off';for(const suffix of ['url','key','model'])$('#'+kind+'-'+suffix).disabled=off;document.querySelector(`[data-action="test-model"][data-kind="${kind}"]`).disabled=off;}});
document.addEventListener('keydown',event=>{
  if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k'&&$('#modal').hidden){event.preventDefault();sidebarOpen=true;syncSidebar();$('#search-input').focus();return;}
  if(event.key==='Escape'&&!$('#modal').hidden){closeModal();return;}
  if(event.key==='Escape'&&narrowSidebar.matches&&sidebarOpen){closeMobileSidebar();$('.sidebar-open').focus();return;}
  const focusScope=!$('#modal').hidden?$('#modal'):narrowSidebar.matches&&sidebarOpen?$('#sidebar'):null;
  if(event.key==='Tab'&&focusScope){const controls=[...focusScope.querySelectorAll('button,input,textarea,select,a[href]')].filter(e=>!e.disabled&&!e.hidden&&e.getClientRects().length);const first=controls[0],last=controls.at(-1);if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}}
});
$('#search-input').addEventListener('input',()=>{clearTimeout(searchTimer);const query=$('#search-input').value.trim();$('#search-clear').hidden=!query;searchTimer=setTimeout(async()=>{try{if(!query){await chooseDirectory(ui.directory);return;}const request=++ui.request;ui.tab='tree';header();const found=await api('/api/search?q='+encodeURIComponent(query));if(request!==ui.request)return;$('#main').innerHTML=`<section class="page"><h1>搜索结果</h1><p class="note tight">匹配当前库的正式记忆；点击定位到对应分支。</p><div class="items">${found.map(m=>`<button type="button" class="item" data-memory="${esc(m.id)}"><span><span class="item-name">${esc(m.title)}</span><span class="item-sub">${esc(m.path)}</span></span></button>`).join('')||'<p class="empty">没有匹配的正式记忆。</p>'}</div></section>`;}catch(e){error(e);}},180);});

syncSidebar();
(async()=>{try{const token=location.hash.slice(1);if(token){await api('/api/session',{token});history.replaceState(null,'',location.pathname);}await reload();ui.directory=ui.state.folders.find(f=>f.project_id)?.path||'全局记忆';ui.open=new Set(['全局记忆','项目记忆']);await render();}catch(e){$('#status-chip').textContent='未连接';$('#status-chip').className='chip bad';$('#main').innerHTML=`<section class="page"><h1>需要从启动入口打开</h1><p class="notice bad">${esc(e.message)}</p><p class="note">在项目目录运行 npm start，启动器会打开带本机访问凭据的管理界面。</p></section>`;}})();
