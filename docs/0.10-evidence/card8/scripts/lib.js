/** 0.10 卡8 取证公共库：CDP 只读读数 + 真实 OS 输入 (c5input.ps1) + 系统抓屏 + z-order */
'use strict';
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const DIR = __dirname;
const { openPage, sleep, pages } = require('./ev.js');

const OUT = path.resolve(DIR, '..');
const LOG = path.join(OUT, 'logs');
const SCR = path.join(OUT, 'screens');
const T07 = 'D:\\dev\\SunMoonLink\\core\\build\\t07-render.log';

async function ev(kind, expr) {
  const pg = await openPage(kind);
  try { return await pg.evaluate(expr); } finally { pg.cli.close(); }
}
function ps(script, args = []) {
  return execFileSync('pwsh', ['-NoProfile', '-File', path.join(DIR, script), ...args], { encoding: 'utf8' }).trim();
}
function click(x, y, hold = 60) { return ps('c5input.ps1', ['-Op', 'click', '-X', String(x), '-Y', String(y), '-HoldMs', String(hold)]); }
function rclick(x, y, hold = 60) { return ps('c5input.ps1', ['-Op', 'rightclick', '-X', String(x), '-Y', String(y), '-HoldMs', String(hold)]); }
function move(x, y) { return ps('c5input.ps1', ['-Op', 'move', '-X', String(x), '-Y', String(y)]); }
function esc() { return ps('c5input.ps1', ['-Op', 'esc']); }
function shot(rel, nofg = true, rect = '') {
  const out = path.join(SCR, rel);
  const args = ['-Out', out]; if (nofg) args.push('-NoForeground'); if (rect) args.push('-Rect', rect);
  return ps('shot.ps1', args);
}
function zorder(rel) {
  const out = path.join(LOG, rel);
  ps('zorder.ps1', ['-Out', out]);
  return fs.readFileSync(out, 'utf8');
}
function wfile(name, obj) {
  fs.writeFileSync(path.join(LOG, name), typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2), 'utf8');
}
function t07tail(n = 20) { const s = fs.readFileSync(T07, 'utf8').split(/\r?\n/); return s.slice(-n).join('\n'); }
function t07size() { try { return fs.statSync(T07).size; } catch { return 0; } }
function t07from(off) { const b = fs.readFileSync(T07); return b.slice(off).toString('utf8'); }
async function promptState() {
  const main = await ev('main', `(()=>{const p=currentPrompt();const c=document.getElementById('cprompt');return {prompt:p, menuWinKind:(typeof menuWinKind!=='undefined'?menuWinKind:null), menu:S.menu, full:S.full, inner:[innerWidth,innerHeight], screen:[screenX,screenY]};})()`);
  let chrome = null;
  try {
    chrome = await ev('chrome', `(()=>{const c=document.getElementById('cprompt');const b=c.getBoundingClientRect();const rb=document.getElementById('cpromptRetry').getBoundingClientRect();return {text:document.getElementById('cpromptText').textContent, cls:c.className, disp:getComputedStyle(c).display, rect:[Math.round(b.x),Math.round(b.y),Math.round(b.width),Math.round(b.height)], retryRect:[Math.round(rb.x),Math.round(rb.y),Math.round(rb.width),Math.round(rb.height)], retryDisp:getComputedStyle(document.getElementById('cpromptRetry')).display, retryDisabled:document.getElementById('cpromptRetry').disabled, sx:screenX, sy:screenY, iw:innerWidth, ih:innerHeight};})()`);
  } catch (e) { chrome = { err: String(e && e.message || e) }; }
  return { t: new Date().toISOString(), main, chrome };
}
async function waitFor(fn, timeoutMs = 20000, stepMs = 150) {
  const t0 = Date.now(); let last = null;
  while (Date.now() - t0 < timeoutMs) {
    try { last = await fn(); if (last && last.ok) return last; } catch (e) { last = { err: String(e && e.message || e) }; }
    await sleep(stepMs);
  }
  return last || { timeout: true };
}
module.exports = { DIR, OUT, LOG, SCR, ev, ps, click, rclick, move, esc, shot, zorder, wfile, t07tail, t07size, t07from, promptState, waitFor, sleep, pages };
