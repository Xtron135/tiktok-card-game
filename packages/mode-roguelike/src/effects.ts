/**
 * The single effect interpreter (proposal §5.1): cards, intents, statuses, relics, potions, events
 * and external (gift) actions all run through `runEffects`.
 */
import { poolMembers } from './content.ts';
import type { EffectOp, StatusDef } from './content-schema.ts';
import {
  RuleError, aliveMonsters, difficulty, emit, entity, evalAmount, evalCondition, monsterByUid, newUid, resolveTargets, selfRef,
  type Ctx, type EffectScope, type EffectSource,
} from './ctx.ts';
import type { EntityRef } from './events.ts';
import { checkPhases, pickIntent } from './monsters.ts';
import { canUpgrade, combatOrNull, drawCards, makeCard, upgradeInstance } from './piles.ts';
import type { AttackMod, Combatant, MonsterState } from './state.ts';

const MAX_DEPTH = 12;
const MAX_REPEAT = 50;

/** Ops that only make sense inside a combat. Outside combat they are skipped (external actions → 'invalid'). */
export const COMBAT_ONLY_OPS: ReadonlySet<EffectOp['op']> = new Set([
  'damage', 'gainBlock', 'removeBlock', 'applyStatus', 'removeStatus', 'gainEnergy', 'loseEnergy', 'draw', 'discard',
  'shuffleDeck', 'modifyNext', 'spawnMonster', 'kill', 'skipMonsterTurns',
]);

export function needsCombat(effects: EffectOp[]): boolean {
  return effects.some((e) => COMBAT_ONLY_OPS.has(e.op) || (e.op === 'loseHp' && e.target !== 'player' && e.target !== 'self'));
}

export function runEffects(ctx: Ctx, effects: readonly EffectOp[] | undefined, scope: EffectScope, attackMod?: AttackMod | null): void {
  if (!effects?.length) return;
  if (ctx.depth >= MAX_DEPTH) { emit(ctx, { type: 'log', message: 'Effect chain too deep, stopped' }); return; }
  ctx.depth++;
  try {
    for (const e of effects) {
      if (ctx.s.player.hp <= 0) break;
      runOne(ctx, e, scope, attackMod ?? null);
    }
  } finally {
    ctx.depth--;
  }
}

function runOne(ctx: Ctx, e: EffectOp, scope: EffectScope, attackMod: AttackMod | null): void {
  const amt = (a: Parameters<typeof evalAmount>[1], fb = 0) => evalAmount(ctx, a, scope, fb);
  const inCombat = combatOrNull(ctx) !== null;
  if (!inCombat && COMBAT_ONLY_OPS.has(e.op)) return;
  const p = ctx.s.player;
  switch (e.op) {
    case 'damage': {
      const hits = Math.max(1, Math.min(MAX_REPEAT, amt(e.hits, 1)));
      const base = amt(e.amount);
      for (let i = 0; i < hits; i++) {
        for (const t of resolveTargets(ctx, e.target, scope)) {
          dealDamage(ctx, scope.source, t, base, { pierce: e.pierceBlock ?? false, attackMod, lifesteal: e.lifesteal ?? 0 });
        }
      }
      return;
    }
    case 'loseHp':
      for (const t of resolveTargets(ctx, e.target, scope)) loseHp(ctx, t, amt(e.amount), scope.source);
      return;
    case 'gainBlock':
      for (const t of resolveTargets(ctx, e.target, scope)) gainBlock(ctx, t, amt(e.amount));
      return;
    case 'removeBlock':
      for (const t of resolveTargets(ctx, e.target, scope)) {
        const ent = entity(ctx, t);
        if (!ent) continue;
        const n = e.amount === 'all' ? ent.block : Math.min(ent.block, amt(e.amount));
        ent.block -= n;
        if (n > 0) emit(ctx, { type: 'blockLost', target: t, amount: n });
      }
      return;
    case 'heal':
      for (const t of resolveTargets(ctx, e.target, scope)) heal(ctx, t, amt(e.amount));
      return;
    case 'gainMaxHp': {
      const n = amt(e.amount);
      p.maxHp = Math.max(1, p.maxHp + n);
      p.hp = Math.min(p.maxHp, Math.max(n > 0 ? p.hp + n : p.hp, 0));
      emit(ctx, { type: 'maxHpChanged', maxHp: p.maxHp });
      return;
    }
    case 'applyStatus':
      for (const t of resolveTargets(ctx, e.target, scope)) applyStatus(ctx, t, e.status, amt(e.stacks));
      return;
    case 'removeStatus':
      for (const t of resolveTargets(ctx, e.target, scope)) removeStatus(ctx, t, e.status);
      return;
    case 'gainEnergy': p.energy = Math.max(0, p.energy + amt(e.amount)); emit(ctx, { type: 'energyChanged', energy: p.energy }); return;
    case 'loseEnergy': p.energy = Math.max(0, p.energy - amt(e.amount)); emit(ctx, { type: 'energyChanged', energy: p.energy }); return;
    case 'draw': drawCards(ctx, Math.min(MAX_REPEAT, amt(e.amount))); return;
    case 'discard': {
      const c = combatOrNull(ctx);
      if (!c) return;
      const n = Math.min(c.hand.length, amt(e.amount));
      if (n <= 0) return;
      if (e.choice === 'player' && scope.source.kind !== 'external') {
        requireChoice(ctx, 'discard', n, c.hand.map((x) => x.uid), 'combat');
      } else {
        for (const card of ctx.rng.sample(c.hand, n)) {
          c.hand.splice(c.hand.indexOf(card), 1);
          c.discard.push(card);
          emit(ctx, { type: 'cardMoved', uid: card.uid, to: 'discard' });
        }
      }
      return;
    }
    case 'shuffleDeck': {
      const c = combatOrNull(ctx);
      if (!c) return;
      c.draw = ctx.rng.shuffle([...c.draw, ...c.discard.splice(0)]);
      emit(ctx, { type: 'deckShuffled', count: c.draw.length });
      return;
    }
    case 'addCard': {
      const count = Math.max(1, Math.min(10, amt(e.count, 1)));
      for (let i = 0; i < count; i++) {
        const id = typeof e.card === 'string' ? e.card : ctx.rng.pick(poolMembers(ctx.content.cards, e.card.pool))?.id;
        if (!id) return;
        const inst = makeCard(ctx, id, e.upgraded ?? false);
        const c = combatOrNull(ctx);
        if (e.to === 'deck' || !c) {
          p.deck.push(inst);
          emit(ctx, { type: 'cardAdded', uid: inst.uid, id, to: 'deck' });
          continue;
        }
        if (e.to === 'hand' && c.hand.length < ctx.content.dungeon.rewards.maxHandSize) c.hand.push(inst);
        else if (e.to === 'draw') c.draw.splice(ctx.rng.int(0, c.draw.length), 0, inst);
        else c.discard.push(inst);
        emit(ctx, { type: 'cardAdded', uid: inst.uid, id, to: e.to });
      }
      return;
    }
    case 'removeCard': {
      const options = p.deck.map((x) => x.uid);
      if (!options.length) return;
      if (e.choice === 'player' && scope.source.kind !== 'external') { requireChoice(ctx, 'removeCard', 1, options, 'deck'); return; }
      const uid = ctx.rng.pick(options) as number;
      removeFromDeck(ctx, uid);
      return;
    }
    case 'upgradeCard': {
      const n = Math.max(0, amt(e.count, 1));
      const c = combatOrNull(ctx);
      const pool = c ? (e.scope === 'allInHand' ? c.hand : [...c.hand, ...c.draw, ...c.discard]) : p.deck;
      const candidates = pool.filter((x) => canUpgrade(ctx, x));
      if (!candidates.length) return;
      if (e.scope === 'allInHand') { candidates.forEach((x) => upgradeInstance(ctx, x)); return; }
      if (e.scope === 'player' && scope.source.kind !== 'external') {
        requireChoice(ctx, 'upgradeCard', n, candidates.map((x) => x.uid), c ? 'combat' : 'deck');
        return;
      }
      for (const x of ctx.rng.sample(candidates, n)) upgradeInstance(ctx, x);
      return;
    }
    case 'gainGold': changeGold(ctx, amt(e.amount)); return;
    case 'loseGold': changeGold(ctx, -amt(e.amount)); return;
    case 'multiplyGold': changeGold(ctx, Math.floor(p.gold * e.factor) - p.gold); return;
    case 'addRelic': {
      const pool = typeof e.relic === 'string' ? [e.relic] : poolMembers(ctx.content.relics, e.relic.pool).map((r) => r.id).filter((id) => !p.relics.includes(id));
      const id = ctx.rng.pick(pool);
      if (id) addRelic(ctx, id);
      return;
    }
    case 'addPotion': {
      const id = typeof e.potion === 'string' ? e.potion : ctx.rng.pick(poolMembers(ctx.content.potions, e.potion.pool))?.id;
      if (id) addPotion(ctx, id);
      return;
    }
    case 'modifyNext': {
      const c = combatOrNull(ctx);
      if (!c) return;
      const key = e.scope === 'playerAttack' ? 'nextPlayerAttack' : 'nextMonsterAttack';
      const cur: AttackMod = c[key] ?? { add: 0, multiply: 1, execute: false };
      cur.add += amt(e.add);
      cur.multiply *= e.multiply ?? 1;
      cur.execute = cur.execute || (e.execute ?? false);
      c[key] = cur;
      emit(ctx, { type: 'attackModified', scope: e.scope, add: cur.add, multiply: cur.multiply, execute: cur.execute });
      return;
    }
    case 'spawnMonster': {
      const c = combatOrNull(ctx);
      if (!c) return;
      if (aliveMonsters(ctx).length >= (e.maxOnField ?? 5)) return;
      const id = typeof e.monster === 'string' ? e.monster : ctx.rng.pick(poolMembers(ctx.content.monsters, e.monster.pool))?.id;
      if (!id) return;
      const m = createMonster(ctx, id);
      c.monsters.push(m);
      emit(ctx, { type: 'monsterSpawned', uid: m.uid, id });
      pickIntent(ctx, m);
      return;
    }
    case 'kill':
      for (const t of resolveTargets(ctx, e.target, scope)) {
        if (t === 'player') continue;
        const m = monsterByUid(ctx, t);
        if (!m?.alive) continue;
        const def = ctx.content.monsters.get(m.id);
        const immune = def?.category === 'boss' || (scope.source.kind === 'external' && def?.giftProtection?.immuneToExecute);
        if ((e.respectsImmunity ?? true) && immune) continue;
        loseHp(ctx, t, m.hp, scope.source);
      }
      return;
    case 'skipMonsterTurns': {
      const c = combatOrNull(ctx);
      if (!c) return;
      c.skipMonsterTurns += Math.max(0, amt(e.turns, 1));
      emit(ctx, { type: 'skipMonsterTurnsAdded', total: c.skipMonsterTurns });
      return;
    }
    case 'setNextRoom': ctx.s.nextRoomOverride = e.roomType; return;
    case 'setAttribute': {
      const def = ctx.content.attributes.get(e.attribute);
      const cur = p.attributes[e.attribute] ?? def?.initial ?? 0;
      let v = e.mode === 'add' ? cur + amt(e.amount) : amt(e.amount);
      if (def?.min !== undefined) v = Math.max(def.min, v);
      if (def?.max !== undefined) v = Math.min(def.max, v);
      p.attributes[e.attribute] = v;
      emit(ctx, { type: 'attributeChanged', attribute: e.attribute, value: v });
      return;
    }
    case 'conditional':
      runEffects(ctx, evalCondition(ctx, e.if, scope) ? e.then : e.else, scope, attackMod);
      return;
    case 'repeat': {
      const n = Math.max(0, Math.min(MAX_REPEAT, amt(e.times)));
      for (let i = 0; i < n; i++) runEffects(ctx, e.effects, { ...scope, vars: { ...scope.vars, i } }, attackMod);
      return;
    }
    case 'randomOf': {
      const pick = ctx.rng.weighted(e.options.map((o) => ({ item: o.effects, weight: o.weight })));
      runEffects(ctx, pick, scope, attackMod);
      return;
    }
  }
}

// ---------- damage ----------

function statusDef(ctx: Ctx, id: string): StatusDef | undefined { return ctx.content.statuses.get(id); }

function applyMods(ctx: Ctx, ent: Combatant, value: number, which: 'outgoingDamage' | 'incomingDamage' | 'blockGained'): number {
  let add = 0;
  let mult = 1;
  for (const [id, stacks] of Object.entries(ent.statuses)) {
    if (stacks <= 0) continue;
    const m = statusDef(ctx, id)?.modifiers?.[which];
    if (!m) continue;
    if (m.add !== undefined) add += m.add === 'stacks' ? stacks : m.add;
    if (m.multiply !== undefined) mult *= m.multiply;
  }
  return (value + add) * mult;
}

export function dealDamage(
  ctx: Ctx, source: EffectSource, target: EntityRef, base: number,
  opts: { pierce: boolean; attackMod: AttackMod | null; lifesteal?: number | undefined },
): number {
  const tgt = entity(ctx, target);
  if (!tgt) return 0;
  const attackerRef = source.kind === 'external' || source.kind === 'relic' || source.kind === 'potion' || source.kind === 'event' ? null : selfRef(source);
  const attacker = attackerRef === null ? undefined : entity(ctx, attackerRef);
  const external = source.kind === 'external';
  // an "attack hit" = damage from a combatant's card/intent (not statuses, relics, potions or gifts)
  const isAttackHit = attacker !== undefined && attackerRef !== target && source.kind !== 'status';
  if (isAttackHit) {
    const dodge = Object.entries(tgt.statuses).find(([id, n]) => n > 0 && statusDef(ctx, id)?.dodge);
    if (dodge) {
      setStatus(ctx, target, tgt, dodge[0], dodge[1] - 1);
      emit(ctx, { type: 'damage', source: attackerRef, target, amount: 0, blocked: 0, hpLost: 0, external, dodged: true });
      return 0;
    }
  }
  let dmg = base;
  if (attacker && source.kind !== 'status') dmg = applyMods(ctx, attacker, dmg, 'outgoingDamage');
  if (opts.attackMod) dmg = (dmg + opts.attackMod.add) * opts.attackMod.multiply;
  dmg = applyMods(ctx, tgt, dmg, 'incomingDamage');
  if (attackerRef !== null && attackerRef !== 'player') dmg = (dmg * difficulty(ctx).monsterDamagePercent) / 100;
  if (external && target !== 'player') {
    const m = monsterByUid(ctx, target as number) as MonsterState;
    const prot = ctx.content.monsters.get(m.id)?.giftProtection;
    if (prot?.damageResistancePercent) dmg = (dmg * (100 - prot.damageResistancePercent)) / 100;
    if (prot?.maxGiftDamagePerTurn !== undefined) dmg = Math.min(dmg, Math.max(0, prot.maxGiftDamagePerTurn - m.giftDamageThisTurn));
    m.giftDamageThisTurn += Math.max(0, Math.floor(dmg));
  }
  dmg = Math.max(0, Math.floor(dmg));
  const blocked = opts.pierce ? 0 : Math.min(tgt.block, dmg);
  tgt.block -= blocked;
  const hpLost = Math.min(tgt.hp, dmg - blocked);
  tgt.hp -= hpLost;
  emit(ctx, { type: 'damage', source: attackerRef, target, amount: dmg, blocked, hpLost, external });
  if (target === 'player') ctx.s.stats.damageTaken += hpLost;
  else ctx.s.stats.damageDealt += hpLost;
  if (isAttackHit && attackerRef !== null) {
    let steal = opts.lifesteal ?? 0;
    for (const [id, n] of Object.entries(attacker.statuses)) if (n > 0) steal += statusDef(ctx, id)?.lifesteal ?? 0;
    if (steal > 0 && hpLost > 0) heal(ctx, attackerRef, Math.floor((hpLost * Math.min(100, steal)) / 100));
  }
  afterHpLoss(ctx, target, hpLost);
  if (isAttackHit && attackerRef !== null && dmg > 0) afterAttackHit(ctx, target, attackerRef);
  return hpLost;
}

/** Counter (retaliate) and on-hit consumable statuses, after an attack hit landed (even if fully blocked). */
function afterAttackHit(ctx: Ctx, target: EntityRef, attackerRef: EntityRef): void {
  const tgt = entity(ctx, target);
  if (!tgt || (target !== 'player' && !(tgt as MonsterState).alive)) return;
  for (const [id, n] of Object.entries({ ...tgt.statuses })) {
    const def = statusDef(ctx, id);
    if (!def || n <= 0) continue;
    if (def.retaliate !== undefined) {
      const amount = def.retaliate === 'stacks' ? n : def.retaliate;
      const att = entity(ctx, attackerRef);
      if (amount > 0 && att && (attackerRef === 'player' || (att as MonsterState).alive)) {
        dealDamage(ctx, { kind: 'status', owner: target, status: id }, attackerRef, amount, { pierce: false, attackMod: null });
      }
    }
    if (def.consumeOnHit) setStatus(ctx, target, tgt, id, 0);
  }
}

export function loseHp(ctx: Ctx, target: EntityRef, amount: number, source: EffectSource): void {
  const tgt = entity(ctx, target);
  if (!tgt || amount <= 0) return;
  let n = amount;
  if (source.kind === 'external' && target !== 'player') {
    const m = monsterByUid(ctx, target as number) as MonsterState;
    const prot = ctx.content.monsters.get(m.id)?.giftProtection;
    if (prot?.maxGiftDamagePerTurn !== undefined) n = Math.min(n, Math.max(0, prot.maxGiftDamagePerTurn - m.giftDamageThisTurn));
    m.giftDamageThisTurn += n;
  }
  n = Math.min(tgt.hp, n);
  tgt.hp -= n;
  emit(ctx, { type: 'hpLost', target, amount: n });
  if (target === 'player') ctx.s.stats.damageTaken += n;
  else ctx.s.stats.damageDealt += n;
  afterHpLoss(ctx, target, n);
}

function afterHpLoss(ctx: Ctx, target: EntityRef, hpLost: number): void {
  const tgt = target === 'player' ? ctx.s.player : monsterByUid(ctx, target);
  if (!tgt) return;
  if (hpLost > 0) runStatusHook(ctx, target, 'onDamaged');
  if (target !== 'player') {
    const m = tgt as MonsterState;
    if (m.alive && m.hp <= 0) killMonster(ctx, m);
    else if (m.alive) checkPhases(ctx, m);
  }
}

function killMonster(ctx: Ctx, m: MonsterState): void {
  m.alive = false;
  m.hp = 0;
  m.intent = null;
  ctx.s.stats.monstersKilled++;
  emit(ctx, { type: 'monsterDied', uid: m.uid, id: m.id });
  const statuses = { ...m.statuses };
  for (const [id, stacks] of Object.entries(statuses)) {
    const hook = statusDef(ctx, id)?.hooks?.onDeath;
    if (hook && stacks > 0) runEffects(ctx, hook, { source: { kind: 'status', owner: 'player', status: id }, selected: null, vars: { stacks } });
  }
}

export function gainBlock(ctx: Ctx, target: EntityRef, amount: number): void {
  const ent = entity(ctx, target);
  if (!ent) return;
  const n = Math.max(0, Math.floor(applyMods(ctx, ent, amount, 'blockGained')));
  if (n <= 0) return;
  ent.block += n;
  emit(ctx, { type: 'blockGained', target, amount: n });
}

export function heal(ctx: Ctx, target: EntityRef, amount: number): void {
  const ent = entity(ctx, target);
  if (!ent || amount <= 0) return;
  const n = Math.min(ent.maxHp - ent.hp, amount);
  if (n <= 0) return;
  ent.hp += n;
  emit(ctx, { type: 'healed', target, amount: n });
}

// ---------- statuses ----------

export function applyStatus(ctx: Ctx, target: EntityRef, id: string, stacks: number): void {
  const ent = entity(ctx, target);
  const def = statusDef(ctx, id);
  if (!ent || !def || stacks === 0) return;
  const cur = ent.statuses[id] ?? 0;
  let next = def.stacking === 'none' ? (stacks > 0 ? 1 : 0) : cur + stacks;
  if (def.maxStacks !== undefined) next = Math.min(def.maxStacks, next);
  if (def.stacking !== 'intensity') next = Math.max(0, next);
  setStatus(ctx, target, ent, id, next);
}

function setStatus(ctx: Ctx, target: EntityRef, ent: Combatant, id: string, value: number): void {
  const cur = ent.statuses[id] ?? 0;
  if (value === 0) delete ent.statuses[id];
  else ent.statuses[id] = value;
  if (value !== cur) emit(ctx, { type: 'statusChanged', target, status: id, stacks: value, delta: value - cur });
}

export function removeStatus(ctx: Ctx, target: EntityRef, id: string): void {
  const ent = entity(ctx, target);
  if (!ent) return;
  for (const sid of Object.keys(ent.statuses)) {
    const kind = statusDef(ctx, sid)?.kind;
    if (sid === id || (id === 'allDebuffs' && kind === 'debuff') || (id === 'allBuffs' && kind === 'buff')) setStatus(ctx, target, ent, sid, 0);
  }
}

export function runStatusHook(ctx: Ctx, owner: EntityRef, hook: 'onTurnStart' | 'onTurnEnd' | 'onDamaged' | 'onAttack'): void {
  const ent = entity(ctx, owner);
  if (!ent) return;
  for (const [id, stacks] of Object.entries({ ...ent.statuses })) {
    const effects = statusDef(ctx, id)?.hooks?.[hook];
    if (!effects || stacks === 0) continue;
    runEffects(ctx, effects, { source: { kind: 'status', owner, status: id }, selected: null, vars: { stacks } });
    if (!entity(ctx, owner)) return; // died
  }
}

export function decayStatuses(ctx: Ctx, owner: EntityRef, when: 'turnStart' | 'turnEnd'): void {
  const ent = entity(ctx, owner);
  if (!ent) return;
  for (const [id, stacks] of Object.entries({ ...ent.statuses })) {
    const def = statusDef(ctx, id);
    if (!def || def.decay.when !== when) continue;
    const next = def.decay.by === 'all' ? 0 : stacks > 0 ? Math.max(0, stacks - def.decay.by) : Math.min(0, stacks + def.decay.by);
    setStatus(ctx, owner, ent, id, next);
  }
}

// ---------- player resources ----------

export function changeGold(ctx: Ctx, delta: number): void {
  const p = ctx.s.player;
  const before = p.gold;
  p.gold = Math.max(0, p.gold + delta);
  if (p.gold > before) ctx.s.stats.goldEarned += p.gold - before;
  if (p.gold !== before) emit(ctx, { type: 'goldChanged', gold: p.gold, delta: p.gold - before });
}

export function addRelic(ctx: Ctx, id: string): void {
  const def = ctx.content.relics.get(id);
  if (!def || ctx.s.player.relics.includes(id)) return;
  ctx.s.player.relics.push(id);
  emit(ctx, { type: 'relicAdded', id });
  runEffects(ctx, def.hooks.onPickup, { source: { kind: 'relic', id }, selected: null, vars: {} });
}

export function addPotion(ctx: Ctx, id: string): boolean {
  const slots = ctx.s.player.potions;
  const free = slots.indexOf(null);
  if (free < 0) return false;
  slots[free] = id;
  emit(ctx, { type: 'potionAdded', id, slot: free });
  return true;
}

export function runRelicHook(ctx: Ctx, hook: 'onCombatStart' | 'onPlayerTurnStart' | 'onPlayerTurnEnd' | 'onCombatVictory' | 'onRest'): void {
  for (const id of [...ctx.s.player.relics]) {
    const effects = ctx.content.relics.get(id)?.hooks[hook];
    if (!effects?.length) continue;
    emit(ctx, { type: 'relicTriggered', id });
    runEffects(ctx, effects, { source: { kind: 'relic', id }, selected: null, vars: {} });
  }
}

export function removeFromDeck(ctx: Ctx, uid: number): void {
  const deck = ctx.s.player.deck;
  const i = deck.findIndex((x) => x.uid === uid);
  if (i < 0) return;
  deck.splice(i, 1);
  emit(ctx, { type: 'cardMoved', uid, to: 'removed' });
}

export function requireChoice(ctx: Ctx, kind: 'removeCard' | 'upgradeCard' | 'discard', count: number, options: number[], from: 'deck' | 'combat', after?: 'restDone'): void {
  if (ctx.s.pendingChoice) throw new RuleError('A choice is already pending');
  const n = Math.min(count, options.length);
  if (n <= 0) return;
  ctx.s.pendingChoice = { kind, count: n, options, from, after };
  emit(ctx, { type: 'choiceRequired', kind, count: n, options });
}

// ---------- monsters ----------

export function createMonster(ctx: Ctx, id: string): MonsterState {
  const def = ctx.content.monsters.get(id);
  if (!def) throw new RuleError(`Unknown monster '${id}'`);
  const rolled = typeof def.maxHp === 'number' ? def.maxHp : ctx.rng.int(def.maxHp.min, def.maxHp.max);
  const hp = Math.max(1, Math.round((rolled * difficulty(ctx).monsterHpPercent) / 100));
  const statuses: Record<string, number> = {};
  for (const s of def.startingStatuses) statuses[s.status] = (statuses[s.status] ?? 0) + s.stacks;
  return {
    uid: newUid(ctx), id, hp, maxHp: hp, block: def.startingBlock ?? 0, statuses, alive: true,
    phase: 0, patternPos: 0, history: [], intent: null, giftDamageThisTurn: 0,
  };
}
