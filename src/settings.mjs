import path from 'node:path';
import {defaultVault} from './paths.mjs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {readJson,writeJson,assert} from './util.mjs';

const protectScript=fileURLToPath(new URL('../scripts/protect-secret.ps1',import.meta.url));
const off=()=>({provider:'off',url:'',model:'',keyProtected:''});
const defaults=()=>({version:1,vault:defaultVault,paused:false,autostart:false,bindings:[],processing:off(),embedding:off()});
export function crypt(operation,value){if(!value)return'';assert(process.platform==='win32','当前平台未配置系统密钥存储');const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',protectScript],{env:{...process.env,MV_SECRET_OP:operation,MV_SECRET_VAL:String(value)},stdio:['ignore','pipe','pipe'],encoding:'utf8',windowsHide:true,timeout:30000});assert(r.status===0,'无法访问当前 Windows 用户的密钥存储',500);return r.stdout.trim();}
export class Settings{
 constructor(directory){this.file=path.join(directory,'settings.json');}
 async open(){const stored=await readJson(this.file,defaults());const fallback=defaults();this.value={...fallback,...stored,processing:{...fallback.processing,...stored.processing},embedding:{...fallback.embedding,...stored.embedding},bindings:Array.isArray(stored.bindings)?stored.bindings:[]};return this;}
 public(){const result=structuredClone(this.value);for(const kind of ['processing','embedding']){result[kind].hasKey=!!result[kind].keyProtected;delete result[kind].keyProtected;}return result;}
 async save(input){const next=structuredClone(this.value);if(input.paused!==undefined)next.paused=!!input.paused;if(input.autostart!==undefined)next.autostart=!!input.autostart;if(input.bindings){assert(Array.isArray(input.bindings)&&input.bindings.length<100,'绑定无效');next.bindings=input.bindings.map(b=>({directory:path.resolve(b.directory),project_id:String(b.project_id)}));}
  for(const kind of ['processing','embedding'])if(input[kind]){const config=input[kind];assert(['off','external','local'].includes(config.provider),'运行方式无效');let url=String(config.url||'').trim().replace(/\/+$/,'');if(config.provider!=='off'){let u;try{u=new URL(url);}catch{assert(false,'服务地址格式无效');}assert(['http:','https:'].includes(u.protocol)&&!u.username&&!u.password&&!u.search&&!u.hash,'请输入不含凭据或查询参数的 http(s) Base URL');assert(String(config.model||'').trim(),'请输入模型名称');}let keyProtected=next[kind].keyProtected;if(config.clearKey)keyProtected='';else if(typeof config.key==='string'&&config.key)keyProtected=crypt('protect',config.key);next[kind]={provider:config.provider,url,model:String(config.model||'').trim(),keyProtected};}
  await writeJson(this.file,next);this.value=next;return this.public();
 }
 config(kind,draft){const stored=this.value[kind];const config=draft?{...stored,...draft}:stored;return{provider:config.provider,url:String(config.url||'').replace(/\/+$/,''),model:config.model,key:draft?.key||(!draft?.clearKey&&config.keyProtected?crypt('unprotect',config.keyProtected):'')};}
}
