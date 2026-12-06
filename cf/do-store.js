// Same key/value API as lib/store.js, backed by the Durable Object's own
// storage. Bans and reports survive restarts and redeploys, no Upstash needed.
const MAX_KEYS_PER_DELETE = 128;

export class DOStore {
  constructor(storage) {
    this.s = storage;
  }

  hk(key, field) {
    return `h:${key}:${field}`;
  }

  async deleteKeys(keys) {
    for (let i = 0; i < keys.length; i += MAX_KEYS_PER_DELETE) {
      await this.s.delete(keys.slice(i, i + MAX_KEYS_PER_DELETE));
    }
  }

  async hget(key, field) {
    const v = await this.s.get(this.hk(key, field));
    return v === undefined ? null : v;
  }
  async hset(key, field, value) {
    await this.s.put(this.hk(key, field), String(value));
  }
  async hdel(key, ...fields) {
    if (fields.length) await this.deleteKeys(fields.map((f) => this.hk(key, f)));
  }
  async hgetall(key) {
    const prefix = `h:${key}:`;
    const out = {};
    for (const [k, v] of await this.s.list({ prefix })) out[k.slice(prefix.length)] = v;
    return out;
  }
  async hincrby(key, field, by) {
    const v = Number((await this.hget(key, field)) || 0) + by;
    await this.hset(key, field, v);
    return v;
  }
  async del(key) {
    const keys = [...(await this.s.list({ prefix: `h:${key}:` })).keys()];
    await this.deleteKeys(keys);
    await this.s.delete(`l:${key}`);
  }
  async lpushTrim(key, value, max) {
    const a = (await this.s.get(`l:${key}`)) || [];
    a.unshift(String(value));
    if (a.length > max) a.length = max;
    await this.s.put(`l:${key}`, a);
  }
  async lrange(key, start, stop) {
    const a = (await this.s.get(`l:${key}`)) || [];
    return a.slice(start, stop + 1);
  }
}
