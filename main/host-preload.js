'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('host', {
  status: () => ipcRenderer.invoke('host:status'),
  start: () => ipcRenderer.invoke('host:start'),
  stop: () => ipcRenderer.invoke('host:stop'),
  addresses: () => ipcRenderer.invoke('host:addresses'),
  identity: () => ipcRenderer.invoke('host:identity'),
  clients: () => ipcRenderer.invoke('host:clients'),
  logs: (n) => ipcRenderer.invoke('host:logs', n),
  savePin: (pin, name) => ipcRenderer.invoke('host:pin', { pin, name }),
  openClient: () => ipcRenderer.invoke('host:open-client'),
  close: () => ipcRenderer.invoke('host:close')
});