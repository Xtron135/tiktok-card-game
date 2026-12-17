/**
 * Raw connector message → normalized GiftEvent (proposal §9.4, §12). Ported from the Phase 0 spike, now typed
 * and with an injected clock. Same code for the real TikTok adapter and the simulator.
 *
 * Streakable gifts (giftType 1) send a CUMULATIVE repeatCount several times, then repeatEnd. We emit the delta
 * immediately (no double counting, no waiting for the end). A replay after a reconnect gives delta 0 or a
 * duplicate id → ignored.
 */
import type { Clock } from '@tcg/shared';
import type { GiftEvent } from '@tcg/schema';

export type NormalizeResult =
  | { status: 'emit'; event: GiftEvent }
  | { status: 'duplicate' | 'zeroDelta'; eventId: string }
  | { status: 'invalid'; reason: string };

export type NormalizerOptions = {
  source?: string;
  streakTimeoutMs?: number;
  dedupeSize?: number;
  /** Gift catalog overrides: gift id → coin value. */
  valueOverrides?: Record<string, number>;
};

/** 53-bit FNV-1a style hash → base36. Deterministic, dependency-free (works in Node and browsers). */
export function stableHash(s: string): string {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619);
    h2 = Math.imul(h2 ^ c, 2246822519);
  }
  return ((h2 >>> 0) * 0x200000 + ((h1 >>> 0) & 0x1fffff)).toString(36);
}

/** Bounded insertion-ordered set (LRU of seen ids). */
export class SeenIds {
  readonly #set = new Set<string>();
  readonly max: number;
  constructor(max = 50_000) { this.max = max; }
  has(id: string): boolean { return this.#set.has(id); }
  add(id: string): void {
    this.#set.add(id);
    if (this.#set.size > this.max) this.#set.delete(this.#set.values().next().value as string);
  }
  get size(): number { return this.#set.size; }
  ids(): string[] { return [...this.#set]; }
}

type Raw = Record<string, unknown>;
const str = (v: unknown): string => (v === undefined || v === null ? '' : String(v));
const int = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? Math.trunc(n) : 0; };
const obj = (v: unknown): Raw => (v && typeof v === 'object' ? (v as Raw) : {});
const firstUrl = (v: unknown): string | undefined => {
  const o = obj(v);
  const list = (o.urlList ?? o.url_list) as unknown;
  return Array.isArray(list) && typeof list[0] === 'string' ? list[0] : undefined;
};

export class GiftNormalizer {
  readonly #clock: Clock;
  readonly #opts: Required<Omit<NormalizerOptions, 'valueOverrides'>> & { valueOverrides: Record<string, number> };
  readonly #streaks = new Map<string, { last: number; updatedAt: number }>();
  readonly seen: SeenIds;
  #seq = 0;

  constructor(clock: Clock, opts: NormalizerOptions = {}) {
    this.#clock = clock;
    this.#opts = { source: opts.source ?? 'tiktok-live-connector', streakTimeoutMs: opts.streakTimeoutMs ?? 20_000, dedupeSize: opts.dedupeSize ?? 50_000, valueOverrides: opts.valueOverrides ?? {} };
    this.seen = new SeenIds(this.#opts.dedupeSize);
  }

  setValueOverrides(v: Record<string, number>): void { this.#opts.valueOverrides = v; }

  /** Restore the seq counter and seen ids after a restart (from the gift journal). */
  restore(lastSeq: number, ids: Iterable<string>): void {
    this.#seq = Math.max(this.#seq, lastSeq);
    for (const id of ids) this.seen.add(id);
  }

  push(input: unknown): NormalizeResult {
    if (!input || typeof input !== 'object') return { status: 'invalid', reason: 'not an object' };
    const raw = input as Raw;
    const u = obj(raw.user);
    const user = {
      id: str(u.userId ?? u.id) || 'unknown',
      uniqueId: str(u.uniqueId ?? u.displayId),
      nickname: str(u.nickname),
      ...(firstUrl(u.avatarThumb) ?? (typeof u.profilePictureUrl === 'string' ? u.profilePictureUrl : undefined)
        ? { avatarUrl: firstUrl(u.avatarThumb) ?? (u.profilePictureUrl as string) } : {}),
    };
    const g = obj(raw.gift);
    const ext = obj(raw.extendedGiftInfo);
    const giftId = str(raw.giftId || g.id || ext.id);
    if (!giftId) return { status: 'invalid', reason: 'missing giftId' };
    const type = int(g.type ?? raw.giftType ?? ext.type);
    const override = this.#opts.valueOverrides[giftId];
    const icon = firstUrl(g.image) ?? firstUrl(g.icon) ?? firstUrl(ext.image);
    const gift = {
      id: giftId,
      name: str(g.name || ext.name || raw.giftName) || 'Unknown gift',
      ...(icon ? { iconUrl: icon } : {}),
      // "diamondCount" in webcast data = the gift's coin price by community convention (proposal §9.5)
      coinValue: Math.max(0, override ?? int(g.diamondCount ?? ext.diamond_count ?? raw.diamondCount)),
      streakable: type === 1,
    };
    const repeatCount = Math.max(1, int(raw.repeatCount) || 1);
    const repeatEnd = !!raw.repeatEnd;
    const groupId = str(raw.groupId) || '0';
    const common = obj(raw.common);
    const msgId = str(common.msgId ?? raw.msgId);
    const eventId = msgId
      ? `msg:${msgId}`
      : `h:${stableHash([this.#opts.source, user.id, giftId, groupId, repeatCount, repeatEnd ? 1 : 0, str(common.createTime ?? raw.createTime)].join('|'))}`;
    if (this.seen.has(eventId)) return { status: 'duplicate', eventId };
    this.seen.add(eventId);

    let quantity = repeatCount;
    let streak: GiftEvent['streak'];
    if (gift.streakable) {
      const key = `${user.id}:${giftId}:${groupId}`;
      const prev = this.#streaks.get(key);
      let last = prev?.last ?? 0;
      if (repeatCount < last) last = 0; // a new streak began without us seeing the end of the previous one
      quantity = repeatCount - last;
      if (repeatEnd) this.#streaks.delete(key);
      else this.#streaks.set(key, { last: Math.max(last, repeatCount), updatedAt: this.#clock.now() });
      streak = { key, repeatCount, ended: repeatEnd };
      if (quantity <= 0) return { status: 'zeroDelta', eventId };
    }
    const event: GiftEvent = {
      eventId,
      seq: ++this.#seq,
      source: this.#opts.source,
      receivedAt: this.#clock.now(),
      wallClock: this.#clock.wallClock().toISOString(),
      user,
      gift,
      quantity,
      ...(streak ? { streak } : {}),
      totalCoins: quantity * gift.coinValue,
    };
    return { status: 'emit', event };
  }

  /** Forget streaks whose end never arrived. Call every few seconds. */
  sweep(): number {
    const cutoff = this.#clock.now() - this.#opts.streakTimeoutMs;
    let n = 0;
    for (const [k, s] of this.#streaks) if (s.updatedAt < cutoff) { this.#streaks.delete(k); n++; }
    return n;
  }

  get openStreaks(): number { return this.#streaks.size; }
}
