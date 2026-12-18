#!/usr/bin/env node
// Запуск:  node analyze.js [--config config.json] [--no-prices]
// Результат: reports/report-<дата>.html, reports/latest.html і JSON-знімок
// для порівняння з наступними запусками.

const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { analyzeSite } = require('./lib/crawl');
const { buildReport } = require('./lib/report');

function arg(name, def) {
  const i = process.argv.indexOf(name);
  return i > -1 ? process.argv[i + 1] : def;
}

(async () => {
  const cfgPath = path.resolve(arg('--config', path.join(__dirname, 'config.json')));
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  const opts = {
    delayMs: 1500, maxSitemapFiles: 15, respectRobotsTxt: true, pageTimeoutMs: 45000, outputDir: 'reports',
    ...(cfg.options || {}),
  };
  const watchlist = process.argv.includes('--no-prices') ? [] : (cfg.watchlist || []);
  const sites = [cfg.mySite, ...(cfg.competitors || [])];
  const outDir = path.resolve(path.dirname(cfgPath), opts.outputDir);
  fs.mkdirSync(outDir, { recursive: true });

  // --rebuild: перебудувати звіт з останнього знімка без нового збору даних
  if (process.argv.includes('--rebuild')) {
    const snaps = fs.readdirSync(outDir).filter((f) => /^snapshot-.*\.json$/.test(f)).sort();
    if (!snaps.length) throw new Error('Немає жодного знімка в ' + outDir);
    const load = (f) => JSON.parse(fs.readFileSync(path.join(outDir, f), 'utf8'));
    const html = buildReport(load(snaps[snaps.length - 1]), snaps.length > 1 ? load(snaps[snaps.length - 2]) : null);
    fs.writeFileSync(path.join(outDir, 'latest.html'), html);
    console.log(`Звіт: ${path.join(outDir, 'latest.html')}`);
    return;
  }

  const launch = {};
  if (process.env.CHROMIUM_PATH) launch.executablePath = process.env.CHROMIUM_PATH;
  const browser = await chromium.launch(launch);
  const log = (m) => console.log(m);
  const results = [];
  for (const s of sites) {
    const r = await analyzeSite(browser, s, watchlist, opts, log);
    results.push(r);
    console.log(r.errors.length ? `  ⚠ ${r.errors.join('; ')}` : `  ✓ готово`);
  }
  await browser.close();

  const now = new Date();
  const stamp = now.toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const date = now.toLocaleString('uk-UA', { dateStyle: 'long', timeStyle: 'short' });
  const snapshot = { date, createdAt: now.toISOString(), watchlist, results };

  // Попередній знімок для розділу «Що змінилось»
  const prevFile = fs.readdirSync(outDir).filter((f) => /^snapshot-.*\.json$/.test(f)).sort().pop();
  const prev = prevFile ? JSON.parse(fs.readFileSync(path.join(outDir, prevFile), 'utf8')) : null;

  fs.writeFileSync(path.join(outDir, `snapshot-${stamp}.json`), JSON.stringify(snapshot, null, 2));
  const html = buildReport(snapshot, prev);
  fs.writeFileSync(path.join(outDir, `report-${stamp}.html`), html);
  fs.writeFileSync(path.join(outDir, 'latest.html'), html);
  console.log(`\nЗвіт: ${path.join(outDir, `report-${stamp}.html`)}`);
})().catch((e) => { console.error(e); process.exit(1); });
