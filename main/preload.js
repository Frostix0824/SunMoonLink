'use strict';

/**
 * Preload：主进程与渲染层之间唯一的桥。
 * 规则：只暴露明确列出的方法，绝不把 ipcRenderer、require、process 原样交给页面。
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('sunmoon', {
  /** 读取应用与运行时版本信息 */
  getAppInfo: () => ipcRenderer.invoke('app:info'),

  /** 无边框窗口的自绘标题栏按钮 */
  win: {
    minimize: () => ipcRenderer.invoke('win:minimize'),
    toggleMaximize: () => ipcRenderer.invoke('win:toggle-maximize'),
    close: () => ipcRenderer.invoke('win:close'),
    isMaximized: () => ipcRenderer.invoke('win:is-maximized'),
    onMaximizeChange: (cb) => {
      const handler = (_event, maximized) => cb(!!maximized);
      ipcRenderer.on('win:maximized', handler);
      return () => ipcRenderer.removeListener('win:maximized', handler);
    }
  },

  /** 本机配置（userData/config.json） */
  config: {
    getSync: () => ipcRenderer.sendSync('config:get-sync'),
    get: () => ipcRenderer.invoke('config:get'),
    set: (data) => ipcRenderer.invoke('config:set', data),
    reset: () => ipcRenderer.invoke('config:reset')
  }
});