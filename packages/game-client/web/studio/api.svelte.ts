/** Studio API client (same-origin JSON). Every write sends the x-tcg-studio header the server requires. */
export type Issue = { level: 'error' | 'warning' | 'info'; where: string; message: string };
export type Report = { ok: boolean; errors: number; warnings: number; issues: Issue[]; stats: Record<string, number> };
export type ProjectSummary = { id: string; name: string; description: string; modifiedAt: string; latestBuild: string | null; error: string | null };
export type AssetView = {
  id: string; name: string; category: string; width: number; height: number; bytes: number; format: string; updatedAt: string;
  usedBy: string[]; warnings: { level: string; message: string }[]; decodedMB: number; note: string;
  source?: 'upload' | 'ai'; ai?: import('./ai.svelte.ts').AiAssetMeta;
};
export type BuildManifest = { buildId: string; createdAt: string; media: Record<string, unknown>; stats: Record<string, number>; warnings: number };
export type ArtSlot = { file: string; field: string; label: string; category: string };

export async function call<T = any>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  const init: RequestInit = { method, headers: { ...headers } };
  if (method !== 'GET') (init.headers as Record<string, string>)['x-tcg-studio'] = '1';
  if (body instanceof Blob || body instanceof ArrayBuffer) init.body = body;
  else if (body !== undefined) { init.body = JSON.stringify(body); (init.headers as Record<string, string>)['content-type'] = 'application/json'; }
  const r = await fetch(`/api/${path}`, init);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(data.error ?? `HTTP ${r.status}`) as Error & { data?: unknown }; e.data = data; throw e; }
  return data as T;
}

class Toast {
  text = $state(''); error = $state(false);
  #t: ReturnType<typeof setTimeout> | null = null;
  show(text: string, error = false) { this.text = text; this.error = error; if (this.#t) clearTimeout(this.#t); this.#t = setTimeout(() => (this.text = ''), error ? 7000 : 3000); }
}
export const toast = new Toast();

/** Run an API call, toast its error, return undefined on failure. */
export async function act<T>(p: Promise<T>, ok?: string): Promise<T | undefined> {
  try { const r = await p; if (ok) toast.show(ok); return r; }
  catch (e) { toast.show((e as Error).message, true); return undefined; }
}
