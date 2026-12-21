/**
 * Optional AI image plugin (Phase 9). OFF by default; nothing here runs unless the user turns it on in Studio.
 *
 * Providers (one interface, three kinds):
 *  - puter       sign in with a Puter account in the browser (no API key). Runs IN THE STUDIO PAGE via Puter.js;
 *                the server only plans the job and stores the images the page sends back.
 *  - openrouter  "Login with OpenRouter" (OAuth PKCE): OpenRouter hands us a key after the user logs in; it is
 *                saved DPAPI-encrypted in userdata/settings/ai.json, never in a project, never sent to the page.
 *  - comfyui     a local ComfyUI (http://127.0.0.1:8188): free, no account, needs a decent GPU.
 *
 * Generated images wait in userdata/ai/jobs/<job>/ (history, last MAX_JOBS jobs). "Keep" copies one into the
 * project's asset library with its prompt/seed/model in the asset metadata (source: 'ai').
 * Live guard: while the game (port 7420) is running, generation is refused unless the user allows it, and then
 * only one job at a time with a gap between jobs, so a stream never stutters because of the Studio.
 */
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { z } from 'zod';
import { AssetLibrary, CATEGORIES, type AssetCategory, type AssetMeta } from './assets.ts';
import { readJson, StudioError, writeJson } from './projects.ts';
import { hasSecret, protect, unprotect, type StoredSecret } from './secret.ts';
import { CHARACTER_FILES, ComfyProgress, FLUX_FILES, LCM_LORA, LOCAL_MODELS, LocalComfy, familyOf, type Family } from './local-ai.ts';
import { getPose, posePng } from './poses.ts';

export const PROVIDERS = ['puter', 'openrouter', 'comfyui'] as const;
export type ProviderId = (typeof PROVIDERS)[number];
export const SHAPES = ['square', 'portrait', 'landscape'] as const;
export type Shape = (typeof SHAPES)[number];
export const MAX_JOBS = 10;
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;

/** Suggested models (the user can type any other id the provider offers). */
export const PUTER_MODELS = ['gpt-image-2.6-flare', 'gemini-3.1-flash-image', 'google/gemini-3-pro-image', 'black-forest-labs/flux-2-pro', 'x-ai/grok-imagine-image-2.0', 'stability-ai/stable-diffusion-3.5-medium'];
export const OPENROUTER_MODELS = ['google/gemini-2.5-flash-image', 'openai/gpt-image-2.6-flare', 'bytedance-seed/seedream-4.5'];

// ---------------------------------------------------------------- settings (userdata/settings/ai.json)

const Settings = z.object({
  enabled: z.boolean().prefault(false),
  provider: z.enum(PROVIDERS).prefault('puter'),
  puter: z.object({ model: z.string().max(120).prefault('gpt-image-2.6-flare'), quality: z.string().max(10).prefault('low') }).prefault({}),
  openrouter: z.object({ model: z.string().max(120).prefault('google/gemini-2.5-flash-image'), quality: z.string().max(10).prefault('auto') }).prefault({}),
  comfyui: z.object({
    url: z.string().max(200).prefault('http://127.0.0.1:8188'),
    checkpoint: z.string().max(300).prefault(''),
    base: z.number().int().min(256).max(2048).prefault(1024),
    steps: z.number().int().min(1).max(150).prefault(25),
    cfg: z.number().min(1).max(30).prefault(6),
    sampler: z.string().max(60).prefault('euler'),
    scheduler: z.string().max(60).prefault('normal'),
    /** Optional API-format workflow JSON with {{prompt}} {{negative}} {{seed}} {{width}} {{height}} placeholders. */
    workflow: z.string().max(500_000).prefault(''),
    /** Use the ComfyUI the Studio installed in .local-ai (started/stopped by the Studio). */
    managed: z.boolean().prefault(false),
    /** Fast mode: LCM LoRA, 8 steps, CFG 1.5 (managed install only). */
    fast: z.boolean().prefault(true),
    /** GPU memory mode for the managed ComfyUI: auto = --lowvram on 6 GB cards or smaller. */
    vram: z.enum(['auto', 'low', 'normal']).prefault('auto'),
  }).prefault({}),
  /** Allow generating while the game is running (one job at a time, with a gap). */
  allowWhileLive: z.boolean().prefault(false),
});
export type AiSettings = z.infer<typeof Settings>;
type Stored = AiSettings & { openrouterKey?: StoredSecret; openrouterUser?: string; savedAt?: string };
export type AiSettingsView = AiSettings & { openrouterConnected: boolean; models: { puter: string[]; openrouter: string[] };
  /** Local AI: family of the chosen model, and whether its "Same character" pack (and pose model) is installed. */
  localFamily: Family; localCharacter: boolean; localPose: boolean };

export const SettingsPatch = z.object({
  enabled: z.boolean().optional(),
  provider: z.enum(PROVIDERS).optional(),
  puter: z.object({ model: z.string().min(1).max(120).optional(), quality: z.string().max(10).optional() }).optional(),
  openrouter: z.object({ model: z.string().min(1).max(120).optional(), quality: z.string().max(10).optional() }).optional(),
  comfyui: z.object({
    url: z.string().max(200).optional(), checkpoint: z.string().max(300).optional(), base: z.number().int().min(256).max(2048).optional(),
    steps: z.number().int().min(1).max(150).optional(), cfg: z.number().min(1).max(30).optional(), sampler: z.string().max(60).optional(),
    scheduler: z.string().max(60).optional(), workflow: z.string().max(500_000).optional(),
    managed: z.boolean().optional(), fast: z.boolean().optional(), vram: z.enum(['auto', 'low', 'normal']).optional(),
  }).optional(),
  allowWhileLive: z.boolean().optional(),
  /** '' = log out of OpenRouter (forget the key). */
  openrouterKey: z.literal('').optional(),
});

// ---------------------------------------------------------------- per-project style (presentation/ai-style.json)

export const StyleDoc = z.object({
  style: z.string().max(1000).prefault('painted fantasy game art, Malay folklore setting, rich colours, clean shapes, soft rim light'),
  negative: z.string().max(1000).prefault('text, letters, watermark, signature, frame, blurry, extra fingers'),
  templates: z.record(z.string(), z.string().max(600)).prefault({}),
});
export type AiStyle = z.infer<typeof StyleDoc>;
export const DEFAULT_TEMPLATES: Record<AssetCategory, string> = {
  cards: 'full-bleed vertical card illustration of {subject}, subject in the upper middle, dramatic action pose, detailed background, no text',
  monsters: 'full body monster portrait of {subject}, facing left, menacing, plain dark background',
  characters: 'full body hero portrait of {subject}, facing right, confident pose, plain background',
  backgrounds: 'wide landscape background of {subject}, no characters, depth, atmospheric',
  icons: 'game icon of {subject}, single object, bold silhouette, centred, plain background',
  events: 'story scene illustration of {subject}, cinematic, storybook mood',
  ui: '{subject}, game user interface element, clean, flat',
};

export async function readStyle(projectDir: string): Promise<AiStyle> {
  const f = join(projectDir, 'presentation', 'ai-style.json');
  let raw: unknown = {};
  if (existsSync(f)) { try { raw = await readJson(f); } catch { raw = {}; } }
  const r = StyleDoc.safeParse(raw);
  const s = r.success ? r.data : StyleDoc.parse({});
  return { ...s, templates: { ...DEFAULT_TEMPLATES, ...s.templates } };
}
export async function saveStyle(projectDir: string, doc: unknown): Promise<AiStyle> {
  const r = StyleDoc.safeParse(doc);
  if (!r.success) throw new StudioError(r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  await writeJson(join(projectDir, 'presentation', 'ai-style.json'), r.data);
  return readStyle(projectDir);
}

/** "{style}. {template with subject}" — what is actually sent to the provider. */
export function fullPrompt(style: AiStyle, category: string, subject: string, useStyle: boolean): string {
  const s = subject.trim();
  if (!useStyle) return s;
  const t = style.templates[category] ?? '{subject}';
  const body = t.includes('{subject}') ? t.replaceAll('{subject}', s) : `${s}, ${t}`;
  return [body, style.style.trim()].filter(Boolean).join('. ');
}

// ---------------------------------------------------------------- prompt helpers for local (SD) models

export const GENDERS = ['auto', 'any', 'male', 'female'] as const;
export type Gender = (typeof GENDERS)[number];
/** 'auto': read it from the words ("male", "man", "boy" / "female", "woman", "girl"). */
export function resolveGender(g: Gender, text: string): 'any' | 'male' | 'female' {
  if (g !== 'auto') return g;
  const t = ` ${text.toLowerCase()} `;
  const fem = /\b(female|woman|women|girl|lady|queen|princess|heroine|she|her)\b/.test(t);
  const mal = /\b(male|man|men|boy|guy|king|prince|hero|he|his|him)\b/.test(t);
  return mal && !fem ? 'male' : fem && !mal ? 'female' : 'any';
}
/** Words put first (weighted for SD models, plain for FLUX / online models) and words to avoid. */
export function genderWords(g: 'any' | 'male' | 'female', family: Family | 'online'): { pre: string; neg: string } {
  if (g === 'any') return { pre: '', neg: '' };
  const sd = family === 'sd15' || family === 'sdxl';
  if (g === 'male') return sd ? { pre: '(1boy, solo male, man:1.3)', neg: '(1girl, woman, female, breasts:1.2)' } : { pre: 'a male character (a man)', neg: '' };
  return sd ? { pre: '(1girl, solo female, woman:1.3)', neg: '(1boy, man, male, beard:1.2)' } : { pre: 'a female character (a woman)', neg: '' };
}
const STOP = new Set(('a an the should be is are was were will would could can may might must it its this that these those there here very really just some for to of on in at by from as about into ' +
  'please make create draw generate show showing want need like etc little bit inspire inspired main also so then than which who whose while where when has have had do does did i we you they me my our your').split(' '));
/**
 * SD 1.5 / SDXL read prompts as short tags; long sentences dilute the important words (e.g. "male").
 * "A card for basic attack. Male character holding a sword. The attire should be scifi." →
 * "card basic attack, male character holding sword, attire scifi". Short prompts are left alone.
 */
export function toTags(text: string): string {
  const t = text.trim();
  if (t.split(/\s+/).length <= 12 && !/[.;!?]\s/.test(t)) return t;
  return t.split(/[.;:!?\n]+|,|\band\b/i)
    .map((c) => c.toLowerCase().replace(/[^\p{L}\p{N}\s'()-]/gu, ' ').split(/\s+/).filter((w) => w && !STOP.has(w)).join(' ').trim())
    .filter((c) => c.length > 1).join(', ');
}
/** Image size per local model family (SD 1.5 keeps the user's base, normally 512). */
export const familyBase = (f: Family, base: number) => (f === 'sdxl' ? 1024 : f === 'flux' ? 768 : base);

export function shapeSize(shape: Shape, base = 1024): { width: number; height: number; aspect: string } {
  const r64 = (n: number) => Math.max(64, Math.round(n / 64) * 64);
  // SD 1.5 sizes (512 base): keep the short side at 512 and make the long side 768, the size those models know best
  if (base <= 640 && shape !== 'square') { const long = r64(base * 1.5); return shape === 'portrait' ? { width: base, height: long, aspect: '2:3' } : { width: long, height: base, aspect: '3:2' }; }
  if (shape === 'portrait') return { width: r64(base * 0.8125), height: r64(base * 1.1875), aspect: '2:3' };
  if (shape === 'landscape') return { width: r64(base * 1.1875), height: r64(base * 0.8125), aspect: '3:2' };
  return { width: base, height: base, aspect: '1:1' };
}

// ---------------------------------------------------------------- providers

/** `ref`: a reference image (PNG) to keep the same character/design; `strength` = how much ComfyUI may change it (0.3-0.95). */
export type GenRequest = { prompt: string; negative: string; shape: Shape; n: number; seed: number; transparent: boolean; ref?: Uint8Array | undefined; strength?: number | undefined;
  /** ComfyUI "Same character, new pose": IP-Adapter weight + optional OpenPose skeleton (PNG at the output size). */
  character?: { weight: number; pose?: Uint8Array | undefined; poseStrength: number } | undefined };
export const REF_HINT = 'Use the reference image: keep the exact same character design (face, hair, body, outfit, colours, weapon and style). ';
const dataUrl = (png: Uint8Array) => `data:image/png;base64,${Buffer.from(png).toString('base64')}`;
export type GenImage = { data: Uint8Array };
export type GenResult = { images: GenImage[]; model: string };
type Fetch = typeof fetch;

export type Usage = {
  provider: ProviderId; currency?: 'USD'; limit?: number | null; remaining?: number | null; reset?: string | null;
  usedToday?: number | null; usedMonth?: number | null; usedTotal?: number | null; freeTier?: boolean;
  gpu?: string | null; vramFreeGB?: number | null; vramTotalGB?: number | null; note?: string;
};

export interface ImageProvider {
  readonly id: ProviderId;
  /** Check the connection; returns a short human message (and e.g. the ComfyUI checkpoint list). */
  test(): Promise<{ ok: boolean; message: string; checkpoints?: string[] }>;
  generate(req: GenRequest, signal?: AbortSignal): Promise<GenResult>;
}

async function readErr(r: Response): Promise<string> {
  const t = await r.text().catch(() => '');
  try { const j = JSON.parse(t) as { error?: { message?: string } | string; message?: string }; const e = typeof j.error === 'string' ? j.error : j.error?.message ?? j.message; if (e) return String(e).slice(0, 300); } catch { /* not JSON */ }
  return (t || r.statusText).slice(0, 300);
}
function decodeDataUrl(s: string): Uint8Array | null {
  const m = /^data:image\/[a-z0-9.+-]+;base64,(.+)$/i.exec(s);
  return m ? new Uint8Array(Buffer.from(m[1]!, 'base64')) : null;
}
/** Download an image by URL (https only, or a data: URL), size-capped. */
export async function fetchImage(url: string, f: Fetch = fetch): Promise<Uint8Array> {
  const d = decodeDataUrl(url);
  if (d) return d;
  let u: URL;
  try { u = new URL(url); } catch { throw new StudioError('Bad image URL'); }
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(u.hostname))) throw new StudioError('Image URL must be https');
  const r = await f(u, { signal: AbortSignal.timeout(60_000) });
  if (!r.ok) throw new StudioError(`Could not download the image (${r.status})`, 502);
  const buf = new Uint8Array(await r.arrayBuffer());
  if (buf.byteLength > MAX_IMAGE_BYTES) throw new StudioError('Image too big', 502);
  return buf;
}

export class OpenRouterProvider implements ImageProvider {
  readonly id = 'openrouter' as const;
  readonly o: { key: string | undefined; model: string; quality: string; base?: string; fetch?: Fetch };
  constructor(o: OpenRouterProvider['o']) { this.o = o; }
  get #base() { return (this.o.base ?? 'https://openrouter.ai').replace(/\/$/, ''); }
  get #f() { return this.o.fetch ?? fetch; }
  #key(): string { if (!this.o.key) throw new StudioError('Not logged in to OpenRouter. Press "Login with OpenRouter" first.', 409); return this.o.key; }
  async test() {
    const r = await this.#f(`${this.#base}/api/v1/key`, { headers: { authorization: `Bearer ${this.#key()}` }, signal: AbortSignal.timeout(15_000) });
    if (!r.ok) return { ok: false, message: `OpenRouter said: ${await readErr(r)}` };
    const j = await r.json().catch(() => ({})) as { data?: { limit_remaining?: number | null; usage?: number } };
    const left = j.data?.limit_remaining;
    return { ok: true, message: `Connected to OpenRouter${typeof left === 'number' ? ` (key limit left: $${left.toFixed(2)})` : ''}. Images are paid from your OpenRouter credits.` };
  }
  /** Spending info for this login's key (account balance needs a management key, which we don't have). */
  async usage(): Promise<Usage> {
    const r = await this.#f(`${this.#base}/api/v1/key`, { headers: { authorization: `Bearer ${this.#key()}` }, signal: AbortSignal.timeout(15_000) });
    if (r.status === 401) throw new StudioError('OpenRouter login expired. Press "Login with OpenRouter" again.', 409);
    if (!r.ok) throw new StudioError(`OpenRouter said: ${await readErr(r)}`, 502);
    const d = ((await r.json()) as { data?: Record<string, unknown> }).data ?? {};
    const num = (k: string) => (typeof d[k] === 'number' ? (d[k] as number) : null);
    return { provider: 'openrouter', currency: 'USD', limit: num('limit'), remaining: num('limit_remaining'), reset: typeof d.limit_reset === 'string' ? d.limit_reset : null,
      usedToday: num('usage_daily'), usedMonth: num('usage_monthly'), usedTotal: num('usage'), freeTier: d.is_free_tier === true };
  }
  async models(): Promise<string[]> {
    const r = await this.#f(`${this.#base}/api/v1/images/models`, { headers: this.o.key ? { authorization: `Bearer ${this.o.key}` } : {}, signal: AbortSignal.timeout(15_000) });
    if (!r.ok) throw new StudioError(`OpenRouter said: ${await readErr(r)}`, 502);
    const j = await r.json() as { data?: { id?: string }[] };
    return (j.data ?? []).map((m) => String(m.id ?? '')).filter(Boolean).sort();
  }
  async generate(req: GenRequest, signal?: AbortSignal): Promise<GenResult> {
    const body: Record<string, unknown> = { model: this.o.model, prompt: req.negative ? `${req.prompt}\n\nAvoid: ${req.negative}` : req.prompt, n: req.n, aspect_ratio: shapeSize(req.shape).aspect, seed: req.seed, output_format: 'png', response_format: 'b64_json' };
    if (this.o.quality && this.o.quality !== 'auto') body.quality = this.o.quality;
    if (req.transparent) body.background = 'transparent';
    if (req.ref) body.input_references = [{ type: 'image_url', image_url: { url: dataUrl(req.ref) } }];
    const r = await this.#f(`${this.#base}/api/v1/images`, { method: 'POST', headers: { authorization: `Bearer ${this.#key()}`, 'content-type': 'application/json', 'x-title': 'TikTok Card Game Studio' }, body: JSON.stringify(body), signal: signal ?? AbortSignal.timeout(180_000) });
    if (r.status === 401) throw new StudioError('OpenRouter login expired. Press "Login with OpenRouter" again.', 409);
    if (r.status === 402) throw new StudioError('Not enough OpenRouter credits. Top up at openrouter.ai.', 402);
    if (!r.ok) throw new StudioError(`OpenRouter said: ${await readErr(r)}`, 502);
    const j = await r.json() as { data?: { b64_json?: string; url?: string }[] };
    const images: GenImage[] = [];
    for (const d of j.data ?? []) {
      if (d.b64_json) images.push({ data: new Uint8Array(Buffer.from(d.b64_json, 'base64')) });
      else if (d.url) images.push({ data: await fetchImage(d.url, this.#f) });
    }
    if (!images.length) throw new StudioError('OpenRouter returned no image (the model may not support image output)', 502);
    return { images, model: this.o.model };
  }
}

/** ComfyUI API-format txt2img graph (default nodes only). */
export function defaultWorkflow(o: { checkpoint: string; prompt: string; negative: string; seed: number; width: number; height: number; n: number; steps: number; cfg: number; sampler: string; scheduler: string; refImage?: string | undefined; denoise?: number | undefined; lora?: string | undefined }): Record<string, unknown> {
  const g = baseWorkflow(o);
  if (!o.lora) return g;
  // LoRA (e.g. LCM for Fast mode) between the checkpoint and everything that uses its model / clip
  g['20'] = { class_type: 'LoraLoader', inputs: { lora_name: o.lora, strength_model: 1, strength_clip: 1, model: ['4', 0], clip: ['4', 1] } };
  for (const [id, node] of Object.entries(g)) {
    if (id === '20') continue;
    const inputs = (node as { inputs: Record<string, unknown> }).inputs;
    for (const [k, v] of Object.entries(inputs)) {
      if (Array.isArray(v) && v[0] === '4' && (v[1] === 0 || v[1] === 1)) inputs[k] = ['20', v[1]];
    }
  }
  return g;
}
function baseWorkflow(o: Parameters<typeof defaultWorkflow>[0]): Record<string, unknown> {
  if (o.refImage) {
    // img2img: start from the reference (uploaded to ComfyUI's input folder) instead of an empty latent
    return {
      '4': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: o.checkpoint } },
      '10': { class_type: 'LoadImage', inputs: { image: o.refImage } },
      '11': { class_type: 'VAEEncode', inputs: { pixels: ['10', 0], vae: ['4', 2] } },
      '12': { class_type: 'RepeatLatentBatch', inputs: { samples: ['11', 0], amount: o.n } },
      '6': { class_type: 'CLIPTextEncode', inputs: { text: o.prompt, clip: ['4', 1] } },
      '7': { class_type: 'CLIPTextEncode', inputs: { text: o.negative, clip: ['4', 1] } },
      '3': { class_type: 'KSampler', inputs: { seed: o.seed, steps: o.steps, cfg: o.cfg, sampler_name: o.sampler, scheduler: o.scheduler, denoise: o.denoise ?? 0.6, model: ['4', 0], positive: ['6', 0], negative: ['7', 0], latent_image: ['12', 0] } },
      '8': { class_type: 'VAEDecode', inputs: { samples: ['3', 0], vae: ['4', 2] } },
      '9': { class_type: 'SaveImage', inputs: { filename_prefix: 'tcg', images: ['8', 0] } },
    };
  }
  return {
    '4': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: o.checkpoint } },
    '5': { class_type: 'EmptyLatentImage', inputs: { width: o.width, height: o.height, batch_size: o.n } },
    '6': { class_type: 'CLIPTextEncode', inputs: { text: o.prompt, clip: ['4', 1] } },
    '7': { class_type: 'CLIPTextEncode', inputs: { text: o.negative, clip: ['4', 1] } },
    '3': { class_type: 'KSampler', inputs: { seed: o.seed, steps: o.steps, cfg: o.cfg, sampler_name: o.sampler, scheduler: o.scheduler, denoise: 1, model: ['4', 0], positive: ['6', 0], negative: ['7', 0], latent_image: ['5', 0] } },
    '8': { class_type: 'VAEDecode', inputs: { samples: ['3', 0], vae: ['4', 2] } },
    '9': { class_type: 'SaveImage', inputs: { filename_prefix: 'tcg', images: ['8', 0] } },
  };
}
/** Fill {{placeholders}} in a custom workflow. A string that is exactly "{{seed}}" (etc.) becomes a number. */
export function fillWorkflow(src: string, vals: Record<string, string | number>): Record<string, unknown> {
  let wf: unknown;
  try { wf = JSON.parse(src); } catch { throw new StudioError('Custom ComfyUI workflow is not valid JSON (use "Save (API format)" in ComfyUI)'); }
  if (!wf || typeof wf !== 'object' || Array.isArray(wf)) throw new StudioError('Custom ComfyUI workflow must be an API-format object');
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') {
      const exact = /^\{\{(\w+)\}\}$/.exec(v);
      if (exact && exact[1]! in vals) return vals[exact[1]!];
      return v.replace(/\{\{(\w+)\}\}/g, (m, k: string) => (k in vals ? String(vals[k]) : m));
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(wf) as Record<string, unknown>;
}

/**
 * "Same character, new pose": txt2img where IP-Adapter Plus copies the look of the reference picture and an
 * OpenPose ControlNet (optional) sets the pose. Needs the ComfyUI_IPAdapter_plus add-on.
 */
export function characterWorkflow(o: { checkpoint: string; prompt: string; negative: string; seed: number; width: number; height: number; n: number; steps: number; cfg: number; sampler: string; scheduler: string;
  lora?: string | undefined; refImage: string; weight: number; files: { clipVision: string; ipadapter: string; controlnet?: string | undefined }; poseImage?: string | undefined; poseStrength?: number | undefined }): Record<string, unknown> {
  const model: [string, number] = o.lora ? ['20', 0] : ['4', 0];
  const clip: [string, number] = o.lora ? ['20', 1] : ['4', 1];
  const g: Record<string, unknown> = {
    '4': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: o.checkpoint } },
    '10': { class_type: 'LoadImage', inputs: { image: o.refImage } },
    '30': { class_type: 'CLIPVisionLoader', inputs: { clip_name: o.files.clipVision } },
    '31': { class_type: 'IPAdapterModelLoader', inputs: { ipadapter_file: o.files.ipadapter } },
    '32': { class_type: 'IPAdapterAdvanced', inputs: { model, ipadapter: ['31', 0], image: ['10', 0], clip_vision: ['30', 0], weight: o.weight, weight_type: 'linear', combine_embeds: 'concat', start_at: 0, end_at: 1, embeds_scaling: 'V only' } },
    '5': { class_type: 'EmptyLatentImage', inputs: { width: o.width, height: o.height, batch_size: o.n } },
    '6': { class_type: 'CLIPTextEncode', inputs: { text: o.prompt, clip } },
    '7': { class_type: 'CLIPTextEncode', inputs: { text: o.negative, clip } },
    '3': { class_type: 'KSampler', inputs: { seed: o.seed, steps: o.steps, cfg: o.cfg, sampler_name: o.sampler, scheduler: o.scheduler, denoise: 1, model: ['32', 0], positive: ['6', 0], negative: ['7', 0], latent_image: ['5', 0] } },
    '8': { class_type: 'VAEDecode', inputs: { samples: ['3', 0], vae: ['4', 2] } },
    '9': { class_type: 'SaveImage', inputs: { filename_prefix: 'tcg', images: ['8', 0] } },
  };
  if (o.lora) g['20'] = { class_type: 'LoraLoader', inputs: { lora_name: o.lora, strength_model: 1, strength_clip: 1, model: ['4', 0], clip: ['4', 1] } };
  if (o.poseImage && o.files.controlnet) {
    g['40'] = { class_type: 'LoadImage', inputs: { image: o.poseImage } };
    g['41'] = { class_type: 'ControlNetLoader', inputs: { control_net_name: o.files.controlnet } };
    g['42'] = { class_type: 'ControlNetApplyAdvanced', inputs: { positive: ['6', 0], negative: ['7', 0], control_net: ['41', 0], image: ['40', 0], strength: o.poseStrength ?? 0.85, start_percent: 0, end_percent: 1 } };
    const ks = (g['3'] as { inputs: Record<string, unknown> }).inputs;
    ks.positive = ['42', 0]; ks.negative = ['42', 1];
  }
  return g;
}

/** FLUX schnell from GGUF files (ComfyUI-GGUF add-on): 4 steps, CFG 1, no negative prompt. */
export function fluxWorkflow(o: { files: { unet: string; t5: string; clipL: string; vae: string }; prompt: string; seed: number; width: number; height: number; n: number; steps: number }): Record<string, unknown> {
  return {
    '1': { class_type: 'UnetLoaderGGUF', inputs: { unet_name: o.files.unet } },
    '2': { class_type: 'DualCLIPLoaderGGUF', inputs: { clip_name1: o.files.t5, clip_name2: o.files.clipL, type: 'flux' } },
    '3': { class_type: 'VAELoader', inputs: { vae_name: o.files.vae } },
    '6': { class_type: 'CLIPTextEncode', inputs: { text: o.prompt, clip: ['2', 0] } },
    '7': { class_type: 'CLIPTextEncode', inputs: { text: '', clip: ['2', 0] } },
    '5': { class_type: 'EmptySD3LatentImage', inputs: { width: o.width, height: o.height, batch_size: o.n } },
    '10': { class_type: 'KSampler', inputs: { seed: o.seed, steps: o.steps, cfg: 1, sampler_name: 'euler', scheduler: 'simple', denoise: 1, model: ['1', 0], positive: ['6', 0], negative: ['7', 0], latent_image: ['5', 0] } },
    '8': { class_type: 'VAEDecode', inputs: { samples: ['10', 0], vae: ['3', 0] } },
    '9': { class_type: 'SaveImage', inputs: { filename_prefix: 'tcg', images: ['8', 0] } },
  };
}

export class ComfyUIProvider implements ImageProvider {
  readonly id = 'comfyui' as const;
  readonly o: AiSettings['comfyui'] & { fetch?: Fetch; pollMs?: number; timeoutMs?: number; lora?: string | undefined; character?: { clipVision: string; ipadapter: string; controlnet?: string | undefined } | undefined;
    family?: Family | undefined; flux?: { unet: string; t5: string; clipL: string; vae: string } | undefined };
  constructor(o: ComfyUIProvider['o']) { this.o = o; }
  get #base() { return this.o.url.replace(/\/$/, ''); }
  get #f() { return this.o.fetch ?? fetch; }
  async #get(path: string, ms = 10_000): Promise<Response> {
    try { return await this.#f(`${this.#base}${path}`, { signal: AbortSignal.timeout(ms) }); }
    catch { throw new StudioError(`ComfyUI not reachable at ${this.o.url}. Is it running?`, 502); }
  }
  async checkpoints(): Promise<string[]> {
    const r = await this.#get('/object_info/CheckpointLoaderSimple');
    if (!r.ok) throw new StudioError(`ComfyUI said: ${await readErr(r)}`, 502);
    const j = await r.json() as { CheckpointLoaderSimple?: { input?: { required?: { ckpt_name?: unknown[] } } } };
    const list = j.CheckpointLoaderSimple?.input?.required?.ckpt_name?.[0];
    return Array.isArray(list) ? list.map(String) : [];
  }
  async usage(): Promise<Usage> {
    const r = await this.#get('/system_stats');
    if (!r.ok) throw new StudioError(`ComfyUI said: ${await readErr(r)}`, 502);
    const dev = ((await r.json().catch(() => ({}))) as { devices?: { name?: string; vram_total?: number; vram_free?: number }[] }).devices?.[0];
    const gb = (n: number | undefined) => (typeof n === 'number' ? Math.round((n / 1073741824) * 10) / 10 : null);
    return { provider: 'comfyui', gpu: dev?.name ?? null, vramFreeGB: gb(dev?.vram_free), vramTotalGB: gb(dev?.vram_total), note: 'Local: no quota, no cost.' };
  }
  async test() {
    const r = await this.#get('/system_stats');
    if (!r.ok) return { ok: false, message: `ComfyUI said: ${await readErr(r)}` };
    const s = await r.json().catch(() => ({})) as { devices?: { name?: string; vram_total?: number }[] };
    const dev = s.devices?.[0];
    const checkpoints = await this.checkpoints().catch(() => []);
    return { ok: true, checkpoints, message: `ComfyUI is running${dev?.name ? ` on ${dev.name}` : ''}${dev?.vram_total ? ` (${Math.round(dev.vram_total / 1073741824)} GB VRAM)` : ''}. ${checkpoints.length} model(s) found.` };
  }
  async #upload(png: Uint8Array, name: string): Promise<string> {
    const fd = new FormData();
    fd.append('image', new Blob([new Uint8Array(png)], { type: 'image/png' }), name);
    fd.append('overwrite', 'true');
    let up: Response;
    try { up = await this.#f(`${this.#base}/upload/image`, { method: 'POST', body: fd, signal: AbortSignal.timeout(30_000) }); }
    catch { throw new StudioError(`ComfyUI not reachable at ${this.o.url}. Is it running?`, 502); }
    if (!up.ok) throw new StudioError(`ComfyUI could not take the reference image: ${await readErr(up)}`, 502);
    const u = await up.json() as { name?: string; subfolder?: string };
    const f = u.subfolder ? `${u.subfolder}/${u.name}` : u.name;
    if (!f) throw new StudioError('ComfyUI did not say where it saved the reference image', 502);
    return f;
  }
  async generate(req: GenRequest, signal?: AbortSignal): Promise<GenResult> {
    const { width, height } = shapeSize(req.shape, this.o.base);
    if (this.o.family === 'flux' && this.o.flux && !this.o.workflow.trim()) return this.#flux(req, width, height, signal);
    let checkpoint = this.o.checkpoint;
    if (!this.o.workflow.trim() && !checkpoint) checkpoint = (await this.checkpoints())[0] ?? '';
    if (!this.o.workflow.trim() && !checkpoint) throw new StudioError('ComfyUI has no checkpoint models. Put one in ComfyUI/models/checkpoints first.', 409);
    const charMode = !!(req.ref && req.character && this.o.character && !this.o.workflow.trim());
    let refImage: string | undefined;
    let poseImage: string | undefined;
    if (req.ref) {
      // img2img: resize to the output size so the result has the chosen shape. Character mode: a square crop
      // that keeps the head (IP-Adapter looks at a square), then upload to ComfyUI's input folder
      const png = charMode ? await sharp(req.ref).resize(512, 512, { fit: 'cover', position: 'north' }).png().toBuffer() : await sharp(req.ref).resize(width, height, { fit: 'cover' }).png().toBuffer();
      refImage = await this.#upload(png, `tcg-ref-${req.seed}.png`);
    }
    if (charMode && req.character?.pose && this.o.character?.controlnet) poseImage = await this.#upload(req.character.pose, `tcg-pose-${req.seed}.png`);
    const graph = charMode
      ? characterWorkflow({ checkpoint, prompt: req.prompt, negative: req.negative, seed: req.seed, width, height, n: req.n, steps: this.o.steps, cfg: this.o.cfg, sampler: this.o.sampler, scheduler: this.o.scheduler,
        lora: this.o.lora, refImage: refImage!, weight: req.character!.weight, files: this.o.character!, poseImage, poseStrength: req.character!.poseStrength })
      : this.o.workflow.trim()
      ? fillWorkflow(this.o.workflow, { prompt: req.prompt, negative: req.negative, seed: req.seed, width, height, n: req.n, ref_image: refImage ?? '', denoise: req.strength ?? 0.6 })
      : defaultWorkflow({ checkpoint, prompt: req.prompt, negative: req.negative, seed: req.seed, width, height, n: req.n, steps: this.o.steps, cfg: this.o.cfg, sampler: this.o.sampler, scheduler: this.o.scheduler, refImage, denoise: req.strength, lora: this.o.lora });
    return this.#queue(graph, charMode, (checkpoint || 'custom workflow') + (this.o.lora && !this.o.workflow.trim() ? ' + fast' : ''), signal);
  }
  async #flux(req: GenRequest, width: number, height: number, signal?: AbortSignal): Promise<GenResult> {
    if (req.ref) throw new StudioError('FLUX can\'t use a reference picture here. Pick a Fast or Quality model for "Same character".', 409);
    const graph = fluxWorkflow({ files: this.o.flux!, prompt: req.prompt, seed: req.seed, width, height, n: req.n, steps: this.o.steps });
    return this.#queue(graph, false, 'FLUX.1 schnell', signal);
  }
  async #queue(graph: Record<string, unknown>, charMode: boolean, label: string, signal?: AbortSignal): Promise<GenResult> {
    let r: Response;
    try { r = await this.#f(`${this.#base}/prompt`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: graph, client_id: 'tcg-studio' }), signal: AbortSignal.timeout(15_000) }); }
    catch { throw new StudioError(`ComfyUI not reachable at ${this.o.url}. Is it running?`, 502); }
    const j = await r.json().catch(() => ({})) as { prompt_id?: string; error?: { message?: string } | string; node_errors?: Record<string, { errors?: { message?: string; details?: string }[] }> };
    if (!r.ok || !j.prompt_id) {
      const ne = Object.values(j.node_errors ?? {}).flatMap((n) => n.errors ?? []).map((e) => `${e.message ?? ''} ${e.details ?? ''}`.trim())[0];
      const msg = `${typeof j.error === 'string' ? j.error : j.error?.message ?? ''}${ne ? ` (${ne})` : ''}`;
      if (charMode && /IPAdapter|does not exist|not found/i.test(msg)) throw new StudioError(`ComfyUI can't run "Same character" yet: ${msg}. Press Stop in Local AI (so ComfyUI restarts with the add-on) and try again.`, 502);
      throw new StudioError(`ComfyUI refused the job: ${msg}`, 502);
    }
    const id = j.prompt_id;
    const until = Date.now() + (this.o.timeoutMs ?? 600_000);
    while (Date.now() < until) {
      if (signal?.aborted) { await this.#f(`${this.#base}/interrupt`, { method: 'POST' }).catch(() => {}); throw new StudioError('Cancelled', 499); }
      await new Promise((ok) => setTimeout(ok, this.o.pollMs ?? 1000));
      const h = await this.#get(`/history/${encodeURIComponent(id)}`);
      if (!h.ok) continue;
      const hist = await h.json().catch(() => ({})) as Record<string, { status?: { status_str?: string; messages?: unknown[] }; outputs?: Record<string, { images?: { filename: string; subfolder?: string; type?: string }[] }> }>;
      const entry = hist[id];
      if (!entry) continue;
      if (entry.status?.status_str === 'error') throw new StudioError('ComfyUI failed while making the image (see the ComfyUI window)', 502);
      const files = Object.values(entry.outputs ?? {}).flatMap((o) => o.images ?? []).filter((i) => (i.type ?? 'output') === 'output');
      if (!files.length) { if (entry.status?.status_str === 'success') throw new StudioError('ComfyUI finished but saved no image (does the workflow end in SaveImage?)', 502); continue; }
      const images: GenImage[] = [];
      for (const im of files) {
        const q = new URLSearchParams({ filename: im.filename, subfolder: im.subfolder ?? '', type: im.type ?? 'output' });
        const v = await this.#get(`/view?${q}`, 60_000);
        if (!v.ok) throw new StudioError(`ComfyUI could not send the image (${v.status})`, 502);
        images.push({ data: new Uint8Array(await v.arrayBuffer()) });
      }
      return { images, model: label };
    }
    throw new StudioError('ComfyUI took too long (10 min)', 504);
  }
}

// ---------------------------------------------------------------- jobs + history

export type JobImage = { i: number; file: string; width: number; height: number; keptAs?: string };
export type Job = {
  id: string; project: string; provider: ProviderId; model: string; status: 'waiting' | 'done' | 'error';
  prompt: string; fullPrompt: string; negative: string; category: AssetCategory; shape: Shape; n: number; seed: number;
  transparent: boolean; useStyle: boolean; at: string; ms?: number; parent?: string | undefined; error?: string; images: JobImage[];
  gender?: string | undefined;
  /** Reference image used (saved as ref.png in the job folder). */
  ref?: { from: string; strength: number; mode?: 'character' | 'picture'; likeness?: number; pose?: string; poseStrength?: number } | undefined;
};
export type AiMeta = { provider: ProviderId; model: string; prompt: string; fullPrompt: string; negative: string; seed: number; shape: Shape; at: string; job: string; parent?: string | undefined; ref?: string | undefined };

export const GenerateBody = z.object({
  prompt: z.string().trim().min(1).max(2000),
  category: z.enum(CATEGORIES).prefault('cards'),
  shape: z.enum(SHAPES).prefault('square'),
  n: z.number().int().min(1).max(4).prefault(1),
  seed: z.number().int().min(0).max(2_147_483_647).optional(),
  transparent: z.boolean().prefault(false),
  useStyle: z.boolean().prefault(true),
  /** Asset id this is a variation of ("More like this"). */
  parent: z.string().max(64).optional(),
  /** Reference image: a history image or a library asset. */
  ref: z.union([z.object({ job: z.string().max(40), i: z.number().int().min(0).max(9) }), z.object({ asset: z.string().max(64) })]).optional(),
  /** ComfyUI only: how much it may change the reference (0.3 = small tweaks, 0.95 = almost new). */
  refStrength: z.number().min(0.3).max(0.95).prefault(0.6),
  /** ComfyUI only: 'character' = same character, new pose (IP-Adapter + pose); 'picture' = img2img tweaks. */
  refMode: z.enum(['character', 'picture']).prefault('picture'),
  /** Character mode: how closely to copy the look (IP-Adapter weight). */
  likeness: z.number().min(0.3).max(1.3).prefault(0.8),
  /** Character mode: pose preset id ('' = let the prompt decide). */
  pose: z.string().max(40).prefault(''),
  poseStrength: z.number().min(0.3).max(1.2).prefault(0.85),
  /** Put the gender first (weighted for SD models) and avoid the other one. */
  gender: z.enum(GENDERS).prefault('auto'),
  /** Local SD models: turn long sentences into short tags. */
  tags: z.boolean().prefault(true),
});

export type AiOptions = {
  userdata: string;
  /** For tests: where the game would answer if it is running. */
  gameUrl?: string;
  openrouterBase?: string;
  fetch?: Fetch;
  platform?: string;
  /** Min gap between jobs while the game runs. */
  liveGapMs?: number;
  comfyPollMs?: number;
  /** Where the Studio installs its own ComfyUI (default: <app>/.local-ai). */
  localDir?: string;
  /** Tests: replace the local ComfyUI manager. */
  local?: LocalComfy;
};

export class AiService {
  readonly settingsFile: string;
  readonly jobsDir: string;
  #busy = false;
  #lastEnd = 0;
  #pending = new Map<string, { verifier: string; at: number; callback: string }>();
  readonly o: AiOptions;
  readonly local: LocalComfy;
  readonly progress = new ComfyProgress();
  #phase = '';
  constructor(o: AiOptions) {
    this.o = o;
    this.settingsFile = join(o.userdata, 'settings', 'ai.json');
    this.jobsDir = join(o.userdata, 'ai', 'jobs');
    this.local = o.local ?? new LocalComfy({ dir: o.localDir ?? join(o.userdata, '..', '.local-ai'), userdata: o.userdata, ...(o.platform ? { platform: o.platform } : {}), ...(o.fetch ? { fetch: o.fetch } : {}) });
  }
  /** Studio is closing: stop the ComfyUI we started. */
  shutdown(): void { this.local.cancel(); this.local.stop(); this.progress.close(); }
  /** What the current job is doing (for the progress bar). */
  status(): { busy: boolean; phase: string; value: number; max: number } {
    return { busy: this.#busy, phase: this.#phase || this.progress.phase, value: this.progress.value, max: this.progress.max };
  }
  /** After "Install local AI": use it, with settings that suit SD 1.5 on a small GPU. */
  async useLocal(): Promise<AiSettingsView> {
    const ck = LOCAL_MODELS.find((m) => m.kind === 'checkpoint' && m.recommended)!.file;
    const cur = await this.#read();
    return this.patch({ enabled: true, provider: 'comfyui', comfyui: { managed: true, checkpoint: cur.comfyui.managed && cur.comfyui.checkpoint ? cur.comfyui.checkpoint : ck, base: 512, fast: true, steps: 25, cfg: 6, sampler: 'euler', scheduler: 'normal' } });
  }
  get #f(): Fetch { return this.o.fetch ?? fetch; }

  async #read(): Promise<Stored> {
    let raw: Record<string, unknown> = {};
    if (existsSync(this.settingsFile)) { try { raw = await readJson(this.settingsFile); } catch { raw = {}; } }
    const r = Settings.safeParse(raw);
    return { ...(r.success ? r.data : Settings.parse({})), openrouterKey: raw.openrouterKey as StoredSecret, ...(typeof raw.openrouterUser === 'string' ? { openrouterUser: raw.openrouterUser } : {}) };
  }
  async #write(s: Stored): Promise<void> { await writeJson(this.settingsFile, { ...s, savedAt: new Date().toISOString() }); }

  /** Settings for the page: never includes the key. */
  async settings(): Promise<AiSettingsView> {
    const { openrouterKey, openrouterUser: _u, savedAt: _s, ...s } = await this.#read();
    const fam = this.#family(s);
    return { ...s, openrouterConnected: hasSecret(openrouterKey), models: { puter: PUTER_MODELS, openrouter: OPENROUTER_MODELS },
      localFamily: fam, localCharacter: s.comfyui.managed && this.local.characterPack(fam), localPose: s.comfyui.managed && fam === 'sd15' && this.local.characterPack('sd15') };
  }
  /** Family of the chosen local model (decides sizes, sampler and prompt style). */
  #family(s: AiSettings): Family { return familyOf(s.comfyui.checkpoint); }
  /** The model file to use: the chosen one if it is on disk, else the first installed one. */
  #localModel(checkpoint: string): string {
    const ok = (f: string) => f && (familyOf(f) === 'flux' ? this.local.hasPack('flux') && f === FLUX_FILES.unet : existsSync(join(this.local.modelDir('checkpoint'), f)));
    if (ok(checkpoint)) return checkpoint;
    const first = LOCAL_MODELS.find((m) => m.kind === 'checkpoint' && ok(m.file));
    if (first) return first.file;
    throw new StudioError(`The model "${checkpoint || '(none)'}" is not downloaded. Pick or download a model in Local AI, 📦 Models.`, 409);
  }
  async patch(p: z.infer<typeof SettingsPatch>): Promise<AiSettingsView> {
    const cur = await this.#read();
    const next: Stored = {
      ...cur, ...(p.enabled !== undefined ? { enabled: p.enabled } : {}), ...(p.provider ? { provider: p.provider } : {}),
      ...(p.allowWhileLive !== undefined ? { allowWhileLive: p.allowWhileLive } : {}),
      puter: { ...cur.puter, ...strip(p.puter) } as AiSettings['puter'], openrouter: { ...cur.openrouter, ...strip(p.openrouter) } as AiSettings['openrouter'], comfyui: { ...cur.comfyui, ...strip(p.comfyui) } as AiSettings['comfyui'],
    };
    if (p.openrouterKey === '') { next.openrouterKey = null; delete next.openrouterUser; }
    await this.#write(next);
    return this.settings();
  }

  async #provider(s: Stored): Promise<ImageProvider> {
    if (s.provider === 'openrouter') return new OpenRouterProvider({ key: await unprotect(s.openrouterKey, this.o.platform), model: s.openrouter.model, quality: s.openrouter.quality, ...(this.o.openrouterBase ? { base: this.o.openrouterBase } : {}), ...(this.o.fetch ? { fetch: this.o.fetch } : {}) });
    if (s.provider === 'comfyui') {
      const c = { ...s.comfyui };
      let lora: string | undefined;
      let fam: Family = familyOf(c.checkpoint);
      let character: { clipVision: string; ipadapter: string; controlnet?: string } | undefined;
      if (c.managed) {
        c.url = this.local.url;
        if (!c.workflow.trim()) {
          c.checkpoint = this.#localModel(c.checkpoint);
          fam = familyOf(c.checkpoint);
          c.base = familyBase(fam, c.base);
          // settings each family is made for (Lightning: few steps, low CFG; FLUX schnell: 4 steps, CFG 1)
          if (fam === 'sdxl') { c.steps = 6; c.cfg = 2; c.sampler = 'dpmpp_sde'; c.scheduler = 'karras'; }
          else if (fam === 'flux') { c.steps = 4; c.cfg = 1; c.sampler = 'euler'; c.scheduler = 'simple'; }
          else if (c.fast && existsSync(join(this.local.modelDir('lora'), LCM_LORA))) { lora = LCM_LORA; c.steps = 8; c.cfg = 1.5; c.sampler = 'lcm'; c.scheduler = 'sgm_uniform'; }
        }
        if (fam !== 'flux' && this.local.characterPack(fam)) character = { ...CHARACTER_FILES[fam] };
      }
      return new ComfyUIProvider({ ...c, lora, character, family: fam, flux: fam === 'flux' ? { ...FLUX_FILES } : undefined, ...(this.o.fetch ? { fetch: this.o.fetch } : {}), ...(this.o.comfyPollMs ? { pollMs: this.o.comfyPollMs } : {}) });
    }
    throw new StudioError('Puter runs in the Studio page (sign in with Puter there)', 400);
  }
  async test(): Promise<{ ok: boolean; message: string; checkpoints?: string[] }> {
    const s = await this.#read();
    if (s.provider === 'puter') return { ok: true, message: 'Puter runs in this page: press "Sign in with Puter".' };
    if (s.provider === 'comfyui' && s.comfyui.managed && !(await this.local.reachable())) {
      if (!(await this.local.installed())) return { ok: false, message: 'Local AI is not installed yet. Press "Install local AI".' };
      return { ok: true, message: 'Local AI is installed. ComfyUI starts by itself when you press Generate (or press Start now).', checkpoints: await this.#localCheckpoints() };
    }
    try { return await (await this.#provider(s)).test(); }
    catch (e) { return { ok: false, message: e instanceof Error ? e.message : String(e) }; }
  }
  async usage(): Promise<Usage> {
    const s = await this.#read();
    if (s.provider === 'puter') return { provider: 'puter', note: 'Shown by the page (Puter account).' };
    if (s.provider === 'comfyui' && s.comfyui.managed && !(await this.local.reachable())) {
      const { gpu } = await this.local.gpu();
      return { provider: 'comfyui', gpu: gpu?.name ?? null, vramFreeGB: null, vramTotalGB: gpu ? Math.round((gpu.vramMB / 1024) * 10) / 10 : null, note: 'ComfyUI is stopped (it starts when you press Generate).' };
    }
    const p = await this.#provider(s);
    return (p as OpenRouterProvider | ComfyUIProvider).usage();
  }
  async models(): Promise<string[]> {
    const s = await this.#read();
    if (s.provider === 'openrouter') return (await this.#provider(s) as OpenRouterProvider).models();
    if (s.provider === 'comfyui') return s.comfyui.managed ? this.#localCheckpoints() : (await this.#provider(s) as ComfyUIProvider).checkpoints();
    return PUTER_MODELS;
  }

  async #localCheckpoints(): Promise<string[]> {
    const st = await this.local.state();
    return [...st.models.filter((m) => m.kind === 'checkpoint' && m.installed).map((m) => m.file), ...st.extraModels.filter((m) => m.kind === 'checkpoint').map((m) => m.file)];
  }

  // ---- OpenRouter login (OAuth PKCE). The callback runs on this Studio server (localhost is allowed).
  /** `limitUsd`: optional spending cap for the key OpenRouter creates (then the Studio can show what is left). */
  loginUrl(callback: string, limitUsd?: number): string {
    const verifier = randomBytes(32).toString('base64url');
    const state = randomBytes(16).toString('base64url');
    const now = Date.now();
    for (const [k, v] of this.#pending) if (now - v.at > 15 * 60_000) this.#pending.delete(k);
    this.#pending.set(state, { verifier, at: now, callback });
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const u = new URL(`${(this.o.openrouterBase ?? 'https://openrouter.ai').replace(/\/$/, '')}/auth`);
    u.searchParams.set('callback_url', callback);
    u.searchParams.set('code_challenge', challenge);
    u.searchParams.set('code_challenge_method', 'S256');
    u.searchParams.set('state', state);
    u.searchParams.set('key_label', 'TikTok Card Game Studio');
    if (limitUsd) u.searchParams.set('limit', String(limitUsd));
    return u.toString();
  }
  async loginCallback(code: string, state: string | null): Promise<void> {
    let p = state ? this.#pending.get(state) : undefined;
    // Some flows drop `state`: accept the only recent pending login then.
    if (!p && !state && this.#pending.size === 1) p = [...this.#pending.values()][0];
    if (!p || Date.now() - p.at > 15 * 60_000) throw new StudioError('This login link is old or unknown. Press "Login with OpenRouter" again.', 400);
    this.#pending.clear();
    const r = await this.#f(`${(this.o.openrouterBase ?? 'https://openrouter.ai').replace(/\/$/, '')}/api/v1/auth/keys`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, code_verifier: p.verifier, code_challenge_method: 'S256' }), signal: AbortSignal.timeout(20_000) });
    if (!r.ok) throw new StudioError(`OpenRouter login failed: ${await readErr(r)}`, 502);
    const j = await r.json() as { key?: string; user_id?: string };
    if (!j.key) throw new StudioError('OpenRouter login failed: no key returned', 502);
    const s = await this.#read();
    await this.#write({ ...s, provider: 'openrouter', openrouterKey: await protect(j.key, this.o.platform), ...(j.user_id ? { openrouterUser: j.user_id } : {}) });
  }

  // ---- live guard
  async gameRunning(): Promise<boolean> {
    try { const r = await this.#f(this.o.gameUrl ?? 'http://127.0.0.1:7420/', { signal: AbortSignal.timeout(600) }); void r.body?.cancel(); return true; }
    catch { return false; }
  }
  async #guard(s: Stored): Promise<void> {
    if (!s.enabled) throw new StudioError('AI images are off. Turn them on in the AI art tab first.', 409);
    if (this.#busy) throw new StudioError('Another image is still being made. Wait for it to finish.', 409);
    if (await this.gameRunning()) {
      if (!s.allowWhileLive) throw new StudioError('The game is running (maybe you are LIVE). AI images are paused so the stream stays smooth. Close the game, or tick "Allow while the game runs".', 409);
      const gap = this.o.liveGapMs ?? 15_000;
      const wait = this.#lastEnd + gap - Date.now();
      if (wait > 0) throw new StudioError(`The game is running: wait ${Math.ceil(wait / 1000)}s between images.`, 429);
    }
  }

  // ---- jobs
  #jobDir(id: string): string {
    if (!/^[a-z0-9-]{6,40}$/.test(id)) throw new StudioError('Bad job id');
    return join(this.jobsDir, id);
  }
  async job(id: string): Promise<Job> {
    const f = join(this.#jobDir(id), 'job.json');
    if (!existsSync(f)) throw new StudioError('Job not found (it may have been cleaned up)', 404);
    return readJson<Job>(f);
  }
  async #saveJob(j: Job): Promise<void> { await writeJson(join(this.#jobDir(j.id), 'job.json'), j); }
  async history(project?: string, limit = MAX_JOBS): Promise<Job[]> {
    if (!existsSync(this.jobsDir)) return [];
    const out: Job[] = [];
    for (const d of (await readdir(this.jobsDir)).sort().reverse()) {
      try { const j = await readJson<Job>(join(this.jobsDir, d, 'job.json')); if (!project || j.project === project) out.push(j); } catch { /* broken */ }
      if (out.length >= limit) break;
    }
    return out;
  }
  async refPath(id: string): Promise<string> {
    const f = join(this.#jobDir(id), 'ref.png');
    if (!existsSync(f)) throw new StudioError('This job has no reference image', 404);
    return f;
  }
  async imagePath(id: string, i: number): Promise<string> {
    const j = await this.job(id);
    const im = j.images.find((x) => x.i === i);
    if (!im) throw new StudioError('Image not found', 404);
    return join(this.#jobDir(id), im.file);
  }
  async #prune(): Promise<void> {
    if (!existsSync(this.jobsDir)) return;
    const dirs = (await readdir(this.jobsDir)).sort();
    for (const d of dirs.slice(0, Math.max(0, dirs.length - MAX_JOBS))) await rm(join(this.jobsDir, d), { recursive: true, force: true });
  }

  /**
   * Start a job. Server providers run to completion here; for Puter it returns a "waiting" job with the full
   * prompt, and the page posts the images to `addImages`.
   */
  async generate(project: string, projectDir: string, body: z.infer<typeof GenerateBody>): Promise<Job> {
    const s = await this.#read();
    await this.#guard(s);
    const style = await readStyle(projectDir);
    const now = new Date();
    const id = `${now.toISOString().replace(/[-:T.Z]/g, '').slice(0, 17)}-${randomBytes(3).toString('hex')}`;
    let refPng: Uint8Array | undefined;
    let refFrom: string | undefined;
    if (body.ref) {
      let raw: Buffer;
      if ('job' in body.ref) { raw = await readFile(await this.imagePath(body.ref.job, body.ref.i)); refFrom = `history ${body.ref.job} #${body.ref.i + 1}`; }
      else { const lib = new AssetLibrary(projectDir); const m = await lib.get(body.ref.asset); raw = await readFile(lib.sourcePath(m)); refFrom = `asset ${m.id}`; }
      refPng = new Uint8Array(await sharp(raw, { animated: false }).rotate().resize(1024, 1024, { fit: 'inside', withoutEnlargement: true }).png().toBuffer());
    }
    const comfy = s.provider === 'comfyui';
    const fam = this.#family(s);
    const charMode = comfy && !!refPng && body.refMode === 'character';
    if (charMode && fam === 'flux') throw new StudioError('"Same character" does not work with FLUX. Pick a Fast (SD 1.5) or Quality (SDXL) model.', 409);
    if (charMode && !(s.comfyui.managed && this.local.characterPack(fam))) throw new StudioError(`"Same character" needs the Same character pack for ${fam === 'sdxl' ? 'SDXL' : 'SD 1.5'}: Local AI, 📦 Models, Download.`, 409);
    const pose = charMode && body.pose ? getPose(body.pose) : undefined;
    const pr = this.#prompts(comfy ? fam : 'online', style, body, !!refPng, pose?.hint);
    const model = s.provider === 'puter' ? s.puter.model : s.provider === 'openrouter' ? s.openrouter.model : (s.comfyui.workflow.trim() ? 'custom workflow' : s.comfyui.checkpoint || 'auto');
    const job: Job = {
      id, project, provider: s.provider, model, status: 'waiting', prompt: body.prompt, fullPrompt: pr.prompt,
      negative: pr.negative, gender: pr.gender, category: body.category, shape: body.shape, n: body.n, seed: body.seed ?? randomInt(0, 2_147_483_647),
      transparent: body.transparent, useStyle: body.useStyle, at: now.toISOString(), parent: body.parent, images: [],
      ...(refFrom ? { ref: charMode ? { from: refFrom, strength: body.refStrength, mode: 'character' as const, likeness: body.likeness, ...(pose && fam === 'sd15' ? { pose: pose.id, poseStrength: body.poseStrength } : {}) } : { from: refFrom, strength: body.refStrength, ...(comfy ? { mode: 'picture' as const } : {}) } } : {}),
    };
    await mkdir(this.#jobDir(id), { recursive: true });
    if (refPng) await writeFile(join(this.#jobDir(id), 'ref.png'), refPng);
    await this.#saveJob(job);
    await this.#prune();
    if (s.provider === 'puter') return job;
    this.#busy = true;
    const t0 = Date.now();
    try {
      if (s.provider === 'comfyui') {
        if (s.comfyui.managed) { this.#phase = 'Starting ComfyUI… (first time takes up to a minute)'; await this.local.ensureRunning(s.comfyui.vram); }
        this.#phase = '';
        this.progress.open(s.comfyui.managed ? this.local.url : s.comfyui.url, 'tcg-studio');
      }
      let character: GenRequest['character'];
      if (charMode) {
        const { width, height } = shapeSize(job.shape, familyBase(fam, s.comfyui.base));
        character = { weight: body.likeness, poseStrength: body.poseStrength, pose: pose && fam === 'sd15' ? new Uint8Array(await posePng(pose.id, width, height)) : undefined };
      }
      const r = await (await this.#provider(s)).generate({ prompt: job.fullPrompt, negative: job.negative, shape: job.shape, n: job.n, seed: job.seed, transparent: job.transparent, ref: refPng, strength: job.ref?.strength, character });
      job.model = r.model;
      await this.#store(job, r.images.map((x) => x.data));
      job.status = 'done';
    } catch (e) {
      job.status = 'error'; job.error = e instanceof Error ? e.message : String(e);
      await this.#saveJob(job);
      throw e;
    } finally { this.#busy = false; this.#phase = ''; this.progress.close(); this.#lastEnd = Date.now(); job.ms = Date.now() - t0; }
    await this.#saveJob(job);
    return job;
  }

  /**
   * What is sent: SD models get short tags + weighted gender words; FLUX and online models get sentences.
   * Online models also get the "keep the reference" sentence; a pose adds its own words.
   */
  #prompts(family: Family | 'online', style: AiStyle, body: z.infer<typeof GenerateBody>, hasRef: boolean, poseHint?: string): { prompt: string; negative: string; gender: 'any' | 'male' | 'female' } {
    const sd = family === 'sd15' || family === 'sdxl';
    const gender = resolveGender(body.gender, body.prompt);
    const g = genderWords(gender, family);
    const subject = sd && body.tags ? toTags(body.prompt) : body.prompt;
    const main = fullPrompt(style, body.category, subject, body.useStyle);
    const prompt = (hasRef && family === 'online' ? REF_HINT : '') + [g.pre, main].filter(Boolean).join(sd ? ', ' : ': ') + (poseHint ? `, ${poseHint}` : '');
    const negative = family === 'flux' ? '' : [body.useStyle ? style.negative : '', g.neg].filter(Boolean).join(', ');
    return { prompt, negative, gender };
  }
  /** The prompt the next Generate would send (for the "Sent:" line). */
  async preview(projectDir: string, body: z.infer<typeof GenerateBody>): Promise<{ prompt: string; negative: string; family: Family | 'online' }> {
    const s = await this.#read();
    const style = await readStyle(projectDir);
    const fam: Family | 'online' = s.provider === 'comfyui' ? this.#family(s) : 'online';
    const charMode = s.provider === 'comfyui' && !!body.ref && body.refMode === 'character';
    const pose = charMode && body.pose ? getPose(body.pose) : undefined;
    const pr = this.#prompts(fam, style, body, !!body.ref, pose?.hint);
    return { prompt: pr.prompt, negative: pr.negative, family: fam };
  }

  /** Puter: the page sends the generated images (data: URLs or temporary https URLs). */
  async addImages(id: string, images: string[], model?: string, error?: string): Promise<Job> {
    const job = await this.job(id);
    if (job.provider !== 'puter' || job.status !== 'waiting') throw new StudioError('This job does not take images', 409);
    if (error) { job.status = 'error'; job.error = error.slice(0, 500); await this.#saveJob(job); return job; }
    const data: Uint8Array[] = [];
    for (const u of images.slice(0, 4)) data.push(await fetchImage(u, this.#f));
    if (model) job.model = model.slice(0, 120);
    await this.#store(job, data);
    job.status = 'done';
    job.ms = Date.now() - Date.parse(job.at);
    this.#lastEnd = Date.now();
    await this.#saveJob(job);
    return job;
  }

  async #store(job: Job, data: Uint8Array[]): Promise<void> {
    for (const d of data) {
      const p = await AssetLibrary.probe(d).catch(() => { throw new StudioError('The provider sent something that is not an image', 502); });
      const i = job.images.length;
      const file = `${i}.${p.format}`;
      await writeFile(join(this.#jobDir(job.id), file), d);
      job.images.push({ i, file, width: p.width, height: p.height });
    }
    if (!job.images.length) throw new StudioError('No image came back', 502);
  }

  /** Copy one generated image into the project's asset library. */
  async keep(projectDir: string, id: string, i: number, opts: { name?: string | undefined; category?: string | undefined }): Promise<AssetMeta> {
    const job = await this.job(id);
    const im = job.images.find((x) => x.i === i);
    if (!im) throw new StudioError('Image not found', 404);
    const lib = new AssetLibrary(projectDir);
    const name = (opts.name?.trim() || job.prompt).slice(0, 60);
    const ai: AiMeta = { provider: job.provider, model: job.model, prompt: job.prompt, fullPrompt: job.fullPrompt, negative: job.negative, seed: job.seed, shape: job.shape, at: job.at, job: job.id, ...(job.parent ? { parent: job.parent } : {}), ...(job.ref ? { ref: job.ref.from } : {}) };
    const meta = await lib.import(await readFile(join(this.#jobDir(id), im.file)), `${name}.${im.file.split('.').pop()}`, opts.category ?? job.category, { name, note: `AI (${job.provider}, ${job.model}), seed ${job.seed}`, source: 'ai', ai });
    im.keptAs = meta.id;
    await this.#saveJob(job);
    return meta;
  }
}

function strip<T extends object>(o: T | undefined): Partial<T> {
  return o ? Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T> : {};
}
