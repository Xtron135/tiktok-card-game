/** Monster intents (sequence / weightedRandom / conditional) and multi-phase switching. */
import type { IntentPattern } from './content-schema.ts';
import { emit, evalCondition, type Ctx, type EffectScope } from './ctx.ts';
import { runEffects } from './effects.ts';
import type { MonsterState } from './state.ts';

const HISTORY = 10;

function scopeOf(m: MonsterState, isAttack = false): EffectScope {
  return { source: { kind: 'monster', uid: m.uid, isAttack }, selected: null, vars: {} };
}

/** Choose (and store) the intent the monster will use on its next turn. */
export function pickIntent(ctx: Ctx, m: MonsterState): void {
  if (!m.alive) return;
  const def = ctx.content.monsters.get(m.id);
  const phase = def?.phases[m.phase];
  if (!def || !phase) { m.intent = null; return; }
  m.intent = fromPattern(ctx, m, phase.pattern) ?? def.intents[0]?.id ?? null;
  emit(ctx, { type: 'intentSet', monster: m.uid, intent: m.intent });
}

function fromPattern(ctx: Ctx, m: MonsterState, p: IntentPattern): string | undefined {
  switch (p.type) {
    case 'sequence': {
      const loopFrom = Math.min(p.loopFrom ?? 0, p.intents.length - 1);
      const pos = m.patternPos < p.intents.length ? m.patternPos : loopFrom + ((m.patternPos - p.intents.length) % (p.intents.length - loopFrom));
      m.patternPos++;
      return p.intents[pos];
    }
    case 'weightedRandom': {
      const opts = p.options.filter((o) => {
        if (!o.maxInARow) return true;
        const tail = m.history.slice(-o.maxInARow);
        return !(tail.length === o.maxInARow && tail.every((h) => h === o.intent));
      });
      return ctx.rng.weighted((opts.length ? opts : p.options).map((o) => ({ item: o.intent, weight: o.weight })));
    }
    case 'conditional': {
      const rule = p.rules.find((r) => evalCondition(ctx, r.if, scopeOf(m)));
      return rule ? rule.intent : fromPattern(ctx, m, p.fallback);
    }
  }
}

/** Switch to a later phase when its condition holds (e.g. boss below 50% HP). */
export function checkPhases(ctx: Ctx, m: MonsterState): void {
  const def = ctx.content.monsters.get(m.id);
  if (!def || !m.alive) return;
  for (let i = m.phase + 1; i < def.phases.length; i++) {
    const ph = def.phases[i];
    if (!ph?.enterWhen || !evalCondition(ctx, ph.enterWhen, scopeOf(m))) continue;
    m.phase = i;
    m.patternPos = 0;
    emit(ctx, { type: 'monsterPhase', monster: m.uid, phase: ph.id });
    runEffects(ctx, ph.onEnter, scopeOf(m));
    if (ctx.s.combat?.side === 'player') pickIntent(ctx, m);
    return;
  }
}

export function recordIntent(m: MonsterState, intent: string): void {
  m.history.push(intent);
  if (m.history.length > HISTORY) m.history.shift();
}
