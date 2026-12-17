/**
 * The gift pipeline (proposal §10.1): GiftSource → Normalizer → Deduper → [1] Gift Event Queue →
 * [2] Aggregation → [3] Mapping (tiers, claims) + Limiter → [4] Pending Action Queue. The engine bridge is [5].
 * Same code in Live Mode, the Studio preview and tests (virtual clock).
 */
import type { Clock, TimerHandle } from '@tcg/shared';
import type { GiftEvent } from '@tcg/schema';
import { Aggregator, type AggregateResult, type BucketView, type Portion } from './aggregator.ts';
import { mapResult, type ActionInstance } from './action.ts';
import { PendingActionQueue, type QueueEvent } from './action-queue.ts';
import { GiftEventQueue, type GiftQueueEntry } from './gift-queue.ts';
import { MemoryJournal, recover, type JournalRecord, type PipelineJournal } from './journal.ts';
import { Limiter } from './limiter.ts';
import { GiftNormalizer, type NormalizeResult } from './normalizer.ts';
import { orderedRules, type GiftRule, type RuleSet } from './rules.ts';
import { SuperAttackController, type SuperAttackView } from './super-attack.ts';

export type PipelineEvent =
  | { type: 'gift'; entry: GiftQueueEntry }
  | { type: 'giftRejected'; result: Exclude<NormalizeResult, { status: 'emit' }> }
  | { type: 'bucket'; key: string; ruleId: string; view: BucketView | null }
  | { type: 'aggregate'; result: AggregateResult }
  | { type: 'limited'; ruleId: string; aggregateId: string; reason: string }
  | { type: 'queue'; event: QueueEvent }
  | { type: 'superAttack'; view: SuperAttackView; change: 'armed' | 'disarmed' | 'count' | 'fired' }
  | { type: 'warning'; code: string; message: string };

export type PipelineOptions = { clock: Clock; rules: RuleSet; journal?: PipelineJournal | undefined; source?: string | undefined };

function matches(rule: GiftRule, p: Portion): boolean {
  const f = rule.filter;
  if (f.gifts !== 'any' && !f.gifts.some((g) => g === p.giftId || g.toLowerCase() === p.giftName.toLowerCase())) return false;
  if (f.minCoinValue !== undefined && p.coinValue < f.minCoinValue) return false;
  if (f.maxCoinValue !== undefined && p.coinValue > f.maxCoinValue) return false;
  if (f.users?.allow?.length && !f.users.allow.includes(p.userId) && !f.users.allow.includes(p.uniqueId)) return false;
  if (f.users?.deny?.some((u) => u === p.userId || u === p.uniqueId)) return false;
  return true;
}

export class GiftPipeline {
  readonly clock: Clock;
  readonly journal: PipelineJournal;
  readonly normalizer: GiftNormalizer;
  readonly gifts: GiftEventQueue;
  readonly actions: PendingActionQueue;
  readonly superAttack: SuperAttackController;
  #rules: RuleSet;
  #ordered: GiftRule[];
  #aggregator: Aggregator;
  readonly limiter: Limiter;
  readonly #refs = new Map<string, { refs: number; contributed: boolean }>();
  readonly #eventActions = new Map<string, string[]>();
  /** Events just used by a retroactive combo: lower exclusive tiers must not also act on them. */
  readonly #retroConsumed = new Set<string>();
  readonly #listeners = new Set<(e: PipelineEvent) => void>();
  #timer: TimerHandle | null = null;
  #timerAt: number | null = null;
  #draining = false;

  constructor(opts: PipelineOptions) {
    this.clock = opts.clock;
    this.journal = opts.journal ?? new MemoryJournal();
    this.#rules = opts.rules;
    this.normalizer = new GiftNormalizer(opts.clock, { source: opts.source ?? 'tiktok-live-connector', valueOverrides: opts.rules.giftValueOverrides });
    this.gifts = new GiftEventQueue(this.journal, opts.rules.queues.giftQueue);
    this.gifts.listener = {
      status: (entry) => this.#emit({ type: 'gift', entry }),
      warning: (code, message) => this.#emit({ type: 'warning', code, message }),
    };
    this.actions = new PendingActionQueue(this.journal, opts.rules.queues.actionQueue);
    this.actions.listener = (event) => {
      if (event.type === 'warning') this.#emit({ type: 'warning', code: event.code, message: event.message });
      this.#emit({ type: 'queue', event });
      this.superAttack.update(this.actions);
    };
    this.superAttack = new SuperAttackController(opts.rules.superAttack);
    this.superAttack.listener = (view, change) => this.#emit({ type: 'superAttack', view, change });
    this.limiter = new Limiter(opts.rules.balancing);
    this.#ordered = orderedRules(opts.rules);
    this.#aggregator = this.#makeAggregator();
  }

  get rules(): RuleSet { return this.#rules; }
  get orderedRules(): readonly GiftRule[] { return this.#ordered; }

  on(fn: (e: PipelineEvent) => void): () => void {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  }

  // ---------- input ----------

  /** Entry point for any GiftSource (real connector or simulator): raw webcast-shaped gift message. */
  pushRaw(raw: unknown): NormalizeResult {
    const r = this.normalizer.push(raw);
    if (r.status !== 'emit') { this.#emit({ type: 'giftRejected', result: r }); return r; }
    this.gifts.push(r.event);
    this.drain();
    return r;
  }

  /** Process buffered gifts (no-op while gift processing is paused). */
  drain(): void {
    if (this.#draining) return;
    this.#draining = true;
    try {
      for (let ev = this.gifts.next(); ev; ev = this.gifts.next()) this.#route(ev);
    } finally {
      this.#draining = false;
    }
    this.#schedule();
  }

  pauseGifts(): void { this.gifts.pause(); }
  resumeGifts(): void { this.gifts.resume(); this.drain(); }
  pauseActions(): void { this.actions.pause(this.clock.now()); this.superAttack.update(this.actions); this.#schedule(); }
  resumeActions(): void { this.actions.resume(this.clock.now()); this.superAttack.update(this.actions); this.#schedule(); }

  /** Live Super Attack threshold change (hot setting). */
  setSuperAttackThreshold(n: number): void { this.superAttack.setThreshold(n, this.actions); }

  /** Replace the rule set. Open buckets are flushed with the old rules first. */
  setRuleSet(rs: RuleSet): void {
    this.#aggregator.flushAll(this.clock.now());
    this.#rules = rs;
    this.#ordered = orderedRules(rs);
    this.#aggregator = this.#makeAggregator();
    this.gifts.capacity = rs.queues.giftQueue.capacity;
    this.gifts.overflow = rs.queues.giftQueue.overflow;
    this.actions.settings = rs.queues.actionQueue;
    this.limiter.balancing = rs.balancing;
    this.superAttack.settings = rs.superAttack;
    this.normalizer.setValueOverrides(rs.giftValueOverrides);
    this.superAttack.update(this.actions);
    this.#schedule();
  }

  /** Crash recovery: restore dedupe state from journal records and re-run unfinished gifts. */
  recoverFrom(records: Iterable<JournalRecord>): { reprocessed: number } {
    const r = recover(records);
    this.normalizer.restore(r.lastSeq, r.seenIds);
    for (const ev of r.unfinished) this.gifts.push(ev);
    this.drain();
    return { reprocessed: r.unfinished.length };
  }

  /** Advance windows and expiry to `clock.now()` (called by the timer; tests may call it directly). */
  tick(): void {
    const now = this.clock.now();
    this.#aggregator.tick(now);
    this.actions.tick(now);
    this.normalizer.sweep();
    this.superAttack.update(this.actions);
    this.#schedule();
  }

  flushAll(): void { this.#aggregator.flushAll(this.clock.now()); this.#schedule(); }

  buckets(): BucketView[] { return this.#aggregator.views(); }

  // ---------- routing (tiers + claims, proposal §10.3) ----------

  #route(ev: GiftEvent): void {
    const p: Portion = {
      eventId: ev.eventId, seq: ev.seq, userId: ev.user.id, nickname: ev.user.nickname, uniqueId: ev.user.uniqueId,
      giftId: ev.gift.id, giftName: ev.gift.name, coinValue: ev.gift.coinValue, qty: ev.quantity, coins: ev.totalCoins, at: ev.receivedAt,
    };
    this.#refs.set(ev.eventId, { refs: 0, contributed: false });
    this.#refs.get(ev.eventId)!.refs++; // guard while routing
    this.#routePortion(p, 0);
    this.#unref(ev.eventId);
  }

  #routePortion(p: Portion, start: number): void {
    const now = this.clock.now();
    let remaining = { ...p };
    const tierTaken = new Set<string>();
    for (let i = start; i < this.#ordered.length; i++) {
      const rule = this.#ordered[i] as GiftRule;
      if (!rule.enabled || !matches(rule, p)) continue;
      const combo = rule.aggregation.mode === 'combo' ? rule.aggregation.combo : undefined;
      const claim = combo ? (combo.strategy === 'hold' ? 'exclusive' : 'shared') : rule.claim;
      if (combo && !Aggregator.comboUses(rule, p)) continue;
      if (claim === 'shared') {
        this.#aggregator.add(i, { ...p }, now);
        if (this.#retroConsumed.delete(p.eventId)) remaining = { ...remaining, qty: 0, coins: 0 };
        continue;
      }
      if (remaining.qty <= 0 && remaining.coins <= 0) continue;
      if (claim === 'firstMatchInTier') {
        if (tierTaken.has(rule.tier)) continue;
        tierTaken.add(rule.tier);
        this.#aggregator.add(i, { ...remaining }, now);
        continue;
      }
      this.#aggregator.add(i, remaining, now);
      remaining = { ...remaining, qty: 0, coins: 0 };
    }
  }

  #unref(eventId: string, contributed = false): void {
    const r = this.#refs.get(eventId);
    if (!r) return;
    r.refs--;
    if (contributed) r.contributed = true;
    if (r.refs > 0) return;
    this.#refs.delete(eventId);
    this.gifts.setStatus(eventId, r.contributed ? 'processed' : 'ignored', r.contributed ? undefined : 'noRuleMatched');
  }

  #makeAggregator(): Aggregator {
    return new Aggregator(this.#ordered, {
      entered: (p) => {
        const r = this.#refs.get(p.eventId);
        if (r) r.refs++;
        const e = this.gifts.get(p.eventId);
        if (e && e.status === 'received') this.gifts.setStatus(p.eventId, 'aggregating');
      },
      release: (p, ruleIndex, mode) => {
        const r = this.#refs.get(p.eventId);
        if (mode === 'reroute' && r) { r.refs++; this.#routePortion(p, ruleIndex + 1); }
        this.#unref(p.eventId);
        if (mode === 'reroute') this.#unref(p.eventId);
      },
      result: (result, rule, _idx, consumed) => this.#onResult(result, rule, consumed),
      bucketChanged: (view, key, ruleId) => this.#emit({ type: 'bucket', key, ruleId, view }),
    });
  }

  #onResult(result: AggregateResult, rule: GiftRule, consumed: Portion[]): void {
    const now = this.clock.now();
    this.#emit({ type: 'aggregate', result });
    const combo = rule.aggregation.combo;
    if (combo?.strategy === 'retroactive') {
      this.actions.cancelByEvents(new Set(result.eventIds), `replacedByCombo:${rule.id}`, rule.id);
      for (const id of result.eventIds) this.#retroConsumed.add(id);
    }
    const mapped = mapResult(rule, result, this.actions.newId(), now, this.#rules.queues.actionQueue.defaultExpiryMs);
    const lim = this.limiter.apply(mapped, rule, now);
    if (!lim.ok) this.#emit({ type: 'limited', ruleId: rule.id, aggregateId: result.id, reason: lim.reason });
    else {
      const added = this.actions.add(lim.action);
      if (added) for (const id of result.eventIds) {
        this.#eventActions.set(id, [...(this.#eventActions.get(id) ?? []), added.id]);
        if (this.#eventActions.size > 50_000) this.#eventActions.delete(this.#eventActions.keys().next().value as string);
      }
    }
    for (const p of consumed) this.#unref(p.eventId, true);
  }

  // ---------- timers ----------

  #schedule(): void {
    const a = this.#aggregator.nextDeadline();
    const b = this.actions.nextDeadline();
    const at = a === null ? b : b === null ? a : Math.min(a, b);
    if (at === this.#timerAt) return;
    if (this.#timer) this.clock.clearTimeout(this.#timer);
    this.#timer = null;
    this.#timerAt = at;
    if (at === null) return;
    this.#timer = this.clock.setTimeout(() => { this.#timer = null; this.#timerAt = null; this.tick(); }, Math.max(0, at - this.clock.now()));
  }

  #emit(e: PipelineEvent): void { for (const fn of this.#listeners) fn(e); }

  /** Action ids created from a gift event (for "why did this gift do X" explanations). */
  actionsForEvent(eventId: string): string[] { return this.#eventActions.get(eventId) ?? []; }
}

export type { ActionInstance };
