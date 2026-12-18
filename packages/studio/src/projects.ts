/**
 * Project manager (Phase 6): game projects live in `projects/<id>/` (kept by uninstall "keep" mode, shareable,
 * can be in git). Studio edits these source projects; the Live Runtime only ever loads a built snapshot.
 */
import { cp, mkdir, readdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { IdSchema, loadProjectManifest, type ProjectManifest } from '@tcg/schema';
import { writeFileAtomic } from '@tcg/shared';

export type ProjectSummary = {
  id: string; name: string; description: string; dir: string;
  modifiedAt: string; latestBuild: string | null; error: string | null;
};

export class StudioError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; this.name = 'StudioError'; }
}

/** "My Cool Game!" → "my-cool-game" (valid project / asset id). */
export function slugify(s: string, fallback = 'project'): string {
  const out = s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return out || fallback;
}

export async function readJson<T = unknown>(file: string): Promise<T> {
  return JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')) as T;
}

export async function writeJson(file: string, data: unknown): Promise<void> {
  await writeFileAtomic(file, JSON.stringify(data, null, 2) + '\n');
}

export class ProjectStore {
  /** Folder holding all projects (`<app>/projects`). */
  readonly root: string;
  /** Template copied by "New project" (examples/starter-project). */
  readonly template: string;
  /** Where deleted projects go (never hard-deleted by the app). */
  readonly trash: string;

  constructor(o: { root: string; template: string; trash: string }) {
    this.root = resolve(o.root);
    this.template = resolve(o.template);
    this.trash = resolve(o.trash);
  }

  /** Resolve a project folder from its id, refusing anything that is not a plain id inside root. */
  dir(id: string): string {
    if (!IdSchema.safeParse(id).success) throw new StudioError(`Invalid project id "${id}"`);
    const d = join(this.root, id);
    if (!d.startsWith(this.root + sep)) throw new StudioError('Invalid project path');
    return d;
  }

  async exists(id: string): Promise<boolean> { return existsSync(join(this.dir(id), 'project.json')); }

  async manifest(id: string): Promise<ProjectManifest> {
    const d = this.dir(id);
    if (!existsSync(join(d, 'project.json'))) throw new StudioError(`Project "${id}" not found`, 404);
    const m = loadProjectManifest(await readJson(join(d, 'project.json')));
    if (!m.ok) throw new StudioError(`project.json: ${m.error.map((i) => `${i.path} ${i.message}`).join('; ')}`);
    return m.value.manifest;
  }

  async list(): Promise<ProjectSummary[]> {
    if (!existsSync(this.root)) return [];
    const out: ProjectSummary[] = [];
    for (const name of (await readdir(this.root)).sort()) {
      if (!IdSchema.safeParse(name).success) continue;
      const d = join(this.root, name);
      if (!existsSync(join(d, 'project.json'))) continue;
      const st = await stat(join(d, 'project.json'));
      let latest: string | null = null;
      try { latest = (await readJson<{ buildId: string }>(join(d, '.build', 'latest.json'))).buildId; } catch { /* none */ }
      try {
        const m = await this.manifest(name);
        out.push({ id: name, name: m.name, description: m.description ?? '', dir: d, modifiedAt: st.mtime.toISOString(), latestBuild: latest, error: m.id !== name ? `project.json id "${m.id}" differs from folder name` : null });
      } catch (e) {
        out.push({ id: name, name, description: '', dir: d, modifiedAt: st.mtime.toISOString(), latestBuild: latest, error: (e as Error).message });
      }
    }
    return out;
  }

  /** Pick a free id based on `base` (base, base-2, base-3...). */
  async freeId(base: string): Promise<string> {
    const b = slugify(base);
    for (let i = 1; i < 1000; i++) {
      const id = i === 1 ? b : `${b.slice(0, 36)}-${i}`;
      if (!existsSync(join(this.root, id))) return id;
    }
    throw new StudioError('No free project id');
  }

  /** New project from the starter template (content, gift rules; no build, no user data). */
  async create(name: string, from?: string): Promise<ProjectSummary> {
    const clean = name.trim().slice(0, 100);
    if (!clean) throw new StudioError('Give the project a name');
    const src = from ? this.dir(from) : this.template;
    if (!existsSync(join(src, 'project.json'))) throw new StudioError(from ? `Project "${from}" not found` : 'Starter template missing', 404);
    const id = await this.freeId(clean);
    const dest = join(this.root, id);
    await mkdir(this.root, { recursive: true });
    await cp(src, dest, { recursive: true, filter: (s) => !s.split(/[\\/]/).includes('.build') });
    const pj = await readJson<Record<string, unknown>>(join(dest, 'project.json'));
    pj.id = id;
    pj.name = clean;
    if (!from) pj.description = '';
    await writeJson(join(dest, 'project.json'), pj);
    return (await this.list()).find((p) => p.id === id)!;
  }

  duplicate(id: string, name?: string): Promise<ProjectSummary> {
    return this.manifest(id).then((m) => this.create(name?.trim() || `${m.name} copy`, id));
  }

  /** Edit project.json fields the Studio exposes (validated before saving). */
  async update(id: string, patch: { name?: string | undefined; description?: string | undefined; defaultCharacter?: string | undefined }): Promise<ProjectManifest> {
    const file = join(this.dir(id), 'project.json');
    const pj = await readJson<Record<string, unknown>>(file);
    if (patch.name !== undefined) pj.name = patch.name.trim();
    if (patch.description !== undefined) pj.description = patch.description;
    if (patch.defaultCharacter !== undefined) pj.defaultCharacter = patch.defaultCharacter;
    const m = loadProjectManifest(pj);
    if (!m.ok) throw new StudioError(m.error.map((i) => `${i.path} ${i.message}`).join('; '));
    await writeJson(file, pj);
    return m.value.manifest;
  }

  /** Move to the trash folder (recoverable). Never deletes files itself. */
  async remove(id: string): Promise<string> {
    const d = this.dir(id);
    if (!existsSync(d)) throw new StudioError(`Project "${id}" not found`, 404);
    await mkdir(this.trash, { recursive: true });
    const dest = join(this.trash, `${id}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
    try { await rename(d, dest); }
    catch { await cp(d, dest, { recursive: true }); await rm(d, { recursive: true, force: true }); }
    return dest;
  }
}
