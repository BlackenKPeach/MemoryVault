import {call,sendEvent,ensureService} from './bridge.mjs';
import {randomUUID} from 'node:crypto';
let raw='';for await(const chunk of process.stdin){raw+=chunk;if(raw.length>200000)process.exit(1);}
try{const event=JSON.parse(raw);await ensureService();const name=event.hook_event_name;const common={client:'codex',session_id:event.session_id||'',turn_id:String(event.turn_id||event.event_id||randomUUID()),cwd:event.cwd||''};
 if(name==='UserPromptSubmit'){
  const receipt=await sendEvent({...common,event_id:`codex:${common.session_id}:${common.turn_id}:user`,role:'user',text:event.prompt||''});
  const context=await call('context',{...common,query:event.prompt||''},{timeout:2000}).catch(()=>({text:'',warning:'记忆查询超时，当前回答未补充历史资料'}));
  const output={hookSpecificOutput:{hookEventName:name,additionalContext:context.text||''}};if(receipt.memory_id)output.systemMessage=`记忆已保存（${receipt.scope==='global'?'全局':receipt.scope==='project'?'项目':'待确认'}）：${receipt.memory_id}`;else if(receipt.job_id)output.systemMessage='原文已可靠保存，AI 将结合已有记忆整理（任务：'+receipt.job_id+'）';else if(receipt.status==='buffered')output.systemMessage='记忆本地暂存，尚未正式入库';if(context.warning)output.systemMessage=context.warning;
  console.log(JSON.stringify(output));if(context.usage)await call('context/provided',{usage_id:context.usage.id}).catch(()=>{});
 }else if(name==='Stop'){if(event.last_assistant_message)await sendEvent({...common,event_id:`codex:${common.session_id}:${common.turn_id}:assistant`,role:'assistant',text:event.last_assistant_message});console.log('{}');}
 else if(name==='SessionStart'){const context=await call('context',{...common,query:'项目目标 核心要求 使用偏好 背景'},{timeout:2000}).catch(()=>({text:''}));console.log(JSON.stringify({hookSpecificOutput:{hookEventName:name,additionalContext:context.text||''}}));}
 else console.log('{}');
}catch{console.log(JSON.stringify({systemMessage:'记忆服务暂不可用，本轮未补充历史记忆；请查看记忆库连接状态。'}));}
