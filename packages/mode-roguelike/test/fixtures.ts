import { loadContent, type Content, type RawContent } from '../src/index.ts';

/** Tiny hand-made content for precise mechanic tests. */
export function miniRaw(): RawContent {
  return {
    cards: [
      { id: 'hit', name: 'Hit', type: 'attack', cost: 1, target: 'singleEnemy', effects: [{ op: 'damage', amount: 10, target: 'selectedEnemy' }], upgrade: { patches: [{ effects: [{ op: 'damage', amount: 15, target: 'selectedEnemy' }] }] }, pools: ['p'] },
      { id: 'shield', name: 'Shield', type: 'skill', cost: 1, target: 'self', effects: [{ op: 'gainBlock', amount: 5, target: 'self' }], pools: ['p'] },
      { id: 'big', name: 'Big', type: 'attack', cost: 3, target: 'singleEnemy', effects: [{ op: 'damage', amount: 1, target: 'selectedEnemy' }], pools: ['p'] },
    ],
    statuses: [
      { id: 'strength', name: 'Strength', kind: 'buff', stacking: 'intensity', modifiers: { outgoingDamage: { add: 'stacks' } } },
      { id: 'vulnerable', name: 'Vulnerable', kind: 'debuff', stacking: 'duration', decay: { when: 'turnEnd', by: 1 }, modifiers: { incomingDamage: { multiply: 1.5 } } },
      { id: 'weak', name: 'Weak', kind: 'debuff', stacking: 'duration', decay: { when: 'turnEnd', by: 1 }, modifiers: { outgoingDamage: { multiply: 0.75 } } },
      { id: 'poison', name: 'Poison', kind: 'debuff', stacking: 'intensity', decay: { when: 'turnStart', by: 1 }, hooks: { onTurnStart: [{ op: 'loseHp', amount: { formula: 'stacks' }, target: 'self' }] } },
    ],
    monsters: [
      {
        id: 'dummy', name: 'Dummy', maxHp: 100,
        intents: [{ id: 'poke', display: 'attack', effects: [{ op: 'damage', amount: 6, target: 'player' }] }, { id: 'wait', display: 'defend', effects: [{ op: 'gainBlock', amount: 3, target: 'self' }] }],
        phases: [{ id: 'a', pattern: { type: 'sequence', intents: ['poke', 'wait'] } }],
        loot: { gold: { min: 10, max: 10 } },
      },
      {
        id: 'bossy', name: 'Bossy', category: 'boss', maxHp: 100,
        intents: [{ id: 'poke', display: 'attack', effects: [{ op: 'damage', amount: 5, target: 'player' }] }, { id: 'smash', display: 'attack', effects: [{ op: 'damage', amount: 30, target: 'player' }] }],
        phases: [
          { id: 'calm', pattern: { type: 'sequence', intents: ['poke'] } },
          { id: 'angry', enterWhen: { hpBelowPercent: 50, of: 'self' }, pattern: { type: 'sequence', intents: ['smash'] }, onEnter: [{ op: 'gainBlock', amount: 10, target: 'self' }] },
        ],
        giftProtection: { damageResistancePercent: 50, immuneToExecute: true, maxGiftDamagePerTurn: 20 },
      },
    ],
    encounters: [
      { id: 'one_dummy', tier: 'easy', monsters: ['dummy'] },
      { id: 'boss_fight', tier: 'boss', monsters: ['bossy'] },
    ],
    relics: [], potions: [], events: [], shops: [],
    characters: [{ id: 'hero', name: 'Hero', maxHp: 50, gold: 100, energy: 3, handSize: 5, startingDeck: ['hit', 'hit', 'hit', 'shield', 'shield', 'big'], cardPool: 'p' }],
    dungeon: {
      acts: [{
        id: 'a1', name: 'Act', map: { kind: 'fixed', nodes: [
          { id: 'n1', room: 'monster', content: 'one_dummy', row: 0, col: 0, next: ['n2'] },
          { id: 'n2', room: 'boss', content: 'boss_fight', row: 1, col: 0, next: [] },
        ] },
        encounterPools: { easy: ['one_dummy'], boss: ['boss_fight'] },
      }],
      rewards: { potionChance: 0 },
    },
  };
}

export function mini(): Content {
  const r = loadContent(miniRaw());
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}
