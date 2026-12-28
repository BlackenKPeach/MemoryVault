import path from 'node:path';
import os from 'node:os';
import {existsSync,readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

export const appRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
export const installed=existsSync(path.join(appRoot,'installed.json'));
const installedRuntime=installed?JSON.parse(readFileSync(path.join(appRoot,'installed.json'),'utf8').replace(/^\uFEFF/,'')).runtime:undefined;
export const defaultRuntime=process.env.MEMORY_VAULT_RUNTIME||installedRuntime|| (installed
 ? path.join(process.env.LOCALAPPDATA||path.join(os.homedir(),'AppData','Local'),'MemoryVault','runtime')
 : path.join(appRoot,'.runtime'));
export const defaultVault=process.env.MEMORY_VAULT_DATA|| (installed
 ? path.join(os.homedir(),'MemoryVault','Memories')
 : path.resolve(appRoot,'../Memories'));
export const connectorNode=installed?path.resolve(appRoot,'../node.exe'):process.execPath;
