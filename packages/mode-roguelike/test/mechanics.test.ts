/** Content-mix mechanics: extra costs (ammo), evade, counter, marks, lifesteal, bleed, curses, combos. */
import { describe, expect, it } from 'vitest';
import { loadContent, newRun, reduce, type Command, type Content, type RunState } from '../src/index.ts';
import { miniRaw } from './fixtures.ts';

function content(): Content {
  const raw = miniRaw();
  (raw.cards as unknown[]).push(
    { id: 'gun', name: 'Gun', type: 'attack', cost: 0, target: 'singleEnemy', extraCosts: [{ attribute: 'ammo', amount: 1 }], effects: [{ op: 'damage', amount: 7, target: 'selectedEnemy' }] },
    { id: 'reload', name: 'Reload', type: 'skill', cost: 0, target: 'none', effects: [{ op: 'setAttribute', attribute: 'ammo', mode: 'add', amount: 5 }] },
    { id: 'leech', name: 'Leech', type: 'attack', cost: 0, target: 'singleEnemy', effects: [{ op: 'damage', amount: 10, target: 'selectedEnemy', lifesteal: 50 }] },
    { id: 'combo', name: 'Combo', type: 'attack', cost: 0, target: 'singleEnemy', effects: [{ op: 'damage', amount: 1, target: 'selectedEnemy' }, { op: 'conditional', if: { cardsPlayed: { op: '>=', value: 2 } }, then: [{ op: 'damage', amount: 20, target: 'selectedEnemy' }] }] },
    { id: 'curse', name: 'Curse', type: 'skill', cost: 'unplayable', target: 'none', effects: [], onTurnEndInHand: [{ op: 'loseHp', amount: 2, target: 'player' }] },
  );
  (raw.statuses as unknown[]).push(
    { id: 'evade', name: 'Evade', kind: 'buff', stacking: 'intensity', decay: { when: 'turnStart', by: 'all' }, dodge: true },
    { id: 'counter', name: 'Counter', kind: 'buff', stacking: 'intensity', retaliate: 'stacks' },
    { id: 'marked', name: 'Marked', kind: 'debuff', stacking: 'intensity', consumeOnHit: true, modifiers: { incomingDamage: { add: 'stacks' } } },
    { id: 'thirst', name: 'Thirst', kind: 'buff', stacking: 'none', lifesteal: 100 },
    { id: 'bleed', name: 'Bleed', kind: 'debuff', stacking: 'intensity', hooks: { onAttack: [{ op: 'loseHp', amount: { formula: 'stacks' }, target: 'self' }] } },
  );
  (raw as Record<string, unknown>).attributes = [{ id: 'ammo', name: 'Ammo', initial: 2, min: 0, max: 3, resetsPerCombat: true }];
  const r = loadContent(raw);
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

function apply(c: Content, s: RunState, cmd: Command): RunState {
  const r = reduce(c, s, cmd);
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

/** Fight the dummy with a chosen hand (each card id → a fresh instance). */
function fight(ids: string[]): { c: Content; s: RunState } {
  const c = content();
  const s = structuredClone(apply(c, newRun(c, { seed: 'mech' }).state, { type: 'selectNode', nodeId: 'n1' }));
  s.combat!.hand = ids.map((id, i) => ({ uid: 9000 + i, id, level: 0 }));
  s.player.energy = 3;
  return { c, s };
}
const m0 = (s: RunState) => s.combat!.monsters[0]!;
const play = (c: Content, s: RunState, uid: number) => apply(c, s, { type: 'playCard', uid, target: m0(s).uid });

describe('content-mix mechanics', () => {
  it('ammo: extra cost is paid, blocks play when empty, refills by effect and per combat', () => {
    const { c, s: s0 } = fight(['gun', 'gun', 'gun', 'reload']);
    expect(s0.player.attributes.ammo).toBe(2);
    let s = play(c, s0, 9000);
    s = play(c, s, 9001);
    expect(s.player.attributes.ammo).toBe(0);
    const r = reduce(c, s, { type: 'playCard', uid: 9002, target: m0(s).uid });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('Ammo');
    s = apply(c, s, { type: 'playCard', uid: 9003 });
    expect(s.player.attributes.ammo).toBe(3); // clamped to max
    s = play(c, s, 9002);
    expect(m0(s).hp).toBe(m0(s0).hp - 21);
  });

  it('evade dodges one monster attack hit, then wears off', () => {
    const { c, s: s0 } = fight([]);
    s0.player.statuses.evade = 1;
    const hp = s0.player.hp;
    const s = apply(c, s0, { type: 'endTurn' }); // dummy pokes for 6
    expect(s.player.hp).toBe(hp);
    expect(s.player.statuses.evade).toBeUndefined();
  });

  it('counter deals damage back to the attacker; marked boosts one hit then goes away', () => {
    const { c, s: s0 } = fight(['gun', 'gun']);
    s0.player.statuses.counter = 4;
    m0(s0).statuses.marked = 5;
    let s = play(c, s0, 9000);
    expect(m0(s).hp).toBe(m0(s0).hp - 12);
    expect(m0(s).statuses.marked).toBeUndefined();
    s = play(c, s, 9001);
    expect(m0(s).hp).toBe(m0(s0).hp - 19);
    const before = m0(s).hp;
    s = apply(c, s, { type: 'endTurn' });
    expect(m0(s).hp).toBe(before - 4); // counter
  });

  it('lifesteal from the damage op and from a status', () => {
    const { c, s: s0 } = fight(['leech', 'gun']);
    s0.player.hp = 20;
    let s = play(c, s0, 9000);
    expect(s.player.hp).toBe(25);
    s.player.statuses.thirst = 1;
    s = play(c, s, 9001);
    expect(s.player.hp).toBe(32);
  });

  it('bleed hurts the holder when it attacks', () => {
    const { c, s: s0 } = fight([]);
    m0(s0).statuses.bleed = 3;
    const s = apply(c, s0, { type: 'endTurn' });
    expect(m0(s).hp).toBe(m0(s0).hp - 3);
  });

  it('curses in hand at end of turn cost HP; combo condition counts cards played this turn', () => {
    const { c, s: s0 } = fight(['curse', 'gun', 'gun', 'combo']);
    const r = reduce(c, s0, { type: 'playCard', uid: 9000 });
    expect(r.ok).toBe(false);
    let s = play(c, s0, 9001);
    s = play(c, s, 9002);
    const hpBefore = m0(s).hp;
    s = play(c, s, 9003);
    expect(m0(s).hp).toBe(hpBefore - 21);
    const php = s.player.hp;
    s = apply(c, s, { type: 'endTurn' });
    expect(s.player.hp).toBe(php - 2 - 6);
  });
});
