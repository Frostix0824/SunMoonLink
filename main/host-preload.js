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
  // 0.2-06：被控端选屏（枚举 / 保存）
  displays: () => ipcRenderer.invoke('host:displays'),
  saveDisplay: (payload) => ipcRenderer.invoke('host:save-display', payload),
  openClient: () => ipcRenderer.invoke('host:open-client'),
  close: () => ipcRenderer.invoke('host:close'),
  // 0.1.3-03：被控端页面也能打开日志文件夹；页面未捕获异常转发主进程落盘
  openLogs: () => ipcRenderer.invoke('logs:open'),
  rendererLog: (payload) => ipcRenderer.send('logs:renderer', payload)
});