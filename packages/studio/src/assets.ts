/**
 * Asset library (proposal §6): originals in `assets/source/<category>/`, metadata in `assets/meta/<id>.json`.
 * Content refers to art by ASSET ID (never by path), so replacing an image never breaks a card.
 * Live never loads originals: the build makes WebP "live" variants sized per category (see build.ts).
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm } from 'node:fs/promises';
import { extname, join } from 'node:path';
import sharp from 'sharp';
import { CONTENT_FILES, statusLasts } from '@tcg/mode-roguelike';
import { writeFileAtomic } from '@tcg/shared';
import { readJson, slugify, StudioError, writeJson } from './projects.ts';

export const CATEGORIES = ['cards', 'monsters', 'characters', 'backgrounds', 'icons', 'events', 'ui'] as const;
export type AssetCategory = (typeof CATEGORIES)[number];

/** Longest side of the live (WebP) variant per category. */
export const LIVE_MAX: Record<AssetCategory, number> = { cards: 512, monsters: 768, characters: 768, backgrounds: 1920, icons: 128, events: 768, ui: 1024 };
export const THUMB_MAX = 256;
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const FORMATS: Record<string, string> = { png: 'png', jpeg: 'jpg', webp: 'webp', gif: 'gif', avif: 'avif' };

export type AssetMeta = {
  id: string; name: string; category: AssetCategory; file: string; format: string;
  width: number; height: number; bytes: number; sha256: string;
  createdAt: string; updatedAt: string; source: 'upload' | 'ai'; note: string; tags: string[];
  /** Set when made by the AI image plugin: how to make more like it. */
  ai?: { provider: string; model: string; prompt: string; fullPrompt: string; negative: string; seed: number; shape: string; at: string; job: string; parent?: string | undefined } | undefined;
};
export type AssetWarning = { level: 'warning' | 'info'; message: string };
export type AssetView = AssetMeta & { usedBy: string[]; warnings: AssetWarning[]; decodedMB: number };

/** Content fields that hold asset ids. */
export const ART_FIELDS = ['art', 'icon'] as const;

export function assetWarnings(m: Pick<AssetMeta, 'width' | 'height' | 'bytes' | 'category'>): AssetWarning[] {
  const w: AssetWarning[] = [];
  const decoded = (m.width * m.height * 4) / (1024 * 1024);
  const max = LIVE_MAX[m.category];
  if (decoded > 16) w.push({ level: 'warning', message: `Very large image (${m.width}×${m.height}, about ${Math.round(decoded)} MB in memory). The live copy is shrunk to ${max}px, but Studio previews are slow.` });
  if (Math.max(m.width, m.height) < max / 2) w.push({ level: 'info', message: `Small for ${m.category} (${m.width}×${m.height}); it may look blurry (live size ${max}px).` });
  if (m.bytes > 8 * 1024 * 1024) w.push({ level: 'warning', message: `Big file (${(m.bytes / 1048576).toFixed(1)} MB).` });
  return w;
}

export class AssetLibrary {
  readonly projectDir: string;
  constructor(projectDir: string) { this.projectDir = projectDir; }

  get metaDir(): string { return join(this.projectDir, 'assets', 'meta'); }
  sourcePath(m: Pick<AssetMeta, 'category' | 'file'>): string { return join(this.projectDir, 'assets', 'source', m.category, m.file); }

  async list(): Promise<AssetMeta[]> {
    if (!existsSync(this.metaDir)) return [];
    const out: AssetMeta[] = [];
    for (const f of (await readdir(this.metaDir)).sort()) {
      if (!f.endsWith('.json')) continue;
      try { out.push(await readJson<AssetMeta>(join(this.metaDir, f))); } catch { /* broken meta: validator reports it */ }
    }
    return out;
  }

  async get(id: string): Promise<AssetMeta> {
    if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id)) throw new StudioError(`Invalid asset id "${id}"`);
    const f = join(this.metaDir, `${id}.json`);
    if (!existsSync(f)) throw new StudioError(`Asset "${id}" not found`, 404);
    return readJson<AssetMeta>(f);
  }

  /** Inspect an upload: must be a real raster image (checked by decoding, not by file name). */
  static async probe(data: Uint8Array): Promise<{ format: string; width: number; height: number }> {
    if (data.byteLength === 0) throw new StudioError('Empty file');
    if (data.byteLength > MAX_UPLOAD_BYTES) throw new StudioError(`File too big (max ${MAX_UPLOAD_BYTES / 1048576} MB)`);
    let md: Awaited<ReturnType<ReturnType<typeof sharp>['metadata']>>;
    try { md = await sharp(data, { animated: false, limitInputPixels: 100_000_000 }).metadata(); }
    catch { throw new StudioError('Not a supported image (use PNG, JPG, WebP, GIF or AVIF)'); }
    const format = FORMATS[md.format ?? ''];
    if (!format || !md.width || !md.height) throw new StudioError(`Unsupported image type "${md.format ?? 'unknown'}" (use PNG, JPG, WebP, GIF or AVIF; SVG is not supported yet)`);
    return { format, width: md.width, height: md.height };
  }

  /** Add an image. Returns its metadata (id derived from the file name, made unique). */
  async import(data: Uint8Array, originalName: string, category: string, opts: { name?: string; note?: string; source?: AssetMeta['source']; ai?: AssetMeta['ai'] } = {}): Promise<AssetMeta> {
    if (!(CATEGORIES as readonly string[]).includes(category)) throw new StudioError(`Unknown category "${category}"`);
    const p = await AssetLibrary.probe(data);
    const sha = createHash('sha256').update(data).digest('hex');
    const base = slugify(originalName.replace(extname(originalName), ''), 'image').slice(0, 40);
    let id = base;
    for (let i = 2; existsSync(join(this.metaDir, `${id}.json`)); i++) id = `${base}-${i}`;
    const now = new Date().toISOString();
    const meta: AssetMeta = {
      id, name: (opts.name ?? originalName.replace(extname(originalName), '')).slice(0, 100) || id, category: category as AssetCategory,
      file: `${id}.${p.format}`, format: p.format, width: p.width, height: p.height, bytes: data.byteLength, sha256: sha,
      createdAt: now, updatedAt: now, source: opts.source ?? 'upload', note: opts.note ?? '', tags: [],
      ...(opts.ai ? { ai: opts.ai } : {}),
    };
    await writeFileAtomic(this.sourcePath(meta), data);
    await writeJson(join(this.metaDir, `${id}.json`), meta);
    return meta;
  }

  /** Swap the image behind an id (every card using it changes on the next build). */
  async replace(id: string, data: Uint8Array): Promise<AssetMeta> {
    const old = await this.get(id);
    const p = await AssetLibrary.probe(data);
    const next: AssetMeta = { ...old, file: `${id}.${p.format}`, format: p.format, width: p.width, height: p.height, bytes: data.byteLength, sha256: createHash('sha256').update(data).digest('hex'), updatedAt: new Date().toISOString() };
    await writeFileAtomic(this.sourcePath(next), data);
    if (next.file !== old.file) await rm(this.sourcePath(old), { force: true });
    await writeJson(join(this.metaDir, `${id}.json`), next);
    return next;
  }

  async update(id: string, patch: { name?: string | undefined; note?: string | undefined; tags?: string[] | undefined; category?: string | undefined }): Promise<AssetMeta> {
    const m = await this.get(id);
    const next = { ...m };
    if (patch.name !== undefined) next.name = patch.name.trim().slice(0, 100) || m.name;
    if (patch.note !== undefined) next.note = patch.note.slice(0, 1000);
    if (patch.tags !== undefined) next.tags = patch.tags.map((t) => t.trim().slice(0, 40)).filter(Boolean).slice(0, 20);
    if (patch.category !== undefined && patch.category !== m.category) {
      if (!(CATEGORIES as readonly string[]).includes(patch.category)) throw new StudioError(`Unknown category "${patch.category}"`);
      next.category = patch.category as AssetCategory;
      await mkdir(join(this.projectDir, 'assets', 'source', next.category), { recursive: true });
      await rename(this.sourcePath(m), this.sourcePath(next));
    }
    next.updatedAt = new Date().toISOString();
    await writeJson(join(this.metaDir, `${id}.json`), next);
    return next;
  }

  /** Delete an unused asset (refuses while content still uses it). */
  async remove(id: string): Promise<void> {
    const m = await this.get(id);
    const used = (await this.usage()).get(id) ?? [];
    if (used.length) throw new StudioError(`Still used by ${used.slice(0, 5).join(', ')}${used.length > 5 ? ` and ${used.length - 5} more` : ''}. Remove it from those first.`, 409);
    await rm(this.sourcePath(m), { force: true });
    await rm(join(this.metaDir, `${id}.json`), { force: true });
  }

  /** asset id → ["cards/slash.art", ...] from every content file. */
  async usage(): Promise<Map<string, string[]>> {
    const map = new Map<string, string[]>();
    for (const r of await artRefs(this.projectDir)) {
      const list = map.get(r.assetId) ?? [];
      list.push(`${r.file}/${r.itemId}.${r.field}`);
      map.set(r.assetId, list);
    }
    return map;
  }

  async views(): Promise<AssetView[]> {
    const usage = await this.usage();
    return (await this.list()).map((m) => ({ ...m, usedBy: usage.get(m.id) ?? [], warnings: assetWarnings(m), decodedMB: Math.round((m.width * m.height * 4) / 104857.6) / 10 }));
  }

  /** WebP thumbnail for the Studio browser (cached next to the build cache, by content hash). */
  async thumb(id: string): Promise<Buffer> {
    const m = await this.get(id);
    const cache = join(this.projectDir, '.build', 'cache', `thumb-${m.sha256.slice(0, 16)}.webp`);
    if (existsSync(cache)) return readFile(cache);
    const buf = await sharp(await readFile(this.sourcePath(m)), { animated: false }).rotate().resize(THUMB_MAX, THUMB_MAX, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 70 }).toBuffer();
    await writeFileAtomic(cache, buf);
    return buf;
  }
}

export type ArtRef = { file: string; itemId: string; itemName: string; field: (typeof ART_FIELDS)[number]; assetId: string };

/** Every content item with an art/icon field set (raw JSON, so it works even when content has errors). */
export async function artRefs(projectDir: string): Promise<ArtRef[]> {
  const out: ArtRef[] = [];
  for (const name of CONTENT_FILES) {
    const f = join(projectDir, 'content', `${name}.json`);
    if (!existsSync(f)) continue;
    let doc: { items?: unknown };
    try { doc = await readJson(f); } catch { continue; }
    if (!Array.isArray(doc.items)) continue;
    for (const it of doc.items as Record<string, unknown>[]) {
      for (const field of ART_FIELDS) {
        const v = it?.[field];
        if (typeof v === 'string' && v) out.push({ file: name, itemId: String(it.id), itemName: String(it.name ?? it.title ?? it.id), field, assetId: v });
      }
    }
  }
  return out;
}

/** Which content files/fields can take art, for the Studio "Art" tab. */
export const ART_SLOTS: { file: (typeof CONTENT_FILES)[number]; field: (typeof ART_FIELDS)[number]; label: string; category: AssetCategory }[] = [
  { file: 'cards', field: 'art', label: 'Cards', category: 'cards' },
  { file: 'monsters', field: 'art', label: 'Monsters', category: 'monsters' },
  { file: 'characters', field: 'art', label: 'Heroes', category: 'characters' },
  { file: 'relics', field: 'icon', label: 'Relics', category: 'icons' },
  { file: 'potions', field: 'icon', label: 'Potions', category: 'icons' },
  { file: 'statuses', field: 'icon', label: 'Buffs / debuffs', category: 'icons' },
  { file: 'events', field: 'art', label: 'Events', category: 'events' },
];

/** List items of one art slot with their current asset. */
export type ArtItem = { id: string; name: string; assetId: string | null; text: string; tag: string; lasts?: string | undefined };
export async function artItems(projectDir: string, file: string): Promise<ArtItem[]> {
  const slot = ART_SLOTS.find((s) => s.file === file);
  if (!slot) throw new StudioError(`No art slot for "${file}"`);
  const f = join(projectDir, 'content', `${file}.json`);
  if (!existsSync(f)) return [];
  const doc = await readJson<{ items?: Record<string, unknown>[] }>(f);
  return (doc.items ?? []).map((it) => ({
    id: String(it.id), name: String(it.name ?? it.title ?? it.id),
    assetId: typeof it[slot.field] === 'string' && it[slot.field] ? String(it[slot.field]) : null,
    text: typeof it.description === 'string' ? it.description : typeof it.text === 'string' ? it.text : '',
    tag: String(it.kind ?? it.rarity ?? it.category ?? ''),
    ...(file === 'statuses' ? { lasts: statusLasts(it as { stacking: string; decay?: { when: string; by: number | 'all' } }) } : {}),
  }));
}

/** Set or clear (null) the art of one content item. Edits only that field; the rest of the file is kept as is. */
export async function setArt(projectDir: string, file: string, itemId: string, assetId: string | null): Promise<void> {
  const slot = ART_SLOTS.find((s) => s.file === file);
  if (!slot) throw new StudioError(`No art slot for "${file}"`);
  if (assetId !== null && !existsSync(join(projectDir, 'assets', 'meta', `${assetId}.json`))) throw new StudioError(`Asset "${assetId}" not found`, 404);
  const f = join(projectDir, 'content', `${file}.json`);
  const doc = await readJson<{ items?: Record<string, unknown>[] }>(f);
  const it = doc.items?.find((x) => x.id === itemId);
  if (!it) throw new StudioError(`${file}: "${itemId}" not found`, 404);
  if (assetId === null) delete it[slot.field];
  else it[slot.field] = assetId;
  await writeJson(f, doc);
}
