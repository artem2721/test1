// Збір даних з одного сайту через справжній браузер (Chromium/Playwright).
// Браузер потрібен, бо багато магазинів (зокрема himagrosem.com.ua) показують
// ботам JS-перевірку, і простий HTTP-запит отримує порожню сторінку.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── robots.txt ───────────────────────────────────────────────────────
function parseRobots(txt) {
  const rules = []; const sitemaps = [];
  let applies = false; let lastWasUA = false;
  for (const raw of (txt || '').split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const key = m[1].toLowerCase(); const val = m[2].trim();
    if (key === 'sitemap') { sitemaps.push(val); continue; }
    if (key === 'user-agent') {
      if (!lastWasUA) applies = false;
      if (val === '*') applies = true;
      lastWasUA = true; continue;
    }
    lastWasUA = false;
    if (!applies) continue;
    if (key === 'disallow' && val) rules.push({ allow: false, path: val });
    if (key === 'allow' && val) rules.push({ allow: true, path: val });
  }
  return { rules, sitemaps };
}

function robotsAllows(robots, url) {
  if (!robots) return true;
  const u = new URL(url); const path = u.pathname + u.search;
  let best = null;
  for (const r of robots.rules) {
    const re = new RegExp('^' + r.path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$'));
    if (re.test(path) && (!best || r.path.length > best.path.length)) best = r;
  }
  return !best || best.allow;
}

// ── Відкрити сторінку, пройти JS-перевірку, зібрати мережеві запити ───
async function openPage(page, url, opts) {
  const reqs = []; let bytes = 0;
  const onResp = (resp) => {
    reqs.push(resp.url());
    const len = Number(resp.headers()['content-length'] || 0);
    if (len) bytes += len;
  };
  page.on('response', onResp);
  const t0 = Date.now();
  let status = null;
  try {
    const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: opts.pageTimeoutMs });
    status = resp ? resp.status() : null;
    await page.waitForLoadState('networkidle', { timeout: 12000 }).catch(() => {});
    // Сторінка-«заглушка» з JS-перевіркою сама перезавантажується — чекаємо.
    for (let i = 0; i < 6; i++) {
      const len = await page.evaluate(() => (document.body ? document.body.innerText.length : 0)).catch(() => 0);
      if (len > 300) break;
      await sleep(2000);
      await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
    }
  } finally {
    page.off('response', onResp);
  }
  const loadMs = Date.now() - t0;
  // Час рахуємо з даних самого браузера (Navigation Timing + LCP), а не секундоміром:
  // секундомір враховував би JS-перевірку від ботів і очікування фонових скриптів,
  // яких реальний відвідувач не чекає.
  const timing = await page.evaluate(() => new Promise((res) => {
    const n = performance.getEntriesByType('navigation')[0];
    if (!n) return res(null);
    let lcp = null;
    try {
      new PerformanceObserver((l) => { const e = l.getEntries(); lcp = Math.round(e[e.length - 1].startTime); })
        .observe({ type: 'largest-contentful-paint', buffered: true });
    } catch { /* старий браузер */ }
    setTimeout(() => res({ ttfb: Math.round(n.responseStart), dcl: Math.round(n.domContentLoadedEventEnd), load: Math.round(n.loadEventEnd), lcp }), 500);
  })).catch(() => null);
  return { status, reqs, bytes, loadMs, timing, finalUrl: page.url() };
}

// ── Витягнути все потрібне з відкритої сторінки ──────────────────────
async function extractPage(page) {
  return page.evaluate(() => {
    const abs = (h) => { try { return new URL(h, location.href).href; } catch { return null; } };
    const meta = (sel) => { const e = document.querySelector(sel); return e ? e.getAttribute('content') : null; };
    const text = (document.body ? document.body.innerText : '').slice(0, 300000);
    const html = document.documentElement.outerHTML.slice(0, 2000000);
    const links = [...document.querySelectorAll('a[href]')].map((a) => abs(a.getAttribute('href'))).filter(Boolean);
    const jsonLd = [...document.querySelectorAll('script[type="application/ld+json"]')].map((s) => s.textContent);
    const phones = new Set();
    document.querySelectorAll('a[href^="tel:"]').forEach((a) => phones.add(a.getAttribute('href').replace(/[^\d+]/g, '')));
    (text.match(/(?:\+?38)?[\s(-]*0\d{2}[\s)-]*\d{3}[\s-]*\d{2}[\s-]*\d{2}/g) || []).forEach((p) => phones.add(p.replace(/[^\d+]/g, '')));
    const emails = [...new Set((text + ' ' + links.join(' ')).match(/[\w.+-]+@[\w-]+\.[\w.]+/g) || [])].slice(0, 5);

    // Форма пошуку
    let searchForm = null;
    const inp = document.querySelector('input[type="search"], input[name="search"], input[name="q"], input[name="s"], input[name="query"], input[name="keyword"], input[name="text"]');
    if (inp) {
      const form = inp.closest('form');
      const hidden = {};
      if (form) form.querySelectorAll('input[type="hidden"]').forEach((h) => { if (h.name) hidden[h.name] = h.value; });
      searchForm = {
        action: form ? abs(form.getAttribute('action') || location.href) : null,
        method: form ? (form.getAttribute('method') || 'get').toLowerCase() : 'get',
        name: inp.getAttribute('name'), hidden,
      };
    }
    return {
      title: document.title || '',
      description: meta('meta[name="description"]') || '',
      h1: [...document.querySelectorAll('h1')].map((h) => h.innerText.trim()).filter(Boolean).slice(0, 5),
      lang: document.documentElement.lang || '',
      canonical: (document.querySelector('link[rel="canonical"]') || {}).href || '',
      hreflangs: [...document.querySelectorAll('link[rel="alternate"][hreflang]')].map((l) => l.hreflang),
      og: { title: meta('meta[property="og:title"]'), image: meta('meta[property="og:image"]') },
      viewport: !!document.querySelector('meta[name="viewport"]'),
      jsonLd, links, phones: [...phones].filter((p) => p.replace(/\D/g, '').length >= 10).slice(0, 8), emails,
      searchForm, text, html,
      wordCount: text.split(/\s+/).filter(Boolean).length,
      imgCount: document.images.length,
    };
  });
}

function jsonLdTypes(blocks) {
  const types = new Set();
  const walk = (o) => {
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o)) return o.forEach(walk);
    if (o['@type']) [].concat(o['@type']).forEach((t) => types.add(String(t)));
    Object.values(o).forEach(walk);
  };
  for (const b of blocks) { try { walk(JSON.parse(b)); } catch { /* битий JSON-LD */ } }
  return [...types];
}

// ── Sitemap ──────────────────────────────────────────────────────────
async function readSitemaps(ctx, startUrls, opts) {
  const seen = new Set(); const queue = [...startUrls]; const urls = []; let files = 0;
  while (queue.length && files < opts.maxSitemapFiles) {
    const sm = queue.shift();
    if (seen.has(sm)) continue; seen.add(sm); files++;
    let body = '';
    try {
      const r = await ctx.request.get(sm, { timeout: 30000 });
      if (!r.ok()) continue;
      body = await r.text();
    } catch { continue; }
    const locs = [...body.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]]+?)\s*(?:\]\]>)?\s*<\/loc>(?:[\s\S]*?<lastmod>\s*([^<]+)<\/lastmod>)?/g)];
    if (/<sitemapindex/i.test(body)) locs.forEach((m) => queue.push(m[1]));
    else locs.forEach((m) => urls.push({ loc: m[1], lastmod: m[2] || null }));
    await sleep(300);
  }
  const now = Date.now(); const DAY = 86400000;
  const fresh30 = urls.filter((u) => u.lastmod && now - Date.parse(u.lastmod) < 30 * DAY).length;
  const sections = {};
  for (const u of urls) {
    try {
      const seg = new URL(u.loc).pathname.split('/').filter(Boolean).filter((s) => !/^(ua|uk|ru|en)$/.test(s))[0] || '/';
      const key = /\.(html?|php)$/.test(seg) || seg.length > 40 ? '(сторінки в корені)' : seg;
      sections[key] = (sections[key] || 0) + 1;
    } catch { /* */ }
  }
  const topSections = Object.entries(sections).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const blogUrls = urls.filter((u) => /\/(blog|news|novyny|novini|statti|stati|articles?|poradi)\//i.test(u.loc)).length;
  const truncated = queue.length > 0;
  // urlList не зберігається у знімок (див. analyzeSite) — лише для пошуку товарів
  return { total: urls.length, fresh30, blogUrls, topSections, filesRead: files, truncated, urlList: urls.map((u) => u.loc) };
}

// ── Пошук товару й ціни ──────────────────────────────────────────────
const norm = (s) => (s || '').toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function matchScore(query, text) {
  const q = norm(query).split(' ').filter(Boolean); const t = ' ' + norm(text) + ' ';
  if (!q.length) return 0;
  // кожне слово запиту має стояти на початку слова в назві («тор» ≠ «біоактиватори»)
  if (!q.every((tok) => t.includes(' ' + tok))) return 0;
  let s = 10;
  if (/насін|семен/.test(t)) s += 2;
  s -= Math.min(5, norm(text).length / 60);
  return s;
}

// Грубий «скелет» слова латиницею, щоб «Хайсан» збігся і з khaisan, і з hajsan, і з haysan.
const UK = { а: 'a', б: 'b', в: 'v', г: 'h', ґ: 'g', д: 'd', е: 'e', є: 'e', ж: 'zh', з: 'z', и: 'i', і: 'i', ї: 'i', й: 'i', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sh', ь: '', ю: 'u', я: 'a', ы: 'i', э: 'e', ъ: '' };
function skeleton(s) {
  return norm(s).split('').map((c) => (UK[c] !== undefined ? UK[c] : c)).join('')
    .replace(/kh/g, 'h').replace(/g/g, 'h').replace(/ts|tz/g, 'c').replace(/[yj]/g, 'i').replace(/ia|ya/g, 'a').replace(/iu|yu/g, 'u')
    .replace(/w/g, 'v').replace(/(.)\1+/g, '$1');
}

// Резервний пошук: товар за адресою сторінки в sitemap (без пошукової форми сайту)
function findInSitemap(urlList, query) {
  const q = skeleton(query).split(' ').filter(Boolean);
  if (!q.length || !urlList || !urlList.length) return [];
  const hits = [];
  for (const u of urlList) {
    let slug; try { slug = decodeURIComponent(new URL(u).pathname); } catch { continue; }
    const t = ' ' + skeleton(slug.replace(/[\/_.-]+/g, ' ')) + ' ';
    if (q.every((tok) => (/^\d+$/.test(tok) ? new RegExp(`(^|[^\\d])${tok}([^\\d]|$)`).test(t) : t.includes(' ' + tok)))) {
      let sc = 10 - Math.min(5, slug.length / 40);
      if (/nasin|semen|soniash|sonash|podsoln|sunflower/.test(t)) sc += 2;
      hits.push({ url: u, sc });
    }
  }
  return hits.sort((a, b) => b.sc - a.sc).slice(0, 3);
}

function searchUrlCandidates(site, home) {
  const base = new URL(home.finalUrl || site.url);
  const out = [];
  if (site.searchUrl) out.push(site.searchUrl);
  const f = home.page.searchForm;
  if (f && f.action && f.method === 'get' && f.name) {
    const u = new URL(f.action);
    for (const [k, v] of Object.entries(f.hidden || {})) u.searchParams.set(k, v);
    u.searchParams.set(f.name, '__Q__');
    out.push(u.href.replace('__Q__', '{q}'));
  }
  out.push(`${base.origin}/index.php?route=product/search&search={q}`);
  out.push(`${base.origin}/site_search?search_term={q}`); // сайти на Prom.ua
  out.push(`${base.origin}/search?q={q}`);
  out.push(`${base.origin}/search/?search={q}`);
  out.push(`${base.origin}/?s={q}&post_type=product`);
  return [...new Set(out)];
}

async function extractPrice(page) {
  return page.evaluate(() => {
    const num = (s) => {
      if (s == null) return null;
      const m = String(s).replace(/ /g, ' ').match(/(\d[\d\s]*(?:[.,]\d{1,2})?)/);
      if (!m) return null;
      const v = parseFloat(m[1].replace(/\s/g, '').replace(',', '.'));
      return isFinite(v) && v > 0 ? v : null;
    };
    const out = { name: (document.querySelector('h1') || {}).innerText || document.title, price: null, source: null, availability: null, hasProductSchema: false };
    // 1) JSON-LD Product
    for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const stack = [JSON.parse(s.textContent)];
        while (stack.length) {
          const o = stack.pop();
          if (!o || typeof o !== 'object') continue;
          if (Array.isArray(o)) { stack.push(...o); continue; }
          const t = [].concat(o['@type'] || []).join(',');
          if (/Product/i.test(t)) {
            out.hasProductSchema = true;
            const offers = [].concat(o.offers || []);
            for (const of of offers) {
              const p = num(of.price ?? of.lowPrice);
              if (p && !out.price) { out.price = p; out.source = 'JSON-LD'; out.availability = of.availability ? String(of.availability).split('/').pop() : null; }
            }
          }
          if (o['@graph']) stack.push(o['@graph']);
        }
      } catch { /* */ }
    }
    // розмітка Product у форматі microdata (Horoshop, OpenCart) — Google теж її читає
    if (document.querySelector('[itemtype*="schema.org/Product" i]')) out.hasProductSchema = true;
    // 2) мета-теги / мікророзмітка
    if (!out.price) {
      const m = document.querySelector('meta[property="product:price:amount"], meta[itemprop="price"], [itemprop="price"]');
      if (m) { const p = num(m.getAttribute('content') || m.textContent); if (p) { out.price = p; out.source = 'мікророзмітка'; } }
    }
    // 3) перший видимий елемент з «price» у класі (не стара ціна)
    if (!out.price) {
      const els = [...document.querySelectorAll('[class*="price" i], [id*="price" i]')]
        .filter((e) => e.offsetParent !== null && !/old|was|regular|cross|strike|before|prev/i.test(e.className + ' ' + e.id) && !e.closest('del, s, strike'));
      for (const e of els) {
        if (!/\d/.test(e.innerText) || e.innerText.length > 60) continue;
        const p = num(e.innerText);
        if (p) { out.price = p; out.source = 'текст сторінки'; break; }
      }
    }
    const body = document.body.innerText;
    if (!out.availability) {
      if (/немає в наявності|нет в наличии|закінчився|out of stock/i.test(body)) out.availability = 'немає';
      else if (/під замовлення|под заказ|очікується/i.test(body)) out.availability = 'під замовлення';
      else if (/в наявності|є в наявності|в наличии/i.test(body)) out.availability = 'в наявності';
    }
    return out;
  });
}

async function openProduct(page, url, searchUrl, item, opts) {
  await openPage(page, url, opts);
  await sleep(opts.delayMs);
  const pr = await extractPrice(page);
  // Перевірка, що відкрилась саме потрібна сторінка: назва має містити запит
  if (!matchScore(item.query, pr.name) && !findInSitemap([page.url()], item.query).length) return null;
  return { found: true, url: page.url(), searchUrl, ...pr };
}

async function findProduct(page, site, home, item, robots, opts, log, sitemapUrls) {
  // 0) посилання, яке ви вказали вручну в config.json → competitors[].products
  const manual = site.products && site.products[item.name];
  if (manual) {
    try {
      await openPage(page, manual, opts); await sleep(opts.delayMs);
      return { found: true, url: page.url(), searchUrl: 'вручну', ...(await extractPrice(page)) };
    } catch (e) { log(`    помилка (${manual}): ${e.message.split('\n')[0]}`); }
  }
  // 1) sitemap — нічого не навантажує й не залежить від пошукової форми
  for (const hit of findInSitemap(sitemapUrls, item.query)) {
    if (opts.respectRobotsTxt && !robotsAllows(robots, hit.url)) continue;
    try {
      const r = await openProduct(page, hit.url, 'sitemap', item, opts);
      if (r) return r;
    } catch (e) { log(`    помилка (${hit.url}): ${e.message.split('\n')[0]}`); }
  }
  // 2) пошук по сайту
  const cands = searchUrlCandidates(site, home);
  for (const tpl of cands) {
    const url = tpl.replace('{q}', encodeURIComponent(item.query));
    if (opts.respectRobotsTxt && !robotsAllows(robots, url)) { log(`    robots.txt забороняє ${url}`); continue; }
    try {
      await openPage(page, url, opts);
      await sleep(opts.delayMs);
      const origin = new URL(site.url).hostname.replace(/^www\./, '');
      const anchors = await page.evaluate(() => [...document.querySelectorAll('a[href]')].map((a) => {
        const card = a.closest('[class*="product" i], [class*="item" i], li, article') || a;
        return { href: a.href, text: (a.innerText || a.title || '').trim(), card: (card.innerText || '').slice(0, 200) };
      }));
      let best = null;
      for (const a of anchors) {
        let host; try { host = new URL(a.href).hostname.replace(/^www\./, ''); } catch { continue; }
        if (host !== origin || /search|route=product\/search|[?&](q|s)=|#|\/(cart|compare|wishlist|login)/i.test(a.href)) continue;
        if (!a.text) continue;
        const sc = matchScore(item.query, a.text);
        if (sc > 0 && (!best || sc > best.sc)) best = { ...a, sc };
      }
      if (!best) continue;
      const r = await openProduct(page, best.href, url, item, opts);
      if (r) return r;
    } catch (e) {
      log(`    помилка пошуку (${url}): ${e.message.split('\n')[0]}`);
    }
  }
  return { found: false };
}

// ── Повний аналіз сайту ──────────────────────────────────────────────
async function analyzeSite(browser, site, watchlist, opts, log) {
  const ctx = await browser.newContext({
    locale: 'uk-UA',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
    viewport: { width: 1366, height: 900 },
  });
  const page = await ctx.newPage();
  const result = { name: site.name, url: site.url, ok: false, errors: [] };
  try {
    log(`→ ${site.name}: головна сторінка`);
    const nav = await openPage(page, site.url, opts);
    const pg = await extractPage(page);
    const home = { ...nav, page: pg };
    result.ok = pg.text.length > 200;
    if (!result.ok) result.errors.push('Сторінка майже порожня: можливо, сайт блокує роботів');

    let robots = null;
    try {
      const r = await ctx.request.get(new URL('/robots.txt', site.url).href, { timeout: 20000 });
      if (r.ok()) robots = parseRobots(await r.text());
    } catch { /* */ }

    log(`  sitemap…`);
    const smStart = [...new Set([...(robots ? robots.sitemaps : []), new URL('/sitemap.xml', site.url).href])];
    const sitemap = await readSitemaps(ctx, smStart, opts);

    const prices = {};
    let productSchemaSeen = jsonLdTypes(pg.jsonLd).some((t) => /Product/i.test(t));
    for (const item of watchlist) {
      log(`  ціна: ${item.name}`);
      const r = await findProduct(page, site, home, item, robots, opts, log, sitemap.urlList);
      prices[item.name] = r;
      if (r.hasProductSchema) productSchemaSeen = true;
    }

    const { detectFeatures, detectCms } = require('./features');
    const reqsJoined = nav.reqs.join('\n');
    const featInput = {
      html: pg.html, text: pg.text, reqs: reqsJoined, links: pg.links.join('\n'),
      jsonLdTypes: jsonLdTypes(pg.jsonLd), hreflangs: pg.hreflangs, og: pg.og,
      searchForm: pg.searchForm, productSchemaSeen,
    };
    const socials = [...new Set(pg.links.filter((l) => /(instagram|facebook|tiktok|youtube|youtu\.be|t\.me|telegram|viber|linkedin)\./i.test(l) && !/sharer|share\?|plugins|dialog/i.test(l)))].slice(0, 12);

    delete sitemap.urlList;
    Object.assign(result, {
      finalUrl: nav.finalUrl, status: nav.status,
      seo: {
        title: pg.title, titleLen: pg.title.length, description: pg.description, descLen: pg.description.length,
        h1: pg.h1, lang: pg.lang, hreflangs: pg.hreflangs, canonical: pg.canonical, viewport: pg.viewport,
        jsonLdTypes: featInput.jsonLdTypes, wordCount: pg.wordCount, imgCount: pg.imgCount,
      },
      perf: { loadMs: nav.loadMs, timing: nav.timing, requests: nav.reqs.length, kb: Math.round(nav.bytes / 1024) },
      contacts: { phones: pg.phones, emails: pg.emails, socials },
      cms: detectCms(pg.html, reqsJoined),
      features: detectFeatures(featInput),
      sitemap, robotsFound: !!robots, prices,
    });
  } catch (e) {
    result.errors.push(e.message.split('\n')[0]);
  } finally {
    await ctx.close();
  }
  return result;
}

module.exports = { analyzeSite, parseRobots, robotsAllows, matchScore };
