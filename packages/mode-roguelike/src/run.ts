/** Run flow: map → rooms (combat/elite/boss/shop/event/rest/treasure) → rewards → next act / victory. */
import { Rng, seedRng } from '@tcg/engine-core';
import { poolMembers, type Content } from './content.ts';
import type { ActDef, EncounterDef, RoomType } from './content-schema.ts';
import { RuleError, cardDef, emit, evalCondition, type Ctx, type EffectScope } from './ctx.ts';
import { addPotion, addRelic, changeGold, heal, requireChoice, runEffects, runRelicHook } from './effects.ts';
import { availableNodes, generateMap } from './map.ts';
import { canUpgrade } from './piles.ts';
import { startCombat } from './combat.ts';
import { RUN_STATE_VERSION, type CardInstance, type RunState, type ShopItem } from './state.ts';
import { trigger } from './triggers.ts';

export type NewRunOptions = { seed: string | number; characterId?: string | undefined; difficultyId?: string | undefined };

export function createRunState(content: Content, opts: NewRunOptions): RunState {
  const ch = opts.characterId ? content.characters.get(opts.characterId) : [...content.characters.values()][0];
  if (!ch) throw new RuleError(`Unknown character '${opts.characterId}'`);
  const diff = content.dungeon.difficulties.find((d) => d.id === opts.difficultyId) ?? content.dungeon.difficulties[0];
  if (!diff) throw new RuleError('No difficulty defined');
  const rngState = seedRng(String(opts.seed));
  const rng = new Rng(rngState);
  const act = content.dungeon.acts[0] as ActDef;
  const map = generateMap(act, rng);
  let uid = 1;
  const attributes: Record<string, number> = {};
  for (const a of content.attributes.values()) attributes[a.id] = a.initial;
  return {
    version: RUN_STATE_VERSION,
    seed: String(opts.seed),
    rng: rngState,
    nextUid: 1000,
    difficultyId: diff.id,
    phase: 'map',
    act: 0,
    floor: 0,
    map,
    mapPos: null,
    visited: [],
    player: {
      characterId: ch.id, hp: ch.maxHp, maxHp: ch.maxHp, block: 0, statuses: {},
      gold: Math.max(0, ch.gold + diff.startingGoldDelta), energy: ch.energy, maxEnergy: ch.energy, handSize: ch.handSize,
      deck: ch.startingDeck.map((id) => ({ uid: uid++, id, level: 0 })),
      relics: [], relicCounters: {}, potions: Array.from({ length: ch.potionSlots }, () => null), attributes,
    },
    combat: null, reward: null, shop: null, event: null, treasure: null, rest: null, pendingChoice: null,
    nextRoomOverride: null, seenEvents: [], recentEncounters: [], combatsWon: 0,
    stats: { floorsCleared: 0, monstersKilled: 0, damageDealt: 0, damageTaken: 0, cardsPlayed: 0, goldEarned: 0, externalActions: 0 },
  };
}

/** Starting relics run their onPickup inside the first command context. */
export function initRun(ctx: Ctx): void {
  const ch = ctx.content.characters.get(ctx.s.player.characterId);
  for (const id of ch?.startingRelics ?? []) addRelic(ctx, id);
  trigger(ctx, 'run.start');
  emit(ctx, { type: 'phase', phase: 'map' });
}

export function currentAct(ctx: Ctx): ActDef {
  return ctx.content.dungeon.acts[ctx.s.act] as ActDef;
}

export function selectNode(ctx: Ctx, nodeId: string): void {
  if (ctx.s.phase !== 'map') throw new RuleError('You can only move on the map');
  if (ctx.s.pendingChoice) throw new RuleError('Make the pending choice first');
  if (!availableNodes(ctx.s.map, ctx.s.mapPos).includes(nodeId)) throw new RuleError('That room is not reachable');
  const node = ctx.s.map.nodes[nodeId];
  if (!node) throw new RuleError('Unknown node');
  ctx.s.mapPos = nodeId;
  ctx.s.visited.push(nodeId);
  ctx.s.floor++;
  let room: RoomType = node.room;
  if (ctx.s.nextRoomOverride && room !== 'boss') { room = ctx.s.nextRoomOverride; }
  ctx.s.nextRoomOverride = null;
  emit(ctx, { type: 'roomEntered', nodeId, room, floor: ctx.s.floor });
  trigger(ctx, 'run.roomEnter');
  enterRoom(ctx, room, node.content, node.row);
}

function enterRoom(ctx: Ctx, room: RoomType, content: string | undefined, row: number): void {
  const act = currentAct(ctx);
  switch (room) {
    case 'monster':
    case 'elite':
    case 'boss': {
      const enc = (content && ctx.content.encounters.get(content)) || pickEncounter(ctx, act, room, row);
      startCombat(ctx, enc, room);
      return;
    }
    case 'shop': openShop(ctx, act); return;
    case 'event': {
      const ev = pickEvent(ctx, act, content);
      if (!ev) { enterRoom(ctx, 'monster', undefined, row); return; }
      ctx.s.event = { id: ev, page: ctx.content.events.get(ev)?.pages[0]?.id ?? '' };
      if (!ctx.s.seenEvents.includes(ev)) ctx.s.seenEvents.push(ev);
      setPhase(ctx, 'event');
      return;
    }
    case 'rest': ctx.s.rest = { done: false }; setPhase(ctx, 'rest'); return;
    case 'treasure': {
      const relic = pickRelic(ctx, ['common', 'uncommon', 'rare'], { common: 50, uncommon: 35, rare: 15 });
      const gold = ctx.rng.int(20, 40);
      ctx.s.treasure = { relic, gold };
      if (relic) addRelic(ctx, relic);
      changeGold(ctx, gold);
      setPhase(ctx, 'treasure');
      return;
    }
  }
}

function setPhase(ctx: Ctx, phase: RunState['phase']): void {
  ctx.s.phase = phase;
  emit(ctx, { type: 'phase', phase });
}

function pickEncounter(ctx: Ctx, act: ActDef, room: RoomType, row: number): EncounterDef {
  const pools = act.encounterPools;
  let ids: string[] | undefined;
  if (room === 'boss') ids = pools.boss;
  else if (room === 'elite') ids = pools.elite?.length ? pools.elite : pools.hard?.length ? pools.hard : pools.normal;
  else {
    if (ctx.s.combatsWon < act.easyFirstN && pools.easy?.length) ids = pools.easy;
    else if (act.hardFromRow !== undefined && row >= act.hardFromRow && pools.hard?.length) ids = pools.hard;
    else ids = pools.normal?.length ? pools.normal : pools.easy;
  }
  const all = ids ?? [];
  const fresh = all.filter((id) => !ctx.s.recentEncounters.includes(id));
  const id = ctx.rng.pick(fresh.length ? fresh : all);
  const enc = id ? ctx.content.encounters.get(id) : undefined;
  if (!enc) throw new RuleError(`No encounter available for ${room}`);
  ctx.s.recentEncounters.push(enc.id);
  if (ctx.s.recentEncounters.length > 2) ctx.s.recentEncounters.shift();
  return enc;
}

function pickEvent(ctx: Ctx, act: ActDef, fixed: string | undefined): string | undefined {
  if (fixed && ctx.content.events.has(fixed)) return fixed;
  const entries = act.eventPool
    .map((id) => ctx.content.events.get(id))
    .filter((e) => e && !(e.oncePerRun && ctx.s.seenEvents.includes(e.id)) && (e.minAct ?? 1) <= ctx.s.act + 1)
    .map((e) => ({ item: e!.id, weight: e!.weight }));
  return ctx.rng.weighted(entries);
}

function pickRelic(ctx: Ctx, rarities: string[], weights: Record<string, number>): string | null {
  const owned = new Set(ctx.s.player.relics);
  const byRarity = (r: string) => [...ctx.content.relics.values()].filter((x) => x.rarity === r && !owned.has(x.id)).map((x) => x.id);
  const rarity = ctx.rng.weighted(rarities.filter((r) => byRarity(r).length).map((r) => ({ item: r, weight: weights[r] ?? 1 })));
  return rarity ? (ctx.rng.pick(byRarity(rarity)) ?? null) : null;
}

function pickCards(ctx: Ctx, n: number, weights: Record<string, number>): string[] {
  const ch = ctx.content.characters.get(ctx.s.player.characterId);
  const pool = ch ? poolMembers(ctx.content.cards, ch.cardPool) : [];
  const out: string[] = [];
  for (let i = 0; i < n * 10 && out.length < n; i++) {
    const rarity = ctx.rng.weighted(Object.entries(weights).map(([item, weight]) => ({ item, weight })));
    const candidates = pool.filter((c) => c.rarity === rarity && !out.includes(c.id));
    const pick = ctx.rng.pick(candidates.length ? candidates : pool.filter((c) => !out.includes(c.id)));
    if (pick) out.push(pick.id);
  }
  return out;
}

/** After a won combat: gold, card choice, potion chance, relic (elite/boss). */
export function offerRewards(ctx: Ctx): void {
  const c = ctx.s.combat;
  if (!c) return;
  const r = ctx.content.dungeon.rewards;
  let gold = 0;
  for (const m of c.monsters) {
    const loot = ctx.content.monsters.get(m.id)?.loot?.gold;
    if (loot) gold += ctx.rng.int(loot.min, loot.max);
  }
  const isElite = c.roomType === 'elite';
  const isBoss = c.roomType === 'boss';
  const cards = pickCards(ctx, r.cardChoices, isElite || isBoss ? r.eliteRarityWeights : r.rarityWeights);
  const potionPool = [...ctx.content.potions.values()];
  const potion = ctx.rng.chance(isBoss ? 1 : r.potionChance) ? (ctx.rng.pick(potionPool)?.id ?? null) : null;
  let relic: string | null = null;
  if (isBoss) relic = pickRelic(ctx, ['boss', 'rare'], { boss: 1, rare: 0.0001 });
  else if (isElite) relic = pickRelic(ctx, ['common', 'uncommon', 'rare'], { common: 50, uncommon: 35, rare: 15 });
  ctx.s.reward = { gold, cards, cardTaken: false, potion, relic, isBoss };
  changeGold(ctx, gold);
  if (relic) addRelic(ctx, relic);
  emit(ctx, { type: 'rewardOffered', gold, cards, potion, relic });
  ctx.s.stats.floorsCleared++;
  setPhase(ctx, 'reward');
}

export function rewardCard(ctx: Ctx, index: number): void {
  const r = ctx.s.reward;
  if (ctx.s.phase !== 'reward' || !r) throw new RuleError('No rewards to take');
  if (r.cardTaken) throw new RuleError('Card already taken');
  const id = r.cards[index];
  if (!id) throw new RuleError('Invalid card choice');
  r.cardTaken = true;
  const inst: CardInstance = { uid: ctx.s.nextUid++, id, level: 0 };
  ctx.s.player.deck.push(inst);
  emit(ctx, { type: 'cardAdded', uid: inst.uid, id, to: 'deck' });
}

export function rewardPotion(ctx: Ctx): void {
  const r = ctx.s.reward;
  if (ctx.s.phase !== 'reward' || !r?.potion) throw new RuleError('No potion to take');
  if (!addPotion(ctx, r.potion)) throw new RuleError('Potion slots are full (discard one first)');
  r.potion = null;
}

// ---------- shop ----------

function openShop(ctx: Ctx, act: ActDef): void {
  const def = act.shop ? ctx.content.shops.get(act.shop) : [...ctx.content.shops.values()][0];
  const items: ShopItem[] = [];
  const ch = ctx.content.characters.get(ctx.s.player.characterId);
  for (const slot of def?.slots ?? []) {
    let pool: string[] = [];
    if (slot.kind === 'card') pool = (slot.pool ? poolMembers(ctx.content.cards, slot.pool) : ch ? poolMembers(ctx.content.cards, ch.cardPool) : []).map((x) => x.id);
    if (slot.kind === 'relic') pool = (slot.pool ? poolMembers(ctx.content.relics, slot.pool) : [...ctx.content.relics.values()].filter((x) => x.rarity !== 'boss' && x.rarity !== 'starter')).map((x) => x.id).filter((id) => !ctx.s.player.relics.includes(id));
    if (slot.kind === 'potion') pool = (slot.pool ? poolMembers(ctx.content.potions, slot.pool) : [...ctx.content.potions.values()]).map((x) => x.id);
    for (const id of ctx.rng.sample(pool.filter((id) => !items.some((it) => it.id === id)), slot.count)) {
      let price = ctx.rng.int(slot.price.min, slot.price.max);
      if (slot.saleChance && ctx.rng.chance(slot.saleChance)) price = Math.floor(price / 2);
      items.push({ kind: slot.kind, id, price, sold: false });
    }
  }
  ctx.s.shop = { shopId: def?.id ?? null, items, removePrice: def?.removeCardPrice ?? 75, removeUsed: false };
  setPhase(ctx, 'shop');
}

export function shopBuy(ctx: Ctx, index: number): void {
  const shop = ctx.s.shop;
  if (ctx.s.phase !== 'shop' || !shop) throw new RuleError('Not in a shop');
  const it = shop.items[index];
  if (!it || it.sold) throw new RuleError('Not for sale');
  if (ctx.s.player.gold < it.price) throw new RuleError('Not enough gold');
  if (it.kind === 'potion' && !ctx.s.player.potions.includes(null)) throw new RuleError('Potion slots are full');
  changeGold(ctx, -it.price);
  it.sold = true;
  if (it.kind === 'card') {
    const inst: CardInstance = { uid: ctx.s.nextUid++, id: it.id, level: 0 };
    ctx.s.player.deck.push(inst);
    emit(ctx, { type: 'cardAdded', uid: inst.uid, id: it.id, to: 'deck' });
  } else if (it.kind === 'relic') addRelic(ctx, it.id);
  else addPotion(ctx, it.id);
}

export function shopRemoveCard(ctx: Ctx): void {
  const shop = ctx.s.shop;
  if (ctx.s.phase !== 'shop' || !shop) throw new RuleError('Not in a shop');
  if (shop.removeUsed) throw new RuleError('Card removal already used here');
  if (ctx.s.player.gold < shop.removePrice) throw new RuleError('Not enough gold');
  if (ctx.s.player.deck.length <= 1) throw new RuleError('Your deck is too small');
  changeGold(ctx, -shop.removePrice);
  shop.removeUsed = true;
  requireChoice(ctx, 'removeCard', 1, ctx.s.player.deck.map((x) => x.uid), 'deck');
}

// ---------- events ----------

export function eventChoice(ctx: Ctx, index: number): void {
  const st = ctx.s.event;
  if (ctx.s.phase !== 'event' || !st) throw new RuleError('No event');
  if (ctx.s.pendingChoice) throw new RuleError('Make the pending choice first');
  const def = ctx.content.events.get(st.id);
  const page = def?.pages.find((p) => p.id === st.page);
  const choice = page?.choices[index];
  if (!def || !choice) throw new RuleError('Invalid choice');
  const scope: EffectScope = { source: { kind: 'event', id: def.id }, selected: null, vars: {} };
  if (choice.requires && !evalCondition(ctx, choice.requires, scope)) throw new RuleError('Requirement not met');
  runEffects(ctx, choice.effects, scope);
  if (ctx.s.player.hp <= 0) return;
  if (choice.next) { st.page = choice.next; return; }
  ctx.s.event = null;
  // an event may have queued a combat-free choice (remove/upgrade); it is resolved on the map
  toMap(ctx);
}

// ---------- rest ----------

export function rest(ctx: Ctx, action: 'heal' | 'upgrade'): void {
  if (ctx.s.phase !== 'rest' || !ctx.s.rest) throw new RuleError('Not at a rest site');
  if (ctx.s.rest.done) throw new RuleError('Already rested');
  if (ctx.s.pendingChoice) throw new RuleError('Make the pending choice first');
  if (action === 'heal') {
    const p = ctx.s.player;
    heal(ctx, 'player', Math.ceil((p.maxHp * ctx.content.dungeon.rewards.restHealPercent) / 100));
    ctx.s.rest.done = true;
  } else {
    const options = ctx.s.player.deck.filter((x) => canUpgrade(ctx, x)).map((x) => x.uid);
    if (!options.length) throw new RuleError('No card can be upgraded');
    requireChoice(ctx, 'upgradeCard', 1, options, 'deck', 'restDone');
  }
  runRelicHook(ctx, 'onRest');
}

// ---------- proceed ----------

export function proceed(ctx: Ctx): void {
  if (ctx.s.pendingChoice) throw new RuleError('Make the pending choice first');
  const ph = ctx.s.phase;
  if (ph === 'reward') {
    const isBoss = ctx.s.reward?.isBoss ?? false;
    ctx.s.reward = null;
    ctx.s.combat = null;
    trigger(ctx, 'run.roomExit');
    if (isBoss) { nextAct(ctx); return; }
    toMap(ctx);
    return;
  }
  if (ph === 'shop') { ctx.s.shop = null; trigger(ctx, 'run.roomExit'); toMap(ctx); return; }
  if (ph === 'treasure') { ctx.s.treasure = null; trigger(ctx, 'run.roomExit'); toMap(ctx); return; }
  if (ph === 'rest') {
    if (!ctx.s.rest?.done) throw new RuleError('Choose rest or upgrade first');
    ctx.s.rest = null;
    trigger(ctx, 'run.roomExit');
    toMap(ctx);
    return;
  }
  throw new RuleError(`Cannot proceed from ${ph}`);
}

function toMap(ctx: Ctx): void {
  setPhase(ctx, 'map');
}

function nextAct(ctx: Ctx): void {
  const acts = ctx.content.dungeon.acts;
  if (ctx.s.act + 1 >= acts.length) { endRun(ctx, 'victory'); return; }
  ctx.s.act++;
  const p = ctx.s.player;
  const pct = ctx.content.dungeon.difficulties.find((d) => d.id === ctx.s.difficultyId)?.healAfterBossPercent ?? 100;
  heal(ctx, 'player', Math.ceil(((p.maxHp - p.hp) * pct) / 100));
  ctx.s.map = generateMap(acts[ctx.s.act] as ActDef, ctx.rng);
  ctx.s.mapPos = null;
  ctx.s.visited = [];
  emit(ctx, { type: 'log', message: `Act ${ctx.s.act + 1}: ${currentAct(ctx).name}` });
  toMap(ctx);
}

export function endRun(ctx: Ctx, result: 'victory' | 'defeat'): void {
  setPhase(ctx, result);
  ctx.s.pendingChoice = null;
  trigger(ctx, 'run.end');
  emit(ctx, { type: 'runEnded', result, floor: ctx.s.floor });
}

export function cardName(content: Content, inst: CardInstance): string { return cardDef(content, inst).name; }
