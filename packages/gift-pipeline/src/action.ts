/** ActionInstance (DATA_MODELS §8.3) and [3] mapping: AggregateResult + rule → concrete action. */
import { validateFormula, evaluateFormula } from '@tcg/engine-core';
import { describeEffects, type Amount, type EffectOp } from '@tcg/mode-roguelike';
import type { AggregateResult, Contributor } from './aggregator.ts';
import type { GiftRule, Timing } from './rules.ts';

export type ActionStatus = 'pending' | 'waitingForTrigger' | 'executing' | 'completed' | 'cancelled' | 'expired' | 'failed';
export const ACTION_TERMINAL: readonly ActionStatus[] = ['completed', 'cancelled', 'expired', 'failed'];

export type ActionInstance = {
  id: string;
  aggregateId: string;
  ruleId: string;
  ruleName: string;
  side: GiftRule['side'];
  /** Effects with gift-variable formulas already resolved to numbers. */
  effects: EffectOp[];
  /** Remaining formula variables for the engine (coins, qty, contributors...). */
  vars: Record<string, number>;
  label: string;
  timing: Timing;
  priority: number;
  /** Actions with the same key may be merged (5 + 10 + 15 damage → 30). null = never merge. */
  mergeKey: string | null;
  contributors: Contributor[];
  eventIds: string[];
  totalCoins: number;
  totalQty: number;
  status: ActionStatus;
  createdAt: number;
  expiresAt: number | null;
  executedAt?: number | undefined;
  onExpire: GiftRule['action']['onExpire'];
  onInvalid: GiftRule['action']['onInvalid'];
  notes: string[];
  failureReason?: string | undefined;
  burstId?: string | undefined;
  mergedFrom?: string[] | undefined;
};

export const GIFT_VARS = new Set(['coins', 'qty', 'contributors', 'events', 'every']);

/** Resolve amounts whose formula only uses gift variables; keep others for the engine. */
export function resolveAmount(a: Amount, vars: Record<string, number>): Amount {
  if (typeof a === 'number') return a;
  let names: string[];
  try { names = validateFormula(a.formula); } catch { return 0; }
  if (!names.every((n) => GIFT_VARS.has(n))) return a;
  let v = evaluateFormula(a.formula, vars);
  if (a.min !== undefined) v = Math.max(a.min, v);
  if (a.max !== undefined) v = Math.min(a.max, v);
  return Math.floor(v);
}

const AMOUNT_KEYS = ['amount', 'hits', 'stacks', 'count', 'times', 'turns', 'add'] as const;

export function resolveEffects(effects: readonly EffectOp[], vars: Record<string, number>): EffectOp[] {
  return effects.map((e) => {
    const out: Record<string, unknown> = { ...e };
    for (const k of AMOUNT_KEYS) {
      const v = out[k];
      if (v !== undefined && v !== 'all' && (typeof v === 'number' || (typeof v === 'object' && v !== null && 'formula' in v))) out[k] = resolveAmount(v as Amount, vars);
    }
    if (e.op === 'conditional') { out.then = resolveEffects(e.then, vars); if (e.else) out.else = resolveEffects(e.else, vars); }
    if (e.op === 'repeat') out.effects = resolveEffects(e.effects, vars);
    if (e.op === 'randomOf') out.options = e.options.map((o) => ({ weight: o.weight, effects: resolveEffects(o.effects, vars) }));
    return out as EffectOp;
  });
}

/** Shape of the effects with numbers blanked: equal shapes (+ timing, side) can be merged by summing amounts. */
export function effectShape(effects: readonly EffectOp[]): string {
  return JSON.stringify(effects, (k, v) => ((AMOUNT_KEYS as readonly string[]).includes(k) && typeof v === 'number' ? '#' : v));
}

/** Sum the numeric amounts of two same-shape effect lists. */
export function mergeEffects(a: readonly EffectOp[], b: readonly EffectOp[]): EffectOp[] {
  return a.map((ea, i) => {
    const eb = b[i] as Record<string, unknown>;
    const out: Record<string, unknown> = { ...ea };
    for (const k of AMOUNT_KEYS) {
      if (k === 'hits' || k === 'times') continue; // keep hit count, sum per-hit amount
      if (typeof out[k] === 'number' && typeof eb[k] === 'number') out[k] = (out[k] as number) + (eb[k] as number);
    }
    return out as EffectOp;
  });
}

export function firstAmount(effects: readonly EffectOp[]): number | undefined {
  for (const e of effects) for (const k of ['amount', 'stacks', 'add', 'turns'] as const) {
    const v = (e as Record<string, unknown>)[k];
    if (typeof v === 'number') return v;
  }
  return undefined;
}

export function renderLabel(template: string | undefined, a: Pick<ActionInstance, 'effects' | 'totalCoins' | 'totalQty' | 'contributors'>): string {
  const text = template ?? describeEffects(null, a.effects);
  const user = a.contributors.length === 1 ? (a.contributors[0]?.nickname || a.contributors[0]?.uniqueId || 'Viewer') : a.contributors.length > 1 ? 'Community' : 'Viewer';
  return text
    .replaceAll('{coins}', String(a.totalCoins))
    .replaceAll('{qty}', String(a.totalQty))
    .replaceAll('{user}', user)
    .replaceAll('{amount}', String(firstAmount(a.effects) ?? ''));
}

export function mapResult(rule: GiftRule, result: AggregateResult, id: string, now: number, defaultExpiryMs: number): ActionInstance {
  const vars = {
    coins: result.totalCoins, qty: result.totalQty, contributors: result.contributors.length,
    events: result.eventIds.length, every: rule.aggregation.threshold?.every ?? 0,
  };
  const effects = resolveEffects(rule.action.effects, vars);
  const t = rule.action.timing;
  const waits = t !== 'immediate';
  const a: ActionInstance = {
    id, aggregateId: result.id, ruleId: rule.id, ruleName: rule.name, side: rule.side, effects, vars,
    label: '', timing: t, priority: rule.action.priority,
    mergeKey: rule.action.merge ? `${rule.side}|${JSON.stringify(t)}|${effectShape(effects)}` : null,
    contributors: result.contributors, eventIds: result.eventIds, totalCoins: result.totalCoins, totalQty: result.totalQty,
    status: waits ? 'waitingForTrigger' : 'pending', createdAt: now,
    expiresAt: waits ? now + (rule.action.expiresAfterMs ?? defaultExpiryMs) : null,
    onExpire: rule.action.onExpire, onInvalid: rule.action.onInvalid, notes: [],
  };
  a.label = renderLabel(rule.action.label, a);
  return a;
}
