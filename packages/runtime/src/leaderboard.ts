/**
 * Leaderboards (proposal §16): session, daily (streamer's local date) and all-time, keyed by TikTok user id and
 * shown by display name (D8). Updated on every normalized gift (not on actions). Pure: persistence is injected
 * (see leaderboard-fs.ts), so tests and the Studio preview run without touching disk.
 */
import type { GiftEvent } from '@tcg/schema';
import { viewerDisplayName } from '@tcg/schema';

export type LeaderRow = {
  userId: string; uniqueId: string; nickname: string;
  totalCoins: number; totalGifts: number; giftEvents: number;
  firstAt: string; lastAt: string; lastGiftName: string; lastGiftQty: number;
};
export type LedgerRow = {
  eventId: string; wallClock: string; sessionId: string; userId: string; uniqueId: string; nickname: string;
  giftId: string; giftName: string; quantity: number; coinValue: number; totalCoins: number; source: string;
};
export type BoardScope = 'session' | 'daily' | 'alltime';
export type BoardEntryView = { rank: number; userId: string; name: string; coins: number; gifts: number; lastGift: string };
export type BoardView = { scope: BoardScope; label: string; total: number; viewers: number; top: BoardEntryView[]; warning: string | null };

export const LEADER_COLUMNS = ['rank', 'user_id', 'unique_id', 'nickname', 'total_coins', 'total_gifts', 'gift_events', 'first_at', 'last_at', 'last_gift_name', 'last_gift_qty'] as const;
export const LEDGER_COLUMNS = ['event_id', 'wall_clock', 'session_id', 'user_id', 'unique_id', 'nickname', 'gift_id', 'gift_name', 'quantity', 'coin_value', 'total_coins', 'source'] as const;

/** Local calendar date (YYYY-MM-DD) of a wall-clock time, in the machine's time zone (the streamer's day). */
export function localDay(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Simulator gifts have ids `msg:sim-N` (see GiftSimulator). They count for the session board only. */
export const isSimulatedGift = (e: Pick<GiftEvent, 'eventId'>): boolean => e.eventId.startsWith('msg:sim-');

export function ledgerRow(e: GiftEvent, sessionId: string): LedgerRow {
  return {
    eventId: e.eventId, wallClock: e.wallClock, sessionId, userId: e.user.id, uniqueId: e.user.uniqueId ?? '', nickname: e.user.nickname ?? '',
    giftId: e.gift.id, giftName: e.gift.name, quantity: e.quantity, coinValue: e.gift.coinValue, totalCoins: e.totalCoins, source: e.source,
  };
}

// ---------- one board ----------

export class Board {
  readonly rows = new Map<string, LeaderRow>();

  add(r: LedgerRow): void {
    const cur = this.rows.get(r.userId);
    if (!cur) {
      this.rows.set(r.userId, {
        userId: r.userId, uniqueId: r.uniqueId, nickname: r.nickname, totalCoins: r.totalCoins, totalGifts: r.quantity, giftEvents: 1,
        firstAt: r.wallClock, lastAt: r.wallClock, lastGiftName: r.giftName, lastGiftQty: r.quantity,
      });
      return;
    }
    cur.totalCoins += r.totalCoins;
    cur.totalGifts += r.quantity;
    cur.giftEvents += 1;
    if (r.wallClock >= cur.lastAt) {
      cur.lastAt = r.wallClock; cur.lastGiftName = r.giftName; cur.lastGiftQty = r.quantity;
      // display name = latest seen (D8)
      if (r.nickname) cur.nickname = r.nickname;
      if (r.uniqueId) cur.uniqueId = r.uniqueId;
    }
    if (r.wallClock < cur.firstAt) cur.firstAt = r.wallClock;
  }

  /** Sorted by coins, then gifts, then who reached it first. */
  sorted(): LeaderRow[] {
    return [...this.rows.values()].sort((a, b) => b.totalCoins - a.totalCoins || b.totalGifts - a.totalGifts || a.lastAt.localeCompare(b.lastAt) || a.userId.localeCompare(b.userId));
  }

  get totalCoins(): number { let s = 0; for (const r of this.rows.values()) s += r.totalCoins; return s; }

  clear(): void { this.rows.clear(); }

  toCsv(): string {
    return toCsv(LEADER_COLUMNS, this.sorted().map((r, i) => [i + 1, r.userId, r.uniqueId, r.nickname, r.totalCoins, r.totalGifts, r.giftEvents, r.firstAt, r.lastAt, r.lastGiftName, r.lastGiftQty]));
  }

  /** Load a leaderboard CSV written by toCsv() (bad rows are skipped and counted). */
  static fromCsv(text: string): { board: Board; skipped: number } {
    const board = new Board();
    let skipped = 0;
    const rows = parseCsv(text);
    const head = rows.shift()?.map((h) => h.trim()) ?? [];
    const col = (name: string) => head.indexOf(name);
    const iu = col('user_id');
    if (iu < 0) return { board, skipped: rows.length };
    for (const r of rows) {
      const g = (n: string) => unguard(r[col(n)] ?? '');
      const userId = g('user_id');
      const coins = Number(g('total_coins'));
      if (!userId || !Number.isFinite(coins)) { skipped++; continue; }
      board.rows.set(userId, {
        userId, uniqueId: g('unique_id'), nickname: g('nickname'), totalCoins: coins, totalGifts: Number(g('total_gifts')) || 0,
        giftEvents: Number(g('gift_events')) || 0, firstAt: g('first_at'), lastAt: g('last_at'), lastGiftName: g('last_gift_name'), lastGiftQty: Number(g('last_gift_qty')) || 0,
      });
    }
    return { board, skipped };
  }
}

// ---------- the three boards ----------

export type LeaderboardPersistence = {
  /** Append ledger rows (source of truth). */
  appendLedger(rows: LedgerRow[]): void;
  /** Write a derived board (atomic). Throws on failure (e.g. file open in Excel): caller keeps data and warns. */
  writeBoard(scope: BoardScope, key: string, csv: string): Promise<void>;
};

export type LeaderboardsOptions = {
  sessionId: string;
  now: () => Date;
  persistence?: LeaderboardPersistence | undefined;
  /** Boards loaded at startup (all-time, and today's daily). */
  alltime?: Board | undefined;
  daily?: { day: string; board: Board } | undefined;
  topN?: number | undefined;
};

export class Leaderboards {
  readonly sessionId: string;
  readonly session = new Board();
  alltime: Board;
  daily: Board;
  day: string;
  readonly topN: number;
  warning: string | null = null;
  readonly #now: () => Date;
  readonly #persist: LeaderboardPersistence | undefined;
  readonly #seen = new Set<string>();
  readonly #dirty = new Set<BoardScope>();
  #pendingLedger: LedgerRow[] = [];

  constructor(o: LeaderboardsOptions) {
    this.sessionId = o.sessionId;
    this.#now = o.now;
    this.#persist = o.persistence;
    this.topN = o.topN ?? 10;
    this.alltime = o.alltime ?? new Board();
    this.day = localDay(o.now());
    this.daily = o.daily && o.daily.day === this.day ? o.daily.board : new Board();
  }

  /**
   * Count a gift. Returns the scopes that changed. Simulator gifts only touch the session board (they never
   * reach the ledger or the CSV files), so testing never pollutes real viewer history.
   */
  addGift(e: GiftEvent): BoardScope[] {
    if (this.#seen.has(e.eventId)) return [];
    this.#seen.add(e.eventId);
    if (this.#seen.size > 100_000) this.#seen.delete(this.#seen.values().next().value as string);
    const row = ledgerRow(e, this.sessionId);
    this.session.add(row);
    if (isSimulatedGift(e)) return ['session'];
    this.#rollDay();
    this.daily.add(row);
    this.alltime.add(row);
    this.#pendingLedger.push(row);
    for (const s of ['session', 'daily', 'alltime'] as const) this.#dirty.add(s);
    return ['session', 'daily', 'alltime'];
  }

  #rollDay(): void {
    const today = localDay(this.#now());
    if (today === this.day) return;
    // flush yesterday's daily under its own date before starting a new one
    if (this.#dirty.has('daily') && this.#persist) void this.#persist.writeBoard('daily', this.day, this.daily.toCsv()).catch(() => {});
    this.#dirty.delete('daily');
    this.day = today;
    this.daily = new Board();
  }

  board(scope: BoardScope): Board { return scope === 'session' ? this.session : scope === 'daily' ? this.daily : this.alltime; }

  view(scope: BoardScope, mode: 'nickname' | 'nicknameAndHandle' | 'handle' = 'nickname'): BoardView {
    const b = this.board(scope);
    const label = scope === 'session' ? 'This LIVE' : scope === 'daily' ? `Today (${this.day})` : 'All time';
    return {
      scope, label, total: b.totalCoins, viewers: b.rows.size, warning: this.warning,
      top: b.sorted().slice(0, this.topN).map((r, i) => ({
        rank: i + 1, userId: r.userId, name: viewerDisplayName({ id: r.userId, uniqueId: r.uniqueId, nickname: r.nickname }, mode),
        coins: r.totalCoins, gifts: r.totalGifts, lastGift: r.lastGiftName,
      })),
    };
  }

  /** Write the ledger batch and any dirty boards. Errors keep data in memory and set `warning`. */
  async flush(): Promise<void> {
    if (!this.#persist) { this.#dirty.clear(); this.#pendingLedger = []; return; }
    if (this.#pendingLedger.length) {
      const batch = this.#pendingLedger; this.#pendingLedger = [];
      try { this.#persist.appendLedger(batch); } catch (e) { this.#pendingLedger = batch.concat(this.#pendingLedger); this.warning = `Gift ledger not saved: ${msg(e)}`; return; }
    }
    const jobs: [BoardScope, string][] = [];
    if (this.#dirty.has('session')) jobs.push(['session', this.sessionId]);
    if (this.#dirty.has('daily')) jobs.push(['daily', this.day]);
    if (this.#dirty.has('alltime')) jobs.push(['alltime', 'alltime']);
    this.#dirty.clear();
    let failed: string | null = null;
    for (const [scope, key] of jobs) {
      try { await this.#persist.writeBoard(scope, key, this.board(scope).toCsv()); }
      catch (e) { this.#dirty.add(scope); failed = msg(e); }
    }
    this.warning = failed ? `Leaderboard CSV not saved (will retry): ${failed}` : null;
  }

  get dirty(): boolean { return this.#dirty.size > 0 || this.#pendingLedger.length > 0; }

  /** Rebuild daily + all-time from ledger rows (dedupes event ids). The session board is left alone. */
  rebuild(rows: Iterable<LedgerRow>): { rows: number; duplicates: number } {
    const seen = new Set<string>();
    let n = 0, dup = 0;
    const all = new Board(), today = new Board();
    for (const r of rows) {
      if (seen.has(r.eventId)) { dup++; continue; }
      seen.add(r.eventId); n++;
      all.add(r);
      if (localDay(new Date(r.wallClock)) === this.day) today.add(r);
    }
    this.alltime = all; this.daily = today;
    this.#dirty.add('daily'); this.#dirty.add('alltime');
    return { rows: n, duplicates: dup };
  }

  resetSession(): void { this.session.clear(); this.#dirty.add('session'); }
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ---------- CSV ----------

/** Formula-injection guard (§16.3): viewer names are attacker-controlled. */
export function guard(v: string): string { return /^[=+\-@\t\r]/.test(v) ? `'${v}` : v; }
function unguard(v: string): string { return /^'[=+\-@\t\r]/.test(v) ? v.slice(1) : v; }

function cell(v: string | number): string {
  const s = typeof v === 'number' ? String(v) : guard(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** RFC 4180, CRLF, UTF-8 BOM so Excel shows emoji names correctly. */
export function toCsv(header: readonly string[], rows: (string | number)[][]): string {
  return '\uFEFF' + [header.join(','), ...rows.map((r) => r.map(cell).join(','))].join('\r\n') + '\r\n';
}

/** Minimal RFC 4180 parser (quotes, doubled quotes, CRLF/LF, BOM). */
export function parseCsv(text: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [], f = '', q = false;
  const s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (q) {
      if (c === '"') { if (s[i + 1] === '"') { f += '"'; i++; } else q = false; }
      else f += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(f); f = '';
      if (row.length > 1 || row[0] !== '') out.push(row);
      row = [];
    } else f += c;
  }
  if (f !== '' || row.length) { row.push(f); out.push(row); }
  return out;
}

export function ledgerToCsvRows(rows: LedgerRow[]): string {
  return rows.map((r) => [r.eventId, r.wallClock, r.sessionId, r.userId, r.uniqueId, r.nickname, r.giftId, r.giftName, r.quantity, r.coinValue, r.totalCoins, r.source].map(cell).join(',')).join('\r\n') + '\r\n';
}

export function parseLedgerCsv(text: string): LedgerRow[] {
  const rows = parseCsv(text);
  const head = rows.shift() ?? [];
  const ix = (n: string) => head.indexOf(n);
  const out: LedgerRow[] = [];
  for (const r of rows) {
    const g = (n: string) => unguard(r[ix(n)] ?? '');
    const eventId = g('event_id'), userId = g('user_id');
    const totalCoins = Number(g('total_coins'));
    if (!eventId || !userId || !Number.isFinite(totalCoins)) continue;
    out.push({ eventId, wallClock: g('wall_clock'), sessionId: g('session_id'), userId, uniqueId: g('unique_id'), nickname: g('nickname'), giftId: g('gift_id'), giftName: g('gift_name'), quantity: Number(g('quantity')) || 0, coinValue: Number(g('coin_value')) || 0, totalCoins, source: g('source') });
  }
  return out;
}
