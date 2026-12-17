/** The 10 required test scenarios (master prompt §18), with virtual time. */
import { describe, expect, it } from 'vitest';
import { cardDef } from '@tcg/mode-roguelike';
import { EngineBridge, recover } from '../src/index.ts';
import { A, B, HEART, PERFUME, ROSE, dmg, inCombat, setup } from './helpers.ts';

const valueRule = (over: Record<string, unknown>) => ({
  id: 'r', name: 'Coins to damage', tier: 'valueThreshold',
  aggregation: { mode: 'totalValue', scope: 'viewer', window: { type: 'debounce', idleMs: 1500, maxWaitMs: 5000 } },
  action: { effects: [dmg({ formula: 'coins' })] },
  ...over,
});

describe('Test 1: individual gifts', () => {
  it('five 1-coin gifts → five separate actions', () => {
    const { p, sim } = setup({ rules: [{ id: 'r', name: 'Each gift', aggregation: { mode: 'individual' }, action: { effects: [dmg({ formula: 'coins' })] } }] });
    for (let i = 0; i < 5; i++) sim.gift(A, ROSE);
    const list = p.actions.list();
    expect(list).toHaveLength(5);
    expect(list.every((a) => (a.effects[0] as { amount: number }).amount === 1)).toBe(true);
  });
  it('one streak of 5 roses also gives five actions (quantity expanded), no double counting', () => {
    const { p, sim } = setup({ rules: [{ id: 'r', name: 'Each gift', aggregation: { mode: 'individual' }, action: { effects: [dmg({ formula: 'coins' })] } }] });
    sim.streakNow(A, { ...ROSE, streakable: true }, [1, 2, 4, 5]);
    expect(p.actions.list()).toHaveLength(5);
  });
});

describe('Test 2: aggregated gifts (same viewer)', () => {
  it('five 1-coin gifts within the window → one 5-coin result → one action', () => {
    const { p, sim, clock, aggregates } = setup({ rules: [valueRule({})] });
    for (let i = 0; i < 5; i++) { sim.gift(A, ROSE); clock.advance(300); }
    expect(p.actions.length).toBe(0); // still aggregating: Panel B shows it
    expect(p.buckets()[0]?.totalCoins).toBe(5);
    clock.advance(1500);
    expect(aggregates()).toHaveLength(1);
    expect(aggregates()[0]!.totalCoins).toBe(5);
    expect(p.actions.list()).toHaveLength(1);
    expect(p.actions.list()[0]!.effects[0]).toMatchObject({ op: 'damage', amount: 5 });
    // all five gift events recorded and processed
    expect(p.gifts.recent().filter((g) => g.status === 'processed')).toHaveLength(5);
  });
  it('per-viewer scope keeps viewers apart', () => {
    const { p, sim, clock } = setup({ rules: [valueRule({})] });
    for (let i = 0; i < 5; i++) { sim.gift(A, ROSE); sim.gift(B, ROSE); }
    clock.advance(2000);
    expect(p.actions.list().map((a) => a.contributors[0]!.nickname).sort()).toEqual(['Bob', 'Oreo']);
  });
});

describe('Test 3: community aggregation', () => {
  it('A sends 2, B sends 3 → one community 5-coin result', () => {
    const { p, sim, clock, aggregates } = setup({ rules: [valueRule({ aggregation: { mode: 'totalValue', scope: 'community', window: { type: 'fixed', ms: 5000 } } })] });
    sim.gift(A, ROSE); sim.gift(A, ROSE);
    sim.gift(B, ROSE); sim.gift(B, ROSE); sim.gift(B, ROSE);
    clock.advance(5000);
    expect(aggregates()).toHaveLength(1);
    const r = aggregates()[0]!;
    expect(r.totalCoins).toBe(5);
    expect(r.contributors.map((c) => [c.nickname, c.coins])).toEqual([['Bob', 3], ['Oreo', 2]]);
    expect(p.actions.list()[0]!.label).toContain('5');
  });
});

describe('Test 4: mixed gifts', () => {
  it('1 + 5 + 20 coin gifts → one 26-coin result', () => {
    const { sim, clock, aggregates } = setup({ rules: [valueRule({ filter: { gifts: ['Rose', 'Finger Heart', 'Perfume'] }, aggregation: { mode: 'mixed', scope: 'viewer', window: { type: 'debounce', idleMs: 1500, maxWaitMs: 5000 } } })] });
    sim.gift(A, ROSE); sim.gift(A, HEART); sim.gift(A, PERFUME);
    clock.advance(1500);
    expect(aggregates().map((r) => r.totalCoins)).toEqual([26]);
    expect(aggregates()[0]!.perGift).toEqual({ Rose: 1, 'Finger Heart': 1, Perfume: 1 });
  });
});

describe('Test 5: threshold mapping', () => {
  const thr = (remainder: string) => ({
    rules: [{ id: 't', name: 'Every 10 coins', aggregation: { mode: 'threshold', scope: 'viewer', window: { type: 'session' }, threshold: { every: 10, remainder } }, action: { effects: [dmg(10)] } }],
  });
  it('25 coins, carry-over → two 10-coin actions now, 5 coins kept', () => {
    const { p, sim, aggregates } = setup(thr('carryOver'));
    sim.gift(A, PERFUME); // 20
    sim.gift(A, HEART);   // 5
    expect(aggregates().map((r) => r.totalCoins)).toEqual([10, 10]);
    expect(p.actions.list()).toHaveLength(2);
    expect(p.buckets()[0]).toMatchObject({ totalCoins: 5, progress: { have: 5, need: 10 } });
    sim.gift(A, HEART); // 5 + 5 = 10 → third action
    expect(p.actions.list()).toHaveLength(3);
  });
  it('9 coins → no action yet; exactly 10 → action', () => {
    const { p, sim } = setup(thr('carryOver'));
    for (let i = 0; i < 9; i++) sim.gift(A, ROSE);
    expect(p.actions.length).toBe(0);
    sim.gift(A, ROSE);
    expect(p.actions.length).toBe(1);
  });
  it('discard / onceThenReset / exactOnly policies at window close', () => {
    const win = { type: 'fixed', ms: 3000 };
    const mk = (remainder: string) => ({ rules: [{ id: 't', name: 't', aggregation: { mode: 'threshold', scope: 'viewer', window: win, threshold: { every: 10, remainder } }, action: { effects: [dmg(10)] } }] });
    const d = setup(mk('discard'));
    d.sim.gift(A, PERFUME); d.sim.gift(A, HEART); d.clock.advance(3000);
    expect(d.p.actions.length).toBe(2);
    expect(d.p.buckets()).toHaveLength(0); // remainder discarded
    const o = setup(mk('onceThenReset'));
    o.sim.gift(A, PERFUME); o.sim.gift(A, HEART); o.clock.advance(3000);
    expect(o.p.actions.length).toBe(1);
    const e = setup(mk('exactOnly'));
    e.sim.gift(A, PERFUME); e.sim.gift(A, HEART); e.clock.advance(3000);
    expect(e.p.actions.length).toBe(0); // 25 is not a multiple of 10
    e.sim.gift(A, PERFUME); e.clock.advance(3000);
    expect(e.p.actions.length).toBe(2); // 20 → exactly 2 × 10
  });
});

describe('Test 6: combo mapping', () => {
  const comboRules = (strategy = 'hold') => ({
    rules: [
      { id: 'five_roses', name: '5 Roses = Heal 10', tier: 'combo', aggregation: { mode: 'combo', scope: 'viewer', combo: { kind: 'multiset', requires: [{ gift: 'Rose', qty: 5 }], withinMs: 10000, strategy } }, action: { effects: [{ op: 'heal', amount: 10, target: 'player' }] } },
      { id: 'value', name: 'Coins to damage', tier: 'valueThreshold', aggregation: { mode: 'individual' }, action: { effects: [dmg({ formula: 'coins' })] } },
    ],
  });
  it('five roses → combo detected → one heal action (gifts held from the value rule)', () => {
    const { p, sim, clock } = setup(comboRules());
    for (let i = 0; i < 5; i++) { sim.gift(A, ROSE); clock.advance(500); }
    const list = p.actions.list();
    expect(list).toHaveLength(1);
    expect(list[0]!.effects[0]).toMatchObject({ op: 'heal', amount: 10 });
  });
  it('incomplete combo: held roses are released to the lower tier when the window ends', () => {
    const { p, sim, clock } = setup(comboRules());
    for (let i = 0; i < 3; i++) sim.gift(A, ROSE);
    expect(p.actions.length).toBe(0);
    clock.advance(10_000);
    expect(p.actions.list().map((a) => a.ruleId)).toEqual(['value', 'value', 'value']);
  });
  it('parallel strategy: value rule fires at once and the combo is a bonus', () => {
    const { p, sim } = setup(comboRules('parallel'));
    for (let i = 0; i < 5; i++) sim.gift(A, ROSE);
    expect(p.actions.list().map((a) => a.ruleId).sort()).toEqual(['five_roses', 'value', 'value', 'value', 'value', 'value']);
  });
  it('retroactive strategy: pending lower-tier actions are replaced by the combo', () => {
    const { p, sim } = setup(comboRules('retroactive'));
    for (let i = 0; i < 5; i++) sim.gift(A, ROSE);
    expect(p.actions.list().map((a) => a.ruleId)).toEqual(['five_roses']);
    expect(p.actions.completed().filter((a) => a.failureReason?.startsWith('replacedByCombo'))).toHaveLength(4); // the 5th rose never made a value action
  });
  it('multi-gift combo (3 Roses + 1 Perfume) and sequence combo (Rose → Heart → Perfume)', () => {
    const { p, sim } = setup({ rules: [
      { id: 'mix', name: '3 Roses + 1 Perfume', tier: 'combo', aggregation: { mode: 'combo', scope: 'viewer', combo: { kind: 'multiset', requires: [{ gift: 'Rose', qty: 3 }, { gift: 'Perfume', qty: 1 }], withinMs: 10000 } }, action: { effects: [dmg(50)] } },
    ] });
    sim.gift(A, PERFUME); sim.gift(A, ROSE); sim.gift(A, ROSE);
    expect(p.actions.length).toBe(0);
    sim.gift(A, ROSE);
    expect(p.actions.list()[0]!.effects[0]).toMatchObject({ amount: 50 });
    const s = setup({ rules: [
      { id: 'seq', name: 'Rose → Heart → Perfume', tier: 'combo', aggregation: { mode: 'combo', scope: 'viewer', combo: { kind: 'sequence', steps: [{ gift: 'Rose', qty: 1 }, { gift: 'Finger Heart', qty: 1 }, { gift: 'Perfume', qty: 1 }], withinMs: 10000, strictOrder: true } }, action: { effects: [dmg(30)] } },
    ] });
    s.sim.gift(A, HEART); s.sim.gift(A, ROSE); s.sim.gift(A, PERFUME); // wrong order
    expect(s.p.actions.length).toBe(0);
    s.sim.gift(A, ROSE); s.sim.gift(A, HEART); s.sim.gift(A, PERFUME);
    expect(s.p.actions.length).toBe(1);
  });
});

describe('Test 7: pending action queue', () => {
  it('"Deal 50 damage on next player attack" waits in the queue and runs only on an attack', async () => {
    const { p, sim, clock } = setup({ rules: [{ id: 'big', name: 'Perfume = 50 dmg next attack', filter: { gifts: ['Perfume'] }, aggregation: { mode: 'individual' }, action: { effects: [{ op: 'modifyNext', scope: 'playerAttack', add: 50 }], timing: 'nextPlayerAttack' } }] });
    const { content, state } = await inCombat();
    const bridge = new EngineBridge({ content, state, pipeline: p, clock });
    sim.gift(A, PERFUME);
    const a = p.actions.list()[0]!;
    expect(a.status).toBe('waitingForTrigger');
    // immediate steps do nothing for it
    expect(bridge.step()).toBeNull();
    // a skill card does not trigger it
    const skill = bridge.state.combat!.hand.find((c) => cardDef(content, c).type === 'skill');
    if (skill) { bridge.hostCommand({ type: 'playCard', uid: skill.uid }); expect(p.actions.get(a.id)!.status).toBe('waitingForTrigger'); }
    const atk = bridge.state.combat!.hand.find((c) => cardDef(content, c).type === 'attack')!;
    const target = bridge.state.combat!.monsters.find((m) => m.alive)!;
    const hpBefore = target.hp;
    const r = bridge.hostCommand({ type: 'playCard', uid: atk.uid, target: target.uid });
    expect(r.ok).toBe(true);
    expect(p.actions.get(a.id)!.status).toBe('completed');
    const dealt = r.events.filter((e) => e.type === 'damage' && e.target === target.uid).reduce((s, e) => s + (e as { hpLost: number }).hpLost, 0);
    expect(dealt).toBe(Math.min(hpBefore, dealt));
    expect(dealt).toBeGreaterThanOrEqual(Math.min(hpBefore, 50));
  });
});

describe('Test 8: simultaneous viewers', () => {
  it('20 viewers at the same instant: every event processed once, totals exact', () => {
    const { p, sim, clock, aggregates } = setup({ rules: [
      valueRule({ id: 'per_viewer', claim: 'shared' }),
      valueRule({ id: 'community', claim: 'shared', aggregation: { mode: 'totalValue', scope: 'community', window: { type: 'fixed', ms: 3000 } } }),
    ] });
    for (let v = 0; v < 20; v++) for (let i = 0; i < 3; i++) sim.gift({ id: `v${v}`, nickname: `Viewer ${v}` }, ROSE);
    clock.advance(5000);
    const per = aggregates().filter((r) => r.ruleId === 'per_viewer');
    const com = aggregates().filter((r) => r.ruleId === 'community');
    expect(per).toHaveLength(20);
    expect(per.every((r) => r.totalCoins === 3 && r.contributors.length === 1)).toBe(true);
    expect(com).toHaveLength(1);
    expect(com[0]!.totalCoins).toBe(60);
    expect(com[0]!.contributors).toHaveLength(20);
    expect(p.actions.length).toBe(21);
    const statuses = p.gifts.recent().map((g) => g.status);
    expect(statuses).toHaveLength(60);
    expect(statuses.every((s) => s === 'processed')).toBe(true);
  });
});

describe('Test 9: queue overflow', () => {
  const base = (overflow: string) => ({ queues: { giftQueue: { capacity: 5, overflow } }, rules: [{ id: 'r', name: 'each', aggregation: { mode: 'individual' }, action: { effects: [dmg(1)] } }] });
  it('spillToJournal (default): nothing lost while paused, one warning, all processed after resume', () => {
    const { p, sim, warnings } = setup(base('spillToJournal'));
    p.pauseGifts();
    for (let i = 0; i < 12; i++) sim.gift(A, ROSE);
    expect(p.actions.length).toBe(0);
    expect(p.gifts.backlog).toBe(12);
    expect(p.gifts.spilledCount).toBe(7);
    expect(warnings()).toHaveLength(1);
    p.resumeGifts();
    expect(p.actions.length).toBe(12);
    expect(p.gifts.backlog).toBe(0);
  });
  it('dropOldest and rejectNew follow the policy and log it', () => {
    const d = setup(base('dropOldest'));
    d.p.pauseGifts();
    for (let i = 0; i < 12; i++) d.sim.gift(A, ROSE);
    d.p.resumeGifts();
    expect(d.p.actions.length).toBe(5);
    expect(d.p.gifts.recent().filter((g) => g.reason === 'droppedOverflow')).toHaveLength(7);
    expect(d.warnings()).toHaveLength(1);
    const r = setup(base('rejectNew'));
    r.p.pauseGifts();
    for (let i = 0; i < 12; i++) r.sim.gift(A, ROSE);
    r.p.resumeGifts();
    expect(r.p.actions.length).toBe(5);
    expect(r.p.gifts.recent().filter((g) => g.status === 'failed')).toHaveLength(7);
  });
  it('action queue overflow drops the lowest priority and warns', () => {
    const { p, sim, warnings } = setup({ queues: { actionQueue: { capacity: 3 } }, rules: [{ id: 'r', name: 'each', aggregation: { mode: 'individual' }, action: { effects: [dmg(1)], timing: 'nextPlayerAttack' } }] });
    for (let i = 0; i < 5; i++) sim.gift(A, ROSE);
    expect(p.actions.length).toBe(3);
    expect(warnings().some((w) => (w as { code: string }).code === 'actionQueueOverflow')).toBe(true);
  });
});

describe('Test 10: TikTok reconnection', () => {
  it('replayed messages after a reconnect never execute twice; the streak continues by delta', () => {
    const { p, sim, events } = setup({ rules: [{ id: 'r', name: 'each', aggregation: { mode: 'individual', expandQuantity: false }, action: { effects: [dmg({ formula: 'coins' })] } }] });
    const rose = { ...ROSE, streakable: true };
    const g = sim.streakNow(A, rose, [1, 3]); void g;
    expect(p.actions.length).toBe(2); // deltas 1 and 2
    sim.replayLast(2); // connection dropped and the connector re-sent the same messages
    expect(p.actions.length).toBe(2);
    expect(events.filter((e) => e.type === 'giftRejected')).toHaveLength(2);
  });
  it('after a crash/restart the journal restores dedupe and re-runs unfinished gifts only', () => {
    const first = setup({ rules: [{ id: 'r', name: 'sum', aggregation: { mode: 'totalValue', scope: 'viewer', window: { type: 'fixed', ms: 5000 } }, action: { effects: [dmg({ formula: 'coins' })] } }] });
    first.sim.gift(A, ROSE); first.sim.gift(A, ROSE); // still aggregating when we "crash"
    const raws = [...first.sim.sent];
    const rec = recover(first.journal.records);
    expect(rec.unfinished).toHaveLength(2);
    const second = setup({ rules: [{ id: 'r', name: 'sum', aggregation: { mode: 'totalValue', scope: 'viewer', window: { type: 'fixed', ms: 5000 } }, action: { effects: [dmg({ formula: 'coins' })] } }] });
    second.p.recoverFrom(first.journal.records);
    for (const raw of raws) second.p.pushRaw(raw); // connector replays them again after restart
    second.clock.advance(5000);
    expect(second.aggregates().map((r) => r.totalCoins)).toEqual([2]);
  });
});
