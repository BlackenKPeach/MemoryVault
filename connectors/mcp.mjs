import readline from 'node:readline';
import {call,ensureService} from './bridge.mjs';
function normalizeClient(raw){
 const s=String(raw||'').trim().toLowerCase();
 if(!s)return'';
 if(/antigravity|gemini/.test(s))return'antigravity';
 if(/codex/.test(s))return'codex';
 if(/claude/.test(s))return'claude';
 if(/dsh|deepseek/.test(s))return'dsh';
 if(['mcp','manual','development'].includes(s))return s;
 return'mcp';
}
let mcpClient=normalizeClient(process.env.MEMORY_VAULT_CLIENT||'');
const activeClient=()=>mcpClient||'mcp';
const tools=[
 {name:'memory_catalog',description:'获取记忆库轻量目录清单（极简核心摘要与全部记忆标题/ID），用于先了解记忆库中有什么，再按需用 memory_get 或 memory_search 拉取正文。',inputSchema:{type:'object',properties:{cwd:{type:'string'},project_id:{type:'string'}}}},
 {name:'memory_search',description:'查询当前用户的全局与指定项目记忆，返回相关资料与来源。',inputSchema:{type:'object',properties:{query:{type:'string'},cwd:{type:'string'},project_id:{type:'string'}},required:['query']}},
 {name:'memory_get',description:'读取一条记忆正文与来源身份。',inputSchema:{type:'object',properties:{id:{type:'string'}},required:['id']}},
 {name:'memory_remember',description:'保存原文并交由 AI 结合已有记忆判断新增、补充或修订；返回整理任务，durable 表示原文已保存。',inputSchema:{type:'object',properties:{title:{type:'string'},body:{type:'string'},folder:{type:'string'}},required:['title','body','folder']}},
 {name:'memory_correct',description:'修订已有记忆，保留来源和历史。',inputSchema:{type:'object',properties:{id:{type:'string'},body:{type:'string'},base_revision:{type:'string'}},required:['id','body']}},
 {name:'memory_forget',description:'按用户要求停止召回指定记忆，并防止旧来源自动复活。',inputSchema:{type:'object',properties:{id:{type:'string'}},required:['id']}}
];
for await(const line of readline.createInterface({input:process.stdin,crlfDelay:Infinity})){let req;try{req=JSON.parse(line);if(req.id===undefined)continue;let result;if(req.method==='initialize'){if(!mcpClient&&req.params?.clientInfo?.name)mcpClient=normalizeClient(req.params.clientInfo.name)||'mcp';let instructions='MemoryVault 已连接：请先调用 memory_catalog 查看记忆目录，再按需用 memory_get(id) 或 memory_search(query) 获取正文。';try{await ensureService();const cat=await call(`catalog?include_projects=1&client=${encodeURIComponent(activeClient())}&action=initialize`,undefined,{timeout:1500});if(cat?.markdown)instructions=cat.markdown;}catch{}result={protocolVersion:req.params?.protocolVersion||'2024-11-05',capabilities:{tools:{}},serverInfo:{name:'memory-vault',version:'0.2.0'},instructions};}else if(req.method==='ping')result={};else if(req.method==='tools/list')result={tools};else if(req.method==='tools/call'){await ensureService();const {name,arguments:a={}}=req.params;let output;if(name==='memory_catalog'){const params=new URLSearchParams();if(a.cwd)params.set('cwd',String(a.cwd));if(a.project_id)params.set('project_id',String(a.project_id));params.set('include_projects','1');params.set('client',activeClient());params.set('action','catalog');output=await call('catalog?'+params.toString());}else if(name==='memory_search'){output=await call('context',{...a,query:a.query,client:activeClient()});if(output?.usage?.id)await call('context/provided',{usage_id:output.usage.id}).catch(()=>{});}else if(name==='memory_get')output=await call('memory?id='+encodeURIComponent(a.id)+'&client='+encodeURIComponent(activeClient()));else{const route=name==='memory_remember'?'remember':name==='memory_forget'?'forget':null;if(route)output=await call(route,{...a,origin:'explicit',...(name==='memory_remember'?{client:activeClient()}:{})});else if(name==='memory_correct'){const service=await import('./bridge.mjs');const fs=await import('node:fs/promises');const config=JSON.parse(await fs.readFile(service.runtime+'/service.json','utf8'));const token=(await fs.readFile(service.runtime+'/token','utf8')).trim();const r=await fetch(config.url+'/api/memory',{method:'PATCH',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify(a)});output=await r.json();if(!r.ok)throw new Error(output.error);}else throw new Error('Unknown tool');}result={content:[{type:'text',text:JSON.stringify(output)}]};}else throw new Error('Unsupported method');console.log(JSON.stringify({jsonrpc:'2.0',id:req.id,result}));}catch(e){if(req?.id!==undefined)console.log(JSON.stringify({jsonrpc:'2.0',id:req.id,error:{code:-32603,message:e.message}}));}}
