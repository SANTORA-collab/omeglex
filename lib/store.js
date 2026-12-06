'use strict';
// Tiny key/value layer with two backends:
//  - Upstash Redis (free tier, survives restarts) when UPSTASH_* is set
//  - a local JSON file otherwise (fine for development)
const fs = require('fs');
const path = require('path');

const PREFIX = 'sm:';

class FileStore {
  constructor(file) {
    this.file = file;
    this.h = {};
    this.l = {};
    this.timer = null;
    try {
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      this.h = data.h || {};
      this.l = data.l || {};
    } catch {
      /* first run */
    }
  }

  save() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp';
      fs.writeFile(tmp, JSON.stringify({ h: this.h, l: this.l }), (err) => {
        if (err) return console.error('[store] save failed', err.message);
        fs.rename(tmp, this.file, () => {});
      });
    }, 300);
  }

  async hget(key, field) {
    const h = this.h[key];
    return h && field in h ? h[field] : null;
  }
  async hset(key, field, value) {
    (this.h[key] ||= {})[field] = String(value);
    this.save();
  }
  async hdel(key, ...fields) {
    const h = this.h[key];
    if (!h) return;
    for (const f of fields) delete h[f];
    if (!Object.keys(h).length) delete this.h[key];
    this.save();
  }
  async hgetall(key) {
    return { ...(this.h[key] || {}) };
  }
  async hincrby(key, field, by) {
    const h = (this.h[key] ||= {});
    const v = Number(h[field] || 0) + by;
    h[field] = String(v);
    this.save();
    return v;
  }
  async del(key) {
    delete this.h[key];
    delete this.l[key];
    this.save();
  }
  async lpushTrim(key, value, max) {
    const a = (this.l[key] ||= []);
    a.unshift(String(value));
    if (a.length > max) a.length = max;
    this.save();
  }
  async lrange(key, start, stop) {
    return (this.l[key] || []).slice(start, stop + 1);
  }
}

class UpstashStore {
  constructor(url, token) {
    this.url = url;
    this.token = token;
  }

  async request(pathname, body) {
    const res = await fetch(this.url + pathname, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });
    const json = await res.json();
    if (!res.ok || json.error) throw new Error('Upstash: ' + (json.error || res.status));
    return json;
  }
  async cmd(...args) {
    return (await this.request('', args)).result;
  }
  async pipeline(cmds) {
    return this.request('/pipeline', cmds);
  }

  hget(key, field) {
    return this.cmd('HGET', PREFIX + key, field);
  }
  async hset(key, field, value) {
    await this.cmd('HSET', PREFIX + key, field, String(value));
  }
  async hdel(key, ...fields) {
    if (fields.length) await this.cmd('HDEL', PREFIX + key, ...fields);
  }
  async hgetall(key) {
    const flat = (await this.cmd('HGETALL', PREFIX + key)) || [];
    const out = {};
    for (let i = 0; i < flat.length; i += 2) out[flat[i]] = flat[i + 1];
    return out;
  }
  async hincrby(key, field, by) {
    return Number(await this.cmd('HINCRBY', PREFIX + key, field, by));
  }
  async del(key) {
    await this.cmd('DEL', PREFIX + key);
  }
  async lpushTrim(key, value, max) {
    await this.pipeline([
      ['LPUSH', PREFIX + key, String(value)],
      ['LTRIM', PREFIX + key, 0, max - 1],
    ]);
  }
  async lrange(key, start, stop) {
    return (await this.cmd('LRANGE', PREFIX + key, start, stop)) || [];
  }
}

function createStore(config) {
  if (config.upstash.url && config.upstash.token) {
    console.log('[store] using Upstash Redis');
    return new UpstashStore(config.upstash.url, config.upstash.token);
  }
  console.log('[store] using local file', config.dataFile);
  return new FileStore(config.dataFile);
}

module.exports = { createStore };
