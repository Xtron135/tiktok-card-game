import { describe, expect, it } from 'vitest';
import { mkdtempSync, existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { zipSync, strToU8 } from 'fflate';
import { loadContentFromDir } from '@tcg/mode-roguelike/node';
import { buildGameView } from '../../runtime/src/view.ts';
import { resolveLiveProject } from '../../runtime/src/live-project.ts';
import { newRun } from '@tcg/mode-roguelike';
import {
  AssetLibrary, ProjectStore, artItems, buildProject, exportPack, importPack, isAllowedPackPath, listBuilds, setArt, slugify, startStudio, useBuild, validateProject,
} from '../src/index.ts';

const template = join(import.meta.dirname, '../../../examples/starter-project');
function env() {
  const base = mkdtempSync(join(tmpdir(), 'studio-'));
  return { base, store: new ProjectStore({ root: join(base, 'projects'), template, trash: join(base, 'userdata', 'trash') }) };
}
const png = (w: number, h: number, color = { r: 200, g: 40, b: 40 }) => sharp({ create: { width: w, height: h, channels: 4, background: { ...color, alpha: 1 } } }).png().toBuffer();

describe('projects', () => {
  it('create from starter, list, rename, duplicate, delete to trash', async () => {
    const { store, base } = env();
    expect(slugify('My Cool Game!')).toBe('my-cool-game');
    const p = await store.create('My Cool Game!');
    expect(p.id).toBe('my-cool-game');
    expect((await store.manifest(p.id)).name).toBe('My Cool Game!');
    const p2 = await store.create('My Cool Game!');
    expect(p2.id).toBe('my-cool-game-2');
    await store.update(p.id, { name: 'Renamed', description: 'hello' });
    expect((await store.list()).find((x) => x.id === p.id)!.name).toBe('Renamed');
    const d = await store.duplicate(p.id);
    expect(d.name).toBe('Renamed copy');
    const moved = await store.remove(p2.id);
    expect(moved.startsWith(join(base, 'userdata', 'trash'))).toBe(true);
    expect(existsSync(join(moved, 'project.json'))).toBe(true);
    expect((await store.list()).map((x) => x.id)).not.toContain(p2.id);
    expect(() => store.dir('../evil')).toThrow();
  });
});

describe('assets, art, validate, build', () => {
  it('imports a real image (refuses fakes), assigns art, validates, builds WebP media, runtime loads the build with art', async () => {
    const { store, base } = env();
    const p = await store.create('Art Test');
    const lib = new AssetLibrary(p.dir);
    await expect(lib.import(new TextEncoder().encode('<svg onload=alert(1)>'), 'x.png', 'cards')).rejects.toThrow(/supported image/);
    const big = await lib.import(await png(1600, 1200), 'Slash Art.png', 'cards');
    expect(big).toMatchObject({ id: 'slash-art', category: 'cards', width: 1600, height: 1200, format: 'png' });
    const hero = await lib.import(await png(300, 400, { r: 20, g: 120, b: 220 }), 'hero.png', 'characters');
    const unused = await lib.import(await png(64, 64), 'spare.png', 'icons');
    expect((await lib.thumb(big.id)).byteLength).toBeGreaterThan(0);

    const cards = await artItems(p.dir, 'cards');
    const slash = cards.find((c) => c.id === 'slash') ?? cards[0]!;
    await setArt(p.dir, 'cards', slash.id, big.id);
    await setArt(p.dir, 'characters', 'pendekar', hero.id);
    await expect(setArt(p.dir, 'cards', slash.id, 'nope')).rejects.toThrow(/not found/);
    await expect(lib.remove(big.id)).rejects.toThrow(/Still used/);

    const v = await validateProject(p.dir);
    expect(v.ok).toBe(true);
    expect(v.issues.some((i) => i.where === `asset ${unused.id}` && /Not used/.test(i.message))).toBe(true);

    const b = await buildProject(p.dir);
    expect(b.encoded).toBe(2);
    expect(Object.keys(b.manifest.media).sort()).toEqual(['hero', 'slash-art']);
    const m = b.manifest.media['slash-art']!;
    expect(Math.max(m.width, m.height)).toBe(512);
    expect(existsSync(join(b.dir, 'media', m.file))).toBe(true);
    const builtCards = JSON.parse(readFileSync(join(b.dir, 'content', 'cards.json'), 'utf8')) as { items: { id: string; art?: string }[] };
    expect(builtCards.items.find((c) => c.id === slash.id)!.art).toBe(`/media/${m.file}`);
    // source is untouched (still the asset id)
    expect((await artItems(p.dir, 'cards')).find((c) => c.id === slash.id)!.assetId).toBe('slash-art');

    // rebuild uses the cache
    const b2 = await buildProject(p.dir, { now: new Date(Date.now() + 2000) });
    expect(b2.cached).toBe(2);
    expect((await listBuilds(p.dir)).builds.length).toBe(b2.buildId === b.buildId ? 1 : 2);
    await useBuild(p.dir, b.buildId);
    expect((await listBuilds(p.dir)).latest).toBe(b.buildId);

    // Live Runtime picks the build and shows art
    mkdirSync(join(base, 'userdata', 'settings'), { recursive: true });
    writeFileSync(join(base, 'userdata', 'settings', 'live.json'), JSON.stringify({ project: p.id }));
    const live = resolveLiveProject({ appRoot: base, userdata: join(base, 'userdata') });
    expect(live.buildId).toBe(b.buildId);
    const content = await loadContentFromDir(live.contentDir);
    if (!content.ok) throw new Error(JSON.stringify(content.error));
    const view = buildGameView(content.value, newRun(content.value, { seed: 'x', difficultyId: 'normal', characterId: 'pendekar' }).state);
    expect(view.player.art).toMatch(/^\/media\/hero-/);
    expect(view.deck.some((c) => c.art?.startsWith('/media/slash-art-'))).toBe(true);
  });

  it('build refuses a project with errors (missing image)', async () => {
    const { store } = env();
    const p = await store.create('Broken');
    const f = join(p.dir, 'content', 'cards.json');
    const doc = JSON.parse(readFileSync(f, 'utf8'));
    doc.items[0].art = 'ghost-image';
    writeFileSync(f, JSON.stringify(doc));
    const v = await validateProject(p.dir);
    expect(v.ok).toBe(false);
    expect(v.issues[0]!.message).toMatch(/ghost-image/);
    await expect(buildProject(p.dir)).rejects.toThrow(/Fix 1 error/);
  });
});

describe('.tcgpack', () => {
  it('export → import as a new project, without .build', async () => {
    const { store } = env();
    const p = await store.create('Packed');
    await new AssetLibrary(p.dir).import(await png(100, 100), 'a.png', 'icons');
    await buildProject(p.dir);
    const pack = await exportPack(p.dir);
    const r = await importPack(store, pack.data);
    expect(r.project.id).toBe('packed-2');
    expect(existsSync(join(r.project.dir, 'assets', 'meta', 'a.json'))).toBe(true);
    expect(existsSync(join(r.project.dir, '.build'))).toBe(false);
    expect((await validateProject(r.project.dir)).ok).toBe(true);
  });

  it('import refuses zip-slip and unknown files, accepts one top folder', async () => {
    const { store } = env();
    expect(isAllowedPackPath('../x/project.json')).toBe(false);
    expect(isAllowedPackPath('assets/source/cards/a.exe')).toBe(false);
    const pj = readFileSync(join(template, 'project.json'));
    const zip = zipSync({ 'MyGame/project.json': new Uint8Array(pj), 'MyGame/../../evil.txt': strToU8('x'), 'MyGame/run.bat': strToU8('del *'), 'MyGame/content/cards.json': new Uint8Array(readFileSync(join(template, 'content', 'cards.json'))) });
    const r = await importPack(store, zip);
    expect(r.skipped.sort()).toEqual(['../../evil.txt', 'run.bat'].sort());
    expect(existsSync(join(r.project.dir, 'content', 'cards.json'))).toBe(true);
    await expect(importPack(store, strToU8('not a zip at all, sorry'))).rejects.toThrow(/Not a .tcgpack/);
  });
});

describe('studio server', () => {
  it('serves the API locally and refuses writes without the studio header or from other sites', async () => {
    const { store, base } = env();
    const dist = join(base, 'dist'); mkdirSync(dist); writeFileSync(join(dist, 'studio.html'), '<html></html>');
    const s = await startStudio({ store, staticDir: dist, userdata: join(base, 'userdata'), port: 0 });
    try {
      const h = { 'x-tcg-studio': '1', 'content-type': 'application/json' };
      expect((await fetch(`${s.url}/api/projects`, { method: 'POST', body: '{"name":"X"}' })).status).toBe(403);
      expect((await fetch(`${s.url}/api/projects`, { method: 'POST', headers: { ...h, origin: 'https://evil.example' }, body: '{"name":"X"}' })).status).toBe(403);
      const created = await (await fetch(`${s.url}/api/projects`, { method: 'POST', headers: h, body: '{"name":"Web Game"}' })).json() as { id: string };
      expect(created.id).toBe('web-game');
      const up = await fetch(`${s.url}/api/projects/web-game/assets`, { method: 'POST', headers: { 'x-tcg-studio': '1', 'x-filename': 'boss.png', 'x-category': 'monsters' }, body: await png(200, 200) });
      expect(up.status).toBe(201);
      expect((await fetch(`${s.url}/api/projects/web-game/use-live`, { method: 'POST', headers: h })).status).toBe(200);
      expect(JSON.parse(readFileSync(join(base, 'userdata', 'settings', 'live.json'), 'utf8')).project).toBe('web-game');
      const b = await (await fetch(`${s.url}/api/projects/web-game/build`, { method: 'POST', headers: h })).json() as { buildId: string };
      expect(b.buildId).toMatch(/^\d{8}-\d{6}-[0-9a-f]{6}$/);
      const exp = await fetch(`${s.url}/api/projects/web-game/export`);
      expect(exp.headers.get('content-type')).toBe('application/zip');
      expect((await fetch(`${s.url}/studio.html`)).status).toBe(200);
      expect((await fetch(`${s.url}/api/projects/..%2F..%2Fetc`)).status).toBe(400);
    } finally { await s.close(); }
  });
});
