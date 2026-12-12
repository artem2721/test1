// Каталог ознак, які шукаємо на сайтах.
// Кожна ознака перевіряється по: html (код сторінки), text (видимий текст),
// requests (URL усіх мережевих запитів сторінки), links (усі href).
// `tip` — що робити, якщо в конкурента це є, а у вас ні.

const any = (src, re) => re.test(src);

const FEATURES = [
  // ── Комерційні пропозиції (УТП) ────────────────────────────────────
  { id: 'free_delivery', group: 'Пропозиції (УТП)', label: 'Безкоштовна доставка',
    test: (p) => any(p.text, /безкоштовн\w*\s+доставк|доставка\s+безкоштовн|бесплатн\w*\s+доставк/i),
    tip: 'Додайте безкоштовну доставку від певної суми чи на мішкові позиції й винесіть її на картки товарів.' },
  { id: 'installments', group: 'Пропозиції (УТП)', label: 'Оплата частинами / розстрочка',
    test: (p) => any(p.text + p.html, /оплата\s+частинами|покупка\s+частинами|розстрочк|рассрочк|monobank.*частин|privat.*parts|paypart/i),
    tip: 'Підключіть «Оплату частинами» ПриватБанку або «Покупку частинами» monobank: для дорогих мішків насіння це знижує поріг входу.' },
  { id: 'cod', group: 'Пропозиції (УТП)', label: 'Оплата при отриманні',
    test: (p) => any(p.text, /оплата\s+при\s+отриманн|накладен\w+\s+платі|наложенн\w+\s+плат|післяплат/i),
    tip: 'Покажіть оплату при отриманні в шапці сайту: для нового клієнта це головний сигнал довіри.' },
  { id: 'wholesale', group: 'Пропозиції (УТП)', label: 'Оптові ціни / опт',
    test: (p) => any(p.text, /\bопт\b|оптом|оптов\w+\s+цін|оптов\w+\s+цен/i),
    tip: 'Зробіть окрему сторінку або прайс для оптових клієнтів зі шкалою знижок за обсяг.' },
  { id: 'discounts', group: 'Пропозиції (УТП)', label: 'Акції та знижки',
    test: (p) => any(p.text, /акці[яї]|знижк|скидк|−\d+%|-\d+%|sale/i),
    tip: 'Ведіть постійний розділ «Акції», бо конкуренти використовують знижки як привід повернути клієнта.' },
  { id: 'cashback', group: 'Пропозиції (УТП)', label: 'Кешбек / бонуси / програма лояльності',
    test: (p) => any(p.text, /кешбек|кэшбэк|cashback|бонусн\w+\s+(програм|рахун|бал)|програм\w+\s+лояльн/i),
    tip: 'Запустіть просту бонусну програму (наприклад, 1–2% на наступне замовлення): в агро клієнти повертаються щосезону.' },
  { id: 'agronomist', group: 'Пропозиції (УТП)', label: 'Консультація агронома',
    test: (p) => any(p.text, /агроном\w*\s+(консульт|підбер|допомож)|консультац\w+\s+агроном|безкоштовн\w+\s+консультац/i),
    tip: 'Пропонуйте безкоштовний підбір гібрида чи схеми захисту агрономом: це сильна різниця з «просто магазином».' },
  { id: 'quality', group: 'Пропозиції (УТП)', label: 'Гарантія якості / сертифікати',
    test: (p) => any(p.text, /гаранті\w+\s+якост|сертифікат|сертификат|оригінальн\w+\s+продукц|офіційн\w+\s+дистриб/i),
    tip: 'Покажіть сертифікати якості й статус офіційного дилера брендів, бо підробки ЗЗР лякають покупців.' },
  { id: 'returns', group: 'Пропозиції (УТП)', label: 'Умови повернення',
    test: (p) => any(p.text, /поверненн|возврат/i),
    tip: 'Опишіть умови повернення простими словами й дайте на них посилання з картки товару.' },
  { id: 'reviews', group: 'Пропозиції (УТП)', label: 'Відгуки клієнтів',
    test: (p) => any(p.text + p.html, /відгук|отзыв|review|aggregateRating/i),
    tip: 'Збирайте відгуки після кожного продажу (SMS або Viber) і показуйте рейтинг на картках товарів.' },

  // ── Канали зв'язку ─────────────────────────────────────────────────
  { id: 'callback', group: 'Канали зв\'язку', label: 'Форма «Передзвоніть мені»',
    test: (p) => any(p.text, /передзвон|перезвон|зворотн\w+\s+дзвін|обратн\w+\s+звон/i),
    tip: 'Додайте форму зворотного дзвінка: аграрії часто воліють поговорити, а не оформлювати кошик.' },
  { id: 'chat', group: 'Канали зв\'язку', label: 'Онлайн-чат на сайті',
    test: (p) => any(p.reqs + p.html, /jivosite|jivo\.|tawk\.to|helpcrunch|bitrix24.*(widget|crm)|binotel.*(chat|widget)|chatra|crisp\.chat|tidio|livechatinc|ringostat.*(chat|widget)|kommo|replain/i),
    tip: 'Поставте онлайн-чат або кнопку з месенджерами, щоб відповідати за хвилини, а не години.' },
  { id: 'telegram', group: 'Канали зв\'язку', label: 'Telegram',
    test: (p) => any(p.links, /t\.me\/|telegram\.me/i), tip: 'Заведіть Telegram-канал з цінами, новинками та порадами агронома.' },
  { id: 'viber', group: 'Канали зв\'язку', label: 'Viber',
    test: (p) => any(p.links + p.html, /viber:\/\/|invite\.viber\.com|viber\.com/i), tip: 'Додайте Viber-кнопку чи спільноту: на селі це основний месенджер.' },
  { id: 'instagram', group: 'Канали зв\'язку', label: 'Instagram',
    test: (p) => any(p.links, /instagram\.com\//i), tip: 'Ведіть Instagram і дайте на нього посилання з сайту.' },
  { id: 'facebook', group: 'Канали зв\'язку', label: 'Facebook',
    test: (p) => any(p.links, /facebook\.com\/(?!tr|sharer|dialog|plugins)/i), tip: 'Створіть Facebook-сторінку, бо фермерські групи там дуже активні.' },
  { id: 'youtube', group: 'Канали зв\'язку', label: 'YouTube',
    test: (p) => any(p.links, /youtube\.com\/|youtu\.be\//i), tip: 'Знімайте відео з полів (демо-посіви, порівняння гібридів) для YouTube.' },
  { id: 'tiktok', group: 'Канали зв\'язку', label: 'TikTok',
    test: (p) => any(p.links, /tiktok\.com\//i), tip: 'Дайте посилання на ваш TikTok із сайту.' },

  // ── Маркетингові інструменти ───────────────────────────────────────
  { id: 'ga', group: 'Маркетинг і аналітика', label: 'Google Analytics',
    test: (p) => any(p.reqs + p.html, /google-analytics\.com|gtag\/js\?id=G-|googletagmanager\.com\/gtag/i),
    tip: 'Встановіть Google Analytics 4, бо без нього ви не знаєте, звідки приходять продажі.' },
  { id: 'gtm', group: 'Маркетинг і аналітика', label: 'Google Tag Manager',
    test: (p) => any(p.reqs + p.html, /googletagmanager\.com\/gtm\.js|GTM-[A-Z0-9]+/i),
    tip: 'Підключіть Google Tag Manager, щоб додавати пікселі без програміста.' },
  { id: 'gads', group: 'Маркетинг і аналітика', label: 'Google Ads (ремаркетинг/конверсії)',
    test: (p) => any(p.reqs + p.html, /googleadservices\.com|AW-\d{6,}|googlesyndication|doubleclick\.net/i),
    tip: 'Конкурент платить за Google Ads: подивіться його оголошення в Ads Transparency Center (посилання в звіті).' },
  { id: 'meta_pixel', group: 'Маркетинг і аналітика', label: 'Meta (Facebook) Pixel',
    test: (p) => any(p.reqs + p.html, /connect\.facebook\.net\/.*fbevents|fbq\(\s*['"]init/i),
    tip: 'Конкурент рекламується в Facebook/Instagram: його креативи видно в Meta Ad Library (посилання в звіті).' },
  { id: 'tiktok_pixel', group: 'Маркетинг і аналітика', label: 'TikTok Pixel',
    test: (p) => any(p.reqs + p.html, /analytics\.tiktok\.com|ttq\.load/i),
    tip: 'Поставте TikTok Pixel, щоб показувати рекламу тим, хто бачив ваші відео.' },
  { id: 'heatmap', group: 'Маркетинг і аналітика', label: 'Теплові карти (Hotjar / Clarity)',
    test: (p) => any(p.reqs + p.html, /hotjar|clarity\.ms|mc\.yandex|metrika/i),
    tip: 'Поставте Microsoft Clarity (безкоштовно), щоб бачити, де клієнти «застрягають» на сайті.' },
  { id: 'calltracking', group: 'Маркетинг і аналітика', label: 'Колтрекінг (Binotel / Ringostat)',
    test: (p) => any(p.reqs + p.html, /binotel|ringostat|calltouch|phonet/i),
    tip: 'Колтрекінг показує, з якої реклами дзвонять. Для бізнесу, де продажі йдуть телефоном, це критично.' },
  { id: 'email', group: 'Маркетинг і аналітика', label: 'Email/SMS-розсилки (підписка)',
    test: (p) => any(p.text + p.reqs, /підписа\w+\s+на\s+(розсил|новин)|подпис\w+\s+на\s+(рассыл|новост)|newsletter|esputnik|sendpulse|mailchimp|turbosms/i),
    tip: 'Збирайте email і телефони для розсилок перед сезоном: «посівна через місяць — ось ціни».' },

  // ── Контент і SEO ──────────────────────────────────────────────────
  { id: 'blog', group: 'Контент і SEO', label: 'Блог / статті / новини',
    test: (p) => any(p.links, /\/(blog|news|novyny|novini|statti|stati|articles?|poradi)\b/i),
    tip: 'Ведіть блог з порадами (вибір гібрида, схеми захисту): це безкоштовний трафік з Google.' },
  { id: 'schema_product', group: 'Контент і SEO', label: 'Розмітка Schema.org Product (ціна в Google)',
    test: (p) => p.productSchemaSeen,
    tip: 'Додайте розмітку Product/Offer, щоб у Google біля сайту показувались ціна й наявність.' },
  { id: 'schema_org', group: 'Контент і SEO', label: 'Розмітка Organization / LocalBusiness',
    test: (p) => p.jsonLdTypes.some((t) => /Organization|LocalBusiness|Store/i.test(t)),
    tip: 'Додайте розмітку Organization з контактами й логотипом.' },
  { id: 'breadcrumbs', group: 'Контент і SEO', label: 'Хлібні крихти (BreadcrumbList)',
    test: (p) => p.jsonLdTypes.some((t) => /Breadcrumb/i.test(t)) || /BreadcrumbList/i.test(p.html),
    tip: 'Додайте хлібні крихти з розміткою для кращої навігації та сніпетів у Google.' },
  { id: 'multilang', group: 'Контент і SEO', label: 'Кілька мов (hreflang)',
    test: (p) => p.hreflangs.length > 1,
    tip: 'Друга мовна версія додає трафік з пошуку іншою мовою.' },
  { id: 'og', group: 'Контент і SEO', label: 'OpenGraph (прев’ю для месенджерів)',
    test: (p) => !!p.og.image,
    tip: 'Додайте og:image і og:title, щоб посилання гарно виглядали у Viber і Telegram.' },
  { id: 'search', group: 'Контент і SEO', label: 'Пошук по сайту',
    test: (p) => !!p.searchForm,
    tip: 'Додайте пошук по каталогу з підказками.' },
];

const GROUPS = [...new Set(FEATURES.map((f) => f.group))];

function detectFeatures(page) {
  const res = {};
  for (const f of FEATURES) {
    try { res[f.id] = !!f.test(page); } catch { res[f.id] = false; }
  }
  return res;
}

const CMS = [
  ['Horoshop', /horoshop/i],
  ['Prom.ua (сайт на Prom)', /prom\.ua\/(?:static|media)|my\.prom\.ua/i],
  ['OpenCart', /catalog\/view\/(theme|javascript)|route=common|index\.php\?route=/i],
  ['WooCommerce', /woocommerce/i],
  ['WordPress', /wp-content|wp-includes/i],
  ['Shopify', /cdn\.shopify\.com/i],
  ['1C-Bitrix', /\/bitrix\/(js|templates)/i],
  ['Magento', /\/static\/version\d+\/frontend|Magento_/i],
  ['PrestaShop', /prestashop/i],
  ['Tilda', /tildacdn|tilda\.ws/i],
  ['Wix', /wixstatic|wix\.com/i],
  ['Next.js', /_next\/static/i],
  ['Nuxt', /_nuxt\//i],
];

function detectCms(html, reqs) {
  const src = html + reqs;
  return CMS.filter(([, re]) => re.test(src)).map(([n]) => n);
}

module.exports = { FEATURES, GROUPS, detectFeatures, detectCms };
