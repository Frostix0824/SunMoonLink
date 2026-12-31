/**
 * 0.10 卡5 取证辅助：从文件读 JS 表达式在指定页面求值。
 * 用法：node run.js main|menu|chrome <exprFile>
 */
'use strict';
const fs = require('node:fs');
const { openPage } = require('./ev.js');
(async () => {
  const kind = process.argv[2] || 'main';
  const expr = fs.readFileSync(process.argv[3], 'utf8');
  const pg = await openPage(kind);
  const v = await pg.evaluate(expr);
  console.log(typeof v === 'string' ? v : JSON.stringify(v));
  pg.cli.close();
})().catch(e => { console.error(String(e && e.stack || e)); process.exit(1); });
