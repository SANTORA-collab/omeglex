'use strict';
// Pages for search engines. The home page exists once per language
// (/ = English, /fr = French, /ar = Darija). Each one is written on the server
// in its own language, with its own title, description, links to the other
// languages and structured data, so Google can index all three and show each
// visitor the right one. Used by cf/worker.js and server.js.
const I18N = require('../public/js/i18n.js');

const LANGS = ['en', 'fr', 'ar'];
const HOME = { en: '/', fr: '/fr', ar: '/ar' };
const OG_LOCALE = { en: 'en_US', fr: 'fr_FR', ar: 'ar_MA' };
const FAQ_COUNT = 6;

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// The language of a home-page path and the address search engines should
// index for it. /video and /text show the same page, so they point to /.
function homePage(pathname) {
  if (pathname === '/fr') return { lang: 'fr', path: '/fr' };
  if (pathname === '/ar') return { lang: 'ar', path: '/ar' };
  if (pathname === '/' || pathname === '/video' || pathname === '/text') return { lang: 'en', path: '/' };
  return null;
}

function translator(lang, site) {
  const has = (k) => Object.prototype.hasOwnProperty.call(I18N[lang], k) || Object.prototype.hasOwnProperty.call(I18N.en, k);
  const t = (k) => {
    const v = Object.prototype.hasOwnProperty.call(I18N[lang], k) ? I18N[lang][k] : I18N.en[k];
    return String(v == null ? '' : v).split('{site}').join(site);
  };
  return { has, t };
}

// opts: { pathname, base, siteName, googleVerification, bingVerification }
// Returns the template with the page's language applied; {{SITE_NAME}} and the
// other shared placeholders are left for the caller to fill in.
function renderHome(tpl, opts) {
  const page = homePage(opts.pathname) || homePage('/');
  const lang = page.lang;
  const site = opts.siteName;
  const base = opts.base;
  const { has, t } = translator(lang, site);
  const canonical = base + page.path;
  const title = t('seoTitle');
  const desc = t('seoDesc');

  const hreflang = LANGS.map((l) => `<link rel="alternate" hreflang="${l}" href="${escapeHtml(base + HOME[l])}">`)
    .concat(`<link rel="alternate" hreflang="x-default" href="${escapeHtml(base + '/')}">`)
    .join('\n  ');
  const ogAlt = LANGS.filter((l) => l !== lang)
    .map((l) => `<meta property="og:locale:alternate" content="${OG_LOCALE[l]}">`)
    .join('\n  ');
  const verify = [
    opts.googleVerification && `<meta name="google-site-verification" content="${escapeHtml(opts.googleVerification)}">`,
    opts.bingVerification && `<meta name="msvalidate.01" content="${escapeHtml(opts.bingVerification)}">`,
  ]
    .filter(Boolean)
    .join('\n  ');

  const questions = [];
  for (let i = 1; i <= FAQ_COUNT; i++) {
    questions.push({ '@type': 'Question', name: t(`faq${i}q`), acceptedAnswer: { '@type': 'Answer', text: t(`faq${i}a`) } });
  }
  const jsonld = JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'WebSite', '@id': `${base}/#website`, name: site, url: `${base}/`, inLanguage: LANGS },
      { '@type': 'Organization', '@id': `${base}/#org`, name: site, url: `${base}/`, logo: `${base}/img/icon-512.png` },
      {
        '@type': 'WebApplication',
        name: site,
        url: canonical,
        description: desc,
        inLanguage: lang,
        applicationCategory: 'CommunicationApplication',
        operatingSystem: 'Any',
        browserRequirements: 'Requires a modern web browser with camera support for video chat',
        isAccessibleForFree: true,
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
        publisher: { '@id': `${base}/#org` },
      },
      { '@type': 'FAQPage', inLanguage: lang, mainEntity: questions },
    ],
  }).replace(/</g, '\\u003c');

  const vars = {
    LANG: lang,
    DIR: I18N[lang].dir || 'ltr',
    SEO_TITLE: escapeHtml(title),
    SEO_DESC: escapeHtml(desc),
    CANONICAL: escapeHtml(canonical),
    HREFLANG: hreflang,
    OG_LOCALE: OG_LOCALE[lang],
    OG_LOCALE_ALT: ogAlt,
    VERIFY: verify,
    JSONLD: jsonld,
  };
  let html = tpl.replace(/\{\{(\w+)\}\}/g, (m, k) => (k in vars ? vars[k] : m));

  // Text of elements marked data-i18n (those holding plain text only).
  html = html.replace(
    /(<([a-z][a-z0-9]*)\b[^>]*?\sdata-i18n="(\w+)"[^>]*>)([^<]*)(<\/\2>)/g,
    (m, open, tag, key, old, close) => (has(key) ? open + escapeHtml(t(key)) + close : m)
  );
  // Placeholders and tooltips.
  html = html.replace(/<[a-z][^>]*\sdata-i18n-ph="(\w+)"[^>]*>/g, (tag, key) =>
    has(key) ? tag.replace(/\splaceholder="[^"]*"/, ` placeholder="${escapeHtml(t(key))}"`) : tag
  );
  html = html.replace(/\sdata-i18n-title="(\w+)"/g, (m, key) =>
    has(key) ? `${m} title="${escapeHtml(t(key))}" aria-label="${escapeHtml(t(key))}"` : m
  );
  html = html.replace(`<option value="${lang}">`, `<option value="${lang}" selected>`);
  return html;
}

function robotsTxt(base) {
  return `User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /api/\n\nSitemap: ${base}/sitemap.xml\n`;
}

function sitemapXml(base) {
  const alternates =
    LANGS.map((l) => `<xhtml:link rel="alternate" hreflang="${l}" href="${escapeHtml(base + HOME[l])}"/>`).join('') +
    `<xhtml:link rel="alternate" hreflang="x-default" href="${escapeHtml(base + '/')}"/>`;
  const homes = LANGS.map(
    (l) => `<url><loc>${escapeHtml(base + HOME[l])}</loc>${alternates}<changefreq>weekly</changefreq><priority>1.0</priority></url>`
  ).join('\n');
  const terms = `<url><loc>${escapeHtml(base + '/terms')}</loc><changefreq>monthly</changefreq><priority>0.3</priority></url>`;
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n' +
    `${homes}\n${terms}\n</urlset>\n`
  );
}

module.exports = { LANGS, HOME, homePage, renderHome, robotsTxt, sitemapXml };
