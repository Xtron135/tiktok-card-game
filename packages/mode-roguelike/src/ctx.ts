/** Per-command reduction context and small shared helpers. */
import { Rng, compileFormula } from '@tcg/engine-core';
import type { Content } from './content.ts';
import type { Amount, CardDef, Cmp, Condition, DifficultyDef, TargetSel } from './content-schema.ts';
import type { EngineEvent, EntityRef, TriggerPoint } from './events.ts';
import type { CardInstance, Combatant, MonsterState, RunState } from './state.ts';
import type { ExternalAction } from './commands.ts';

/** A rule violation by a command (e.g. not enough energy). The state is left unchanged. */
export class RuleError extends Error {
  override name = 'RuleError';
}

export type EffectSource =
  | { kind: 'player' }
  | { kind: 'card'; uid: number; cardType: string; isAttack: boolean }
  | { kind: 'monster'; uid: number; isAttack: boolean }
  | { kind: 'status'; owner: EntityRef; status: string }
  | { kind: 'relic'; id: string }
  | { kind: 'potion'; id: string }
  | { kind: 'event'; id: string }
  | { kind: 'external'; actionId: string };

export type Ctx = {
  content: Content;
  s: RunState;
  rng: Rng;
  events: EngineEvent[];
  inject: Partial<Record<TriggerPoint, ExternalAction[]>>;
  injectUsed: Set<TriggerPoint>;
  /** Guards against runaway recursion (hooks triggering hooks). */
  depth: number;
};

export type EffectScope = {
  source: EffectSource;
  /** Monster uid chosen by the player (cards/potions with singleEnemy) or by the external action. */
  selected: number | null;
  vars: Record<string, number>;
};

export function emit(ctx: Ctx, e: EngineEvent): void { ctx.events.push(e); }

export function difficulty(ctx: Ctx): DifficultyDef {
  const d = ctx.content.dungeon.difficulties;
  return d.find((x) => x.id === ctx.s.difficultyId) ?? (d[0] as DifficultyDef);
}

// ---------- entities ----------

export function selfRef(src: EffectSource): EntityRef {
  if (src.kind === 'monster') return src.uid;
  if (src.kind === 'status') return src.owner;
  return 'player';
}

export function monsterByUid(ctx: Ctx, uid: number): MonsterState | undefined {
  return ctx.s.combat?.monsters.find((m) => m.uid === uid);
}

export function aliveMonsters(ctx: Ctx): MonsterState[] {
  return ctx.s.combat?.monsters.filter((m) => m.alive) ?? [];
}

export function entity(ctx: Ctx, ref: EntityRef): Combatant | undefined {
  if (ref === 'player') return ctx.s.player;
  const m = monsterByUid(ctx, ref);
  return m && m.alive ? m : undefined;
}

/** Resolve a target selector relative to the effect's owner ("self"). Enemies of a monster = the player. */
export function resolveTargets(ctx: Ctx, sel: TargetSel, scope: EffectScope): EntityRef[] {
  const self = selfRef(scope.source);
  if (sel === 'self') return [self];
  if (sel === 'player') return ['player'];
  if (sel === 'allMonsters') return aliveMonsters(ctx).map((m) => m.uid);
  if (self !== 'player') return ['player']; // enemy selectors from a monster's view
  const alive = aliveMonsters(ctx);
  if (alive.length === 0) return [];
  switch (sel) {
    case 'selectedEnemy': {
      const m = scope.selected !== null ? alive.find((x) => x.uid === scope.selected) : undefined;
      return [(m ?? (alive[0] as MonsterState)).uid];
    }
    case 'frontEnemy': return [(alive[0] as MonsterState).uid];
    case 'randomEnemy': return [(ctx.rng.pick(alive) as MonsterState).uid];
    case 'allEnemies': return alive.map((m) => m.uid);
    case 'lowestHpEnemy': return [alive.reduce((a, b) => (b.hp < a.hp ? b : a)).uid];
    case 'highestHpEnemy': return [alive.reduce((a, b) => (b.hp > a.hp ? b : a)).uid];
    case 'boss': {
      const boss = alive.find((m) => ctx.content.monsters.get(m.id)?.category === 'boss');
      return boss ? [boss.uid] : [];
    }
  }
}

// ---------- amounts & conditions ----------

export function baseVars(ctx: Ctx): Record<string, number> {
  const p = ctx.s.player;
  const c = ctx.s.combat;
  const v: Record<string, number> = {
    hp: p.hp, maxHp: p.maxHp, block: p.block, gold: p.gold, energy: p.energy,
    act: ctx.s.act + 1, floor: ctx.s.floor, turn: c?.turn ?? 0,
    handSize: c?.hand.length ?? 0, enemiesAlive: aliveMonsters(ctx).length,
    cardsPlayedThisTurn: c?.cardsPlayedThisTurn ?? 0,
  };
  for (const [k, val] of Object.entries(p.attributes)) v[`attr_${k}`] = val;
  return v;
}

export function evalAmount(ctx: Ctx, a: Amount | undefined, scope: EffectScope, fallback = 0): number {
  if (a === undefined) return fallback;
  if (typeof a === 'number') return a;
  let v = compileFormula(a.formula)({ ...baseVars(ctx), ...scope.vars });
  if (a.min !== undefined) v = Math.max(a.min, v);
  if (a.max !== undefined) v = Math.min(a.max, v);
  return Math.floor(v);
}

function cmp(a: number, op: Cmp, b: number): boolean {
  switch (op) {
    case '<': return a < b;
    case '<=': return a <= b;
    case '=': return a === b;
    case '>=': return a >= b;
    case '>': return a > b;
  }
}

export function evalCondition(ctx: Ctx, k: Condition, scope: EffectScope): boolean {
  if ('all' in k) return k.all.every((x) => evalCondition(ctx, x, scope));
  if ('any' in k) return k.any.some((x) => evalCondition(ctx, x, scope));
  if ('not' in k) return !evalCondition(ctx, k.not, scope);
  if ('turnAtLeast' in k) return (ctx.s.combat?.turn ?? 0) >= k.turnAtLeast;
  if ('enemiesAlive' in k) return cmp(aliveMonsters(ctx).length, k.enemiesAlive.op, k.enemiesAlive.value);
  if ('gold' in k) return cmp(ctx.s.player.gold, k.gold.op, k.gold.value);
  if ('attribute' in k) return cmp(ctx.s.player.attributes[k.attribute] ?? 0, k.op, k.value);
  if ('cardsPlayed' in k) return cmp(ctx.s.combat?.cardsPlayedThisTurn ?? 0, k.cardsPlayed.op, k.cardsPlayed.value);
  if ('hpBelowPercent' in k) {
    const ref = resolveTargets(ctx, k.of, scope)[0];
    const e = ref === undefined ? undefined : entity(ctx, ref);
    return !!e && e.hp * 100 < e.maxHp * k.hpBelowPercent;
  }
  if ('hasStatus' in k) {
    const ref = resolveTargets(ctx, k.of, scope)[0];
    const e = ref === undefined ? undefined : entity(ctx, ref);
    return !!e && (e.statuses[k.hasStatus] ?? 0) >= (k.minStacks ?? 1);
  }
  return false;
}

// ---------- cards ----------

/** Card definition with upgrade patches applied up to the instance level. */
export function cardDef(ctx: Ctx | Content, inst: CardInstance | { id: string; level: number }): CardDef {
  const content = 'content' in ctx ? ctx.content : ctx;
  const base = content.cards.get(inst.id);
  if (!base) throw new RuleError(`Unknown card '${inst.id}'`);
  if (!inst.level || !base.upgrade) return base;
  let def: CardDef = { ...base };
  for (const patch of base.upgrade.patches.slice(0, inst.level)) {
    def = { ...def, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) } as CardDef;
  }
  if (!base.upgrade.patches[0]?.name) def.name = `${base.name}${'+'.repeat(inst.level)}`;
  return def;
}

export function maxLevel(ctx: Ctx | Content, id: string): number {
  const content = 'content' in ctx ? ctx.content : ctx;
  return content.cards.get(id)?.upgrade?.patches.length ?? 0;
}

export function isAttackType(ctx: Ctx, type: string): boolean {
  return ctx.content.cardTypes.get(type)?.countsAsAttack ?? false;
}

export function newUid(ctx: Ctx): number { return ctx.s.nextUid++; }
