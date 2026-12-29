import YAML from 'yaml';

const marker='# Memory Vault: automatic capture and context';
const options={customTags:[{tag:'tag:yaml.org,2002:js',resolve:str=>str}]};
const isOurInsert=row=>YAML.isMap(row)&&row.items.length===1&&YAML.isSeq(row.get('insert',true))&&row.get('insert',true).items.length>0&&row.get('insert',true).items.every(entry=>YAML.isMap(entry)&&entry.get('id')==='memory-vault-local'&&entry.items.every(pair=>['id','name'].includes(String(pair.key.value))));

export function configureDsh(text,pluginPath,file){
 let doc=YAML.parseDocument(text,options);
 if(doc.errors.length){
  // Older installers appended a block sequence after a complete [] document.
  // Recover only that exact shape and only our own generated plugin entries.
  const at=text.indexOf(marker),head=at<0?null:YAML.parseDocument(text.slice(0,at),options),tail=at<0?null:YAML.parseDocument(text.slice(at),options);
  if(head&&!head.errors.length&&YAML.isSeq(head.contents)&&head.contents.items.length===0&&tail&&!tail.errors.length&&YAML.isSeq(tail.contents)&&tail.contents.items.every(isOurInsert)){
   head.contents.flow=false;
   for(const row of tail.contents.items)head.contents.add(row);
   doc=head;
  }else throw new Error('DSH 配置解析失败，未修改：'+file+'（第 '+(doc.errors[0].linePos?.[0]?.line||'?')+' 行）');
 }
 if(doc.contents===null||(YAML.isScalar(doc.contents)&&doc.contents.value===null))doc.contents=doc.createNode([]);
 if(!YAML.isSeq(doc.contents))throw new Error('DSH 配置必须是 YAML 列表，未修改：'+file);
 let found=false,changed=false;
 for(const row of doc.contents.items){
  const insert=YAML.isMap(row)?row.get('insert',true):null;
  if(!YAML.isSeq(insert))continue;
  for(const entry of insert.items)if(YAML.isMap(entry)&&entry.get('id')==='memory-vault-local'){
   found=true;if(entry.get('name')!==pluginPath){entry.set('name',pluginPath);changed=true;}
  }
 }
 if(!found){const row=doc.createNode({insert:[{id:'memory-vault-local',name:pluginPath}]});row.commentBefore=' Memory Vault: automatic capture and context';doc.contents.add(row);changed=true;}
 const output=doc.toString();
 if(YAML.parseDocument(output,options).errors.length)throw new Error('DSH 配置生成失败，未修改：'+file);
 return {text:!changed&&!YAML.parseDocument(text,options).errors.length?text:output};
}
