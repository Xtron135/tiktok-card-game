/**
 * Events emitted by the engine for UIs, overlays, logs and the Pending Action Queue.
 * `trigger` events are the trigger points (proposal §5.1) that gift actions can bind to.
 */
import type { RoomType } from './content-schema.ts';

/** 'player' or a monster uid. */
export type EntityRef = 'player' | number;

export const TRIGGER_POINTS = [
  'run.start', 'run.roomEnter', 'run.roomExit', 'run.end',
  'combat.start', 'combat.playerTurnStart', 'combat.playerTurnEnd',
  'combat.beforePlayerAttack', 'combat.afterPlayerAttack', 'combat.cardPlayed',
  'combat.monsterTurnStart', 'combat.beforeMonsterAttack', 'combat.monsterTurnEnd',
  'combat.victory', 'combat.defeat',
] as const;
export type TriggerPoint = (typeof TRIGGER_POINTS)[number];

export type ExternalStatus = 'executed' | 'invalid' | 'notTriggered';

export type EngineEvent =
  | { type: 'trigger'; point: TriggerPoint }
  | { type: 'phase'; phase: string }
  | { type: 'roomEntered'; nodeId: string; room: RoomType; floor: number }
  | { type: 'combatStarted'; encounterId: string; monsters: { uid: number; id: string; hp: number }[] }
  | { type: 'turnStarted'; side: 'player' | 'monster'; turn: number }
  | { type: 'cardDrawn'; uid: number; id: string }
  | { type: 'deckShuffled'; count: number }
  | { type: 'cardPlayed'; uid: number; id: string; target: number | null; isAttack: boolean }
  | { type: 'cardMoved'; uid: number; to: 'discard' | 'exhaust' | 'played' | 'hand' | 'draw' | 'deck' | 'removed' }
  | { type: 'cardAdded'; uid: number; id: string; to: string }
  | { type: 'cardUpgraded'; uid: number; id: string; level: number }
  | { type: 'damage'; source: EntityRef | null; target: EntityRef; amount: number; blocked: number; hpLost: number; external: boolean; dodged?: boolean | undefined }
  | { type: 'hpLost'; target: EntityRef; amount: number }
  | { type: 'healed'; target: EntityRef; amount: number }
  | { type: 'blockGained'; target: EntityRef; amount: number }
  | { type: 'blockLost'; target: EntityRef; amount: number }
  | { type: 'statusChanged'; target: EntityRef; status: string; stacks: number; delta: number }
  | { type: 'energyChanged'; energy: number }
  | { type: 'goldChanged'; gold: number; delta: number }
  | { type: 'maxHpChanged'; maxHp: number }
  | { type: 'attributeChanged'; attribute: string; value: number }
  | { type: 'relicAdded'; id: string }
  | { type: 'relicTriggered'; id: string }
  | { type: 'potionAdded'; id: string; slot: number }
  | { type: 'potionUsed'; id: string; slot: number }
  | { type: 'intentSet'; monster: number; intent: string | null }
  | { type: 'monsterActed'; monster: number; intent: string }
  | { type: 'monsterSkipped'; monster: number; reason: 'skipTurn' | 'stunned' }
  | { type: 'monsterTurnSkipped'; remaining: number }
  | { type: 'monsterPhase'; monster: number; phase: string }
  | { type: 'monsterSpawned'; uid: number; id: string }
  | { type: 'monsterDied'; uid: number; id: string }
  | { type: 'attackModified'; scope: 'playerAttack' | 'monsterAttack'; add: number; multiply: number; execute: boolean }
  | { type: 'skipMonsterTurnsAdded'; total: number }
  | { type: 'rewardOffered'; gold: number; cards: string[]; potion: string | null; relic: string | null }
  | { type: 'choiceRequired'; kind: string; count: number; options: number[] }
  | { type: 'externalResult'; actionId: string; status: ExternalStatus; reason?: string | undefined; point?: TriggerPoint | undefined }
  | { type: 'log'; message: string }
  | { type: 'runEnded'; result: 'victory' | 'defeat'; floor: number };
