/**
 * Live session: one run + the gift pipeline + the simulator, driven by host commands from the game view
 * and the control panel. It owns no sockets (see server.ts): it just tells listeners which topics changed.
 */
import { CommandSchema, newRun, type Command, type Content, type EngineEvent, type RunState } from '@tcg/mode-roguelike';
import {
  EngineBridge, GiftPipeline, GiftSimulator,
  type PipelineEvent, type PipelineJournal, type RuleSet, type SimGift, type SimUser,
} from '@tcg/gift-pipeline';
import type { Clock, TimerHandle } from '@tcg/shared';
import type { Topic } from '@tcg/protocol';
import { z } from 'zod';
import { viewerDisplayName } from '@tcg/schema';
import { buildFx, type FxBatch } from './fx.ts';
import { defaultVisual, patchVisual, visualView, type VisualPort, type VisualSettings } from './visual.ts';
import { buildGameView, buildQueueView, describeEvent, type LogEntry, type LogKind } from './view.ts';
import { Leaderboards, isSimulatedGift, type BoardScope, type LedgerRow } from './leaderboard.ts';
import { TikTokSource, type DriverFactory } from './tiktok.ts';
import { applyRuleSwitches, buildRulesView } from './rules-view.ts';
import { CATALOG_MAX_AGE_MS, emptyCatalog, indexByName, mergeGifts, type CatalogGift, type GiftCatalog, type GiftCatalogPort } from './gift-catalog.ts';
import { checkIconUrl, emptyGiftIcons, iconFor, learnTikTokIcon, setCustomIcon, type GiftIconData, type GiftIconPort } from './gift-icons.ts';

export type GiftAlert = { seq: number; at: string; name: string; gift: string; qty: number; coins: number; iconUrl: string | null; simulated: boolean };

/** Saved per-rule ON/OFF switches (rules-view.ts RuleSwitchFile in the real app). */
export interface RuleSwitchPort {
  load(): Record<string, boolean>;
  save(sw: Record<string, boolean>): Promise<void>;
}

/** Saved TikTok connection settings (settings.ts in the real app, a stub in tests). */
export interface TikTokSettingsPort {
  peek(): { username: string; keySet: boolean };
  load(): Promise<{ username: string; eulerKey: string | undefined }>;
  save(username: string, eulerKey: string | undefined): Promise<void>;
}

/** Overlay pages served by the runtime (all .html: TikTok LIVE Studio Link source rule). */
export const OVERLAYS = [
  { path: '/overlay/action-queue.html', name: 'Gift action queue', size: '480x720' },
  { path: '/overlay/super-attack-meter.html', name: 'Super Attack meter', size: '480x140' },
  { path: '/overlay/super-attack-popup.html', name: 'Super Attack popup', size: '1280x400' },
  { path: '/overlay/gift-alert.html', name: 'Gift alert', size: '900x220' },
  { path: '/overlay/leaderboard.html', name: 'Leaderboard (this LIVE)', size: '480x640' },
  { path: '/overlay/leaderboard-daily.html', name: 'Leaderboard (today)', size: '480x640' },
  { path: '/overlay/leaderboard-alltime.html', name: 'Leaderboard (all time)', size: '480x640' },
  { path: '/overlay/all-queues.html', name: 'All-in-one (queue + meter)', size: '480x900' },
  { path: '/overlay/gift-rules.html', name: 'Gift rules (what each gift does)', size: '560x720' },
] as const;

/** Gifts offered by the control panel's simulator (TikTok coin values). Custom gifts can be sent too. */
export const SIM_GIFTS: SimGift[] = [
  { id: 'g-rose', name: 'Rose', coinValue: 1, streakable: true },
  { id: 'g-tiktok', name: 'TikTok', coinValue: 1, streakable: true },
  { id: 'g-heart', name: 'Finger Heart', coinValue: 5, streakable: true },
  { id: 'g-perfume', name: 'Perfume', coinValue: 20 },
  { id: 'g-doughnut', name: 'Doughnut', coinValue: 30 },
  { id: 'g-hat', name: 'Hat and Mustache', coinValue: 99 },
  { id: 'g-lion', name: 'Lion', coinValue: 29999 },
];
export const SIM_VIEWERS: SimUser[] = [
  { id: '7001', uniqueId: 'oreo_fan', nickname: 'Oreo' },
  { id: '7002', uniqueId: 'bob_handle', nickname: 'Bob' },
  { id: '7003', uniqueId: 'cici99', nickname: 'Cici' },
];

const Viewer = z.object({ id: z.string().min(1).max(64), nickname: z.string().min(1).max(64), uniqueId: z.string().max(64).optional() });
const Gift = z.object({ id: z.string().min(1).max(64), name: z.string().min(1).max(64), coinValue: z.number().int().min(1).max(100000), streakable: z.boolean().optional() });

/** Host commands accepted over the WebSocket (`command` frames). */
export const SessionCommands = {
  'game.command': z.object({ cmd: CommandSchema }),
  'game.newRun': z.object({ difficulty: z.string().max(40).optional(), seed: z.string().max(60).optional(), character: z.string().max(60).optional() }),
  'sim.gift': z.object({ viewer: Viewer, gift: Gift, qty: z.number().int().min(1).max(1000).default(1) }),
  'sim.streak': z.object({ viewer: Viewer, gift: Gift, count: z.number().int().min(1).max(200).default(5), gapMs: z.number().int().min(20).max(5000).default(200) }),
  'superAttack.threshold': z.object({ value: z.number().int().min(1).max(1000) }),
  'superAttack.enabled': z.object({ value: z.boolean() }),
  'actions.pause': z.object({}),
  'actions.resume': z.object({}),
  'gifts.pause': z.object({}),
  'gifts.resume': z.object({}),
  'queue.cancel': z.object({ id: z.string() }),
  'queue.clear': z.object({}),
  'queue.skipNext': z.object({}),
  'tiktok.connect': z.object({ username: z.string().max(200).optional(), eulerKey: z.string().max(500).optional(), remember: z.boolean().default(true) }),
  'tiktok.disconnect': z.object({}),
  'leaderboard.resetSession': z.object({}),
  'leaderboard.rebuild': z.object({}),
  'rules.setEnabled': z.object({ id: z.string().max(64), value: z.boolean() }),
  /** Custom icon link for one gift (null / '' = back to TikTok's own icon). */
  'giftIcons.set': z.object({ gift: z.string().min(1).max(64), url: z.string().max(2000).nullable() }),
  'giftIcons.showOnOverlay': z.object({ value: z.boolean() }),
  /** Download TikTok's official gift list again now. */
  'giftIcons.refreshCatalog': z.object({}),
  'visual.set': z.object({ patch: z.record(z.string(), z.unknown()) }),
  'visual.reset': z.object({ part: z.enum(['all', 'theme', 'overlays']).default('all') }),
  /** Ask every game view / overlay to play a test sound or animation (control panel "Test" buttons). */
  'visual.test': z.object({ what: z.enum(['hit', 'gift', 'super', 'block', 'victory']) }),
} as const;
export type SessionCommandName = keyof typeof SessionCommands;

export type SessionOptions = {
  content: Content;
  rules: RuleSet;
  clock: Clock;
  journal?: PipelineJournal | undefined;
  difficulty?: string | undefined;
  character?: string | undefined;
  seed?: string | undefined;
  /** Interval for running immediate gift actions (ms). 0 = caller drives `step()` (tests). */
  stepMs?: number | undefined;
  leaderboards?: Leaderboards | undefined;
  /** Ledger rows for "Rebuild leaderboards" (reads every session's gift_ledger.csv). */
  readLedgers?: (() => LedgerRow[]) | undefined;
  /** Leaderboard CSV flush interval (ms). */
  flushMs?: number | undefined;
  tiktokDriver?: DriverFactory | undefined;
  tiktokSettings?: TikTokSettingsPort | undefined;
  ruleSwitches?: RuleSwitchPort | undefined;
  visual?: VisualPort | undefined;
  giftIcons?: GiftIconPort | undefined;
  giftCatalog?: GiftCatalogPort | undefined;
};

export class LiveSession {
  readonly content: Content;
  readonly clock: Clock;
  readonly pipeline: GiftPipeline;
  readonly sim: GiftSimulator;
  bridge: EngineBridge;
  difficulty: string;
  character: string | undefined;
  readonly #log: LogEntry[] = [];
  #logSeq = 0;
  readonly #listeners = new Set<(topics: Set<Topic>) => void>();
  #dirty = new Set<Topic>();
  #flushTimer: TimerHandle | null = null;
  #stepTimer: TimerHandle | null = null;
  readonly #stepMs: number;
  #running = false;
  readonly leaderboards: Leaderboards;
  readonly tiktok: TikTokSource | null;
  readonly #settings: TikTokSettingsPort | undefined;
  readonly #readLedgers: (() => LedgerRow[]) | undefined;
  readonly #flushMs: number;
  #lbTimer: TimerHandle | null = null;
  readonly #alerts: GiftAlert[] = [];
  readonly #fx: FxBatch[] = [];
  #fxSeq = 0;
  #alertSeq = 0;
  readonly #baseRules: RuleSet;
  #switches: Record<string, boolean>;
  readonly #switchPort: RuleSwitchPort | undefined;
  #visual: VisualSettings;
  readonly #visualPort: VisualPort | undefined;
  #icons: GiftIconData;
  readonly #iconPort: GiftIconPort | undefined;
  readonly #catalogPort: GiftCatalogPort | undefined;
  #catalog: GiftCatalog;
  #catalogIndex: Map<string, CatalogGift>;
  #catalogBusy = false;
  #catalogError: string | null = null;

  constructor(o: SessionOptions) {
    this.content = o.content;
    this.clock = o.clock;
    this.difficulty = o.difficulty ?? 'normal';
    this.character = o.character;
    this.#stepMs = o.stepMs ?? 100;
    this.#baseRules = o.rules;
    this.#switchPort = o.ruleSwitches;
    this.#switches = o.ruleSwitches?.load() ?? {};
    this.#visualPort = o.visual;
    this.#visual = o.visual?.load() ?? defaultVisual();
    this.#iconPort = o.giftIcons;
    this.#icons = o.giftIcons?.load() ?? emptyGiftIcons();
    this.#catalogPort = o.giftCatalog;
    this.#catalog = o.giftCatalog?.load() ?? emptyCatalog();
    this.#catalogIndex = indexByName(this.#catalog.gifts);
    this.pipeline = new GiftPipeline({ clock: o.clock, rules: applyRuleSwitches(o.rules, this.#switches), journal: o.journal, source: 'tiktok-live-connector' });
    this.sim = new GiftSimulator((raw) => this.pipeline.pushRaw(raw), o.clock);
    this.leaderboards = o.leaderboards ?? new Leaderboards({ sessionId: 'session', now: () => o.clock.wallClock() });
    this.#readLedgers = o.readLedgers;
    this.#flushMs = o.flushMs ?? 5000;
    this.#settings = o.tiktokSettings;
    this.tiktok = o.tiktokDriver ? new TikTokSource({
      clock: o.clock, factory: o.tiktokDriver,
      sink: (raw) => this.pipeline.pushRaw(raw),
      onChange: () => this.#touch('connection.tiktok'),
      onLog: (level, text) => this.log(level === 'warn' ? 'warning' : 'system', text),
    }) : null;
    this.bridge = this.#makeBridge(o.seed);
    this.pipeline.on((e) => this.#onPipeline(e));
    this.log('system', `New run (${this.difficulty}, seed ${this.bridge.state.seed})`);
  }

  // ---------- lifecycle ----------

  start(): void {
    if (this.#running || this.#stepMs <= 0) return;
    this.#running = true;
    const loop = () => { if (!this.#running) return; this.step(); this.#stepTimer = this.clock.setTimeout(loop, this.#stepMs); };
    this.#stepTimer = this.clock.setTimeout(loop, this.#stepMs);
  }

  stop(): void {
    this.#running = false;
    if (this.#stepTimer) this.clock.clearTimeout(this.#stepTimer);
    if (this.#flushTimer) this.clock.clearTimeout(this.#flushTimer);
    if (this.#lbTimer) this.clock.clearTimeout(this.#lbTimer);
    this.#stepTimer = null; this.#flushTimer = null; this.#lbTimer = null;
  }

  /** Every official gift (name, coins, icon), one entry per name, for pickers. */
  giftCatalog(): CatalogGift[] { return [...this.#catalogIndex.values()]; }

  /** Update the official gift list from TikTok when it is older than a day (or `force`). Never throws. */
  async refreshGiftCatalog(force = false): Promise<void> {
    const port = this.#catalogPort;
    if (!port || this.#catalogBusy) return;
    const now = this.clock.wallClock();
    if (!force && now.getTime() - Date.parse(this.#catalog.fetchedAt) < CATALOG_MAX_AGE_MS) return;
    this.#catalogBusy = true;
    this.#touch('rules.gift');
    try {
      const fresh = await port.fetch();
      this.#catalog = { version: 1, fetchedAt: now.toISOString(), gifts: mergeGifts(fresh, this.#catalog.gifts) };
      this.#catalogIndex = indexByName(this.#catalog.gifts);
      this.#catalogError = null;
      this.log('system', `TikTok gift list updated (${fresh.length} gifts)`);
      await port.save(this.#catalog).catch((e: unknown) => this.log('warning', `Could not save the gift list: ${String(e)}`));
    } catch (e) {
      this.#catalogError = e instanceof Error ? e.message : String(e);
      this.log('warning', `Could not update the TikTok gift list (${this.#catalogError}). Using the saved list.`);
    } finally {
      this.#catalogBusy = false;
      this.#touch('rules.gift');
    }
  }

  /** Graceful exit: stop timers, disconnect TikTok, write leaderboards. */
  async shutdown(): Promise<void> {
    this.stop();
    await this.tiktok?.stop(true);
    await this.leaderboards.flush();
  }

  /** Run one due immediate gift action (if any). */
  step(): void {
    const before = this.bridge.state;
    const r = this.bridge.step();
    if (!r) return;
    if (r.ok) { this.#logEvents(r.events); this.#pushFx('gift', before, r.events, 0); this.#touch('game.state', 'queues.actions', 'queues.superAttack'); }
  }

  // ---------- views ----------

  view(topic: Topic): unknown {
    switch (topic) {
      case 'game.state': return buildGameView(this.content, this.bridge.state);
      case 'game.log': return this.#log.slice(-150);
      case 'game.fx': return this.#fx.slice(-30);
      case 'settings.visual': return visualView(this.#visual);
      case 'queues.actions':
      case 'queues.aggregation':
      case 'queues.gifts': return buildQueueView(this.pipeline, this.bridge.state);
      case 'queues.superAttack': return this.pipeline.superAttack.view();
      case 'leaderboard.session': return this.leaderboards.view('session');
      case 'leaderboard.daily': return this.leaderboards.view('daily');
      case 'leaderboard.alltime': return this.leaderboards.view('alltime');
      case 'alerts.gift': return this.#alerts.slice(-20);
      case 'rules.gift': return buildRulesView(this.content, this.pipeline.rules, SIM_GIFTS, this.#icons, this.#catalogIndex, {
        count: this.#catalogIndex.size, fetchedAt: this.#catalog.gifts.length ? this.#catalog.fetchedAt : null, refreshing: this.#catalogBusy, error: this.#catalogError,
      });
      case 'connection.tiktok': {
        const saved = this.#settings?.peek() ?? { username: '', keySet: false };
        const v = this.tiktok?.view();
        return { available: !!this.tiktok, savedUsername: saved.username, savedKey: saved.keySet, ...(v ?? { state: 'off', message: 'TikTok connection not available in this mode' }) };
      }
      case 'runtime.health': return { ok: true, difficulty: this.difficulty, gifts: SIM_GIFTS, viewers: SIM_VIEWERS, overlays: OVERLAYS, difficulties: this.content.dungeon.difficulties.map((d) => d.id), characters: [...this.content.characters.values()].map((c) => ({ id: c.id, name: c.name, description: c.description, maxHp: c.maxHp })) };
      default: return null;
    }
  }

  onChange(fn: (topics: Set<Topic>) => void): () => void {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  }

  // ---------- commands ----------

  handle(name: string, args: unknown): { ok: true } | { ok: false; error: string } {
    if (!Object.hasOwn(SessionCommands, name)) return { ok: false, error: `Unknown command ${name}` };
    const parsed = SessionCommands[name as SessionCommandName].safeParse(args ?? {});
    if (!parsed.success) return { ok: false, error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') };
    const a = parsed.data as Record<string, unknown>;
    const p = this.pipeline;
    switch (name as SessionCommandName) {
      case 'game.command': return this.hostCommand(a.cmd as Command);
      case 'game.newRun': {
        const diff = (a.difficulty as string | undefined) ?? this.difficulty;
        if (!this.content.dungeon.difficulties.some((d) => d.id === diff)) return { ok: false, error: `Unknown difficulty ${diff}` };
        const ch = (a.character as string | undefined) ?? this.character;
        if (ch !== undefined && !this.content.characters.has(ch)) return { ok: false, error: `Unknown character ${ch}` };
        this.difficulty = diff;
        this.character = ch;
        this.bridge = this.#makeBridge(a.seed as string | undefined);
        p.actions.clear(() => true, 'newRun');
        p.superAttack.update(p.actions);
        this.log('system', `New run (${diff}, seed ${this.bridge.state.seed})`);
        this.#touch('game.state', 'queues.actions', 'queues.superAttack', 'runtime.health');
        return { ok: true };
      }
      case 'sim.gift': this.sim.gift(a.viewer as SimUser, a.gift as SimGift, a.qty as number); break;
      case 'sim.streak': this.sim.streak(a.viewer as SimUser, a.gift as SimGift, Array.from({ length: a.count as number }, (_, i) => i + 1), a.gapMs as number); break;
      case 'superAttack.threshold': p.setSuperAttackThreshold(a.value as number); this.log('super', `Super Attack threshold = ${String(a.value)}`); break;
      case 'superAttack.enabled': p.superAttack.setEnabled(a.value as boolean, p.actions); this.log('super', `Super Attack ${a.value ? 'ON' : 'OFF'}`); break;
      case 'actions.pause': p.pauseActions(); this.log('system', 'Gift actions PAUSED'); break;
      case 'actions.resume': p.resumeActions(); this.log('system', 'Gift actions resumed'); break;
      case 'gifts.pause': p.pauseGifts(); this.log('system', 'Gift intake PAUSED (gifts are buffered)'); break;
      case 'gifts.resume': p.resumeGifts(); this.log('system', 'Gift intake resumed'); break;
      case 'queue.cancel': if (!p.actions.cancel(a.id as string)) return { ok: false, error: 'No such waiting action' }; break;
      case 'queue.clear': this.log('system', `Cleared ${p.actions.clear()} actions`); break;
      case 'queue.skipNext': { const s = p.actions.skipNext(); if (s) this.log('system', `Skipped: ${s.label}`); break; }
      case 'tiktok.connect': { void this.#connectTikTok(a.username as string | undefined, a.eulerKey as string | undefined, a.remember as boolean); return { ok: true }; }
      case 'tiktok.disconnect': { if (this.tiktok) void this.tiktok.stop(); return { ok: true }; }
      case 'rules.setEnabled': {
        const id = a.id as string;
        const rule = this.#baseRules.rules.find((x) => x.id === id);
        if (!rule) return { ok: false, error: `No gift rule ${id}` };
        const on = a.value as boolean;
        if (on === rule.enabled) delete this.#switches[id]; else this.#switches[id] = on;
        p.setRuleSet({ ...applyRuleSwitches(this.#baseRules, this.#switches), superAttack: p.superAttack.settings }); // keep the live Super Attack threshold
        void this.#switchPort?.save({ ...this.#switches }).catch((e: unknown) => this.log('warning', `Could not save rule switch: ${String(e)}`));
        this.log('system', `Gift rule ${on ? 'ON' : 'OFF'}: ${rule.name}`);
        this.#touch('rules.gift', 'queues.actions');
        return { ok: true };
      }
      case 'giftIcons.set': {
        const u = checkIconUrl(a.url as string | null);
        if (!u.ok) return { ok: false, error: u.error };
        this.#setIcons(setCustomIcon(this.#icons, a.gift as string, u.value));
        return { ok: true };
      }
      case 'giftIcons.showOnOverlay': this.#setIcons({ ...this.#icons, showOnOverlay: a.value as boolean }); return { ok: true };
      case 'giftIcons.refreshCatalog': {
        if (!this.#catalogPort) return { ok: false, error: 'The TikTok gift list is not available in this mode' };
        void this.refreshGiftCatalog(true);
        return { ok: true };
      }
      case 'visual.set': {
        const r = patchVisual(this.#visual, a.patch);
        if (!r.ok) return { ok: false, error: r.error };
        this.#setVisual(r.value);
        return { ok: true };
      }
      case 'visual.reset': {
        const d = defaultVisual();
        const part = a.part as string;
        this.#setVisual(part === 'all' ? d : part === 'theme' ? { ...this.#visual, theme: d.theme } : { ...this.#visual, overlays: {} });
        return { ok: true };
      }
      case 'visual.test': {
        const what = a.what as string;
        const fx: FxBatch['fx'] = what === 'gift' ? [{ t: 'gift', label: 'Test gift action', who: ['Oreo'] }, { t: 'hit', target: 'player', hp: 0, blocked: 0, dodged: true, gift: true, source: null }]
          : what === 'super' ? [{ t: 'super', count: 5 }] : what === 'block' ? [{ t: 'block', target: 'player', amount: 10 }]
          : what === 'victory' ? [{ t: 'end', result: 'victory' }] : [{ t: 'hit', target: 'player', hp: 6, blocked: 2, dodged: false, gift: false, source: null }];
        this.#fx.push({ seq: ++this.#fxSeq, at: this.clock.wallClock().toISOString(), source: 'host', fx, test: true });
        this.#touch('game.fx');
        return { ok: true };
      }
      case 'leaderboard.resetSession': this.leaderboards.resetSession(); this.log('system', 'Session leaderboard reset'); this.#touchBoards(['session']); return { ok: true };
      case 'leaderboard.rebuild': {
        if (!this.#readLedgers) return { ok: false, error: 'Rebuild needs the gift ledger files (not available in this mode)' };
        const r = this.leaderboards.rebuild(this.#readLedgers());
        this.log('system', `Leaderboards rebuilt from ${r.rows} ledger rows (${r.duplicates} duplicates skipped)`);
        this.#touchBoards(['daily', 'alltime']);
        return { ok: true };
      }
    }
    p.superAttack.update(p.actions);
    this.#touch('queues.actions', 'queues.superAttack', 'game.state');
    return { ok: true };
  }

  hostCommand(cmd: Command): { ok: true } | { ok: false; error: string } {
    const before = this.bridge.state;
    const r = this.bridge.hostCommand(cmd);
    if (!r.ok) return { ok: false, error: r.error };
    this.#pushFx('host', before, r.events, r.burst?.actionIds.length ?? 0);
    if (r.burst) this.log('super', `SUPER ATTACK! ${r.burst.actionIds.length} action${r.burst.actionIds.length === 1 ? "" : "s"} fired, monsters skip their turn`);
    this.#logEvents(r.events);
    this.#touch('game.state', 'queues.actions', 'queues.superAttack');
    return { ok: true };
  }

  log(kind: LogKind, text: string): void {
    this.#log.push({ seq: ++this.#logSeq, at: this.clock.wallClock().toISOString(), kind, text });
    if (this.#log.length > 300) this.#log.splice(0, this.#log.length - 300);
    this.#touch('game.log');
  }

  // ---------- internals ----------

  /** Start TikTok with the given (or saved) username/key; optionally remember them. */
  async #connectTikTok(username: string | undefined, eulerKey: string | undefined, remember: boolean): Promise<void> {
    if (!this.tiktok) { this.log('warning', 'TikTok connection is not available in this mode'); return; }
    let saved: { username: string; eulerKey: string | undefined } = { username: '', eulerKey: undefined };
    try { if (this.#settings) saved = await this.#settings.load(); } catch (e) { this.log('warning', `Could not read saved TikTok settings: ${String(e)}`); }
    const user = username?.trim() || saved.username;
    const key = eulerKey === undefined ? saved.eulerKey : (eulerKey.trim() || undefined);
    const r = this.tiktok.start(user, key);
    if (!r.ok) { this.log('warning', `TikTok: ${r.error}`); this.#touch('connection.tiktok'); return; }
    if (remember && this.#settings) {
      try { await this.#settings.save(this.tiktok.view().username, eulerKey === undefined ? undefined : eulerKey.trim()); }
      catch (e) { this.log('warning', `Could not save TikTok settings: ${String(e)}`); }
      this.#touch('connection.tiktok');
    }
  }

  #touchBoards(scopes: BoardScope[]): void {
    this.#touch(...scopes.map((s) => `leaderboard.${s}` as Topic));
    if (this.#lbTimer || !this.leaderboards.dirty) return;
    this.#lbTimer = this.clock.setTimeout(() => {
      this.#lbTimer = null;
      const before = this.leaderboards.warning;
      void this.leaderboards.flush().then(() => {
        if (this.leaderboards.warning && this.leaderboards.warning !== before) this.log('warning', this.leaderboards.warning);
        if (this.leaderboards.warning !== before) this.#touch('leaderboard.session', 'leaderboard.daily', 'leaderboard.alltime');
        if (this.leaderboards.dirty) this.#touchBoards([]);
      });
    }, this.#flushMs);
  }

  #setIcons(d: GiftIconData): void {
    this.#icons = d;
    void this.#iconPort?.save(d).catch((e: unknown) => this.log('warning', `Could not save gift icons: ${String(e)}`));
    this.#touch('rules.gift');
  }

  #onGiftReceived(ev: import('@tcg/schema').GiftEvent): void {
    if (!isSimulatedGift(ev)) { const learned = learnTikTokIcon(this.#icons, ev.gift.name, ev.gift.iconUrl, ev.gift.id); if (learned) this.#setIcons(learned); }
    const scopes = this.leaderboards.addGift(ev);
    if (scopes.length) this.#touchBoards(scopes);
    this.#alerts.push({
      seq: ++this.#alertSeq, at: this.clock.wallClock().toISOString(),
      name: viewerDisplayName(ev.user), gift: ev.gift.name, qty: ev.quantity, coins: ev.totalCoins,
      iconUrl: iconFor(this.#icons, ev.gift.name, this.#catalogIndex) ?? ev.gift.iconUrl ?? null, simulated: isSimulatedGift(ev),
    });
    if (this.#alerts.length > 50) this.#alerts.splice(0, this.#alerts.length - 50);
    this.#touch('alerts.gift');
  }

  #makeBridge(seed: string | undefined): EngineBridge {
    const state = newRun(this.content, { seed: seed ?? String(Math.floor(this.clock.wallClock().getTime() % 1e9)), difficultyId: this.difficulty, characterId: this.character }).state;
    return new EngineBridge({ content: this.content, state, pipeline: this.pipeline, clock: this.clock });
  }

  #pushFx(source: FxBatch['source'], before: RunState, events: EngineEvent[], burst: number): void {
    const fx = buildFx(this.content, before, this.bridge.state, events, (id) => {
      const a = this.pipeline.actions.get(id);
      return a ? { label: a.label, who: [...new Set(a.contributors.map((c) => viewerDisplayName({ id: c.userId, uniqueId: c.uniqueId, nickname: c.nickname })))] } : null;
    }, burst);
    if (!fx.length) return;
    this.#fx.push({ seq: ++this.#fxSeq, at: this.clock.wallClock().toISOString(), source, fx });
    if (this.#fx.length > 60) this.#fx.splice(0, this.#fx.length - 60);
    this.#touch('game.fx');
  }

  #setVisual(v: VisualSettings): void {
    this.#visual = v;
    void this.#visualPort?.save(v).catch((e: unknown) => this.log('warning', `Could not save look & sound settings: ${String(e)}`));
    this.#touch('settings.visual');
  }

  #logEvents(events: EngineEvent[]): void {
    const s = this.bridge.state;
    for (const e of events) { const d = describeEvent(this.content, s, e); if (d) this.log(d.kind, d.text); }
  }

  #onPipeline(e: PipelineEvent): void {
    switch (e.type) {
      case 'gift':
        if (e.entry.status === 'received') {
          this.log('gift', `${viewerDisplayName(e.entry.event.user)} sent ${e.entry.event.quantity}x ${e.entry.event.gift.name} (${e.entry.event.totalCoins} coins)`);
          this.#onGiftReceived(e.entry.event);
        }
        this.#touch('queues.actions');
        break;
      case 'bucket': this.#touch('queues.actions'); break;
      case 'queue':
        if (e.event.type === 'added') this.log('action', `Queued: ${e.event.action.label}`);
        else if (e.event.type === 'status' && (e.event.action.status === 'expired' || e.event.action.status === 'cancelled')) this.log('action', `${e.event.action.status}: ${e.event.action.label}`);
        else if (e.event.type === 'warning') this.log('warning', e.event.message);
        this.#touch('queues.actions', 'game.state');
        break;
      case 'superAttack':
        if (e.change === 'armed') this.log('super', 'SUPER ATTACK READY! Next attack fires everything');
        this.#touch('queues.superAttack');
        break;
      case 'limited': this.log('warning', `Limited (${e.reason})`); break;
      case 'warning': this.log('warning', e.message); break;
      default: break;
    }
  }

  /** Coalesce change notifications (many pipeline events per gift → one broadcast). */
  #touch(...topics: Topic[]): void {
    for (const t of topics) this.#dirty.add(t);
    if (this.#flushTimer) return;
    this.#flushTimer = this.clock.setTimeout(() => {
      this.#flushTimer = null;
      const d = this.#dirty; this.#dirty = new Set();
      for (const fn of this.#listeners) fn(d);
    }, 16);
  }
}
