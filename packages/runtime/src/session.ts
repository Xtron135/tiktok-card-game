/**
 * Live session: one run + the gift pipeline + the simulator, driven by host commands from the game view
 * and the control panel. It owns no sockets (see server.ts): it just tells listeners which topics changed.
 */
import { CommandSchema, newRun, type Command, type Content, type EngineEvent } from '@tcg/mode-roguelike';
import {
  EngineBridge, GiftPipeline, GiftSimulator,
  type PipelineEvent, type PipelineJournal, type RuleSet, type SimGift, type SimUser,
} from '@tcg/gift-pipeline';
import type { Clock, TimerHandle } from '@tcg/shared';
import type { Topic } from '@tcg/protocol';
import { z } from 'zod';
import { buildGameView, buildQueueView, describeEvent, type LogEntry, type LogKind } from './view.ts';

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
  'game.newRun': z.object({ difficulty: z.string().max(40).optional(), seed: z.string().max(60).optional() }),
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
} as const;
export type SessionCommandName = keyof typeof SessionCommands;

export type SessionOptions = {
  content: Content;
  rules: RuleSet;
  clock: Clock;
  journal?: PipelineJournal | undefined;
  difficulty?: string | undefined;
  seed?: string | undefined;
  /** Interval for running immediate gift actions (ms). 0 = caller drives `step()` (tests). */
  stepMs?: number | undefined;
};

export class LiveSession {
  readonly content: Content;
  readonly clock: Clock;
  readonly pipeline: GiftPipeline;
  readonly sim: GiftSimulator;
  bridge: EngineBridge;
  difficulty: string;
  readonly #log: LogEntry[] = [];
  #logSeq = 0;
  readonly #listeners = new Set<(topics: Set<Topic>) => void>();
  #dirty = new Set<Topic>();
  #flushTimer: TimerHandle | null = null;
  #stepTimer: TimerHandle | null = null;
  readonly #stepMs: number;
  #running = false;

  constructor(o: SessionOptions) {
    this.content = o.content;
    this.clock = o.clock;
    this.difficulty = o.difficulty ?? 'normal';
    this.#stepMs = o.stepMs ?? 100;
    this.pipeline = new GiftPipeline({ clock: o.clock, rules: o.rules, journal: o.journal, source: 'simulator' });
    this.sim = new GiftSimulator((raw) => this.pipeline.pushRaw(raw), o.clock);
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
    this.#stepTimer = null; this.#flushTimer = null;
  }

  /** Run one due immediate gift action (if any). */
  step(): void {
    const r = this.bridge.step();
    if (!r) return;
    if (r.ok) { this.#logEvents(r.events); this.#touch('game.state', 'queues.actions', 'queues.superAttack'); }
  }

  // ---------- views ----------

  view(topic: Topic): unknown {
    switch (topic) {
      case 'game.state': return buildGameView(this.content, this.bridge.state);
      case 'game.log': return this.#log.slice(-150);
      case 'queues.actions':
      case 'queues.aggregation':
      case 'queues.gifts': return buildQueueView(this.pipeline);
      case 'queues.superAttack': return this.pipeline.superAttack.view();
      case 'runtime.health': return { ok: true, difficulty: this.difficulty, gifts: SIM_GIFTS, viewers: SIM_VIEWERS, difficulties: this.content.dungeon.difficulties.map((d) => d.id) };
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
        this.difficulty = diff;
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
    }
    p.superAttack.update(p.actions);
    this.#touch('queues.actions', 'queues.superAttack', 'game.state');
    return { ok: true };
  }

  hostCommand(cmd: Command): { ok: true } | { ok: false; error: string } {
    const r = this.bridge.hostCommand(cmd);
    if (!r.ok) return { ok: false, error: r.error };
    if (r.burst) this.log('super', `SUPER ATTACK! ${r.burst.actionIds.length} actions fired, monsters skip their turn`);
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

  #makeBridge(seed: string | undefined): EngineBridge {
    const state = newRun(this.content, { seed: seed ?? String(Math.floor(this.clock.wallClock().getTime() % 1e9)), difficultyId: this.difficulty }).state;
    return new EngineBridge({ content: this.content, state, pipeline: this.pipeline, clock: this.clock });
  }

  #logEvents(events: EngineEvent[]): void {
    const s = this.bridge.state;
    for (const e of events) { const d = describeEvent(this.content, s, e); if (d) this.log(d.kind, d.text); }
  }

  #onPipeline(e: PipelineEvent): void {
    switch (e.type) {
      case 'gift':
        if (e.entry.status === 'received') this.log('gift', `${e.entry.event.user.nickname} sent ${e.entry.event.quantity}x ${e.entry.event.gift.name} (${e.entry.event.totalCoins} coins)`);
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
