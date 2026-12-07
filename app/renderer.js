'use strict';

// 渲染层：只能用 preload 暴露的 window.sunmoon，不碰 Node API。
(async () => {
  const nodes = document.querySelectorAll('#env dd[data-k]');
  const set = (key, value) => {
    const el = document.querySelector(`#env dd[data-k="${key}"]`);
    if (el) el.textContent = value;
  };

  try {
    const info = await window.sunmoon.getAppInfo();
    set('version', info.version);
    set('electron', info.electron);
    set('chrome', info.chrome);
    set('node', info.node);
    set('platform', `${info.platform} / ${info.arch}`);
    set('packaged', info.packaged ? '是（安装包内）' : '否（开发模式）');
    console.log('[SunMoonLink] app info', info);
  } catch (err) {
    nodes.forEach((el) => { el.textContent = '读取失败'; });
    console.error('[SunMoonLink] 读取应用信息失败', err);
  }
})();