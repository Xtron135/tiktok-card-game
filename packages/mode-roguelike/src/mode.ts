/**
 * Game-mode module descriptor (proposal §5.5). Platform services (gift pipeline, queues, overlays)
 * only talk to the engine through this: content loading, run creation, the reducer,
 * the trigger points gift actions can bind to, and the catalog of gift-targetable effect ops.
 */
import { loadContent } from './content.ts';
import type { EffectOpName } from './content-schema.ts';
import { COMBAT_ONLY_OPS } from './effects.ts';
import { TRIGGER_POINTS } from './events.ts';
import { newRun, parseCommand, reduce, replay } from './reducer.ts';

export type ActionCatalogEntry = { op: EffectOpName; combatOnly: boolean; helpsPlayer: 'yes' | 'no' | 'depends' };

const HELP: Record<EffectOpName, ActionCatalogEntry['helpsPlayer']> = {
  damage: 'depends', loseHp: 'depends', gainBlock: 'depends', removeBlock: 'depends', heal: 'depends', gainMaxHp: 'depends',
  applyStatus: 'depends', removeStatus: 'depends', gainEnergy: 'yes', loseEnergy: 'no', draw: 'yes', discard: 'no',
  shuffleDeck: 'depends', addCard: 'depends', removeCard: 'depends', upgradeCard: 'yes', gainGold: 'yes', loseGold: 'no',
  multiplyGold: 'depends', addRelic: 'yes', addPotion: 'yes', modifyNext: 'depends', spawnMonster: 'no', kill: 'yes',
  skipMonsterTurns: 'yes', setNextRoom: 'depends', setAttribute: 'depends', conditional: 'depends', repeat: 'depends', randomOf: 'depends',
};

export const ACTION_CATALOG: readonly ActionCatalogEntry[] = (Object.keys(HELP) as EffectOpName[]).map((op) => ({
  op, combatOnly: COMBAT_ONLY_OPS.has(op), helpsPlayer: HELP[op],
}));

export const roguelikeMode = {
  id: 'roguelike',
  schemaVersion: 1,
  loadContent,
  newRun,
  reduce,
  replay,
  parseCommand,
  triggerPoints: TRIGGER_POINTS,
  actionCatalog: ACTION_CATALOG,
} as const;
