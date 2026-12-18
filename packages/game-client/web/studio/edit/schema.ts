/** Field descriptors for the effect builder (mirrors EffectOpSchema in @tcg/mode-roguelike content-schema.ts). */
export type FieldKind =
  | 'amount' | 'target' | 'status' | 'bool' | 'num' | 'attr' | 'room'
  | { select: readonly string[] } | { ref: 'cards' | 'relics' | 'potions' | 'monsters' };
export type Field = { key: string; label: string; kind: FieldKind; optional?: boolean; def?: unknown };

export const TARGETS = ['selectedEnemy', 'frontEnemy', 'randomEnemy', 'allEnemies', 'lowestHpEnemy', 'highestHpEnemy', 'boss', 'allMonsters', 'player', 'self'] as const;
export const ROOMS = ['monster', 'elite', 'boss', 'shop', 'event', 'treasure', 'rest'] as const;
export const CARD_TARGETS = ['none', 'self', 'singleEnemy', 'allEnemies', 'randomEnemy'] as const;
export const TIMINGS = ['immediate', 'nextPlayerTurn', 'nextMonsterTurn', 'nextPlayerAttack', 'nextMonsterAttack', 'endOfTurn', 'startOfNextTurn', 'nextRoom', 'nextEncounter'] as const;
export const INTENT_DISPLAYS = ['attack', 'defend', 'buff', 'debuff', 'attackDefend', 'attackDebuff', 'special', 'unknown'] as const;

const A = (key = 'amount', label = 'Amount', def: unknown = 6): Field => ({ key, label, kind: 'amount', def });
const T = (def = 'selectedEnemy'): Field => ({ key: 'target', label: 'Target', kind: 'target', def });

export const OPS: Record<string, { label: string; fields: Field[]; group: string }> = {
  damage: { label: 'Deal damage', group: 'Combat', fields: [A(), T(), { key: 'hits', label: 'Hits', kind: 'amount', optional: true, def: 2 }, { key: 'pierceBlock', label: 'Ignores block', kind: 'bool', optional: true, def: true }, { key: 'lifesteal', label: 'Lifesteal %', kind: 'num', optional: true, def: 50 }] },
  gainBlock: { label: 'Gain block', group: 'Combat', fields: [A('amount', 'Amount', 5), T('player')] },
  heal: { label: 'Heal', group: 'Combat', fields: [A('amount', 'Amount', 5), T('player')] },
  loseHp: { label: 'Lose HP (no block)', group: 'Combat', fields: [A('amount', 'Amount', 3), T('player')] },
  removeBlock: { label: 'Remove block', group: 'Combat', fields: [A('amount', 'Amount ("all" ok)', 'all'), T()] },
  applyStatus: { label: 'Apply buff/debuff', group: 'Combat', fields: [{ key: 'status', label: 'Buff/debuff', kind: 'status', def: '' }, { key: 'stacks', label: 'Stacks', kind: 'amount', def: 2 }, T()] },
  removeStatus: { label: 'Remove buff/debuff', group: 'Combat', fields: [{ key: 'status', label: 'Buff/debuff', kind: 'status', def: 'allDebuffs' }, T('player')] },
  kill: { label: 'Kill (execute)', group: 'Combat', fields: [T(), { key: 'respectsImmunity', label: 'Bosses immune', kind: 'bool', optional: true, def: true }] },
  modifyNext: { label: 'Change next attack', group: 'Combat', fields: [{ key: 'scope', label: 'Whose attack', kind: { select: ['playerAttack', 'monsterAttack'] }, def: 'playerAttack' }, { key: 'add', label: 'Add damage', kind: 'amount', optional: true, def: 5 }, { key: 'multiply', label: 'Multiply', kind: 'num', optional: true, def: 2 }, { key: 'execute', label: 'Execute', kind: 'bool', optional: true, def: true }] },
  skipMonsterTurns: { label: 'Monsters skip turns', group: 'Combat', fields: [A('turns', 'Turns', 1)] },
  spawnMonster: { label: 'Spawn monster', group: 'Combat', fields: [{ key: 'monster', label: 'Monster', kind: { ref: 'monsters' }, def: '' }, { key: 'maxOnField', label: 'Max on field', kind: 'num', optional: true, def: 4 }] },
  gainEnergy: { label: 'Gain energy', group: 'Cards', fields: [A('amount', 'Amount', 1)] },
  loseEnergy: { label: 'Lose energy', group: 'Cards', fields: [A('amount', 'Amount', 1)] },
  draw: { label: 'Draw cards', group: 'Cards', fields: [A('amount', 'Amount', 2)] },
  discard: { label: 'Discard cards', group: 'Cards', fields: [A('amount', 'Amount', 1), { key: 'choice', label: 'Who picks', kind: { select: ['random', 'player'] }, def: 'player' }] },
  shuffleDeck: { label: 'Shuffle draw pile', group: 'Cards', fields: [] },
  addCard: { label: 'Add card', group: 'Cards', fields: [{ key: 'card', label: 'Card (or pool:id)', kind: { ref: 'cards' }, def: '' }, { key: 'to', label: 'To', kind: { select: ['hand', 'draw', 'discard', 'deck'] }, def: 'hand' }, { key: 'count', label: 'Count', kind: 'amount', optional: true, def: 1 }, { key: 'upgraded', label: 'Upgraded', kind: 'bool', optional: true, def: true }] },
  removeCard: { label: 'Remove a card from deck', group: 'Cards', fields: [{ key: 'choice', label: 'Who picks', kind: { select: ['random', 'player'] }, def: 'player' }] },
  upgradeCard: { label: 'Upgrade cards', group: 'Cards', fields: [{ key: 'scope', label: 'Which', kind: { select: ['random', 'player', 'allInHand'] }, def: 'player' }, A('count', 'Count', 1)] },
  gainGold: { label: 'Gain gold', group: 'Run', fields: [A('amount', 'Amount', 25)] },
  loseGold: { label: 'Lose gold', group: 'Run', fields: [A('amount', 'Amount', 25)] },
  multiplyGold: { label: 'Multiply gold', group: 'Run', fields: [{ key: 'factor', label: 'Factor', kind: 'num', def: 2 }] },
  gainMaxHp: { label: 'Gain max HP', group: 'Run', fields: [A('amount', 'Amount', 5)] },
  addRelic: { label: 'Give relic', group: 'Run', fields: [{ key: 'relic', label: 'Relic (or pool:id)', kind: { ref: 'relics' }, def: '' }] },
  addPotion: { label: 'Give potion', group: 'Run', fields: [{ key: 'potion', label: 'Potion (or pool:id)', kind: { ref: 'potions' }, def: '' }] },
  setNextRoom: { label: 'Force next room', group: 'Run', fields: [{ key: 'roomType', label: 'Room', kind: 'room', def: 'treasure' }] },
  setAttribute: { label: 'Change attribute (e.g. Ammo)', group: 'Run', fields: [{ key: 'attribute', label: 'Attribute', kind: 'attr', def: '' }, { key: 'mode', label: 'Mode', kind: { select: ['add', 'set'] }, def: 'add' }, A('amount', 'Amount', 1)] },
  conditional: { label: 'If ... then ... (advanced)', group: 'Advanced', fields: [] },
  repeat: { label: 'Repeat (advanced)', group: 'Advanced', fields: [] },
  randomOf: { label: 'Random choice (advanced)', group: 'Advanced', fields: [] },
};
export const ADVANCED = new Set(['conditional', 'repeat', 'randomOf']);

type Ctx = { firstStatus?: string | undefined; firstAttr?: string | undefined; firstCard?: string | undefined; firstMonster?: string | undefined; firstRelic?: string | undefined; firstPotion?: string | undefined };
export function newEffect(op: string, ctx: Ctx = {}): Record<string, unknown> {
  if (op === 'conditional') return { op, if: { hpBelowPercent: 50, of: 'player' }, then: [{ op: 'heal', amount: 5, target: 'player' }] };
  if (op === 'repeat') return { op, times: 2, effects: [{ op: 'damage', amount: 3, target: 'randomEnemy' }] };
  if (op === 'randomOf') return { op, options: [{ weight: 1, effects: [{ op: 'gainGold', amount: 20 }] }, { weight: 1, effects: [{ op: 'heal', amount: 5, target: 'player' }] }] };
  const e: Record<string, unknown> = { op };
  for (const f of OPS[op]?.fields ?? []) {
    if (f.optional) continue;
    let v = f.def;
    if (f.kind === 'status' && !v) v = ctx.firstStatus ?? '';
    if (f.kind === 'attr') v = ctx.firstAttr ?? '';
    if (typeof f.kind === 'object' && 'ref' in f.kind && !v) v = { cards: ctx.firstCard, monsters: ctx.firstMonster, relics: ctx.firstRelic, potions: ctx.firstPotion }[f.kind.ref] ?? '';
    e[f.key] = v;
  }
  return e;
}

/** Text box value <-> amount: "6" → 6, "coins" → { formula: "coins" } (min/max kept). */
export function amountToText(v: unknown): string {
  if (typeof v === 'number') return String(v);
  if (v === 'all') return 'all';
  if (v && typeof v === 'object' && 'formula' in v) return String((v as { formula: string }).formula);
  return '';
}
export function textToAmount(t: string, prev: unknown): unknown {
  const s = t.trim();
  if (s === 'all') return 'all';
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  if (!s) return 0;
  const keep = prev && typeof prev === 'object' && 'formula' in prev ? prev as Record<string, unknown> : {};
  return { ...keep, formula: s };
}

/** "pool:x" <-> { pool: "x" } for pool references. */
export const refToText = (v: unknown) => (v && typeof v === 'object' && 'pool' in v ? `pool:${String((v as { pool: string }).pool)}` : String(v ?? ''));
export const textToRef = (t: string) => (t.startsWith('pool:') ? { pool: t.slice(5).trim() } : t.trim());

export const slug = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 48) || 'item';
export function uniqueId(base: string, taken: Iterable<string>): string {
  const set = new Set(taken);
  let id = slug(base); let n = 2;
  while (set.has(id)) id = `${slug(base)}_${n++}`;
  return id;
}
