/**
 * Build for Live (proposal §3.3): validate, then write an immutable snapshot the Live Runtime loads read-only:
 *   <project>/.build/<buildId>/
 *     project.json, content/*.json, live/gift_rules.json   (art/icon fields point at /media/<file>)
 *     media/<assetId>-<hash>.webp                           (live-sized WebP, only assets that are used)
 *     manifest.json                                         (build id, source hash, media list)
 *   <project>/.build/latest.json                            (which build "run.bat game" uses)
 * Image encoding is cached by content hash in .build/cache, so rebuilding after a text change takes a second.
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { CONTENT_FILES } from '@tcg/mode-roguelike';
import { writeFileAtomic } from '@tcg/shared';
import { AssetLibrary, ART_FIELDS, LIVE_MAX, type AssetMeta } from './assets.ts';
import { readJson, StudioError, writeJson } from './projects.ts';
import { report, validateProject, type ValidationReport } from './validate.ts';

export const KEEP_BUILDS = 5;
export type MediaEntry = { file: string; width: number; height: number; bytes: number };
export type BuildManifest = {
  buildId: string; projectId: string; projectName: string; createdAt: string; app: string;
  sourceHash: string; media: Record<string, MediaEntry>; stats: Record<string, number>; warnings: number;
};
export type BuildResult = { buildId: string; dir: string; manifest: BuildManifest; report: ValidationReport; encoded: number; cached: number; ms: number };

const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);

/** Live-size WebP of one asset (cached by source hash + size). */
async function liveVariant(lib: AssetLibrary, a: AssetMeta): Promise<{ buf: Buffer; width: number; height: number; cached: boolean }> {
  const max = LIVE_MAX[a.category];
  const cache = join(lib.projectDir, '.build', 'cache', `live-${a.sha256.slice(0, 16)}-${max}.webp`);
  if (existsSync(cache)) {
    const buf = await readFile(cache);
    const md = await sharp(buf).metadata();
    return { buf, width: md.width ?? 0, height: md.height ?? 0, cached: true };
  }
  const { data, info } = await sharp(await readFile(lib.sourcePath(a)), { animated: false, limitInputPixels: 100_000_000 })
    .rotate().resize(max, max, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 80, alphaQuality: 90 }).toBuffer({ resolveWithObject: true });
  await writeFileAtomic(cache, data);
  return { buf: data, width: info.width, height: info.height, cached: false };
}

export async function buildProject(projectDir: string, opts: { app?: string; now?: Date } = {}): Promise<BuildResult> {
  const t0 = Date.now();
  const v = await validateProject(projectDir);
  if (!v.ok || !v.manifest) {
    const first = v.issues.filter((i) => i.level === 'error').slice(0, 3).map((i) => `${i.where}: ${i.message}`).join(' | ');
    const e = new StudioError(`Fix ${v.errors} error(s) before building. ${first}`);
    (e as StudioError & { report?: ValidationReport }).report = report(v);
    throw e;
  }
  const lib = new AssetLibrary(projectDir);
  const byId = new Map(v.assets.map((a) => [a.id, a]));

  // raw source files (kept exactly, except art fields)
  const files: { rel: string; doc: unknown }[] = [{ rel: 'project.json', doc: await readJson(join(projectDir, 'project.json')) }];
  for (const n of CONTENT_FILES) {
    const f = join(projectDir, 'content', `${n}.json`);
    if (existsSync(f)) files.push({ rel: `content/${n}.json`, doc: await readJson(f) });
  }
  if (existsSync(join(projectDir, 'live', 'gift_rules.json'))) files.push({ rel: 'live/gift_rules.json', doc: await readJson(join(projectDir, 'live', 'gift_rules.json')) });

  // media: encode used assets only
  const used = new Set<string>();
  for (const f of files) {
    const items = (f.doc as { items?: Record<string, unknown>[] }).items;
    if (f.rel.startsWith('content/') && Array.isArray(items)) for (const it of items) for (const k of ART_FIELDS) if (typeof it[k] === 'string' && it[k]) used.add(it[k] as string);
  }
  const media: Record<string, MediaEntry> = {};
  const bufs = new Map<string, Buffer>();
  let encoded = 0, cached = 0;
  for (const id of [...used].sort()) {
    const a = byId.get(id)!;
    const r = await liveVariant(lib, a);
    if (r.cached) cached++; else encoded++;
    const file = `${id}-${a.sha256.slice(0, 8)}.webp`;
    media[id] = { file, width: r.width, height: r.height, bytes: r.buf.byteLength };
    bufs.set(file, r.buf);
  }

  // rewrite art ids → served URLs
  for (const f of files) {
    const items = (f.doc as { items?: Record<string, unknown>[] }).items;
    if (!f.rel.startsWith('content/') || !Array.isArray(items)) continue;
    for (const it of items) for (const k of ART_FIELDS) if (typeof it[k] === 'string' && media[it[k] as string]) it[k] = `/media/${media[it[k] as string]!.file}`;
  }

  const sourceHash = createHash('sha256').update(JSON.stringify(files)).update(JSON.stringify(media)).digest('hex');
  const now = opts.now ?? new Date();
  const buildId = `${stamp(now)}-${sourceHash.slice(0, 6)}`;
  const root = join(projectDir, '.build');
  const dir = join(root, buildId);
  const tmp = join(root, `${buildId}.tmp`);
  await rm(tmp, { recursive: true, force: true });
  for (const f of files) await writeJson(join(tmp, f.rel), f.doc);
  await mkdir(join(tmp, 'media'), { recursive: true });
  for (const [file, buf] of bufs) await writeFileAtomic(join(tmp, 'media', file), buf);
  const manifest: BuildManifest = {
    buildId, projectId: v.manifest.id, projectName: v.manifest.name, createdAt: now.toISOString(), app: opts.app ?? '0.6.0',
    sourceHash, media, stats: v.stats, warnings: v.warnings,
  };
  await writeJson(join(tmp, 'manifest.json'), manifest);
  await rm(dir, { recursive: true, force: true });
  await rename(tmp, dir);
  await writeJson(join(root, 'latest.json'), { buildId, createdAt: manifest.createdAt });
  await pruneBuilds(root, buildId);
  return { buildId, dir, manifest, report: report(v), encoded, cached, ms: Date.now() - t0 };
}

/** Keep the newest KEEP_BUILDS builds (the cache and the current one always stay). */
export async function pruneBuilds(root: string, keep: string): Promise<string[]> {
  const ids = (await readdir(root, { withFileTypes: true })).filter((d) => d.isDirectory() && /^\d{8}-\d{6}-[0-9a-f]{6}(\.tmp)?$/.test(d.name)).map((d) => d.name).sort().reverse();
  const drop = ids.filter((id, i) => id !== keep && (i >= KEEP_BUILDS || id.endsWith('.tmp')));
  for (const id of drop) await rm(join(root, id), { recursive: true, force: true });
  return drop;
}

export async function listBuilds(projectDir: string): Promise<{ latest: string | null; builds: BuildManifest[] }> {
  const root = join(projectDir, '.build');
  if (!existsSync(root)) return { latest: null, builds: [] };
  let latest: string | null = null;
  try { latest = (await readJson<{ buildId: string }>(join(root, 'latest.json'))).buildId; } catch { /* none */ }
  const builds: BuildManifest[] = [];
  for (const d of (await readdir(root)).sort().reverse()) {
    const m = join(root, d, 'manifest.json');
    if (existsSync(m)) { try { builds.push(await readJson<BuildManifest>(m)); } catch { /* skip */ } }
  }
  return { latest, builds };
}

/** Make an older build the one Live uses (rollback). */
export async function useBuild(projectDir: string, buildId: string): Promise<void> {
  if (!/^\d{8}-\d{6}-[0-9a-f]{6}$/.test(buildId) || !existsSync(join(projectDir, '.build', buildId, 'manifest.json'))) throw new StudioError(`Build "${buildId}" not found`, 404);
  await writeJson(join(projectDir, '.build', 'latest.json'), { buildId, createdAt: new Date().toISOString() });
}

