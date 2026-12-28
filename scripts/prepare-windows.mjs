import fs from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
const dir=fileURLToPath(new URL('.',import.meta.url));
// Windows PowerShell 5.1 needs BOM to read Chinese menu labels correctly.
for(const name of await fs.readdir(dir))if(name.endsWith('.ps1')){const file=dir+name,bytes=await fs.readFile(file);if(!(bytes[0]===0xef&&bytes[1]===0xbb&&bytes[2]===0xbf))await fs.writeFile(file,Buffer.concat([Buffer.from([0xef,0xbb,0xbf]),bytes]));}
