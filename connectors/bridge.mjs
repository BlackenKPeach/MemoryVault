import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {atomic,exists,hash,readJson} from '../src/util.mjs';

import {appRoot,defaultRuntime,installed} from '../src/paths.mjs';
export {appRoot};
export const runtime=process.env.MEMORY_VAULT_RUNTIME||defaultRuntime;
export async function call(route,data,{timeout=3500}={}){const service=await readJson(path.join(runtime,'service.json'));const token=(await fs.readFile(path.join(runtime,'token'),'utf8')).trim();const res=await fetch(service.url+'/api/'+route,{method:data===undefined?'GET':'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},...(data===undefined?{}:{body:JSON.stringify(data)}),signal:AbortSignal.timeout(timeout)});const result=await res.json();if(!res.ok)throw new Error(result.error||'记忆服务错误');return result;}
export async function ensureService(){try{return await call('state',undefined,{timeout:700});}catch{const child=spawn(installed?path.resolve(appRoot,'../../MemoryVault.exe'):process.execPath,installed?['--background']:[path.join(appRoot,'scripts/start.mjs'),'--no-open','--quiet','--runtime',runtime],{detached:true,stdio:'ignore',windowsHide:true});child.unref();for(let i=0;i<20;i++){await new Promise(r=>setTimeout(r,100));try{return await call('state',undefined,{timeout:500});}catch{}}throw new Error('记忆服务未就绪');}}
export async function flush(){const dir=path.join(runtime,'outbox');if(!await exists(dir))return;for(const name of(await fs.readdir(dir)).sort().slice(0,50)){if(!name.endsWith('.json'))continue;try{const event=await readJson(path.join(dir,name));const result=await call('ingest',event);if(['durable','needs_clarification','paused'].includes(result.status))await fs.unlink(path.join(dir,name));}catch{break;}}}
export async function sendEvent(event){const settings=await readJson(path.join(runtime,'settings.json'),{});if(settings.paused)return{status:'paused'};const dir=path.join(runtime,'outbox');const event_id=event.event_id||hash([event.client,event.session_id,event.turn_id,event.role,event.text]);const file=path.join(dir,hash(event_id)+'.json');await atomic(file,JSON.stringify({...event,event_id}));try{const result=await call('ingest',{...event,event_id});await fs.unlink(file).catch(()=>{});flush().catch(()=>{});return result;}catch{return{status:'buffered',message:'本地暂存，等待记忆服务恢复'};}}
