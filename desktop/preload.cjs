const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('devlaunch',{choosePath:kind=>ipcRenderer.invoke('devlaunch:choose',kind),openURL:url=>ipcRenderer.invoke('devlaunch:open',url),openReleases:()=>ipcRenderer.invoke('devlaunch:releases')});
