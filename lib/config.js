'use strict';
// All settings come from environment variables (or a local .env file).
// See .env.example for what each one does.
const path = require('path');

const env = process.env;
const num = (v, d) => {
  const n = Number(v);
  return v !== undefined && v !== '' && Number.isFinite(n) ? n : d;
};
const list = (v) => String(v || '').split(',').map((s) => s.trim()).filter(Boolean);

const config = {
  port: num(env.PORT, 3000),
  isProd: env.NODE_ENV === 'production',

  siteName: env.SITE_NAME || 'OmegleX',
  publicUrl: String(env.PUBLIC_URL || '').replace(/\/+$/, ''),
  contactEmail: env.CONTACT_EMAIL || 'contact@example.com',

  // Used to hash IPs and device IDs. Keep it secret and never change it,
  // otherwise existing bans stop matching. In production without SECRET, a
  // random one is made at each start (stored bans then reset on restart).
  secret:
    env.SECRET ||
    (env.NODE_ENV === 'production'
      ? require('crypto').randomBytes(32).toString('hex')
      : 'dev-only-secret-change-me'),
  adminToken: env.ADMIN_TOKEN || '',

  // How many reverse proxies sit in front of the app (Render = 1).
  trustProxyHops: num(env.TRUST_PROXY_HOPS, 1),
  maxConnectionsPerIp: num(env.MAX_CONNECTIONS_PER_IP, 30),

  // Moderation
  reportsToBan: num(env.REPORTS_TO_BAN, 3),
  reportWindowHours: num(env.REPORT_WINDOW_HOURS, 24),
  // 1st ban, 2nd ban, 3rd+ ban. 0 = permanent.
  banStepsHours: list(env.BAN_STEPS_HOURS || '24,168,0').map(Number),
  ipBanMaxHours: num(env.IP_BAN_MAX_HOURS, 6),
  // Skip IP bans when this many people share the IP (mobile carrier NAT).
  ipBanSkipIfShared: num(env.IP_BAN_SKIP_IF_SHARED, 5),

  // WebRTC relay (TURN). Optional but strongly recommended for mobile users.
  turn: {
    urls: list(env.TURN_URLS),
    username: env.TURN_USERNAME || '',
    credential: env.TURN_CREDENTIAL || '',
  },
  cfTurn: {
    keyId: env.CF_TURN_KEY_ID || '',
    apiToken: env.CF_TURN_API_TOKEN || '',
  },

  // Persistent storage for bans/reports. Without Upstash, a JSON file is used.
  upstash: {
    url: String(env.UPSTASH_REDIS_REST_URL || '').replace(/\/+$/, ''),
    token: env.UPSTASH_REDIS_REST_TOKEN || '',
  },
  dataFile: env.DATA_FILE || path.join(__dirname, '..', 'data', 'moderation.json'),

  // Premium (gender filter). Nothing grants premium yet; this flag turns the
  // filter on for everyone, which is handy for testing.
  premiumForAll: env.PREMIUM_FOR_ALL === 'true',
};

if (config.isProd && !env.SECRET) {
  console.warn('[config] SECRET is not set: using a random one until the next restart.');
}
if (!config.adminToken) {
  console.warn('[config] ADMIN_TOKEN is not set: the /admin panel is disabled.');
}

module.exports = config;
