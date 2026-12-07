'use strict';
// Waiting room. Pairs people in the same mode (video/text), preferring shared
// interests, never re-pairing someone with a person they reported.

const RELAX_AFTER_MS = 5000; // after this, match even without shared interests
const RECENT_GRACE_MS = 10000; // after this, allow re-meeting a recent partner

class Matchmaker {
  constructor(onMatch) {
    this.onMatch = onMatch;
    this.waiting = new Map(); // socket.id -> entry
  }

  /** entry: { id, mode, interests:Set, gender, wantGender, since, data } */
  add(entry) {
    this.waiting.set(entry.id, entry);
    this.tryMatch(entry);
  }

  remove(id) {
    this.waiting.delete(id);
  }

  has(id) {
    return this.waiting.has(id);
  }

  counts() {
    let video = 0;
    let text = 0;
    for (const e of this.waiting.values()) e.mode === 'video' ? video++ : text++;
    return { video, text };
  }

  compatible(a, b, now) {
    if (a.id === b.id || a.mode !== b.mode) return false;
    const da = a.data.identity.device;
    const db = b.data.identity.device;
    // Two tabs of one browser share a device id. They may meet only when both
    // have waited a while (tryMatch also prefers anyone else), so a lone
    // visitor testing with two tabs is not left searching forever.
    if (da === db && (now - a.since <= RELAX_AFTER_MS || now - b.since <= RELAX_AFTER_MS)) return false;
    if (a.data.blocked.has(db) || b.data.blocked.has(da)) return false;
    if (a.wantGender && a.wantGender !== b.gender) return false;
    if (b.wantGender && b.wantGender !== a.gender) return false;
    const recent = a.data.recent.includes(db) || b.data.recent.includes(da);
    if (recent && (now - a.since < RECENT_GRACE_MS || now - b.since < RECENT_GRACE_MS)) return false;
    return true;
  }

  tryMatch(a) {
    if (!this.waiting.has(a.id)) return false;
    const now = Date.now();
    let best = null;
    let bestCommon = [];
    let sameDevice = null; // last resort: another tab of the same browser
    for (const b of this.waiting.values()) {
      if (!this.compatible(a, b, now)) continue;
      if (b.data.identity.device === a.data.identity.device) {
        sameDevice = sameDevice || b;
        continue;
      }
      const common = [...a.interests].filter((i) => b.interests.has(i));
      const noInterests = a.interests.size === 0 && b.interests.size === 0;
      const relaxed = now - a.since > RELAX_AFTER_MS || now - b.since > RELAX_AFTER_MS;
      if (!common.length && !noInterests && !relaxed) continue;
      if (!best || common.length > bestCommon.length) {
        best = b;
        bestCommon = common;
        if (common.length || noInterests) break; // first good match wins (FIFO)
      }
    }
    if (!best && sameDevice) {
      best = sameDevice;
      bestCommon = [...a.interests].filter((i) => sameDevice.interests.has(i));
    }
    if (!best) return false;
    this.waiting.delete(a.id);
    this.waiting.delete(best.id);
    this.onMatch(a, best, bestCommon);
    return true;
  }

  /** Called periodically so waiting people get relaxed matching. */
  tick() {
    for (const entry of [...this.waiting.values()]) this.tryMatch(entry);
  }
}

module.exports = { Matchmaker };
