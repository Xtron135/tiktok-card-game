import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ChildProcess } from 'node:child_process';
import { AiService, GenerateBody, LocalComfy, kleinWorkflow, parseGpu, pickPackage, vramFlags, type LocalModel } from '../src/index.ts';

const SMI_Q = 'NVIDIA GeForce RTX 3050 Laptop GPU, 4096, 581.57\r\n';
const SMI = '| NVIDIA-SMI 581.57   Driver Version: 581.57   CUDA Version: 13.0 |';

/** Fake internet: url → bytes, with HTTP Range support. */
function fakeNet(files: Record<string, Buffer>, seen: { url: string; range?: string | undefined }[] = [], extra?: (url: string) => Response | null): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const hdr = new Headers(init?.headers);
    seen.push({ url, range: hdr.get('range') ?? undefined });
    const x = extra?.(url);
    if (x) return x;
    const f = files[url];
    if (!f) throw new TypeError('fetch failed');
    const m = /bytes=(\d+)-/.exec(hdr.get('range') ?? '');
    if (m) {
      const from = Number(m[1]);
      if (from >= f.length) return new Response(null, { status: 416 });
      return new Response(new Uint8Array(f.subarray(from)), { status: 206, headers: { 'content-length': String(f.length - from) } });
    }
    return new Response(new Uint8Array(f), { status: 200, headers: { 'content-length': String(f.length) } });
  }) as typeof fetch;
}
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

/** Same files as FLUX.2 klein 9B (real file names), tiny fake contents. */
function models(unet: Buffer): LocalModel[] {
  return [
    { id: 'gguf-node', name: 'GGUF node', kind: 'node', file: 'ComfyUI-GGUF', url: 'https://codeload.test/gguf.zip', bytes: 0, pip: ['gguf'], note: '', licence: '' },
    { id: 'klein9b', name: 'klein', kind: 'unet', file: 'flux-2-klein-9b-Q4_K_M.gguf', url: 'https://hf.test/klein.gguf', bytes: unet.length, sha256: sha(unet), note: '', licence: '' },
    { id: 'qwen3-8b', name: 'Qwen3', kind: 'text_encoder', file: 'qwen_3_8b_fp8mixed.safetensors', url: 'https://hf.test/qwen', bytes: 2, note: '', licence: '' },
    { id: 'flux2-vae', name: 'VAE', kind: 'vae', file: 'flux2-vae.safetensors', url: 'https://hf.test/vae', bytes: 2, note: '', licence: '' },
  ];
}
/** Put every klein file on disk (as if downloaded). */
function fakeKlein(L: LocalComfy): void {
  for (const m of L.models) {
    if (m.kind === 'node') { mkdirSync(join(L.modelDir('node'), m.file), { recursive: true }); writeFileSync(join(L.modelDir('node'), m.file, '__init__.py'), ''); }
    else { mkdirSync(L.modelDir(m.kind), { recursive: true }); writeFileSync(join(L.modelDir(m.kind), m.file), 'x'); }
  }
}

describe('local AI helpers', () => {
  it('reads the GPU and picks the right ComfyUI build and VRAM mode', () => {
    const g = parseGpu(SMI_Q, SMI)!;
    expect(g).toEqual({ name: 'NVIDIA GeForce RTX 3050 Laptop GPU', vramMB: 4096, driver: '581.57', cuda: 13 });
    expect(pickPackage(g)).toBe('cu130');
    expect(pickPackage({ ...g, cuda: 12.4 })).toBe('cu126');
    expect(pickPackage(null)).toBe('cu126');
    expect(vramFlags('auto', g)).toEqual(['--lowvram']);
    expect(vramFlags('auto', { ...g, vramMB: 12288 })).toEqual([]);
    expect(vramFlags('normal', g)).toEqual([]);
    expect(parseGpu('', '')).toBeNull();
    expect(parseGpu('RTX 3050, 4096, 621.47', 'no cuda line here')?.cuda).toBe(13);
    expect(parseGpu('GTX 1060, 6144, 536.23', '')?.cuda).toBeNull();
  });
  it('builds the FLUX.2 klein graph (text only, and with a reference picture)', () => {
    const files = { unet: 'k.gguf', textEncoder: 'q.safetensors', vae: 'v.safetensors' };
    const t = kleinWorkflow({ files, prompt: 'p', seed: 5, width: 832, height: 1216 }) as any;
    expect(t['1']).toEqual({ class_type: 'UnetLoaderGGUF', inputs: { unet_name: 'k.gguf' } });
    expect(t['2'].inputs).toMatchObject({ clip_name: 'q.safetensors', type: 'flux2' });
    expect(t['11'].inputs).toEqual({ steps: 4, width: 832, height: 1216 });
    expect(t['14'].inputs).toMatchObject({ cfg: 1, positive: ['6', 0], negative: ['7', 0] });
    expect(t['20']).toBeUndefined();
    const r = kleinWorkflow({ files, prompt: 'p', seed: 5, width: 832, height: 1216, refImage: 'ref.png' }) as any;
    expect(r['20'].inputs.image).toBe('ref.png');
    expect(r['22'].inputs).toEqual({ pixels: ['21', 0], vae: ['3', 0] });
    expect(r['23'].inputs).toEqual({ conditioning: ['6', 0], latent: ['22', 0] });
    expect(r['24'].inputs).toEqual({ conditioning: ['7', 0], latent: ['22', 0] });
    expect(r['14'].inputs).toMatchObject({ positive: ['23', 0], negative: ['24', 0] });
  });
});

describe('local AI install', () => {
  it('downloads (with resume + sha check), unpacks, installs klein and reports state', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lai-'));
    const archive = Buffer.alloc(5000, 7);
    const unet = Buffer.from('klein-bytes'.repeat(100));
    const files: Record<string, Buffer> = {
      'https://github.com/Comfy-Org/ComfyUI/releases/download/v0.49.0/ComfyUI_windows_portable_nvidia.7z': archive,
      'https://www.7-zip.org/a/7zr.exe': Buffer.from('7zr'),
      'https://codeload.test/gguf.zip': Buffer.from('zip'), 'https://hf.test/klein.gguf': unet, 'https://hf.test/qwen': Buffer.from('qw'), 'https://hf.test/vae': Buffer.from('va'),
    };
    const seen: { url: string; range?: string | undefined }[] = [];
    // a half-finished download from last time: must resume with Range
    mkdirSync(join(dir, 'downloads'), { recursive: true });
    writeFileSync(join(dir, 'downloads', 'ComfyUI_windows_portable_nvidia.7z.part'), archive.subarray(0, 1200));
    const calls: string[][] = [];
    const L = new LocalComfy({
      dir, userdata: join(dir, 'ud'), fetch: fakeNet(files, seen), sevenZipPaths: [], models: models(unet),
      run: async (cmd, args, onLine) => {
        calls.push([cmd, ...args]);
        if (cmd === 'nvidia-smi') return args.length ? SMI_Q : SMI;
        if (cmd === 'tar') { // GitHub zip: one folder <repo>-<commit>
          expect(args.slice(0, 1)).toEqual(['-xf']);
          const out = args.at(-1)!;
          mkdirSync(join(out, 'ComfyUI-GGUF-6ea2651'), { recursive: true });
          writeFileSync(join(out, 'ComfyUI-GGUF-6ea2651', '__init__.py'), '');
          return '';
        }
        if (cmd.endsWith('python.exe')) { expect(args).toContain('gguf'); return ''; }
        expect(readFileSync(args.at(-1)!)).toEqual(archive); // resumed file is complete
        onLine?.(' 42% 100 - ComfyUI'); onLine?.('100%');
        mkdirSync(join(dir, 'ComfyUI_windows_portable', 'python_embeded'), { recursive: true });
        return '';
      },
    });
    const before = await L.state();
    expect(before.installed).toBe(false);
    expect(before.ready).toBe(false);
    expect(before.package).toBe('cu130');
    expect(before.gpu?.vramMB).toBe(4096);
    L.install();
    const t = await L.waitTask();
    expect(t?.error).toBeUndefined();
    expect(t?.finished).toBe(true);
    expect(seen.find((s) => s.url.endsWith('nvidia.7z'))?.range).toBe('bytes=1200-');
    expect(calls.some((c) => c[0]!.endsWith('7zr.exe') && c[1] === 'x')).toBe(true);
    expect(calls.some((c) => c[0]!.endsWith('python.exe') && c.includes('pip'))).toBe(true);
    const st = await L.state();
    expect(st.installed).toBe(true);
    expect(st.version).toBe('v0.49.0');
    expect(st.ready).toBe(true);
    expect(st.missingBytes).toBe(0);
    expect(st.models.every((m) => m.installed)).toBe(true);
    expect(existsSync(join(dir, 'downloads'))).toBe(false); // archive + parts cleaned up
    expect(readFileSync(join(L.modelDir('unet'), 'flux-2-klein-9b-Q4_K_M.gguf'))).toEqual(unet);
    expect(existsSync(join(L.modelDir('node'), 'ComfyUI-GGUF', '__init__.py'))).toBe(true);

    // delete one file in Storage, download it again
    await L.deleteItem('flux2-vae');
    expect((await L.state()).ready).toBe(false);
    expect((await L.state()).missingBytes).toBe(2);
    L.addModel('flux2-vae');
    expect((await L.waitTask())?.error).toBeUndefined();
    expect(L.ready).toBe(true);
    expect(() => L.addModel('nope')).toThrow(/Unknown/);
    await L.deleteItem('gguf-node');
    expect(existsSync(join(L.modelDir('node'), 'ComfyUI-GGUF'))).toBe(false);
    // Install again on an installed PC = download only what is missing (no new ComfyUI)
    const n7z = calls.filter((c) => c[0]!.endsWith('7zr.exe')).length;
    L.install();
    expect((await L.waitTask())?.error).toBeUndefined();
    expect(calls.filter((c) => c[0]!.endsWith('7zr.exe')).length).toBe(n7z);
    expect(L.ready).toBe(true);
    await L.remove();
    expect(existsSync(dir)).toBe(false);
  });

  it('refuses a damaged download and stops without an NVIDIA GPU', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lai-'));
    mkdirSync(join(dir, 'ComfyUI_windows_portable', 'python_embeded'), { recursive: true });
    writeFileSync(join(dir, 'install.json'), JSON.stringify({ version: 'v0.49.0', package: 'cu130' }));
    const ms = models(Buffer.from('good')).filter((m) => m.kind !== 'node');
    const L = new LocalComfy({ dir, userdata: join(dir, 'ud'), fetch: fakeNet({ 'https://hf.test/klein.gguf': Buffer.from('evil') }), models: ms,
      run: async (cmd, args) => (cmd === 'nvidia-smi' ? (args.length ? SMI_Q : SMI) : '') });
    L.install();
    expect((await L.waitTask())?.error).toMatch(/damaged/);
    expect(existsSync(join(L.modelDir('unet'), 'flux-2-klein-9b-Q4_K_M.gguf'))).toBe(false);

    const N = new LocalComfy({ dir: mkdtempSync(join(tmpdir(), 'lai-')), userdata: dir, fetch: fakeNet({}), run: async () => { throw new Error('ENOENT'); } });
    expect((await N.state()).gpuError).toMatch(/NVIDIA/);
    N.install();
    expect((await N.waitTask())?.error).toMatch(/NVIDIA/);
  });
});

/** Tiny fake ComfyUI that records the graph it was given. */
async function fakeComfy(): Promise<{ server: Server; port: number; graphs: any[]; uploads: string[] }> {
  const graphs: any[] = [];
  const uploads: string[] = [];
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const server = createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      const j = (d: unknown) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(d));
      if (req.url === '/system_stats') return j({ devices: [{ name: 'cuda:0 RTX 3050', vram_total: 4294967296, vram_free: 3221225472 }] });
      if (req.url === '/prompt') { graphs.push(JSON.parse(b).prompt); return j({ prompt_id: 'p1' }); }
      if (req.url === '/upload/image') { uploads.push(/filename="([^"]+)"/.exec(b)?.[1] ?? '?'); return j({ name: uploads.at(-1) }); }
      if (req.url?.startsWith('/history/')) return j({ p1: { status: { status_str: 'success' }, outputs: { '9': { images: [{ filename: 'a.png', type: 'output' }] } } } });
      if (req.url?.startsWith('/view')) return res.writeHead(200, { 'content-type': 'image/png' }).end(png);
      res.writeHead(404).end();
    });
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  return { server, port: (server.address() as { port: number }).port, graphs, uploads };
}

describe('Studio-managed ComfyUI', () => {
  it('starts ComfyUI on Generate, draws with FLUX.2 klein (text, then same character from a reference) and stops it on shutdown', async () => {
    const base = mkdtempSync(join(tmpdir(), 'lai-'));
    const dir = join(base, '.local-ai');
    mkdirSync(join(dir, 'ComfyUI_windows_portable', 'python_embeded'), { recursive: true });
    writeFileSync(join(dir, 'install.json'), JSON.stringify({ version: 'v0.49.0', package: 'cu130' }));
    const fc = await fakeComfy();
    let started: string[] | null = null;
    let killed = false;
    let up = false;
    const realFetch = fetch;
    const L = new LocalComfy({
      dir, userdata: join(base, 'userdata'), port: fc.port, models: models(Buffer.from('k')),
      run: async (cmd, args) => (cmd === 'nvidia-smi' ? (args.length ? SMI_Q : SMI) : ''),
      fetch: ((u: any, i: any) => (up || !String(u).endsWith('/system_stats') ? realFetch(u, i) : Promise.reject(new TypeError('refused')))) as typeof fetch,
      spawnComfy: (py, args) => {
        started = [py, ...args];
        const p = new EventEmitter() as unknown as ChildProcess & { exitCode: number | null };
        Object.assign(p, { exitCode: null, pid: 123, kill: () => { killed = true; (p as any).exitCode = 0; return true; } });
        setTimeout(() => { up = true; }, 50);
        return p;
      },
    });

    const { ProjectStore } = await import('../src/index.ts');
    const store = new ProjectStore({ root: join(base, 'projects'), template: join(import.meta.dirname, '../../../examples/starter-project'), trash: join(base, 'trash') });
    const p = await store.create('Local');
    const ai = new AiService({ userdata: join(base, 'userdata'), local: L, gameUrl: 'http://127.0.0.1:9/', platform: 'linux', comfyPollMs: 10 });
    const v = await ai.useLocal();
    expect(v.provider).toBe('comfyui');
    expect(v.comfyui.managed).toBe(true);
    expect(v.localReady).toBe(false);
    expect(await ai.models()).toEqual([]);
    await expect(ai.generate(p.id, store.dir(p.id), GenerateBody.parse({ prompt: 'a tiger' }))).rejects.toThrow(/not fully downloaded/);
    fakeKlein(L);
    expect((await ai.settings()).localReady).toBe(true);
    expect(await ai.models()).toEqual(['FLUX.2 klein 9B']);
    expect((await ai.test()).message).toMatch(/starts by itself/);

    const job = await ai.generate(p.id, store.dir(p.id), GenerateBody.parse({ prompt: 'A card for basic attack. Male character holding cyberpunk sword.', category: 'cards', shape: 'portrait', n: 2 }));
    expect(job.status).toBe('done');
    expect(job.model).toBe('FLUX.2 klein 9B');
    expect(job.images).toHaveLength(2);
    expect(started).not.toBeNull();
    expect(started!).toContain('--lowvram');
    expect(started!).toContain(String(fc.port));
    expect(fc.graphs).toHaveLength(2); // one job per picture
    const g = fc.graphs[0];
    expect(g['1'].inputs.unet_name).toBe('flux-2-klein-9b-Q4_K_M.gguf');
    expect(g['2'].inputs.clip_name).toBe('qwen_3_8b_fp8mixed.safetensors');
    expect(g['5'].inputs).toMatchObject({ width: 832, height: 1216 });
    expect(g['13'].inputs.noise_seed).toBe(job.seed);
    expect(fc.graphs[1]['13'].inputs.noise_seed).toBe(job.seed + 1);
    // sentences, plain gender words, no tags, no negative prompt
    expect(g['6'].inputs.text).toMatch(/^a male character \(a man\): .*Male character holding cyberpunk sword\./);
    expect(job.negative).toBe('');

    // same character, new pose: the reference goes into ReferenceLatent, the pose preset adds words
    const cj = await ai.generate(p.id, store.dir(p.id), GenerateBody.parse({ prompt: 'same warrior kneeling', category: 'cards', shape: 'portrait', ref: { job: job.id, i: 0 }, pose: 'lunge' }));
    expect(cj.status).toBe('done');
    expect(cj.ref).toMatchObject({ mode: 'character', pose: 'lunge', freedom: 'mid', keepLook: true });
    // edit instruction first, no card template / style, pose + keep-look sentences after it
    expect(cj.fullPrompt).toBe('same warrior kneeling. Change the pose: lunging forward, thrusting weapon to the right, dynamic attack. Keep the same face, hairstyle, outfit colours and art style.');
    const cg = fc.graphs.at(-1);
    expect(cg['23'].class_type).toBe('ReferenceLatent');
    expect(cg['14'].inputs.positive).toEqual(['23', 0]);
    expect(cg['21'].inputs.megapixels).toBe(0.45);
    await ai.generate(p.id, store.dir(p.id), GenerateBody.parse({ prompt: 'make him jump', ref: { job: job.id, i: 0 }, freedom: 'high', keepLook: false, gender: 'male' }));
    expect(fc.graphs.at(-1)['21'].inputs.megapixels).toBe(0.2);
    expect(fc.graphs.at(-1)['6'].inputs.text).toBe('make him jump. The character is a man.');
    expect(fc.uploads.at(-1)).toMatch(/^tcg-ref-/);
    const pv = await ai.preview(store.dir(p.id), GenerateBody.parse({ prompt: 'x', ref: { job: job.id, i: 0 } }));
    expect(pv.kind).toBe('klein');
    expect(pv.prompt).toBe('x. Keep the same face, hairstyle, outfit colours and art style.');

    expect(L.ownsProcess).toBe(true);
    ai.shutdown();
    expect(killed).toBe(true);
    fc.server.close();
  });

  it('a ComfyUI you run yourself keeps SD tags, weighted gender words and img2img', async () => {
    const base = mkdtempSync(join(tmpdir(), 'lai-'));
    const fc = await fakeComfy();
    const { ProjectStore } = await import('../src/index.ts');
    const store = new ProjectStore({ root: join(base, 'projects'), template: join(import.meta.dirname, '../../../examples/starter-project'), trash: join(base, 'trash') });
    const p = await store.create('Own');
    const ai = new AiService({ userdata: join(base, 'userdata'), gameUrl: 'http://127.0.0.1:9/', platform: 'linux', comfyPollMs: 10 });
    await ai.patch({ enabled: true, provider: 'comfyui', comfyui: { url: `http://127.0.0.1:${fc.port}`, checkpoint: 'my.safetensors', base: 512 } });
    const job = await ai.generate(p.id, store.dir(p.id), GenerateBody.parse({ prompt: 'A card for basic attack. Male character holding cyberpunk sword. The attire should be mixed.', shape: 'portrait' }));
    const g = fc.graphs[0];
    expect(g['4'].inputs.ckpt_name).toBe('my.safetensors');
    expect(g['5'].inputs).toMatchObject({ width: 512, height: 768 });
    expect(g['6'].inputs.text).toMatch(/^\(1boy, solo male, man:1\.3\), .*male character holding cyberpunk sword, attire mixed/);
    expect(g['7'].inputs.text).toContain('(1girl, woman, female, breasts:1.2)');
    const r = await ai.generate(p.id, store.dir(p.id), GenerateBody.parse({ prompt: 'x', ref: { job: job.id, i: 0 }, refStrength: 0.5 }));
    expect(r.ref).toMatchObject({ mode: 'picture', strength: 0.5 });
    expect(fc.graphs.at(-1)['3'].inputs.denoise).toBe(0.5);
    fc.server.close();
  });
});

describe('pose presets', () => {
  it('has pose words and skeleton previews', async () => {
    const { POSES, posePng, poseSvg, getPose } = await import('../src/poses.ts');
    expect(POSES.length).toBeGreaterThanOrEqual(10);
    for (const p of POSES) { expect(p.k).toHaveLength(18); expect(p.hint.length).toBeGreaterThan(3); }
    const png = await posePng('lunge', 120, 180);
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect(poseSvg('standing', 768, 512)).toContain('width="768"');
    expect(() => poseSvg('nope', 10, 10)).toThrow();
    expect(getPose('lunge')?.hint).toContain('lunging');
  });
});

describe('prompts', () => {
  it('turns long sentences into tags and reads the gender', async () => {
    const { toTags, resolveGender, genderWords } = await import('../src/index.ts');
    expect(toTags('a fire tiger')).toBe('a fire tiger');
    expect(toTags('A card for basic attack. Male character holding cyberpunk sword. The attire should be mixed, scifi theme main with a little design touch of traditional malay attire. Background should inspire on dark dystopian.'))
      .toBe('card basic attack, male character holding cyberpunk sword, attire mixed, scifi theme with design touch traditional malay attire, background dark dystopian');
    expect(resolveGender('auto', 'Male character holding a sword')).toBe('male');
    expect(resolveGender('auto', 'a female knight')).toBe('female');
    expect(resolveGender('auto', 'a tiger spirit')).toBe('any');
    expect(resolveGender('female', 'a man')).toBe('female');
    expect(genderWords('male', 'klein')).toEqual({ pre: 'a male character (a man)', neg: '' });
    expect(genderWords('male', 'sd').pre).toBe('(1boy, solo male, man:1.3)');
    expect(genderWords('any', 'sd')).toEqual({ pre: '', neg: '' });
  });
});
