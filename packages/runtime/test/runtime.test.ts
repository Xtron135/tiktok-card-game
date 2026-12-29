import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { FakeClock, SystemClock } from '@tcg/shared';
import { loadContentFromDir } from '@tcg/mode-roguelike/node';
import { botChoose, legalCommands, type Content } from '@tcg/mode-roguelike';
import { parseRuleSet, type RuleSet } from '@tcg/gift-pipeline';
import { LiveSession, buildGameView, intentSummary, startServer, type GameView, type QueueView, type FxBatch, VisualFile, THEMES, type VisualView } from '../src/index.ts';
import { buildIsStale } from '../src/live-project.ts';

const project = join(import.meta.dirname, '../../../examples/starter-project');
let cache: { content: Content; rules: RuleSet } | null = null;
async function load() {
  if (cache) return cache;
  const c = await loadContentFromDir(project);
  if (!c.ok) throw new Error(JSON.stringify(c.error));
  const r = parseRuleSet(JSON.parse(readFileSync(join(project, 'live', 'gift_rules.json'), 'utf8')));
  if (!r.ok) throw new Error(JSON.stringify(r.issues));
  cache = { content: c.value, rules: r.value };
  return cache;
}

async function session(seed = 'view-test') {
  const { content, rules } = await load();
  return new LiveSession({ content, rules, clock: new FakeClock(0), seed, stepMs: 0 });
}

function toCombat(s: LiveSession): GameView {
  for (let i = 0; i < 5; i++) {
    const v = buildGameView(s.content, s.bridge.state);
    if (v.phase === 'combat') return v;
    const node = v.map.nodes.find((n) => n.state === 'available' && n.room === 'monster') ?? v.map.nodes.find((n) => n.state === 'available');
    expect(s.hostCommand({ type: 'selectNode', nodeId: node!.id }).ok).toBe(true);
  }
  throw new Error('no combat');
}

describe('game view', () => {
  it('Rose + Finger Heart gives +10 block right away, visible during your turn', async () => {
    const s = await session('block-now');
    toCombat(s);
    const v = { id: '7001', nickname: 'Oreo' };
    s.handle('sim.gift', { viewer: v, gift: { id: 'g-rose', name: 'Rose', coinValue: 1 }, qty: 1 });
    s.handle('sim.gift', { viewer: v, gift: { id: 'g-heart', name: 'Finger Heart', coinValue: 5 }, qty: 1 });
    for (let i = 0; i < 20; i++) { (s.clock as FakeClock).advance(700); s.step(); }
    const g = buildGameView(s.content, s.bridge.state);
    expect(g.phase).toBe('combat');
    expect(g.player.block).toBeGreaterThanOrEqual(10);
  });

  it('gift damage held for the next attack is totalled, and gone once the attack is played', async () => {
    const s = await session('pending-dmg');
    const pending = () => (s.view('queues.actions') as QueueView).pendingDamage;
    const send = (nickname: string, id: string, name: string, coinValue: number) => {
      s.handle('sim.gift', { viewer: { id: nickname, nickname }, gift: { id, name, coinValue }, qty: 1 });
      for (let i = 0; i < 12; i++) { (s.clock as FakeClock).advance(700); s.step(); }
    };
    const v = toCombat(s);
    expect(pending()).toBe(0);
    send('Oreo', 'g-hat', 'Hat and Mustache', 2); // right away: never shown as pending
    expect(pending()).toBe(0);
    send('Oreo', 'g-perfume', 'Perfume', 20);
    expect(pending()).toBe(20);
    send('Bob', 'g-perfume', 'Perfume', 20);
    send('Bob', 'g-lion', 'Lion', 29999); // execute: no damage number
    expect(pending()).toBe(40);
    // nobody attacks for 90 s: the bonus moves from the queue into the engine, the total must not change
    for (let i = 0; i < 150; i++) { (s.clock as FakeClock).advance(700); s.step(); }
    expect((s.view('queues.actions') as QueueView).actions.length).toBe(0);
    expect(s.bridge.state.combat!.nextPlayerAttack!.add).toBe(40);
    expect(pending()).toBe(40);
    const atk = buildGameView(s.content, s.bridge.state).combat!.hand.find((c) => c.playable && c.type === 'attack' && c.target === 'singleEnemy')!;
    expect(v.phase).toBe('combat');
    expect(s.hostCommand({ type: 'playCard', uid: atk.uid, target: atk.targets[0]! }).ok).toBe(true);
    expect(pending()).toBe(0);
  });

  it('FX feed: card play, hits, monster turn and gift actions with viewer names', async () => {
    const s = await session('fx-test');
    const v0 = toCombat(s);
    const fxOf = () => (s.view('game.fx') as FxBatch[]);
    expect(fxOf().some((b) => b.fx.some((f) => f.t === 'combat'))).toBe(true);
    const atk = v0.combat!.hand.find((c) => c.playable && c.target === 'singleEnemy')!;
    expect(s.hostCommand({ type: 'playCard', uid: atk.uid, target: atk.targets[0]! }).ok).toBe(true);
    const last = fxOf().at(-1)!;
    expect(last.source).toBe('host');
    expect(last.fx[0]).toMatchObject({ t: 'card', name: atk.name, attack: true });
    const hits = last.fx.filter((f) => f.t === 'hit' && f.target === atk.targets[0]);
    expect(hits.length).toBeGreaterThan(0);
    const mon = s.bridge.state.combat!.monsters.find((m) => m.uid === atk.targets[0])!;
    expect((hits.at(-1) as { hpAfter?: number }).hpAfter).toBe(mon.hp);
    expect(s.hostCommand({ type: 'endTurn' }).ok).toBe(true);
    const turn = fxOf().at(-1)!.fx;
    expect(turn.some((f) => f.t === 'act')).toBe(true);
    expect(turn.some((f) => f.t === 'turn' && f.side === 'player')).toBe(true);
    const ph = turn.filter((f) => f.t === 'hit' && f.target === 'player');
    if (ph.length) expect((ph.at(-1) as { hpAfter?: number }).hpAfter).toBe(s.bridge.state.player.hp);
    s.handle('sim.gift', { viewer: { id: '7001', nickname: 'Oreo' }, gift: { id: 'g-rose', name: 'Rose', coinValue: 1 }, qty: 3 });
    for (let i = 0; i < 20; i++) { (s.clock as FakeClock).advance(700); s.step(); }
    const gifts = fxOf().filter((b) => b.source === 'gift');
    expect(gifts.length).toBeGreaterThan(0);
    const g = gifts.at(-1)!.fx;
    expect(g[0]).toMatchObject({ t: 'gift', who: ['Oreo'] });
    expect(g.some((f) => f.t === 'hit' && f.gift)).toBe(true);
  });

  it('look & sound settings: patch, theme resolve, save + reload, bad values refused', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tcg-vis-'));
    const file = new VisualFile(dir);
    expect(file.load().quality).toBe('normal');
    const { content, rules } = await load();
    const s = new LiveSession({ content, rules, clock: new FakeClock(0), seed: 'v', stepMs: 0, visual: file });
    expect(s.handle('visual.set', { patch: { quality: 'high', sfx: { volume: 30 }, theme: { preset: 'senja', colors: { accent: '#112233' } } } }).ok).toBe(true);
    let v = s.view('settings.visual') as VisualView;
    expect(v.settings.sfx).toMatchObject({ volume: 30, enabled: true });
    expect(v.theme.colors.accent).toBe('#112233');
    expect(v.theme.colors.bg).toBe(THEMES.find((t) => t.id === 'senja')!.colors.bg);
    expect(s.handle('visual.set', { patch: { overlays: { 'gift-alert': { anchor: 'bottom', scale: 120 } } } }).ok).toBe(true);
    expect(s.handle('visual.set', { patch: { overlays: { 'gift-alert': { scale: 999 } } } }).ok).toBe(false);
    expect(s.handle('visual.set', { patch: { theme: { colors: { bg: 'red' } } } }).ok).toBe(false);
    // saves are async: wait until the file shows them (fixed sleeps were flaky under a busy full-suite run)
    const settle = async (ok: () => boolean) => { for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 20)); };
    await settle(() => new VisualFile(dir).load().overlays['gift-alert']?.scale === 120);
    const back = new VisualFile(dir).load();
    expect(back.quality).toBe('high');
    expect(back.overlays['gift-alert']).toMatchObject({ anchor: 'bottom', scale: 120, holdSec: 4 });
    expect(s.handle('visual.reset', { part: 'overlays' }).ok).toBe(true);
    v = s.view('settings.visual') as VisualView;
    expect(v.settings.overlays).toEqual({});
    expect(v.settings.quality).toBe('high');
    await settle(() => Object.keys(new VisualFile(dir).load().overlays).length === 0);
    await new Promise((r) => setTimeout(r, 50));
    writeFileSync(file.file, '{broken');
    expect(new VisualFile(dir).load().quality).toBe('normal');
  });

  it('build is stale when project files are newer than the latest build', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tcg-stale-'));
    expect(buildIsStale(dir)).toBe(true); // no build yet
    mkdirSync(join(dir, '.build'), { recursive: true });
    mkdirSync(join(dir, 'live'), { recursive: true });
    writeFileSync(join(dir, 'live', 'gift_rules.json'), '{}');
    writeFileSync(join(dir, '.build', 'latest.json'), JSON.stringify({ buildId: 'x', createdAt: new Date(Date.now() + 60_000).toISOString() }));
    expect(buildIsStale(dir)).toBe(false);
    writeFileSync(join(dir, '.build', 'latest.json'), JSON.stringify({ buildId: 'x', createdAt: new Date(Date.now() - 60_000).toISOString() }));
    expect(buildIsStale(dir)).toBe(true);
  });

  it('map view marks available start nodes', async () => {
    const s = await session();
    const v = buildGameView(s.content, s.bridge.state);
    expect(v.phase).toBe('map');
    expect(v.map.nodes.some((n) => n.state === 'available')).toBe(true);
    expect(v.player.hp).toBeGreaterThan(0);
    expect(v.deck.length).toBe(v.player.deckSize);
  });

  it('combat view: hand with playable flags + targets, monsters with intents and HP', async () => {
    const s = await session();
    const v = toCombat(s);
    const c = v.combat!;
    expect(c.hand.length).toBeGreaterThan(0);
    expect(c.monsters.every((m) => m.hp > 0 && m.maxHp >= m.hp && m.name.length > 0)).toBe(true);
    expect(c.monsters.some((m) => m.intent !== null)).toBe(true);
    const legal = legalCommands(s.content, s.bridge.state);
    for (const card of c.hand) {
      expect(card.playable).toBe(legal.some((x) => x.type === 'playCard' && x.uid === card.uid));
      if (card.target === 'singleEnemy' && card.playable) expect(card.targets.length).toBeGreaterThan(0);
    }
    expect(c.canEndTurn).toBe(true);
  });

  it('playing a targeted card through the session changes monster HP and logs it', async () => {
    const s = await session();
    const v = toCombat(s);
    const atk = v.combat!.hand.find((h) => h.playable && h.target === 'singleEnemy')!;
    const target = atk.targets[0]!;
    const before = v.combat!.monsters.find((m) => m.uid === target)!;
    expect(s.handle('game.command', { cmd: { type: 'playCard', uid: atk.uid, target } })).toEqual({ ok: true });
    const after = buildGameView(s.content, s.bridge.state).combat!.monsters.find((m) => m.uid === target)!;
    expect(after.hp + after.block).toBeLessThan(before.hp + before.block);
    expect((s.view('game.log') as { text: string }[]).some((l) => l.text.startsWith('Played'))).toBe(true);
  });

  it('illegal commands are refused with a reason and do not change state', async () => {
    const s = await session();
    const st = s.bridge.state;
    const r = s.handle('game.command', { cmd: { type: 'endTurn' } });
    expect(r.ok).toBe(false);
    expect(s.bridge.state).toBe(st);
    expect(s.handle('nope', {}).ok).toBe(false);
    expect(s.handle('game.command', { cmd: { type: 'playCard' } }).ok).toBe(false);
  });

  it('a whole run can be played through the session (bot drives the same commands the UI sends)', async () => {
    const s = await session('ui-full-run');
    for (let i = 0; i < 3000; i++) {
      const v = buildGameView(s.content, s.bridge.state);
      if (v.result) break;
      const cmd = botChoose(s.content, s.bridge.state);
      expect(cmd).not.toBeNull();
      expect(s.hostCommand(cmd!).ok).toBe(true);
    }
    expect(buildGameView(s.content, s.bridge.state).result).not.toBeNull();
    expect(s.handle('game.newRun', { difficulty: 'hard' })).toEqual({ ok: true });
    const v = buildGameView(s.content, s.bridge.state);
    expect(v.phase).toBe('map');
    expect(v.difficulty).toBe('hard');
    expect(s.handle('game.newRun', { difficulty: 'impossible' }).ok).toBe(false);
  });

  it('new run with the second character shows its Ammo and ammo-cost cards', async () => {
    const s = await session('lanun');
    expect(s.handle('game.newRun', { character: 'lanun' })).toEqual({ ok: true });
    const v = toCombat(s);
    expect(v.player.characterId).toBe('lanun');
    expect(v.player.attributes).toEqual([{ id: 'ammo', name: 'Ammo', value: 3, max: 3 }]);
    expect(v.deck.some((c) => c.extraCosts.some((x) => x.name === 'Ammo'))).toBe(true);
    expect(s.handle('game.newRun', { character: 'nobody' }).ok).toBe(false);
  });

  it('intent summary classifies attacks / blocks / debuffs', () => {
    expect(intentSummary([{ op: 'damage', amount: 6, hits: 2, target: 'player' } as never])).toEqual({ kind: 'attack', damage: 6, hits: 2 });
    expect(intentSummary([{ op: 'gainBlock', amount: 5, target: 'self' } as never]).kind).toBe('defend');
    expect(intentSummary([{ op: 'damage', amount: 3, target: 'player' } as never, { op: 'applyStatus', status: 'weak', stacks: 1, target: 'player' } as never]).kind).toBe('attackDebuff');
  });
});

describe('server', () => {
  it('serves game.html, pushes snapshots over WS, runs commands', async () => {
    const { content, rules } = await load();
    const dir = mkdtempSync(join(tmpdir(), 'tcg-static-'));
    writeFileSync(join(dir, 'game.html'), '<!doctype html><p>game</p>');
    const s = new LiveSession({ content, rules, clock: new SystemClock(), seed: 'srv', stepMs: 0 });
    const srv = await startServer({ session: s, staticDir: dir, port: 0 });
    try {
      const page = await fetch(`${srv.url}/game.html`);
      expect(page.status).toBe(200);
      expect(page.headers.get('content-type')).toContain('text/html');
      expect((await fetch(`${srv.url}/../secret.txt`)).status).toBe(404);
      expect((await fetch(`${srv.url}/nope.html`)).status).toBe(404);

      const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ws`);
      const inbox: any[] = [];
      const waitFor = (pred: (m: any) => boolean) => new Promise<any>((ok, fail) => {
        const t = setTimeout(() => fail(new Error('timeout')), 3000);
        const check = () => { const m = inbox.find(pred); if (m) { clearTimeout(t); ok(m); } else setTimeout(check, 10); };
        check();
      });
      ws.on('message', (d) => inbox.push(JSON.parse(String(d))));
      await new Promise((ok) => ws.once('open', ok));
      await waitFor((m) => m.t === 'hello');
      ws.send(JSON.stringify({ v: 1, t: 'subscribe', topics: ['game.state'] }));
      const snap = await waitFor((m) => m.t === 'snapshot' && m.topic === 'game.state');
      const node = (snap.data as GameView).map.nodes.find((n) => n.state === 'available')!;
      inbox.length = 0;
      ws.send(JSON.stringify({ v: 1, t: 'command', id: 'x1', name: 'game.command', args: { cmd: { type: 'selectNode', nodeId: node.id } } }));
      expect((await waitFor((m) => m.t === 'commandResult' && m.id === 'x1')).ok).toBe(true);
      const next = await waitFor((m) => m.t === 'snapshot' && m.topic === 'game.state');
      expect((next.data as GameView).phase).not.toBe('map');
      ws.send('garbage');
      ws.send(JSON.stringify({ v: 1, t: 'command', id: 'x2', name: 'game.command', args: { cmd: { type: 'selectNode', nodeId: 'nope' } } }));
      const bad = await waitFor((m) => m.t === 'commandResult' && m.id === 'x2');
      expect(bad.ok).toBe(false);
      expect(typeof bad.error).toBe('string');
      ws.close();

      const evil = new WebSocket(`ws://127.0.0.1:${srv.port}/ws`, { origin: 'https://evil.example' });
      await expect(new Promise((ok, fail) => { evil.once('open', () => ok('open')); evil.once('error', fail); })).rejects.toBeTruthy();
    } finally {
      s.stop();
      await srv.close();
    }
  });
});
