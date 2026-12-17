/**
 * Run state: plain JSON (no classes, no Maps) so it can be saved, journaled, sent over WS and cloned.
 * All randomness lives in `rng` (sfc32 state), so a saved state resumes deterministically.
 */
import type { RngState } from '@tcg/engine-core';
import type { RoomType } from './content-schema.ts';

export const RUN_STATE_VERSION = 1;

/** Status id → stacks (for duration statuses: turns left). */
export type StatusMap = Record<string, number>;

export type CardInstance = { uid: number; id: string; level: number };

export type Combatant = { hp: number; maxHp: number; block: number; statuses: StatusMap };

export type MonsterState = Combatant & {
  uid: number;
  id: string;
  alive: boolean;
  phase: number;
  /** Position in a `sequence` pattern. */
  patternPos: number;
  /** Intent ids used so far (newest last, capped). */
  history: string[];
  /** Intent the monster will use on its next turn (shown to players). */
  intent: string | null;
  giftDamageThisTurn: number;
};

export type PlayerState = Combatant & {
  characterId: string;
  gold: number;
  energy: number;
  maxEnergy: number;
  handSize: number;
  deck: CardInstance[];
  relics: string[];
  /** Per-relic counters (e.g. cards played for "every N cards"). */
  relicCounters: Record<string, number>;
  potions: (string | null)[];
  attributes: Record<string, number>;
};

export type AttackMod = { add: number; multiply: number; execute: boolean };

export type CombatState = {
  encounterId: string;
  tier: string;
  roomType: RoomType;
  turn: number;
  side: 'player' | 'monster' | 'over';
  monsters: MonsterState[];
  draw: CardInstance[];
  hand: CardInstance[];
  discard: CardInstance[];
  exhaust: CardInstance[];
  /** Power-type cards that left play. */
  played: CardInstance[];
  /** Pending skips of the whole monster turn (Super Attack, "stun all" cards...). */
  skipMonsterTurns: number;
  nextPlayerAttack: AttackMod | null;
  nextMonsterAttack: AttackMod | null;
  cardsPlayedThisTurn: number;
  cardsPlayedThisCombat: number;
};

export type MapNode = { id: string; row: number; col: number; room: RoomType; next: string[]; content?: string | undefined };
export type MapState = { rows: number; columns: number; nodes: Record<string, MapNode>; startIds: string[]; bossId: string };

export type RewardState = {
  gold: number;
  cards: string[];
  cardTaken: boolean;
  potion: string | null;
  relic: string | null;
  isBoss: boolean;
};

export type ShopItem = { kind: 'card' | 'relic' | 'potion'; id: string; price: number; sold: boolean };
export type ShopState = { shopId: string | null; items: ShopItem[]; removePrice: number; removeUsed: boolean };

export type PendingChoice = {
  kind: 'removeCard' | 'upgradeCard' | 'discard';
  /** How many to pick (capped by options). */
  count: number;
  /** Candidate card uids (deck or hand). */
  options: number[];
  /** Where the candidates live. */
  from: 'deck' | 'hand' | 'combat';
  /** Phase to return to once chosen (rest/shop finish), if any. */
  after?: 'restDone' | undefined;
};

export type RunPhase = 'map' | 'combat' | 'reward' | 'shop' | 'event' | 'rest' | 'treasure' | 'victory' | 'defeat';

export type RunStats = { floorsCleared: number; monstersKilled: number; damageDealt: number; damageTaken: number; cardsPlayed: number; goldEarned: number; externalActions: number };

export type RunState = {
  version: number;
  seed: string;
  rng: RngState;
  nextUid: number;
  difficultyId: string;
  phase: RunPhase;
  act: number;
  /** Rooms entered this run. */
  floor: number;
  map: MapState;
  mapPos: string | null;
  visited: string[];
  player: PlayerState;
  combat: CombatState | null;
  reward: RewardState | null;
  shop: ShopState | null;
  event: { id: string; page: string } | null;
  treasure: { relic: string | null; gold: number } | null;
  rest: { done: boolean } | null;
  pendingChoice: PendingChoice | null;
  nextRoomOverride: RoomType | null;
  seenEvents: string[];
  recentEncounters: string[];
  combatsWon: number;
  stats: RunStats;
};
