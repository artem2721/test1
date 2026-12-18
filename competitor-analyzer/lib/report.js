// Побудова HTML-звіту з результатів аналізу.
const { FEATURES, GROUPS } = require('./features');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => (n == null ? '—' : Math.round(n).toLocaleString('uk-UA').replace(/,/g, ' '));
const domain = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };

function featureScore(r) {
  if (!r.features) return 0;
  const vals = Object.values(r.features);
  return Math.round((vals.filter(Boolean).length / vals.length) * 100);
}

// Що є в конкурентів, але нема у вас
function gaps(mine, comps) {
  if (!mine.features) return [];
  return FEATURES
    .filter((f) => !mine.features[f.id])
    .map((f) => ({ f, who: comps.filter((c) => c.features && c.features[f.id]).map((c) => c.name) }))
    .filter((g) => g.who.length)
    .sort((a, b) => b.who.length - a.who.length);
}

function strengths(mine, comps) {
  if (!mine.features) return [];
  const ok = comps.filter((c) => c.features);
  return FEATURES.filter((f) => mine.features[f.id] && ok.length && ok.filter((c) => c.features[f.id]).length <= Math.floor(ok.length / 2));
}

function diffSnapshots(prev, cur) {
  if (!prev) return null;
  const out = [];
  const byName = Object.fromEntries((prev.results || []).map((r) => [r.name, r]));
  for (const r of cur.results) {
    const p = byName[r.name];
    if (!p) { out.push(`<b>${esc(r.name)}</b>: новий сайт у списку`); continue; }
    for (const [item, pr] of Object.entries(r.prices || {})) {
      const old = p.prices && p.prices[item];
      if (pr.found && old && old.found && pr.price && old.price && pr.price !== old.price) {
        const d = ((pr.price - old.price) / old.price) * 100;
        out.push(`<b>${esc(r.name)}</b>: ${esc(item)}: ціна ${fmt(old.price)} → ${fmt(pr.price)} грн (<span class="${d > 0 ? 'up' : 'down'}">${d > 0 ? '+' : ''}${d.toFixed(1)}%</span>)`);
      }
      if (pr.found && old && !old.found) out.push(`<b>${esc(r.name)}</b>: з'явився товар «${esc(item)}»`);
      if (!pr.found && old && old.found) out.push(`<b>${esc(r.name)}</b>: зник товар «${esc(item)}» (або змінилась назва)`);
    }
    for (const f of FEATURES) {
      const a = p.features && p.features[f.id]; const b = r.features && r.features[f.id];
      if (p.features && r.features && a !== b) out.push(`<b>${esc(r.name)}</b>: ${b ? 'додав' : 'прибрав'} «${esc(f.label)}»`);
    }
    if (p.sitemap && r.sitemap && p.sitemap.total && r.sitemap.total !== p.sitemap.total) {
      const d = r.sitemap.total - p.sitemap.total;
      out.push(`<b>${esc(r.name)}</b>: сторінок у sitemap ${fmt(p.sitemap.total)} → ${fmt(r.sitemap.total)} (${d > 0 ? '+' : ''}${d})`);
    }
  }
  return { date: prev.date, items: out };
}

function priceTable(results, watchlist) {
  const mine = results[0];
  let rows = '';
  for (const item of watchlist) {
    const cells = results.map((r) => (r.prices && r.prices[item.name]) || { found: false });
    const found = cells.filter((c) => c.found && c.price).map((c) => c.price);
    const min = found.length ? Math.min(...found) : null;
    const minComp = (() => { const v = cells.slice(1).filter((c) => c.found && c.price).map((c) => c.price); return v.length ? Math.min(...v) : null; })();
    let tds = cells.map((c, i) => {
      if (!c.found) return `<td class="muted">не знайдено</td>`;
      if (!c.price) return `<td><a href="${esc(c.url)}" target="_blank" rel="noopener">є, без ціни</a></td>`;
      const cls = c.price === min && found.length > 1 ? 'best' : '';
      const AV = { InStock: 'в наявності', BackOrder: 'під замовлення', PreOrder: 'передзамовлення', OutOfStock: 'немає', LimitedAvailability: 'мало' };
      const av = c.availability ? `<div class="av">${esc(AV[c.availability] || c.availability)}</div>` : '';
      return `<td class="${cls}"><a href="${esc(c.url)}" target="_blank" rel="noopener" title="${esc(c.name)}">${fmt(c.price)} грн</a>${av}</td>`;
    }).join('');
    const mp = cells[0].found && cells[0].price;
    let verdict = '<td class="muted">—</td>';
    if (mp && minComp) {
      const d = ((mp - minComp) / minComp) * 100;
      verdict = Math.abs(d) < 1 ? '<td>на рівні</td>'
        : d > 0 ? `<td class="up">дорожче на ${d.toFixed(1)}%</td>` : `<td class="down">дешевше на ${(-d).toFixed(1)}%</td>`;
    }
    rows += `<tr><th>${esc(item.name)}</th>${tds}${verdict}</tr>`;
  }
  return `<div class="tw"><table><thead><tr><th>Товар</th>${results.map((r, i) => `<th>${esc(r.name)}${i === 0 ? ' <span class="you">ви</span>' : ''}</th>`).join('')}<th>Ваша ціна проти найдешевшого конкурента</th></tr></thead><tbody>${rows}</tbody></table></div>
  <p class="note">Ціни взято з відкритих сторінок товарів. Перевіряйте фасовку (мішок/п.о.), рік урожаю і протруйник: назви збігаються, але комплектація може бути різною.</p>`;
}

function featureMatrix(results) {
  let html = '';
  for (const g of GROUPS) {
    const fs = FEATURES.filter((f) => f.group === g);
    html += `<tr class="grp"><th colspan="${results.length + 1}">${esc(g)}</th></tr>`;
    for (const f of fs) {
      html += `<tr><th>${esc(f.label)}</th>${results.map((r) => !r.features ? '<td class="muted">?</td>' : r.features[f.id] ? '<td class="yes">✓</td>' : '<td class="no">—</td>').join('')}</tr>`;
    }
  }
  return `<div class="tw"><table class="mx"><thead><tr><th></th>${results.map((r, i) => `<th>${esc(r.name)}${i === 0 ? ' <span class="you">ви</span>' : ''}</th>`).join('')}</tr></thead><tbody>${html}
  <tr class="grp"><th>Разом ознак</th>${results.map((r) => `<td><b>${featureScore(r)}%</b></td>`).join('')}</tr></tbody></table></div>`;
}

function techTable(results) {
  const row = (label, fn) => `<tr><th>${label}</th>${results.map((r) => `<td>${r.ok || r.seo ? fn(r) : '<span class="muted">—</span>'}</td>`).join('')}</tr>`;
  const warnLen = (n, lo, hi) => `<span class="${n < lo || n > hi ? 'warn' : ''}">${n}</span>`;
  return `<div class="tw"><table><thead><tr><th></th>${results.map((r) => `<th>${esc(r.name)}</th>`).join('')}</tr></thead><tbody>
  ${row('Title (довжина)', (r) => `<div class="clip" title="${esc(r.seo.title)}">${esc(r.seo.title)}</div>${warnLen(r.seo.titleLen, 30, 70)} симв.`)}
  ${row('Meta description', (r) => (r.seo.descLen ? `<div class="clip" title="${esc(r.seo.description)}">${esc(r.seo.description)}</div>${warnLen(r.seo.descLen, 70, 170)} симв.` : '<span class="warn">відсутній</span>'))}
  ${row('H1 на головній', (r) => (r.seo.h1.length ? esc(r.seo.h1[0]).slice(0, 80) : '<span class="warn">немає</span>'))}
  ${row('Платформа сайту', (r) => esc(r.cms.join(', ') || 'не визначено'))}
  ${row('Сторінок у sitemap', (r) => (r.sitemap.total ? fmt(r.sitemap.total) + (r.sitemap.truncated ? '+' : '') : '<span class="warn">sitemap не знайдено</span>'))}
  ${row('Оновлено за 30 днів', (r) => fmt(r.sitemap.fresh30))}
  ${row('Статей у блозі (sitemap)', (r) => fmt(r.sitemap.blogUrls))}
  ${row('Найбільші розділи', (r) => r.sitemap.topSections.slice(0, 4).map(([k, v]) => `${esc(k)}: ${v}`).join('<br>') || '—')}
  ${row('Головний блок видно через (LCP)', (r) => { const v = r.perf.timing && r.perf.timing.lcp; return v ? `<span class="${v > 2500 ? 'warn' : ''}">${(v / 1000).toFixed(1)} с</span>` : '—'; })}
  ${row('Повне завантаження', (r) => { const v = r.perf.timing && r.perf.timing.load; return v ? `${(v / 1000).toFixed(1)} с` : '—'; })}
  ${row('Запитів / вага', (r) => `${r.perf.requests} / ${r.perf.kb ? fmt(r.perf.kb) + ' КБ' : '?'}`)}
  ${row('Слів на головній', (r) => fmt(r.seo.wordCount))}
  ${row('Мови (hreflang)', (r) => esc(r.seo.hreflangs.join(', ') || r.seo.lang || '—'))}
  ${row('Телефонів на сайті', (r) => r.contacts.phones.length)}
  ${row('Соцмережі', (r) => r.contacts.socials.map((s) => `<a href="${esc(s)}" target="_blank" rel="noopener">${esc(domain(s).split('.')[0])}</a>`).join(', ') || '—')}
  </tbody></table></div>`;
}

function intelLinks(results) {
  return `<div class="tw"><table><thead><tr><th>Сайт</th><th>Реклама в Facebook/Instagram</th><th>Реклама в Google</th><th>Трафік</th><th>Сторінки в Google</th></tr></thead><tbody>${results.slice(1).map((r) => {
    const d = domain(r.url);
    return `<tr><th>${esc(r.name)}</th>
      <td><a target="_blank" rel="noopener" href="https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=UA&q=${encodeURIComponent(d)}&search_type=keyword_unordered">Meta Ad Library</a></td>
      <td><a target="_blank" rel="noopener" href="https://adstransparency.google.com/?region=UA&domain=${encodeURIComponent(d)}">Ads Transparency</a></td>
      <td><a target="_blank" rel="noopener" href="https://www.similarweb.com/website/${encodeURIComponent(d)}/">Similarweb</a></td>
      <td><a target="_blank" rel="noopener" href="https://www.google.com/search?q=site%3A${encodeURIComponent(d)}">site:${esc(d)}</a></td></tr>`;
  }).join('')}</tbody></table></div>
  <p class="note">За цими посиланнями видно діючу рекламу конкурента: тексти, картинки, відео й скільки часу оголошення крутиться. Якщо оголошення працює місяцями, значить воно окупається, і саме такі варто брати за зразок для своїх.</p>`;
}

function buildReport(snapshot, prev) {
  const { results, watchlist, date } = snapshot;
  const mine = results[0]; const comps = results.slice(1);
  const g = gaps(mine, comps); const st = strengths(mine, comps);
  const diff = diffSnapshots(prev, snapshot);

  // Ціновий підсумок
  let cheaper = 0, pricier = 0, compared = 0;
  for (const it of watchlist) {
    const m = mine.prices && mine.prices[it.name];
    const cp = comps.map((c) => c.prices && c.prices[it.name]).filter((p) => p && p.found && p.price).map((p) => p.price);
    if (m && m.found && m.price && cp.length) { compared++; const mn = Math.min(...cp); if (m.price < mn * 0.99) cheaper++; else if (m.price > mn * 1.01) pricier++; }
  }

  const errors = results.filter((r) => r.errors && r.errors.length);

  return `<!doctype html><html lang="uk"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Аналіз конкурентів</title>
<style>
:root{--bg:#f6f7f5;--card:#fff;--fg:#1d2a21;--mut:#6b776f;--line:#e3e7e3;--acc:#1f9d55;--accbg:#e6f5ec;--bad:#c0392b;--badbg:#fbeaea;--warn:#b7791f}
@media (prefers-color-scheme:dark){:root{--bg:#131715;--card:#1b211e;--fg:#e6ece8;--mut:#93a097;--line:#2c3530;--acc:#3ccf7a;--accbg:#1d3628;--bad:#ff7b6e;--badbg:#3a2220;--warn:#e7b450}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
main{max-width:1200px;margin:0 auto;padding:24px 16px 64px}h1{font-size:26px;margin:0 0 4px}h2{font-size:19px;margin:36px 0 12px}
.sub{color:var(--mut);margin:0 0 20px}.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px 16px}.card .n{font-size:28px;font-weight:700}.card .l{color:var(--mut);font-size:13px}
.tw{overflow-x:auto;background:var(--card);border:1px solid var(--line);border-radius:12px}
table{border-collapse:collapse;width:100%;font-size:14px}th,td{padding:8px 10px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
thead th{position:sticky;top:0;background:var(--card);font-weight:600}tbody th{font-weight:500;min-width:180px}
.mx td{text-align:center}.yes{color:var(--acc);font-weight:700}.no{color:var(--mut)}.muted{color:var(--mut)}
.best{background:var(--accbg);font-weight:600}.up{color:var(--bad)}.down{color:var(--acc)}.warn{color:var(--warn);font-weight:600}
.grp th{background:var(--bg);font-weight:700;font-size:13px;text-transform:uppercase;letter-spacing:.03em;color:var(--mut)}
.you{background:var(--acc);color:#fff;border-radius:6px;padding:0 6px;font-size:11px;vertical-align:middle}
.av{font-size:12px;color:var(--mut);font-weight:400}.clip{max-width:260px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.note{color:var(--mut);font-size:13px;margin:8px 2px}a{color:var(--acc)}
.gap{background:var(--card);border:1px solid var(--line);border-left:4px solid var(--bad);border-radius:10px;padding:12px 14px;margin:0 0 10px}
.gap.ok{border-left-color:var(--acc)}.gap b{display:block}.gap .who{color:var(--mut);font-size:13px}

.chips{display:flex;flex-wrap:wrap;gap:8px}.chips span{background:var(--accbg);color:var(--acc);border-radius:999px;padding:4px 12px;font-size:13px;font-weight:600}
ul.chg{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 12px 12px 32px;margin:0}ul.chg li{margin:4px 0}
</style></head><body><main>
<h1>Аналіз конкурентів</h1>
<p class="sub">${esc(mine.name)} проти ${comps.map((c) => esc(c.name)).join(', ')} · ${esc(date)}</p>

<div class="cards">
  <div class="card"><div class="n">${featureScore(mine)}%</div><div class="l">ваш сайт має ${featureScore(mine)}% ознак із чекліста</div></div>
  <div class="card"><div class="n">${Math.max(0, ...comps.map(featureScore))}%</div><div class="l">найкращий конкурент (${esc((comps.slice().sort((a, b) => featureScore(b) - featureScore(a))[0] || {}).name || '—')})</div></div>
  <div class="card"><div class="n">${g.length}</div><div class="l">речей, які є в конкурентів, але нема у вас</div></div>
  <div class="card"><div class="n">${compared ? `${cheaper} / ${pricier}` : '—'}</div><div class="l">${compared ? `товарів дешевше / дорожче за конкурентів (з ${compared} порівнянних)` : 'немає товарів для порівняння цін'}</div></div>
</div>

${diff ? `<h2>Що змінилось з ${esc(diff.date)}</h2>${diff.items.length ? `<ul class="chg">${diff.items.map((i) => `<li>${i}</li>`).join('')}</ul>` : '<p class="note">Змін не виявлено.</p>'}` : ''}

<h2>Що варто перейняти</h2>
${g.length ? g.map((x) => `<div class="gap"><b>${esc(x.f.label)}</b>${esc(x.f.tip)}<div class="who">Є в: ${x.who.map(esc).join(', ')}</div></div>`).join('') : '<p class="note">У конкурентів немає нічого з чекліста, чого бракувало б вам.</p>'}

${st.length ? `<h2>Ваші переваги</h2><p class="note">Це у вас є, а в більшості конкурентів немає. Варто підкреслювати в рекламі.</p><div class="chips">${st.map((f) => `<span>${esc(f.label)}</span>`).join('')}</div>` : ''}

<h2>Ціни на ключові товари</h2>
${priceTable(results, watchlist)}

<h2>Порівняння можливостей</h2>
${featureMatrix(results)}

<h2>SEO, контент і швидкість</h2>
${techTable(results)}
<p class="note">LCP — коли відвідувач бачить головний блок сторінки; Google вважає добрим до 2,5 с. Заміри з сервера на швидкому каналі: на телефоні з 4G усе буде повільніше, але співвідношення між сайтами зберігається.</p>

<h2>Розвідка реклами й трафіку</h2>
${intelLinks(results)}

${errors.length ? `<h2>Проблеми під час збору</h2><ul class="chg">${errors.map((r) => `<li><b>${esc(r.name)}</b>: ${r.errors.map(esc).join('; ')}</li>`).join('')}</ul>` : ''}
</main></body></html>`;
}

module.exports = { buildReport, gaps };
