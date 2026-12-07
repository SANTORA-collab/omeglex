'use strict';
// Input cleaning shared by the Node server (server.js) and the Cloudflare
// version (cf/lobby.js).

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
    name: cleanName(o.name),
    gender: o.gender === 'm' || o.gender === 'f' ? o.gender : 'x',
    wantGender: o.wantGender === 'm' || o.wantGender === 'f' ? o.wantGender : '',
    country: typeof o.country === 'string' && /^[A-Z]{2}$/.test(o.country) ? o.country : '',
  };
}

// Links are the #1 tool of spammers and scammers: strip them from messages.
const LINK_RE =
  /\b(?:https?:\/\/|www\.)\S+|\b[\w-]+(?:\.[\w-]+)*\.(?:com|net|org|io|me|ma|co|ly|gg|xyz|site|link|club|app|live|tv|info|biz|fr|es|ru|cc|to|top|online|shop|vip)\b(?:\/\S*)?/gi;

// Control characters and bidi overrides (used to disguise text).
const CONTROL_RE = /[\u0000-\u0008\u000B-\u001F\u007F‪-‮⁦-⁩]/g;

// Nickname shown to the partner: letters, digits, spaces and . _ ' - only,
// no links and no long digit runs (phone numbers), at most 20 characters.
function cleanName(s) {
  if (typeof s !== 'string') return '';
  return s
    .normalize('NFKC')
    .replace(CONTROL_RE, '')
    .replace(LINK_RE, '')
    .replace(/[^\p{L}\p{M}\p{N} ._'-]/gu, '')
    .replace(/\d{5,}/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 20)
    .trim();
}

function cleanText(t) {
  if (typeof t !== 'string') return '';
  return t.replace(CONTROL_RE, '').trim().slice(0, 500).replace(LINK_RE, '[link]');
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

const publicBan = (ban) => ({ until: ban.until, reason: String(ban.reason || '').replace(/^auto: /, '') });

module.exports = { sanitizeProfile, cleanName, cleanText, cleanSignal, publicBan };
