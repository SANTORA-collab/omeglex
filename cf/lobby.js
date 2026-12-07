// Cloudflare Durable Object: one "lobby" that holds every live WebSocket.
// Same behaviour as the Socket.IO part of server.js (matchmaking, WebRTC
// signaling, text messages, reports, bans, admin API).
//
// Wire format (see public/js/rt.js):
//   client -> server  { e: event, d: data, a?: ackId }
//   server -> client  { e: event, d: data }  or  { a: ackId, d: data }
//   handshake: client sends { e: '$hello', d: { deviceId } },
//              server answers { e: '$ok' } or { e: '$err', d: { message, data } }
import { DurableObject } from 'cloudflare:workers';
import crypto from 'node:crypto';
import moderationLib from '../lib/moderation.js';
import matchmakerLib from '../lib/matchmaker.js';
import sanitizeLib from '../lib/sanitize.js';
import { DOStore } from './do-store.js';

const { Moderation, REASONS } = moderationLib;
const { Matchmaker } = matchmakerLib;
const { sanitizeProfile, cleanText, cleanSignal, publicBan } = sanitizeLib;

const HOUR = 3600 * 1000;
const NO_STORE = { 'Cache-Control': 'no-store' };
const CLOSE_REJECTED = 4001; // handshake refused: don't reconnect
const CLOSE_KICKED = 4002; // banned while connected: don't reconnect

const num = (v, d) => {
  const n = Number(v);
  return v !== undefined && v !== '' && Number.isFinite(n) ? n : d;
};
const list = (v) => String(v || '').split(',').map((s) => s.trim()).filter(Boolean);

function makeConfig(env, secret) {
  return {
    secret,
    adminToken: env.ADMIN_TOKEN || '',
    maxConnectionsPerIp: num(env.MAX_CONNECTIONS_PER_IP, 30),
    reportsToBan: num(env.REPORTS_TO_BAN, 3),
    reportWindowHours: num(env.REPORT_WINDOW_HOURS, 24),
    banStepsHours: list(env.BAN_STEPS_HOURS || '24,168,0').map(Number),
    ipBanMaxHours: num(env.IP_BAN_MAX_HOURS, 6),
    ipBanSkipIfShared: num(env.IP_BAN_SKIP_IF_SHARED, 5),
    premiumForAll: env.PREMIUM_FOR_ALL === 'true',
  };
}

const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...NO_STORE, ...headers },
  });

export class Lobby extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.conns = new Map(); // conn.id -> conn (handshake done)
    this.ipCounts = new Map(); // hashed ip -> open connections
    this.adminFails = new Map();
    this.timers = null;
    this.lastOnline = -1;
    this.store = new DOStore(ctx.storage);
    this.matchmaker = new Matchmaker((a, b, common) => this.onMatch(a, b, common));

    ctx.blockConcurrencyWhile(async () => {
      // Without a SECRET setting, make one once and keep it forever, so bans
      // keep matching after restarts.
      let secret = env.SECRET;
      if (!secret) {
        secret = await ctx.storage.get('cfg:secret');
        if (!secret) {
          secret = crypto.randomBytes(32).toString('hex');
          await ctx.storage.put('cfg:secret', secret);
        }
      }
      this.config = makeConfig(env, secret);
      this.moderation = new Moderation(this.store, this.config);
    });
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/ws') return this.accept(request);
    if (url.pathname === '/api/stats') return json({ online: this.conns.size });
    if (url.pathname.startsWith('/api/admin/')) {
      try {
        return await this.admin(request, url.pathname.slice('/api/admin'.length));
      } catch (e) {
        console.error('[admin]', e.message);
        return json({ error: 'server_error' }, 500);
      }
    }
    return new Response('Not found', { status: 404 });
  }

  // ------------------------------------------------------------- sockets
  accept(request) {
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    const pair = new WebSocketPair();
    const ws = pair[1];
    ws.accept();
    const conn = { id: crypto.randomBytes(8).toString('hex'), ws, ip, ready: false, closed: false, data: null };
    conn.helloTimer = setTimeout(() => this.close(conn, 4000, 'timeout'), 10000);
    ws.addEventListener('message', (ev) => {
      this.onMessage(conn, ev.data).catch((e) => console.error('[ws]', e.message));
    });
    ws.addEventListener('close', () => this.onClose(conn));
    ws.addEventListener('error', () => this.onClose(conn));
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  send(conn, obj) {
    if (conn.closed) return;
    try {
      conn.ws.send(JSON.stringify(obj));
    } catch {
      this.onClose(conn);
    }
  }

  emit(conn, e, d) {
    this.send(conn, d === undefined ? { e } : { e, d });
  }

  close(conn, code, reason) {
    try {
      conn.ws.close(code, reason);
    } catch {
      /* already closed */
    }
    this.onClose(conn);
  }

  reject(conn, message, data) {
    this.send(conn, { e: '$err', d: { message, data } });
    this.close(conn, CLOSE_REJECTED, message);
  }

  async hello(conn, d) {
    clearTimeout(conn.helloTimer);
    const deviceId = d && d.deviceId;
    if (typeof deviceId !== 'string' || !/^[a-zA-Z0-9-]{16,64}$/.test(deviceId)) {
      return this.reject(conn, 'bad_request');
    }
    const id = this.moderation.identity(deviceId, conn.ip);
    if ((this.ipCounts.get(id.ip) || 0) >= this.config.maxConnectionsPerIp) return this.reject(conn, 'too_many');
    try {
      const ban = await this.moderation.checkBan(id);
      if (ban) return this.reject(conn, 'banned', publicBan(ban));
    } catch (e) {
      // Storage down: let people in rather than take the whole site offline.
      console.error('[auth] ban check failed:', e.message);
    }
    if (conn.closed) return;
    conn.data = { identity: id, blocked: new Set(), recent: [], pair: null, lastPartner: null, limits: {}, profile: null };
    conn.ready = true;
    this.conns.set(conn.id, conn);
    this.ipCounts.set(id.ip, (this.ipCounts.get(id.ip) || 0) + 1);
    this.emit(conn, '$ok', { id: conn.id });
    this.emit(conn, 'online', this.conns.size);
    this.startTimers();
  }

  onClose(conn) {
    if (conn.closed) return;
    conn.closed = true;
    clearTimeout(conn.helloTimer);
    if (!conn.ready) return;
    this.matchmaker.remove(conn.id);
    this.endPair(conn, 'left');
    this.conns.delete(conn.id);
    const ip = conn.data.identity.ip;
    const n = (this.ipCounts.get(ip) || 1) - 1;
    if (n > 0) this.ipCounts.set(ip, n);
    else this.ipCounts.delete(ip);
    if (!this.conns.size) this.stopTimers();
  }

  startTimers() {
    if (this.timers) return;
    this.timers = [
      setInterval(() => this.matchmaker.tick(), 1500),
      setInterval(() => {
        const n = this.conns.size;
        if (n === this.lastOnline) return;
        this.lastOnline = n;
        for (const c of this.conns.values()) this.emit(c, 'online', n);
      }, 5000),
    ];
  }

  stopTimers() {
    if (!this.timers) return;
    this.timers.forEach(clearInterval);
    this.timers = null;
    this.lastOnline = -1;
  }

  allow(conn, key, max, windowMs) {
    const now = Date.now();
    const limits = conn.data.limits;
    let b = limits[key];
    if (!b || now > b.reset) b = limits[key] = { n: 0, reset: now + windowMs };
    return ++b.n <= max;
  }

  // Premium hook: when subscriptions exist, return true for paying users.
  isPremium(conn) {
    return this.config.premiumForAll;
  }

  // ----------------------------------------------------------- messages
  async onMessage(conn, raw) {
    if (conn.closed) return;
    if (typeof raw !== 'string' || raw.length > 64 * 1024) return this.close(conn, 1009, 'too_big');
    let m;
    try {
      m = JSON.parse(raw);
    } catch {
      return;
    }
    if (!m || typeof m.e !== 'string') return;
    if (!conn.ready) {
      if (m.e === '$hello' && !conn.helloing) {
        conn.helloing = true;
        await this.hello(conn, m.d);
      }
      return;
    }
    const ack = Number.isInteger(m.a) ? (d) => this.send(conn, { a: m.a, d }) : () => {};
    const d = m.d;
    switch (m.e) {
      case '$ping':
        return;
      case 'find':
        return this.onFind(conn, d);
      case 'leave':
        this.matchmaker.remove(conn.id);
        return this.endPair(conn, 'left');
      case 'signal':
        return this.onSignal(conn, d);
      case 'msg':
        return this.onText(conn, d, ack);
      case 'typing':
        return this.onTyping(conn, d);
      case 'report':
        return this.onReport(conn, d, ack);
    }
  }

  onFind(conn, opts) {
    if (!this.allow(conn, 'find', 30, 10000)) return;
    const p = sanitizeProfile(opts);
    if (!p) return;
    this.matchmaker.remove(conn.id);
    this.endPair(conn, 'left');
    conn.data.profile = p;
    this.emit(conn, 'waiting');
    this.matchmaker.add({
      id: conn.id,
      mode: p.mode,
      interests: new Set(p.interests),
      gender: p.gender,
      wantGender: this.isPremium(conn) ? p.wantGender : '',
      country: p.country,
      name: p.name,
      since: Date.now(),
      data: conn.data,
    });
  }

  onSignal(conn, msg) {
    const pair = conn.data.pair;
    if (!pair || pair.mode !== 'video' || !msg || typeof msg !== 'object' || msg.pairId !== pair.pairId) return;
    if (!this.allow(conn, 'signal', 300, 10000)) return;
    const out = cleanSignal(msg);
    const partner = this.conns.get(pair.partnerId);
    if (out && partner) this.emit(partner, 'signal', { pairId: pair.pairId, ...out });
  }

  onText(conn, text, reply) {
    const pair = conn.data.pair;
    if (!pair) return reply({ ok: false });
    if (!this.allow(conn, 'msg', 8, 5000)) return reply({ ok: false, error: 'slow_down' });
    const clean = cleanText(text);
    if (!clean) return reply({ ok: false });
    const partner = this.conns.get(pair.partnerId);
    if (partner) this.emit(partner, 'msg', { pairId: pair.pairId, text: clean });
    reply({ ok: true, text: clean });
  }

  onTyping(conn, on) {
    const pair = conn.data.pair;
    if (!pair || !this.allow(conn, 'typing', 40, 10000)) return;
    const partner = this.conns.get(pair.partnerId);
    if (partner) this.emit(partner, 'typing', { pairId: pair.pairId, on: !!on });
  }

  async onReport(conn, data, reply) {
    if (!this.allow(conn, 'report', 15, HOUR)) return reply({ ok: false, error: 'rate' });
    const reason = data && REASONS.includes(data.reason) ? data.reason : null;
    if (!reason) return reply({ ok: false, error: 'bad_reason' });
    const source = data.source === 'ai' ? 'ai' : 'user';

    // Report the current partner, or the one who just left (flashers skip fast).
    if (conn.data.pair) this.endPair(conn, 'left');
    const target = conn.data.lastPartner;
    if (!target || Date.now() - target.endedAt > 90 * 1000) return reply({ ok: false, error: 'no_partner' });
    if (target.reported) return reply({ ok: true });
    target.reported = true;
    conn.data.blocked.add(target.partnerIdentity.device);
    reply({ ok: true });

    try {
      const tid = target.partnerIdentity;
      const result = await this.moderation.report({
        reporter: conn.data.identity,
        target: tid,
        reason,
        source,
        mode: target.mode,
        durationSec: Math.round((target.endedAt - target.startedAt) / 1000),
        skipIp: (this.ipCounts.get(tid.ip) || 0) >= this.config.ipBanSkipIfShared,
      });
      if (result.banned) this.kickBanned(tid, result.ban);
    } catch (e) {
      console.error('[report] failed:', e.message);
    }
  }

  // ------------------------------------------------------------ pairing
  onMatch(a, b, common) {
    const ca = this.conns.get(a.id);
    const cb = this.conns.get(b.id);
    if (!ca || !cb) {
      if (ca) this.matchmaker.waiting.set(a.id, a);
      if (cb) this.matchmaker.waiting.set(b.id, b);
      return;
    }
    const pairId = crypto.randomBytes(6).toString('hex');
    const startedAt = Date.now();
    ca.data.pair = { partnerId: cb.id, partnerIdentity: cb.data.identity, pairId, startedAt, mode: a.mode };
    cb.data.pair = { partnerId: ca.id, partnerIdentity: ca.data.identity, pairId, startedAt, mode: a.mode };
    this.remember(ca, cb.data.identity.device);
    this.remember(cb, ca.data.identity.device);
    this.emit(ca, 'matched', { pairId, initiator: true, mode: a.mode, country: b.country, name: b.name, common });
    this.emit(cb, 'matched', { pairId, initiator: false, mode: a.mode, country: a.country, name: a.name, common });
  }

  remember(conn, partnerDevice) {
    const r = conn.data.recent;
    r.push(partnerDevice);
    if (r.length > 3) r.shift();
  }

  endPair(conn, reason) {
    const pair = conn.data && conn.data.pair;
    if (!pair) return;
    const now = Date.now();
    conn.data.pair = null;
    conn.data.lastPartner = { ...pair, endedAt: now };
    const partner = this.conns.get(pair.partnerId);
    if (partner && partner.data.pair && partner.data.pair.pairId === pair.pairId) {
      partner.data.pair = null;
      partner.data.lastPartner = {
        partnerId: conn.id,
        partnerIdentity: conn.data.identity,
        pairId: pair.pairId,
        startedAt: pair.startedAt,
        mode: pair.mode,
        endedAt: now,
      };
      this.emit(partner, 'partner_left', { pairId: pair.pairId, reason });
    }
  }

  kickBanned(identity, ban) {
    for (const c of [...this.conns.values()]) {
      if (c.data.identity.device === identity.device) {
        this.matchmaker.remove(c.id);
        this.endPair(c, 'left');
        this.emit(c, 'banned', publicBan(ban));
        this.close(c, CLOSE_KICKED, 'banned');
      }
    }
  }

  // -------------------------------------------------------------- admin
  async admin(request, path) {
    const cfg = this.config;
    if (!cfg.adminToken) return json({ error: 'admin_disabled' }, 404);
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    const now = Date.now();
    const f = this.adminFails.get(ip);
    if (f && f.reset > now && f.n >= 10) return json({ error: 'too_many_attempts' }, 429);
    const given = String(request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const a = crypto.createHash('sha256').update(given).digest();
    const b = crypto.createHash('sha256').update(cfg.adminToken).digest();
    if (!crypto.timingSafeEqual(a, b)) {
      const entry = f && f.reset > now ? f : { n: 0, reset: now + 15 * 60 * 1000 };
      entry.n++;
      this.adminFails.set(ip, entry);
      return json({ error: 'unauthorized' }, 401);
    }

    let body = {};
    if (request.method === 'POST') {
      const text = await request.text();
      if (text.length > 10 * 1024) return json({ error: 'too_large' }, 413);
      try {
        body = JSON.parse(text || '{}') || {};
      } catch {
        return json({ error: 'bad_json' }, 400);
      }
    }

    if (request.method === 'GET' && path === '/overview') {
      const [reports, bans] = await Promise.all([this.moderation.listReports(200), this.moderation.listBans()]);
      let pairs = 0;
      for (const c of this.conns.values()) if (c.data.pair) pairs++;
      return json({
        online: this.conns.size,
        waiting: this.matchmaker.counts(),
        pairs: pairs / 2,
        distinctIps: this.ipCounts.size,
        biggestIpShare: Math.max(0, ...this.ipCounts.values()),
        reports,
        bans,
        settings: {
          reportsToBan: cfg.reportsToBan,
          reportWindowHours: cfg.reportWindowHours,
          banStepsHours: cfg.banStepsHours,
          ipBanMaxHours: cfg.ipBanMaxHours,
          storage: 'cloudflare',
        },
      });
    }

    if (request.method === 'POST' && path === '/ban') {
      const { device, ip: banIp, hours, reason } = body;
      if (typeof device !== 'string' || !/^d_[a-f0-9]{20}$/.test(device)) return json({ error: 'bad_device' }, 400);
      const id = { device, ip: typeof banIp === 'string' && /^i_[a-f0-9]{20}$/.test(banIp) ? banIp : null };
      const h = Number(hours);
      const ban = await this.moderation.ban(id, {
        reason: String(reason || 'manual').slice(0, 60),
        hours: Number.isFinite(h) && h >= 0 ? h : undefined,
        by: 'admin',
        skipIp: !id.ip || (this.ipCounts.get(id.ip) || 0) >= cfg.ipBanSkipIfShared,
      });
      this.kickBanned(id, ban);
      return json({ ok: true, ban });
    }

    if (request.method === 'POST' && path === '/unban') {
      const key = String(body.key || '');
      if (!/^[di]_[a-f0-9]{20}$/.test(key)) return json({ error: 'bad_key' }, 400);
      await this.moderation.unban(key);
      // Lift the IP ban that came with a device ban too.
      if (key.startsWith('d_')) {
        for (const ban of await this.moderation.listBans()) {
          if (ban.kind === 'ip' && ban.device === key) await this.moderation.unban(ban.key);
        }
      }
      return json({ ok: true });
    }

    return json({ error: 'not_found' }, 404);
  }
}
