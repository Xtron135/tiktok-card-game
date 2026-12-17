import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import {
  botChoose, generateMap, legalCommands, loadContent, newRun, parseCommand, reduce, replay,
  type Command, type Content, type EngineEvent, type RunState,
} from '../src/index.ts';
import { loadContentFromDir } from '../src/load-dir.ts';
import { Rng, seedRng } from '@tcg/engine-core';
import { mini, miniRaw } from './fixtures.ts';

const STARTER = join(import.meta.dirname, '../../../examples/starter-project');

function apply(content: Content, s: RunState, cmd: Command): { s: RunState; ev: EngineEvent[] } {
  const r = reduce(content, s, cmd);
  if (!r.ok) throw new Error(r.error);
  return { s: r.state, ev: r.events };
}

/** Enter the first (dummy) fight of the mini content. */
function fight(seed = 's1'): { c: Content; s: RunState } {
  const c = mini();
  const s = apply(c, newRun(c, { seed }).state, { type: 'selectNode', nodeId: 'n1' }).s;
  return { c, s };
}
const hand = (s: RunState, id: string) => s.combat!.hand.find((x) => x.id === id)!;
const dummy = (s: RunState) => s.combat!.monsters[0]!;

describe('content', () => {
  it('starter project loads without issues', async () => {
    const r = await loadContentFromDir(STARTER);
    if (!r.ok) console.error(r.error);
    expect(r.ok).toBe(true);
  });
  it('reports unknown references and bad formulas with paths', () => {
    const raw = miniRaw();
    (raw.cards as { effects: unknown[] }[])[0]!.effects.push({ op: 'applyStatus', status: 'nope', stacks: 1, target: 'self' });
    (raw.cards as { effects: unknown[] }[])[1]!.effects.push({ op: 'draw', amount: { formula: 'process.exit()' } });
    const r = loadContent(raw);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.some((i) => i.message.includes("Unknown status 'nope'"))).toBe(true);
      expect(r.error.some((i) => i.path.startsWith('cards.shield'))).toBe(true);
    }
  });
});

describe('combat mechanics', () => {
  it('plays a card: energy, damage, discard', () => {
    let { c, s } = fight();
    const card = hand(s, 'hit');
    ({ s } = apply(c, s, { type: 'playCard', uid: card.uid, target: dummy(s).uid }));
    expect(dummy(s).hp).toBe(90);
    expect(s.player.energy).toBe(2);
    expect(s.combat!.discard.map((x) => x.uid)).toContain(card.uid);
  });

  it('rejects illegal commands without changing state', () => {
    const { c, s } = fight();
    const r = reduce(c, s, { type: 'selectNode', nodeId: 'n2' });
    expect(r.ok).toBe(false);
    expect(r.state).toBe(s);
    const big = s.combat!.hand.find((x) => x.id === 'big');
    if (big) {
      const s2 = structuredClone(s);
      s2.player.energy = 2;
      expect(reduce(c, s2, { type: 'playCard', uid: big.uid }).ok).toBe(false);
    }
  });

  it('never mutates the input state', () => {
    const { c, s } = fight();
    const before = JSON.stringify(s);
    reduce(c, s, { type: 'playCard', uid: hand(s, 'hit').uid });
    reduce(c, s, { type: 'endTurn' });
    expect(JSON.stringify(s)).toBe(before);
  });

  it('applies strength, vulnerable and block; monster follows its sequence', () => {
    let { c, s } = fight();
    s = apply(c, s, { type: 'external', actions: [{ id: 'buff', effects: [
      { op: 'applyStatus', status: 'strength', stacks: 2, target: 'player' },
      { op: 'applyStatus', status: 'vulnerable', stacks: 1, target: 'frontEnemy' },
    ] }] }).s;
    s = apply(c, s, { type: 'playCard', uid: hand(s, 'hit').uid }).s;
    expect(dummy(s).hp).toBe(100 - Math.floor((10 + 2) * 1.5));
    s = apply(c, s, { type: 'playCard', uid: hand(s, 'shield').uid }).s;
    expect(dummy(s).intent).toBe('poke');
    const r = apply(c, s, { type: 'endTurn' });
    s = r.s;
    expect(s.player.hp).toBe(50 - 1); // 6 damage - 5 block
    expect(dummy(s).intent).toBe('wait');
    expect(dummy(s).statuses.vulnerable).toBeUndefined(); // decayed at monster turn end
    expect(s.combat!.turn).toBe(2);
  });

  it('poison ticks at turn start and decays', () => {
    let { c, s } = fight();
    s = apply(c, s, { type: 'external', actions: [{ id: 'p', effects: [{ op: 'applyStatus', status: 'poison', stacks: 4, target: 'frontEnemy' }] }] }).s;
    s = apply(c, s, { type: 'endTurn' }).s;
    expect(dummy(s).hp).toBe(96);
    expect(dummy(s).statuses.poison).toBe(3);
  });

  it('skipMonsterTurns skips all monster actions once, keeps intents, still ticks statuses', () => {
    let { c, s } = fight();
    s = apply(c, s, { type: 'external', actions: [{ id: 'x', effects: [
      { op: 'skipMonsterTurns', turns: 1 }, { op: 'applyStatus', status: 'poison', stacks: 2, target: 'frontEnemy' },
    ] }] }).s;
    const r = apply(c, s, { type: 'endTurn' });
    s = r.s;
    expect(s.player.hp).toBe(50);
    expect(dummy(s).hp).toBe(98);
    expect(dummy(s).intent).toBe('poke');
    expect(r.ev.some((e) => e.type === 'monsterTurnSkipped')).toBe(true);
    s = apply(c, s, { type: 'endTurn' }).s;
    expect(s.player.hp).toBe(44);
  });

  it('injected actions run at combat.beforePlayerAttack and boost the attack (Super Attack style)', () => {
    let { c, s } = fight();
    const r = apply(c, s, { type: 'playCard', uid: hand(s, 'hit').uid, inject: {
      'combat.beforePlayerAttack': [
        { id: 'g1', effects: [{ op: 'modifyNext', scope: 'playerAttack', add: { formula: 'coins / 10' } }], vars: { coins: 50 } },
        { id: 'g2', effects: [{ op: 'skipMonsterTurns', turns: 1 }] },
      ],
      'combat.monsterTurnStart': [{ id: 'g3', effects: [{ op: 'gainGold', amount: 5 }] }],
    } });
    s = r.s;
    expect(dummy(s).hp).toBe(85);
    expect(s.combat!.skipMonsterTurns).toBe(1);
    const results = r.ev.filter((e) => e.type === 'externalResult');
    expect(results).toEqual([
      { type: 'externalResult', actionId: 'g1', status: 'executed', point: 'combat.beforePlayerAttack' },
      { type: 'externalResult', actionId: 'g2', status: 'executed', point: 'combat.beforePlayerAttack' },
      { type: 'externalResult', actionId: 'g3', status: 'notTriggered', point: 'combat.monsterTurnStart' },
    ]);
    // modifier is consumed by that attack
    expect(s.combat!.nextPlayerAttack).toBeNull();
  });

  it('combat-only external actions are invalid outside combat', () => {
    const c = mini();
    const s = newRun(c, { seed: 'x' }).state;
    const r = apply(c, s, { type: 'external', actions: [
      { id: 'a', effects: [{ op: 'damage', amount: 5, target: 'frontEnemy' }] },
      { id: 'b', effects: [{ op: 'gainGold', amount: 7 }] },
    ] });
    expect(r.ev.filter((e) => e.type === 'externalResult').map((e) => (e as { status: string }).status)).toEqual(['invalid', 'executed']);
    expect(r.s.player.gold).toBe(107);
  });

  it('victory gives rewards, then the boss phase switch and gift protection apply', () => {
    let { c, s } = fight();
    s = apply(c, s, { type: 'external', actions: [{ id: 'k', effects: [{ op: 'kill', target: 'frontEnemy' }] }] }).s;
    expect(s.phase).toBe('reward');
    expect(s.player.gold).toBe(110);
    s = apply(c, s, { type: 'proceed' }).s;
    s = apply(c, s, { type: 'selectNode', nodeId: 'n2' }).s;
    const boss = () => s.combat!.monsters[0]!;
    // gift damage: 50% resistance, max 20 per turn, execute refused
    s = apply(c, s, { type: 'external', actions: [
      { id: 'd', effects: [{ op: 'damage', amount: 30, target: 'boss' }] },
      { id: 'd2', effects: [{ op: 'damage', amount: 30, target: 'boss' }] },
      { id: 'e', effects: [{ op: 'kill', target: 'boss' }] },
    ] }).s;
    expect(boss().hp).toBe(80);
    // player damage drops it below 50% → phase 2 with block and new intent
    s = structuredClone(s);
    boss().hp = 55;
    const h = s.combat!.hand.find((x) => x.id === 'hit' || x.id === 'big')!;
    s.player.energy = 3;
    s = apply(c, s, { type: 'playCard', uid: h.uid }).s;
    expect(boss().phase).toBe(1);
    expect(boss().intent).toBe('smash');
  });
});

describe('map', () => {
  it('generated maps connect every start to the boss and respect rules', async () => {
    const r = await loadContentFromDir(STARTER);
    if (!r.ok) throw new Error('content');
    const act = r.value.dungeon.acts[0]!;
    for (let seed = 0; seed < 30; seed++) {
      const map = generateMap(act, new Rng(seedRng(seed)));
      const nodes = Object.values(map.nodes);
      expect(map.startIds.length).toBeGreaterThanOrEqual(2);
      for (const n of nodes) {
        if (n.row === 0) expect(n.room).toBe('monster');
        if (n.id !== map.bossId) expect(n.next.length).toBeGreaterThan(0);
        for (const nx of n.next) {
          const child = map.nodes[nx]!;
          expect(child.row).toBe(n.row + 1);
          if (['elite', 'shop', 'rest'].includes(n.room)) expect(child.room).not.toBe(n.room);
        }
        if (n.room === 'elite' && act.map.kind === 'generated') expect(n.row).toBeGreaterThanOrEqual(act.map.rules.eliteMinRow);
      }
      expect(nodes.filter((n) => n.row === 6).every((n) => n.room === 'treasure')).toBe(true);
    }
  });
});

describe('full runs', () => {
  it('bot runs always end in victory or defeat, and replay is deterministic', async () => {
    const r = await loadContentFromDir(STARTER);
    if (!r.ok) throw new Error('content');
    const c = r.value;
    for (const seed of ['a', 'b', 'c', 'd', 'e']) {
      let s = newRun(c, { seed }).state;
      const journal: Command[] = [];
      for (let i = 0; i < 5000 && s.phase !== 'victory' && s.phase !== 'defeat'; i++) {
        const cmd = botChoose(c, s, 'bot')!;
        expect(cmd).not.toBeNull();
        journal.push(cmd);
        s = apply(c, s, cmd).s;
      }
      expect(['victory', 'defeat']).toContain(s.phase);
      const re = replay(c, { seed }, journal);
      expect(JSON.stringify(re.state)).toBe(JSON.stringify(s));
      // a JSON round trip of the state resumes identically
      expect(JSON.parse(JSON.stringify(s))).toEqual(s);
    }
  });

  it('legalCommands only lists accepted commands', async () => {
    const r = await loadContentFromDir(STARTER);
    if (!r.ok) throw new Error('content');
    const c = r.value;
    let s = newRun(c, { seed: 'legal' }).state;
    for (let i = 0; i < 60; i++) {
      const cmds = legalCommands(c, s);
      expect(cmds.length).toBeGreaterThan(0);
      for (const cmd of cmds) expect(reduce(c, s, cmd).ok).toBe(true);
      s = apply(c, s, cmds[0]!).s;
      if (s.phase === 'defeat' || s.phase === 'victory') break;
    }
  });
});

describe('commands', () => {
  it('parseCommand validates untrusted input', () => {
    expect(parseCommand({ type: 'endTurn' }).ok).toBe(true);
    expect(parseCommand({ type: 'playCard', uid: 'x' }).ok).toBe(false);
    expect(parseCommand({ type: 'nuke' }).ok).toBe(false);
    expect(parseCommand({ type: 'external', actions: [{ id: 'a', effects: [{ op: 'eval', code: '1' }] }] }).ok).toBe(false);
  });
});
