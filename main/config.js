'use strict';

/**
 * SunMoonLink 本机配置读写模块。
 * 落盘位置：<userData>/config.json（Windows 为 %APPDATA%\SunMoonLink\config.json）
 * 约定：
 *   - 渲染层只负责把「整份设置快照」丢过来，字段校验与合并都在这里做；
 *   - 写入是防抖 + 临时文件改名，避免频繁点击时写坏文件；
 *   - 文件缺失或损坏时回落到默认值，损坏的那份留一份 .bak 便于排查。
 */

const fs = require('node:fs');
const path = require('node:path');

const CONFIG_FILE = 'config.json';
const SCHEMA_VERSION = 1;

/** 默认值：渲染层拿不到或字段缺失时用它兜底 */
const DEFAULT_CONFIG = {
  version: SCHEMA_VERSION,
  opts: {},
  tg: {},
  rd: {},
  codec: ['AV1', 'H.265', 'H.264'],
  accent: 'blue',
  accentCustom: '#7c5cff',
  selfPerm: 'paired',
  pwd: '',
  fwdDev: [],
  bk: { settings: true, devices: true },
  ui: { set: 'general', filter: 'all' }
};

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const clone = (v) => JSON.parse(JSON.stringify(v));

/** 以默认值为骨架做一层校验，类型不符的字段直接丢弃 */
function normalize(patch) {
  const base = clone(DEFAULT_CONFIG);
  if (!isPlainObject(patch)) return base;

  if (isPlainObject(patch.opts)) base.opts = { ...patch.opts };
  if (isPlainObject(patch.tg)) base.tg = { ...patch.tg };
  if (isPlainObject(patch.rd)) base.rd = { ...patch.rd };
  if (Array.isArray(patch.codec) && patch.codec.length > 0) {
    base.codec = patch.codec.filter((c) => typeof c === 'string').slice(0, 3);
  }
  if (typeof patch.accent === 'string') base.accent = patch.accent;
  if (typeof patch.accentCustom === 'string') base.accentCustom = patch.accentCustom;
  if (typeof patch.selfPerm === 'string') base.selfPerm = patch.selfPerm;
  if (typeof patch.pwd === 'string') base.pwd = patch.pwd;
  if (Array.isArray(patch.fwdDev)) base.fwdDev = patch.fwdDev.filter((d) => typeof d === 'string');
  if (isPlainObject(patch.bk)) base.bk = { ...base.bk, ...patch.bk };
  if (isPlainObject(patch.ui)) base.ui = { ...base.ui, ...patch.ui };
  return base;
}

function createConfigStore(userDataDir) {
  const file = path.join(userDataDir, CONFIG_FILE);
  const tmpFile = `${file}.tmp`;

  let data = null;
  let timer = null;
  let pending = false;

  function load() {
    if (data) return data;
    try {
      data = normalize(JSON.parse(fs.readFileSync(file, 'utf8')));
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        data = clone(DEFAULT_CONFIG);
      } else {
        // 内容损坏：留档后重建，避免用户下次启动直接崩
        try {
          fs.renameSync(file, `${file}.bak`);
        } catch (_) {
          /* 留档失败不影响启动 */
        }
        console.warn('[config] 配置文件读取失败，已回落到默认值：', err && err.message);
        data = clone(DEFAULT_CONFIG);
      }
    }
    return data;
  }

  function writeNow(force) {
    if (!pending && !force) return;
    pending = false;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), 'utf8');
      fs.renameSync(tmpFile, file);
    } catch (err) {
      console.error('[config] 写入失败：', err && err.message);
    }
  }

  function schedule() {
    pending = true;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      writeNow();
    }, 120);
  }

  return {
    file,

    /** 读：返回深拷贝，避免渲染层直接改到内存里的那份 */
    get() {
      return clone(load());
    },

    /** 写：整份快照覆盖（只保留受支持的字段） */
    set(patch) {
      data = normalize({ ...load(), ...(isPlainObject(patch) ? patch : {}) });
      schedule();
      return clone(data);
    },

    /** 恢复默认 */
    reset() {
      data = clone(DEFAULT_CONFIG);
      schedule();
      return clone(data);
    },

    /** 退出前把还没落盘的写操作刷下去 */
    flush() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      writeNow(true);
    }
  };
}

module.exports = { createConfigStore, DEFAULT_CONFIG, SCHEMA_VERSION };