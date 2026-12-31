'use strict';
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { openPage, sleep, pages } = require('./ev.js');
const DIR = __dirname;
const OUT = path.resolve(DIR, '..');
const LOG = path.join(OUT, 'logs');
const SCR = path.join(OUT, 'screens');
const T07 = 'D:\\dev\\SunMoonLink\\core\\build\\t07-render.log';
const PROBE = 'D:\\dev\\SunMoonLink\\core\\build\\testdata\\slot-rect.json';
const APP_LOG_DIR = path.join(process.env.APPDATA || '', 'SunMoonLink', 'logs');
async function ev(kind, expr) { const pg = await openPage(kind); try { return await pg.evaluate(expr); } finally { pg.cli.close(); } }
function ps(script, args = []) { return execFileSync('pwsh', ['-NoProfile', '-File', path.join(DIR, script), ...args], { encoding: 'utf8' }).trim(); }
function shot(rel, nofg = true, rect = '') { const out = path.join(SCR, rel); const args = ['-Out', out]; if (nofg) args.push('-NoForeground'); if (rect) args.push('-Rect', rect); return ps('shot.ps1', args); }
function wfile(name, obj) { fs.writeFileSync(path.join(LOG, name), typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2), 'utf8'); }
function t07size() { try { return fs.statSync(T07).size; } catch { return 0; } }
function t07from(off) { const b = fs.readFileSync(T07); return b.slice(off).toString('utf8'); }
function appLogPath() { const now = new Date(); const ymd = String(now.getFullYear()) + String(now.getMonth()+1).padStart(2,'0') + String(now.getDate()).padStart(2,'0'); return path.join(APP_LOG_DIR, `app-${ymd}.log`); }
function appLogLines() { try { return fs.readFileSync(appLogPath(), 'utf8').split(/\r?\n/); } catch { return []; } }
function probe() { try { return JSON.parse(fs.readFileSync(PROBE, 'utf8')); } catch (e) { return { err: String(e && e.message || e) }; } }
function smcorePids() {
  try {
    const out = execFileSync('pwsh', ['-NoProfile', '-Command', "Get-Process smcore -ErrorAction SilentlyContinue | Where-Object { $_.Path -like 'D:\\dev\\SunMoonLink\\*' } | ForEach-Object { $_.Id }"], { encoding: 'utf8' });
    return out.split(/\r?\n/).map(s => Number(s.trim())).filter(Boolean);
  } catch { return []; }
}
function stateExpr() {
  return `JSON.stringify({
    view:S.view, remote:!!S.remote, active:S.active,
    tabs:S.tabs.map(t=>({id:t.id,name:t.name,dev:t.dev,mode:t.mode})),
    sessions:[...VIDEO.sessions.values()].map(s=>({tabId:s.tabId,key:s.key,budget:s.budget,reqBps:s.req&&s.req.bitrate,hidden:s.hidden,hiddenWhy:s.hiddenWhy,lastVisibleBps:s.lastVisibleBps,autoBitrate:s.autoBitrate,hiddenBpsApplied:s.hiddenBpsApplied,last:s.last,status:s.status?{ready:s.status.ready,codec:s.status.codec,pid:s.status.pid}:null})),
    probe:null, overlayHide:!!VIDEO.overlayHide
  })`;
}
async function state() { const x = await ev('main', stateExpr()); const o = JSON.parse(x); o.probe = probe(); return o; }
module.exports = { DIR, OUT, LOG, SCR, T07, PROBE, ev, ps, shot, wfile, t07size, t07from, appLogLines, probe, smcorePids, state, sleep, pages };

