'use strict';
// Reports, automatic bans and ban checks.
// People are identified by a hashed device ID (from the browser) and a hashed
// IP address. Raw IPs are never stored.
const crypto = require('crypto');

// How much one report counts toward a ban. "minor" weighs more so that
// suspected children are removed fastest.
const REASON_WEIGHT = { nudity: 1, minor: 2, harassment: 0.5, spam: 0.5 };
const REASONS = Object.keys(REASON_WEIGHT);
const HOUR = 3600 * 1000;

class Moderation {
  constructor(store, config) {
    this.store = store;
    this.config = config;
    this.cache = new Map(); // key -> { ban, exp }
  }

  hash(prefix, value) {
    return (
      prefix +
      crypto.createHmac('sha256', this.config.secret).update(String(value)).digest('hex').slice(0, 20)
    );
  }

  identity(deviceId, ip) {
    return { device: this.hash('d_', deviceId), ip: this.hash('i_', ip) };
  }

  async getBan(key) {
    const now = Date.now();
    const cached = this.cache.get(key);
    if (cached && cached.exp > now) {
      if (!cached.ban || cached.ban.until === null || cached.ban.until > now) return cached.ban;
    }
    let ban = null;
    const raw = await this.store.hget('bans', key);
    if (raw) {
      try {
        ban = JSON.parse(raw);
      } catch {
        ban = null;
      }
      if (ban && ban.until !== null && ban.until <= now) {
        ban = null;
        this.store.hdel('bans', key).catch(() => {});
      }
    }
    this.cache.set(key, { ban, exp: now + 60 * 1000 });
    if (this.cache.size > 10000) this.cache.delete(this.cache.keys().next().value);
    return ban;
  }

  async checkBan(id) {
    return (await this.getBan(id.device)) || (await this.getBan(id.ip));
  }

  /**
   * Ban a person. Without `hours`, the length escalates with each ban:
   * BAN_STEPS_HOURS (default 1 day, then 1 week, then permanent).
   */
  async ban(id, { reason, hours, by = 'auto', skipIp = false }) {
    let durationH = hours;
    if (durationH === undefined) {
      const strikes = await this.store.hincrby('strikes', id.device, 1);
      const steps = this.config.banStepsHours;
      durationH = steps[Math.min(strikes - 1, steps.length - 1)];
    }
    const now = Date.now();
    const deviceBan = {
      until: durationH > 0 ? now + durationH * HOUR : null,
      reason,
      by,
      at: now,
      kind: 'device',
    };
    await this.store.hset('bans', id.device, JSON.stringify(deviceBan));
    this.cache.delete(id.device);

    const ipMax = this.config.ipBanMaxHours;
    if (id.ip && !skipIp && ipMax > 0) {
      const ipH = durationH > 0 ? Math.min(durationH, ipMax) : ipMax;
      const ipBan = { until: now + ipH * HOUR, reason, by, at: now, kind: 'ip', device: id.device };
      await this.store.hset('bans', id.ip, JSON.stringify(ipBan));
      this.cache.delete(id.ip);
    }
    await this.store.del('rep:' + id.device);
    return deviceBan;
  }

  async unban(key) {
    await this.store.hdel('bans', key);
    this.cache.delete(key);
  }

  /**
   * Record a report. Distinct reporters (by IP) within the window add up;
   * when the total reaches REPORTS_TO_BAN the target is banned.
   */
  async report({ reporter, target, reason, source, mode, durationSec, skipIp }) {
    const now = Date.now();
    const weight = REASON_WEIGHT[reason] ?? 0.5;
    const record = {
      id: crypto.randomBytes(4).toString('hex'),
      at: now,
      reason,
      source,
      mode,
      durationSec,
      target: target.device,
      targetIp: target.ip,
      reporter: reporter.device,
    };
    await this.store.lpushTrim('reports', JSON.stringify(record), 1000);

    // One vote per reporter IP, so one person with many tabs can't ban anyone.
    const repKey = 'rep:' + target.device;
    await this.store.hset(repKey, reporter.ip, JSON.stringify({ at: now, w: weight }));
    const all = await this.store.hgetall(repKey);
    const windowMs = this.config.reportWindowHours * HOUR;
    let score = 0;
    const stale = [];
    for (const [field, value] of Object.entries(all)) {
      let entry;
      try {
        entry = JSON.parse(value);
      } catch {
        stale.push(field);
        continue;
      }
      if (now - entry.at > windowMs) stale.push(field);
      else score += entry.w;
    }
    if (stale.length) await this.store.hdel(repKey, ...stale);

    if (score >= this.config.reportsToBan) {
      const ban = await this.ban(target, { reason: `auto: ${reason}`, by: 'auto', skipIp });
      return { banned: true, ban, score };
    }
    return { banned: false, score };
  }

  async listReports(limit = 200) {
    const rows = await this.store.lrange('reports', 0, limit - 1);
    return rows
      .map((r) => {
        try {
          return JSON.parse(r);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  }

  async listBans() {
    const all = await this.store.hgetall('bans');
    const now = Date.now();
    const out = [];
    const expired = [];
    for (const [key, raw] of Object.entries(all)) {
      let ban;
      try {
        ban = JSON.parse(raw);
      } catch {
        continue;
      }
      if (ban.until !== null && ban.until <= now) expired.push(key);
      else out.push({ key, ...ban });
    }
    if (expired.length) this.store.hdel('bans', ...expired).catch(() => {});
    return out.sort((a, b) => b.at - a.at);
  }
}

module.exports = { Moderation, REASONS };
