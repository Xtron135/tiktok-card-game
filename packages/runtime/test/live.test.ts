import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeClock } from '@tcg/shared';
import { loadContentFromDir } from '@tcg/mode-roguelike/node';
import { parseRuleSet } from '@tcg/gift-pipeline';
import type { GiftEvent } from '@tcg/schema';
import {
  Board, Leaderboards, LiveSession, LiveError, TikTokSource, guard, localDay, normalizeUsername, parseCsv, parseLedgerCsv,
  type BoardScope, type DriverFactory, type LeaderboardPersistence, type LiveLinkHandlers, type RoomProbe,
} from '../src/index.ts';
import { LeaderboardFiles } from '../src/leaderboard-fs.ts';
import { SettingsStore } from '../src/settings.ts';
import { GiftIconFile, emptyGiftIcons, type GiftIconData } from '../src/gift-icons.ts';

const settle = () => new Promise((r) => setImmediate(r));
let n = 0;
function gift(user: string, nick: string, coins: number, qty = 1, opts: { sim?: boolean; at?: string } = {}): GiftEvent {
  n++;
  return {
    eventId: opts.sim ? `msg:sim-${n}` : `msg:real-${n}`, seq: n, source: 'tiktok-live-connector', receivedAt: n, wallClock: opts.at ?? '2026-12-18T10:00:00.000Z',
    user: { id: user, uniqueId: `${nick.toLowerCase()}_h`, nickname: nick }, gift: { id: 'g', name: 'Rose', coinValue: coins, streakable: false },
    quantity: qty, totalCoins: coins * qty,
  };
}

describe('leaderboards', () => {
  it('ranks by coins, keys by user id, shows latest nickname; simulator gifts stay on the session board', () => {
    const lb = new Leaderboards({ sessionId: 's1', now: () => new Date('2026-12-18T10:00:00Z') });
    lb.addGift(gift('1', 'Oreo', 5));
    lb.addGift(gift('2', 'Bob', 30));
    lb.addGift(gift('1', 'Oreo2', 20, 2, { at: '2026-12-18T10:05:00.000Z' }));
    expect(lb.addGift(gift('3', 'Sim', 999, 1, { sim: true }))).toEqual(['session']);
    const s = lb.view('session');
    expect(s.top.map((r) => [r.name, r.coins])).toEqual([['Sim', 999], ['Oreo2', 45], ['Bob', 30]]);
    expect(lb.view('alltime').top.map((r) => r.userId)).toEqual(['1', '2']);
    expect(lb.view('daily').total).toBe(75);
  });

  it('ignores the same event twice', () => {
    const lb = new Leaderboards({ sessionId: 's', now: () => new Date() });
    const g = gift('1', 'A', 10);
    lb.addGift(g); expect(lb.addGift(g)).toEqual([]);
    expect(lb.view('session').total).toBe(10);
  });

  it('CSV: BOM, quoting, formula-injection guard, round trip', () => {
    const b = new Board();
    const lb = new Leaderboards({ sessionId: 's', now: () => new Date() });
    lb.addGift(gift('9', '=HYPERLINK("x")', 3));
    lb.addGift(gift('8', 'Comma, "Quote"', 4));
    const csv = lb.alltime.toCsv();
    expect(csv.startsWith('\uFEFFrank,user_id')).toBe(true);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).toContain('"Comma, ""Quote"""');
    expect(guard('@x')).toBe("'@x");
    const back = Board.fromCsv(csv).board;
    expect(back.rows.get('9')!.nickname).toBe('=HYPERLINK("x")');
    expect(back.rows.get('8')!.totalCoins).toBe(4);
    expect(b.rows.size).toBe(0);
    expect(parseCsv('a,"b\r\nc"\r\n1,2')).toEqual([['a', 'b\r\nc'], ['1', '2']]);
  });

  it('daily board rolls over at local midnight', () => {
    let now = new Date(2026, 11, 18, 23, 59);
    const lb = new Leaderboards({ sessionId: 's', now: () => now });
    lb.addGift(gift('1', 'A', 10));
    now = new Date(2026, 11, 19, 0, 1);
    lb.addGift(gift('2', 'B', 7));
    expect(lb.day).toBe(localDay(now));
    expect(lb.view('daily').top.map((r) => r.userId)).toEqual(['2']);
    expect(lb.view('alltime').total).toBe(17);
  });

  it('flush failure (file open in Excel) keeps data, warns, and retries next flush', async () => {
    let fail = true;
    const written: [BoardScope, string][] = [];
    const ledger: string[] = [];
    const p: LeaderboardPersistence = {
      appendLedger: (rows) => { for (const r of rows) ledger.push(r.eventId); },
      writeBoard: async (scope, key) => { if (fail && scope === 'alltime') throw new Error('EBUSY'); written.push([scope, key]); },
    };
    const lb = new Leaderboards({ sessionId: 'sx', now: () => new Date(), persistence: p });
    lb.addGift(gift('1', 'A', 10));
    await lb.flush();
    expect(ledger.length).toBe(1);
    expect(lb.warning).toMatch(/EBUSY/);
    expect(lb.dirty).toBe(true);
    fail = false;
    await lb.flush();
    expect(lb.warning).toBeNull();
    expect(written.some(([s]) => s === 'alltime')).toBe(true);
  });

  it('files: ledger + boards on disk, reload, rebuild with dedupe', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lb-'));
    const now = new Date();
    const f1 = new LeaderboardFiles(dir, 'sessA');
    const lb = new Leaderboards({ sessionId: 'sessA', now: () => now, persistence: f1 });
    lb.addGift(gift('1', 'Oreo', 10, 1, { at: now.toISOString() }));
    lb.addGift(gift('2', 'Bob', 5, 1, { at: now.toISOString() }));
    await lb.flush();
    expect(existsSync(join(dir, 'leaderboards', 'alltime.csv'))).toBe(true);
    expect(existsSync(join(dir, 'leaderboards', 'daily', `${localDay(now)}.csv`))).toBe(true);
    expect(existsSync(join(dir, 'leaderboards', 'sessions', 'sessA.csv'))).toBe(true);
    const ledger = parseLedgerCsv(readFileSync(f1.ledgerFile, 'utf8'));
    expect(ledger.map((r) => r.nickname)).toEqual(['Oreo', 'Bob']);
    // second session starts from saved boards
    const f2 = new LeaderboardFiles(dir, 'sessB');
    const loaded = f2.load(now);
    expect(loaded.alltime.rows.get('1')!.totalCoins).toBe(10);
    const lb2 = new Leaderboards({ sessionId: 'sessB', now: () => now, persistence: f2, alltime: loaded.alltime, daily: loaded.daily });
    lb2.addGift(gift('1', 'Oreo', 4, 1, { at: now.toISOString() }));
    await lb2.flush();
    expect(lb2.view('alltime').top[0]!.coins).toBe(14);
    expect(lb2.view('session').total).toBe(4);
    // rebuild from all ledgers (ledger of A appears once even if read twice)
    const rows = f2.readAllLedgers();
    const r = lb2.rebuild([...rows, ...rows]);
    expect(r).toEqual({ rows: 3, duplicates: 3 });
    expect(lb2.view('alltime').total).toBe(19);
  });
});

// ---------- TikTok source with a fake connector ----------

type FakeOpts = { probes: (RoomProbe | Error)[]; opens: (true | Error)[] };
function fakeDriver(o: FakeOpts) {
  const log: string[] = [];
  let handlers: LiveLinkHandlers | null = null;
  let opened = 0;
  const factory: DriverFactory = (user, key) => {
    log.push(`factory:${user}:${key ?? '-'}`);
    return {
      probeRoom: async () => { const p = o.probes.length > 1 ? o.probes.shift()! : o.probes[0]!; if (p instanceof Error) throw p; log.push(`probe:${p.roomId}:${p.status}`); return p; },
      open: async (roomId, h) => {
        const r = o.opens.length > 1 ? o.opens.shift()! : o.opens[0]!;
        opened++;
        if (r instanceof Error) { log.push(`open-fail:${roomId}`); throw r; }
        log.push(`open:${roomId}`); handlers = h;
        return { close: async () => { log.push(`close:${roomId}`); } };
      },
    };
  };
  return { factory, log, h: () => handlers!, opened: () => opened };
}

describe('TikTok source', () => {
  it('validates usernames (handle, @handle, profile URL)', () => {
    expect(normalizeUsername('@oreo.fan')).toBe('oreo.fan');
    expect(normalizeUsername('https://www.tiktok.com/@abc_1/live')).toBe('abc_1');
    expect(normalizeUsername('bad name!')).toBe('');
  });

  it('waits while offline / not live, connects when the room goes live, forwards gifts', async () => {
    const clock = new FakeClock(0);
    const d = fakeDriver({ probes: [new LiveError('OFFLINE', 'offline'), { roomId: 'R1', status: 1 }, { roomId: 'R2', status: 2 }], opens: [true] });
    const got: unknown[] = [];
    const src = new TikTokSource({ clock, factory: d.factory, sink: (raw) => { got.push(raw); return { status: 'emit', event: { totalCoins: 5 } }; } });
    expect(src.start('@host', 'KEY').ok).toBe(true);
    await settle();
    expect(src.view().state).toBe('waiting');
    clock.advance(15_000); await settle();
    expect(src.view().message).toMatch(/not live yet/);
    clock.advance(10_000); await settle();
    expect(src.view().state).toBe('connected');
    expect(src.view().roomId).toBe('R2');
    d.h().gift({ giftId: '1' });
    d.h().viewers(42);
    expect(got.length).toBe(1);
    expect(src.view()).toMatchObject({ gifts: 1, coins: 5, viewers: 42, keySet: true });
    expect(d.log[0]).toBe('factory:host:KEY');
  });

  it('follows a room change (Go Live after connecting) with a fresh connection', async () => {
    const clock = new FakeClock(0);
    const probes: RoomProbe[] = [{ roomId: 'A', status: 2 }];
    const d = fakeDriver({ probes, opens: [true] });
    const src = new TikTokSource({ clock, factory: d.factory, sink: () => null, watchMs: 30_000 });
    src.start('host'); await settle();
    expect(src.view().roomId).toBe('A');
    probes[0] = { roomId: 'B', status: 2 };
    clock.advance(30_000); await settle(); await settle();
    expect(src.view().roomId).toBe('B');
    expect(d.log).toContain('close:A');
    expect(d.log).toContain('open:B');
  });

  it('DEVICE_BLOCKED retries quickly with a new instance; disconnect reconnects with backoff; stop ends it', async () => {
    const clock = new FakeClock(0);
    const d = fakeDriver({ probes: [{ roomId: 'R', status: 2 }], opens: [new LiveError('DEVICE_BLOCKED', 'DEVICE_BLOCKED'), true] });
    const src = new TikTokSource({ clock, factory: d.factory, sink: () => null });
    src.start('host'); await settle();
    expect(src.view().state).toBe('retrying');
    clock.advance(3_000); await settle();
    expect(src.view().state).toBe('connected');
    expect(d.opened()).toBe(2);
    d.h().disconnected('network');
    expect(src.view().state).toBe('retrying');
    clock.advance(10_000); await settle();
    expect(src.view().state).toBe('connected');
    await src.stop();
    expect(src.view().state).toBe('off');
    expect(clock.pending).toBe(0);
  });
});

// ---------- session integration ----------

describe('live session (Phase 5)', () => {
  const project = join(import.meta.dirname, '../../../examples/starter-project');
  async function make(extra: Partial<ConstructorParameters<typeof LiveSession>[0]> = {}) {
    const c = await loadContentFromDir(project);
    if (!c.ok) throw new Error('content');
    const r = parseRuleSet(JSON.parse(readFileSync(join(project, 'live', 'gift_rules.json'), 'utf8')));
    if (!r.ok) throw new Error('rules');
    const clock = new FakeClock(0);
    return { clock, s: new LiveSession({ content: c.value, rules: r.value, clock, seed: 'p5', stepMs: 0, ...extra }) };
  }

  it('simulated gifts reach the session leaderboard and gift alerts with display names', async () => {
    const { s, clock } = await make();
    expect(s.handle('sim.gift', { viewer: { id: '7001', nickname: 'Oreo' }, gift: { id: 'g-rose', name: 'Rose', coinValue: 1, streakable: true }, qty: 5 }).ok).toBe(true);
    clock.advance(50);
    const lb = s.view('leaderboard.session') as { top: { name: string; coins: number }[] };
    expect(lb.top[0]).toMatchObject({ name: 'Oreo', coins: 5 });
    expect((s.view('leaderboard.alltime') as { total: number }).total).toBe(0);
    const alerts = s.view('alerts.gift') as { name: string; qty: number; simulated: boolean }[];
    expect(alerts.at(-1)).toMatchObject({ name: 'Oreo', qty: 5, simulated: true });
    expect(s.handle('leaderboard.resetSession', {}).ok).toBe(true);
    expect((s.view('leaderboard.session') as { total: number }).total).toBe(0);
  });

  it('tiktok.connect uses the saved username/key and remembers new ones; real gifts hit all boards', async () => {
    const d = fakeDriver({ probes: [{ roomId: 'R9', status: 2 }], opens: [true] });
    const saved: { username: string; eulerKey: string | undefined }[] = [];
    const settings = {
      peek: () => ({ username: 'saved_host', keySet: true }),
      load: async () => ({ username: 'saved_host', eulerKey: 'SECRET' }),
      save: async (username: string, eulerKey: string | undefined) => { saved.push({ username, eulerKey }); },
    };
    const { s, clock } = await make({ tiktokDriver: d.factory, tiktokSettings: settings });
    expect(s.handle('tiktok.connect', {}).ok).toBe(true);
    await settle(); await settle();
    expect(d.log[0]).toBe('factory:saved_host:SECRET');
    const view = s.view('connection.tiktok') as { state: string; savedUsername: string; available: boolean };
    expect(view).toMatchObject({ state: 'connected', savedUsername: 'saved_host', available: true });
    d.h().gift({ common: { msgId: 'm1' }, user: { userId: '55', uniqueId: 'real_fan', nickname: 'Real Fan' }, giftId: '5655', repeatCount: 1, repeatEnd: 1, gift: { id: '5655', name: 'Rose', diamondCount: 1, type: 0 } });
    clock.advance(50);
    expect((s.view('leaderboard.alltime') as { top: { name: string }[] }).top[0]!.name).toBe('Real Fan');
    expect(s.handle('tiktok.connect', { username: '@other.host', eulerKey: '' }).ok).toBe(true);
    await settle(); await settle();
    expect(saved.at(-1)).toEqual({ username: 'other.host', eulerKey: '' });
    expect(s.handle('tiktok.disconnect', {}).ok).toBe(true);
    await settle();
    expect((s.view('connection.tiktok') as { state: string }).state).toBe('off');
  });

  it('rebuild needs ledgers; health lists overlays (.html only)', async () => {
    const { s } = await make();
    expect(s.handle('leaderboard.rebuild', {}).ok).toBe(false);
    const h = s.view('runtime.health') as { overlays: { path: string }[] };
    expect(h.overlays.length).toBeGreaterThanOrEqual(6);
    expect(h.overlays.every((o) => /^\/overlay\/[a-z-]+\.html$/.test(o.path))).toBe(true);
  });

  it('gift rules view: plain text, gift routes, community goal off by default, switches saved + kept', async () => {
    const saves: Record<string, boolean>[] = [];
    const port = { load: () => ({}), save: async (sw: Record<string, boolean>) => { saves.push(sw); } };
    const { s, clock } = await make({ ruleSwitches: port });
    type RV = { rules: { id: string; enabled: boolean; when: string; does: string }[]; routes: { gift: string; rules: string[] }[]; otherGifts: string };
    let v = s.view('rules.gift') as RV;
    expect(v.rules.find((r) => r.id === 'community_goal')!.enabled).toBe(false);
    expect(v.rules.find((r) => r.id === 'five_roses_heal')!.when).toMatch(/5× Rose within 10 s/);
    expect(v.rules.find((r) => r.id === 'coins_to_damage')!.does).toMatch(/limit 1 to 40/);
    expect(v.routes.find((r) => r.gift === 'Doughnut')!.rules).toEqual([v.otherGifts]);
    expect(v.routes.find((r) => r.gift === 'Rose')!.rules.length).toBeGreaterThanOrEqual(2);
    // a community goal gift no longer fires; turning it on makes 30 coins = 8 damage to all
    s.handle('superAttack.threshold', { value: 3 });
    expect(s.handle('rules.setEnabled', { id: 'community_goal', value: true }).ok).toBe(true);
    expect(saves.at(-1)).toEqual({ community_goal: true });
    expect((s.view('queues.superAttack') as { threshold: number }).threshold).toBe(3);
    v = s.view('rules.gift') as RV;
    expect(v.routes.find((r) => r.gift === 'Doughnut')!.rules).toContain('Every 30 coins from everyone = 8 damage to ALL monsters');
    expect(s.handle('rules.setEnabled', { id: 'community_goal', value: false }).ok).toBe(true);
    expect(saves.at(-1)).toEqual({});
    expect(s.handle('rules.setEnabled', { id: 'nope', value: false }).ok).toBe(false);
    clock.advance(10);
    // switches from the port are applied at start
    const { s: s2 } = await make({ ruleSwitches: { load: () => ({ lion_execute: false }), save: async () => {} } });
    expect((s2.view('rules.gift') as RV).rules.find((r) => r.id === 'lion_execute')!.enabled).toBe(false);
  });

  it('gift icons: TikTok icon learned from real gifts only, custom link wins, bad links refused, saved', async () => {
    const d = fakeDriver({ probes: [{ roomId: 'R1', status: 2 }], opens: [true] });
    const saves: GiftIconData[] = [];
    const { s, clock } = await make({ tiktokDriver: d.factory, giftIcons: { load: emptyGiftIcons, save: async (x) => { saves.push(x); } } });
    type RV = { rules: { id: string; gifts: { name: string; icon: string | null }[] }[]; icons: { showOnOverlay: boolean; gifts: { name: string; icon: string | null; tiktok: string | null; custom: string | null }[] } };
    let v = s.view('rules.gift') as RV;
    expect(v.icons.showOnOverlay).toBe(false);
    expect(v.icons.gifts.map((g) => g.name)).toEqual(expect.arrayContaining(['Rose', 'Finger Heart', 'Lion']));
    expect(v.rules.find((r) => r.id === 'five_roses_heal')!.gifts).toEqual([{ name: 'Rose', icon: null }]);
    // simulated gifts never teach icons
    s.handle('sim.gift', { viewer: { id: '7001', nickname: 'Oreo' }, gift: { id: 'g-rose', name: 'Rose', coinValue: 1 }, qty: 1 });
    clock.advance(50);
    expect(saves).toHaveLength(0);
    s.handle('tiktok.connect', { username: 'host1' });
    await settle(); await settle();
    d.h().gift({ common: { msgId: 'i1' }, user: { userId: '55', nickname: 'Fan' }, giftId: '5655', repeatCount: 1, repeatEnd: 1, gift: { id: '5655', name: 'Rose', diamondCount: 1, type: 0, image: { url_list: ['https://p16.example/rose.webp'] } } });
    clock.advance(50);
    v = s.view('rules.gift') as RV;
    expect(v.icons.gifts.find((g) => g.name === 'Rose')).toMatchObject({ tiktok: 'https://p16.example/rose.webp', icon: 'https://p16.example/rose.webp', custom: null });
    expect(v.rules.find((r) => r.id === 'five_roses_heal')!.gifts[0]!.icon).toBe('https://p16.example/rose.webp');
    expect(s.handle('giftIcons.set', { gift: 'rose', url: 'javascript:alert(1)' }).ok).toBe(false);
    expect(s.handle('giftIcons.set', { gift: 'rose', url: '/gift-icons/../x.png' }).ok).toBe(false);
    expect(s.handle('giftIcons.set', { gift: 'rose', url: '/gift-icons/my rose.png' }).ok).toBe(true);
    v = s.view('rules.gift') as RV;
    expect(v.icons.gifts.find((g) => g.name === 'Rose')!.icon).toBe('/gift-icons/my rose.png');
    expect(s.handle('giftIcons.set', { gift: 'Rose', url: null }).ok).toBe(true);
    expect(s.handle('giftIcons.showOnOverlay', { value: true }).ok).toBe(true);
    v = s.view('rules.gift') as RV;
    expect(v.icons.gifts.find((g) => g.name === 'Rose')!.icon).toBe('https://p16.example/rose.webp');
    expect(saves.at(-1)).toMatchObject({ showOnOverlay: true, gifts: { rose: { name: 'Rose', giftId: '5655', custom: null } } });
    const h = s.view('runtime.health') as { overlays: { path: string }[] };
    expect(h.overlays.some((o) => o.path === '/overlay/gift-rules.html')).toBe(true);
  });
});

describe('gift icon file', () => {
  it('round-trips and ignores a broken file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gi-'));
    const f = new GiftIconFile(dir);
    expect(f.load()).toEqual(emptyGiftIcons());
    await f.save({ version: 1, showOnOverlay: true, gifts: { lion: { name: 'Lion', giftId: null, tiktok: null, custom: 'https://x.example/l.png' } } });
    expect(f.load().gifts.lion!.custom).toBe('https://x.example/l.png');
    writeFileSync(f.file, '{nope');
    expect(f.load()).toEqual(emptyGiftIcons());
  });
});

describe('settings store', () => {
  it('saves username and keeps / removes the key (plain only off Windows, for tests)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'set-'));
    const st = new SettingsStore(dir, 'linux');
    expect(st.peek()).toEqual({ username: '', keySet: false });
    await st.save('host', 'K1');
    expect(st.peek()).toEqual({ username: 'host', keySet: true });
    await st.save('host2', undefined);
    expect(await st.load()).toEqual({ username: 'host2', eulerKey: 'K1' });
    await st.save('host2', '');
    expect(st.peek().keySet).toBe(false);
  });
});
