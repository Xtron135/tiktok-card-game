/**
 * Combat loop (proposal §5.2): start → [player turn: start, draw, play/potion/end] → [monster turn] → loop,
 * until victory (all monsters dead) or defeat (player HP 0).
 */
import type { EncounterDef, RoomType } from './content-schema.ts';
import { RuleError, aliveMonsters, cardDef, emit, isAttackType, monsterByUid, type Ctx, type EffectScope } from './ctx.ts';
import {
  createMonster, decayStatuses, removeFromDeck, runEffects, runRelicHook, runStatusHook,
} from './effects.ts';
import { pickIntent, recordIntent } from './monsters.ts';
import { drawCards, upgradeInstance } from './piles.ts';
import type { AttackMod, CardInstance, CombatState, MonsterState } from './state.ts';
import { trigger } from './triggers.ts';

export function startCombat(ctx: Ctx, enc: EncounterDef, roomType: RoomType): void {
  const p = ctx.s.player;
  const deck: CardInstance[] = p.deck.map((c) => ({ ...c }));
  const innate = deck.filter((c) => cardDef(ctx, c).keywords.includes('innate'));
  const rest = ctx.rng.shuffle(deck.filter((c) => !innate.includes(c)));
  const c: CombatState = {
    encounterId: enc.id, tier: enc.tier, roomType, turn: 0, side: 'player',
    monsters: [], draw: [...rest, ...innate], // draw pops from the end → innate first
    hand: [], discard: [], exhaust: [], played: [],
    skipMonsterTurns: 0, nextPlayerAttack: null, nextMonsterAttack: null, cardsPlayedThisTurn: 0, cardsPlayedThisCombat: 0,
  };
  ctx.s.combat = c;
  ctx.s.phase = 'combat';
  p.block = 0;
  p.statuses = {};
  for (const a of ctx.content.attributes.values()) if (a.resetsPerCombat) p.attributes[a.id] = a.initial;
  for (const id of enc.monsters) c.monsters.push(createMonster(ctx, id));
  emit(ctx, { type: 'phase', phase: 'combat' });
  emit(ctx, { type: 'combatStarted', encounterId: enc.id, monsters: c.monsters.map((m) => ({ uid: m.uid, id: m.id, hp: m.hp })) });
  runRelicHook(ctx, 'onCombatStart');
  trigger(ctx, 'combat.start');
  for (const m of c.monsters) pickIntent(ctx, m);
  if (!isOver(ctx)) startPlayerTurn(ctx);
}

export function isOver(ctx: Ctx): boolean {
  return ctx.s.player.hp <= 0 || aliveMonsters(ctx).length === 0;
}

function startPlayerTurn(ctx: Ctx): void {
  const c = ctx.s.combat as CombatState;
  const p = ctx.s.player;
  c.turn++;
  c.side = 'player';
  c.cardsPlayedThisTurn = 0;
  p.block = 0;
  p.energy = p.maxEnergy;
  emit(ctx, { type: 'turnStarted', side: 'player', turn: c.turn });
  emit(ctx, { type: 'energyChanged', energy: p.energy });
  runStatusHook(ctx, 'player', 'onTurnStart');
  decayStatuses(ctx, 'player', 'turnStart');
  if (isOver(ctx)) return;
  runRelicHook(ctx, 'onPlayerTurnStart');
  drawCards(ctx, p.handSize);
  trigger(ctx, 'combat.playerTurnStart');
}

function requirePlayerTurn(ctx: Ctx): CombatState {
  const c = ctx.s.combat;
  if (ctx.s.phase !== 'combat' || !c || c.side !== 'player') throw new RuleError('Not your turn');
  if (ctx.s.pendingChoice) throw new RuleError('Make the pending choice first');
  return c;
}

export function playableReason(ctx: Ctx, inst: CardInstance): string | null {
  const def = cardDef(ctx, inst);
  if (def.cost === 'unplayable') return 'This card cannot be played';
  if (typeof def.cost === 'number' && def.cost > ctx.s.player.energy) return 'Not enough energy';
  for (const xc of def.extraCosts) {
    if ((ctx.s.player.attributes[xc.attribute] ?? 0) < xc.amount) return `Not enough ${ctx.content.attributes.get(xc.attribute)?.name ?? xc.attribute}`;
  }
  return null;
}

export function playCard(ctx: Ctx, uid: number, target: number | undefined): void {
  const c = requirePlayerTurn(ctx);
  const idx = c.hand.findIndex((x) => x.uid === uid);
  if (idx < 0) throw new RuleError('That card is not in your hand');
  const inst = c.hand[idx] as CardInstance;
  const def = cardDef(ctx, inst);
  const why = playableReason(ctx, inst);
  if (why) throw new RuleError(why);
  let selected: number | null = null;
  if (def.target === 'singleEnemy') {
    const alive = aliveMonsters(ctx);
    if (target === undefined) {
      if (alive.length !== 1) throw new RuleError('Choose a target');
      selected = (alive[0] as MonsterState).uid;
    } else {
      if (!monsterByUid(ctx, target)?.alive) throw new RuleError('Invalid target');
      selected = target;
    }
  }
  const p = ctx.s.player;
  const x = def.cost === 'X' ? p.energy : 0;
  p.energy -= def.cost === 'X' ? p.energy : (def.cost as number);
  emit(ctx, { type: 'energyChanged', energy: p.energy });
  for (const xc of def.extraCosts) {
    p.attributes[xc.attribute] = (p.attributes[xc.attribute] ?? 0) - xc.amount;
    emit(ctx, { type: 'attributeChanged', attribute: xc.attribute, value: p.attributes[xc.attribute] as number });
  }
  c.hand.splice(idx, 1);
  const isAttack = isAttackType(ctx, def.type);
  emit(ctx, { type: 'cardPlayed', uid, id: inst.id, target: selected, isAttack });
  ctx.s.stats.cardsPlayed++;

  if (isAttack) trigger(ctx, 'combat.beforePlayerAttack');
  const mod: AttackMod | null = isAttack ? c.nextPlayerAttack : null;
  if (isAttack) c.nextPlayerAttack = null;
  const scope: EffectScope = { source: { kind: 'card', uid, cardType: def.type, isAttack }, selected, vars: { x } };
  if (def.target === 'randomEnemy') {
    const m = ctx.rng.pick(aliveMonsters(ctx));
    scope.selected = m ? m.uid : null;
  }
  runEffects(ctx, def.effects, scope, mod);
  if (mod?.execute && scope.selected !== null) {
    runEffects(ctx, [{ op: 'kill', target: 'selectedEnemy', respectsImmunity: true }], scope);
  }

  // where the card goes
  const type = ctx.content.cardTypes.get(def.type);
  if (type?.removedOnPlay) { c.played.push(inst); emit(ctx, { type: 'cardMoved', uid, to: 'played' }); }
  else if (def.keywords.includes('exhaust')) { c.exhaust.push(inst); emit(ctx, { type: 'cardMoved', uid, to: 'exhaust' }); }
  else { c.discard.push(inst); emit(ctx, { type: 'cardMoved', uid, to: 'discard' }); }

  c.cardsPlayedThisTurn++;
  c.cardsPlayedThisCombat++;
  if (isAttack) runStatusHook(ctx, 'player', 'onAttack');
  relicCardPlayed(ctx, def.type);
  if (isAttack) trigger(ctx, 'combat.afterPlayerAttack');
  trigger(ctx, 'combat.cardPlayed');
}

function relicCardPlayed(ctx: Ctx, cardType: string): void {
  const p = ctx.s.player;
  for (const id of [...p.relics]) {
    const r = ctx.content.relics.get(id)?.onCardPlayed;
    if (!r || (r.cardType && r.cardType !== cardType)) continue;
    const n = (p.relicCounters[id] ?? 0) + 1;
    if (n >= r.every) {
      p.relicCounters[id] = 0;
      emit(ctx, { type: 'relicTriggered', id });
      runEffects(ctx, r.effects, { source: { kind: 'relic', id }, selected: null, vars: {} });
    } else p.relicCounters[id] = n;
  }
}

export function usePotion(ctx: Ctx, slot: number, target: number | undefined): void {
  const p = ctx.s.player;
  const id = p.potions[slot];
  if (!id) throw new RuleError('No potion in that slot');
  if (ctx.s.pendingChoice) throw new RuleError('Make the pending choice first');
  const def = ctx.content.potions.get(id);
  if (!def) throw new RuleError(`Unknown potion '${id}'`);
  const inCombat = ctx.s.phase === 'combat' && ctx.s.combat?.side === 'player';
  if (def.combatOnly && !inCombat) throw new RuleError('This potion can only be used in combat, on your turn');
  if (ctx.s.phase === 'combat' && !inCombat) throw new RuleError('Not your turn');
  let selected: number | null = null;
  if (def.target === 'singleEnemy') {
    const alive = aliveMonsters(ctx);
    selected = target !== undefined && monsterByUid(ctx, target)?.alive ? target : (alive[0]?.uid ?? null);
    if (selected === null) throw new RuleError('No target');
  }
  p.potions[slot] = null;
  emit(ctx, { type: 'potionUsed', id, slot });
  runEffects(ctx, def.effects, { source: { kind: 'potion', id }, selected, vars: {} });
}

export function endTurn(ctx: Ctx): void {
  const c = requirePlayerTurn(ctx);
  trigger(ctx, 'combat.playerTurnEnd');
  runStatusHook(ctx, 'player', 'onTurnEnd');
  runRelicHook(ctx, 'onPlayerTurnEnd');
  decayStatuses(ctx, 'player', 'turnEnd');
  if (isOver(ctx)) return;
  // curses (and other cards) that punish you for keeping them in hand
  for (const inst of [...c.hand]) {
    const def = cardDef(ctx, inst);
    if (def.onTurnEndInHand.length) runEffects(ctx, def.onTurnEndInHand, { source: { kind: 'card', uid: inst.uid, cardType: def.type, isAttack: false }, selected: null, vars: {} });
    if (isOver(ctx)) return;
  }
  // hand cleanup
  for (const inst of c.hand.splice(0)) {
    const kw = cardDef(ctx, inst).keywords;
    if (kw.includes('retain')) { c.hand.push(inst); continue; }
    if (kw.includes('ethereal')) { c.exhaust.push(inst); emit(ctx, { type: 'cardMoved', uid: inst.uid, to: 'exhaust' }); continue; }
    c.discard.push(inst);
    emit(ctx, { type: 'cardMoved', uid: inst.uid, to: 'discard' });
  }
  monsterTurn(ctx);
  if (!isOver(ctx)) startPlayerTurn(ctx);
}

function monsterTurn(ctx: Ctx): void {
  const c = ctx.s.combat as CombatState;
  c.side = 'monster';
  emit(ctx, { type: 'turnStarted', side: 'monster', turn: c.turn });
  trigger(ctx, 'combat.monsterTurnStart');
  const skipAll = c.skipMonsterTurns > 0;
  if (skipAll) {
    c.skipMonsterTurns--;
    emit(ctx, { type: 'monsterTurnSkipped', remaining: c.skipMonsterTurns });
  }
  const acted: MonsterState[] = [];
  for (const m of [...c.monsters]) {
    if (!m.alive || isOver(ctx)) continue;
    m.block = 0;
    m.giftDamageThisTurn = 0;
    runStatusHook(ctx, m.uid, 'onTurnStart');
    decayStatuses(ctx, m.uid, 'turnStart');
    if (!m.alive || isOver(ctx)) continue;
    const stunned = Object.entries(m.statuses).some(([id, n]) => n > 0 && ctx.content.statuses.get(id)?.skipTurn);
    if (skipAll || stunned) {
      emit(ctx, { type: 'monsterSkipped', monster: m.uid, reason: skipAll ? 'skipTurn' : 'stunned' });
    } else if (m.intent) {
      const def = ctx.content.monsters.get(m.id);
      const intent = def?.intents.find((i) => i.id === m.intent);
      if (intent) {
        const isAttack = intent.effects.some((e) => e.op === 'damage');
        let mod: AttackMod | null = null;
        if (isAttack) {
          trigger(ctx, 'combat.beforeMonsterAttack');
          mod = c.nextMonsterAttack;
          c.nextMonsterAttack = null;
        }
        emit(ctx, { type: 'monsterActed', monster: m.uid, intent: intent.id });
        runEffects(ctx, intent.effects, { source: { kind: 'monster', uid: m.uid, isAttack }, selected: null, vars: {} }, mod);
        if (isAttack && m.alive) runStatusHook(ctx, m.uid, 'onAttack');
        recordIntent(m, intent.id);
        acted.push(m);
      }
    }
    if (m.alive && !isOver(ctx)) {
      runStatusHook(ctx, m.uid, 'onTurnEnd');
      decayStatuses(ctx, m.uid, 'turnEnd');
    }
  }
  if (isOver(ctx)) return;
  for (const m of acted) pickIntent(ctx, m);
  // monsters spawned this turn that have no intent yet
  for (const m of c.monsters) if (m.alive && !m.intent) pickIntent(ctx, m);
  trigger(ctx, 'combat.monsterTurnEnd');
}

/** Called after every command: resolves victory/defeat. Returns true if the combat ended. */
export function settleCombat(ctx: Ctx): 'victory' | 'defeat' | null {
  const c = ctx.s.combat;
  if (ctx.s.phase !== 'combat' || !c || c.side === 'over') return null;
  if (ctx.s.player.hp <= 0) {
    c.side = 'over';
    trigger(ctx, 'combat.defeat');
    return 'defeat';
  }
  if (aliveMonsters(ctx).length > 0) return null;
  c.side = 'over';
  ctx.s.pendingChoice = ctx.s.pendingChoice?.from === 'combat' ? null : ctx.s.pendingChoice;
  ctx.s.combatsWon++;
  runRelicHook(ctx, 'onCombatVictory');
  trigger(ctx, 'combat.victory');
  const p = ctx.s.player;
  p.block = 0;
  p.statuses = {};
  return 'victory';
}

/** Resolve a pending choice (discard / upgrade / remove). */
export function resolveChoice(ctx: Ctx, uids: number[]): void {
  const ch = ctx.s.pendingChoice;
  if (!ch) throw new RuleError('Nothing to choose');
  const unique = [...new Set(uids)];
  if (unique.length !== ch.count) throw new RuleError(`Pick exactly ${ch.count}`);
  if (!unique.every((u) => ch.options.includes(u))) throw new RuleError('Invalid pick');
  ctx.s.pendingChoice = null;
  const c = ctx.s.combat;
  for (const uid of unique) {
    if (ch.kind === 'removeCard') removeFromDeck(ctx, uid);
    else if (ch.kind === 'upgradeCard') {
      const pool = ch.from === 'combat' && c ? [...c.hand, ...c.draw, ...c.discard] : ctx.s.player.deck;
      const inst = pool.find((x) => x.uid === uid);
      if (inst) upgradeInstance(ctx, inst);
    } else if (ch.kind === 'discard' && c) {
      const i = c.hand.findIndex((x) => x.uid === uid);
      if (i >= 0) {
        const [card] = c.hand.splice(i, 1);
        c.discard.push(card as CardInstance);
        emit(ctx, { type: 'cardMoved', uid, to: 'discard' });
      }
    }
  }
  if (ch.after === 'restDone' && ctx.s.rest) ctx.s.rest.done = true;
}
