'use strict';

/**
 * Preload：主进程与渲染层之间唯一的桥。
 * 规则：只暴露明确列出的方法，单向（渲染层 → 主进程 → 返回值），
 *       绝不把 ipcRenderer、require、process 原样交给页面。
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('sunmoon', {
  /** 读取应用与运行时版本信息 */
  getAppInfo: () => ipcRenderer.invoke('app:info')
});