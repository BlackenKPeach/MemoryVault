import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {createApplication} from '../src/server.mjs';

test('DSH adapter accepts installed native messages, scopes recall, and avoids repeated injection',async t=>{
 const requireDsh=createRequire(path.join(os.homedir(),'.dsh/profiles/package.json'));let llm;try{llm=await import(pathToFileURL(requireDsh.resolve('@deepseek-ai/dsh-llm')).href);}catch{t.skip('本机未安装 DSH 消息包');return;}
 const work=await fs.mkdtemp(path.join(os.tmpdir(),'mv-dsh-contract-')),runtime=path.join(work,'runtime');let app;
 t.after(async()=>{await app?.close();assert.ok(path.resolve(work).startsWith(path.resolve(os.tmpdir())+path.sep));await fs.rm(work,{recursive:true,force:true});});
 app=await createApplication({runtime,port:0,settingsOverride:{vault:path.join(work,'vault')}});const project=await app.v.createFolder('项目记忆','DSH契约',{project:true});await app.settings.save({bindings:[{directory:work,project_id:project.project_id}]});
 process.env.MEMORY_VAULT_RUNTIME=runtime;const plugin=await import('../connectors/dsh-plugin.mjs');const listeners=new Map();plugin.apply({on(name,callback){listeners.set(name,callback);}});
 const global=await app.v.create({folder:'全局记忆',title:'个人信息',body:'称呼为小墨，居住甲城。',protected:true});
 const input=llm.createUserMessage({source:{kind:'user'},content:[{type:'text',text:'请记住：DSH契约项目采用文件存储。'}]});const agent={session:{id:'native-contract',header:{cwd:work}}};
 const handler=listeners.get('agent/pre-step'),payload={agent,messages:[input],turn:1};const next=()=>Promise.resolve({kind:'enter',messages:[input]});
 const entered=await handler(payload,next);assert.equal(entered.messages.length,2);assert.equal(entered.messages[1].source.kind,'plugin:memory-vault-local');assert.equal(entered.messages[1].source.plugin,undefined);assert.match(entered.messages[1].content[0].text,/文件存储/);assert.equal(app.v.state.jobs.length,1);
 assert.ok(entered.messages[1].content[0].text.includes(global.body),'unmatched global background reaches native DSH messages');
 await t.test('injected context passes native V4 source admission and legacy source is rejected',async ct=>{
  let codecPath;try{codecPath=process.env.DSH_V4_CODEC_PATH||requireDsh.resolve('@deepseek-ai/dsh-session-format-v3-to-v4');}catch{ct.skip('本机未安装 DSH V4 校验包');return;}
  const {assertV4RowAdmission}=await import(pathToFileURL(codecPath).href),message=entered.messages[1];
  const row={type:'user/message',seq:1,time:new Date().toISOString(),data:message};
  assert.doesNotThrow(()=>assertV4RowAdmission(row));
  assert.throws(()=>assertV4RowAdmission({...row,data:{...message,source:{kind:'plugin',plugin:'memory-vault-local'}}}),/producer-owned source kind/);
 });
 assert.equal((await handler(payload,next)).messages.length,1,'同一轮同一内容不重复注入');
 const nextTurn=await handler({...payload,turn:2,messages:[]},()=>Promise.resolve({kind:'enter',messages:[]}));assert.equal(nextTurn.messages.length,1,'下一轮允许重新提供背景');assert.ok(nextTurn.messages[0].content[0].text.includes(global.body));
 assert.equal(app.v.state.jobs[0].event.project_id,project.project_id);assert.equal(app.v.state.connectors.dsh.events,1,'重复输入事件不会重复落库');
});
