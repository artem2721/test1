#!/usr/bin/env node
// Аудит ваги сторінок і зображень вашого сайту.
// Запуск:  node audit-images.js [--pages 40] [--url https://himagrosem.com.ua/]
// Результат: reports/images.html — що важить найбільше і які картинки замінити.

const fs = require('fs');
const path = require('path');
const { chromium, devices } = require('playwright');

const arg = (n, d) => { const i = process.argv.indexOf(n); return i > -1 ? process.argv[i + 1] : d; };
const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
const SITE = arg('--url', cfg.mySite.url);
const MAX_PAGES = Number(arg('--pages', 30));
const OUT = path.join(__dirname, (cfg.options && cfg.options.outputDir) || 'reports');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const host = new URL(SITE).hostname.replace(/^www\./, '');

// Пороги, після яких картинка потрапляє в список «замінити»
const LIMIT = { heavyKB: 150, oversize: 2, oldFormatKB: 30 };

async function pickPages(ctx) {
  // Головна + сторінки з sitemap: трохи категорій, решта товари
  const urls = [];
  const queue = [new URL('/sitemap.xml', SITE).href]; let files = 0;
  while (queue.length && files < 20) {
    const sm = queue.shift(); files++;
    try {
      const t = await (await ctx.request.get(sm, { timeout: 30000 })).text();
      const locs = [...t.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)].map((m) => m[1]);
      if (/<sitemapindex/i.test(t)) queue.push(...locs); else urls.push(...locs);
    } catch { /* */ }
  }
  const depth = (u) => new URL(u).pathname.split('/').filter(Boolean).length;
  const isProduct = (u) => /nasinn|semen|\d{3,}|-\w+-\w+-\w+/.test(new URL(u).pathname);
  const cats = urls.filter((u) => depth(u) === 1 && !isProduct(u)).slice(0, Math.ceil(MAX_PAGES * 0.2));
  const prods = urls.filter((u) => isProduct(u) && !cats.includes(u));
  // рівномірна вибірка товарів по всьому каталогу
  const step = Math.max(1, Math.floor(prods.length / Math.max(1, MAX_PAGES - cats.length - 1)));
  const sample = prods.filter((_, i) => i % step === 0).slice(0, MAX_PAGES - cats.length - 1);
  return [SITE, ...cats, ...sample];
}

async function auditPage(ctx, url, mode) {
  const page = await ctx.newPage();
  const res = [];
  // Обсяг передачі беремо з протоколу Chromium (encodedDataLength) — це те саме,
  // що показує колонка «Transferred» у вкладці Network. Кеш вимкнено.
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  const meta = {};
  const TYPES = { Image: 'image', Script: 'script', Stylesheet: 'stylesheet', Font: 'font', Document: 'document' };
  cdp.on('Network.responseReceived', (e) => { meta[e.requestId] = { url: e.response.url, type: TYPES[e.type] || String(e.type || '').toLowerCase(), mime: e.response.mimeType, status: e.response.status }; });
  cdp.on('Network.loadingFinished', (e) => {
    const m = meta[e.requestId];
    if (m && m.status < 300 && !m.url.startsWith('data:')) res.push({ url: m.url, type: m.type, mime: m.mime, bytes: e.encodedDataLength });
  });
  await page.goto(url, { waitUntil: 'load', timeout: 90000 }).catch(() => {});
  await page.waitForTimeout(1500);
  // прокрутка до низу, щоб довантажились усі картинки
  await page.evaluate(async () => {
    for (let y = 0; y < document.body.scrollHeight; y += 500) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 100)); }
    window.scrollTo(0, 0);
  }).catch(() => {});
  await page.waitForTimeout(2500);
  const imgs = await page.evaluate(() => {
    const vh = innerHeight;
    return [...document.images].map((i) => {
      const r = i.getBoundingClientRect();
      const visible = r.width > 0 && r.height > 0 && getComputedStyle(i).visibility !== 'hidden';
      return {
        src: i.currentSrc || i.src, nw: i.naturalWidth, nh: i.naturalHeight,
        w: Math.round(r.width), h: Math.round(r.height), visible,
        lazy: i.loading === 'lazy', aboveFold: r.top + scrollY < vh,
        alt: (i.alt || i.title || '').trim().slice(0, 120),
      };
    });
  }).catch(() => []);
  const title = await page.title().catch(() => '');
  await page.close();
  return { url, mode, title, res, imgs };
}

function analyze(pages) {
  const images = new Map(); // url → інформація + де використовується
  const pageStats = [];
  for (const p of pages) {
    const sum = (f) => Math.round(p.res.filter(f).reduce((a, x) => a + x.bytes, 0) / 1024);
    const own = (x) => { try { return new URL(x.url).hostname.replace(/^www\./, '').endsWith(host); } catch { return false; } };
    pageStats.push({
      url: p.url, mode: p.mode, title: p.title, requests: p.res.length,
      total: sum(() => true), img: sum((x) => x.type === 'image'), js: sum((x) => x.type === 'script'),
      css: sum((x) => x.type === 'stylesheet'), font: sum((x) => x.type === 'font'),
      third: sum((x) => !own(x)), thirdJs: sum((x) => !own(x) && x.type === 'script'),
    });
    for (const r of p.res.filter((x) => x.type === 'image' && x.bytes > 0)) {
      const tag = p.imgs.find((i) => i.src === r.url);
      const cur = images.get(r.url) || { url: r.url, mime: r.mime, bytes: r.bytes, pages: new Set(), modes: new Set(), alt: '', nw: 0, nh: 0, maxShown: 0, hiddenLoads: 0, eagerBelow: 0 };
      cur.pages.add(p.url); cur.modes.add(p.mode);
      if (tag) {
        cur.alt = cur.alt || tag.alt; cur.nw = tag.nw || cur.nw; cur.nh = tag.nh || cur.nh;
        if (tag.visible) cur.maxShown = Math.max(cur.maxShown, tag.w); else cur.hiddenLoads++;
        if (!tag.lazy && !tag.aboveFold && tag.visible) cur.eagerBelow++;
      }
      images.set(r.url, cur);
    }
  }
  const hosts = {};
  for (const p of pages) {
    for (const r of p.res) {
      let h; try { h = new URL(r.url).hostname.replace(/^www\./, ''); } catch { continue; }
      if (h.endsWith(host)) continue;
      const k = serviceName(h);
      hosts[k] = hosts[k] || { name: k, bytes: 0, reqs: 0, domains: new Set() };
      hosts[k].bytes += r.bytes; hosts[k].reqs++; hosts[k].domains.add(h);
    }
  }
  const third = Object.values(hosts).map((x) => ({ ...x, domains: [...x.domains], kbPerPage: Math.round(x.bytes / 1024 / pages.length), reqPerPage: Math.round(x.reqs / pages.length) }))
    .sort((a, b) => b.bytes - a.bytes);
  const list = [...images.values()].map((i) => {
    const issues = [];
    const kb = i.bytes / 1024;
    const own = (() => { try { return new URL(i.url).hostname.replace(/^www\./, '').endsWith(host); } catch { return false; } })();
    if (kb > LIMIT.heavyKB) issues.push(`важка: ${Math.round(kb)} КБ`);
    if (i.maxShown && i.nw > i.maxShown * LIMIT.oversize * 1.0) issues.push(`завелика: ${i.nw}px, а показується ${i.maxShown}px`);
    if (/png|jpe?g/i.test(i.mime) && kb > LIMIT.oldFormatKB) issues.push(`формат ${i.mime.split('/')[1].toUpperCase()} — у WebP була б ~${Math.round(kb * 0.35)} КБ`);
    if (!i.maxShown && i.hiddenLoads) issues.push('завантажується, хоча не видна (галерея/зум)');
    return { ...i, kb: Math.round(kb), own, issues, pages: [...i.pages], modes: [...i.modes] };
  }).sort((a, b) => b.bytes - a.bytes);
  return { list, pageStats, third };
}

const SERVICES = [
  [/googletagmanager|google-analytics|analytics\.google/, 'Google Analytics / Tag Manager'],
  [/googleadservices|doubleclick|googlesyndication/, 'Google Ads'],
  [/google\.com$|gstatic\.com|apis\.google/, 'Google (віджет Merchant/рейтинг магазину)'],
  [/fonts\.(googleapis|gstatic)/, 'Google Fonts (шрифти)'],
  [/binotel/, 'Binotel (віджет дзвінків)'],
  [/facebook|fbcdn/, 'Facebook Pixel'],
  [/tiktok/, 'TikTok Pixel'],
  [/clarity|hotjar/, 'Теплові карти'],
];
function serviceName(h) {
  if (/fonts\.(googleapis|gstatic)/.test(h)) return 'Google Fonts (шрифти)';
  for (const [re, n] of SERVICES) if (re.test(h)) return n;
  return h;
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const short = (u) => { try { const x = new URL(u); return decodeURIComponent(x.pathname).slice(0, 70) || '/'; } catch { return u; } };

function report({ list, pageStats, third }, date) {
  const avg = (k, mode) => { const s = pageStats.filter((p) => p.mode === mode); return s.length ? Math.round(s.reduce((a, p) => a + p[k], 0) / s.length) : 0; };
  const bad = list.filter((i) => i.issues.length && i.own);
  const saveKB = bad.reduce((a, i) => a + (i.issues.some((x) => x.startsWith('завелика') || x.startsWith('формат') || x.startsWith('завантажується')) ? i.kb * 0.6 : i.kb * 0.3), 0);
  const bar = (p) => {
    const parts = [['img', 'Картинки', '#2e9e5b'], ['js', 'Скрипти', '#d9822b'], ['css', 'CSS', '#5b7bd6'], ['font', 'Шрифти', '#9b6bd6']];
    const other = Math.max(0, p.total - p.img - p.js - p.css - p.font);
    return `<div class="bar">${parts.map(([k, , c]) => `<i style="flex:${p[k]};background:${c}" title="${k} ${p[k]} КБ"></i>`).join('')}<i style="flex:${other};background:#aab" title="інше ${other} КБ"></i></div>`;
  };
  return `<!doctype html><html lang="uk"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Вага сторінок і зображень</title>
<style>
:root{--bg:#f6f7f5;--card:#fff;--fg:#1d2a21;--mut:#6b776f;--line:#e3e7e3;--acc:#1f9d55;--bad:#c0392b;--warn:#b7791f}
@media (prefers-color-scheme:dark){:root{--bg:#131715;--card:#1b211e;--fg:#e6ece8;--mut:#93a097;--line:#2c3530;--acc:#3ccf7a;--bad:#ff7b6e;--warn:#e7b450}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
main{max-width:1200px;margin:0 auto;padding:24px 16px 64px}h1{font-size:26px;margin:0 0 4px}h2{font-size:19px;margin:32px 0 12px}
.sub,.note{color:var(--mut)}.note{font-size:13px}.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px 16px}.card .n{font-size:26px;font-weight:700}.card .l{color:var(--mut);font-size:13px}
.tw{overflow-x:auto;background:var(--card);border:1px solid var(--line);border-radius:12px}table{border-collapse:collapse;width:100%;font-size:14px}
th,td{padding:8px 10px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}thead th{background:var(--card)}
img.t{width:64px;height:64px;object-fit:contain;background:#fff;border:1px solid var(--line);border-radius:6px}
.iss{color:var(--bad);font-size:13px}.mut{color:var(--mut);font-size:13px}a{color:var(--acc)}
.bar{display:flex;height:12px;border-radius:6px;overflow:hidden;min-width:160px}.bar i{display:block}
.leg span{display:inline-flex;align-items:center;gap:6px;margin-right:14px;font-size:13px;color:var(--mut)}.leg b{width:12px;height:12px;border-radius:3px;display:inline-block}
</style></head><body><main>
<h1>Вага сторінок і зображень</h1>
<p class="sub">${esc(host)} · перевірено ${pageStats.length / 2} сторінок на телефоні й комп'ютері · ${esc(date)}</p>
<div class="cards">
 <div class="card"><div class="n">${avg('total', 'desktop')} КБ</div><div class="l">середня сторінка на комп'ютері (${avg('total', 'mobile')} КБ на телефоні)</div></div>
 <div class="card"><div class="n">${avg('img', 'desktop')} КБ</div><div class="l">з них картинки</div></div>
 <div class="card"><div class="n">${avg('js', 'desktop')} КБ</div><div class="l">з них скрипти (сторонні: ${avg('thirdJs', 'desktop')} КБ)</div></div>
 <div class="card"><div class="n">${bad.length}</div><div class="l">картинок варто замінити (≈${Math.round(saveKB)} КБ економії)</div></div>
</div>

<h2>З чого складається вага сторінок</h2>
<p class="leg"><span><b style="background:#2e9e5b"></b>Картинки</span><span><b style="background:#d9822b"></b>Скрипти</span><span><b style="background:#5b7bd6"></b>CSS</span><span><b style="background:#9b6bd6"></b>Шрифти</span><span><b style="background:#aab"></b>Інше</span></p>
<div class="tw"><table><thead><tr><th>Сторінка</th><th>Пристрій</th><th>Всього</th><th>Картинки</th><th>Скрипти</th><th>Сторонні сервіси</th><th>Запитів</th><th>Склад</th></tr></thead><tbody>
${pageStats.sort((a, b) => b.total - a.total).map((p) => `<tr><td><a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(short(p.url))}</a></td><td>${p.mode === 'mobile' ? 'телефон' : 'ПК'}</td><td><b>${p.total}</b> КБ</td><td>${p.img}</td><td>${p.js}</td><td>${p.third}</td><td>${p.requests}</td><td>${bar(p)}</td></tr>`).join('')}
</tbody></table></div>

<h2>Сторонні сервіси: що вантажиться разом із кожною сторінкою</h2>
<p class="note">Це скрипти чужих сервісів, вставлені на сайт. Їх потрібно завантажити й виконати на кожній сторінці, саме вони найбільше гальмують телефон.</p>
<div class="tw"><table><thead><tr><th>Сервіс</th><th>На сторінку</th><th>Запитів на сторінку</th><th>Домени</th></tr></thead><tbody>
${third.slice(0, 12).map((t) => `<tr><td>${esc(t.name)}</td><td><b>${t.kbPerPage}</b> КБ</td><td>${t.reqPerPage}</td><td class="mut">${esc(t.domains.slice(0, 4).join(', '))}</td></tr>`).join('')}
</tbody></table></div>

<h2>Картинки, які варто замінити</h2>
<p class="note">Шукайте в адмінці за назвою товару чи банера (колонка «Що це»). Правила: фото товару ≤ 1200 px по ширшій стороні, банер ≤ 1920 px, формат WebP або JPG з якістю 75–80%, вага до 150 КБ.</p>
<div class="tw"><table><thead><tr><th></th><th>Що це</th><th>Вага</th><th>Розмір</th><th>Проблема</th><th>Де використовується</th></tr></thead><tbody>
${bad.length ? bad.slice(0, 150).map((i) => `<tr><td><a href="${esc(i.url)}" target="_blank" rel="noopener"><img class="t" loading="lazy" src="${esc(i.url)}" alt=""></a></td>
<td>${esc(i.alt || '(без опису)')}<div class="mut">${esc(short(i.url))}</div></td><td><b>${i.kb}</b> КБ</td><td>${i.nw ? `${i.nw}×${i.nh}` : '—'}${i.maxShown ? `<div class="mut">показ ${i.maxShown}px</div>` : ''}</td>
<td class="iss">${i.issues.map(esc).join('<br>')}</td><td class="mut">${i.pages.slice(0, 3).map((u) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(short(u))}</a>`).join('<br>')}${i.pages.length > 3 ? `<br>+ ще ${i.pages.length - 3}` : ''}</td></tr>`).join('') : '<tr><td colspan="6">Проблемних картинок не знайдено.</td></tr>'}
</tbody></table></div>

<h2>20 найважчих картинок загалом</h2>
<div class="tw"><table><thead><tr><th></th><th>Що це</th><th>Вага</th><th>Формат</th><th>Сторінок</th></tr></thead><tbody>
${list.slice(0, 20).map((i) => `<tr><td><img class="t" loading="lazy" src="${esc(i.url)}" alt=""></td><td>${esc(i.alt || '(без опису)')}<div class="mut">${esc(i.own ? short(i.url) : new URL(i.url).hostname)}</div></td><td><b>${i.kb}</b> КБ</td><td>${esc(i.mime.split('/')[1] || '')}</td><td>${i.pages.length}</td></tr>`).join('')}
</tbody></table></div>
</main></body></html>`;
}

(async () => {
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const pages = [];
  let cookies = [];
  for (const mode of ['desktop', 'mobile']) {
    // serviceWorkers: 'block' — інакше мобільна версія віддає файли з власного кешу сайту,
    // і ми б не побачили, скільки важить перше відвідування.
    const base = { locale: 'uk-UA', serviceWorkers: 'block' };
    const ctx = await browser.newContext(mode === 'mobile' ? { ...devices['Pixel 7'], ...base } : { viewport: { width: 1440, height: 900 }, ...base });
    if (cookies.length) await ctx.addCookies(cookies);
    // пройти JS-перевірку сайту
    const warm = await ctx.newPage();
    await warm.goto(SITE, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
    await warm.waitForTimeout(6000); await warm.close();
    cookies = await ctx.cookies();
    const list = pages.length ? [...new Set(pages.map((p) => p.url))] : await pickPages(ctx);
    for (const [n, u] of list.entries()) {
      console.log(`[${mode}] ${n + 1}/${list.length} ${u}`);
      pages.push(await auditPage(ctx, u, mode));
      await sleep(800);
    }
    await ctx.close();
  }
  await browser.close();
  fs.mkdirSync(OUT, { recursive: true });
  const data = analyze(pages);
  const file = path.join(OUT, 'images.html');
  fs.writeFileSync(file, report(data, new Date().toLocaleString('uk-UA', { dateStyle: 'long', timeStyle: 'short' })));
  console.log(`\nЗвіт: ${file}`);
})().catch((e) => { console.error(e); process.exit(1); });
