import { describe, expect, it } from 'vitest';
import { FakeClock } from '@tcg/shared';
import { appendFileSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { EngineBridge, parseRuleSet, GiftNormalizer } from '../src/index.ts';
import { JsonlJournal } from '../src/node.ts';
import { A, B, ROSE, PERFUME, dmg, inCombat, setup } from './helpers.ts';

describe('pending action queue behaviour', () => {
  it('merges compatible actions only (5 + 10 + 15 → 30), not different timings', () => {
    const { p, sim } = setup({ rules: [
      { id: 'm', name: 'merge', aggregation: { mode: 'individual', expandQuantity: false }, action: { effects: [dmg({ formula: 'coins' })], timing: 'nextPlayerAttack', merge: true } },
    ] });
    sim.gift(A, { ...ROSE, coinValue: 5 }); sim.gift(B, { ...ROSE, coinValue: 10 }); sim.gift(A, { ...ROSE, coinValue: 15 });
    expect(p.actions.list()).toHaveLength(1);
    expect(p.actions.list()[0]!.effects[0]).toMatchObject({ amount: 30 });
    expect(p.actions.list()[0]!.contributors.map((c) => c.nickname)).toEqual(['Oreo', 'Bob']);
  });

  it('trigger-bound actions expire after 90 s and convert to immediate; a BRB pause freezes expiry', () => {
    const { p, sim, clock } = setup({ rules: [{ id: 'r', name: 'r', aggregation: { mode: 'individual' }, action: { effects: [dmg(3)], timing: 'nextPlayerAttack' } }] });
    sim.gift(A, ROSE);
    p.pauseActions();
    clock.advance(200_000);
    expect(p.actions.list()[0]!.status).toBe('waitingForTrigger');
    p.resumeActions();
    clock.advance(89_000);
    expect(p.actions.list()[0]!.status).toBe('waitingForTrigger');
    clock.advance(2_000);
    expect(p.actions.list()[0]!.status).toBe('pending');
    expect(p.actions.list()[0]!.timing).toBe('immediate');
  });

  it('immediate actions run one at a time with the execution delay, outside combat they are deferred', async () => {
    const { p, sim, clock } = setup({ queues: { actionQueue: { executionDelayMs: 500 } }, rules: [{ id: 'r', name: 'r', aggregation: { mode: 'individual' }, action: { effects: [dmg(1)] } }] });
    const { content, state } = await inCombat('step');
    const bridge = new EngineBridge({ content, state, pipeline: p, clock });
    sim.gift(A, ROSE); sim.gift(A, ROSE);
    expect(bridge.step()?.ok).toBe(true);
    expect(bridge.step()).toBeNull(); // delay not over
    clock.advance(500);
    expect(bridge.step()?.ok).toBe(true);
    expect(p.actions.completed().filter((a) => a.status === 'completed')).toHaveLength(2);
    // outside combat: deferred to next encounter
    const { p: p2, sim: sim2, clock: c2 } = setup({ rules: [{ id: 'r', name: 'r', aggregation: { mode: 'individual' }, action: { effects: [dmg(1)] } }] });
    const fresh = (await import('@tcg/mode-roguelike')).newRun(content, { seed: 'x' }).state;
    const b2 = new EngineBridge({ content, state: fresh, pipeline: p2, clock: c2 });
    sim2.gift(A, ROSE);
    b2.step();
    expect(p2.actions.list()[0]).toMatchObject({ status: 'waitingForTrigger', timing: 'nextEncounter' });
  });

  it('host controls: cancel, skip, priority order', () => {
    const { p, sim } = setup({ rules: [{ id: 'r', name: 'r', aggregation: { mode: 'individual' }, action: { effects: [dmg({ formula: 'coins' })], timing: 'nextPlayerAttack' } }] });
    sim.gift(A, ROSE); sim.gift(A, PERFUME); sim.gift(B, ROSE);
    const [a1, a2] = p.actions.list();
    p.actions.setPriority(a2!.id, 10);
    expect(p.actions.list()[0]!.id).toBe(a2!.id);
    expect(p.actions.cancel(a1!.id)).toBe(true);
    expect(p.actions.skipNext()?.id).toBe(a2!.id);
    expect(p.actions.length).toBe(1);
  });
});

describe('limiter', () => {
  it('clamps per action, per viewer per minute, and blocks on cooldown with a reason', () => {
    const { p, sim, events, clock } = setup({
      balancing: { maxValuePerAction: 50, maxValuePerViewerPerMinute: 80 },
      rules: [{ id: 'r', name: 'r', aggregation: { mode: 'individual' }, action: { effects: [dmg({ formula: 'coins * 10' })], timing: 'nextPlayerAttack', cooldown: { ms: 1000, per: 'viewer' } } }],
    });
    sim.gift(A, PERFUME); // 200 → 50
    expect(p.actions.list()[0]!.effects[0]).toMatchObject({ amount: 50 });
    expect(p.actions.list()[0]!.notes[0]).toContain('maxValuePerAction');
    sim.gift(A, PERFUME); // cooldown
    expect(events.some((e) => e.type === 'limited' && e.reason.includes('cooldown'))).toBe(true);
    clock.advance(1000);
    sim.gift(A, PERFUME); // viewer cap: 80 - 50 = 30
    expect(p.actions.list()[1]!.effects[0]).toMatchObject({ amount: 30 });
  });
  it('interaction mode can disable a side', () => {
    const { p, sim, events } = setup({ balancing: { allowedSides: ['helpPlayer'] }, rules: [{ id: 'r', name: 'r', side: 'helpMonsters', aggregation: { mode: 'individual' }, action: { effects: [dmg(1)] } }] });
    sim.gift(A, ROSE);
    expect(p.actions.length).toBe(0);
    expect(events.some((e) => e.type === 'limited')).toBe(true);
  });
  it('gift damage never takes the player below playerMinHpFromGifts', async () => {
    const { p, sim, clock } = setup({ balancing: { playerMinHpFromGifts: 1 }, rules: [{ id: 'r', name: 'r', side: 'helpMonsters', aggregation: { mode: 'individual' }, action: { effects: [{ op: 'loseHp', amount: 9999, target: 'player' }] } }] });
    const { content, state } = await inCombat('protect');
    const bridge = new EngineBridge({ content, state, pipeline: p, clock });
    sim.gift(A, ROSE);
    bridge.step();
    expect(bridge.state.player.hp).toBe(1);
  });
});

describe('rules and journal', () => {
  it('rule validation explains mistakes', () => {
    const r = parseRuleSet({ rules: [{ id: 'x', name: 'x', aggregation: { mode: 'threshold' }, action: { effects: [{ op: 'damage', amount: 1, target: 'frontEnemy' }] } }] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.some((i) => i.message.includes('threshold'))).toBe(true);
  });
  it('JSONL journal survives a torn last line', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tcg-'));
    const clock = new FakeClock();
    const j = new JsonlJournal(join(dir, 'pipeline.jsonl'), clock);
    const n = new GiftNormalizer(clock);
    const r = n.push({ common: { msgId: '1' }, user: { userId: 'u', nickname: 'Oreo' }, giftId: '1', gift: { name: 'Rose', diamondCount: 1 } });
    if (r.status !== 'emit') throw new Error('x');
    j.append({ k: 'gift', event: r.event });
    clock.advance(300);
    appendFileSync(j.file, '{"k":"giftSta');
    expect(JsonlJournal.read(j.file)).toHaveLength(1);
  });
  it('display name (nickname) is carried, user id is the key (D8)', () => {
    const { p, sim } = setup({ rules: [{ id: 'r', name: 'r', aggregation: { mode: 'individual' }, action: { effects: [dmg(1)], label: '{user} hits for {amount}' } }] });
    sim.gift(A, ROSE);
    expect(p.actions.list()[0]!.label).toBe('Oreo hits for 1');
    expect(p.actions.list()[0]!.contributors[0]!.userId).toBe('u1');
  });
});

describe('starter project gift rules', () => {
  it('load and behave: perfume buffs the next attack, roses heal as a combo, others become damage', async () => {
    const { readFileSync } = await import('node:fs');
    const raw = JSON.parse(readFileSync(join(import.meta.dirname, '../../../examples/starter-project/live/gift_rules.json'), 'utf8'));
    const parsed = parseRuleSet(raw);
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.issues));
    const run = (rules: Record<string, unknown>) => {
      const { p, sim, clock } = setup(rules);
      sim.gift(A, PERFUME);
      for (let i = 0; i < 5; i++) sim.gift(B, ROSE);
      sim.gift(A, { id: '999', name: 'Doughnut', coinValue: 30 });
      clock.advance(2000);
      return p.actions.list().map((a) => a.ruleId).sort();
    };
    // community goal ships switched off (owner, 2026-12-18); the host can turn it on in the control panel
    expect(run(raw)).toEqual(['coins_to_damage', 'five_roses_heal', 'perfume_power']);
    const on = { ...raw, rules: raw.rules.map((r: { id: string }) => (r.id === 'community_goal' ? { ...r, enabled: true } : r)) };
    expect(run(on)).toEqual(['coins_to_damage', 'community_goal', 'five_roses_heal', 'perfume_power']);
  });
});

describe('recorded real fixtures (from your PC, spikes/.local/recordings)', async () => {
  const { existsSync, readdirSync, readFileSync } = await import('node:fs');
  const dir = join(import.meta.dirname, '../../../spikes/.local/recordings');
  const runs = existsSync(dir) ? readdirSync(dir).filter((d) => existsSync(join(dir, d, 'gifts.raw.jsonl'))) : [];
  it.skipIf(runs.length === 0)('every recording normalizes to the same coin total as the Phase 0 recorder', () => {
    for (const run of runs) {
      const lines = (f: string) => readFileSync(join(dir, run, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
      const raw = lines('gifts.raw.jsonl');
      const expected = existsSync(join(dir, run, 'gifts.normalized.jsonl')) ? lines('gifts.normalized.jsonl').reduce((s: number, e: { totalCoins: number }) => s + e.totalCoins, 0) : null;
      const n = new GiftNormalizer(new FakeClock());
      let total = 0;
      for (const r of raw) { const x = n.push(r); if (x.status === 'emit') total += x.event.totalCoins; }
      // replaying the whole recording again (reconnect) adds nothing
      for (const r of raw) { const x = n.push(r); if (x.status === 'emit') total += x.event.totalCoins; }
      if (expected !== null) expect(total).toBe(expected);
    }
  });
});
