import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { ProjectStore, startStudio, fillWorkflow, fullPrompt, readStyle, shapeSize, DEFAULT_TEMPLATES } from '../src/index.ts';

const template = join(import.meta.dirname, '../../../examples/starter-project');
const png = (w = 64, h = 64) => sharp({ create: { width: w, height: h, channels: 4, background: { r: 30, g: 120, b: 200, alpha: 1 } } }).png().toBuffer();

async function fake(handler: (req: IncomingMessage, res: ServerResponse, body: string) => unknown): Promise<{ server: Server; url: string }> {
  const server = createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => void handler(req, res, b));
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const a = server.address() as { port: number };
  return { server, url: `http://127.0.0.1:${a.port}` };
}
const J = (res: ServerResponse, status: number, data: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(data));

async function setup(extra: { gameUrl?: string; openrouterBase?: string } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'ai-'));
  const store = new ProjectStore({ root: join(base, 'projects'), template, trash: join(base, 'userdata', 'trash') });
  const p = await store.create('AI Test');
  const s = await startStudio({ store, staticDir: base, userdata: join(base, 'userdata'), port: 0, ai: { gameUrl: extra.gameUrl ?? 'http://127.0.0.1:9/', platform: 'linux', liveGapMs: 60_000, comfyPollMs: 20, ...(extra.openrouterBase ? { openrouterBase: extra.openrouterBase } : {}) } });
  const api = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(`${s.url}/api/${path}`, { method, headers: { 'x-tcg-studio': '1', 'content-type': 'application/json' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, data: await r.json().catch(() => ({})) as any };
  };
  return { base, store, p, s, api, userdata: join(base, 'userdata'), dir: store.dir(p.id) };
}

describe('AI prompt helpers', () => {
  it('builds the full prompt from style + category template', async () => {
    const base = mkdtempSync(join(tmpdir(), 'ai-'));
    const st = await readStyle(base);
    expect(st.templates.cards).toBe(DEFAULT_TEMPLATES.cards);
    const fp = fullPrompt(st, 'monsters', 'a fire tiger', true);
    expect(fp).toContain('monster portrait of a fire tiger');
    expect(fp).toContain(st.style);
    expect(fullPrompt(st, 'monsters', ' plain ', false)).toBe('plain');
    expect(shapeSize('portrait', 1024)).toEqual({ width: 832, height: 1216, aspect: '2:3' });
  });
  it('fills custom ComfyUI workflow placeholders (numbers stay numbers)', () => {
    const wf = fillWorkflow(JSON.stringify({ '1': { inputs: { text: 'art of {{prompt}}!', seed: '{{seed}}', w: '{{width}}', keep: '{{unknown}}' } } }), { prompt: 'cat', seed: 42, width: 512 });
    expect(wf).toEqual({ '1': { inputs: { text: 'art of cat!', seed: 42, w: 512, keep: '{{unknown}}' } } });
    expect(() => fillWorkflow('not json', {})).toThrow(/valid JSON/);
  });
});

describe('AI image plugin', () => {
  it('is off by default, never exposes the key, and refuses to generate while off', async () => {
    const { api, p, s } = await setup();
    const st = await api('GET', 'ai/settings');
    expect(st.data.enabled).toBe(false);
    expect(st.data.provider).toBe('puter');
    expect(st.data.openrouterConnected).toBe(false);
    const g = await api('POST', `projects/${p.id}/ai/generate`, { prompt: 'a keris' });
    expect(g.status).toBe(409);
    expect(g.data.error).toMatch(/off/);
    // writes need the studio header
    const r = await fetch(`${s.url}/api/ai/settings`, { method: 'PUT', body: '{"enabled":true}' });
    expect(r.status).toBe(403);
    await s.close();
  });

  it('Puter flow: server plans the job, page posts images, Keep imports with AI metadata; history lists it', async () => {
    const { api, p, s, dir, userdata } = await setup();
    await api('PUT', 'ai/settings', { enabled: true, provider: 'puter', puter: { model: 'gemini-3.1-flash-image' } });
    await api('PUT', `projects/${p.id}/ai/style`, { style: 'ink wash', negative: 'text', templates: { icons: 'icon of {subject}' } });
    const g = await api('POST', `projects/${p.id}/ai/generate`, { prompt: 'a golden kris', category: 'icons', n: 2, seed: 7 });
    expect(g.status).toBe(200);
    expect(g.data.status).toBe('waiting');
    expect(g.data.fullPrompt).toBe('icon of a golden kris. ink wash');
    expect(g.data.model).toBe('gemini-3.1-flash-image');
    const img = `data:image/png;base64,${(await png(80, 80)).toString('base64')}`;
    const done = await api('POST', `ai/jobs/${g.data.id}/images`, { images: [img, img] });
    expect(done.data.status).toBe('done');
    expect(done.data.images).toHaveLength(2);
    const file = await fetch(`${s.url}/api/ai/jobs/${g.data.id}/1`);
    expect(file.headers.get('content-type')).toBe('image/png');
    await file.arrayBuffer();
    // bad image
    const g2 = await api('POST', `projects/${p.id}/ai/generate`, { prompt: 'x' });
    expect((await api('POST', `ai/jobs/${g2.data.id}/images`, { images: ['data:image/png;base64,AAAA'] })).status).toBe(502);
    const kept = await api('POST', `projects/${p.id}/ai/keep`, { job: g.data.id, i: 1, name: 'Golden Kris' });
    const gr = await api('POST', `projects/${p.id}/ai/generate`, { prompt: 'same kris, glowing', category: 'icons', ref: { asset: kept.data.id } });
    expect(gr.data.status).toBe('waiting');
    const rr = await fetch(`${s.url}/api/ai/jobs/${gr.data.id}/ref`);
    expect(rr.status).toBe(200);
    await rr.arrayBuffer();
    expect((await api('POST', `projects/${p.id}/ai/generate`, { prompt: 'x', ref: { asset: 'nope' } })).status).toBe(404);
    expect(kept.status).toBe(201);
    expect(kept.data.source).toBe('ai');
    expect(kept.data.category).toBe('icons');
    expect(kept.data.ai).toMatchObject({ provider: 'puter', model: 'gemini-3.1-flash-image', prompt: 'a golden kris', seed: 7 });
    expect(existsSync(join(dir, 'assets', 'meta', `${kept.data.id}.json`))).toBe(true);
    const hist = await api('GET', `ai/history?project=${p.id}`);
    expect(hist.data.jobs.map((j: { id: string }) => j.id)).toContain(g2.data.id);
    expect(hist.data.jobs.find((j: { id: string }) => j.id === g.data.id).images[1].keptAs).toBe(kept.data.id);
    expect(readFileSync(join(userdata, 'settings', 'ai.json'), 'utf8')).not.toMatch(/key"\s*:\s*"/);
    await s.close();
  });

  it('OpenRouter: PKCE login stores the key (not shown to the page), generate returns images; logout forgets it', async () => {
    let challenge = '';
    let lastBody: any = null;
    const img = (await png(96, 64)).toString('base64');
    const or = await fake((req, res, body) => {
      if (req.url === '/api/v1/auth/keys') {
        const b = JSON.parse(body);
        if (createHash('sha256').update(b.code_verifier).digest('base64url') !== challenge) return J(res, 403, { error: { message: 'bad verifier' } });
        return J(res, 200, { key: 'sk-or-test-123', user_id: 'u1' });
      }
      if (req.url === '/api/v1/key') return req.headers.authorization === 'Bearer sk-or-test-123' ? J(res, 200, { data: { limit: 5, limit_remaining: 4.5, limit_reset: 'monthly', usage: 0.5, usage_daily: 0.1, usage_monthly: 0.5, is_free_tier: false } }) : J(res, 401, { error: { message: 'no' } });
      if (req.url === '/api/v1/images/models') return J(res, 200, { data: [{ id: 'b/model' }, { id: 'a/model' }] });
      if (req.url === '/api/v1/images') { lastBody = JSON.parse(body); return J(res, 200, { data: [{ b64_json: img }] }); }
      J(res, 404, {});
    });
    const { api, p, s, userdata } = await setup({ openrouterBase: or.url });
    await api('PUT', 'ai/settings', { enabled: true, provider: 'openrouter' });
    expect((await api('POST', `projects/${p.id}/ai/generate`, { prompt: 'x' })).data.error).toMatch(/Login with OpenRouter/);
    const login = await api('POST', 'ai/openrouter/login', { limitUsd: 5 });
    const u = new URL(login.data.url);
    expect(u.origin + u.pathname).toBe(`${or.url}/auth`);
    expect(u.searchParams.get('callback_url')).toBe(`http://localhost:${s.port}/api/ai/openrouter/callback`);
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
    challenge = u.searchParams.get('code_challenge')!;
    expect(u.searchParams.get('limit')).toBe('5');
    const bad = await fetch(`${s.url}/api/ai/openrouter/callback?code=abc&state=wrong`);
    expect(bad.status).toBe(400);
    await bad.text();
    const cb = await fetch(`${s.url}/api/ai/openrouter/callback?code=abc&state=${u.searchParams.get('state')}`);
    expect(cb.status).toBe(200);
    expect(await cb.text()).toContain('Logged in to OpenRouter');
    const st = await api('GET', 'ai/settings');
    expect(st.data.openrouterConnected).toBe(true);
    expect(JSON.stringify(st.data)).not.toContain('sk-or-test-123');
    expect(JSON.parse(readFileSync(join(userdata, 'settings', 'ai.json'), 'utf8')).openrouterKey).toEqual({ plain: 'sk-or-test-123' }); // linux test; Windows uses DPAPI
    expect((await api('POST', 'ai/test')).data).toMatchObject({ ok: true });
    expect((await api('GET', 'ai/models')).data.models).toEqual(['a/model', 'b/model']);
    expect((await api('GET', 'ai/usage')).data).toMatchObject({ provider: 'openrouter', limit: 5, remaining: 4.5, reset: 'monthly', usedToday: 0.1, usedMonth: 0.5 });
    const g = await api('POST', `projects/${p.id}/ai/generate`, { prompt: 'a pirate ship', category: 'backgrounds', shape: 'landscape', transparent: true, seed: 3 });
    expect(g.status).toBe(200);
    expect(g.data.status).toBe('done');
    expect(g.data.images[0]).toMatchObject({ width: 96, height: 64 });
    expect(lastBody).toMatchObject({ model: 'google/gemini-2.5-flash-image', aspect_ratio: '3:2', seed: 3, background: 'transparent', n: 1 });
    expect(lastBody.prompt).toContain('a pirate ship');
    expect(lastBody.input_references).toBeUndefined();
    // same character, new pose: use the first image as reference
    const g2 = await api('POST', `projects/${p.id}/ai/generate`, { prompt: 'same captain, now kneeling', ref: { job: g.data.id, i: 0 } });
    expect(g2.status).toBe(200);
    expect(g2.data.ref.from).toContain(g.data.id);
    expect(g2.data.fullPrompt).toMatch(/^Use the reference image/);
    expect(lastBody.input_references[0].type).toBe('image_url');
    expect(lastBody.input_references[0].image_url.url).toMatch(/^data:image\/png;base64,/);
    const refImg = await fetch(`${s.url}/api/ai/jobs/${g2.data.id}/ref`);
    expect(refImg.headers.get('content-type')).toBe('image/png');
    await refImg.arrayBuffer();
    const noRef = await fetch(`${s.url}/api/ai/jobs/${g.data.id}/ref`);
    expect(noRef.status).toBe(404);
    await noRef.text();
    const kept = await api('POST', `projects/${p.id}/ai/keep`, { job: g2.data.id, i: 0 });
    expect(kept.data.ai.ref).toContain(g.data.id);
    await api('PUT', 'ai/settings', { openrouterKey: '' });
    expect((await api('GET', 'ai/settings')).data.openrouterConnected).toBe(false);
    await s.close(); or.server.close();
  });

  it('ComfyUI: lists checkpoints, queues the default workflow, polls history and downloads the image', async () => {
    let posted: any = null;
    let polls = 0;
    let uploaded = 0;
    const img = await png(64, 96);
    const cf = await fake((req, res, body) => {
      const url = new URL(req.url!, 'http://x');
      if (url.pathname === '/system_stats') return J(res, 200, { devices: [{ name: 'cuda:0 RTX', vram_total: 8 * 1073741824, vram_free: 6 * 1073741824 }] });
      if (url.pathname === '/object_info/CheckpointLoaderSimple') return J(res, 200, { CheckpointLoaderSimple: { input: { required: { ckpt_name: [['sdxl.safetensors', 'other.ckpt'], {}] } } } });
      if (url.pathname === '/upload/image') { uploaded++; return J(res, 200, { name: 'tcg-ref-5.png', subfolder: '', type: 'input' }); }
      if (url.pathname === '/prompt') { posted = JSON.parse(body); polls = 0; return J(res, 200, { prompt_id: 'p1', number: 1 }); }
      if (url.pathname === '/history/p1') { polls++; return J(res, 200, polls < 2 ? {} : { p1: { status: { status_str: 'success' }, outputs: { '9': { images: [{ filename: 'tcg_0001.png', subfolder: '', type: 'output' }] } } } }); }
      if (url.pathname === '/view' && url.searchParams.get('filename') === 'tcg_0001.png') return res.writeHead(200, { 'content-type': 'image/png' }).end(img);
      J(res, 404, {});
    });
    const { api, p, s } = await setup();
    await api('PUT', 'ai/settings', { enabled: true, provider: 'comfyui', comfyui: { url: cf.url, base: 768 } });
    const t = await api('POST', 'ai/test');
    expect(t.data.ok).toBe(true);
    expect(t.data.checkpoints).toEqual(['sdxl.safetensors', 'other.ckpt']);
    expect(t.data.message).toContain('8 GB');
    expect((await api('GET', 'ai/usage')).data).toMatchObject({ provider: 'comfyui', gpu: 'cuda:0 RTX', vramFreeGB: 6, vramTotalGB: 8 });
    const g = await api('POST', `projects/${p.id}/ai/generate`, { prompt: 'a bunian spirit', category: 'monsters', shape: 'portrait', seed: 99 });
    expect(g.status).toBe(200);
    expect(g.data.images[0]).toMatchObject({ width: 64, height: 96 });
    expect(g.data.model).toBe('sdxl.safetensors');
    const nodes = posted.prompt;
    expect(nodes['4'].inputs.ckpt_name).toBe('sdxl.safetensors');
    expect(nodes['3'].inputs.seed).toBe(99);
    expect(nodes['5'].inputs).toMatchObject({ width: 640, height: 896 });
    expect(nodes['6'].inputs.text).toContain('a bunian spirit');
    expect(polls).toBeGreaterThanOrEqual(2);
    expect(nodes['10']).toBeUndefined();
    // img2img from a library asset
    const up = await fetch(`${s.url}/api/projects/${p.id}/assets`, { method: 'POST', headers: { 'x-tcg-studio': '1', 'x-filename': 'hero.png', 'x-category': 'characters' }, body: await png(300, 400) });
    const asset = await up.json() as { id: string };
    const g2 = await api('POST', `projects/${p.id}/ai/generate`, { prompt: 'same hero, jumping', category: 'characters', shape: 'portrait', seed: 5, ref: { asset: asset.id }, refStrength: 0.45 });
    expect(g2.status).toBe(200);
    expect(uploaded).toBe(1);
    expect(posted.prompt['10']).toMatchObject({ class_type: 'LoadImage', inputs: { image: 'tcg-ref-5.png' } });
    expect(posted.prompt['3'].inputs).toMatchObject({ denoise: 0.45, latent_image: ['12', 0] });
    expect(g2.data.ref).toMatchObject({ from: `asset ${asset.id}`, strength: 0.45 });
    await s.close(); cf.server.close();
    // not running → friendly error
    const { api: api2, p: p2, s: s2 } = await setup();
    await api2('PUT', 'ai/settings', { enabled: true, provider: 'comfyui', comfyui: { url: 'http://127.0.0.1:9' } });
    expect((await api2('POST', 'ai/test')).data).toMatchObject({ ok: false });
    expect((await api2('POST', `projects/${p2.id}/ai/generate`, { prompt: 'x' })).data.error).toMatch(/not reachable/);
    await s2.close();
  });

  it('live guard: blocks while the game runs unless allowed, then spaces jobs out', async () => {
    const game = await fake((_req, res) => res.writeHead(200).end('game'));
    const { api, p, s } = await setup({ gameUrl: `${game.url}/` });
    await api('PUT', 'ai/settings', { enabled: true, provider: 'puter' });
    expect((await api('GET', 'ai/status')).data.gameRunning).toBe(true);
    const g = await api('POST', `projects/${p.id}/ai/generate`, { prompt: 'x' });
    expect(g.status).toBe(409);
    expect(g.data.error).toMatch(/game is running/);
    await api('PUT', 'ai/settings', { allowWhileLive: true });
    const ok = await api('POST', `projects/${p.id}/ai/generate`, { prompt: 'x' });
    expect(ok.status).toBe(200);
    const img = `data:image/png;base64,${(await png()).toString('base64')}`;
    await api('POST', `ai/jobs/${ok.data.id}/images`, { images: [img] });
    const tooSoon = await api('POST', `projects/${p.id}/ai/generate`, { prompt: 'y' });
    expect(tooSoon.status).toBe(429);
    await s.close(); game.server.close();
  });
});
