/** 卡8：CDP 单次求值。用法: node cdp_eval.js <main|menu> <jsfile> [outfile]（jsfile 内容为一条表达式或 IIFE，可 await） */
'use strict';
const fs = require('fs');
const { openPage } = require('./f3lib.js');
(async () => {
  const kind = process.argv[2] || 'main';
  const expr = fs.readFileSync(process.argv[3], 'utf8');
  const outFile = process.argv[4];
  const pg = await openPage(kind);
  const r = await pg.evaluate(expr);
  const text = typeof r === 'string' ? r : JSON.stringify(r, null, 2);
  if (outFile) fs.writeFileSync(outFile, text);
  console.log(text);
  pg.cli.close();
})().catch(e => { console.error(String(e && e.stack || e)); process.exit(1); });
