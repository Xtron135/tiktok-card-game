/** AI art tab helpers: shared draft ("More like this" from the Assets tab) + the Puter.js loader. */
export type Provider = 'puter' | 'openrouter' | 'comfyui';
export type AiSettings = {
  enabled: boolean; provider: Provider; allowWhileLive: boolean; openrouterConnected: boolean;
  puter: { model: string; quality: string }; openrouter: { model: string; quality: string };
  comfyui: { url: string; checkpoint: string; base: number; steps: number; cfg: number; sampler: string; scheduler: string; workflow: string; managed: boolean; fast: boolean; vram: 'auto' | 'low' | 'normal' };
  models: { puter: string[]; openrouter: string[] };
  /** The local "Same character" pack (IP-Adapter + pose) is installed. */
  localCharacter: boolean;
  /** Family of the chosen local model; the pose model only exists for SD 1.5. */
  localFamily: 'sd15' | 'sdxl' | 'flux'; localPose: boolean;
};
export type AiStyle = { style: string; negative: string; templates: Record<string, string> };
export type JobImage = { i: number; file: string; width: number; height: number; keptAs?: string };
export type Job = {
  id: string; project: string; provider: Provider; model: string; status: 'waiting' | 'done' | 'error'; prompt: string; fullPrompt: string;
  negative: string; category: string; shape: 'square' | 'portrait' | 'landscape'; n: number; seed: number; transparent: boolean; useStyle: boolean;
  at: string; ms?: number; parent?: string; error?: string; images: JobImage[]; gender?: string; ref?: { from: string; strength: number; mode?: 'character' | 'picture'; likeness?: number; pose?: string; poseStrength?: number };
};
export type AiAssetMeta = { provider: string; model: string; prompt: string; fullPrompt: string; negative: string; seed: number; shape: string; at: string; job: string; parent?: string; ref?: string };

/** Filled by "More like this" in the Assets tab; read once by the AI art tab. */
export type RefPick = { ref: { job: string; i: number } | { asset: string }; url: string; label: string };
export const aiDraft = $state<{ value: { prompt: string; category: string; shape: string; parent?: string; ref?: RefPick } | null }>({ value: null });

// ---- Puter.js (loaded only when the user picks Puter and turns AI on)
type PuterImage = { src: string };
type Puter = {
  auth: { signIn(): Promise<unknown>; signOut(): Promise<void> | void; isSignedIn(): boolean; getUser(): Promise<{ username?: string }>;
    getMonthlyUsage?(): Promise<{ allowanceInfo?: { monthUsageAllowance?: number; remaining?: number } }> };
  ai: { txt2img(prompt: string, opts: Record<string, unknown>): Promise<PuterImage> };
};
let loading: Promise<Puter> | null = null;
export function loadPuter(): Promise<Puter> {
  const w = window as unknown as { puter?: Puter };
  if (w.puter) return Promise.resolve(w.puter);
  loading ??= new Promise<Puter>((ok, fail) => {
    const s = document.createElement('script');
    s.src = 'https://js.puter.com/v2/';
    s.async = true;
    s.onload = () => (w.puter ? ok(w.puter) : fail(new Error('Puter did not load')));
    s.onerror = () => { loading = null; fail(new Error('Could not load Puter (no internet?)')); };
    document.head.appendChild(s);
  });
  return loading;
}

const ASPECT = { square: '1:1', portrait: '2:3', landscape: '3:2' } as const;
/** Make `n` images with Puter, one call each (Puter returns one image per call). */
export async function puterGenerate(job: Job, model: string, quality: string, onOne?: (done: number) => void): Promise<string[]> {
  const p = await loadPuter();
  // reference image ("same character, new pose"): Puter takes it as input_image (image-to-image)
  let refData: string | undefined;
  if (job.ref) {
    const blob = await (await fetch(`/api/ai/jobs/${job.id}/ref`)).blob();
    refData = await new Promise<string>((ok, fail) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => fail(new Error('Could not read the reference image')); r.readAsDataURL(blob); });
  }
  const out: string[] = [];
  for (let k = 0; k < job.n; k++) {
    const prompt = job.negative ? `${job.fullPrompt}\n\nAvoid: ${job.negative}` : job.fullPrompt;
    const opts: Record<string, unknown> = { model, aspect_ratio: ASPECT[job.shape] };
    if (quality && quality !== 'auto') opts.quality = quality;
    if (refData) { opts.input_image = refData; opts.input_image_mime_type = 'image/png'; }
    const img = await p.ai.txt2img(prompt, opts);
    out.push(img.src);
    onOne?.(k + 1);
  }
  return out;
}
export function puterError(e: unknown): string {
  const x = e as { message?: string; error?: { message?: string; code?: string }; code?: string };
  const code = x?.code ?? x?.error?.code;
  if (code === 'insufficient_funds') return 'Your Puter free allowance is used up for now. Top up in your Puter account, or switch provider.';
  if (code === 'moderation_flagged') return 'The prompt was blocked by the provider\'s safety filter. Try different words.';
  return x?.message ?? x?.error?.message ?? String(e);
}

export type Usage = {
  provider: Provider; limit?: number | null; remaining?: number | null; reset?: string | null; usedToday?: number | null; usedMonth?: number | null;
  usedTotal?: number | null; freeTier?: boolean; gpu?: string | null; vramFreeGB?: number | null; vramTotalGB?: number | null; note?: string;
  /** Puter: allowance in USD (Puter counts in microcents: $0.01 = 1,000,000). */
  allowance?: number | null;
};
/** Puter monthly allowance of the signed-in account. */
export async function puterUsage(): Promise<Usage> {
  const p = await loadPuter();
  const u = await p.auth.getMonthlyUsage?.();
  const a = u?.allowanceInfo;
  const usd = (n: number | undefined) => (typeof n === 'number' ? n / 100_000_000 : null);
  return { provider: 'puter', allowance: usd(a?.monthUsageAllowance), remaining: usd(a?.remaining) };
}
export const money = (n: number | null | undefined) => (typeof n === 'number' ? `$${n < 1 && n > -1 ? n.toFixed(3) : n.toFixed(2)}` : '-');
