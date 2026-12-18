/**
 * TikTok LIVE gift source (proposal §9). Connection logic learned in the Phase 0 real-LIVE tests:
 *  - The room LIVE Studio prepares before "Go Live" is dead; Go Live creates a NEW room id. So: probe the room
 *    first, only open the WebSocket when its status is live (2), and keep probing to follow room changes.
 *  - DEVICE_BLOCKED happens sometimes; a fresh connection instance (new device fingerprint) fixes it.
 *  - Euler free tier can rate-limit: back off for a minute.
 * Read-only and anonymous: no TikTok login or password, ever.
 *
 * The connector library is behind `LiveDriver`, so this state machine is tested with a fake driver and the
 * real one (tiktok-connector.ts) stays a thin adapter.
 */
import type { Clock, TimerHandle } from '@tcg/shared';

export type LiveErrorCode = 'OFFLINE' | 'RATE_LIMIT' | 'DEVICE_BLOCKED' | 'OTHER';
export class LiveError extends Error {
  readonly code: LiveErrorCode;
  constructor(code: LiveErrorCode, message: string) { super(message); this.code = code; this.name = 'LiveError'; }
}

export type RoomProbe = { roomId: string; status?: number | undefined };
export type LiveLinkHandlers = {
  gift(raw: Record<string, unknown>): void;
  viewers(count: number): void;
  ended(): void;
  disconnected(reason: string): void;
};
export interface LiveLink { close(): Promise<void> }
export interface LiveDriver {
  /** Which room the user has right now (throws LiveError OFFLINE when none). */
  probeRoom(): Promise<RoomProbe>;
  /** Open the WebSocket to that room with a FRESH connector instance. */
  open(roomId: string, h: LiveLinkHandlers): Promise<LiveLink>;
}
export type DriverFactory = (username: string, eulerApiKey: string | undefined) => LiveDriver;

export type TikTokState = 'off' | 'waiting' | 'connecting' | 'connected' | 'retrying';
export type TikTokView = {
  state: TikTokState; username: string; roomId: string | null; viewers: number | null;
  message: string; gifts: number; coins: number; connectedAt: string | null; lastGiftAt: string | null; keySet: boolean;
};

export const LIVE_STATUS = 2;
export const ENDED_STATUS = 4;

/** Accepts "name", "@name" or "https://www.tiktok.com/@name/live". Returns '' if invalid. */
export function normalizeUsername(input: string): string {
  let s = String(input ?? '').trim();
  const m = s.match(/tiktok\.com\/@([^/?#]+)/i);
  if (m) s = m[1]!;
  s = s.replace(/^@/, '').trim();
  return /^[A-Za-z0-9._]{2,24}$/.test(s) ? s : '';
}

export type TikTokSourceOptions = {
  clock: Clock;
  factory: DriverFactory;
  /** Where raw gift messages go (GiftPipeline.pushRaw). */
  sink: (raw: Record<string, unknown>) => { status: string; event?: { totalCoins: number } } | unknown;
  onChange?: (v: TikTokView) => void;
  onLog?: (level: 'info' | 'warn', text: string) => void;
  /** Room watchdog interval (ms). */
  watchMs?: number;
};

export class TikTokSource {
  readonly #o: TikTokSourceOptions;
  #driver: LiveDriver | null = null;
  #link: LiveLink | null = null;
  #gen = 0;
  #timer: TimerHandle | null = null;
  #watch: TimerHandle | null = null;
  #backoff = 10_000;
  #blocked = 0;
  #view: TikTokView = { state: 'off', username: '', roomId: null, viewers: null, message: 'Not connected', gifts: 0, coins: 0, connectedAt: null, lastGiftAt: null, keySet: false };

  constructor(o: TikTokSourceOptions) { this.#o = o; }

  view(): TikTokView { return { ...this.#view }; }
  get running(): boolean { return this.#view.state !== 'off'; }

  /** Start listening to @username. Restarts if already running. */
  start(username: string, eulerApiKey?: string): { ok: true } | { ok: false; error: string } {
    const u = normalizeUsername(username);
    if (!u) return { ok: false, error: 'Not a valid TikTok username (letters, numbers, "." or "_", 2-24 chars)' };
    void this.stop(true);
    const gen = ++this.#gen;
    this.#driver = this.#o.factory(u, eulerApiKey || undefined);
    this.#backoff = 10_000;
    this.#blocked = 0;
    this.#set({ username: u, keySet: !!eulerApiKey, state: 'connecting', message: `Checking @${u}'s LIVE room...`, roomId: null, viewers: null, gifts: 0, coins: 0 });
    this.#log('info', `TikTok: connecting to @${u} (Euler key: ${eulerApiKey ? 'yes' : 'free tier'})`);
    void this.#connect(gen);
    return { ok: true };
  }

  async stop(silent = false): Promise<void> {
    this.#gen++;
    this.#clearTimers();
    const link = this.#link; this.#link = null; this.#driver = null;
    if (link) {
      let t: TimerHandle | null = null;
      await Promise.race([link.close().catch(() => {}), new Promise((r) => { t = this.#o.clock.setTimeout(() => r(null), 3000); })]);
      if (t) this.#o.clock.clearTimeout(t);
    }
    if (!silent) { this.#set({ state: 'off', message: 'Disconnected', roomId: null, viewers: null, connectedAt: null }); this.#log('info', 'TikTok: disconnected'); }
  }

  // ---------- internals ----------

  #set(p: Partial<TikTokView>): void { this.#view = { ...this.#view, ...p }; this.#o.onChange?.(this.view()); }
  #log(level: 'info' | 'warn', text: string): void { this.#o.onLog?.(level, text); }
  #live(gen: number): boolean { return gen === this.#gen && this.#driver !== null; }

  #clearTimers(): void {
    if (this.#timer) this.#o.clock.clearTimeout(this.#timer);
    if (this.#watch) this.#o.clock.clearTimeout(this.#watch);
    this.#timer = null; this.#watch = null;
  }

  #retry(gen: number, ms: number, state: TikTokState, message: string): void {
    if (!this.#live(gen)) return;
    this.#set({ state, message });
    if (this.#timer) this.#o.clock.clearTimeout(this.#timer);
    this.#timer = this.#o.clock.setTimeout(() => { this.#timer = null; void this.#connect(gen); }, ms);
  }

  async #connect(gen: number): Promise<void> {
    const d = this.#driver;
    if (!d || !this.#live(gen)) return;
    const u = this.#view.username;
    let room: RoomProbe;
    try { room = await d.probeRoom(); } catch (e) {
      if (!this.#live(gen)) return;
      const le = asLiveError(e);
      if (le.code === 'OFFLINE') this.#retry(gen, 15_000, 'waiting', `@${u} is not LIVE yet. Checking again every 15 s...`);
      else if (le.code === 'RATE_LIMIT') this.#retry(gen, 60_000, 'retrying', 'Euler Stream rate limit (free tier). Waiting 60 s. An Euler API key helps.');
      else this.#retry(gen, 15_000, 'retrying', `Could not check the room: ${firstLine(le.message)} (retry in 15 s)`);
      return;
    }
    if (!this.#live(gen)) return;
    if (room.status !== undefined && room.status !== LIVE_STATUS) {
      const why = room.status === ENDED_STATUS ? 'stream ended' : 'room prepared but not live yet';
      this.#retry(gen, 10_000, 'waiting', `Room ${room.roomId}: ${why}. Press Go Live in TikTok LIVE Studio. Checking every 10 s...`);
      return;
    }
    // close the old link first: a fresh instance per attempt = fresh device fingerprint
    const old = this.#link; this.#link = null;
    if (old) void old.close().catch(() => {});
    this.#set({ state: 'connecting', message: `Room ${room.roomId} is LIVE. Connecting...`, roomId: room.roomId });
    try {
      const link = await d.open(room.roomId, {
        gift: (raw) => { if (this.#live(gen)) this.#onGift(raw); },
        viewers: (n) => { if (this.#live(gen)) this.#set({ viewers: n }); },
        ended: () => { if (this.#live(gen)) { this.#log('info', 'TikTok: stream ended by host'); this.#set({ message: 'Stream ended. Waiting for a new LIVE...' }); } },
        disconnected: (reason) => {
          if (!this.#live(gen) || this.#link !== link) return;
          this.#link = null;
          this.#log('warn', `TikTok: disconnected (${reason || 'no reason'}). Reconnecting...`);
          this.#scheduleReconnect(gen);
        },
      });
      if (!this.#live(gen)) { void link.close().catch(() => {}); return; }
      this.#link = link;
      this.#backoff = 10_000;
      this.#blocked = 0;
      this.#set({ state: 'connected', message: `Connected to room ${room.roomId}. Listening for gifts.`, connectedAt: this.#o.clock.wallClock().toISOString() });
      this.#log('info', `TikTok: connected to @${u} room ${room.roomId}`);
      this.#startWatch(gen, room.roomId);
    } catch (e) {
      if (!this.#live(gen)) return;
      const le = asLiveError(e);
      if (le.code === 'DEVICE_BLOCKED') {
        this.#blocked++;
        const ms = this.#blocked <= 3 ? 3_000 : 30_000;
        this.#retry(gen, ms, 'retrying', `TikTok rejected the device fingerprint (DEVICE_BLOCKED, try ${this.#blocked}). Retrying with a new one...`);
      } else if (le.code === 'OFFLINE') this.#retry(gen, 30_000, 'waiting', `@${u} has no LIVE room open. Retrying in 30 s...`);
      else if (le.code === 'RATE_LIMIT') this.#retry(gen, 60_000, 'retrying', 'Euler Stream rate limit (free tier). Waiting 60 s. An Euler API key helps.');
      else { this.#log('warn', `TikTok: connect failed: ${firstLine(le.message)}`); this.#scheduleReconnect(gen, `Connect failed: ${firstLine(le.message)}`); }
    }
  }

  #scheduleReconnect(gen: number, why = 'Disconnected'): void {
    const ms = this.#backoff;
    this.#backoff = Math.min(this.#backoff * 2, 60_000);
    if (this.#watch) { this.#o.clock.clearTimeout(this.#watch); this.#watch = null; }
    this.#retry(gen, ms, 'retrying', `${why}. Reconnecting in ${Math.round(ms / 1000)} s...`);
  }

  /** Every 30 s: follow the room (Go Live after connecting creates a new room id). */
  #startWatch(gen: number, roomId: string): void {
    if (this.#watch) this.#o.clock.clearTimeout(this.#watch);
    const tick = async () => {
      this.#watch = null;
      if (!this.#live(gen) || this.#view.state !== 'connected') return;
      try {
        const r = await this.#driver!.probeRoom();
        if (!this.#live(gen) || this.#view.state !== 'connected') return;
        if (r.roomId !== roomId) {
          this.#log('info', `TikTok: room changed (${roomId} -> ${r.roomId}), reconnecting to the new room`);
          void this.#connect(gen);
          return;
        }
      } catch { /* probe failed; try next round */ }
      if (this.#live(gen)) this.#watch = this.#o.clock.setTimeout(() => void tick(), this.#o.watchMs ?? 30_000);
    };
    this.#watch = this.#o.clock.setTimeout(() => void tick(), this.#o.watchMs ?? 30_000);
  }

  #onGift(raw: Record<string, unknown>): void {
    const r = this.#o.sink(raw) as { status?: string; event?: { totalCoins: number } } | undefined;
    if (r?.status === 'emit') this.#set({ gifts: this.#view.gifts + 1, coins: this.#view.coins + (r.event?.totalCoins ?? 0), lastGiftAt: this.#o.clock.wallClock().toISOString() });
  }
}

function asLiveError(e: unknown): LiveError {
  if (e instanceof LiveError) return e;
  const m = e instanceof Error ? e.message : String(e);
  return new LiveError(classify(m), m);
}

/** Map connector error text to a code (the real adapter also checks error classes). */
export function classify(message: string): LiveErrorCode {
  if (/DEVICE_BLOCKED/i.test(message)) return 'DEVICE_BLOCKED';
  if (/rate.?limit|too many requests|\b429\b/i.test(message)) return 'RATE_LIMIT';
  if (/offline|isn't online|not online|no live|user_not_found_live/i.test(message)) return 'OFFLINE';
  return 'OTHER';
}

const firstLine = (s: string) => s.split('\n')[0]!.slice(0, 200);
