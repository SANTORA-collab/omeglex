'use strict';
try {
  process.loadEnvFile(); // reads .env if present (Node 20.12+)
} catch {
  /* no .env file */
}

const path = require('path');
const fs = require('fs');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');

const config = require('./lib/config');
const { createStore } = require('./lib/store');
const { Moderation, REASONS } = require('./lib/moderation');
const { Matchmaker } = require('./lib/matchmaker');

const HOUR = 3600 * 1000;
const store = createStore(config);
const moderation = new Moderation(store, config);

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', config.trustProxyHops);
const server = http.createServer(app);

// ---------------------------------------------------------------------------
// Security headers
// ---------------------------------------------------------------------------
app.use((req, res, next) => {
  const host = req.get('host') || '';
  res.set({
    'Content-Security-Policy': [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "media-src 'self' blob: mediastream:",
      `connect-src 'self' wss://${host} ws://${host}`,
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
  });
  if (req.secure) res.set('Strict-Transport-Security', 'max-age=31536000');
  next();
});

// ---------------------------------------------------------------------------
// Pages (HTML templates with {{SITE_NAME}} etc. filled in on the server, so
// search engines see the real name and description)
// ---------------------------------------------------------------------------
const VIEWS = path.join(__dirname, 'views');
const templateCache = new Map();
const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const baseUrl = (req) => config.publicUrl || `${req.protocol}://${req.get('host')}`;

function render(name, req) {
  let tpl = templateCache.get(name);
  if (!tpl || !config.isProd) {
    tpl = fs.readFileSync(path.join(VIEWS, name), 'utf8');
    templateCache.set(name, tpl);
  }
  const vars = {
    SITE_NAME: escapeHtml(config.siteName),
    PUBLIC_URL: escapeHtml(baseUrl(req)),
    CONTACT_EMAIL: escapeHtml(config.contactEmail),
    YEAR: String(new Date().getFullYear()),
  };
  return tpl.replace(/\{\{(\w+)\}\}/g, (m, k) => (k in vars ? vars[k] : m));
}
const page = (name, extraHeaders = {}) => (req, res) => {
  res.set({ 'Cache-Control': 'no-cache', ...extraHeaders }).type('html').send(render(name, req));
};

app.get(['/', '/video', '/text'], page('index.html'));
app.get(['/terms', '/rules', '/privacy'], page('terms.html'));
app.get('/admin', page('admin.html', { 'X-Robots-Tag': 'noindex, nofollow' }));

app.get('/robots.txt', (req, res) => {
  res.type('text/plain').send(
    `User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /api/\nSitemap: ${baseUrl(req)}/sitemap.xml\n`
  );
});
app.get('/sitemap.xml', (req, res) => {
  const b = baseUrl(req);
  const urls = ['/', '/terms'].map((u) => `<url><loc>${escapeHtml(b + u)}</loc></url>`).join('');
  res
    .type('application/xml')
    .send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`);
});

app.get('/healthz', (req, res) => res.send('ok'));

// In-browser nudity detector (runs on each visitor's device, nothing is uploaded)
app.use(
  '/vendor/nsfwjs',
  express.static(path.join(__dirname, 'node_modules', 'nsfwjs', 'dist'), { maxAge: '30d', immutable: true })
);
app.use(express.static(path.join(__dirname, 'public'), { maxAge: config.isProd ? '1h' : 0, index: false }));

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------
let iceCache = { servers: null, exp: 0 };
async function getIceServers() {
  const stun = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];

  if (config.cfTurn.keyId && config.cfTurn.apiToken) {
    if (iceCache.servers && iceCache.exp > Date.now()) return iceCache.servers;
    try {
      const r = await fetch(
        `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(config.cfTurn.keyId)}/credentials/generate-ice-servers`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${config.cfTurn.apiToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ ttl: 86400 }),
          signal: AbortSignal.timeout(5000),
        }
      );
      const json = await r.json();
      let servers = json.iceServers;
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
  if (config.turn.urls.length) {
    return [...stun, { urls: config.turn.urls, username: config.turn.username, credential: config.turn.credential }];
  }
  return stun;
}

app.get('/api/ice', async (req, res) => {
  res.set('Cache-Control', 'no-store').json({ iceServers: await getIceServers() });
});
app.get('/api/stats', (req, res) => {
  res.set('Cache-Control', 'no-store').json({ online: io.engine.clientsCount });
});

// ---------------------------------------------------------------------------
// Admin API (Authorization: Bearer <ADMIN_TOKEN>)
// ---------------------------------------------------------------------------
const adminFails = new Map();
function adminAuth(req, res, next) {
  if (!config.adminToken) return res.status(404).json({ error: 'admin_disabled' });
  const now = Date.now();
  const f = adminFails.get(req.ip);
  if (f && f.reset > now && f.n >= 10) return res.status(429).json({ error: 'too_many_attempts' });
  const given = String(req.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(config.adminToken).digest();
  if (!crypto.timingSafeEqual(a, b)) {
    const entry = f && f.reset > now ? f : { n: 0, reset: now + 15 * 60 * 1000 };
    entry.n++;
    adminFails.set(req.ip, entry);
    return res.status(401).json({ error: 'unauthorized' });
  }
  next();
}
const adminApi = express.Router();
adminApi.use(express.json({ limit: '10kb' }), adminAuth, (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

adminApi.get('/overview', async (req, res, next) => {
  try {
    const [reports, bans] = await Promise.all([moderation.listReports(200), moderation.listBans()]);
    let pairs = 0;
    for (const s of io.sockets.sockets.values()) if (s.data.pair) pairs++;
    res.json({
      online: io.engine.clientsCount,
      waiting: matchmaker.counts(),
      pairs: pairs / 2,
      distinctIps: ipCounts.size,
      biggestIpShare: Math.max(0, ...ipCounts.values()),
      reports,
      bans,
      settings: {
        reportsToBan: config.reportsToBan,
        reportWindowHours: config.reportWindowHours,
        banStepsHours: config.banStepsHours,
        ipBanMaxHours: config.ipBanMaxHours,
        storage: config.upstash.url ? 'upstash' : 'file',
      },
    });
  } catch (e) {
    next(e);
  }
});

adminApi.post('/ban', async (req, res, next) => {
  try {
    const { device, ip, hours, reason } = req.body || {};
    if (typeof device !== 'string' || !/^d_[a-f0-9]{20}$/.test(device)) return res.status(400).json({ error: 'bad_device' });
    const id = { device, ip: typeof ip === 'string' && /^i_[a-f0-9]{20}$/.test(ip) ? ip : null };
    const h = Number(hours);
    const ban = await moderation.ban(id, {
      reason: String(reason || 'manual').slice(0, 60),
      hours: Number.isFinite(h) && h >= 0 ? h : undefined,
      by: 'admin',
      skipIp: !id.ip || (ipCounts.get(id.ip) || 0) >= config.ipBanSkipIfShared,
    });
    kickBanned(id, ban);
    res.json({ ok: true, ban });
  } catch (e) {
    next(e);
  }
});

adminApi.post('/unban', async (req, res, next) => {
  try {
    const key = String((req.body || {}).key || '');
    if (!/^[di]_[a-f0-9]{20}$/.test(key)) return res.status(400).json({ error: 'bad_key' });
    await moderation.unban(key);
    // Lift the IP ban that came with a device ban too.
    if (key.startsWith('d_')) {
      for (const b of await moderation.listBans()) if (b.kind === 'ip' && b.device === key) await moderation.unban(b.key);
    }
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});
app.use('/api/admin', adminApi);

app.use((err, req, res, next) => {
  console.error('[http]', err.message);
  res.status(500).json({ error: 'server_error' });
});

// ---------------------------------------------------------------------------
// Real-time chat (Socket.IO): matchmaking + WebRTC signaling + text messages
// ---------------------------------------------------------------------------
const io = new Server(server, {
  maxHttpBufferSize: 64 * 1024,
  pingInterval: 20000,
  pingTimeout: 20000,
  // Only our own pages may connect.
  allowRequest: (req, cb) => {
    const origin = req.headers.origin;
    if (!origin) return cb(null, true);
    try {
      cb(null, new URL(origin).host === req.headers.host);
    } catch {
      cb(null, false);
    }
  },
});

const ipCounts = new Map(); // hashed ip -> open connections

function socketIp(socket) {
  const xff = String(socket.handshake.headers['x-forwarded-for'] || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const hops = config.trustProxyHops;
  if (hops > 0 && xff.length) return xff[Math.max(0, xff.length - hops)];
  return socket.handshake.address;
}

const publicBan = (ban) => ({ until: ban.until, reason: String(ban.reason || '').replace(/^auto: /, '') });

function allow(socket, key, max, windowMs) {
  const now = Date.now();
  let b = socket.data.limits[key];
  if (!b || now > b.reset) b = socket.data.limits[key] = { n: 0, reset: now + windowMs };
  return ++b.n <= max;
}

// Premium hook: when subscriptions exist, return true for paying users.
function isPremium(socket) {
  return config.premiumForAll;
}

function sanitizeProfile(o) {
  if (!o || typeof o !== 'object') return null;
  const mode = o.mode === 'video' || o.mode === 'text' ? o.mode : null;
  if (!mode) return null;
  const interests = Array.isArray(o.interests)
    ? [
        ...new Set(
          o.interests
            .filter((s) => typeof s === 'string')
            .map((s) =>
              s
                .normalize('NFKC')
                .toLowerCase()
                .replace(/[^\p{L}\p{N} _-]/gu, '')
                .trim()
                .slice(0, 24)
            )
            .filter(Boolean)
        ),
      ].slice(0, 5)
    : [];
  return {
    mode,
    interests,
    gender: o.gender === 'm' || o.gender === 'f' ? o.gender : 'x',
    wantGender: o.wantGender === 'm' || o.wantGender === 'f' ? o.wantGender : '',
    country: typeof o.country === 'string' && /^[A-Z]{2}$/.test(o.country) ? o.country : '',
  };
}

// Links are the #1 tool of spammers and scammers: strip them from messages.
const LINK_RE =
  /\b(?:https?:\/\/|www\.)\S+|\b[\w-]+(?:\.[\w-]+)*\.(?:com|net|org|io|me|ma|co|ly|gg|xyz|site|link|club|app|live|tv|info|biz|fr|es|ru|cc|to|top|online|shop|vip)\b(?:\/\S*)?/gi;
function cleanText(t) {
  if (typeof t !== 'string') return '';
  return t
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F‪-‮⁦-⁩]/g, '')
    .trim()
    .slice(0, 500)
    .replace(LINK_RE, '[link]');
}

function cleanSignal(msg) {
  const sdp = msg.sdp;
  if (sdp && typeof sdp === 'object') {
    if ((sdp.type === 'offer' || sdp.type === 'answer') && typeof sdp.sdp === 'string' && sdp.sdp.length < 30000) {
      return { sdp: { type: sdp.type, sdp: sdp.sdp } };
    }
    return null;
  }
  const c = msg.candidate;
  if (c && typeof c === 'object' && typeof c.candidate === 'string' && c.candidate.length < 2000) {
    return {
      candidate: {
        candidate: c.candidate,
        sdpMid: typeof c.sdpMid === 'string' ? c.sdpMid.slice(0, 64) : null,
        sdpMLineIndex: Number.isInteger(c.sdpMLineIndex) ? c.sdpMLineIndex : null,
        usernameFragment: typeof c.usernameFragment === 'string' ? c.usernameFragment.slice(0, 256) : null,
      },
    };
  }
  return null;
}

function remember(socket, partnerDevice) {
  const r = socket.data.recent;
  r.push(partnerDevice);
  if (r.length > 3) r.shift();
}

const matchmaker = new Matchmaker((a, b, common) => {
  const sa = io.sockets.sockets.get(a.id);
  const sb = io.sockets.sockets.get(b.id);
  if (!sa || !sb) {
    if (sa) matchmaker.waiting.set(a.id, a);
    if (sb) matchmaker.waiting.set(b.id, b);
    return;
  }
  const pairId = crypto.randomBytes(6).toString('hex');
  const startedAt = Date.now();
  sa.data.pair = { partnerId: sb.id, partnerIdentity: sb.data.identity, pairId, startedAt, mode: a.mode };
  sb.data.pair = { partnerId: sa.id, partnerIdentity: sa.data.identity, pairId, startedAt, mode: a.mode };
  remember(sa, sb.data.identity.device);
  remember(sb, sa.data.identity.device);
  sa.emit('matched', { pairId, initiator: true, mode: a.mode, country: b.country, common });
  sb.emit('matched', { pairId, initiator: false, mode: a.mode, country: a.country, common });
});
setInterval(() => matchmaker.tick(), 1500).unref();

function endPair(socket, reason) {
  const pair = socket.data.pair;
  if (!pair) return;
  const now = Date.now();
  socket.data.pair = null;
  socket.data.lastPartner = { ...pair, endedAt: now };
  const partner = io.sockets.sockets.get(pair.partnerId);
  if (partner && partner.data.pair && partner.data.pair.pairId === pair.pairId) {
    partner.data.pair = null;
    partner.data.lastPartner = {
      partnerId: socket.id,
      partnerIdentity: socket.data.identity,
      pairId: pair.pairId,
      startedAt: pair.startedAt,
      mode: pair.mode,
      endedAt: now,
    };
    partner.emit('partner_left', { pairId: pair.pairId, reason });
  }
}

function kickBanned(identity, ban) {
  for (const s of io.sockets.sockets.values()) {
    if (s.data.identity && s.data.identity.device === identity.device) {
      matchmaker.remove(s.id);
      endPair(s, 'left');
      s.emit('banned', publicBan(ban));
      s.disconnect(true);
    }
  }
}

io.use(async (socket, next) => {
  const deviceId = socket.handshake.auth && socket.handshake.auth.deviceId;
  if (typeof deviceId !== 'string' || !/^[a-zA-Z0-9-]{16,64}$/.test(deviceId)) {
    return next(new Error('bad_request'));
  }
  const id = moderation.identity(deviceId, socketIp(socket));
  if ((ipCounts.get(id.ip) || 0) >= config.maxConnectionsPerIp) return next(new Error('too_many'));
  try {
    const ban = await moderation.checkBan(id);
    if (ban) {
      const err = new Error('banned');
      err.data = publicBan(ban);
      return next(err);
    }
  } catch (e) {
    // Storage down: let people in rather than take the whole site offline.
    console.error('[auth] ban check failed:', e.message);
  }
  socket.data.identity = id;
  socket.data.blocked = new Set();
  socket.data.recent = [];
  socket.data.pair = null;
  socket.data.lastPartner = null;
  socket.data.limits = {};
  next();
});

io.on('connection', (socket) => {
  const id = socket.data.identity;
  ipCounts.set(id.ip, (ipCounts.get(id.ip) || 0) + 1);
  socket.emit('online', io.engine.clientsCount);

  socket.on('find', (opts) => {
    if (!allow(socket, 'find', 30, 10000)) return;
    const p = sanitizeProfile(opts);
    if (!p) return;
    matchmaker.remove(socket.id);
    endPair(socket, 'left');
    socket.data.profile = p;
    socket.emit('waiting');
    matchmaker.add({
      id: socket.id,
      mode: p.mode,
      interests: new Set(p.interests),
      gender: p.gender,
      wantGender: isPremium(socket) ? p.wantGender : '',
      country: p.country,
      since: Date.now(),
      data: socket.data,
    });
  });

  socket.on('leave', () => {
    matchmaker.remove(socket.id);
    endPair(socket, 'left');
  });

  socket.on('signal', (msg) => {
    const pair = socket.data.pair;
    if (!pair || pair.mode !== 'video' || !msg || typeof msg !== 'object' || msg.pairId !== pair.pairId) return;
    if (!allow(socket, 'signal', 300, 10000)) return;
    const out = cleanSignal(msg);
    if (out) io.to(pair.partnerId).emit('signal', { pairId: pair.pairId, ...out });
  });

  socket.on('msg', (text, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    const pair = socket.data.pair;
    if (!pair) return reply({ ok: false });
    if (!allow(socket, 'msg', 8, 5000)) return reply({ ok: false, error: 'slow_down' });
    const clean = cleanText(text);
    if (!clean) return reply({ ok: false });
    io.to(pair.partnerId).emit('msg', { pairId: pair.pairId, text: clean });
    reply({ ok: true, text: clean });
  });

  socket.on('typing', (on) => {
    const pair = socket.data.pair;
    if (!pair || !allow(socket, 'typing', 40, 10000)) return;
    io.to(pair.partnerId).emit('typing', { pairId: pair.pairId, on: !!on });
  });

  socket.on('report', async (data, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    if (!allow(socket, 'report', 15, HOUR)) return reply({ ok: false, error: 'rate' });
    const reason = data && REASONS.includes(data.reason) ? data.reason : null;
    if (!reason) return reply({ ok: false, error: 'bad_reason' });
    const source = data.source === 'ai' ? 'ai' : 'user';

    // Report the current partner, or the one who just left (flashers skip fast).
    if (socket.data.pair) endPair(socket, 'left');
    const target = socket.data.lastPartner;
    if (!target || Date.now() - target.endedAt > 90 * 1000) return reply({ ok: false, error: 'no_partner' });
    if (target.reported) return reply({ ok: true });
    target.reported = true;
    socket.data.blocked.add(target.partnerIdentity.device);
    reply({ ok: true });

    try {
      const tid = target.partnerIdentity;
      const result = await moderation.report({
        reporter: socket.data.identity,
        target: tid,
        reason,
        source,
        mode: target.mode,
        durationSec: Math.round((target.endedAt - target.startedAt) / 1000),
        skipIp: (ipCounts.get(tid.ip) || 0) >= config.ipBanSkipIfShared,
      });
      if (result.banned) kickBanned(tid, result.ban);
    } catch (e) {
      console.error('[report] failed:', e.message);
    }
  });

  socket.on('disconnect', () => {
    matchmaker.remove(socket.id);
    endPair(socket, 'left');
    const n = (ipCounts.get(id.ip) || 1) - 1;
    if (n > 0) ipCounts.set(id.ip, n);
    else ipCounts.delete(id.ip);
  });
});

let lastOnline = -1;
setInterval(() => {
  const n = io.engine.clientsCount;
  if (n !== lastOnline) {
    lastOnline = n;
    io.emit('online', n);
  }
}, 5000).unref();

server.listen(config.port, () => {
  console.log(`[${config.siteName}] listening on http://localhost:${config.port}`);
});

function shutdown() {
  io.close();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
