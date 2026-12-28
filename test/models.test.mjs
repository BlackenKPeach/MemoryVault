import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {freshVault} from './helpers.mjs';
import {Processor,requestModel} from '../src/models.mjs';

async function model(t,handler){const server=http.createServer(async(req,res)=>{let body='';for await(const chunk of req)body+=chunk;res.setHeader('content-type','application/json');await handler(req,res,JSON.parse(body));});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>{server.close(r);server.closeAllConnections();}));return{provider:'local',url:`http://127.0.0.1:${server.address().port}/v1`,model:'test-model'};}
function settings(config){return{value:{paused:false,processing:config,embedding:{provider:'off'}},config(kind){return this.value[kind];}};}
test('background extraction preserves scope and does not collapse identical project facts',async t=>{
 const {vault}=await freshVault(t),a=await vault.createFolder('项目记忆','甲',{project:true}),b=await vault.createFolder('项目记忆','乙',{project:true});
 const config=await model(t,(req,res,body)=>res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({actions:[{action:'create',title:'部署约束',body:'使用本地部署',folder:JSON.parse(body.messages[1].content).allowed_folders.find(f=>f.startsWith('项目记忆/')),reason:'明确的项目部署决定'}]})}}]})));
 const p=new Processor(vault,settings(config));
 for(const project of[a,b]){await vault.ingest({client:'manual',session_id:project.id,event_id:project.id,role:'user',text:'这个项目采用本地部署。',project_id:project.project_id});await p.tick();}
 assert.equal(vault.memories.filter(m=>m.body==='使用本地部署').length,2);assert.equal(vault.state.jobs.every(j=>j.status==='done'),true);
});
test('invalid AI plan retries without partially applying earlier actions',async t=>{
 const {vault}=await freshVault(t);let corrected=false;
 const first={action:'create',title:'已提取内容',body:'稳定的全局偏好',folder:'全局记忆',reason:'用户明确表达'};
 const config=await model(t,(req,res)=>res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({actions:corrected?[first]:[first,{action:'invalid',body:'无效范围',reason:'invalid'}]})}}]})));
 await vault.ingest({client:'manual',event_id:'retry-source',role:'user',text:'日常说明自己的偏好。'});const p=new Processor(vault,settings(config));await p.tick();assert.equal(vault.state.jobs[0].status,'retry');assert.equal(vault.memories.length,0);
 corrected=true;delete vault.state.jobs[0].retry_at;await p.tick();assert.equal(vault.state.jobs[0].status,'done');assert.equal(vault.memories.length,1);
});

test('unconfigured processing stays queued and semantic indexing is separate from recall',async t=>{
 const {vault}=await freshVault(t);await vault.ingest({client:'manual',event_id:'off',role:'user',text:'一段正常输入'});const s=settings({provider:'off'}),p=new Processor(vault,s);await p.tick();assert.equal(vault.state.jobs[0].status,'pending');
 let calls=0;const config=await model(t,(req,res)=>{calls++;res.end(JSON.stringify({data:[{embedding:[0.2,0.4,0.8]}]}));});s.value.embedding=config;
 await vault.create({folder:'全局记忆',title:'相关背景',body:'可用于之后理解命令。'});assert.deepEqual(await p.semantic('相关背景',null),[]);assert.equal(calls,0,'未就绪索引不在回答路径同步重建');
 await p.indexTick();assert.equal(calls,1);const matches=await p.semantic('相关背景',null);assert.equal(calls,2);assert.equal(matches[0].title,'相关背景');
 const restarted=new Processor(vault,s);await restarted.indexTick();assert.equal(calls,2,'重启后应复用落盘的向量缓存而不重复请求');
 const cachedMatches=await restarted.semantic('相关背景',null);assert.equal(calls,3);assert.equal(cachedMatches[0].title,'相关背景');
 await restarted.clearVectors();assert.equal(restarted.vectors.size,0);
});

test('semantic search tolerates embedding responses slower than 1000ms (3500ms timeout)',async t=>{
 const {vault}=await freshVault(t);
 let index=0;const config=await model(t,async(req,res)=>{
  index++;if(index===2)await new Promise(r=>setTimeout(r,1100));
  res.end(JSON.stringify({data:[{embedding:[0.5,0.5,0.5]}]}));
 });
 const s=settings({provider:'off'});s.value.embedding=config;
 const p=new Processor(vault,s);
 await vault.create({folder:'全局记忆',title:'慢速语义',body:'用于验证 3500ms 超时放宽。'});
 await p.indexTick();
 const matches=await p.semantic('慢速语义',null);
 assert.equal(matches.length,1);assert.equal(matches[0].title,'慢速语义');
});
test('model errors distinguish authentication and invalid vectors without returning response secrets',async t=>{
 const bad=await model(t,(req,res)=>{res.statusCode=401;res.end('{"error":"SECRET"}');});await assert.rejects(()=>requestModel(bad,'processing',[]),e=>e.message.includes('鉴权失败')&&!e.message.includes('SECRET'));
 const invalid=await model(t,(req,res)=>res.end('{"data":[{"embedding":[null]}]}'));await assert.rejects(()=>requestModel(invalid,'embedding','test'),/有效向量/);
});

test('review can discard a proposed task candidate before any memory is written',async t=>{
 const {vault}=await freshVault(t);let calls=0;
 const config=await model(t,(req,res)=>{
  calls++;assert.equal(vault.memories.length,0,'proposal must not be persisted before review');
  res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({actions:calls===1?[{action:'confirm',title:'排查待确认',body:'用户要求查询问题。',reason:'临时任务误判'}]:[]})}}]}));
 });
 await vault.ingest({client:'manual',role:'user',text:'帮我查一下这个状态是不是有问题。'});
 await new Processor(vault,settings(config)).tick();
 assert.equal(calls,2);assert.equal(vault.memories.length,0);assert.equal(vault.state.jobs[0].status,'done');
 assert.deepEqual(vault.state.jobs[0].result_ids,[]);
});

test('review replaces stale state while preserving identity, history, sources and recall isolation',async t=>{
 const {vault}=await freshVault(t),project=await vault.createFolder('项目记忆','工程',{project:true});
 const old=await vault.create({folder:project.path,title:'当前状态',body:'版本 1，回归失败。仍需签名。',source_ids:['seed'],protected:true});let calls=0;
 const config=await model(t,(req,res)=>{
  calls++;assert.equal(vault.get(old.id).revision,old.revision);
  const body=calls===1?old.body+'\n版本 2，回归通过。':'版本 2，回归通过。仍需签名。';
  res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({actions:[{action:'update',id:old.id,base_revision:old.revision,body,reason:'已验证的新状态替代旧状态，未完成事项保留'}]})}}]}));
 });
 const receipt=await vault.ingest({client:'manual',role:'user',project_id:project.project_id,text:'版本 2 回归已通过，签名仍未完成。'});
 await new Processor(vault,settings(config)).tick();
 assert.equal(calls,2);assert.equal(vault.memories.length,1);assert.equal(vault.get(old.id).body,'版本 2，回归通过。仍需签名。');
 assert.deepEqual(vault.get(old.id).source_ids,['seed',receipt.source_id]);assert.equal((await vault.history(old.id))[0].body,old.body);
 const recall=await vault.context('当前状态',{project_id:project.project_id});assert.match(recall.text,/回归通过/);assert.doesNotMatch(recall.text,/回归失败/);
});

test('review service failure leaves the proposal unwritten and retryable',async t=>{
 const {vault}=await freshVault(t);let calls=0;
 const config=await model(t,(req,res)=>{
  if(++calls===2){res.statusCode=503;res.end('{}');return;}
  res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({actions:[{action:'create',title:'背景',body:'长期背景',folder:'全局记忆',reason:'用户事实'}]})}}]}));
 });
 await vault.ingest({client:'manual',role:'user',text:'长期背景。'});await new Processor(vault,settings(config)).tick();
 assert.equal(vault.memories.length,0);assert.equal(vault.state.jobs[0].status,'retry');
});

