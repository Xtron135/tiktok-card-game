import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ChildProcess } from 'node:child_process';
import { AiService, GenerateBody, LocalComfy, characterWorkflow, defaultWorkflow, modelFileName, parseGpu, pickPackage, vramFlags, type LocalModel, type LocalPack } from '../src/index.ts';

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
const PACKS: LocalPack[] = [{ id: 'character-sd15', name: 'Char', note: '', family: 'sd15', items: ['node', 'cv', 'ipa', 'cn'] }];
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

function models(ck: Buffer, lora: Buffer): LocalModel[] {
  return [
    { id: 'ck', name: 'Test CK', kind: 'checkpoint', file: 'test-ck.safetensors', url: 'https://hf.test/ck.safetensors', bytes: ck.length, sha256: sha(ck), note: '', licence: '', recommended: true },
    { id: 'lcm-sd15', name: 'LCM', kind: 'lora', file: 'lcm-lora-sdv1-5.safetensors', url: 'https://hf.test/lcm.safetensors', bytes: lora.length, note: '', licence: '', recommended: true },
    { id: 'other', name: 'Other', kind: 'checkpoint', file: 'other.safetensors', url: 'https://hf.test/other.safetensors', bytes: 3, note: '', licence: '', recommended: false },
    { id: 'node', name: 'IPA node', kind: 'node', file: 'ComfyUI_IPAdapter_plus', url: 'https://codeload.test/ipa.zip', bytes: 0, note: '', licence: '', recommended: false },
    { id: 'cv', name: 'CLIP', kind: 'clip_vision', file: 'CLIP-ViT-H-14-laion2B-s32B-b79K.safetensors', url: 'https://hf.test/cv', bytes: 2, note: '', licence: '', recommended: false, family: 'sd15' },
    { id: 'ipa', name: 'IPA', kind: 'ipadapter', file: 'ip-adapter-plus_sd15.safetensors', url: 'https://hf.test/ipa', bytes: 2, note: '', licence: '', recommended: false, family: 'sd15' },
    { id: 'cn', name: 'CN', kind: 'controlnet', file: 'control_lora_rank128_v11p_sd15_openpose_fp16.safetensors', url: 'https://hf.test/cn', bytes: 2, note: '', licence: '', recommended: false, family: 'sd15' },
  ];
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
  it('makes safe model file names', () => {
    expect(modelFileName('https://huggingface.co/a/b/resolve/main/My%20Model_v2.safetensors')).toBe('My_Model_v2.safetensors');
    expect(modelFileName('https://x.test/dl?id=1', '../../evil<>name')).toBe('evilname.safetensors');
    expect(() => modelFileName('https://x.test/', '')).toThrow();
  });
  it('adds the LCM LoRA between the checkpoint and its users (Fast mode)', () => {
    const g = defaultWorkflow({ checkpoint: 'c', prompt: 'p', negative: 'n', seed: 1, width: 512, height: 512, n: 1, steps: 8, cfg: 1.5, sampler: 'lcm', scheduler: 'sgm_uniform', lora: 'lcm.safetensors' }) as Record<string, { class_type: string; inputs: Record<string, unknown> }>;
    expect(g['20']!.class_type).toBe('LoraLoader');
    expect(g['20']!.inputs.model).toEqual(['4', 0]);
    expect(g['3']!.inputs.model).toEqual(['20', 0]);
    expect(g['6']!.inputs.clip).toEqual(['20', 1]);
    expect(g['8']!.inputs.vae).toEqual(['4', 2]); // VAE still from the checkpoint
  });
});

describe('local AI install', () => {
  it('downloads (with resume + sha check), unpacks, installs models and reports state', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lai-'));
    const archive = Buffer.alloc(5000, 7);
    const ck = Buffer.from('checkpoint-bytes'.repeat(100));
    const lora = Buffer.from('lora');
    const files: Record<string, Buffer> = {
      'https://github.com/Comfy-Org/ComfyUI/releases/download/v0.49.0/ComfyUI_windows_portable_nvidia.7z': archive,
      'https://www.7-zip.org/a/7zr.exe': Buffer.from('7zr'),
      'https://hf.test/ck.safetensors': ck, 'https://hf.test/lcm.safetensors': lora, 'https://hf.test/other.safetensors': Buffer.from('abc'),
    };
    const seen: { url: string; range?: string | undefined }[] = [];
    // a half-finished download from last time: must resume with Range
    mkdirSync(join(dir, 'downloads'), { recursive: true });
    writeFileSync(join(dir, 'downloads', 'ComfyUI_windows_portable_nvidia.7z.part'), archive.subarray(0, 1200));
    const calls: string[][] = [];
    const L = new LocalComfy({
      dir, userdata: join(dir, 'ud'), fetch: fakeNet(files, seen), sevenZipPaths: [], models: models(ck, lora), packs: PACKS,
      run: async (cmd, args, onLine) => {
        calls.push([cmd, ...args]);
        if (cmd === 'nvidia-smi') return args.length ? SMI_Q : SMI;
        if (cmd === 'tar') { // GitHub zip: one folder <repo>-<commit>
          expect(args.slice(0, 1)).toEqual(['-xf']);
          const out = args.at(-1)!;
          mkdirSync(join(out, 'ComfyUI_IPAdapter_plus-a0f451a'), { recursive: true });
          writeFileSync(join(out, 'ComfyUI_IPAdapter_plus-a0f451a', '__init__.py'), '');
          return '';
        }
        expect(readFileSync(args.at(-1)!)).toEqual(archive); // resumed file is complete
        onLine?.(' 42% 100 - ComfyUI'); onLine?.('100%');
        mkdirSync(join(dir, 'ComfyUI_windows_portable', 'python_embeded'), { recursive: true });
        return '';
      },
    });
    const before = await L.state();
    expect(before.installed).toBe(false);
    expect(before.package).toBe('cu130');
    expect(before.gpu?.vramMB).toBe(4096);
    L.install();
    const t = await L.waitTask();
    expect(t?.error).toBeUndefined();
    expect(t?.finished).toBe(true);
    expect(seen.find((s) => s.url.endsWith('nvidia.7z'))?.range).toBe('bytes=1200-');
    expect(calls.some((c) => c[0]!.endsWith('7zr.exe') && c[1] === 'x')).toBe(true);
    const st = await L.state();
    expect(st.installed).toBe(true);
    expect(st.version).toBe('v0.49.0');
    expect(st.models.filter((m) => m.installed).map((m) => m.id)).toEqual(['ck', 'lcm-sd15']);
    expect(st.packs[0]).toMatchObject({ installed: false, missingBytes: 6 });
    expect(existsSync(join(dir, 'downloads'))).toBe(false); // archive + parts cleaned up
    expect(readFileSync(join(L.modelDir('checkpoint'), 'test-ck.safetensors'))).toEqual(ck);

    // one more curated model, and a custom one by link
    L.addModel({ id: 'other' });
    expect((await L.waitTask())?.error).toBeUndefined();
    files['https://huggingface.co/u/r/resolve/main/anime.safetensors'] = Buffer.from('anime');
    L.addModel({ url: 'https://huggingface.co/u/r/blob/main/anime.safetensors' });
    expect((await L.waitTask())?.error).toBeUndefined();
    const st2 = await L.state();
    expect(st2.extraModels.map((m) => m.file)).toEqual(['anime.safetensors']);
    expect(() => L.addModel({ url: 'http://insecure.test/x.safetensors' })).toThrow(/https/);
    await L.removeModel('checkpoint', 'anime.safetensors');
    expect((await L.state()).extraModels).toEqual([]);
    await expect(L.removeModel('checkpoint', '../x.safetensors')).rejects.toThrow();

    // Same-character pack: an add-on zip (unpacked into custom_nodes) + 3 model files
    Object.assign(files, { 'https://codeload.test/ipa.zip': Buffer.from('zip'), 'https://hf.test/cv': Buffer.from('cv'), 'https://hf.test/ipa': Buffer.from('ip'), 'https://hf.test/cn': Buffer.from('cn') });
    expect(st2.packs[0]!.installed).toBe(false);
    L.installPack('character-sd15');
    const tp = await L.waitTask();
    expect(tp?.error).toBeUndefined();
    expect(L.hasPack('character-sd15')).toBe(true);
    expect(existsSync(join(L.modelDir('node'), 'ComfyUI_IPAdapter_plus', '__init__.py'))).toBe(true);
    expect(readFileSync(join(L.modelDir('clip_vision'), 'CLIP-ViT-H-14-laion2B-s32B-b79K.safetensors'), 'utf8')).toBe('cv');
    expect((await L.state()).packs[0]!.installed).toBe(true);
    expect(await L.deletePack('character-sd15')).toEqual(['node', 'cv', 'ipa', 'cn']);
    expect(L.hasPack('character-sd15')).toBe(false);
    expect(existsSync(join(L.modelDir('node'), 'ComfyUI_IPAdapter_plus'))).toBe(false);
    await L.remove();
    expect(existsSync(dir)).toBe(false);
  });

  it('refuses a damaged download and stops without an NVIDIA GPU', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lai-'));
    mkdirSync(join(dir, 'ComfyUI_windows_portable', 'python_embeded'), { recursive: true });
    writeFileSync(join(dir, 'install.json'), JSON.stringify({ version: 'v0.49.0', package: 'cu130' }));
    const ck = Buffer.from('good');
    const L = new LocalComfy({ dir, userdata: join(dir, 'ud'), fetch: fakeNet({ 'https://hf.test/ck.safetensors': Buffer.from('evil'), 'https://hf.test/lcm.safetensors': Buffer.from('l') }), models: models(ck, Buffer.from('l')), packs: PACKS,
      run: async (cmd, args) => (cmd === 'nvidia-smi' ? (args.length ? SMI_Q : SMI) : '') });
    L.install();
    expect((await L.waitTask())?.error).toMatch(/damaged/);
    expect(existsSync(join(L.modelDir('checkpoint'), 'test-ck.safetensors'))).toBe(false);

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
  it('starts ComfyUI on Generate, uses Fast mode (LCM) and stops it on shutdown', async () => {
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
      dir, userdata: join(base, 'userdata'), port: fc.port, models: models(Buffer.from('c'), Buffer.from('l')), packs: PACKS,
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
    mkdirSync(L.modelDir('checkpoint'), { recursive: true });
    mkdirSync(L.modelDir('lora'), { recursive: true });
    writeFileSync(join(L.modelDir('checkpoint'), 'test-ck.safetensors'), 'c');
    writeFileSync(join(L.modelDir('lora'), 'lcm-lora-sdv1-5.safetensors'), 'l');

    const { ProjectStore } = await import('../src/index.ts');
    const store = new ProjectStore({ root: join(base, 'projects'), template: join(import.meta.dirname, '../../../examples/starter-project'), trash: join(base, 'trash') });
    const p = await store.create('Local');
    const ai = new AiService({ userdata: join(base, 'userdata'), local: L, gameUrl: 'http://127.0.0.1:9/', platform: 'linux', comfyPollMs: 10 });
    const v = await ai.useLocal();
    expect(v.provider).toBe('comfyui');
    expect(v.comfyui.managed).toBe(true);
    expect(v.comfyui.base).toBe(512);
    await ai.patch({ comfyui: { checkpoint: 'test-ck.safetensors' } });
    expect(await ai.models()).toEqual(['test-ck.safetensors']);
    expect((await ai.test()).message).toMatch(/starts by itself/);

    const job = await ai.generate(p.id, store.dir(p.id), GenerateBody.parse({ prompt: 'a tiger', category: 'cards', shape: 'portrait' }));
    expect(job.status).toBe('done');
    expect(started).not.toBeNull();
    expect(started!).toContain('--lowvram');
    expect(started!).toContain(String(fc.port));
    const g = fc.graphs[0];
    expect(g['20'].class_type).toBe('LoraLoader');
    expect(g['3'].inputs).toMatchObject({ steps: 8, cfg: 1.5, sampler_name: 'lcm', scheduler: 'sgm_uniform' });
    expect(g['5'].inputs).toMatchObject({ width: 512, height: 768 });
    expect(job.model).toBe('test-ck.safetensors + fast');

    // Fast mode off → normal sampler, no LoRA
    await ai.patch({ comfyui: { fast: false } });
    await ai.generate(p.id, store.dir(p.id), GenerateBody.parse({ prompt: 'a tiger', category: 'cards', shape: 'square' }));
    expect(fc.graphs[1]['20']).toBeUndefined();
    expect(fc.graphs[1]['3'].inputs.steps).toBe(25);

    // Same character, new pose: refused until the pack is there, then IP-Adapter + OpenPose
    const charBody = GenerateBody.parse({ prompt: 'same warrior', category: 'cards', shape: 'portrait', ref: { job: job.id, i: 0 }, refMode: 'character', pose: 'lunge', likeness: 0.9 });
    await expect(ai.generate(p.id, store.dir(p.id), charBody)).rejects.toThrow(/Same character pack/);
    for (const [kind, f] of [['clip_vision', 'CLIP-ViT-H-14-laion2B-s32B-b79K.safetensors'], ['ipadapter', 'ip-adapter-plus_sd15.safetensors'], ['controlnet', 'control_lora_rank128_v11p_sd15_openpose_fp16.safetensors']] as const) {
      mkdirSync(L.modelDir(kind), { recursive: true }); writeFileSync(join(L.modelDir(kind), f), 'x');
    }
    mkdirSync(join(L.modelDir('node'), 'ComfyUI_IPAdapter_plus'), { recursive: true });
    writeFileSync(join(L.modelDir('node'), 'ComfyUI_IPAdapter_plus', '__init__.py'), '');
    expect((await ai.settings()).localCharacter).toBe(true);
    await ai.patch({ comfyui: { fast: true } });
    const cj = await ai.generate(p.id, store.dir(p.id), charBody);
    expect(cj.status).toBe('done');
    expect(cj.ref).toMatchObject({ mode: 'character', likeness: 0.9, pose: 'lunge' });
    expect(cj.fullPrompt).not.toContain('Use the reference image');
    expect(cj.fullPrompt).toContain('lunging forward');
    const cg = fc.graphs.at(-1);
    expect(cg['32']).toMatchObject({ class_type: 'IPAdapterAdvanced', inputs: { weight: 0.9, model: ['20', 0] } });
    expect(cg['42'].class_type).toBe('ControlNetApplyAdvanced');
    expect(cg['3'].inputs.model).toEqual(['32', 0]);
    expect(cg['3'].inputs.positive).toEqual(['42', 0]);
    expect(fc.uploads.slice(-2).map((u) => u.split('-')[1])).toEqual(['ref', 'pose']);
    // no pose: IP-Adapter only
    await ai.generate(p.id, store.dir(p.id), { ...charBody, pose: '' });
    expect(fc.graphs.at(-1)['42']).toBeUndefined();

    // Quality (SDXL Lightning): its own size and sampler, LCM not used; Same character without a pose model
    writeFileSync(join(L.modelDir('checkpoint'), 'DreamShaperXL_Lightning.safetensors'), 'x');
    await ai.patch({ comfyui: { checkpoint: 'DreamShaperXL_Lightning.safetensors' } });
    expect((await ai.settings()).localFamily).toBe('sdxl');
    expect((await ai.settings()).localCharacter).toBe(false);
    await ai.generate(p.id, store.dir(p.id), GenerateBody.parse({ prompt: 'A card for basic attack. Male character holding cyberpunk sword. The attire should be mixed.', category: 'cards', shape: 'portrait' }));
    const xg = fc.graphs.at(-1);
    expect(xg['3'].inputs).toMatchObject({ steps: 6, cfg: 2, sampler_name: 'dpmpp_sde', scheduler: 'karras' });
    expect(xg['5'].inputs).toMatchObject({ width: 832, height: 1216 });
    expect(xg['20']).toBeUndefined();
    expect(xg['6'].inputs.text).toMatch(/^\(1boy, solo male, man:1\.3\), .*male character holding cyberpunk sword, attire mixed/);
    expect(xg['7'].inputs.text).toContain('(1girl, woman, female, breasts:1.2)');
    await expect(ai.generate(p.id, store.dir(p.id), charBody)).rejects.toThrow(/pack for SDXL/);

    // a deleted model falls back to an installed one
    await ai.patch({ comfyui: { checkpoint: 'gone.safetensors' } });
    await ai.generate(p.id, store.dir(p.id), GenerateBody.parse({ prompt: 'x', shape: 'square' }));
    expect(fc.graphs.at(-1)['4'].inputs.ckpt_name).toBe('DreamShaperXL_Lightning.safetensors');

    expect(L.ownsProcess).toBe(true);
    ai.shutdown();
    expect(killed).toBe(true);
    fc.server.close();
  });
});

describe('pose presets', () => {
  it('draws OpenPose skeletons at any size and builds the character graph', async () => {
    const { POSES, posePng, poseSvg } = await import('../src/poses.ts');
    expect(POSES.length).toBeGreaterThanOrEqual(10);
    for (const p of POSES) expect(p.k).toHaveLength(18);
    const png = await posePng('lunge', 512, 768);
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect(poseSvg('standing', 768, 512)).toContain('width="768"');
    expect(() => poseSvg('nope', 10, 10)).toThrow();
    const g = characterWorkflow({ checkpoint: 'c', prompt: 'p', negative: 'n', seed: 1, width: 512, height: 768, n: 1, steps: 25, cfg: 6, sampler: 'euler', scheduler: 'normal', refImage: 'r.png', weight: 0.8, files: { clipVision: 'cv', ipadapter: 'ip', controlnet: 'cn' } }) as any;
    expect(g['32'].inputs.model).toEqual(['4', 0]);
    expect(g['20']).toBeUndefined();
    expect(g['3'].inputs.positive).toEqual(['6', 0]);
  });
});

describe('prompts for local models', () => {
  it('turns long sentences into tags and reads the gender', async () => {
    const { toTags, resolveGender, genderWords, familyOf, fluxWorkflow } = await import('../src/index.ts');
    expect(toTags('a fire tiger')).toBe('a fire tiger');
    expect(toTags('A card for basic attack. Male character holding cyberpunk sword. The attire should be mixed, scifi theme main with a little design touch of traditional malay attire. Background should inspire on dark dystopian.'))
      .toBe('card basic attack, male character holding cyberpunk sword, attire mixed, scifi theme with design touch traditional malay attire, background dark dystopian');
    expect(resolveGender('auto', 'Male character holding a sword')).toBe('male');
    expect(resolveGender('auto', 'a female knight')).toBe('female');
    expect(resolveGender('auto', 'a tiger spirit')).toBe('any');
    expect(resolveGender('female', 'a man')).toBe('female');
    expect(genderWords('male', 'flux')).toEqual({ pre: 'a male character (a man)', neg: '' });
    expect(genderWords('any', 'sd15')).toEqual({ pre: '', neg: '' });
    expect(familyOf('DreamShaperXL_Lightning.safetensors')).toBe('sdxl');
    expect(familyOf('juggernautXL_v9.safetensors')).toBe('sdxl');
    expect(familyOf('flux1-schnell-Q4_K_S.gguf')).toBe('flux');
    expect(familyOf('anything-v5.safetensors')).toBe('sd15');
    const g = fluxWorkflow({ files: { unet: 'u.gguf', t5: 't5.gguf', clipL: 'c.safetensors', vae: 'ae.safetensors' }, prompt: 'p', seed: 1, width: 640, height: 896, n: 1, steps: 4 }) as any;
    expect(g['1'].class_type).toBe('UnetLoaderGGUF');
    expect(g['10'].inputs).toMatchObject({ cfg: 1, steps: 4 });
  });
});
