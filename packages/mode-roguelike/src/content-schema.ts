/**
 * Content schemas for the roguelike game mode (proposal §5.3, DATA_MODELS §2-7).
 * Everything the engine plays with is data: cards, statuses, monsters, relics, potions, events, shops, dungeon.
 * Unknown fields are kept (looseObject) for forward compatibility.
 */
import { z } from 'zod';
import { IdSchema } from '@tcg/schema';

// ---------- amounts, targets, conditions ----------

export const AmountSchema = z.union([
  z.number(),
  z.object({ formula: z.string().min(1).max(500), min: z.number().optional(), max: z.number().optional() }),
]);
export type Amount = z.infer<typeof AmountSchema>;

export const TARGET_SELECTORS = [
  'self', 'player', 'selectedEnemy', 'frontEnemy', 'randomEnemy', 'allEnemies',
  'lowestHpEnemy', 'highestHpEnemy', 'boss', 'allMonsters',
] as const;
export const TargetSelSchema = z.enum(TARGET_SELECTORS);
export type TargetSel = z.infer<typeof TargetSelSchema>;

const CmpSchema = z.enum(['<', '<=', '=', '>=', '>']);
export type Cmp = z.infer<typeof CmpSchema>;

export type Condition =
  | { hpBelowPercent: number; of: TargetSel }
  | { hasStatus: string; of: TargetSel; minStacks?: number | undefined }
  | { turnAtLeast: number }
  | { enemiesAlive: { op: Cmp; value: number } }
  | { attribute: string; op: Cmp; value: number }
  | { cardsPlayed: { op: Cmp; value: number } }
  | { gold: { op: Cmp; value: number } }
  | { all: Condition[] }
  | { any: Condition[] }
  | { not: Condition };

export const ConditionSchema: z.ZodType<Condition> = z.lazy(() =>
  z.union([
    z.object({ hpBelowPercent: z.number(), of: TargetSelSchema }),
    z.object({ hasStatus: IdSchema, of: TargetSelSchema, minStacks: z.number().optional() }),
    z.object({ turnAtLeast: z.number().int() }),
    z.object({ enemiesAlive: z.object({ op: CmpSchema, value: z.number() }) }),
    z.object({ attribute: IdSchema, op: CmpSchema, value: z.number() }),
    z.object({ cardsPlayed: z.object({ op: CmpSchema, value: z.number() }) }),
    z.object({ gold: z.object({ op: CmpSchema, value: z.number() }) }),
    z.object({ all: z.array(ConditionSchema) }),
    z.object({ any: z.array(ConditionSchema) }),
    z.object({ not: ConditionSchema }),
  ]),
);

// ---------- effect ops ----------

export const ROOM_TYPES = ['monster', 'elite', 'boss', 'shop', 'event', 'treasure', 'rest'] as const;
export const RoomTypeSchema = z.enum(ROOM_TYPES);
export type RoomType = z.infer<typeof RoomTypeSchema>;

type Opt<T> = T | undefined;
export type PoolRef = string | { pool: string };

export type EffectOp =
  | { op: 'damage'; amount: Amount; target: TargetSel; hits?: Opt<Amount>; pierceBlock?: Opt<boolean>; lifesteal?: Opt<number> }
  | { op: 'loseHp'; amount: Amount; target: TargetSel }
  | { op: 'gainBlock'; amount: Amount; target: TargetSel }
  | { op: 'removeBlock'; amount: Amount | 'all'; target: TargetSel }
  | { op: 'heal'; amount: Amount; target: TargetSel }
  | { op: 'gainMaxHp'; amount: Amount }
  | { op: 'applyStatus'; status: string; stacks: Amount; target: TargetSel }
  | { op: 'removeStatus'; status: string; target: TargetSel }
  | { op: 'gainEnergy'; amount: Amount }
  | { op: 'loseEnergy'; amount: Amount }
  | { op: 'draw'; amount: Amount }
  | { op: 'discard'; amount: Amount; choice: 'random' | 'player' }
  | { op: 'shuffleDeck' }
  | { op: 'addCard'; card: PoolRef; to: 'hand' | 'draw' | 'discard' | 'deck'; upgraded?: Opt<boolean>; count?: Opt<Amount> }
  | { op: 'removeCard'; choice: 'random' | 'player' }
  | { op: 'upgradeCard'; scope: 'random' | 'player' | 'allInHand'; count: Amount }
  | { op: 'gainGold'; amount: Amount }
  | { op: 'loseGold'; amount: Amount }
  | { op: 'multiplyGold'; factor: number }
  | { op: 'addRelic'; relic: PoolRef }
  | { op: 'addPotion'; potion: PoolRef }
  | { op: 'modifyNext'; scope: 'playerAttack' | 'monsterAttack'; add?: Opt<Amount>; multiply?: Opt<number>; execute?: Opt<boolean> }
  | { op: 'spawnMonster'; monster: PoolRef; maxOnField?: Opt<number> }
  | { op: 'kill'; target: TargetSel; respectsImmunity?: Opt<boolean> }
  | { op: 'skipMonsterTurns'; turns: Amount }
  | { op: 'setNextRoom'; roomType: RoomType }
  | { op: 'setAttribute'; attribute: string; mode: 'add' | 'set'; amount: Amount }
  | { op: 'conditional'; if: Condition; then: EffectOp[]; else?: Opt<EffectOp[]> }
  | { op: 'repeat'; times: Amount; effects: EffectOp[] }
  | { op: 'randomOf'; options: { weight: number; effects: EffectOp[] }[] };

export type EffectOpName = EffectOp['op'];

const PoolRefSchema = z.union([IdSchema, z.object({ pool: IdSchema })]);

export const EffectOpSchema: z.ZodType<EffectOp> = z.lazy(() =>
  z.discriminatedUnion('op', [
    z.object({ op: z.literal('damage'), amount: AmountSchema, target: TargetSelSchema, hits: AmountSchema.optional(), pierceBlock: z.boolean().optional(), lifesteal: z.number().min(0).max(100).optional() }),
    z.object({ op: z.literal('loseHp'), amount: AmountSchema, target: TargetSelSchema }),
    z.object({ op: z.literal('gainBlock'), amount: AmountSchema, target: TargetSelSchema }),
    z.object({ op: z.literal('removeBlock'), amount: z.union([AmountSchema, z.literal('all')]), target: TargetSelSchema }),
    z.object({ op: z.literal('heal'), amount: AmountSchema, target: TargetSelSchema }),
    z.object({ op: z.literal('gainMaxHp'), amount: AmountSchema }),
    z.object({ op: z.literal('applyStatus'), status: IdSchema, stacks: AmountSchema, target: TargetSelSchema }),
    z.object({ op: z.literal('removeStatus'), status: z.union([IdSchema, z.literal('allDebuffs'), z.literal('allBuffs')]), target: TargetSelSchema }),
    z.object({ op: z.literal('gainEnergy'), amount: AmountSchema }),
    z.object({ op: z.literal('loseEnergy'), amount: AmountSchema }),
    z.object({ op: z.literal('draw'), amount: AmountSchema }),
    z.object({ op: z.literal('discard'), amount: AmountSchema, choice: z.enum(['random', 'player']) }),
    z.object({ op: z.literal('shuffleDeck') }),
    z.object({ op: z.literal('addCard'), card: PoolRefSchema, to: z.enum(['hand', 'draw', 'discard', 'deck']), upgraded: z.boolean().optional(), count: AmountSchema.optional() }),
    z.object({ op: z.literal('removeCard'), choice: z.enum(['random', 'player']) }),
    z.object({ op: z.literal('upgradeCard'), scope: z.enum(['random', 'player', 'allInHand']), count: AmountSchema }),
    z.object({ op: z.literal('gainGold'), amount: AmountSchema }),
    z.object({ op: z.literal('loseGold'), amount: AmountSchema }),
    z.object({ op: z.literal('multiplyGold'), factor: z.number().min(0).max(100) }),
    z.object({ op: z.literal('addRelic'), relic: PoolRefSchema }),
    z.object({ op: z.literal('addPotion'), potion: PoolRefSchema }),
    z.object({ op: z.literal('modifyNext'), scope: z.enum(['playerAttack', 'monsterAttack']), add: AmountSchema.optional(), multiply: z.number().min(0).max(100).optional(), execute: z.boolean().optional() }),
    z.object({ op: z.literal('spawnMonster'), monster: PoolRefSchema, maxOnField: z.number().int().min(1).max(10).optional() }),
    z.object({ op: z.literal('kill'), target: TargetSelSchema, respectsImmunity: z.boolean().optional() }),
    z.object({ op: z.literal('skipMonsterTurns'), turns: AmountSchema }),
    z.object({ op: z.literal('setNextRoom'), roomType: RoomTypeSchema }),
    z.object({ op: z.literal('setAttribute'), attribute: IdSchema, mode: z.enum(['add', 'set']), amount: AmountSchema }),
    z.object({ op: z.literal('conditional'), if: ConditionSchema, then: z.array(EffectOpSchema), else: z.array(EffectOpSchema).optional() }),
    z.object({ op: z.literal('repeat'), times: AmountSchema, effects: z.array(EffectOpSchema) }),
    z.object({ op: z.literal('randomOf'), options: z.array(z.object({ weight: z.number().min(0), effects: z.array(EffectOpSchema) })).min(1) }),
  ]) as unknown as z.ZodType<EffectOp>,
);
const Effects = z.array(EffectOpSchema).default([]);

// ---------- statuses & attributes ----------

const NumMod = z.object({ add: z.union([z.literal('stacks'), z.number()]).optional(), multiply: z.number().min(0).max(100).optional() });
export const StatusDefSchema = z.looseObject({
  id: IdSchema,
  name: z.string().min(1),
  description: z.string().optional(),
  icon: z.string().optional(),
  kind: z.enum(['buff', 'debuff', 'neutral']),
  /** intensity: stacks add up (Strength). duration: stacks = turns left (Weak). none: on/off. */
  stacking: z.enum(['intensity', 'duration', 'none']),
  maxStacks: z.number().int().positive().optional(),
  decay: z.object({ when: z.enum(['turnStart', 'turnEnd', 'never']), by: z.union([z.number().int().positive(), z.literal('all')]) }).default({ when: 'never', by: 1 }),
  modifiers: z.object({ outgoingDamage: NumMod.optional(), incomingDamage: NumMod.optional(), blockGained: NumMod.optional() }).optional(),
  hooks: z.object({
    onTurnStart: z.array(EffectOpSchema).optional(),
    onTurnEnd: z.array(EffectOpSchema).optional(),
    onDamaged: z.array(EffectOpSchema).optional(),
    onAttack: z.array(EffectOpSchema).optional(),
    onDeath: z.array(EffectOpSchema).optional(),
  }).optional(),
  /** Monsters with this status skip their action (stun). */
  skipTurn: z.boolean().optional(),
  /** Evade: an incoming attack hit is negated and 1 stack is used up. */
  dodge: z.boolean().optional(),
  /** Counter: after taking an attack hit, deal this much damage back to the attacker. */
  retaliate: z.union([z.literal('stacks'), z.number().int().min(0)]).optional(),
  /** Removed after the holder takes an attack hit (e.g. a mark that boosts one hit). */
  consumeOnHit: z.boolean().optional(),
  /** The holder heals this % of the HP its attacks remove. */
  lifesteal: z.number().min(0).max(100).optional(),
});
export type StatusDef = z.infer<typeof StatusDefSchema>;

export const AttributeDefSchema = z.looseObject({
  id: IdSchema, name: z.string().min(1), icon: z.string().optional(),
  initial: z.number().default(0), min: z.number().optional(), max: z.number().optional(),
  resetsPerCombat: z.boolean().default(false),
});
export type AttributeDef = z.infer<typeof AttributeDefSchema>;

// ---------- cards ----------

export const CardTypeDefSchema = z.looseObject({
  id: IdSchema, name: z.string().min(1),
  /** Counts as an attack for "next attack" triggers and Super Attack. */
  countsAsAttack: z.boolean().default(false),
  /** Power-like: removed from combat after play (not discarded). */
  removedOnPlay: z.boolean().default(false),
});
export type CardTypeDef = z.infer<typeof CardTypeDefSchema>;

export const CARD_TARGETS = ['none', 'self', 'singleEnemy', 'allEnemies', 'randomEnemy'] as const;
export const CardCostSchema = z.union([z.number().int().min(0).max(10), z.literal('X'), z.literal('unplayable')]);

/** Extra costs paid from player attributes, e.g. 1 Ammo for a gun card. */
const ExtraCostSchema = z.object({ attribute: IdSchema, amount: z.number().int().min(1).max(99) });

const CardPatchSchema = z.object({
  name: z.string().optional(), cost: CardCostSchema.optional(), target: z.enum(CARD_TARGETS).optional(),
  extraCosts: z.array(ExtraCostSchema).optional(), onTurnEndInHand: z.array(EffectOpSchema).optional(),
  effects: z.array(EffectOpSchema).optional(), keywords: z.array(z.string()).optional(), description: z.string().optional(),
});
export const CardDefSchema = z.looseObject({
  id: IdSchema,
  name: z.string().min(1),
  type: IdSchema,
  rarity: z.string().default('common'),
  cost: CardCostSchema,
  target: z.enum(CARD_TARGETS).default('none'),
  effects: Effects,
  keywords: z.array(z.string()).default([]),
  extraCosts: z.array(ExtraCostSchema).default([]),
  /** Runs if the card is still in hand when the player ends the turn (curses). */
  onTurnEndInHand: z.array(EffectOpSchema).default([]),
  description: z.string().optional(),
  art: z.string().optional(),
  template: z.string().optional(),
  /** patches[i] is applied for upgrade level i+1 (merged in order). */
  upgrade: z.object({ patches: z.array(CardPatchSchema).min(1) }).optional(),
  pools: z.array(IdSchema).default([]),
});
export type CardDef = z.infer<typeof CardDefSchema>;
export type CardPatch = z.infer<typeof CardPatchSchema>;

// ---------- monsters ----------

export const IntentDefSchema = z.looseObject({
  id: IdSchema,
  display: z.string().default('unknown'),
  effects: Effects,
});
export type IntentDef = z.infer<typeof IntentDefSchema>;

export type IntentPattern =
  | { type: 'sequence'; intents: string[]; loopFrom?: number | undefined }
  | { type: 'weightedRandom'; options: { intent: string; weight: number; maxInARow?: number | undefined }[] }
  | { type: 'conditional'; rules: { if: Condition; intent: string }[]; fallback: IntentPattern };

export const IntentPatternSchema: z.ZodType<IntentPattern> = z.lazy(() =>
  z.discriminatedUnion('type', [
    z.object({ type: z.literal('sequence'), intents: z.array(IdSchema).min(1), loopFrom: z.number().int().min(0).optional() }),
    z.object({ type: z.literal('weightedRandom'), options: z.array(z.object({ intent: IdSchema, weight: z.number().min(0), maxInARow: z.number().int().min(1).optional() })).min(1) }),
    z.object({ type: z.literal('conditional'), rules: z.array(z.object({ if: ConditionSchema, intent: IdSchema })), fallback: IntentPatternSchema }),
  ]) as unknown as z.ZodType<IntentPattern>,
);

export const MonsterDefSchema = z.looseObject({
  id: IdSchema,
  name: z.string().min(1),
  category: z.string().default('normal'),
  art: z.string().optional(),
  maxHp: z.union([z.number().int().positive(), z.object({ min: z.number().int().positive(), max: z.number().int().positive() })]),
  startingBlock: z.number().int().min(0).optional(),
  startingStatuses: z.array(z.object({ status: IdSchema, stacks: z.number().int() })).default([]),
  intents: z.array(IntentDefSchema).min(1),
  phases: z.array(z.object({
    id: IdSchema,
    enterWhen: ConditionSchema.optional(),
    pattern: IntentPatternSchema,
    onEnter: z.array(EffectOpSchema).optional(),
  })).min(1),
  giftProtection: z.object({
    damageResistancePercent: z.number().min(0).max(100).optional(),
    immuneToExecute: z.boolean().optional(),
    maxGiftDamagePerTurn: z.number().int().positive().optional(),
  }).optional(),
  loot: z.object({ gold: z.object({ min: z.number().int().min(0), max: z.number().int().min(0) }).optional() }).optional(),
  pools: z.array(IdSchema).default([]),
});
export type MonsterDef = z.infer<typeof MonsterDefSchema>;

export const ENCOUNTER_TIERS = ['easy', 'normal', 'hard', 'elite', 'boss'] as const;
export const EncounterDefSchema = z.looseObject({
  id: IdSchema, name: z.string().optional(), tier: z.enum(ENCOUNTER_TIERS),
  monsters: z.array(IdSchema).min(1).max(6), background: z.string().optional(),
});
export type EncounterDef = z.infer<typeof EncounterDefSchema>;

// ---------- relics & potions ----------

export const RelicDefSchema = z.looseObject({
  id: IdSchema, name: z.string().min(1), description: z.string().default(''), icon: z.string().optional(),
  rarity: z.string().default('common'),
  hooks: z.object({
    onPickup: z.array(EffectOpSchema).optional(),
    onCombatStart: z.array(EffectOpSchema).optional(),
    onPlayerTurnStart: z.array(EffectOpSchema).optional(),
    onPlayerTurnEnd: z.array(EffectOpSchema).optional(),
    onCombatVictory: z.array(EffectOpSchema).optional(),
    onRest: z.array(EffectOpSchema).optional(),
  }).default({}),
  /** Fires every N cards played (of type, if set) in a combat. */
  onCardPlayed: z.object({ every: z.number().int().min(1).default(1), cardType: IdSchema.optional(), effects: z.array(EffectOpSchema) }).optional(),
  pools: z.array(IdSchema).default([]),
});
export type RelicDef = z.infer<typeof RelicDefSchema>;

export const PotionDefSchema = z.looseObject({
  id: IdSchema, name: z.string().min(1), description: z.string().default(''), icon: z.string().optional(),
  rarity: z.string().default('common'),
  target: z.enum(CARD_TARGETS).default('none'),
  combatOnly: z.boolean().default(true),
  effects: z.array(EffectOpSchema).min(1),
  pools: z.array(IdSchema).default([]),
});
export type PotionDef = z.infer<typeof PotionDefSchema>;

// ---------- events & shops ----------

export const EventDefSchema = z.looseObject({
  id: IdSchema, title: z.string().min(1), text: z.string().default(''), art: z.string().optional(),
  pages: z.array(z.object({
    id: IdSchema, text: z.string().default(''),
    choices: z.array(z.object({ label: z.string().min(1), requires: ConditionSchema.optional(), effects: Effects, next: IdSchema.optional() })).min(1),
  })).min(1),
  weight: z.number().min(0).default(1),
  minAct: z.number().int().min(1).optional(),
  oncePerRun: z.boolean().default(true),
});
export type EventDef = z.infer<typeof EventDefSchema>;

export const ShopDefSchema = z.looseObject({
  id: IdSchema,
  slots: z.array(z.object({
    kind: z.enum(['card', 'relic', 'potion']), pool: IdSchema.optional(), count: z.number().int().min(1).max(10),
    price: z.object({ min: z.number().int().min(0), max: z.number().int().min(0) }), saleChance: z.number().min(0).max(1).optional(),
  })),
  removeCardPrice: z.number().int().min(0).optional(),
  removeCardPriceIncrease: z.number().int().min(0).default(25),
});
export type ShopDef = z.infer<typeof ShopDefSchema>;

// ---------- characters & dungeon ----------

export const CharacterDefSchema = z.looseObject({
  id: IdSchema, name: z.string().min(1), art: z.string().optional(),
  maxHp: z.number().int().positive(), gold: z.number().int().min(0).default(99),
  energy: z.number().int().min(1).max(10).default(3), handSize: z.number().int().min(1).max(10).default(5),
  potionSlots: z.number().int().min(0).max(6).default(3),
  startingDeck: z.array(IdSchema).min(1),
  startingRelics: z.array(IdSchema).default([]),
  cardPool: IdSchema,
  /** Attributes shown on this character's HUD (e.g. ammo). */
  showAttributes: z.array(IdSchema).default([]),
  description: z.string().default(''),
});
export type CharacterDef = z.infer<typeof CharacterDefSchema>;

export const ActDefSchema = z.looseObject({
  id: IdSchema, name: z.string().min(1), background: z.string().optional(),
  map: z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('generated'),
      rows: z.number().int().min(3).max(30), columns: z.number().int().min(1).max(9), paths: z.number().int().min(1).max(8),
      roomWeights: z.array(z.object({ fromRow: z.number().int().min(0), toRow: z.number().int().min(0), weights: z.partialRecord(RoomTypeSchema, z.number().min(0)) })).min(1),
      fixedRows: z.array(z.object({ row: z.number().int().min(0), room: RoomTypeSchema })).default([]),
      rules: z.object({ noConsecutive: z.array(RoomTypeSchema).default([]), eliteMinRow: z.number().int().min(0).default(0), shopMinRow: z.number().int().min(0).default(0), restMinRow: z.number().int().min(0).default(0) }).default({ noConsecutive: [], eliteMinRow: 0, shopMinRow: 0, restMinRow: 0 }),
    }),
    z.object({
      kind: z.literal('fixed'),
      nodes: z.array(z.object({ id: z.string().min(1), room: RoomTypeSchema, content: IdSchema.optional(), row: z.number().int().min(0), col: z.number().int().min(0), next: z.array(z.string()) })).min(1),
    }),
  ]),
  encounterPools: z.partialRecord(z.enum(ENCOUNTER_TIERS), z.array(IdSchema)),
  easyFirstN: z.number().int().min(0).default(3),
  /** From this row on, normal rooms use the "hard" pool (if present). */
  hardFromRow: z.number().int().min(0).optional(),
  eventPool: z.array(IdSchema).default([]),
  shop: IdSchema.optional(),
});
export type ActDef = z.infer<typeof ActDefSchema>;

export const DifficultyDefSchema = z.looseObject({
  id: IdSchema, name: z.string().min(1),
  monsterHpPercent: z.number().int().min(10).max(1000).default(100),
  monsterDamagePercent: z.number().int().min(10).max(1000).default(100),
  startingGoldDelta: z.number().int().default(0),
  healAfterBossPercent: z.number().min(0).max(100).default(100),
});
export type DifficultyDef = z.infer<typeof DifficultyDefSchema>;

export const RewardSettingsSchema = z.object({
  cardChoices: z.number().int().min(0).max(5).default(3),
  rarityWeights: z.record(z.string(), z.number().min(0)).default({ common: 60, uncommon: 32, rare: 8 }),
  eliteRarityWeights: z.record(z.string(), z.number().min(0)).default({ common: 40, uncommon: 40, rare: 20 }),
  potionChance: z.number().min(0).max(1).default(0.35),
  restHealPercent: z.number().min(0).max(100).default(30),
  maxHandSize: z.number().int().min(1).max(20).default(10),
});
export type RewardSettings = z.infer<typeof RewardSettingsSchema>;

export const DungeonDefSchema = z.looseObject({
  acts: z.array(ActDefSchema).min(1),
  difficulties: z.array(DifficultyDefSchema).default([{ id: 'normal', name: 'Normal', monsterHpPercent: 100, monsterDamagePercent: 100, startingGoldDelta: 0, healAfterBossPercent: 100 }]),
  rewards: RewardSettingsSchema.default(RewardSettingsSchema.parse({})),
});
export type DungeonDef = z.infer<typeof DungeonDefSchema>;
