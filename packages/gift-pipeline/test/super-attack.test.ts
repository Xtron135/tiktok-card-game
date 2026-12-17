/** Super Attack scenarios (owner decisions D3/D4): arm at threshold, live threshold change, burst snapshot,
 * monster turn skipped once, crash during burst. */
import { describe, expect, it } from 'vitest';
import { cardDef, type RunState } from '@tcg/mode-roguelike';
import { EngineBridge, PendingActionQueue, MemoryJournal, recover, QueueSettingsSchema } from '../src/index.ts';
import { A, B, ROSE, PERFUME, inCombat, setup } from './helpers.ts';

const saRules = (threshold: number, extra: Record<string, unknown> = {}) => ({
  superAttack: { threshold, ...extra },
  rules: [
    { id: 'rose', name: 'Rose = +2 dmg next attack', filter: { gifts: ['Rose'] }, aggregation: { mode: 'individual' }, action: { effects: [{ op: 'damage', amount: 2, target: 'frontEnemy' }], timing: 'nextPlayerAttack' } },
    { id: 'perfume', name: 'Perfume = monster +5 next attack', side: 'helpMonsters', filter: { gifts: ['Perfume'] }, aggregation: { mode: 'individual' }, action: { effects: [{ op: 'modifyNext', scope: 'monsterAttack', add: 5 }], timing: 'nextMonsterAttack' } },
  ],
});

const attackCard = (content: Parameters<typeof cardDef>[0], s: RunState) => s.combat!.hand.find((c) => cardDef(content, c).type === 'attack')!;
const skillCard = (content: Parameters<typeof cardDef>[0], s: RunState) => s.combat!.hand.find((c) => cardDef(content, c).type === 'skill');

describe('Super Attack', () => {
  it('arms when queued actions reach the threshold (>=), never with zero gifts', () => {
    const { p, sim } = setup(saRules(3));
    expect(p.superAttack.armed).toBe(false);
    sim.gift(A, ROSE); sim.gift(B, ROSE);
    expect(p.superAttack.view()).toMatchObject({ count: 2, threshold: 3, armed: false });
    sim.gift(A, ROSE);
    expect(p.superAttack.armed).toBe(true);
  });

  it('threshold can change live: lowering arms at once, raising disarms, 0 turns it off', () => {
    const { p, sim, events } = setup(saRules(10));
    for (let i = 0; i < 4; i++) sim.gift(A, ROSE);
    expect(p.superAttack.armed).toBe(false);
    p.setSuperAttackThreshold(4);
    expect(p.superAttack.armed).toBe(true);
    p.setSuperAttackThreshold(5);
    expect(p.superAttack.armed).toBe(false);
    p.setSuperAttackThreshold(0);
    sim.gift(A, ROSE); sim.gift(A, ROSE);
    expect(p.superAttack.armed).toBe(false);
    expect(events.some((e) => e.type === 'superAttack' && e.change === 'armed')).toBe(true);
  });

  it('pausing action execution freezes Super Attack', () => {
    const { p, sim } = setup(saRules(2));
    sim.gift(A, ROSE); sim.gift(A, ROSE);
    expect(p.superAttack.armed).toBe(true);
    p.pauseActions();
    expect(p.superAttack.armed).toBe(false);
    p.resumeActions();
    expect(p.superAttack.armed).toBe(true);
  });

  it('next attack fires ALL queued actions in one burst and the monster turn is skipped once', async () => {
    const { p, sim, clock } = setup(saRules(3));
    const { content, state } = await inCombat('sa-burst');
    const bridge = new EngineBridge({ content, state, pipeline: p, clock });
    for (let i = 0; i < 3; i++) sim.gift(A, ROSE);
    sim.gift(B, PERFUME); // monster-side, timing nextMonsterAttack: stays queued
    expect(p.superAttack.armed).toBe(true);
    // a skill card does not fire it
    const skill = skillCard(content, bridge.state);
    if (skill) { const r = bridge.hostCommand({ type: 'playCard', uid: skill.uid }); expect(r.burst).toBeUndefined(); }
    const card = attackCard(content, bridge.state);
    const target = bridge.state.combat!.monsters.find((m) => m.alive)!;
    const r = bridge.hostCommand({ type: 'playCard', uid: card.uid, target: target.uid });
    expect(r.ok).toBe(true);
    expect(r.burst?.actionIds).toHaveLength(3);
    expect(p.actions.completed().filter((a) => a.burstId === r.burst!.id && a.status === 'completed')).toHaveLength(3);
    // monster-attack action is still waiting
    expect(p.actions.list().map((a) => a.ruleId)).toEqual(['perfume']);
    expect(p.superAttack.armed).toBe(false);
    expect(p.superAttack.view().bursts).toBe(1);
    if (bridge.state.phase === 'combat') {
      expect(bridge.state.combat!.skipMonsterTurns).toBe(1);
      const hp = bridge.state.player.hp;
      const end = bridge.hostCommand({ type: 'endTurn' });
      expect(end.events.some((e) => e.type === 'monsterTurnSkipped')).toBe(true);
      expect(bridge.state.player.hp).toBe(hp); // nobody attacked
      // the skipped turn did not consume the monster-attack action
      expect(p.actions.list().map((a) => a.ruleId)).toEqual(['perfume']);
    }
  });

  it('snapshot: gifts after the burst count toward the next Super Attack', async () => {
    const { p, sim, clock } = setup(saRules(2));
    const { content, state } = await inCombat('sa-snap');
    const bridge = new EngineBridge({ content, state, pipeline: p, clock });
    sim.gift(A, ROSE); sim.gift(A, ROSE);
    const r = bridge.hostCommand({ type: 'playCard', uid: attackCard(content, bridge.state).uid, target: bridge.state.combat!.monsters.find((m) => m.alive)!.uid });
    expect(r.burst?.actionIds).toHaveLength(2);
    sim.gift(B, ROSE);
    expect(p.superAttack.view()).toMatchObject({ count: 1, armed: false });
    sim.gift(B, ROSE);
    expect(p.superAttack.armed).toBe(true);
  });

  it('crash during a burst: journaled actions are never executed twice; unjournaled ones are re-queued', () => {
    const journal = new MemoryJournal();
    const settings = QueueSettingsSchema.parse({}).actionQueue;
    const paq = new PendingActionQueue(journal, settings);
    const mk = (id: string) => ({
      id, aggregateId: 'x', ruleId: 'r', ruleName: 'r', side: 'helpPlayer' as const, effects: [{ op: 'gainGold' as const, amount: 1 }], vars: {}, label: '',
      timing: 'nextPlayerAttack' as const, priority: 0, mergeKey: null, contributors: [], eventIds: [], totalCoins: 1, totalQty: 1,
      status: 'waitingForTrigger' as const, createdAt: 0, expiresAt: null, onExpire: 'cancel' as const, onInvalid: 'defer' as const, notes: [],
    });
    paq.add(mk(paq.newId())); paq.add(mk(paq.newId())); paq.add(mk(paq.newId()));
    for (const a of paq.list()) { a.burstId = 'burst-1'; paq.setStatus(a, 'executing'); }
    const snapMidBurst = paq.toJSON();
    // case 1: the burst was journaled as fired before the crash
    journal.append({ k: 'superAttack', phase: 'fired', id: 'burst-1', actionIds: ['act-1', 'act-2', 'act-3'] });
    const r1 = recover(journal.records);
    const after1 = new PendingActionQueue(new MemoryJournal(), settings);
    after1.restore(snapMidBurst, r1.firedActionIds);
    expect(after1.length).toBe(0);
    expect(after1.completed().map((a) => a.status)).toEqual(['completed', 'completed', 'completed']);
    // case 2: crash before the burst was journaled → actions go back to waiting, burst can fire again later
    const after2 = new PendingActionQueue(new MemoryJournal(), settings);
    after2.restore(snapMidBurst, new Set());
    expect(after2.list().map((a) => a.status)).toEqual(['waitingForTrigger', 'waitingForTrigger', 'waitingForTrigger']);
  });

  it('boss rule: allowOnBoss=false keeps it armed but does not fire on a boss', async () => {
    const { p, sim, clock } = setup(saRules(1, { allowOnBoss: false }));
    const { content, state } = await inCombat('sa-boss');
    // swap the encounter monster to the boss for this check
    const s = structuredClone(state);
    s.combat!.monsters = [{ ...s.combat!.monsters[0]!, id: 'forest_warden', hp: 100, maxHp: 130, alive: true }];
    const bridge = new EngineBridge({ content, state: s, pipeline: p, clock });
    sim.gift(A, ROSE);
    const r = bridge.hostCommand({ type: 'playCard', uid: attackCard(content, bridge.state).uid, target: s.combat!.monsters[0]!.uid });
    expect(r.burst).toBeUndefined();
  });
});
