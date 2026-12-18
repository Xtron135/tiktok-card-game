/**
 * Which project the Live Runtime plays (Phase 6). Order: --project argument, else the project marked
 * "Use for LIVE" in Studio (userdata/settings/live.json), else the bundled starter project.
 * If the project has a build (.build/latest.json), the runtime loads that read-only snapshot (with art);
 * otherwise it falls back to the source files (no art) and says so.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

export type LiveProject = { sourceDir: string; contentDir: string; buildId: string | null; mediaDir: string | null; note: string | null };

export function liveSettingsFile(userdata: string): string { return join(userdata, 'settings', 'live.json'); }

export function readLiveSetting(userdata: string): string | null {
  try {
    const v = JSON.parse(readFileSync(liveSettingsFile(userdata), 'utf8')) as { project?: unknown };
    return typeof v.project === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(v.project) ? v.project : null;
  } catch { return null; }
}

export function resolveLiveProject(o: { appRoot: string; userdata: string; projectArg?: string | undefined }): LiveProject {
  let src: string;
  let note: string | null = null;
  if (o.projectArg) src = resolve(o.appRoot, o.projectArg);
  else {
    const id = readLiveSetting(o.userdata);
    const dir = id ? join(o.appRoot, 'projects', id) : null;
    if (dir && existsSync(join(dir, 'project.json'))) src = dir;
    else {
      if (id) note = `Project "${id}" (chosen in Studio) not found, using the starter project.`;
      src = join(o.appRoot, 'examples', 'starter-project');
    }
  }
  try {
    const latest = JSON.parse(readFileSync(join(src, '.build', 'latest.json'), 'utf8')) as { buildId?: unknown };
    const id = typeof latest.buildId === 'string' && /^\d{8}-\d{6}-[0-9a-f]{6}$/.test(latest.buildId) ? latest.buildId : null;
    const dir = id ? join(src, '.build', id) : null;
    if (id && dir && existsSync(join(dir, 'manifest.json'))) return { sourceDir: src, contentDir: dir, buildId: id, mediaDir: join(dir, 'media'), note };
  } catch { /* no build */ }
  const isStarter = src === join(o.appRoot, 'examples', 'starter-project');
  return { sourceDir: src, contentDir: src, buildId: null, mediaDir: null, note: note ?? (isStarter ? null : 'No build yet: playing the source files without art. Press "Build for Live" in Studio.') };
}

/** Newest modification time (ms) of a project's source files (everything except .build). */
export function newestSourceMtime(dir: string): number {
  let max = 0;
  const walk = (d: string, depth: number) => {
    let entries: import('node:fs').Dirent[];
    try { entries = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name === '.build' || e.name.startsWith('.git')) continue;
      const f = join(d, e.name);
      if (e.isDirectory()) { if (depth < 6) walk(f, depth + 1); }
      else { try { max = Math.max(max, statSync(f).mtimeMs); } catch { /* gone */ } }
    }
  };
  walk(dir, 0);
  return max;
}

/**
 * Does the project need a (re)build before playing? true when it has no build yet, or when any source file
 * (cards, monsters, gift rules, assets...) was saved after the latest build was made.
 */
export function buildIsStale(projectDir: string): boolean {
  try {
    const latest = JSON.parse(readFileSync(join(projectDir, '.build', 'latest.json'), 'utf8')) as { createdAt?: unknown };
    const at = typeof latest.createdAt === 'string' ? Date.parse(latest.createdAt) : NaN;
    if (!Number.isFinite(at)) return true;
    return newestSourceMtime(projectDir) > at + 1000;
  } catch { return true; }
}
