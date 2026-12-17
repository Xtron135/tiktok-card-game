/**
 * Deterministic reducer (proposal §5.1): (content, state, command) → { state, events }.
 * The input state is never mutated. Same content + state + command → same result, so a run can be
 * replayed from its seed + command journal (crash recovery, tests, bug reports).
 */
import { Rng } from '@tcg/engine-core';
import type { Content } from './content.ts';
import { CommandSchema, type Command } from './commands.ts';
import { RuleError, type Ctx } from './ctx.ts';
import type { EngineEvent } from './events.ts';
import { endTurn, playCard, resolveChoice, settleCombat, usePotion } from './combat.ts';
import { createRunState, endRun, eventChoice, initRun, offerRewards, proceed, rest, rewardCard, rewardPotion, selectNode, shopBuy, shopRemoveCard, type NewRunOptions } from './run.ts';
import type { RunState } from './state.ts';
import { reportUnused, runExternal } from './triggers.ts';

export type ReduceResult =
  | { ok: true; state: RunState; events: EngineEvent[] }
  | { ok: false; state: RunState; error: string; events: EngineEvent[] };

function makeCtx(content: Content, s: RunState, inject: Command['inject']): Ctx {
  return { content, s, rng: new Rng(s.rng), events: [], inject: inject ?? {}, injectUsed: new Set(), depth: 0 };
}

/** Start a new run. Starting relics are granted here. */
export function newRun(content: Content, opts: NewRunOptions): { state: RunState; events: EngineEvent[] } {
  const s = createRunState(content, opts);
  const ctx = makeCtx(content, s, {});
  initRun(ctx);
  return { state: s, events: ctx.events };
}

/** Validate an untrusted command (from WS/UI) before reducing. */
export function parseCommand(raw: unknown): { ok: true; command: Command } | { ok: false; error: string } {
  const r = CommandSchema.safeParse(raw);
  return r.success ? { ok: true, command: r.data as Command } : { ok: false, error: r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') };
}

export function reduce(content: Content, state: RunState, command: Command): ReduceResult {
  if (state.phase === 'victory' || state.phase === 'defeat') {
    if (command.type !== 'external') return { ok: false, state, error: 'The run is over', events: [] };
  }
  const s = structuredClone(state);
  const ctx = makeCtx(content, s, command.inject);
  try {
    dispatch(ctx, command);
    settle(ctx);
    reportUnused(ctx);
    return { ok: true, state: s, events: ctx.events };
  } catch (e) {
    if (e instanceof RuleError) return { ok: false, state, error: e.message, events: [] };
    throw e;
  }
}

function dispatch(ctx: Ctx, c: Command): void {
  switch (c.type) {
    case 'selectNode': return selectNode(ctx, c.nodeId);
    case 'playCard': return playCard(ctx, c.uid, c.target);
    case 'endTurn': return endTurn(ctx);
    case 'usePotion': return usePotion(ctx, c.slot, c.target);
    case 'discardPotion': {
      if (!ctx.s.player.potions[c.slot]) throw new RuleError('No potion in that slot');
      ctx.s.player.potions[c.slot] = null;
      return;
    }
    case 'choose': return resolveChoice(ctx, c.uids);
    case 'rewardCard': return rewardCard(ctx, c.index);
    case 'rewardPotion': return rewardPotion(ctx);
    case 'eventChoice': return eventChoice(ctx, c.index);
    case 'shopBuy': return shopBuy(ctx, c.index);
    case 'shopRemoveCard': return shopRemoveCard(ctx);
    case 'rest': return rest(ctx, c.action);
    case 'proceed': return proceed(ctx);
    case 'external':
      if (ctx.s.combat && ctx.s.combat.side === 'monster') throw new RuleError('Not a safe window');
      for (const a of c.actions) runExternal(ctx, a);
      return;
  }
}

/** Resolve deaths / end of combat / end of run after any command. */
function settle(ctx: Ctx): void {
  if (ctx.s.phase === 'victory' || ctx.s.phase === 'defeat') return;
  const r = settleCombat(ctx);
  if (r === 'defeat' || ctx.s.player.hp <= 0) { endRun(ctx, 'defeat'); return; }
  if (r === 'victory') offerRewards(ctx);
}

/** Replay a journal from a fresh run. Throws if any command is rejected (journal mismatch). */
export function replay(content: Content, opts: NewRunOptions, commands: readonly Command[]): { state: RunState; events: EngineEvent[] } {
  let { state, events } = newRun(content, opts);
  const all = [...events];
  for (const [i, cmd] of commands.entries()) {
    const r = reduce(content, state, cmd);
    if (!r.ok) throw new Error(`Replay failed at command #${i} (${cmd.type}): ${r.error}`);
    state = r.state;
    all.push(...r.events);
  }
  return { state, events: all };
}
