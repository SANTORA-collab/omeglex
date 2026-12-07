// Cloudflare Worker entry: pages, robots/sitemap, ICE servers, and routing of
// real-time/API traffic to the Lobby Durable Object. Static files (public/)
// are served by Workers Static Assets before this code runs.
import indexHtml from '../views/index.html';
import termsHtml from '../views/terms.html';
import adminHtml from '../views/admin.html';
import seo from '../lib/seo.js';

export { Lobby } from './lobby.js';

const HOUR = 3600 * 1000;

const PAGES = new Map([
  ['/', indexHtml],
  ['/fr', indexHtml],
  ['/ar', indexHtml],
  ['/video', indexHtml],
  ['/text', indexHtml],
  ['/terms', termsHtml],
  ['/rules', termsHtml],
  ['/privacy', termsHtml],
  ['/admin', adminHtml],
]);

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function securityHeaders(url) {
  const h = {
    'Content-Security-Policy': [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "media-src 'self' blob: mediastream:",
      `connect-src 'self' wss://${url.host} ws://${url.host}`,
      "worker-src 'self' blob:",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join('; '),
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(self), microphone=(self), geolocation=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
  };
  if (url.protocol === 'https:') h['Strict-Transport-Security'] = 'max-age=31536000';
  return h;
}

function render(tpl, env, base) {
  const vars = {
    SITE_NAME: escapeHtml(env.SITE_NAME || 'OmegleX'),
    PUBLIC_URL: escapeHtml(base),
    CONTACT_EMAIL: escapeHtml(env.CONTACT_EMAIL || 'contact@example.com'),
    YEAR: String(new Date().getFullYear()),
  };
  return tpl.replace(/\{\{(\w+)\}\}/g, (m, k) => (k in vars ? vars[k] : m));
}

let iceCache = { servers: null, exp: 0 };
async function getIceServers(env) {
  const stun = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];

  if (env.CF_TURN_KEY_ID && env.CF_TURN_API_TOKEN) {
    if (iceCache.servers && iceCache.exp > Date.now()) return iceCache.servers;
    try {
      const r = await fetch(
        `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(env.CF_TURN_KEY_ID)}/credentials/generate-ice-servers`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${env.CF_TURN_API_TOKEN}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ ttl: 86400 }),
          signal: AbortSignal.timeout(5000),
        }
      );
      const data = await r.json();
      let servers = data.iceServers;
      if (servers && !Array.isArray(servers)) servers = [servers];
      if (r.ok && servers && servers.length) {
        // Browsers refuse TURN on port 53, so drop those URLs.
        servers = servers
          .map((s) => ({ ...s, urls: [].concat(s.urls).filter((u) => !/:53(\?|$)/.test(u)) }))
          .filter((s) => s.urls.length);
        iceCache = { servers, exp: Date.now() + 12 * HOUR };
        return servers;
      }
      console.error('[ice] Cloudflare TURN error', r.status);
    } catch (e) {
      console.error('[ice] Cloudflare TURN failed:', e.message);
    }
  }
  const turnUrls = String(env.TURN_URLS || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (turnUrls.length) {
    return [...stun, { urls: turnUrls, username: env.TURN_USERNAME || '', credential: env.TURN_CREDENTIAL || '' }];
  }
  return stun;
}

const lobby = (env) => env.LOBBY.get(env.LOBBY.idFromName('main'), { locationHint: 'weur' });

function text(body, type, extra = {}) {
  return new Response(body, { headers: { 'Content-Type': type, ...extra } });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const base = String(env.PUBLIC_URL || '').replace(/\/+$/, '') || url.origin;
    const isRead = request.method === 'GET' || request.method === 'HEAD';

    // Real-time chat
    if (path === '/ws') {
      if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected WebSocket', { status: 426 });
      // Only our own pages may connect.
      const origin = request.headers.get('Origin');
      if (origin) {
        let ok = false;
        try {
          ok = new URL(origin).host === url.host;
        } catch {
          ok = false;
        }
        if (!ok) return new Response('Forbidden', { status: 403 });
      }
      return lobby(env).fetch(request);
    }

    if (path === '/api/stats' || path.startsWith('/api/admin/')) return lobby(env).fetch(request);

    if (path === '/api/ice' && isRead) {
      return new Response(JSON.stringify({ iceServers: await getIceServers(env) }), {
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
      });
    }

    // The pages load /socket.io/socket.io.min.js; here it is a small
    // WebSocket client with the same API (public/js/rt.js).
    if (path === '/socket.io/socket.io.min.js' && isRead) {
      const r = await env.ASSETS.fetch(new URL('/js/rt.js', url));
      return new Response(r.body, {
        status: r.status,
        headers: { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'public, max-age=3600' },
      });
    }

    const tpl = PAGES.get(path);
    if (tpl && isRead) {
      const headers = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', ...securityHeaders(url) };
      if (path === '/admin') headers['X-Robots-Tag'] = 'noindex, nofollow';
      const html =
        tpl === indexHtml
          ? seo.renderHome(tpl, {
              pathname: path,
              base,
              siteName: env.SITE_NAME || 'OmegleX',
              googleVerification: env.GOOGLE_SITE_VERIFICATION,
              bingVerification: env.BING_SITE_VERIFICATION,
            })
          : tpl;
      return new Response(render(html, env, base), { headers });
    }
    // /fr/ -> /fr
    if (isRead && path.length > 1 && path.endsWith('/') && PAGES.has(path.replace(/\/+$/, ''))) {
      return Response.redirect(base + path.replace(/\/+$/, '') + url.search, 301);
    }

    if (path === '/robots.txt') return text(seo.robotsTxt(base), 'text/plain; charset=utf-8');
    if (path === '/sitemap.xml') return text(seo.sitemapXml(base), 'application/xml; charset=utf-8');
    if (path === '/healthz') return text('ok', 'text/plain; charset=utf-8');

    return new Response('Not found', {
      status: 404,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' },
    });
  },
};
