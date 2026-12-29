# Data Models (sketch)

Companion to [ARCHITECTURE_PROPOSAL.md](./ARCHITECTURE_PROPOSAL.md). These are **design sketches** in TypeScript notation, not final code. Real definitions will be Zod schemas in `packages/schema`, from which TS types and JSON Schema are generated.

Conventions: `Id` = stable slug (`"fire_slash"`), display names separate; every file has `schemaVersion`; all references are by id; numbers are integers unless noted.

---

## 1. Project

```ts
type ProjectManifest = {
  schemaVersion: number;          // format version, migrations vN → vN+1
  id: Id; name: string; description?: string;
  gameMode: 'roguelike';          // GameModeModule id
  gameModeVersion: number;
  createdWith: string;            // app version
  defaultCharacter: Id;
  locale: string;                 // 'en', 'ms'...
  settings: { portrait: boolean; seed?: number };
};
```

## 2. Effects (shared by cards, intents, statuses, relics, events, shop items, gift actions)

```ts
type Amount = number | { formula: string; min?: number; max?: number };
// formula vars: coins, qty, contributors, x (card X cost), stacks, floor, ... safe expression parser, no eval

type TargetSel = 'self' | 'player' | 'selectedEnemy' | 'frontEnemy' | 'randomEnemy'
               | 'allEnemies' | 'lowestHpEnemy' | 'highestHpEnemy' | 'boss';

type EffectOp =
  | { op: 'damage'; amount: Amount; target: TargetSel; hits?: Amount; pierceBlock?: boolean }
  | { op: 'loseHp'; amount: Amount; target: TargetSel }           // ignores block
  | { op: 'gainBlock'; amount: Amount; target: TargetSel }
  | { op: 'removeBlock'; amount: Amount | 'all'; target: TargetSel }
  | { op: 'heal'; amount: Amount; target: TargetSel }
  | { op: 'applyStatus'; status: Id; stacks: Amount; duration?: Amount; target: TargetSel }
  | { op: 'removeStatus'; status: Id | 'allDebuffs' | 'allBuffs'; target: TargetSel }
  | { op: 'gainEnergy'; amount: Amount } | { op: 'loseEnergy'; amount: Amount }
  | { op: 'draw'; amount: Amount } | { op: 'discard'; amount: Amount; choice: 'random' | 'player' }
  | { op: 'shuffleDeck' }
  | { op: 'addCard'; card: Id | { pool: Id }; to: 'hand' | 'draw' | 'discard' | 'deck'; upgraded?: boolean }
  | { op: 'removeCard'; from: 'deck'; choice: 'random' | 'player' }
  | { op: 'upgradeCard'; scope: 'random' | 'player' | 'allInHand'; count: Amount }
  | { op: 'gainGold'; amount: Amount } | { op: 'loseGold'; amount: Amount }
  | { op: 'multiplyGold'; factor: number }
  | { op: 'addRelic'; relic: Id | { pool: Id } }
  | { op: 'addConsumable'; item: Id | { pool: Id } }
  | { op: 'modifyNext'; scope: 'playerAttack' | 'monsterAttack'; add?: Amount; multiply?: number; execute?: boolean }
  | { op: 'spawnMonster'; monster: Id | { pool: Id }; maxOnField?: number }
  | { op: 'kill'; target: TargetSel; respectsImmunity: true }
  | { op: 'revive'; hpPercent: number }
  | { op: 'triggerEvent'; event: Id | 'random' }
  | { op: 'skipMonsterTurns'; turns: Amount }
  | { op: 'setNextRoom'; roomType: RoomType; content?: Id }
  | { op: 'setAttribute'; attribute: Id; mode: 'add' | 'set'; amount: Amount }
  | { op: 'conditional'; if: Condition; then: EffectOp[]; else?: EffectOp[] }
  | { op: 'repeat'; times: Amount; effects: EffectOp[] }
  | { op: 'randomOf'; options: { weight: number; effects: EffectOp[] }[] };

type Condition =
  | { hpBelowPercent: number; of: TargetSel } | { hasStatus: Id; of: TargetSel; minStacks?: number }
  | { turnAtLeast: number } | { enemiesAlive: { op: '<' | '<=' | '=' | '>=' | '>'; value: number } }
  | { attribute: Id; op: '<' | '>=' | '='; value: number }
  | { all: Condition[] } | { any: Condition[] } | { not: Condition };
```

## 3. Statuses and attributes

```ts
type StatusDef = {
  id: Id; name: string; icon: AssetId; kind: 'buff' | 'debuff' | 'neutral';
  stacking: 'intensity' | 'duration' | 'both' | 'none';
  maxStacks?: number;
  decay: { when: 'turnStart' | 'turnEnd' | 'never'; by: number | 'all' };
  modifiers?: {                        // passive numeric modifiers
    outgoingDamage?: { add?: 'stacks' | number; multiply?: number };
    incomingDamage?: { add?: 'stacks' | number; multiply?: number };
    blockGained?: { add?: 'stacks' | number; multiply?: number };
  };
  hooks?: Partial<Record<'onTurnStart' | 'onTurnEnd' | 'onDamaged' | 'onAttack' | 'onDeath', EffectOp[]>>;
  skipTurn?: boolean;                  // stun
};

type AttributeDef = { id: Id; name: string; icon?: AssetId; initial: number; min?: number; max?: number; resetsPerCombat?: boolean };
```

## 4. Cards

```ts
type CardDef = {
  id: Id; name: string; type: Id;               // 'attack' | 'skill' | 'power' | user-defined (card_types.json)
  rarity: 'starter' | 'common' | 'uncommon' | 'rare' | 'special' | Id;
  cost: number | 'X' | 'unplayable';
  target: 'none' | 'self' | 'singleEnemy' | 'allEnemies' | 'randomEnemy';
  effects: EffectOp[];
  keywords?: ('exhaust' | 'retain' | 'ethereal' | 'innate' | Id)[];
  description?: string;                         // optional override; else generated from effects
  art: AssetId; template?: Id;                  // card template id
  upgrade?: { maxLevel: number; patches: Partial<Omit<CardDef, 'id' | 'upgrade'>>[] };
  tags?: string[]; pools?: Id[];                // reward/shop pools
};
```

## 5. Monsters, intents, phases

```ts
type IntentDef = {
  id: Id; display: 'attack' | 'defend' | 'buff' | 'debuff' | 'unknown' | Id; // icon on overlay
  effects: EffectOp[];
};

type IntentPattern =
  | { type: 'sequence'; intents: Id[]; loopFrom?: number }
  | { type: 'weightedRandom'; options: { intent: Id; weight: number; maxInARow?: number }[] }
  | { type: 'conditional'; rules: { if: Condition; intent: Id }[]; fallback: IntentPattern };

type MonsterDef = {
  id: Id; name: string; category: 'normal' | 'elite' | 'miniboss' | 'boss' | Id;
  art: AssetId; animations?: { idle?: AssetId; attack?: AssetId; hit?: AssetId; death?: AssetId; entrance?: AssetId };
  maxHp: number | { min: number; max: number };
  startingBlock?: number; startingStatuses?: { status: Id; stacks: number }[];
  intents: IntentDef[];
  phases: {                                     // single-phase monsters have one entry
    id: Id; enterWhen?: Condition;              // e.g. { hpBelowPercent: 50, of: 'self' }
    pattern: IntentPattern; onEnter?: EffectOp[];
  }[];
  giftProtection?: { damageResistancePercent?: number; immuneToExecute?: boolean; maxGiftDamagePerTurn?: number };
  loot?: { gold?: { min: number; max: number }; cardPools?: Id[]; relicChance?: number };
};

type EncounterDef = { id: Id; tier: 'easy' | 'normal' | 'hard' | 'elite' | 'boss'; monsters: Id[]; background?: AssetId };
```

## 6. Dungeon

```ts
type RoomType = 'monster' | 'elite' | 'miniboss' | 'boss' | 'shop' | 'event' | 'treasure' | 'rest' | 'upgrade' | 'special' | Id;

type ActDef = {
  id: Id; name: string; background?: AssetId;
  map:
    | { kind: 'generated'; rows: number; columns: number; paths: number; seedSalt?: string;
        roomWeights: { fromRow: number; toRow: number; weights: Partial<Record<RoomType, number>> }[];
        fixedRows?: { row: number; room: RoomType }[];       // e.g. treasure mid, rest before boss
        rules?: { noConsecutive?: RoomType[]; eliteMinRow?: number; shopMinRow?: number } }
    | { kind: 'fixed'; nodes: { id: string; room: RoomType; content?: Id; x: number; y: number; next: string[] }[] };
  encounterPools: Partial<Record<'easy' | 'normal' | 'hard' | 'elite' | 'boss', Id[]>>;
  easyFirstN?: number;
  bossPool: Id[];
  events: { pool: Id[]; chanceOverrides?: Record<Id, number> };
};
type DungeonDef = { schemaVersion: number; acts: ActDef[] };
```

## 7. Events and shops

```ts
type EventDef = {
  id: Id; title: string; art?: AssetId; text: string;
  choices: { label: string; requires?: Condition; effects: EffectOp[]; next?: Id /* chained page */ }[];
  weight?: number; minAct?: number; oncePerRun?: boolean;
};

type ShopDef = {
  id: Id;
  slots: { kind: 'card' | 'relic' | 'consumable' | 'service'; pool?: Id; count: number;
           price: { min: number; max: number }; saleChance?: number }[];
  services?: { id: 'removeCard' | 'upgradeCard' | 'heal' | Id; price: number; priceIncreasePerUse?: number; effects?: EffectOp[] }[];
};
```

## 8. Gift pipeline

### 8.1 Normalized gift event (output of connectors)

```ts
type GiftEvent = {
  eventId: string;            // source message id, or deterministic hash (see proposal §12)
  seq: number;                // internal monotonic
  source: 'tiktok-live-connector' | 'simulator' | Id;
  receivedAt: number;         // monotonic ms
  wallClock: string;          // ISO, for logs/CSV
  user: { id: string;            // stable TikTok user id: the KEY for aggregation + leaderboard
          uniqueId: string;      // @username (handle), e.g. 'liyaaisgoofy'
          nickname: string;      // display name shown everywhere, e.g. 'Oreo' (decision D8; can change, not unique)
          avatarUrl?: string };
  gift: { id: string; name: string; iconUrl?: string; coinValue: number; streakable: boolean };
  quantity: number;           // delta for streak gifts
  streak?: { key: string; repeatCount: number; ended: boolean };
  totalCoins: number;         // quantity * coinValue (after catalog overrides)
  raw?: unknown;              // only kept in debug mode
};

type GiftEventStatus = 'received' | 'waitingForAggregation' | 'aggregating' | 'readyForMapping'
                     | 'processed' | 'ignored' | 'failed';

type GiftCatalogEntry = { giftId: string; name: string; icon?: AssetId | string; coinValue: number;
                          overrideValue?: number; enabled: boolean; notes?: string };
```

### 8.2 Gift rule (mapping + aggregation + combo in one)

```ts
type GiftRule = {
  id: Id; name: string; enabled: boolean; tier: Id; order: number;
  table?: Id;                                     // RuleSet.giftTables: { id, title }[] (display only)
  side: 'helpPlayer' | 'helpMonsters' | 'neutral';
  claim: 'exclusive' | 'shared' | 'firstMatchInTier';

  filter: {
    gifts?: string[] | 'any';                     // gift ids
    minCoinValue?: number; maxCoinValue?: number; // per-gift value
    users?: { allow?: string[]; deny?: string[] };
  };

  aggregation: {
    mode: 'individual' | 'totalValue' | 'quantity' | 'mixed' | 'threshold' | 'combo';
    scope: 'viewer' | 'community' | 'giftType' | 'viewerGiftType' | 'session' | { custom: string[] };
    window: { type: 'instant' } | { type: 'fixed'; ms: number }
          | { type: 'debounce'; idleMs: number; maxWaitMs: number } | { type: 'session' };
    minTotal?: number;                            // ignore results below
    threshold?: { every: number; basis: 'coins' | 'quantity';
                  remainder: 'carryOver' | 'discard' | 'onceThenReset' | 'exactOnly'; maxEmitsPerClose?: number };
    combo?: ComboDef;
  };

  action: ActionTemplate;
};

type ComboDef =
  | { kind: 'multiset'; requires: { gift: string; qty: number }[]; withinMs: number;
      minContributors?: number; repeatable: boolean; strategy: 'hold' | 'parallel' | 'retroactive' }
  | { kind: 'sequence'; steps: { gift: string; qty: number }[]; withinMs: number; strictOrder: boolean;
      strategy: 'hold' | 'parallel' | 'retroactive' };

type ActionTemplate = {
  actionId: Id;                     // from game mode actionCatalog, e.g. 'roguelike.damage'
  params: Record<string, Amount | string | boolean>; // e.g. { amount: { formula: 'coins * 1', max: 200 } }
  effects?: EffectOp[];             // or direct effect list (custom actions)
  target: TargetSel;
  timing: ExecutionTiming;
  priority: number;
  expiresAfterMs?: number; onExpire?: 'cancel' | 'convertToImmediate' | 'refundAsGold';
  onInvalid?: 'retarget' | 'defer' | 'cancel';
  merge?: { enabled: boolean; key?: string };
  cooldown?: { ms: number; per: 'global' | 'viewer' };
  display?: { text?: string; icon?: AssetId };     // overlay text template
};

type ExecutionTiming =
  | 'immediate' | 'nextPlayerTurn' | 'nextMonsterTurn' | 'nextPlayerAttack' | 'nextMonsterAttack'
  | 'endOfTurn' | 'startOfNextTurn' | 'nextRoom' | 'nextEncounter'
  | { trigger: string /* trigger point id */; when?: Condition };
```

### 8.3 Aggregate result and action instance

```ts
type AggregateResult = {
  id: string; ruleId: Id; bucketKey: string;
  eventIds: string[]; contributors: { userId: string; nickname: string; coins: number; qty: number }[];
  totalCoins: number; totalQty: number; perGift: Record<string, number>;
  openedAt: number; closedAt: number; reason: 'windowClosed' | 'thresholdReached' | 'comboCompleted' | 'instant';
};

type ActionInstance = {
  id: string; aggregateId: string; ruleId: Id;
  actionId: Id; resolvedParams: Record<string, number | string | boolean>;
  target: TargetSel; timing: ExecutionTiming; priority: number; mergeKey?: string;
  contributors: AggregateResult['contributors'];
  status: 'pending' | 'waitingForTrigger' | 'ready' | 'executing' | 'completed' | 'cancelled' | 'expired' | 'failed';
  createdAt: number; expiresAt?: number; executedAt?: number;
  limiterNotes?: string[];          // e.g. 'clamped 500→200 by maxPerEvent'
  failureReason?: string;
};
```

### 8.4 Queue and balancing settings

```ts
type QueueSettings = {
  giftQueue: { capacity: number; overflow: 'spillToJournal' | 'dropOldest' | 'rejectNew' };
  actionQueue: {
    capacity: number; overflow: 'dropLowestPriority' | 'rejectNew' | 'mergeAggressively';
    policy: 'fifo' | 'priority' | 'groupByViewer' | 'groupByActionType' | 'groupByTarget';
    executionDelayMs: number;      // gap between visible executions
    defaultExpiryMs: number;
  };
  superAttack: SuperAttackSettings;     // §8.5
};

type Balancing = {
  maxValuePerEvent?: number; maxValuePerViewerPerMinute?: number;
  globalRate?: { valuePerSecond: number; burst: number };       // token bucket
  playerProtection?: { minHpFromGifts?: number; maxInstantKillsPerRun?: number };
  monsterProtection?: { bossResistancePercent?: number; executeOnBoss?: boolean };
  maxGiftStatusStacks?: number;
  activityScaling?: { enabled: boolean; coinsPerMinuteForStep: number; monsterHpPercentPerStep: number; maxSteps: number };
};
```

### 8.5 Super Attack (owner requirement D3, proposal §13.2)

```ts
type SuperAttackSettings = {
  enabled: boolean;
  threshold: number;                         // e.g. 10; hot-editable during a live session
  compare: 'gte';                            // owner decision: >= threshold
  countBasis: 'actions' | 'coinValue';       // default 'actions'
  countFilter: 'all' | 'helpPlayerOnly';     // which queued actions count
  include: 'all' | 'helpPlayerOnly';         // which queued actions fire in the burst
  triggerOn: 'attackCard' | 'anyCard';
  skipMonsterTurns: 1;                       // owner decision: all monsters, next monster turn only
  skipMonsterStatusTicks: boolean;           // default false (poison etc. still ticks)
  allowOnBoss: boolean | 'notFinalPhase';
  maxActionsPerBurst?: number;
  burstActionDelayMs: number;                // e.g. 150
  maxBurstDurationMs: number;                // e.g. 4000
  cooldownTurns?: number;
};

type SuperAttackEvent = {                    // journaled, for idempotent recovery
  id: string; armedAt: number; firedAt: number; threshold: number;
  actionIds: string[]; mergedInto: string[]; skippedMonsterTurn: number;
};
// engine: new effect op / command  { op: 'skipMonsterTurns'; turns: Amount }
```

## 9. Leaderboard and ledger rows (CSV columns)

```
gift_ledger.csv:   event_id, wall_clock, session_id, user_id, unique_id, nickname, gift_id, gift_name, quantity, coin_value, total_coins, source
leaderboard *.csv: rank, user_id, unique_id, nickname /* display name, latest seen */, total_coins, total_gifts, gift_events, first_at, last_at, last_gift_name, last_gift_qty
```

## 10. WebSocket protocol

```ts
type Envelope =
  | { v: 1; t: 'hello'; serverVersion: string; buildId: string; topics: string[] }
  | { v: 1; t: 'subscribe'; topics: string[] }
  | { v: 1; t: 'snapshot'; topic: string; seq: number; data: unknown }
  | { v: 1; t: 'delta'; topic: string; seq: number; ts: number; data: unknown }
  | { v: 1; t: 'command'; id: string; name: string; args: unknown }       // client → server
  | { v: 1; t: 'commandResult'; id: string; ok: boolean; error?: string };

// topics: game.state, game.log, queues.gifts, queues.aggregation, queues.actions, queues.current,
//         queues.completed, leaderboard.session, leaderboard.daily, leaderboard.alltime,
//         queues.superAttack, alerts.gift, connection.tiktok, runtime.health
```
