/**
 * Studio server (Configuration Mode): a separate process from the Live Runtime, so editing can never touch a
 * running stream. JSON API under /api + the built Studio page (studio.html). Local only:
 *  - binds 127.0.0.1
 *  - every write needs the header `x-tcg-studio: 1` and a local (or no) Origin. Browsers can't add that header
 *    from another site without a CORS preflight, which this server never allows.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { z } from 'zod';
import { writeFileAtomic } from '@tcg/shared';
import { AssetLibrary, ART_SLOTS, CATEGORIES, artItems, setArt } from './assets.ts';
import { buildProject, listBuilds, useBuild } from './build.ts';
import { exportPack, importPack } from './pack.ts';
import { ProjectStore, StudioError, readJson } from './projects.ts';
import { report, validateProject } from './validate.ts';
import { readAllContent, saveContent, testRules } from './content.ts';
import { AiService, GenerateBody, SettingsPatch, readStyle, saveStyle, shapeSize, SHAPES, type AiOptions } from './ai.ts';
import { poseList, posePng } from './poses.ts';

const LocalModelBody = z.object({ id: z.string().max(40).optional(), url: z.string().max(1000).optional(), name: z.string().max(80).optional(), kind: z.enum(['checkpoint', 'lora']).optional() });

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2',
};

export type StudioOptions = { store: ProjectStore; staticDir: string; userdata: string; port?: number; host?: string;
  /** POST /api/app/switch ("▶ Play" button): set when started by the launcher; returns false if not possible. */
  onSwitch?: ((to: 'game') => boolean) | undefined;
  /** AI image plugin overrides (tests). */
  ai?: Omit<AiOptions, 'userdata'> | undefined };
export type RunningStudio = { server: Server; port: number; url: string; close(): Promise<void> };

const local = (origin: string | undefined) => {
  if (!origin || origin === 'null') return true;
  try { const h = new URL(origin).hostname; return h === '127.0.0.1' || h === 'localhost' || h === '[::1]' || h === '::1'; } catch { return false; }
};

async function body(req: IncomingMessage, max: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let n = 0;
  for await (const c of req) {
    n += (c as Buffer).length;
    if (n > max) throw new StudioError(`Upload too big (max ${Math.round(max / 1048576)} MB)`, 413);
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks);
}
async function json<T>(req: IncomingMessage, schema: z.ZodType<T>, max = 1024 * 1024): Promise<T> {
  let raw: unknown;
  try { raw = JSON.parse((await body(req, max)).toString('utf8') || '{}'); } catch { throw new StudioError('Invalid JSON body'); }
  const r = schema.safeParse(raw);
  if (!r.success) throw new StudioError(r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  return r.data;
}
const send = (res: ServerResponse, status: number, data: unknown) => { res.writeHead(status, { 'content-type': TYPES['.json']!, 'cache-control': 'no-store' }).end(JSON.stringify(data)); };

export async function startStudio(o: StudioOptions): Promise<RunningStudio> {
  const store = o.store;
  const root = resolve(o.staticDir);
  const liveFile = join(o.userdata, 'settings', 'live.json');
  const ai = new AiService({ userdata: o.userdata, ...o.ai });
  let port = o.port ?? 7430;
  const liveProject = async (): Promise<string | null> => { try { return (await readJson<{ project?: string }>(liveFile)).project ?? null; } catch { return null; } };

  async function api(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const m = req.method ?? 'GET';
    if (m !== 'GET' && (req.headers['x-tcg-studio'] !== '1' || !local(req.headers.origin))) throw new StudioError('Forbidden', 403);
    const parts = url.pathname.split('/').filter(Boolean).slice(1); // after "api"
    const [a, id, b, c] = parts;
    if (a === 'info' && m === 'GET') return send(res, 200, { categories: CATEGORIES, artSlots: ART_SLOTS, liveProject: await liveProject(), canSwitch: !!o.onSwitch });
    if (a === 'app' && id === 'switch' && m === 'POST') {
      if (!o.onSwitch?.('game')) throw new StudioError('Start the Studio with run.bat (menu Studio) to switch to the game from here.', 409);
      return send(res, 200, { ok: true, url: 'http://127.0.0.1:7420/game.html' });
    }
    if (a === 'ai') {
      if (id === 'progress' && m === 'GET') return send(res, 200, ai.status());
      if (id === 'poses' && m === 'GET') {
        if (!b) return send(res, 200, { poses: poseList() });
        // skeleton preview: /api/ai/poses/<id>.png?shape=portrait&w=120
        const shape = SHAPES.find((x) => x === url.searchParams.get('shape')) ?? 'portrait';
        const full = shapeSize(shape, 512);
        const w = Math.min(full.width, Math.max(32, Number(url.searchParams.get('w')) || full.width));
        const png = await posePng(b.replace(/\.png$/, ''), w, Math.round((w * full.height) / full.width));
        res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'max-age=3600' }).end(png);
        return;
      }
      if (id === 'local') {
        // Studio-managed ComfyUI in .local-ai (install, models, start/stop)
        const L = ai.local;
        if (!b && m === 'GET') return send(res, 200, await L.state());
        if (b === 'log' && m === 'GET') return send(res, 200, { lines: L.log() });
        if (m === 'POST') {
          if (b === 'install') { L.install(); await ai.useLocal(); return send(res, 200, await L.state()); }
          if (b === 'model') { L.addModel(await json(req, LocalModelBody)); return send(res, 200, await L.state()); }
          if (b === 'pack') { const q = await json(req, z.object({ pack: z.enum(['character-sd15', 'character-sdxl', 'flux']) })); L.installPack(q.pack); return send(res, 200, await L.state()); }
          if (b === 'pack-remove') { const q = await json(req, z.object({ pack: z.enum(['character-sd15', 'character-sdxl', 'flux']) })); await L.deletePack(q.pack); return send(res, 200, await L.state()); }
          if (b === 'item-remove') { const q = await json(req, z.object({ id: z.string().max(60) })); await L.deleteItem(q.id); return send(res, 200, await L.state()); }
          if (b === 'model-remove') { const q = await json(req, z.object({ kind: z.enum(['checkpoint', 'lora']), file: z.string().max(200) })); await L.removeModel(q.kind, q.file); return send(res, 200, await L.state()); }
          if (b === 'cancel') { L.cancel(); return send(res, 200, await L.state()); }
          if (b === 'start') { await L.ensureRunning((await ai.settings()).comfyui.vram); return send(res, 200, await L.state()); }
          if (b === 'stop') { L.stop(); return send(res, 200, await L.state()); }
          if (b === 'remove') { await L.remove(); await ai.patch({ comfyui: { managed: false } }); return send(res, 200, await L.state()); }
          if (b === 'use') { await ai.useLocal(); return send(res, 200, await L.state()); }
        }
      }
      if (id === 'settings' && m === 'GET') return send(res, 200, await ai.settings());
      if (id === 'settings' && m === 'PUT') return send(res, 200, await ai.patch(await json(req, SettingsPatch, 1024 * 1024)));
      if (id === 'test' && m === 'POST') return send(res, 200, await ai.test());
      if (id === 'models' && m === 'GET') return send(res, 200, { models: await ai.models() });
      if (id === 'status' && m === 'GET') return send(res, 200, { gameRunning: await ai.gameRunning() });
      if (id === 'history' && m === 'GET') return send(res, 200, { jobs: await ai.history(url.searchParams.get('project') ?? undefined) });
      if (id === 'usage' && m === 'GET') return send(res, 200, await ai.usage());
      if (id === 'openrouter' && b === 'login' && m === 'POST') {
        const q = await json(req, z.object({ limitUsd: z.number().min(0.5).max(10_000).optional() }));
        return send(res, 200, { url: ai.loginUrl(`http://localhost:${port}/api/ai/openrouter/callback`, q.limitUsd) });
      }
      if (id === 'openrouter' && b === 'callback' && m === 'GET') {
        const page = (title: string, msg: string, ok: boolean) => `<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font:18px system-ui;background:#0e1118;color:#e8ecf4;display:grid;place-items:center;height:100vh;margin:0"><div style="text-align:center;max-width:560px"><h1>${ok ? '✅' : '⚠️'} ${title}</h1><p>${msg}</p><p><a style="color:#9fc0f0" href="http://127.0.0.1:${port}/studio.html">Back to the Studio</a></p></div>${ok ? '<script>setTimeout(()=>{try{window.close()}catch{}},2500)</script>' : ''}</body>`;
        const esc = (t: string) => t.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!);
        try {
          const code = url.searchParams.get('code');
          if (!code) throw new StudioError('OpenRouter did not send a login code (login cancelled?)');
          await ai.loginCallback(code, url.searchParams.get('state'));
          res.writeHead(200, { 'content-type': TYPES['.html']!, 'cache-control': 'no-store' }).end(page('Logged in to OpenRouter', 'You can close this tab and go back to the Studio. The key is saved encrypted on this PC.', true));
        } catch (e) { res.writeHead(400, { 'content-type': TYPES['.html']!, 'cache-control': 'no-store' }).end(page('Login failed', esc(e instanceof Error ? e.message : String(e)), false)); }
        return;
      }
      if (id === 'jobs' && b && !c && m === 'GET') return send(res, 200, await ai.job(b));
      if (id === 'jobs' && b && c === 'images' && m === 'POST') {
        const q = await json(req, z.object({ images: z.array(z.string().max(40 * 1024 * 1024)).max(4), model: z.string().max(120).optional(), error: z.string().max(2000).optional() }), 100 * 1024 * 1024);
        return send(res, 200, await ai.addImages(b, q.images, q.model, q.error));
      }
      if (id === 'jobs' && b && c === 'ref' && m === 'GET') {
        const data = await readFile(await ai.refPath(b));
        res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'max-age=86400' }).end(data);
        return;
      }
      if (id === 'jobs' && b && c && /^\d+$/.test(c) && m === 'GET') {
        const f = await ai.imagePath(b, Number(c));
        const data = await readFile(f);
        res.writeHead(200, { 'content-type': TYPES[extname(f).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'max-age=86400' }).end(data);
        return;
      }
      throw new StudioError('Not found', 404);
    }
    if (a === 'projects' && !id) {
      if (m === 'GET') return send(res, 200, { projects: await store.list(), liveProject: await liveProject() });
      if (m === 'POST') { const q = await json(req, z.object({ name: z.string().min(1).max(100) })); return send(res, 201, await store.create(q.name)); }
    }
    if (a === 'import' && m === 'POST') return send(res, 201, await importPack(store, await body(req, 500 * 1024 * 1024)));
    if (a !== 'projects' || !id) throw new StudioError('Not found', 404);
    const dir = store.dir(id);
    const lib = new AssetLibrary(dir);
    if (!b) {
      if (m === 'GET') return send(res, 200, { manifest: await store.manifest(id), builds: await listBuilds(dir), live: (await liveProject()) === id });
      if (m === 'PATCH') { const q = await json(req, z.object({ name: z.string().max(100).optional(), description: z.string().max(2000).optional(), defaultCharacter: z.string().max(64).optional() })); return send(res, 200, await store.update(id, q)); }
      if (m === 'DELETE') { const to = await store.remove(id); if ((await liveProject()) === id) await writeFileAtomic(liveFile, '{}\n'); return send(res, 200, { movedTo: to }); }
    }
    if (b === 'duplicate' && m === 'POST') { const q = await json(req, z.object({ name: z.string().max(100).optional() })); return send(res, 201, await store.duplicate(id, q.name)); }
    if (b === 'use-live' && m === 'POST') { await store.manifest(id); await writeFileAtomic(liveFile, JSON.stringify({ project: id, setAt: new Date().toISOString() }, null, 2) + '\n'); return send(res, 200, { ok: true }); }
    if (b === 'validate' && m === 'POST') return send(res, 200, report(await validateProject(dir)));
    if (b === 'build' && m === 'POST') {
      try { const r = await buildProject(dir); return send(res, 200, { buildId: r.buildId, report: r.report, encoded: r.encoded, cached: r.cached, ms: r.ms, media: Object.keys(r.manifest.media).length }); }
      catch (e) { if (e instanceof StudioError && 'report' in e) return send(res, 422, { error: e.message, report: (e as unknown as { report: unknown }).report }); throw e; }
    }
    if (b === 'builds' && c && m === 'POST') { await useBuild(dir, c); return send(res, 200, { ok: true }); }
    if (b === 'export' && m === 'GET') {
      const p = await exportPack(dir);
      res.writeHead(200, { 'content-type': 'application/zip', 'content-disposition': `attachment; filename="${id}.tcgpack"`, 'cache-control': 'no-store' }).end(Buffer.from(p.data));
      return;
    }
    if (b === 'assets') {
      if (!c && m === 'GET') return send(res, 200, { assets: await lib.views() });
      if (!c && m === 'POST') {
        const name = decodeURIComponent(String(req.headers['x-filename'] ?? 'image'));
        const cat = String(req.headers['x-category'] ?? 'cards');
        return send(res, 201, await lib.import(new Uint8Array(await body(req, 25 * 1024 * 1024)), name, cat));
      }
      if (c && parts[4] === 'thumb' && m === 'GET') { const t = await lib.thumb(c); res.writeHead(200, { 'content-type': 'image/webp', 'cache-control': 'no-cache' }).end(t); return; }
      if (c && parts[4] === 'replace' && m === 'POST') return send(res, 200, await lib.replace(c, new Uint8Array(await body(req, 25 * 1024 * 1024))));
      if (c && !parts[4] && m === 'PATCH') { const q = await json(req, z.object({ name: z.string().max(100).optional(), note: z.string().max(1000).optional(), tags: z.array(z.string()).max(20).optional(), category: z.string().max(20).optional() })); return send(res, 200, await lib.update(c, q)); }
      if (c && !parts[4] && m === 'DELETE') { await lib.remove(c); return send(res, 200, { ok: true }); }
    }
    if (b === 'content') {
      if (!c && m === 'GET') return send(res, 200, await readAllContent(dir));
      if (c && m === 'PUT') {
        const q = await json(req, z.object({ data: z.unknown() }), 16 * 1024 * 1024);
        const r = await saveContent(dir, c, q.data);
        return send(res, r.ok ? 200 : 422, r.ok ? r : { error: `Not saved: ${r.issues.length} problem(s)`, issues: r.issues });
      }
    }
    if (b === 'rules-test' && m === 'POST') {
      const Gift = z.object({ atMs: z.number().min(0).max(3_600_000), viewer: z.string().max(60), gift: z.string().min(1).max(80), coins: z.number().min(1).max(1_000_000), qty: z.number().int().min(1).max(1000), streak: z.boolean().optional() });
      const q = await json(req, z.object({ rules: z.unknown(), script: z.array(Gift).max(500), settleMs: z.number().int().min(0).max(600_000).optional() }), 4 * 1024 * 1024);
      return send(res, 200, await testRules(dir, q.rules, q.script, q.settleMs));
    }
    if (b === 'art') {
      if (c && m === 'GET') return send(res, 200, { items: await artItems(dir, c) });
      if (c && m === 'PUT') { const q = await json(req, z.object({ itemId: z.string().max(64), assetId: z.string().max(64).nullable() })); await setArt(dir, c, q.itemId, q.assetId); return send(res, 200, { ok: true }); }
    }
    if (b === 'ai') {
      if (c === 'style' && m === 'GET') { await store.manifest(id); return send(res, 200, await readStyle(dir)); }
      if (c === 'style' && m === 'PUT') { await store.manifest(id); return send(res, 200, await saveStyle(dir, await json(req, z.unknown()))); }
      if (c === 'preview' && m === 'POST') return send(res, 200, await ai.preview(dir, await json(req, GenerateBody)));
      if (c === 'generate' && m === 'POST') { await store.manifest(id); return send(res, 200, await ai.generate(id, dir, await json(req, GenerateBody))); }
      if (c === 'keep' && m === 'POST') {
        const q = await json(req, z.object({ job: z.string().max(40), i: z.number().int().min(0).max(9), name: z.string().max(100).optional(), category: z.string().max(20).optional() }));
        await store.manifest(id);
        return send(res, 201, await ai.keep(dir, q.job, q.i, q));
      }
    }
    throw new StudioError('Not found', 404);
  }

  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      try {
        if (url.pathname.startsWith('/api/')) return await api(req, res, url);
        if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
        let p = decodeURIComponent(url.pathname);
        if (p === '/') { res.writeHead(302, { location: '/studio.html' }).end(); return; }
        if (p === '/favicon.ico') { res.writeHead(204).end(); return; }
        p = normalize(p).replace(/^([/\\])+/, '');
        const file = join(root, p);
        if (!file.startsWith(root + sep)) { res.writeHead(403).end(); return; }
        const st = await stat(file).catch(() => null);
        if (!st?.isFile()) { res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found. Open /studio.html'); return; }
        res.writeHead(200, { 'content-type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream', 'cache-control': extname(file) === '.html' ? 'no-cache' : 'max-age=3600' });
        res.end(req.method === 'HEAD' ? undefined : await readFile(file));
      } catch (e) {
        const status = e instanceof StudioError ? e.status : 500;
        if (!res.headersSent) send(res, status, { error: e instanceof Error ? e.message : String(e) });
      }
    })();
  });
  const host = o.host ?? '127.0.0.1';
  await new Promise<void>((ok, fail) => { server.once('error', fail); server.listen(o.port ?? 7430, host, () => { server.off('error', fail); ok(); }); });
  const addr = server.address();
  port = typeof addr === 'object' && addr ? addr.port : (o.port ?? 7430);
  return { server, port, url: `http://${host}:${port}`, close: () => { ai.shutdown(); return new Promise<void>((ok) => server.close(() => ok())); } };
}
