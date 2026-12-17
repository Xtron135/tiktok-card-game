/**
 * [2] Aggregation system (proposal §11). Buckets per rule + scope, windows (instant / fixed / debounce / session),
 * modes A-F as one evaluator, threshold remainder policies, multiset and sequence combos.
 * Pure logic driven by `now` values: no timers inside; the pipeline calls `tick(now)` at `nextDeadline()`.
 */
import type { GiftRule } from './rules.ts';

/** A slice of one gift event allocated to one rule (an event can be split across rules and results). */
export type Portion = {
  eventId: string;
  seq: number;
  userId: string;
  nickname: string;
  uniqueId: string;
  giftId: string;
  giftName: string;
  coinValue: number;
  qty: number;
  /** Coins carried by this slice (normally qty × coinValue; threshold splits can cut coins without qty). */
  coins: number;
  at: number;
};

export type Contributor = { userId: string; nickname: string; uniqueId: string; coins: number; qty: number };

export type AggregateResult = {
  id: string;
  ruleId: string;
  bucketKey: string;
  eventIds: string[];
  contributors: Contributor[];
  totalCoins: number;
  totalQty: number;
  perGift: Record<string, number>;
  openedAt: number;
  closedAt: number;
  reason: 'instant' | 'windowClosed' | 'thresholdReached' | 'comboCompleted';
};

export type BucketView = {
  key: string;
  ruleId: string;
  ruleName: string;
  mode: GiftRule['aggregation']['mode'];
  totalCoins: number;
  totalQty: number;
  carry: number;
  contributors: Contributor[];
  perGift: Record<string, number>;
  openedAt: number;
  closesAt: number | null;
  /** Combo progress, e.g. { have: 3, need: 5 }. */
  progress?: { have: number; need: number } | undefined;
};

type Bucket = {
  key: string;
  ruleIndex: number;
  portions: Portion[];
  openedAt: number;
  lastAt: number;
  closesAt: number | null;
  /** Threshold carry (coins or qty) kept from previous windows. */
  carry: number;
  carryPortions: Portion[];
  emittedThisWindow: number;
  comboDone: boolean;
  step: number;
  stepQty: number;
};

export type AggregatorHooks = {
  result(result: AggregateResult, rule: GiftRule, ruleIndex: number, consumed: Portion[]): void;
  /** A held/unused portion leaves the rule: route it to rules after `ruleIndex` (hold strategy) or drop it. */
  release(portion: Portion, ruleIndex: number, mode: 'reroute' | 'drop'): void;
  /** Portion entered a bucket (ref counting for gift statuses). */
  entered(portion: Portion): void;
  bucketChanged?(view: BucketView | null, key: string, ruleId: string): void;
};

const matchGift = (spec: string, p: Portion) => spec === p.giftId || spec.toLowerCase() === p.giftName.toLowerCase();
const coins = (ps: Portion[]) => ps.reduce((a, p) => a + p.coins, 0);
/** Cut `n` units (qty) off a portion. */
function cutQty(p: Portion, n: number): Portion {
  const piece = { ...p, qty: n, coins: Math.min(p.coins, n * p.coinValue) };
  p.qty -= n;
  p.coins -= piece.coins;
  return piece;
}
const qty = (ps: Portion[]) => ps.reduce((a, p) => a + p.qty, 0);

function contributors(ps: Portion[]): Contributor[] {
  const m = new Map<string, Contributor>();
  for (const p of ps) {
    const c = m.get(p.userId) ?? { userId: p.userId, nickname: p.nickname, uniqueId: p.uniqueId, coins: 0, qty: 0 };
    c.coins += p.coins;
    c.qty += p.qty;
    c.nickname = p.nickname || c.nickname;
    m.set(p.userId, c);
  }
  return [...m.values()].sort((a, b) => b.coins - a.coins || a.userId.localeCompare(b.userId));
}

function perGift(ps: Portion[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of ps) out[p.giftName] = (out[p.giftName] ?? 0) + p.qty;
  return out;
}

export class Aggregator {
  readonly #rules: GiftRule[];
  readonly #hooks: AggregatorHooks;
  readonly #buckets = new Map<string, Bucket>();
  #resultSeq = 0;
  readonly #idPrefix: string;

  constructor(rules: GiftRule[], hooks: AggregatorHooks, idPrefix = 'agg') {
    this.#rules = rules;
    this.#hooks = hooks;
    this.#idPrefix = idPrefix;
  }

  static scopeKey(rule: GiftRule, p: Portion): string {
    switch (rule.aggregation.scope) {
      case 'viewer': return `u:${p.userId}`;
      case 'community': return 'all';
      case 'giftType': return `g:${p.giftId}`;
      case 'viewerGiftType': return `u:${p.userId}|g:${p.giftId}`;
      case 'session': return 'session';
    }
  }

  /** Is this combo rule able to use this gift at all? (non-matching gifts are released at once) */
  static comboUses(rule: GiftRule, p: Portion): boolean {
    const c = rule.aggregation.combo;
    if (!c) return false;
    return c.kind === 'multiset' ? c.requires.some((r) => matchGift(r.gift, p)) : c.steps.some((s) => matchGift(s.gift, p));
  }

  add(ruleIndex: number, portion: Portion, now: number): void {
    const rule = this.#rules[ruleIndex] as GiftRule;
    const agg = rule.aggregation;
    if (agg.mode === 'individual') { this.#individual(rule, ruleIndex, portion, now); return; }
    const key = `${rule.id}#${Aggregator.scopeKey(rule, portion)}`;
    let b = this.#buckets.get(key);
    if (!b) {
      b = { key, ruleIndex, portions: [], openedAt: now, lastAt: now, closesAt: null, carry: 0, carryPortions: [], emittedThisWindow: 0, comboDone: false, step: 0, stepQty: 0 };
      this.#buckets.set(key, b);
    }
    if (agg.mode === 'combo') { this.#combo(rule, b, portion, now); this.#changed(b); return; }

    this.#hooks.entered(portion);
    if (b.portions.length === 0 && b.carryPortions.length === 0) b.openedAt = now;
    b.portions.push(portion);
    b.lastAt = now;
    const w = agg.window;
    if (w.type === 'fixed') b.closesAt = b.openedAt + w.ms;
    else if (w.type === 'debounce') b.closesAt = Math.min(now + w.idleMs, b.openedAt + w.maxWaitMs);
    else if (w.type === 'session') b.closesAt = null;

    if (agg.mode === 'threshold') this.#thresholdEmit(rule, b, now, false);
    if (w.type === 'instant') this.#close(b, now);
    else this.#changed(b);
  }

  /** Earliest time something must happen (window close, combo timeout), or null. */
  nextDeadline(): number | null {
    let t: number | null = null;
    for (const b of this.#buckets.values()) if (b.closesAt !== null && (t === null || b.closesAt < t)) t = b.closesAt;
    return t;
  }

  tick(now: number): void {
    for (const b of [...this.#buckets.values()]) {
      if (b.closesAt === null || b.closesAt > now) continue;
      const rule = this.#rules[b.ruleIndex] as GiftRule;
      if (rule.aggregation.mode === 'combo') this.#comboExpire(rule, b, now);
      else this.#close(b, now);
    }
  }

  /** Close every timed bucket now (end of session / rules reload). Session buckets flush their remainder too. */
  flushAll(now: number, includeSession = true): void {
    for (const b of [...this.#buckets.values()]) {
      const rule = this.#rules[b.ruleIndex] as GiftRule;
      if (rule.aggregation.mode === 'combo') { this.#comboReleaseAll(b, b.ruleIndex); this.#buckets.delete(b.key); this.#hooks.bucketChanged?.(null, b.key, rule.id); continue; }
      if (rule.aggregation.window.type === 'session' && !includeSession) continue;
      this.#close(b, now, true);
    }
  }

  views(): BucketView[] {
    return [...this.#buckets.values()].map((b) => this.#view(b)).filter((v): v is BucketView => v !== null);
  }

  // ---------- modes ----------

  #individual(rule: GiftRule, ruleIndex: number, p: Portion, now: number): void {
    this.#hooks.entered(p);
    const parts: Portion[] = [];
    if (rule.aggregation.expandQuantity && p.qty > 1) {
      const n = p.qty;
      for (let i = 0; i < n; i++) { const piece = { ...p, qty: 1, coins: p.coinValue }; if (i > 0) this.#hooks.entered(piece); parts.push(piece); }
    } else parts.push(p);
    for (const part of parts) this.#emit(rule, ruleIndex, `${rule.id}#instant`, [part], now, now, 'instant');
  }

  #basis(rule: GiftRule, ps: Portion[]): number {
    const t = rule.aggregation.threshold;
    if (rule.aggregation.mode === 'quantity' || t?.basis === 'quantity') return qty(ps);
    return coins(ps);
  }

  #close(b: Bucket, now: number, flushing = false): void {
    const rule = this.#rules[b.ruleIndex] as GiftRule;
    const agg = rule.aggregation;
    if (agg.mode === 'threshold') {
      const t = agg.threshold!;
      if (t.remainder === 'exactOnly') {
        const total = this.#basis(rule, [...b.carryPortions, ...b.portions]);
        if (total > 0 && total % t.every === 0) this.#thresholdEmit(rule, b, now, true);
      }
      const rest = [...b.carryPortions, ...b.portions];
      const keep = t.remainder === 'carryOver' && !flushing;
      if (keep) {
        b.carryPortions = rest;
        b.portions = [];
        b.carry = this.#basis(rule, rest);
      } else {
        for (const p of rest) this.#hooks.release(p, b.ruleIndex, 'drop');
        b.carryPortions = [];
        b.portions = [];
        b.carry = 0;
      }
      b.emittedThisWindow = 0;
      b.closesAt = null;
      if (!keep || rest.length === 0) this.#buckets.delete(b.key);
      this.#changed(b);
      return;
    }
    // totalValue / mixed / quantity
    const ps = b.portions;
    this.#buckets.delete(b.key);
    if (ps.length) {
      const total = agg.mode === 'quantity' ? qty(ps) : coins(ps);
      if (agg.minTotal !== undefined && total < agg.minTotal) for (const p of ps) this.#hooks.release(p, b.ruleIndex, 'drop');
      else this.#emit(rule, b.ruleIndex, b.key, ps, b.openedAt, now, agg.window.type === 'instant' ? 'instant' : 'windowClosed');
    }
    this.#hooks.bucketChanged?.(null, b.key, rule.id);
  }

  /** Mode E: emit one result per full `every` units, consuming portions FIFO (splitting the last one). */
  #thresholdEmit(rule: GiftRule, b: Bucket, now: number, atClose: boolean): void {
    const t = rule.aggregation.threshold!;
    if (t.remainder === 'exactOnly' && !atClose) return;
    const byQty = t.basis === 'quantity';
    for (;;) {
      const pool = [...b.carryPortions, ...b.portions];
      const total = this.#basis(rule, pool);
      if (total < t.every) break;
      if (t.maxEmitsPerClose !== undefined && b.emittedThisWindow >= t.maxEmitsPerClose) break;
      if (t.remainder === 'onceThenReset' && b.emittedThisWindow >= 1) break;
      // take `every` units FIFO (carry first), splitting the last slice
      let need = t.every;
      const used: Portion[] = [];
      while (need > 0) {
        const list = b.carryPortions.length ? b.carryPortions : b.portions;
        const p = list[0] as Portion;
        const value = byQty ? p.qty : p.coins;
        if (value <= need) {
          list.shift();
          used.push(p);
          need -= value;
          continue;
        }
        const piece = byQty ? cutQty(p, need) : { ...p, qty: 0, coins: need };
        if (!byQty) p.coins -= need;
        used.push(piece);
        this.#hooks.entered(piece);
        need = 0;
      }
      b.emittedThisWindow++;
      this.#emit(rule, b.ruleIndex, b.key, used, b.openedAt, now, 'thresholdReached', t.every);
    }
    b.carry = this.#basis(rule, b.carryPortions);
  }

  // ---------- combos ----------

  #combo(rule: GiftRule, b: Bucket, p: Portion, now: number): void {
    const c = rule.aggregation.combo!;
    const hold = c.strategy === 'hold';
    const leave = (x: Portion) => this.#hooks.release(x, b.ruleIndex, hold ? 'reroute' : 'drop');
    if (!Aggregator.comboUses(rule, p) || (b.comboDone && !('repeatable' in c && c.repeatable))) {
      this.#hooks.entered(p);
      leave(p);
      return;
    }
    this.#hooks.entered(p);
    // drop expired held portions first
    this.#comboExpire(rule, b, now, true);
    if (b.portions.length === 0) b.openedAt = now;
    b.lastAt = now;

    if (c.kind === 'multiset') {
      b.portions.push(p);
      b.closesAt = (b.portions[0] as Portion).at + c.withinMs;
      for (;;) {
        const ok = c.requires.every((r) => qty(b.portions.filter((x) => matchGift(r.gift, x))) >= r.qty);
        if (!ok) break;
        if (c.minContributors && new Set(b.portions.map((x) => x.userId)).size < c.minContributors) break;
        const used: Portion[] = [];
        for (const r of c.requires) {
          let need = r.qty;
          for (const x of [...b.portions]) {
            if (need <= 0) break;
            if (!matchGift(r.gift, x)) continue;
            if (x.qty <= need) { need -= x.qty; used.push(x); b.portions.splice(b.portions.indexOf(x), 1); }
            else { const piece = cutQty(x, need); need = 0; used.push(piece); this.#hooks.entered(piece); }
          }
        }
        this.#emit(rule, b.ruleIndex, b.key, used, b.openedAt, now, 'comboCompleted');
        if (!c.repeatable) { b.comboDone = true; for (const x of b.portions.splice(0)) leave(x); break; }
      }
      b.closesAt = b.portions.length ? (b.portions[0] as Portion).at + c.withinMs : (b.comboDone ? b.openedAt + c.withinMs : null);
      if (!b.portions.length && !b.comboDone) { this.#buckets.delete(b.key); this.#hooks.bucketChanged?.(null, b.key, rule.id); }
      return;
    }

    // sequence
    let rest: Portion | null = p;
    while (rest) {
      const step = c.steps[b.step];
      if (!step) break;
      if (!matchGift(step.gift, rest)) {
        if (c.strictOrder && b.portions.length) {
          for (const x of b.portions.splice(0)) leave(x);
          b.step = 0; b.stepQty = 0;
          if (matchGift((c.steps[0] as { gift: string }).gift, rest)) { b.openedAt = now; continue; }
        }
        leave(rest);
        rest = null;
        break;
      }
      const need = step.qty - b.stepQty;
      if (rest.qty <= need) { b.portions.push(rest); b.stepQty += rest.qty; rest = null; }
      else { const piece = cutQty(rest, need); b.portions.push(piece); this.#hooks.entered(piece); b.stepQty += need; }
      if (b.stepQty >= step.qty) { b.step++; b.stepQty = 0; }
      if (b.step >= c.steps.length) {
        const used = b.portions.splice(0);
        this.#emit(rule, b.ruleIndex, b.key, used, b.openedAt, now, 'comboCompleted');
        b.step = 0; b.stepQty = 0; b.openedAt = now;
      }
    }
    b.closesAt = b.portions.length ? b.openedAt + c.withinMs : null;
    if (!b.portions.length) { this.#buckets.delete(b.key); this.#hooks.bucketChanged?.(null, b.key, rule.id); }
  }

  #comboExpire(rule: GiftRule, b: Bucket, now: number, quiet = false): void {
    const c = rule.aggregation.combo!;
    const hold = c.strategy === 'hold';
    if (c.kind === 'multiset') {
      const cutoff = now - c.withinMs;
      for (const x of [...b.portions]) if (x.at <= cutoff) { b.portions.splice(b.portions.indexOf(x), 1); this.#hooks.release(x, b.ruleIndex, hold ? 'reroute' : 'drop'); }
      if (b.comboDone && b.openedAt + c.withinMs <= now) b.comboDone = false;
      b.closesAt = b.portions.length ? (b.portions[0] as Portion).at + c.withinMs : null;
    } else if (b.portions.length && b.openedAt + c.withinMs <= now) {
      this.#comboReleaseAll(b, b.ruleIndex);
      b.step = 0; b.stepQty = 0; b.closesAt = null;
    }
    if (!quiet && !b.portions.length && !b.comboDone) { this.#buckets.delete(b.key); this.#hooks.bucketChanged?.(null, b.key, rule.id); }
    else if (!quiet) this.#changed(b);
  }

  #comboReleaseAll(b: Bucket, ruleIndex: number): void {
    const rule = this.#rules[ruleIndex] as GiftRule;
    const hold = rule.aggregation.combo?.strategy === 'hold';
    for (const x of b.portions.splice(0)) this.#hooks.release(x, ruleIndex, hold ? 'reroute' : 'drop');
  }

  // ---------- output ----------

  #emit(rule: GiftRule, ruleIndex: number, key: string, ps: Portion[], openedAt: number, now: number, reason: AggregateResult['reason'], thresholdUnits?: number): void {
    const result: AggregateResult = {
      id: `${this.#idPrefix}-${++this.#resultSeq}`,
      ruleId: rule.id,
      bucketKey: key,
      eventIds: [...new Set(ps.map((p) => p.eventId))],
      contributors: contributors(ps),
      totalCoins: thresholdUnits !== undefined && rule.aggregation.threshold?.basis !== 'quantity' ? thresholdUnits : coins(ps),
      totalQty: thresholdUnits !== undefined && rule.aggregation.threshold?.basis === 'quantity' ? thresholdUnits : qty(ps),
      perGift: perGift(ps),
      openedAt,
      closedAt: now,
      reason,
    };
    this.#hooks.result(result, rule, ruleIndex, ps);
  }

  #view(b: Bucket): BucketView | null {
    const rule = this.#rules[b.ruleIndex] as GiftRule;
    const ps = [...b.carryPortions, ...b.portions];
    if (!ps.length && !b.comboDone) return null;
    let progress: BucketView['progress'];
    const c = rule.aggregation.combo;
    if (c?.kind === 'multiset') {
      const need = c.requires.reduce((a, r) => a + r.qty, 0);
      const have = c.requires.reduce((a, r) => a + Math.min(r.qty, qty(b.portions.filter((x) => matchGift(r.gift, x)))), 0);
      progress = { have, need };
    } else if (c?.kind === 'sequence') {
      const need = c.steps.reduce((a, s) => a + s.qty, 0);
      progress = { have: c.steps.slice(0, b.step).reduce((a, s) => a + s.qty, 0) + b.stepQty, need };
    } else if (rule.aggregation.threshold) {
      progress = { have: this.#basis(rule, ps), need: rule.aggregation.threshold.every };
    }
    return {
      key: b.key, ruleId: rule.id, ruleName: rule.name, mode: rule.aggregation.mode,
      totalCoins: coins(ps), totalQty: qty(ps), carry: b.carry, contributors: contributors(ps), perGift: perGift(ps),
      openedAt: b.openedAt, closesAt: b.closesAt, progress,
    };
  }

  #changed(b: Bucket): void {
    const rule = this.#rules[b.ruleIndex] as GiftRule;
    this.#hooks.bucketChanged?.(this.#buckets.has(b.key) ? this.#view(b) : null, b.key, rule.id);
  }
}
