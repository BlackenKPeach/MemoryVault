import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {call,sendEvent} from './bridge.mjs';

export const name='memory-vault-local';
const requireDsh=createRequire(path.join(os.homedir(),'.dsh/profiles/package.json'));
const {createUserMessage}=await import(pathToFileURL(requireDsh.resolve('@deepseek-ai/dsh-llm')).href);
const textOf=m=>(m.content||[]).filter(x=>x.type==='text').map(x=>x.text).join('\n');
export function apply(ctx){
 const lastQuery=new Map(),lastProvided=new Map();
 ctx.on('agent/inbox/inserted',({agent,message})=>{if(message.role!=='user'||message.source?.kind!=='user')return;const text=textOf(message);if(text)sendEvent({client:'dsh',session_id:String(agent.session.id),turn_id:'inbox',cwd:agent.session.header?.cwd||'',event_id:'dsh:'+agent.session.id+':'+message.id,role:'user',text}).catch(()=>{});});
 ctx.on('agent/pre-step',async({agent,messages,turn},next)=>{
  const decision=await next();if(decision.kind!=='enter')return decision;
  const inputs=messages.filter(m=>m.role==='user'&&m.source?.kind==='user');const common={client:'dsh',session_id:String(agent.session.id),turn_id:String(turn),cwd:agent.session.header?.cwd||''};
  for(const message of inputs){const text=textOf(message);if(text){lastQuery.set(common.session_id,text);await sendEvent({...common,event_id:'dsh:'+common.session_id+':'+message.id,role:'user',text});}}
  const query=inputs.map(textOf).join('\n')||lastQuery.get(common.session_id);if(!query)return decision;
  try{const context=await call('context',{...common,query},{timeout:2000});if(!context.text)return decision;
   const signature=String(turn)+':'+createHash('sha256').update(context.text).digest('hex');if(lastProvided.get(common.session_id)===signature)return decision;
   const message=createUserMessage({content:[{type:'text',text:context.text}],source:{kind:'plugin:'+name}});lastProvided.set(common.session_id,signature);
   await call('context/provided',{usage_id:context.usage.id}).catch(()=>{});return{...decision,messages:[...decision.messages,message]};
  }catch{return decision;}
 });
 ctx.on('session/event',(session,event)=>{if(event.type!=='assistant/message')return;const text=textOf(event.data);if(text)sendEvent({client:'dsh',session_id:String(session.id),turn_id:String(event.turn||event.seq),cwd:session.header?.cwd||'',event_id:'dsh:'+session.id+':assistant:'+event.data.id,role:'assistant',text}).catch(()=>{});});
}
