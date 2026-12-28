const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('memoryDesktop',Object.freeze({
  ...(process.argv.includes('--memory-vault-installed')?{configureConnectors:()=>ipcRenderer.send('memory:configure-connectors')}:{}),
  menu:name=>{if(['file','edit','view','help'].includes(name))ipcRenderer.send('memory:menu',name);},
  onAction:callback=>{const listener=(_event,name)=>callback(name);ipcRenderer.on('memory:action',listener);return()=>ipcRenderer.removeListener('memory:action',listener);}
}));
