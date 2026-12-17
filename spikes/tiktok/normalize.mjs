// Gift normalizer spike (proposal §9.4 "delta normalization" and §12 dedupe).
// Pure logic, no I/O, so it is unit-tested in normalize.test.mjs.
//
// Input: a raw WebcastGiftMessage from tiktok-live-connector (v3 proto shape).
// Output: one normalized GiftEvent per *new* unit of gifting, or a reason why nothing was emitted.
//
// Why: streakable gifts (gift.type === 1, e.g. Rose combos) fire several events during one streak with a
// CUMULATIVE repeatCount, then a final one with repeatEnd. Counting every event double-counts; counting only
// repeatEnd is correct but slow. We emit the delta (repeatCount - lastSeen) immediately instead.

import { createHash } from 'node:crypto';

/** @param {{ streakTimeoutMs?: number, dedupeSize?: number, now?: () => number }} [opts] */
export function createGiftNormalizer(opts = {}) {
  const streakTimeoutMs = opts.streakTimeoutMs ?? 20_000;
  const dedupeSize = opts.dedupeSize ?? 50_000;
  const now = opts.now ?? (() => Date.now());

  /** streakKey -> { last: number, updatedAt: number } */
  const streaks = new Map();
  /** insertion-ordered set used as a bounded LRU of seen event ids */
  const seen = new Set();
  let seq = 0;

  function remember(id) {
    seen.add(id);
    if (seen.size > dedupeSize) seen.delete(seen.values().next().value);
  }

  /**
   * @param {any} raw
   * @returns {{ status: 'emit', event: object } | { status: 'duplicate' | 'zeroDelta' | 'invalid', eventId?: string, reason?: string }}
   */
  function push(raw) {
    if (!raw || typeof raw !== 'object') return { status: 'invalid', reason: 'not an object' };

    const user = extractUser(raw.user);
    const gift = extractGift(raw);
    if (!gift.id) return { status: 'invalid', reason: 'missing giftId' };

    const repeatCount = toInt(raw.repeatCount) || 1;
    const repeatEnd = !!raw.repeatEnd; // number in v3 proto, boolean in legacy mode
    const groupId = str(raw.groupId) || '0';

    const eventId = makeEventId(raw, user.id, gift.id, groupId, repeatCount, repeatEnd);
    if (seen.has(eventId)) return { status: 'duplicate', eventId };
    remember(eventId);

    let quantity;
    let streak;
    if (gift.streakable) {
      const key = `${user.id}:${gift.id}:${groupId}`;
      const prev = streaks.get(key);
      let last = prev ? prev.last : 0;
      // repeatCount went down: a new streak started without us seeing the previous end
      if (repeatCount < last) last = 0;
      quantity = repeatCount - last;
      if (repeatEnd) streaks.delete(key);
      else streaks.set(key, { last: repeatCount, updatedAt: now() });
      streak = { key, repeatCount, ended: repeatEnd };
      if (quantity <= 0) return { status: 'zeroDelta', eventId };
    } else {
      // non-streak gifts: one event = one send of repeatCount (usually 1)
      quantity = repeatCount;
    }

    const event = {
      eventId,
      seq: ++seq,
      source: 'tiktok-live-connector',
      receivedAt: now(),
      wallClock: new Date().toISOString(),
      user,
      gift,
      quantity,
      streak,
      totalCoins: quantity * gift.coinValue,
    };
    return { status: 'emit', event };
  }

  /** Drop streaks whose end event never arrived (viewer left, packet lost). Call every few seconds. */
  function sweep() {
    const cutoff = now() - streakTimeoutMs;
    let removed = 0;
    for (const [key, s] of streaks) {
      if (s.updatedAt < cutoff) { streaks.delete(key); removed++; }
    }
    return removed;
  }

  return { push, sweep, get openStreaks() { return streaks.size; } };
}

function extractUser(u) {
  u = u || {};
  return {
    id: str(u.userId ?? u.id) || 'unknown',
    uniqueId: str(u.uniqueId ?? u.displayId) || '',
    nickname: str(u.nickname) || '',
    avatarUrl: u.avatarThumb?.urlList?.[0] || u.profilePictureUrl || undefined,
  };
}

function extractGift(raw) {
  const g = raw.gift || {};
  const ext = raw.extendedGiftInfo || {};
  const type = toInt(g.type ?? raw.giftType ?? ext.type);
  return {
    id: str(raw.giftId || g.id || ext.id),
    name: str(g.name || ext.name || raw.giftName) || 'Unknown gift',
    iconUrl: g.image?.urlList?.[0] || g.icon?.urlList?.[0] || ext.image?.url_list?.[0] || undefined,
    // "diamondCount" in webcast data; community convention: equals the gift's coin price. See proposal §9.5.
    coinValue: toInt(g.diamondCount ?? ext.diamond_count ?? raw.diamondCount) || 0,
    streakable: type === 1,
  };
}

function makeEventId(raw, userId, giftId, groupId, repeatCount, repeatEnd) {
  const msgId = str(raw.common?.msgId ?? raw.msgId);
  if (msgId && msgId !== '0') return `msg:${msgId}`;
  const h = createHash('sha1').update(`${userId}|${giftId}|${groupId}|${repeatCount}|${repeatEnd ? 1 : 0}`).digest('hex');
  return `h:${h.slice(0, 20)}`;
}

function str(v) { return v === undefined || v === null ? '' : String(v); }
function toInt(v) { const n = Number(v); return Number.isFinite(n) ? Math.trunc(n) : 0; }
