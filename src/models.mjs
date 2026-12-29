import {assert,hash,now,readJson,writeJson} from './util.mjs';
import path from 'node:path';
import {plannerInstruction,reviewInstruction,snapshot,applyPlan} from './planner.mjs';

export async function requestModel(config,kind,input,{timeout=30000}={}){
 assert(config.provider!=='off','此模型未启用');assert(config.url&&config.model,'请先配置服务地址和模型');const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeout);
 try{const endpoint=config.url.replace(/\/+$/,'')+(kind==='embedding'?'/embeddings':'/chat/completions');const headers={'content-type':'application/json'};if(config.key)headers.authorization='Bearer '+config.key;const response=await fetch(endpoint,{method:'POST',headers,signal:controller.signal,body:JSON.stringify(kind==='embedding'?{model:config.model,input}:{model:config.model,messages:input,temperature:0})});if(!response.ok){const reason=response.status===401||response.status===403?'鉴权失败':response.status===404?'模型或接口不存在':response.status===429?'请求受限':'服务返回错误';throw new Error(`${reason}（HTTP ${response.status}）`);}const body=await response.json();if(kind==='embedding'){const vector=body.data?.[0]?.embedding;assert(Array.isArray(vector)&&vector.length&&vector.length<=20000&&vector.every(Number.isFinite),'服务未返回有效向量');return vector;}const text=body.choices?.[0]?.message?.content;assert(typeof text==='string','服务未返回文本内容');return text;}catch(e){if(e.name==='AbortError')throw new Error('服务请求超时');if(e.cause||e.message==='fetch failed')throw new Error('无法连接模型服务');throw e;}finally{clearTimeout(timer);}
}
export async function testModel(config,kind){const value=await requestModel(config,kind,kind==='embedding'?'连接测试':[{role:'user',content:'仅回答 OK，用于连接测试。'}],{timeout:12000});return{ok:true,message:kind==='embedding'?`连接成功，向量维度 ${value.length}`:'连接成功，模型已返回文本',at:now()};}
export class Processor{
 constructor(vault,settings,runtime){this.v=vault;this.settings=settings;this.runtime=runtime;this.busy=false;this.lastError='';this.lastSuccess=null;this.vectors=new Map();this.vectorFingerprint='';this.vectorsLoaded=false;this.vectorFile=runtime?path.join(runtime,'vectors.json'):(vault?.root?path.join(vault.root,'.memory','vectors.json'):null);}
 start(){this.timer=setInterval(()=>{this.tick().catch(()=>{});this.indexTick().catch(()=>{});},5000);this.timer.unref();}
 stop(){clearInterval(this.timer);}
 async persistState(){await this.v.exclusive(()=>this.v.commit([]));}
 async tick(){if(this.busy||this.settings.value.paused||this.settings.value.processing.provider==='off')return;const job=this.v.state.jobs.find(j=>['pending','retry'].includes(j.status)&&(!j.retry_at||Date.parse(j.retry_at)<Date.now()));if(!job)return;this.busy=true;try{
   if(this.v.state.forgotten.some(f=>f.source_ids?.includes(job.source_id))){job.status='suppressed';await this.persistState();return;}
   await this.v.refresh();const view=snapshot(this.v,job),readIds=new Set();let budget=60000;
   const catalog=view.memories.map(m=>{const full=m.body.length<=budget; if(full){budget-=m.body.length;readIds.add(m.id);}return {id:m.id,revision:m.revision,title:m.title,path:m.path,scope:m.scope,project_id:m.project_id,updated_at:m.updated_at,protected:m.protected,quote:m.quote,body:full?m.body:m.body.slice(0,120),complete:full};});
   const messages=[{role:'system',content:plannerInstruction},{role:'user',content:JSON.stringify({source:job.event,allowed_folders:view.allowed_folders,catalog})}];
   assert(JSON.stringify(messages).length<=240000,'记忆目录过大，请按项目整理');
   let applied=false,reviewing=false;
   for(let round=0;round<8;round++){
    const text=await requestModel(this.settings.config('processing'),'processing',messages);
    const result=JSON.parse(text.trim().replace(/^```(?:json)?\s*/,'').replace(/\s*```$/,''));
    if(result.read){assert(Array.isArray(result.read)&&result.read.length>0&&result.read.length<=20,'AI 读取请求无效');const records=result.read.map(memoryId=>{const m=view.memories.find(m=>m.id===memoryId);assert(m,'AI 请求读取不存在或越界的记忆');readIds.add(m.id);return {id:m.id,revision:m.revision,title:m.title,path:m.path,scope:m.scope,project_id:m.project_id,updated_at:m.updated_at,protected:m.protected,quote:m.quote,conditions:m.conditions,body:m.body};});messages.push({role:'assistant',content:text},{role:'user',content:JSON.stringify({records})});continue;}
    if(!reviewing&&Array.isArray(result.actions)&&result.actions.length){
     messages.push({role:'assistant',content:text},{role:'user',content:reviewInstruction});reviewing=true;continue;
    }
    try{await applyPlan(this.v,job,view,result,readIds);applied=true;break;}
    catch(error){if(error.status===409)throw error;messages.push({role:'assistant',content:text},{role:'user',content:JSON.stringify({validation_error:error.message,instruction:'上次方案未写入。请修正 JSON。action 字段只能是 create/update/merge/confirm；不变或忽略用 actions=[]。重新给出完整方案。'})});}
   }
   assert(applied,'AI 超出整理读取轮次');this.lastError='';this.lastSuccess=now();
  }catch(e){job.attempts++;job.status=job.attempts>=5?'failed':'retry';job.error=String(e.message).slice(0,180);job.retry_at=new Date(Date.now()+Math.min(300000,5000*2**job.attempts)).toISOString();this.lastError=job.error;await this.persistState().catch(()=>{});}finally{this.busy=false;}}
 embeddingConfigFingerprint(){const config=this.settings.config('embedding');return hash([config.url,config.model]);}
 embeddingConfig(){const config=this.settings.config('embedding'),fp=hash([config.url,config.model]);if(fp!==this.vectorFingerprint){this.vectors.clear();this.vectorFingerprint=fp;this.vectorsLoaded=true;}return config;}
 async ensureVectors(){
  const fp=this.embeddingConfigFingerprint();
  if(this.vectorFingerprint&&fp!==this.vectorFingerprint){this.vectors.clear();this.vectorFingerprint=fp;this.vectorsLoaded=true;await this.saveVectors();return;}
  if(this.vectorsLoaded)return;
  this.vectorsLoaded=true;this.vectorFingerprint=fp;
  if(!this.vectorFile)return;
  const data=await readJson(this.vectorFile,null).catch(()=>null);
  if(!data||data.version!==1||data.fingerprint!==fp||!data.entries||typeof data.entries!=='object')return;
  for(const [k,vec] of Object.entries(data.entries)){
   if(typeof k==='string'&&Array.isArray(vec)&&vec.length&&vec.length<=20000&&vec.every(Number.isFinite))this.vectors.set(k,vec);
  }
 }
 async saveVectors(){
  if(!this.vectorFile)return;
  const active=new Set(this.v.memories.filter(m=>m.status==='active').map(m=>m.id+':'+m.revision));
  for(const k of this.vectors.keys())if(!active.has(k))this.vectors.delete(k);
  await writeJson(this.vectorFile,{version:1,fingerprint:this.vectorFingerprint,entries:Object.fromEntries(this.vectors)}).catch(()=>{});
 }
 async clearVectors(){this.vectors.clear();this.vectorsLoaded=true;await this.saveVectors();}
 async indexTick(){if(this.indexBusy||this.settings.value.paused||this.settings.value.embedding.provider==='off')return;this.indexBusy=true;try{await this.ensureVectors();const config=this.embeddingConfig();const m=this.v.memories.find(m=>m.status==='active'&&!this.vectors.has(m.id+':'+m.revision));if(m){const vector=await requestModel(config,'embedding',m.title+'\n'+m.body);this.vectors.set(m.id+':'+m.revision,vector);await this.saveVectors();}}finally{this.indexBusy=false;}}
 async semantic(query,project_id){if(this.settings.value.embedding.provider==='off')return[];await this.ensureVectors();const config=this.embeddingConfig();const candidates=this.v.memories.filter(m=>m.status==='active'&&(m.scope==='global'||project_id&&m.project_id===project_id)&&this.vectors.has(m.id+':'+m.revision));if(!candidates.length)return[];const q=await requestModel(config,'embedding',query,{timeout:3500});const score=(a,b)=>{if(a.length!==b.length)return-1;let dot=0,x=0,y=0;for(let i=0;i<a.length;i++){dot+=a[i]*b[i];x+=a[i]**2;y+=b[i]**2;}return dot/(Math.sqrt(x*y)||1);};return candidates.map(m=>({...m,score:score(q,this.vectors.get(m.id+':'+m.revision))})).filter(m=>m.score>.15).sort((a,b)=>b.score-a.score).slice(0,8);}
}
