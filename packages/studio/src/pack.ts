/**
 * .tcgpack = a zip of a project without .build/ (proposal §19.2). Import checks every entry: no paths outside
 * the project (zip-slip), only known folders and file types, size limits (zip bombs), schema version +
 * migrations via loadProjectManifest. Viewer data (userdata/) is never inside a project, so never in a pack.
 */
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { unzipSync, zipSync, type Zippable } from 'fflate';
import { loadProjectManifest } from '@tcg/schema';
import { writeFileAtomic } from '@tcg/shared';
import { StudioError, type ProjectStore, type ProjectSummary } from './projects.ts';

export const PACK_LIMITS = { files: 5000, totalBytes: 500 * 1024 * 1024, fileBytes: 50 * 1024 * 1024 };

/** Folders/extensions allowed in a pack (anything else is skipped on export and refused on import). */
const ALLOWED: RegExp[] = [
  /^project\.json$/,
  /^content\/[a-z0-9_-]+\.json$/,
  /^live\/[a-z0-9_-]+\.json$/,
  /^presentation\/[A-Za-z0-9_./-]+\.(json|css|woff2|ttf|otf|png|jpe?g|webp|gif|avif|ogg|mp3|wav)$/,
  /^assets\/source\/[a-z]+\/[a-z0-9][a-z0-9_-]{0,63}\.(png|jpe?g|webp|gif|avif)$/,
  /^assets\/meta\/[a-z0-9][a-z0-9_-]{0,63}\.json$/,
  /^tests\/[A-Za-z0-9_./-]+\.json$/,
  /^README\.md$/,
];
export const isAllowedPackPath = (p: string) => !p.split('/').includes('..') && ALLOWED.some((r) => r.test(p));

async function walk(dir: string, base: string, out: string[]): Promise<void> {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== '.build' && !e.name.startsWith('.')) await walk(full, base, out); }
    else if (e.isFile()) out.push(relative(base, full).split(sep).join('/'));
  }
}

/** Zip a project folder. Returns the zip bytes and what was skipped. */
export async function exportPack(projectDir: string): Promise<{ data: Uint8Array; files: number; skipped: string[] }> {
  if (!existsSync(join(projectDir, 'project.json'))) throw new StudioError('Not a project folder', 404);
  const paths: string[] = [];
  await walk(projectDir, projectDir, paths);
  const z: Zippable = {};
  const skipped: string[] = [];
  let total = 0;
  for (const p of paths.sort()) {
    if (!isAllowedPackPath(p)) { skipped.push(p); continue; }
    const st = await stat(join(projectDir, p));
    total += st.size;
    if (total > PACK_LIMITS.totalBytes) throw new StudioError('Project too big to export (over 500 MB)');
    const already = /\.(png|jpe?g|webp|gif|avif|woff2|ogg|mp3)$/.test(p);
    z[p] = [new Uint8Array(await readFile(join(projectDir, p))), { level: already ? 0 : 6 }];
  }
  z['tcgpack.json'] = new TextEncoder().encode(JSON.stringify({ format: 'tcgpack', version: 1, exportedAt: new Date().toISOString() }, null, 2));
  return { data: zipSync(z, { mtime: new Date() }), files: Object.keys(z).length - 1, skipped };
}

/** Import a .tcgpack as a NEW project (never overwrites an existing one). */
export async function importPack(store: ProjectStore, data: Uint8Array): Promise<{ project: ProjectSummary; skipped: string[]; migratedFrom: number }> {
  if (data.byteLength < 22 || data[0] !== 0x50 || data[1] !== 0x4b) throw new StudioError('Not a .tcgpack (zip) file');
  let count = 0, total = 0;
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(data, {
      filter: (f) => {
        if (++count > PACK_LIMITS.files) throw new StudioError('Pack has too many files');
        if (f.originalSize > PACK_LIMITS.fileBytes) throw new StudioError(`File too big inside pack: ${f.name}`);
        total += f.originalSize;
        if (total > PACK_LIMITS.totalBytes) throw new StudioError('Pack too big (over 500 MB unpacked)');
        return !f.name.endsWith('/');
      },
    });
  } catch (e) { if (e instanceof StudioError) throw e; throw new StudioError(`Could not read the pack: ${(e as Error).message}`); }
  let names = Object.keys(entries).map((n) => n.replace(/\\/g, '/'));
  // packs zipped by hand often have one top folder: MyGame/project.json
  if (!names.includes('project.json')) {
    const top = names.find((n) => /^[^/]+\/project\.json$/.test(n))?.split('/')[0];
    if (!top) throw new StudioError('No project.json in the pack');
    const re: Record<string, Uint8Array> = {};
    for (const [n, b] of Object.entries(entries)) { const k = n.replace(/\\/g, '/'); if (k.startsWith(`${top}/`)) re[k.slice(top.length + 1)] = b; }
    entries = re; names = Object.keys(re);
  }
  let pj: Record<string, unknown>;
  try { pj = JSON.parse(new TextDecoder().decode(entries['project.json']).replace(/^\uFEFF/, '')) as Record<string, unknown>; }
  catch { throw new StudioError('project.json in the pack is not valid JSON'); }
  const m = loadProjectManifest(pj);
  if (!m.ok) throw new StudioError(`project.json: ${m.error.map((i) => `${i.path} ${i.message}`).join('; ')}`);
  const id = await store.freeId(m.value.manifest.id);
  const dest = store.dir(id);
  const skipped: string[] = [];
  await mkdir(dest, { recursive: true });
  try {
    for (const n of names.sort()) {
      if (n === 'tcgpack.json' || n === 'project.json') continue;
      if (!isAllowedPackPath(n)) { skipped.push(n); continue; }
      const out = join(dest, ...n.split('/'));
      if (!out.startsWith(dest + sep)) { skipped.push(n); continue; }
      await writeFileAtomic(out, entries[n]!);
    }
    const manifest = { ...(m.value.manifest as Record<string, unknown>), id };
    await writeFileAtomic(join(dest, 'project.json'), JSON.stringify(manifest, null, 2) + '\n');
  } catch (e) { await rm(dest, { recursive: true, force: true }); throw e; }
  const project = (await store.list()).find((p) => p.id === id)!;
  return { project, skipped, migratedFrom: m.value.migratedFrom };
}
