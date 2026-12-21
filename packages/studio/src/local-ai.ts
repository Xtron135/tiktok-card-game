/**
 * Local AI (ComfyUI) managed by the Studio: one button installs a portable ComfyUI + a model into .local-ai\,
 * then the Studio starts it in the background when you press Generate and stops it when the Studio closes.
 *
 *   .local-ai\
 *     ComfyUI_windows_portable\        official portable build (embedded Python, no admin rights)
 *       ComfyUI\models\checkpoints\     DreamShaper 8 (default) + any model you add
 *       ComfyUI\models\loras\           LCM LoRA ("Fast mode": 6-8 steps instead of 25)
 *     downloads\                        half-finished downloads (resumed next time), removed when done
 *     7zr.exe                           official 7-Zip extractor (only if 7-Zip is not installed)
 *     install.json                      what was installed, when
 *
 * Nothing here runs until the user presses "Install local AI". Windows + NVIDIA only (the Studio targets Windows).
 */
import { execFile, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdir, readdir, rename, rm, stat, statfs, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import { join } from 'node:path';
import { readJson, StudioError } from './projects.ts';

type Fetch = typeof fetch;

/** Pinned ComfyUI release, so an update can't change the API under the Studio. */
export const COMFY_VERSION = 'v0.49.0';
const RELEASE = `https://github.com/Comfy-Org/ComfyUI/releases/download/${COMFY_VERSION}/`;
export const COMFY_PACKAGES = {
  /** Current NVIDIA drivers (CUDA 13). */
  cu130: { file: 'ComfyUI_windows_portable_nvidia.7z', bytes: 2_061_674_932, label: 'ComfyUI (CUDA 13)' },
  /** Older drivers / GTX 10-series. */
  cu126: { file: 'ComfyUI_windows_portable_nvidia_cu126.7z', bytes: 1_953_377_203, label: 'ComfyUI (CUDA 12.6, older drivers)' },
} as const;
export type PackageId = keyof typeof COMFY_PACKAGES;
/** Size on disk after extracting (measured for v0.49.0). */
export const COMFY_EXTRACTED_BYTES = 5_800_000_000;
const SEVEN_ZR_URL = 'https://www.7-zip.org/a/7zr.exe';
const PORTABLE = 'ComfyUI_windows_portable';

export type ModelKind = 'checkpoint' | 'lora' | 'clip_vision' | 'ipadapter' | 'controlnet' | 'node' | 'unet' | 'text_encoder' | 'vae';
/** Model family: decides sizes, sampler settings and which add-ons work. */
export type Family = 'sd15' | 'sdxl' | 'flux';
export const FAMILY_LABEL: Record<Family, string> = { sd15: 'Fast (SD 1.5)', sdxl: 'Quality (SDXL Lightning)', flux: 'Best (FLUX schnell, slow)' };
/** `node`: a ComfyUI add-on, downloaded as a zip and unpacked into custom_nodes/<file> (+ `pip` packages for ComfyUI's Python). */
export type LocalModel = { id: string; name: string; kind: ModelKind; file: string; url: string; bytes: number; sha256?: string; note: string; licence: string; recommended: boolean; family?: Family; pip?: string[] };
export type PackId = 'character-sd15' | 'character-sdxl' | 'flux';
/** Items installed together by one button. Shared items (e.g. CLIP Vision) are only deleted when no other installed pack needs them. */
export type LocalPack = { id: PackId; name: string; note: string; family: Family; items: string[] };
const HF = 'https://huggingface.co';
/** Curated models. Users can add any other .safetensors by URL. */
export const LOCAL_MODELS: LocalModel[] = [
  { id: 'dreamshaper8', name: 'DreamShaper 8', kind: 'checkpoint', family: 'sd15', file: 'DreamShaper_8_pruned.safetensors', url: `${HF}/Lykon/DreamShaper/resolve/main/DreamShaper_8_pruned.safetensors`,
    bytes: 2_132_625_894, sha256: '879db523c30d3b9017143d56705015e15a2cb5628762c11d086fed9538abd7fd', note: 'Fast. Painted fantasy / semi-realistic. 512 px, 4-15 s on a 4 GB GPU.', licence: 'CreativeML OpenRAIL-M (civitai.com/models/4384)', recommended: true },
  { id: 'lcm-sd15', name: 'LCM LoRA (Fast mode)', kind: 'lora', family: 'sd15', file: 'lcm-lora-sdv1-5.safetensors', url: `${HF}/latent-consistency/lcm-lora-sdv1-5/resolve/main/pytorch_lora_weights.safetensors`,
    bytes: 134_621_556, note: 'Makes SD 1.5 models draw in 6-8 steps instead of 25 (about 3x faster), slightly softer detail.', licence: 'OpenRAIL++', recommended: true },
  { id: 'dreamshaperxl-lightning', name: 'DreamShaper XL Lightning', kind: 'checkpoint', family: 'sdxl', file: 'DreamShaperXL_Lightning.safetensors', url: `${HF}/Lykon/dreamshaper-xl-lightning/resolve/main/DreamShaperXL_Lightning.safetensors`,
    bytes: 6_938_040_682, note: 'Quality. Same painted style, sharper, follows prompts much better (gender, clothes, objects). 1024 px, 6 steps; roughly 30-90 s on a 4 GB GPU (uses system RAM).', licence: 'CreativeML OpenRAIL++-M', recommended: false },
  // FLUX schnell (GGUF Q4, fits 4 GB VRAM + 16 GB RAM)
  { id: 'gguf-node', name: 'ComfyUI-GGUF (add-on)', kind: 'node', file: 'ComfyUI-GGUF', url: 'https://codeload.github.com/city96/ComfyUI-GGUF/zip/6ea2651e7df66d7585f6ffee804b20e92fb38b8a',
    bytes: 0, pip: ['gguf>=0.13.0', 'sentencepiece', 'protobuf'], note: 'Loads compressed (GGUF) models (pinned version, Jan 2026).', licence: 'Apache-2.0', recommended: false },
  { id: 'flux-schnell-q4', name: 'FLUX.1 schnell (GGUF Q4_K_S)', kind: 'unet', family: 'flux', file: 'flux1-schnell-Q4_K_S.gguf', url: `${HF}/city96/FLUX.1-schnell-gguf/resolve/main/flux1-schnell-Q4_K_S.gguf`,
    bytes: 6_780_000_000, note: 'Best prompt understanding and hands; 4 steps but heavy: roughly 1-3 min per image on a 4 GB GPU.', licence: 'Apache-2.0', recommended: false },
  { id: 't5-q4', name: 'T5-XXL text encoder (GGUF Q4_K_M)', kind: 'text_encoder', file: 't5-v1_1-xxl-encoder-Q4_K_M.gguf', url: `${HF}/city96/t5-v1_1-xxl-encoder-gguf/resolve/main/t5-v1_1-xxl-encoder-Q4_K_M.gguf`,
    bytes: 2_900_000_000, note: 'Reads the prompt for FLUX.', licence: 'Apache-2.0', recommended: false },
  { id: 'clip-l', name: 'CLIP-L text encoder', kind: 'text_encoder', file: 'clip_l.safetensors', url: `${HF}/comfyanonymous/flux_text_encoders/resolve/main/clip_l.safetensors`,
    bytes: 246_144_152, note: 'Second prompt reader for FLUX.', licence: 'MIT', recommended: false },
  { id: 'flux-vae', name: 'FLUX VAE', kind: 'vae', file: 'ae.safetensors', url: `${HF}/Comfy-Org/Lumina_Image_2.0_Repackaged/resolve/main/split_files/vae/ae.safetensors`,
    bytes: 335_304_388, note: 'Turns FLUX output into pixels.', licence: 'Apache-2.0', recommended: false },
  // "Same character, new pose": IP-Adapter keeps the look of the reference, OpenPose ControlNet sets the pose (SD 1.5)
  { id: 'ipadapter-node', name: 'IPAdapter Plus (add-on)', kind: 'node', file: 'ComfyUI_IPAdapter_plus', url: 'https://codeload.github.com/cubiq/ComfyUI_IPAdapter_plus/zip/a0f451a5113cf9becb0847b92884cb10cbdec0ef',
    bytes: 0, note: 'ComfyUI nodes that read a reference picture (pinned version, April 2025).', licence: 'GPL-3.0', recommended: false },
  { id: 'clip-vision-h', name: 'CLIP Vision ViT-H', kind: 'clip_vision', file: 'CLIP-ViT-H-14-laion2B-s32B-b79K.safetensors', url: `${HF}/h94/IP-Adapter/resolve/main/models/image_encoder/model.safetensors`,
    bytes: 2_528_373_448, note: 'Looks at the reference picture (shared by the SD 1.5 and SDXL packs).', licence: 'MIT', recommended: false },
  { id: 'ipadapter-plus-sd15', name: 'IP-Adapter Plus (SD 1.5)', kind: 'ipadapter', family: 'sd15', file: 'ip-adapter-plus_sd15.safetensors', url: `${HF}/h94/IP-Adapter/resolve/main/models/ip-adapter-plus_sd15.safetensors`,
    bytes: 98_183_288, note: 'Keeps the character\'s look from the reference.', licence: 'Apache-2.0', recommended: false },
  { id: 'openpose-sd15', name: 'OpenPose Control-LoRA (SD 1.5)', kind: 'controlnet', family: 'sd15', file: 'control_lora_rank128_v11p_sd15_openpose_fp16.safetensors', url: `${HF}/comfyanonymous/ControlNet-v1-1_fp16_safetensors/resolve/main/control_lora_rank128_v11p_sd15_openpose_fp16.safetensors`,
    bytes: 136_000_000, note: 'Puts the character in the pose you pick. Small version, kind to 4 GB GPUs.', licence: 'OpenRAIL', recommended: false },
  { id: 'ipadapter-plus-sdxl', name: 'IP-Adapter Plus (SDXL, ViT-H)', kind: 'ipadapter', family: 'sdxl', file: 'ip-adapter-plus_sdxl_vit-h.safetensors', url: `${HF}/h94/IP-Adapter/resolve/main/sdxl_models/ip-adapter-plus_sdxl_vit-h.safetensors`,
    bytes: 848_000_000, note: 'Keeps the character\'s look with SDXL models.', licence: 'Apache-2.0', recommended: false },
];
export const LOCAL_PACKS: LocalPack[] = [
  { id: 'flux', name: 'FLUX schnell (Best, slow)', family: 'flux', note: 'Model + text encoders + VAE + GGUF add-on.', items: ['gguf-node', 'flux-schnell-q4', 't5-q4', 'clip-l', 'flux-vae'] },
  { id: 'character-sd15', name: 'Same character pack (SD 1.5)', family: 'sd15', note: 'Same character, new pose with Fast models: look from the reference + 12 pose presets.', items: ['ipadapter-node', 'clip-vision-h', 'ipadapter-plus-sd15', 'openpose-sd15'] },
  { id: 'character-sdxl', name: 'Same character pack (SDXL)', family: 'sdxl', note: 'Same character with Quality models. The pose comes from your words (no pose skeleton for SDXL: the SDXL pose model is too big for 4 GB).', items: ['ipadapter-node', 'clip-vision-h', 'ipadapter-plus-sdxl'] },
];
/** Files the "Same character" workflow needs, per family (no pose model for SDXL). */
export const CHARACTER_FILES: Record<'sd15' | 'sdxl', { clipVision: string; ipadapter: string; controlnet?: string }> = {
  sd15: { clipVision: 'CLIP-ViT-H-14-laion2B-s32B-b79K.safetensors', ipadapter: 'ip-adapter-plus_sd15.safetensors', controlnet: 'control_lora_rank128_v11p_sd15_openpose_fp16.safetensors' },
  sdxl: { clipVision: 'CLIP-ViT-H-14-laion2B-s32B-b79K.safetensors', ipadapter: 'ip-adapter-plus_sdxl_vit-h.safetensors' },
};
export const FLUX_FILES = { unet: 'flux1-schnell-Q4_K_S.gguf', t5: 't5-v1_1-xxl-encoder-Q4_K_M.gguf', clipL: 'clip_l.safetensors', vae: 'ae.safetensors' } as const;
export const LCM_LORA = 'lcm-lora-sdv1-5.safetensors';
/** Family of a model file: curated list first, then the name (…XL… = SDXL, .gguf = FLUX), else SD 1.5. */
export function familyOf(file: string, models: LocalModel[] = LOCAL_MODELS): Family {
  const m = models.find((x) => x.file === file && x.family);
  if (m?.family) return m.family;
  if (/\.gguf$/i.test(file) || /flux/i.test(file)) return 'flux';
  return /xl|sdxl|pony|illustrious/i.test(file) ? 'sdxl' : 'sd15';
}
/** Free space needed for a fresh install with the recommended models (archive + extracted + models + margin). */
export function installNeedBytes(pkg: PackageId): number {
  return COMFY_PACKAGES[pkg].bytes + COMFY_EXTRACTED_BYTES + LOCAL_MODELS.filter((m) => m.recommended).reduce((n, m) => n + m.bytes, 0) + 1_000_000_000;
}

export type Gpu = { name: string; vramMB: number; driver: string; cuda: number | null };
/** Parse `nvidia-smi --query-gpu=name,memory.total,driver_version --format=csv,noheader,nounits` + the CUDA line of plain `nvidia-smi`. */
export function parseGpu(query: string, plain: string): Gpu | null {
  const line = query.split(/\r?\n/).map((l) => l.trim()).find(Boolean);
  if (!line) return null;
  const [name, mem, driver] = line.split(',').map((x) => x.trim());
  if (!name) return null;
  const m = /CUDA Version:\s*(\d+)\.(\d+)/i.exec(plain);
  // no CUDA line (newer nvidia-smi layouts): drivers 580+ support CUDA 13
  const major = Number((driver ?? '').split('.')[0]) || 0;
  return { name, vramMB: Number(mem) || 0, driver: driver ?? '', cuda: m ? Number(`${m[1]}.${m[2]}`) : major >= 580 ? 13 : null };
}
/** CUDA 13 build needs a driver that reports CUDA 13+; anything older gets the 12.6 build. */
export const pickPackage = (gpu: Gpu | null): PackageId => (gpu?.cuda != null && gpu.cuda >= 13 ? 'cu130' : 'cu126');
/** 'auto': --lowvram on cards with 6 GB or less (e.g. RTX 3050 4 GB). */
export function vramFlags(mode: 'auto' | 'low' | 'normal', gpu: Gpu | null): string[] {
  if (mode === 'low') return ['--lowvram'];
  if (mode === 'normal') return [];
  return gpu && gpu.vramMB > 0 && gpu.vramMB <= 6144 ? ['--lowvram'] : [];
}
/** A safe file name for a model the user adds by URL. */
export function modelFileName(url: string, name?: string): string {
  let base = (name ?? '').trim();
  if (!base) { try { base = decodeURIComponent(new URL(url).pathname.split('/').pop() ?? ''); } catch { base = ''; } }
  base = base.replace(/\.safetensors$/i, '').replace(/[^a-zA-Z0-9._ -]+/g, '').replace(/\s+/g, '_').replace(/^[.]+/, '').slice(0, 80);
  if (!base) throw new StudioError('Give the model a name');
  return `${base}.safetensors`;
}

export type Task = { kind: 'install' | 'model'; label: string; phase: string; done: number; total: number; error?: string; startedAt: number; finished?: boolean };
export type LocalState = {
  platformOk: boolean; gpu: Gpu | null; gpuError?: string; package: PackageId; installed: boolean; version: string | null; dir: string;
  diskFreeBytes: number | null; needBytes: number;
  running: boolean; external: boolean; starting: boolean; port: number; startError?: string;
  task: Task | null;
  models: (LocalModel & { installed: boolean })[];
  packs: (LocalPack & { installed: boolean; bytes: number; missingBytes: number })[];
  /** Models you can pick to draw with (checkpoints, and FLUX once its pack is complete). */
  brains: { file: string; name: string; family: Family; ready: boolean; note: string }[];
  usedBytes: number;
  /** Models on disk that are not in the curated list (added by URL or by hand). */
  extraModels: { kind: 'checkpoint' | 'lora'; file: string; bytes: number }[];
};
type Runner = (cmd: string, args: string[], onLine?: (line: string) => void, signal?: AbortSignal) => Promise<string>;

export type LocalOptions = {
  dir: string;
  userdata: string;
  platform?: string;
  port?: number;
  fetch?: Fetch;
  /** Tests: replaces execFile for nvidia-smi / 7-Zip. */
  run?: Runner;
  /** Tests: replaces spawning ComfyUI. */
  spawnComfy?: (py: string, args: string[], cwd: string) => ChildProcess;
  /** Tests: where an installed 7-Zip would be. */
  sevenZipPaths?: string[];
  startTimeoutMs?: number;
  /** Tests: replaces the curated model list / packs. */
  models?: LocalModel[];
  packs?: LocalPack[];
};

const defaultRun: Runner = (cmd, args, onLine, signal) => new Promise((ok, fail) => {
  const p = execFile(cmd, args, { windowsHide: true, maxBuffer: 64 * 1024 * 1024, ...(signal ? { signal } : {}) }, (e, out) => (e ? fail(e) : ok(String(out))));
  if (onLine) p.stdout?.on('data', (d: Buffer) => { for (const l of String(d).split(/[\r\n\b]+/)) if (l.trim()) onLine(l); });
});

export class LocalComfy {
  readonly o: LocalOptions;
  readonly port: number;
  #gpu: { at: number; gpu: Gpu | null; error?: string } | null = null;
  #task: Task | null = null;
  #abort: AbortController | null = null;
  #proc: ChildProcess | null = null;
  #starting: Promise<void> | null = null;
  #startError: string | undefined;
  #log: string[] = [];
  constructor(o: LocalOptions) { this.o = o; this.port = o.port ?? 8188; }
  get #f(): Fetch { return this.o.fetch ?? fetch; }
  get #run(): Runner { return this.o.run ?? defaultRun; }
  get models(): LocalModel[] { return this.o.models ?? LOCAL_MODELS; }
  get url(): string { return `http://127.0.0.1:${this.port}`; }
  get portableDir(): string { return join(this.o.dir, PORTABLE); }
  get #platformOk(): boolean { return (this.o.platform ?? process.platform) === 'win32' || !!this.o.run; }
  modelDir(kind: ModelKind): string {
    if (kind === 'node') return join(this.portableDir, 'ComfyUI', 'custom_nodes');
    return join(this.portableDir, 'ComfyUI', 'models', ({ checkpoint: 'checkpoints', lora: 'loras', clip_vision: 'clip_vision', ipadapter: 'ipadapter', controlnet: 'controlnet', unet: 'diffusion_models', text_encoder: 'text_encoders', vae: 'vae' } as const)[kind]);
  }
  isInstalled(m: Pick<LocalModel, 'kind' | 'file'>): boolean {
    return m.kind === 'node' ? existsSync(join(this.modelDir('node'), m.file, '__init__.py')) : existsSync(join(this.modelDir(m.kind), m.file));
  }
  get packs(): LocalPack[] { return this.o.packs ?? LOCAL_PACKS; }
  #pack(id: string): LocalPack { const p = this.packs.find((x) => x.id === id); if (!p) throw new StudioError('Unknown pack'); return p; }
  #items(p: LocalPack): LocalModel[] { return p.items.map((id) => this.models.find((m) => m.id === id)).filter((m): m is LocalModel => !!m); }
  /** Everything of a pack is on disk (quick, no GPU check). */
  hasPack(id: PackId): boolean { const ms = this.#items(this.#pack(id)); return ms.length > 0 && ms.every((m) => this.isInstalled(m)); }
  /** The "Same character" pack for a family, if it exists and is installed. */
  characterPack(f: Family): boolean { return f !== 'flux' && this.packs.some((p) => p.id === `character-${f}`) && this.hasPack(`character-${f}` as PackId); }
  get logFile(): string { return join(this.o.userdata, 'ai', 'comfyui.log'); }

  async gpu(force = false): Promise<{ gpu: Gpu | null; error?: string }> {
    if (this.#gpu && !force && Date.now() - this.#gpu.at < 60_000) return this.#gpu;
    try {
      const q = await this.#run('nvidia-smi', ['--query-gpu=name,memory.total,driver_version', '--format=csv,noheader,nounits']);
      const plain = await this.#run('nvidia-smi', []).catch(() => '');
      const gpu = parseGpu(q, plain);
      this.#gpu = gpu ? { at: Date.now(), gpu } : { at: Date.now(), gpu: null, error: 'No NVIDIA GPU found.' };
    } catch {
      this.#gpu = { at: Date.now(), gpu: null, error: 'No NVIDIA GPU found (nvidia-smi is missing). Local AI needs an NVIDIA card with an up-to-date driver.' };
    }
    return this.#gpu;
  }
  async installed(): Promise<{ version: string; package: PackageId } | null> {
    const f = join(this.o.dir, 'install.json');
    if (!existsSync(f) || !existsSync(join(this.portableDir, 'python_embeded'))) return null;
    try { return await readJson(f); } catch { return null; }
  }
  /** Is something answering on the ComfyUI port? */
  async reachable(ms = 1500): Promise<boolean> {
    try { const r = await this.#f(`${this.url}/system_stats`, { signal: AbortSignal.timeout(ms) }); void r.body?.cancel(); return r.ok; } catch { return false; }
  }
  async #files(kind: 'checkpoint' | 'lora'): Promise<{ file: string; bytes: number }[]> {
    const d = this.modelDir(kind);
    if (!existsSync(d)) return [];
    const out: { file: string; bytes: number }[] = [];
    for (const f of await readdir(d)) if (/\.(safetensors|ckpt)$/i.test(f)) out.push({ file: f, bytes: (await stat(join(d, f))).size });
    return out;
  }

  async state(): Promise<LocalState> {
    const { gpu, error } = this.#platformOk ? await this.gpu() : { gpu: null, error: 'Local AI setup is for Windows PCs.' };
    const inst = await this.installed();
    const pkg = inst?.package ?? pickPackage(gpu);
    let free: number | null = null;
    try { const s = await statfs(existsSync(this.o.dir) ? this.o.dir : join(this.o.dir, '..')); free = s.bavail * s.bsize; } catch { free = null; }
    const ck = await this.#files('checkpoint');
    const lo = await this.#files('lora');
    const have = new Set([...ck, ...lo].map((x) => x.file));
    const curated = new Set(this.models.map((m) => m.file));
    const mine = !!this.#proc && this.#proc.exitCode === null;
    const up = await this.reachable();
    return {
      platformOk: this.#platformOk, gpu, ...(error ? { gpuError: error } : {}), package: pkg, installed: !!inst, version: inst?.version ?? null, dir: this.o.dir,
      diskFreeBytes: free, needBytes: installNeedBytes(pkg),
      running: up, external: up && !mine, starting: !!this.#starting, port: this.port, ...(this.#startError ? { startError: this.#startError } : {}),
      task: this.#task,
      models: this.models.map((m) => ({ ...m, installed: m.kind === 'checkpoint' || m.kind === 'lora' ? have.has(m.file) : this.isInstalled(m) })),
      packs: this.packs.map((p) => { const it = this.#items(p); return { ...p, installed: this.hasPack(p.id), bytes: it.reduce((n, m) => n + m.bytes, 0), missingBytes: it.filter((m) => !this.isInstalled(m)).reduce((n, m) => n + m.bytes, 0) }; }),
      brains: [
        ...this.models.filter((m) => m.kind === 'checkpoint' && have.has(m.file)).map((m) => ({ file: m.file, name: m.name, family: m.family ?? familyOf(m.file), ready: true, note: m.note })),
        ...(this.packs.some((p) => p.id === 'flux') && this.hasPack('flux') ? [{ file: FLUX_FILES.unet, name: 'FLUX.1 schnell', family: 'flux' as const, ready: true, note: this.models.find((m) => m.file === FLUX_FILES.unet)?.note ?? '' }] : []),
        ...ck.filter((x) => !curated.has(x.file)).map((x) => ({ file: x.file, name: x.file, family: familyOf(x.file, this.models), ready: true, note: 'Added by you' })),
      ],
      usedBytes: await this.#usedBytes(),
      extraModels: [...ck.map((x) => ({ kind: 'checkpoint' as const, ...x })), ...lo.map((x) => ({ kind: 'lora' as const, ...x }))].filter((x) => !curated.has(x.file)),
    };
  }
  log(): string[] { return this.#log.slice(-300); }
  /** Size of .local-ai on disk. */
  async #usedBytes(): Promise<number> {
    const walk = async (d: string): Promise<number> => {
      let n = 0;
      let ents: import('node:fs').Dirent[];
      try { ents = await readdir(d, { withFileTypes: true }); } catch { return 0; }
      for (const e of ents) { const f = join(d, e.name); if (e.isDirectory()) n += await walk(f); else if (e.isFile()) n += (await stat(f).catch(() => ({ size: 0 }))).size; }
      return n;
    };
    const now = Date.now();
    if (this.#used && now - this.#used.at < 15_000) return this.#used.n;
    // models + add-ons are walked; ComfyUI itself (~70k files) counts as its measured size
    const n = existsSync(this.o.dir) ? await walk(join(this.portableDir, 'ComfyUI', 'models')) + await walk(this.modelDir('node')) + (existsSync(join(this.portableDir, 'python_embeded')) ? COMFY_EXTRACTED_BYTES : 0) + await walk(join(this.o.dir, 'downloads')) : 0;
    this.#used = { at: now, n };
    return n;
  }
  #used: { at: number; n: number } | null = null;

  /** Delete one curated item (model file or add-on). */
  async deleteItem(id: string): Promise<void> {
    if (this.#task && !this.#task.finished) throw new StudioError('Wait for the download to finish or press Cancel first.', 409);
    const m = this.models.find((x) => x.id === id);
    if (!m) throw new StudioError('Unknown model');
    if (m.kind === 'node') { this.stop(); await new Promise((ok) => setTimeout(ok, 300)); await rm(join(this.modelDir('node'), m.file), { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); }
    else await rm(join(this.modelDir(m.kind), m.file), { force: true });
    this.#used = null;
  }
  /** Delete a pack, keeping items another installed pack still needs (e.g. CLIP Vision). */
  async deletePack(id: PackId): Promise<string[]> {
    const p = this.#pack(id);
    const keep = new Set(this.packs.filter((o) => o.id !== id && this.hasPack(o.id)).flatMap((o) => o.items));
    const del = p.items.filter((i) => !keep.has(i));
    for (const i of del) await this.deleteItem(i);
    return del;
  }

  // ---------------------------------------------------------------- background tasks (one at a time)
  #begin(kind: Task['kind'], label: string): AbortSignal {
    if (this.#task && !this.#task.finished) throw new StudioError(`Busy: ${this.#task.label}. Wait for it or press Cancel.`, 409);
    this.#abort = new AbortController();
    this.#task = { kind, label, phase: 'Starting…', done: 0, total: 0, startedAt: Date.now() };
    return this.#abort.signal;
  }
  #runTask(fn: (signal: AbortSignal) => Promise<void>, signal: AbortSignal): void {
    void fn(signal).then(
      () => { if (this.#task) { this.#task.phase = 'Done'; this.#task.finished = true; } },
      (e: unknown) => { if (this.#task) { this.#task.error = signal.aborted ? 'Cancelled. Press the button again to continue (downloads resume).' : (e instanceof Error ? e.message : String(e)); this.#task.finished = true; } },
    );
  }
  cancel(): void { this.#abort?.abort(); }
  /** Tests: wait for the running task. */
  async waitTask(ms = 10_000): Promise<Task | null> {
    const until = Date.now() + ms;
    while (this.#task && !this.#task.finished && Date.now() < until) await new Promise((ok) => setTimeout(ok, 10));
    return this.#task;
  }

  /** Download with resume (Range) into downloads/, check size/sha256, then move into place. */
  async download(url: string, dest: string, signal: AbortSignal, o: { label: string; bytes?: number; sha256?: string | undefined }): Promise<void> {
    const t = this.#task;
    const dl = join(this.o.dir, 'downloads');
    await mkdir(dl, { recursive: true });
    const part = join(dl, `${dest.split(/[\\/]/).pop()}.part`);
    let have = existsSync(part) ? (await stat(part)).size : 0;
    if (t) { t.phase = `Downloading ${o.label}`; t.done = have; t.total = o.bytes ?? 0; }
    let r: Response;
    try { r = await this.#f(url, { headers: have ? { range: `bytes=${have}-` } : {}, signal, redirect: 'follow' }); }
    catch (e) { if (signal.aborted) throw e; throw new StudioError(`Could not download ${o.label}. Check your internet connection.`, 502); }
    if (r.status === 416 && have) { void r.body?.cancel(); }
    else {
      if (!r.ok || !r.body) throw new StudioError(`Download of ${o.label} failed (${r.status}).`, 502);
      if (have && r.status !== 206) have = 0; // server ignored Range: start over
      const len = Number(r.headers.get('content-length') ?? 0);
      if (t) { t.total = len ? have + len : (o.bytes ?? 0); t.done = have; }
      const ws = createWriteStream(part, { flags: have ? 'a' : 'w' });
      try {
        for await (const c of r.body as unknown as AsyncIterable<Uint8Array>) {
          if (!ws.write(c)) await once(ws, 'drain');
          if (t) t.done += c.byteLength;
        }
      } finally { ws.end(); await once(ws, 'close').catch(() => {}); }
    }
    if (o.sha256) {
      if (t) { t.phase = `Checking ${o.label}`; }
      const h = createHash('sha256');
      for await (const c of createReadStream(part)) h.update(c as Buffer);
      if (h.digest('hex') !== o.sha256) { await rm(part, { force: true }); throw new StudioError(`${o.label} was damaged while downloading. Press the button again to retry.`, 502); }
    }
    await mkdir(join(dest, '..'), { recursive: true });
    await rename(part, dest);
  }

  async #sevenZip(signal: AbortSignal): Promise<string> {
    const known = this.o.sevenZipPaths ?? ['C:\\Program Files\\7-Zip\\7z.exe', 'C:\\Program Files (x86)\\7-Zip\\7z.exe'];
    for (const p of known) if (existsSync(p)) return p;
    const local = join(this.o.dir, '7zr.exe');
    if (!existsSync(local)) await this.download(SEVEN_ZR_URL, local, signal, { label: '7-Zip extractor' });
    return local;
  }

  /** Download one curated item (model file, or an add-on zip unpacked into custom_nodes). */
  async #fetchItem(m: Pick<LocalModel, 'name' | 'kind' | 'file' | 'url' | 'bytes'> & { sha256?: string | undefined; pip?: string[] | undefined }, sig: AbortSignal): Promise<void> {
    if (this.isInstalled(m)) return;
    if (m.kind !== 'node') { await this.download(m.url, join(this.modelDir(m.kind), m.file), sig, { label: m.name, bytes: m.bytes, sha256: m.sha256 }); return; }
    const zip = join(this.o.dir, 'downloads', `${m.file}.zip`);
    if (!existsSync(zip)) await this.download(m.url, zip, sig, { label: m.name });
    const tmp = join(this.o.dir, 'downloads', `${m.file}-unzip`);
    await rm(tmp, { recursive: true, force: true });
    await mkdir(tmp, { recursive: true });
    if (this.#task) { this.#task.phase = `Unpacking ${m.name}`; this.#task.done = 0; this.#task.total = 0; }
    // .zip: Windows 10/11's own tar.exe reads zip (7zr.exe only reads .7z)
    const tar = (this.o.platform ?? process.platform) === 'win32' && process.env.SystemRoot ? join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar';
    await this.#run(tar, ['-xf', zip, '-C', tmp], undefined, sig);
    // GitHub zips hold one folder named <repo>-<commit>
    const inner = (await readdir(tmp)).map((d) => join(tmp, d));
    const src = inner.length === 1 && !existsSync(join(tmp, '__init__.py')) ? inner[0]! : tmp;
    if (!existsSync(join(src, '__init__.py'))) throw new StudioError(`${m.name}: the download does not look like a ComfyUI add-on.`, 502);
    const dest = join(this.modelDir('node'), m.file);
    await mkdir(this.modelDir('node'), { recursive: true });
    await rm(dest, { recursive: true, force: true });
    await rename(src, dest);
    await rm(tmp, { recursive: true, force: true });
    await rm(zip, { force: true });
    if (m.pip?.length) {
      // the add-on needs Python packages: install them into ComfyUI's own (embedded) Python
      if (this.#task) this.#task.phase = `Installing Python packages for ${m.name}`;
      try { await this.#run(join(this.portableDir, 'python_embeded', 'python.exe'), ['-s', '-m', 'pip', 'install', '--no-warn-script-location', ...m.pip], undefined, sig); }
      catch (e) { await rm(dest, { recursive: true, force: true }); throw new StudioError(`Could not install Python packages for ${m.name}: ${e instanceof Error ? e.message.slice(0, 300) : e}`, 502); }
    }
    this.#used = null;
  }

  /** Download a pack. ComfyUI restarts (on the next Generate) to load new add-ons. */
  installPack(id: PackId): Task {
    const p = this.#pack(id);
    const items = this.#items(p);
    const signal = this.#begin('model', `Downloading ${p.name}`);
    this.#runTask(async (sig) => {
      if (!(await this.installed())) throw new StudioError('Install local AI first.', 409);
      let newNode = false;
      for (const m of items) { if (m.kind === 'node' && !this.isInstalled(m)) newNode = true; await this.#fetchItem(m, sig); }
      await rm(join(this.o.dir, 'downloads'), { recursive: true, force: true }).catch(() => {});
      if (newNode) this.stop(); // started again (with the add-on) on the next Generate
    }, signal);
    return this.#task!;
  }

  /** Install ComfyUI portable + recommended models (runs in the background; poll state().task). */
  install(): Task {
    if (!this.#platformOk) throw new StudioError('Local AI setup is for Windows PCs.', 409);
    const signal = this.#begin('install', 'Installing local AI');
    this.#runTask(async (sig) => {
      const { gpu, error } = await this.gpu(true);
      if (!gpu) throw new StudioError(error ?? 'No NVIDIA GPU found.', 409);
      const inst = await this.installed();
      const pkgId = inst?.package ?? pickPackage(gpu);
      const pkg = COMFY_PACKAGES[pkgId];
      if (!inst) {
        await mkdir(this.o.dir, { recursive: true });
        const s = await statfs(this.o.dir);
        const need = installNeedBytes(pkgId);
        if (s.bavail * s.bsize < need) throw new StudioError(`Not enough disk space: need about ${gb(need)} GB free on this drive, have ${gb(s.bavail * s.bsize)} GB.`, 409);
        const archive = join(this.o.dir, 'downloads', pkg.file);
        if (!existsSync(archive)) await this.download(RELEASE + pkg.file, archive, sig, { label: pkg.label, bytes: pkg.bytes });
        const z = await this.#sevenZip(sig);
        const t = this.#task!;
        t.phase = 'Unpacking ComfyUI (a few minutes)'; t.done = 0; t.total = 100;
        await rm(this.portableDir, { recursive: true, force: true }); // half-unpacked leftovers
        await this.#run(z, ['x', '-y', '-bsp1', `-o${this.o.dir}`, archive], (l) => { const m = /(\d{1,3})%/.exec(l); if (m) t.done = Number(m[1]); }, sig);
        if (!existsSync(join(this.portableDir, 'python_embeded'))) throw new StudioError('Unpacking finished but ComfyUI is not where it should be. Press Install again.', 500);
        await rm(archive, { force: true });
        await writeFile(join(this.o.dir, 'install.json'), JSON.stringify({ version: COMFY_VERSION, package: pkgId, at: new Date().toISOString() }, null, 2));
      }
      for (const m of this.models.filter((x) => x.recommended)) await this.#fetchItem(m, sig);
      await rm(join(this.o.dir, 'downloads'), { recursive: true, force: true }).catch(() => {});
    }, signal);
    return this.#task!;
  }

  /** Download one more model: a curated id, or any https .safetensors URL. */
  addModel(p: { id?: string | undefined; url?: string | undefined; name?: string | undefined; kind?: 'checkpoint' | 'lora' | undefined }): Task {
    let m: Pick<LocalModel, 'name' | 'kind' | 'file' | 'url' | 'bytes'> & { sha256?: string | undefined };
    let newNode = false;
    if (p.id) {
      const c = this.models.find((x) => x.id === p.id);
      if (!c) throw new StudioError('Unknown model');
      m = c;
      newNode = c.kind === 'node' && !this.isInstalled(c);
    } else {
      let u: URL;
      try { u = new URL(p.url ?? ''); } catch { throw new StudioError('Paste the full https link to a .safetensors file'); }
      if (u.protocol !== 'https:') throw new StudioError('The model link must start with https://');
      if (u.hostname === 'huggingface.co') u.pathname = u.pathname.replace('/blob/', '/resolve/'); // page link → file link
      const file = modelFileName(u.toString(), p.name);
      m = { name: file, kind: p.kind ?? 'checkpoint', file, url: u.toString(), bytes: 0 };
    }
    const signal = this.#begin('model', `Downloading ${m.name}`);
    this.#runTask(async (sig) => {
      if (!(await this.installed())) throw new StudioError('Install local AI first.', 409);
      await this.#fetchItem(m, sig);
      if (newNode) this.stop();
    }, signal);
    return this.#task!;
  }
  async removeModel(kind: 'checkpoint' | 'lora', file: string): Promise<void> {
    if (!/^[\w.\- ]+\.(safetensors|ckpt)$/i.test(file)) throw new StudioError('Bad model file name');
    await rm(join(this.modelDir(kind), file), { force: true });
  }

  // ---------------------------------------------------------------- ComfyUI process
  /** Start ComfyUI if it is not running yet; resolves when it answers. */
  async ensureRunning(vram: 'auto' | 'low' | 'normal' = 'auto'): Promise<void> {
    if (await this.reachable()) return;
    if (!(await this.installed())) throw new StudioError('Local AI is not installed yet. Press "Install local AI" first.', 409);
    this.#starting ??= this.#start(vram).finally(() => { this.#starting = null; });
    return this.#starting;
  }
  async #start(vram: 'auto' | 'low' | 'normal'): Promise<void> {
    this.#startError = undefined;
    const { gpu } = await this.gpu();
    const py = join(this.portableDir, 'python_embeded', 'python.exe');
    const args = ['-s', join('ComfyUI', 'main.py'), '--listen', '127.0.0.1', '--port', String(this.port), '--disable-auto-launch', ...vramFlags(vram, gpu)];
    this.#log = [`> python ${args.join(' ')}`];
    await mkdir(join(this.o.userdata, 'ai'), { recursive: true });
    const logStream = createWriteStream(this.logFile, { flags: 'w' });
    const proc = this.o.spawnComfy ? this.o.spawnComfy(py, args, this.portableDir)
      : spawn(py, args, { cwd: this.portableDir, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8' } });
    this.#proc = proc;
    const onData = (d: Buffer) => { logStream.write(d); for (const l of String(d).split(/\r?\n/)) if (l.trim()) this.#log.push(l); if (this.#log.length > 600) this.#log.splice(0, this.#log.length - 300); };
    proc.stdout?.on('data', onData);
    proc.stderr?.on('data', onData);
    proc.on('exit', (code) => { this.#log.push(`[ComfyUI stopped${code != null ? `, code ${code}` : ''}]`); logStream.end(); if (this.#proc === proc) this.#proc = null; });
    proc.on('error', (e) => { this.#log.push(`[could not start: ${e.message}]`); });
    const until = Date.now() + (this.o.startTimeoutMs ?? 240_000);
    while (Date.now() < until) {
      if (proc.exitCode !== null || this.#proc !== proc) {
        const tail = this.#log.filter((l) => /error|exception|out of memory|cuda/i.test(l)).slice(-2).join(' / ');
        this.#startError = `ComfyUI stopped while starting${tail ? `: ${tail.slice(0, 300)}` : ''}. See "Show log".`;
        throw new StudioError(this.#startError, 502);
      }
      if (await this.reachable(1000)) return;
      await new Promise((ok) => setTimeout(ok, 700));
    }
    this.stop();
    this.#startError = 'ComfyUI took too long to start (4 min). See "Show log".';
    throw new StudioError(this.#startError, 504);
  }
  /** Stop the ComfyUI this Studio started (never one the user started by hand). */
  stop(): boolean {
    const p = this.#proc;
    if (!p || p.exitCode !== null || !p.pid) return false;
    if ((this.o.platform ?? process.platform) === 'win32' && !this.o.spawnComfy) spawnSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { windowsHide: true });
    else p.kill();
    this.#proc = null;
    return true;
  }
  get ownsProcess(): boolean { return !!this.#proc && this.#proc.exitCode === null; }

  /** Delete .local-ai entirely (ComfyUI + models). */
  async remove(): Promise<void> {
    if (this.#task && !this.#task.finished) throw new StudioError('Wait for the download to finish or press Cancel first.', 409);
    this.stop();
    await new Promise((ok) => setTimeout(ok, 500));
    try { await rm(this.o.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 400 }); }
    catch { throw new StudioError('Could not delete everything (a file is still in use). Close ComfyUI windows and try again.', 409); }
    this.#task = null;
  }
}

const gb = (n: number) => (Math.round((n / 1e9) * 10) / 10).toString();

/**
 * Live progress of a ComfyUI job from its websocket (messages for our client id).
 * Works with the Studio-managed ComfyUI and with one the user runs by hand.
 */
export class ComfyProgress {
  value = 0;
  max = 0;
  phase = '';
  #ws: WebSocket | null = null;
  open(httpUrl: string, clientId: string): void {
    this.close();
    this.value = 0; this.max = 0; this.phase = 'Waiting for ComfyUI…';
    const WS = (globalThis as { WebSocket?: typeof WebSocket }).WebSocket;
    if (!WS) return;
    try {
      const u = new URL(httpUrl);
      u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
      u.pathname = `${u.pathname.replace(/\/$/, '')}/ws`;
      u.search = `clientId=${encodeURIComponent(clientId)}`;
      const ws = new WS(u.toString());
      this.#ws = ws;
      ws.onmessage = (ev: MessageEvent) => {
        if (typeof ev.data !== 'string') return;
        try {
          const m = JSON.parse(ev.data) as { type?: string; data?: { value?: number; max?: number; node?: string | null } };
          if (m.type === 'progress' && typeof m.data?.value === 'number') { this.value = m.data.value; this.max = m.data.max ?? 0; this.phase = 'Drawing'; }
          else if (m.type === 'execution_start') this.phase = 'Loading model…';
          else if (m.type === 'executing' && m.data?.node == null) this.phase = 'Saving…';
        } catch { /* ignore */ }
      };
      ws.onerror = () => {};
    } catch { /* progress is optional */ }
  }
  close(): void { try { this.#ws?.close(); } catch { /* ignore */ } this.#ws = null; }
}
