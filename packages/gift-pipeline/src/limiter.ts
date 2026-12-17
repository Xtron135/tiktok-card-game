/**
 * Balancing limiter (proposal §10.4), applied after mapping and before queueing.
 * Clamps or blocks actions and records why ("clamped 500→200 by maxValuePerAction").
 */
import type { EffectOp } from '@tcg/mode-roguelike';
import type { ActionInstance } from './action.ts';
import type { Balancing, GiftRule } from './rules.ts';

const VALUE_OPS = new Set(['damage', 'loseHp', 'gainBlock', 'heal']);

/** "Value" of an action = damage × hits + HP loss + block + heal (top-level, numeric amounts). */
export function actionValue(effects: readonly EffectOp[]): number {
  let v = 0;
  for (const e of effects) {
    if (VALUE_OPS.has(e.op) && typeof (e as { amount?: unknown }).amount === 'number') {
      const hits = e.op === 'damage' && typeof e.hits === 'number' ? Math.max(1, e.hits) : 1;
      v += ((e as { amount: number }).amount) * hits;
    }
    if (e.op === 'modifyNext' && typeof e.add === 'number') v += e.add;
  }
  return v;
}

function scale(effects: EffectOp[], factor: number): EffectOp[] {
  return effects.map((e) => {
    const o: Record<string, unknown> = { ...e };
    if (VALUE_OPS.has(e.op) && typeof o.amount === 'number') o.amount = Math.floor((o.amount as number) * factor);
    if (e.op === 'modifyNext' && typeof o.add === 'number') o.add = Math.floor((o.add as number) * factor);
    return o as EffectOp;
  });
}

export type LimitResult = { ok: true; action: ActionInstance } | { ok: false; reason: string };

export class Limiter {
  balancing: Balancing;
  readonly #cooldowns = new Map<string, number>();
  readonly #viewerLog = new Map<string, { at: number; value: number }[]>();
  #tokens: number;
  #tokensAt = 0;

  constructor(balancing: Balancing) {
    this.balancing = balancing;
    this.#tokens = balancing.globalRate?.burst ?? 0;
  }

  apply(a: ActionInstance, rule: GiftRule, now: number): LimitResult {
    const b = this.balancing;
    if (!b.allowedSides.includes(a.side)) return { ok: false, reason: `side '${a.side}' disabled by interaction mode` };
    const cd = rule.action.cooldown;
    const cdKey = cd ? (cd.per === 'viewer' ? `${rule.id}|${a.contributors[0]?.userId ?? ''}` : rule.id) : '';
    if (cd && (this.#cooldowns.get(cdKey) ?? -Infinity) > now) return { ok: false, reason: `cooldown (${cd.per})` };

    const original = actionValue(a.effects);
    let value = original;
    const clampTo = (max: number, why: string) => {
      if (value <= max) return;
      a.notes.push(`clamped ${value}→${Math.max(0, Math.floor(max))} by ${why}`);
      a.effects = scale(a.effects, Math.max(0, max) / value);
      value = actionValue(a.effects);
    };
    if (value > 0 && b.maxValuePerAction !== undefined) clampTo(b.maxValuePerAction, 'maxValuePerAction');

    const solo = a.contributors.length === 1 ? (a.contributors[0]?.userId ?? null) : null;
    if (value > 0 && solo && b.maxValuePerViewerPerMinute !== undefined) {
      const log = (this.#viewerLog.get(solo) ?? []).filter((x) => x.at > now - 60_000);
      const used = log.reduce((s, x) => s + x.value, 0);
      clampTo(b.maxValuePerViewerPerMinute - used, 'maxValuePerViewerPerMinute');
      this.#viewerLog.set(solo, log);
    }
    if (value > 0 && b.globalRate) {
      const g = b.globalRate;
      this.#tokens = Math.min(g.burst, this.#tokens + ((now - this.#tokensAt) / 1000) * g.valuePerSecond);
      this.#tokensAt = now;
      clampTo(this.#tokens, 'globalRate');
    }
    if (b.maxGiftStatusStacks !== undefined) {
      a.effects = a.effects.map((e) => {
        if (e.op === 'applyStatus' && typeof e.stacks === 'number' && e.stacks > b.maxGiftStatusStacks!) {
          a.notes.push(`stacks ${e.stacks}→${b.maxGiftStatusStacks} by maxGiftStatusStacks`);
          return { ...e, stacks: b.maxGiftStatusStacks! };
        }
        return e;
      });
    }
    if (original > 0 && value <= 0) return { ok: false, reason: a.notes.at(-1) ?? 'limited to 0' };

    // commit usage
    if (value > 0 && solo && b.maxValuePerViewerPerMinute !== undefined) this.#viewerLog.get(solo)?.push({ at: now, value });
    if (value > 0 && b.globalRate) this.#tokens -= value;
    if (cd) this.#cooldowns.set(cdKey, now + cd.ms);
    return { ok: true, action: a };
  }
}
