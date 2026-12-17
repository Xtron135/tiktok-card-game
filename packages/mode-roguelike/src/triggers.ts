/** Trigger points + injected external actions (gift actions bound to a moment). */
import { emit, type Ctx } from './ctx.ts';
import { needsCombat, runEffects } from './effects.ts';
import { combatOrNull } from './piles.ts';
import type { TriggerPoint } from './events.ts';
import type { ExternalAction } from './commands.ts';

export function trigger(ctx: Ctx, point: TriggerPoint): void {
  emit(ctx, { type: 'trigger', point });
  const list = ctx.inject[point];
  if (!list?.length || ctx.injectUsed.has(point)) return;
  ctx.injectUsed.add(point);
  for (const a of list) runExternal(ctx, a, point);
}

/** Execute one external action now. Combat-only actions outside combat are reported 'invalid' (queue decides: defer/convert/cancel). */
export function runExternal(ctx: Ctx, a: ExternalAction, point?: TriggerPoint): void {
  if (ctx.s.phase === 'victory' || ctx.s.phase === 'defeat') {
    emit(ctx, { type: 'externalResult', actionId: a.id, status: 'invalid', reason: 'runOver', point });
    return;
  }
  if (needsCombat(a.effects) && !combatOrNull(ctx)) {
    emit(ctx, { type: 'externalResult', actionId: a.id, status: 'invalid', reason: 'notInCombat', point });
    return;
  }
  runEffects(ctx, a.effects, { source: { kind: 'external', actionId: a.id }, selected: a.targetMonster ?? null, vars: a.vars ?? {} });
  ctx.s.stats.externalActions++;
  emit(ctx, { type: 'externalResult', actionId: a.id, status: 'executed', point });
}

/** After a command: report injected actions whose trigger point never fired. */
export function reportUnused(ctx: Ctx): void {
  for (const [point, list] of Object.entries(ctx.inject) as [TriggerPoint, ExternalAction[]][]) {
    if (ctx.injectUsed.has(point)) continue;
    for (const a of list) emit(ctx, { type: 'externalResult', actionId: a.id, status: 'notTriggered', point });
  }
}
