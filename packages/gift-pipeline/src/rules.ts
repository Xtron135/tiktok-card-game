/**
 * Gift rule set (DATA_MODELS §8.2-8.5): mapping + aggregation + combo + action template, plus queue,
 * balancing and Super Attack settings. This is the content of live/gift_rules.json, queues.json, balancing.json.
 * No gift names or values are hardcoded anywhere: everything comes from these files.
 */
import { z } from 'zod';
import { EffectOpSchema, TRIGGER_POINTS, ConditionSchema } from '@tcg/mode-roguelike';
import { IdSchema } from '@tcg/schema';

export const TIMINGS = [
  'immediate', 'nextPlayerTurn', 'nextMonsterTurn', 'nextPlayerAttack', 'nextMonsterAttack',
  'endOfTurn', 'startOfNextTurn', 'nextRoom', 'nextEncounter',
] as const;
export const TimingSchema = z.union([z.enum(TIMINGS), z.object({ trigger: z.enum(TRIGGER_POINTS), when: ConditionSchema.optional() })]);
export type Timing = z.infer<typeof TimingSchema>;

const WindowSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('instant') }),
  z.object({ type: z.literal('fixed'), ms: z.number().int().min(1).max(3_600_000) }),
  z.object({ type: z.literal('debounce'), idleMs: z.number().int().min(1).max(600_000), maxWaitMs: z.number().int().min(1).max(3_600_000) }),
  z.object({ type: z.literal('session') }),
]);
export type WindowDef = z.infer<typeof WindowSchema>;

const ComboStrategy = z.enum(['hold', 'parallel', 'retroactive']);
export const ComboSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('multiset'),
    requires: z.array(z.object({ gift: z.string().min(1), qty: z.number().int().min(1) })).min(1),
    withinMs: z.number().int().min(1),
    minContributors: z.number().int().min(1).optional(),
    repeatable: z.boolean().default(true),
    strategy: ComboStrategy.default('hold'),
  }),
  z.object({
    kind: z.literal('sequence'),
    steps: z.array(z.object({ gift: z.string().min(1), qty: z.number().int().min(1) })).min(2),
    withinMs: z.number().int().min(1),
    strictOrder: z.boolean().default(true),
    strategy: ComboStrategy.default('hold'),
  }),
]);
export type ComboDef = z.infer<typeof ComboSchema>;

export const SCOPES = ['viewer', 'community', 'giftType', 'viewerGiftType', 'session'] as const;

export const ActionTemplateSchema = z.object({
  /** Effects run by the game engine. Amount formulas may use: coins, qty, contributors, events, every. */
  effects: z.array(EffectOpSchema).min(1).max(50),
  /** Short text for overlays, e.g. "Deal {amount} damage". {coins} {qty} {user} {amount} tokens. */
  label: z.string().max(200).optional(),
  timing: TimingSchema.default('immediate'),
  priority: z.number().int().min(-1000).max(1000).default(0),
  /** For trigger-bound timings: wait at most this long, then onExpire. Default from queue settings (90 s). */
  expiresAfterMs: z.number().int().min(1000).optional(),
  onExpire: z.enum(['cancel', 'convertToImmediate', 'refundAsGold']).default('convertToImmediate'),
  /** If the engine says the action can't run now (e.g. damage outside combat). */
  onInvalid: z.enum(['defer', 'cancel']).default('defer'),
  merge: z.boolean().default(false),
  cooldown: z.object({ ms: z.number().int().min(1), per: z.enum(['global', 'viewer']) }).optional(),
});
export type ActionTemplate = z.infer<typeof ActionTemplateSchema>;

/** A titled group of rules for viewers and the host (e.g. "Buffs", "Nerfs"). Display only: never changes what a gift does. */
export const GiftTableSchema = z.object({ id: IdSchema, title: z.string().trim().min(1, 'A gift table needs a title').max(60) });
export type GiftTable = z.infer<typeof GiftTableSchema>;

export const GiftRuleSchema = z.object({
  id: IdSchema,
  name: z.string().min(1),
  /** Gift table (RuleSet.giftTables id) this rule is listed under; none or unknown = listed without a table. */
  table: z.string().optional(),
  enabled: z.boolean().default(true),
  tier: z.string().default('valueThreshold'),
  order: z.number().int().default(0),
  side: z.enum(['helpPlayer', 'helpMonsters', 'neutral']).default('helpPlayer'),
  claim: z.enum(['exclusive', 'shared', 'firstMatchInTier']).default('exclusive'),
  filter: z.object({
    /** Gift ids or names (case-insensitive); omitted or 'any' = every gift. */
    gifts: z.union([z.array(z.string().min(1)), z.literal('any')]).default('any'),
    minCoinValue: z.number().int().min(0).optional(),
    maxCoinValue: z.number().int().min(0).optional(),
    users: z.object({ allow: z.array(z.string()).optional(), deny: z.array(z.string()).optional() }).optional(),
  }).default({ gifts: 'any' }),
  aggregation: z.object({
    mode: z.enum(['individual', 'totalValue', 'quantity', 'mixed', 'threshold', 'combo']),
    scope: z.enum(SCOPES).default('viewer'),
    window: WindowSchema.default({ type: 'instant' }),
    /** Mode A: a single event with quantity N makes N actions (true) or one action (false). */
    expandQuantity: z.boolean().default(true),
    /** Results below this total are ignored. Basis = coins (quantity for mode 'quantity'). */
    minTotal: z.number().min(0).optional(),
    threshold: z.object({
      every: z.number().int().min(1),
      basis: z.enum(['coins', 'quantity']).default('coins'),
      remainder: z.enum(['carryOver', 'discard', 'onceThenReset', 'exactOnly']).default('carryOver'),
      maxEmitsPerClose: z.number().int().min(1).optional(),
    }).optional(),
    combo: ComboSchema.optional(),
  }),
  action: ActionTemplateSchema,
}).superRefine((r, ctx) => {
  if (r.aggregation.mode === 'threshold' && !r.aggregation.threshold) ctx.addIssue({ code: 'custom', message: 'threshold mode needs aggregation.threshold', path: ['aggregation', 'threshold'] });
  if (r.aggregation.mode === 'combo' && !r.aggregation.combo) ctx.addIssue({ code: 'custom', message: 'combo mode needs aggregation.combo', path: ['aggregation', 'combo'] });
  if (r.aggregation.mode === 'individual' && r.aggregation.window.type !== 'instant') ctx.addIssue({ code: 'custom', message: 'individual mode uses an instant window', path: ['aggregation', 'window'] });
});
export type GiftRule = z.infer<typeof GiftRuleSchema>;

export const SuperAttackSettingsSchema = z.object({
  enabled: z.boolean().default(true),
  /** 0 = off. Hot-editable during a live session. */
  threshold: z.number().int().min(0).max(1000).default(10),
  countBasis: z.enum(['actions', 'coinValue']).default('actions'),
  countFilter: z.enum(['all', 'helpPlayerOnly']).default('all'),
  include: z.enum(['all', 'helpPlayerOnly']).default('all'),
  triggerOn: z.enum(['attackCard', 'anyCard']).default('attackCard'),
  skipMonsterTurns: z.number().int().min(0).max(3).default(1),
  allowOnBoss: z.union([z.boolean(), z.literal('notFinalPhase')]).default(true),
  maxActionsPerBurst: z.number().int().min(1).optional(),
  burstActionDelayMs: z.number().int().min(0).default(150),
  maxBurstDurationMs: z.number().int().min(0).default(4000),
});
export type SuperAttackSettings = z.infer<typeof SuperAttackSettingsSchema>;

export const QueueSettingsSchema = z.object({
  giftQueue: z.object({
    capacity: z.number().int().min(1).max(1_000_000).default(5000),
    overflow: z.enum(['spillToJournal', 'dropOldest', 'rejectNew']).default('spillToJournal'),
  }).default({ capacity: 5000, overflow: 'spillToJournal' }),
  actionQueue: z.object({
    capacity: z.number().int().min(1).max(100_000).default(500),
    overflow: z.enum(['dropLowestPriority', 'rejectNew', 'mergeAggressively']).default('dropLowestPriority'),
    policy: z.enum(['fifo', 'priority', 'groupByViewer', 'groupByActionType', 'groupByTarget']).default('priority'),
    executionDelayMs: z.number().int().min(0).max(60_000).default(600),
    /** Trigger-bound actions wait this long by default (proposal §14.5: 90 s). */
    defaultExpiryMs: z.number().int().min(1000).default(90_000),
    keepCompleted: z.number().int().min(0).max(10_000).default(200),
  }).default({ capacity: 500, overflow: 'dropLowestPriority', policy: 'priority', executionDelayMs: 600, defaultExpiryMs: 90_000, keepCompleted: 200 }),
});
export type QueueSettings = z.infer<typeof QueueSettingsSchema>;

export const BalancingSchema = z.object({
  /** Cap on the "value" (damage/block/heal amounts) of one action. */
  maxValuePerAction: z.number().int().min(1).optional(),
  maxValuePerViewerPerMinute: z.number().int().min(1).optional(),
  globalRate: z.object({ valuePerSecond: z.number().min(0.01), burst: z.number().min(1) }).optional(),
  /** Gift damage to the player never takes HP below this. */
  playerMinHpFromGifts: z.number().int().min(0).optional(),
  maxGiftStatusStacks: z.number().int().min(1).optional(),
  /** Sides that are allowed at all (interaction mode preset, proposal §15). */
  allowedSides: z.array(z.enum(['helpPlayer', 'helpMonsters', 'neutral'])).default(['helpPlayer', 'helpMonsters', 'neutral']),
});
export type Balancing = z.infer<typeof BalancingSchema>;

export const RuleSetSchema = z.object({
  schemaVersion: z.number().int().min(1).default(1),
  /** Highest priority first. Unknown tiers go last, in name order. */
  tiers: z.array(z.string().min(1)).default(['combo', 'specificGift', 'valueThreshold', 'fallback']),
  rules: z.array(GiftRuleSchema).default([]),
  /** In display order. */
  giftTables: z.array(GiftTableSchema).max(50).default([]),
  queues: QueueSettingsSchema.default(QueueSettingsSchema.parse({})),
  balancing: BalancingSchema.default(BalancingSchema.parse({})),
  superAttack: SuperAttackSettingsSchema.default(SuperAttackSettingsSchema.parse({})),
  /** Per-gift value overrides from the gift catalog: gift id → coin value. */
  giftValueOverrides: z.record(z.string(), z.number().int().min(0)).default({}),
}).superRefine((rs, ctx) => {
  const ids = new Set<string>();
  rs.rules.forEach((r, i) => { if (ids.has(r.id)) ctx.addIssue({ code: 'custom', message: `Duplicate rule id '${r.id}'`, path: ['rules', i, 'id'] }); ids.add(r.id); });
  const tables = new Set<string>();
  rs.giftTables.forEach((t, i) => { if (tables.has(t.id)) ctx.addIssue({ code: 'custom', message: `Duplicate gift table id '${t.id}'`, path: ['giftTables', i, 'id'] }); tables.add(t.id); });
});
export type RuleSet = z.infer<typeof RuleSetSchema>;

export function parseRuleSet(raw: unknown): { ok: true; value: RuleSet } | { ok: false; issues: { path: string; message: string }[] } {
  const r = RuleSetSchema.safeParse(raw);
  if (r.success) return { ok: true, value: r.data };
  return { ok: false, issues: r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) };
}

/** Rules in evaluation order: tier rank, then `order`, then file order. */
export function orderedRules(rs: RuleSet): GiftRule[] {
  const rank = (t: string) => { const i = rs.tiers.indexOf(t); return i < 0 ? rs.tiers.length : i; };
  return rs.rules
    .map((r, i) => ({ r, i }))
    .sort((a, b) => rank(a.r.tier) - rank(b.r.tier) || a.r.tier.localeCompare(b.r.tier) || a.r.order - b.r.order || a.i - b.i)
    .map((x) => x.r);
}
