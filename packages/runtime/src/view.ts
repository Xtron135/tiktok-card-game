/**
 * Render-ready views of the run + gift queues for the game view, control panel and overlays.
 * The browser never needs the content files: names, texts, legal moves and intents are resolved here.
 * Pure functions (no I/O), so they are unit-tested and the same JSON goes over the WebSocket.
 */
import {
  availableNodes, cardDef, describeEffects, legalCommands,
  type CardInstance, type Command, type Content, type EffectOp, type EngineEvent, type RunState, type StatusMap,
} from '@tcg/mode-roguelike';
import { triggerFor, type ActionInstance, type BucketView, type GiftPipeline, type SuperAttackView } from '@tcg/gift-pipeline';

export type StatusView = { id: string; name: string; stacks: number; kind: 'buff' | 'debuff' | 'neutral'; text: string };
export type CardView = {
  uid: number; id: string; name: string; level: number;
  cost: number | 'X' | 'unplayable'; type: string; rarity: string; text: string;
  target: 'none' | 'self' | 'singleEnemy' | 'allEnemies' | 'randomEnemy';
  /** Can be played right now (combat hand only). */
  playable: boolean;
  /** Monster uids this card may target (singleEnemy only). */
  targets: number[];
  /** Extra costs from attributes, e.g. [{ name: 'Ammo', amount: 1 }]. */
  extraCosts: { attribute: string; name: string; amount: number }[];
  /** Built art URL (/media/...) or null (placeholder look). */
  art: string | null;
};
export type IntentKind = 'attack' | 'defend' | 'buff' | 'debuff' | 'attackDefend' | 'attackDebuff' | 'special' | 'unknown';
export type IntentView = { id: string; display: string; text: string; kind: IntentKind; damage: number | null; hits: number };
export type MonsterView = {
  uid: number; id: string; name: string; category: string; alive: boolean;
  hp: number; maxHp: number; block: number; statuses: StatusView[]; intent: IntentView | null; phase: number;
  art: string | null;
};
export type PotionView = { slot: number; id: string; name: string; text: string; target: string; usable: boolean; targets: number[] };
export type ItemView = { id: string; name: string; text: string; rarity: string; icon?: string | null };
export type MapNodeView = { id: string; row: number; col: number; room: string; next: string[]; state: 'visited' | 'current' | 'available' | 'locked' };

export type GameView = {
  phase: RunState['phase'];
  seed: string; difficulty: string; act: number; floor: number;
  player: {
    name: string; hp: number; maxHp: number; block: number; energy: number; maxEnergy: number; gold: number;
    statuses: StatusView[]; relics: ItemView[]; potions: (PotionView | null)[]; deckSize: number;
    characterId: string;
    art: string | null;
    attributes: { id: string; name: string; value: number; max: number | null }[];
  };
  combat: null | {
    turn: number; side: 'player' | 'monster' | 'over'; monsters: MonsterView[]; hand: CardView[];
    drawCount: number; discardCount: number; exhaustCount: number;
    skipMonsterTurns: number;
    nextPlayerAttack: { add: number; multiply: number; execute: boolean } | null;
    nextMonsterAttack: { add: number; multiply: number; execute: boolean } | null;
    canEndTurn: boolean;
  };
  map: { rows: number; columns: number; bossId: string; nodes: MapNodeView[] };
  reward: null | { gold: number; cards: (CardView & { index: number; legal: boolean })[]; cardTaken: boolean; potion: ItemView | null; canTakePotion: boolean; relic: ItemView | null };
  shop: null | { items: { index: number; kind: string; item: ItemView; card: CardView | null; price: number; sold: boolean; legal: boolean }[]; removePrice: number; canRemove: boolean };
  event: null | { title: string; text: string; choices: { index: number; label: string; legal: boolean }[] };
  rest: null | { done: boolean; canHeal: boolean; canUpgrade: boolean };
  treasure: null | { gold: number; relic: ItemView | null };
  choice: null | { kind: string; count: number; cards: CardView[] };
  deck: CardView[];
  canProceed: boolean;
  result: 'victory' | 'defeat' | null;
  stats: RunState['stats'];
};

const isNum = (x: unknown): x is number => typeof x === 'number';

export function statusViews(content: Content, st: StatusMap): StatusView[] {
  return Object.entries(st).filter(([, n]) => n !== 0).map(([id, stacks]) => {
    const d = content.statuses.get(id);
    return { id, name: d?.name ?? id, stacks, kind: d?.kind ?? 'neutral', text: d?.description ?? '' };
  });
}

/** Only built media URLs reach the client (a source project has asset ids there, which the browser can't load). */
export const mediaUrl = (v: unknown): string | null => (typeof v === 'string' && /^\/media\/[A-Za-z0-9_.-]+$/.test(v) ? v : null);

export function cardView(content: Content, inst: CardInstance | { uid?: number; id: string; level: number }, extra?: Partial<Pick<CardView, 'playable' | 'targets'>>): CardView {
  const d = cardDef(content, inst);
  const name = inst.level > 0 && !d.name.endsWith('+') ? `${d.name}+` : d.name;
  return {
    uid: 'uid' in inst && inst.uid !== undefined ? inst.uid : -1,
    id: d.id, name, level: inst.level,
    cost: d.cost, type: d.type, rarity: d.rarity,
    text: d.description ?? describeEffects(content, d.effects),
    target: d.target,
    playable: extra?.playable ?? false,
    targets: extra?.targets ?? [],
    extraCosts: d.extraCosts.map((x) => ({ attribute: x.attribute, name: content.attributes.get(x.attribute)?.name ?? x.attribute, amount: x.amount })),
    art: mediaUrl(d.art),
  };
}

function item(content: Content, kind: 'relic' | 'potion' | 'card', id: string): ItemView {
  if (kind === 'relic') { const d = content.relics.get(id); return { id, name: d?.name ?? id, text: d?.description ?? '', rarity: d?.rarity ?? 'common', icon: mediaUrl(d?.icon) }; }
  if (kind === 'potion') { const d = content.potions.get(id); return { id, name: d?.name ?? id, text: d?.description || (d ? describeEffects(content, d.effects) : ''), rarity: d?.rarity ?? 'common', icon: mediaUrl(d?.icon) }; }
  const d = content.cards.get(id);
  return { id, name: d?.name ?? id, text: d ? d.description ?? describeEffects(content, d.effects) : '', rarity: d?.rarity ?? 'common' };
}

/** Classify an intent for its icon/colour and pull out the visible damage numbers. */
export function intentSummary(effects: readonly EffectOp[]): { kind: IntentKind; damage: number | null; hits: number } {
  let attack = false; let defend = false; let buff = false; let debuff = false; let damage: number | null = null; let hits = 1;
  const walk = (list: readonly EffectOp[]) => {
    for (const e of list) {
      const o = e as Record<string, unknown> & { op: string };
      if (o.op === 'damage' && o.target !== 'self') {
        attack = true;
        if (damage === null && isNum(o.amount)) { damage = o.amount; hits = isNum(o.hits) ? Math.max(1, o.hits) : 1; }
      } else if (o.op === 'gainBlock') defend = true;
      else if (o.op === 'applyStatus') { if (o.target === 'self' || o.target === 'allMonsters') buff = true; else debuff = true; }
      else if (o.op === 'repeat' && Array.isArray(o.effects)) walk(o.effects as EffectOp[]);
    }
  };
  walk(effects);
  const kind: IntentKind = attack && defend ? 'attackDefend' : attack && debuff ? 'attackDebuff' : attack ? 'attack' : defend ? 'defend' : debuff ? 'debuff' : buff ? 'buff' : effects.length ? 'special' : 'unknown';
  return { kind, damage, hits };
}

export function buildGameView(content: Content, s: RunState): GameView {
  const legal = legalCommands(content, s);
  const has = (pred: (c: Command) => boolean) => legal.some(pred);
  const p = s.player;
  const c = s.combat;
  const inCombat = s.phase === 'combat' && c !== null;

  const potions = p.potions.map((id, slot): PotionView | null => {
    if (!id) return null;
    const d = content.potions.get(id);
    const usable = legal.some((x) => x.type === 'usePotion' && x.slot === slot);
    const targets = d?.target === 'singleEnemy' && c ? c.monsters.filter((m) => m.alive).map((m) => m.uid) : [];
    return { slot, ...item(content, 'potion', id), target: d?.target ?? 'none', usable, targets };
  });

  let combat: GameView['combat'] = null;
  if (c) {
    const playableTargets = new Map<number, number[]>();
    const playable = new Set<number>();
    for (const x of legal) {
      if (x.type !== 'playCard') continue;
      playable.add(x.uid);
      if (x.target !== undefined) playableTargets.set(x.uid, [...(playableTargets.get(x.uid) ?? []), x.target]);
    }
    combat = {
      turn: c.turn, side: c.side,
      monsters: c.monsters.map((m) => {
        const def = content.monsters.get(m.id);
        const it = def?.intents.find((i) => i.id === m.intent);
        return {
          uid: m.uid, id: m.id, name: def?.name ?? m.id, category: def?.category ?? 'normal', alive: m.alive,
          hp: m.hp, maxHp: m.maxHp, block: m.block, statuses: statusViews(content, m.statuses), phase: m.phase, art: mediaUrl(def?.art),
          intent: it && m.alive ? { id: it.id, display: it.display, text: describeEffects(content, it.effects, { monster: true }), ...intentSummary(it.effects) } : null,
        };
      }),
      hand: c.hand.map((h) => cardView(content, h, { playable: inCombat && playable.has(h.uid), targets: playableTargets.get(h.uid) ?? [] })),
      drawCount: c.draw.length, discardCount: c.discard.length, exhaustCount: c.exhaust.length,
      skipMonsterTurns: c.skipMonsterTurns,
      nextPlayerAttack: c.nextPlayerAttack, nextMonsterAttack: c.nextMonsterAttack,
      canEndTurn: has((x) => x.type === 'endTurn'),
    };
  }

  const avail = new Set(s.phase === 'map' ? availableNodes(s.map, s.mapPos) : []);
  const visited = new Set(s.visited);
  const map: GameView['map'] = {
    rows: s.map.rows, columns: s.map.columns, bossId: s.map.bossId,
    nodes: Object.values(s.map.nodes).map((n) => ({
      id: n.id, row: n.row, col: n.col, room: n.room, next: n.next,
      state: n.id === s.mapPos ? 'current' : avail.has(n.id) ? 'available' : visited.has(n.id) ? 'visited' : 'locked',
    })),
  };

  const r = s.reward;
  const reward: GameView['reward'] = r && s.phase === 'reward' ? {
    gold: r.gold, cardTaken: r.cardTaken,
    cards: r.cards.map((id, index) => ({ ...cardView(content, { id, level: 0 }), index, legal: has((x) => x.type === 'rewardCard' && x.index === index) })),
    potion: r.potion ? item(content, 'potion', r.potion) : null,
    canTakePotion: has((x) => x.type === 'rewardPotion'),
    relic: r.relic ? item(content, 'relic', r.relic) : null,
  } : null;

  const sh = s.shop;
  const shop: GameView['shop'] = sh && s.phase === 'shop' ? {
    items: sh.items.map((it, index) => ({
      index, kind: it.kind, item: item(content, it.kind, it.id), card: it.kind === 'card' ? cardView(content, { id: it.id, level: 0 }) : null,
      price: it.price, sold: it.sold, legal: has((x) => x.type === 'shopBuy' && x.index === index),
    })),
    removePrice: sh.removePrice, canRemove: has((x) => x.type === 'shopRemoveCard'),
  } : null;

  let event: GameView['event'] = null;
  if (s.event && s.phase === 'event') {
    const ev = content.events.get(s.event.id);
    const page = ev?.pages.find((pg) => pg.id === s.event?.page);
    if (ev && page) event = {
      title: ev.title, text: [ev.text, page.text].filter(Boolean).join(' '),
      choices: page.choices.map((ch, index) => ({ index, label: ch.label, legal: has((x) => x.type === 'eventChoice' && x.index === index) })),
    };
  }

  const ch = s.pendingChoice;
  let choice: GameView['choice'] = null;
  if (ch) {
    const pool = ch.from === 'hand' ? c?.hand ?? [] : ch.from === 'combat' && c ? [...c.hand, ...c.draw, ...c.discard] : p.deck;
    choice = { kind: ch.kind, count: ch.count, cards: ch.options.map((uid) => pool.find((x) => x.uid === uid)).filter((x): x is CardInstance => !!x).map((x) => cardView(content, x)) };
  }

  return {
    phase: s.phase, seed: s.seed, difficulty: s.difficultyId, act: s.act, floor: s.floor,
    player: {
      name: content.characters.get(p.characterId)?.name ?? p.characterId,
      hp: p.hp, maxHp: p.maxHp, block: p.block, energy: p.energy, maxEnergy: p.maxEnergy, gold: p.gold,
      statuses: statusViews(content, p.statuses), relics: p.relics.map((id) => item(content, 'relic', id)), potions, deckSize: p.deck.length,
      characterId: p.characterId,
      art: mediaUrl(content.characters.get(p.characterId)?.art),
      attributes: (content.characters.get(p.characterId)?.showAttributes ?? []).map((id) => {
        const d = content.attributes.get(id);
        return { id, name: d?.name ?? id, value: p.attributes[id] ?? d?.initial ?? 0, max: d?.max ?? null };
      }),
    },
    combat, map, reward, shop, event,
    rest: s.rest && s.phase === 'rest' ? { done: s.rest.done, canHeal: has((x) => x.type === 'rest' && x.action === 'heal'), canUpgrade: has((x) => x.type === 'rest' && x.action === 'upgrade') } : null,
    treasure: s.treasure && s.phase === 'treasure' ? { gold: s.treasure.gold, relic: s.treasure.relic ? item(content, 'relic', s.treasure.relic) : null } : null,
    choice,
    deck: p.deck.map((x) => cardView(content, x)),
    canProceed: has((x) => x.type === 'proceed'),
    result: s.phase === 'victory' || s.phase === 'defeat' ? s.phase : null,
    stats: s.stats,
  };
}

// ---------- queues ----------

export type ActionView = {
  id: string; label: string; ruleName: string; status: ActionInstance['status']; timing: string; priority: number;
  side: string; contributors: string[]; coins: number; expiresInMs: number | null; burst: boolean; notes: string[];
};
export type QueueView = {
  paused: boolean; giftsPaused: boolean; giftBacklog: number;
  actions: ActionView[]; recentDone: ActionView[]; current: ActionView | null;
  buckets: (BucketView & { closesInMs: number | null })[];
  /** Gift damage held for the next attack / turn ("+X Damage Next Turn" above the hero). 0 = nothing waiting. */
  pendingDamage: number;
};

export function actionView(a: ActionInstance, now: number): ActionView {
  return {
    id: a.id, label: a.label, ruleName: a.ruleName, status: a.status,
    timing: typeof a.timing === 'string' ? a.timing : a.timing.trigger,
    priority: a.priority, side: a.side, contributors: a.contributors.map((x) => x.nickname), coins: a.totalCoins,
    expiresInMs: a.expiresAt === null ? null : Math.max(0, Math.round(a.expiresAt - now)),
    burst: a.burstId !== undefined, notes: a.notes.slice(-3),
  };
}

/** Damage these effects add for the player: bonus on the next attack + direct hits on monsters. */
function bonusDamage(effects: readonly EffectOp[]): number {
  let sum = 0;
  for (const e of effects) {
    if (e.op === 'modifyNext') { if (e.scope === 'playerAttack' && isNum(e.add)) sum += e.add; }
    else if (e.op === 'damage' || e.op === 'loseHp') {
      if (e.target === 'player' || e.target === 'self' || !isNum(e.amount)) continue;
      sum += e.amount * (e.op === 'damage' && isNum(e.hits) ? Math.max(1, e.hits) : 1);
    } else if (e.op === 'repeat' && isNum(e.times)) sum += e.times * bonusDamage(e.effects);
  }
  return sum;
}

/**
 * Total gift damage still waiting for its moment in this fight: actions held in the queue, plus the bonus the
 * engine already stored for the next attack (a held action moves there when its wait times out).
 * Immediate actions and actions held for the next fight are not counted.
 */
export function pendingGiftDamage(p: GiftPipeline, s: RunState): number {
  let sum = s.combat?.nextPlayerAttack?.add ?? 0;
  for (const a of p.actions.list()) {
    const at = a.status === 'waitingForTrigger' ? triggerFor(a.timing) : null;
    if (at?.startsWith('combat.') && at !== 'combat.start') sum += bonusDamage(a.effects);
  }
  return Math.max(0, Math.floor(sum));
}

export function buildQueueView(p: GiftPipeline, s: RunState): QueueView {
  const now = p.clock.now();
  const done = p.actions.completed();
  return {
    paused: p.actions.paused, giftsPaused: p.gifts.paused, giftBacklog: p.gifts.backlog,
    actions: p.actions.list().map((a) => actionView(a, now)),
    recentDone: done.slice(-15).reverse().map((a) => actionView(a, now)),
    current: p.actions.current ? actionView(p.actions.current, now) : null,
    buckets: p.buckets().map((b) => ({ ...b, closesInMs: b.closesAt === null ? null : Math.max(0, Math.round(b.closesAt - now)) })),
    pendingDamage: pendingGiftDamage(p, s),
  };
}

export type { SuperAttackView };

// ---------- log ----------

export type LogKind = 'game' | 'damage' | 'gift' | 'action' | 'super' | 'warning' | 'system';
export type LogEntry = { seq: number; at: string; kind: LogKind; text: string };

function who(content: Content, s: RunState, ref: 'player' | number | null): string {
  if (ref === 'player') return 'You';
  if (ref === null) return '?';
  const m = s.combat?.monsters.find((x) => x.uid === ref);
  return m ? content.monsters.get(m.id)?.name ?? m.id : `#${ref}`;
}

/** Engine events → short log lines (null = not worth a line). `s` is the state after the command. */
export function describeEvent(content: Content, s: RunState, e: EngineEvent): { kind: LogKind; text: string } | null {
  switch (e.type) {
    case 'cardPlayed': return { kind: 'game', text: `Played ${content.cards.get(e.id)?.name ?? e.id}${e.target !== null ? ` on ${who(content, s, e.target)}` : ''}` };
    case 'damage': if (e.dodged) return { kind: 'damage', text: `${who(content, s, e.target)} dodged the attack!` };
      return e.amount + e.blocked > 0 ? { kind: 'damage', text: `${who(content, s, e.target)} ${e.target === 'player' ? 'take' : 'takes'} ${e.hpLost} damage${e.blocked ? ` (${e.blocked} blocked)` : ''}${e.external ? ' [gift]' : ''}` } : null;
    case 'healed': return e.amount > 0 ? { kind: 'game', text: `${who(content, s, e.target)} healed ${e.amount}` } : null;
    case 'monsterDied': return { kind: 'game', text: `${content.monsters.get(e.id)?.name ?? e.id} died` };
    case 'monsterTurnSkipped': return { kind: 'super', text: 'Monster turn SKIPPED' };
    case 'monsterPhase': return { kind: 'game', text: `${who(content, s, e.monster)} enters phase ${e.phase}` };
    case 'monsterSpawned': return { kind: 'game', text: `${content.monsters.get(e.id)?.name ?? e.id} appears` };
    case 'combatStarted': return { kind: 'game', text: `Combat: ${e.monsters.map((m) => content.monsters.get(m.id)?.name ?? m.id).join(', ')}` };
    case 'roomEntered': return { kind: 'game', text: `Floor ${e.floor}: ${e.room} room` };
    case 'relicAdded': return { kind: 'game', text: `Relic: ${content.relics.get(e.id)?.name ?? e.id}` };
    case 'potionUsed': return { kind: 'game', text: `Used ${content.potions.get(e.id)?.name ?? e.id}` };
    case 'externalResult': return e.status === 'notTriggered' ? null : { kind: 'action', text: `Gift action ${e.actionId}: ${e.status}${e.reason ? ` (${e.reason})` : ''}` };
    case 'runEnded': return { kind: 'system', text: `RUN OVER: ${e.result.toUpperCase()} on floor ${e.floor}` };
    case 'log': return { kind: 'game', text: e.message };
    default: return null;
  }
}
