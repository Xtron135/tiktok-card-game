/**
 * Project validator (proposal §3.3 step 2): everything that would break or surprise you during a LIVE is found
 * here, before "Build for Live". Errors block the build; warnings and info do not.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { loadContentFromDir } from '@tcg/mode-roguelike/node';
import type { Content } from '@tcg/mode-roguelike';
import { parseRuleSet, type RuleSet } from '@tcg/gift-pipeline';
import { loadProjectManifest, type ProjectManifest } from '@tcg/schema';
import { AssetLibrary, artRefs, assetWarnings, ART_SLOTS, type AssetMeta } from './assets.ts';
import { readJson } from './projects.ts';

export type IssueLevel = 'error' | 'warning' | 'info';
export type Issue = { level: IssueLevel; where: string; message: string };
export type ValidationReport = {
  ok: boolean; errors: number; warnings: number; issues: Issue[];
  stats: Record<string, number>;
};
export type Validated = ValidationReport & { manifest: ProjectManifest | null; content: Content | null; rules: RuleSet | null; assets: AssetMeta[] };

/** Walk effect lists for ids that must exist in content. */
function effectRefs(effects: unknown, out: { status: Set<string>; card: Set<string> }): void {
  if (Array.isArray(effects)) { for (const e of effects) effectRefs(e, out); return; }
  if (!effects || typeof effects !== 'object') return;
  for (const [k, v] of Object.entries(effects as Record<string, unknown>)) {
    if (k === 'status' && typeof v === 'string') out.status.add(v);
    else if ((k === 'card' || k === 'cardId') && typeof v === 'string') out.card.add(v);
    else if (v && typeof v === 'object') effectRefs(v, out);
  }
}

export async function validateProject(dir: string): Promise<Validated> {
  const issues: Issue[] = [];
  const add = (level: IssueLevel, where: string, message: string) => issues.push({ level, where, message });

  // project.json
  let manifest: ProjectManifest | null = null;
  if (!existsSync(join(dir, 'project.json'))) add('error', 'project.json', 'Missing project.json');
  else {
    try {
      const m = loadProjectManifest(await readJson(join(dir, 'project.json')));
      if (m.ok) manifest = m.value.manifest;
      else for (const i of m.error) add('error', `project.json ${i.path}`.trim(), i.message);
    } catch (e) { add('error', 'project.json', `Invalid JSON: ${(e as Error).message}`); }
  }

  // content (same loader + cross-reference checks the engine uses)
  let content: Content | null = null;
  const c = await loadContentFromDir(dir);
  if (c.ok) content = c.value;
  else for (const i of c.error) add('error', `content ${i.path}`.trim(), i.message);

  if (content && manifest && !content.characters.has(manifest.defaultCharacter)) add('error', 'project.json defaultCharacter', `Hero "${manifest.defaultCharacter}" does not exist in characters.json`);
  if (content && content.characters.size === 0) add('error', 'content characters.json', 'No heroes: add at least one character');

  // gift rules
  let rules: RuleSet | null = null;
  const rf = join(dir, 'live', 'gift_rules.json');
  if (!existsSync(rf)) add('error', 'live/gift_rules.json', 'Missing gift rules file (copy one from the starter project)');
  else {
    try {
      const r = parseRuleSet(await readJson(rf));
      if (r.ok) rules = r.value;
      else for (const i of r.issues) add('error', `gift_rules.json ${i.path}`.trim(), i.message);
    } catch (e) { add('error', 'gift_rules.json', `Invalid JSON: ${(e as Error).message}`); }
  }
  if (rules && content) {
    const enabled = rules.rules.filter((r) => r.enabled);
    if (rules.rules.length && !enabled.length) add('warning', 'gift_rules.json', 'All gift rules are disabled');
    const tables = new Set(rules.giftTables.map((t) => t.id));
    for (const r of rules.rules) {
      if (r.table !== undefined && !tables.has(r.table)) add('warning', `gift rule "${r.name}"`, `Its gift table "${r.table}" does not exist, so it is listed without a table`);
      const refs = { status: new Set<string>(), card: new Set<string>() };
      effectRefs(r.action, refs);
      for (const s of refs.status) if (!content.statuses.has(s)) add('error', `gift rule "${r.name}"`, `Uses buff/debuff "${s}" that does not exist`);
      for (const k of refs.card) if (!content.cards.has(k)) add('error', `gift rule "${r.name}"`, `Uses card "${k}" that does not exist`);
    }
    const seen = new Map<string, string>();
    for (const r of rules.rules) { if (seen.has(r.id)) add('error', `gift rule "${r.name}"`, `Duplicate rule id "${r.id}" (also "${seen.get(r.id)}")`); seen.set(r.id, r.name); }
  }

  // assets
  const lib = new AssetLibrary(dir);
  const assets = await lib.list();
  const byId = new Map(assets.map((a) => [a.id, a]));
  for (const a of assets) {
    if (!existsSync(lib.sourcePath(a))) add('error', `asset ${a.id}`, `Image file missing (${a.category}/${a.file})`);
    for (const w of assetWarnings(a)) add(w.level, `asset ${a.id}`, w.message);
  }
  const used = new Set<string>();
  for (const r of await artRefs(dir)) {
    used.add(r.assetId);
    const a = byId.get(r.assetId);
    if (!a) { add('error', `${r.file} "${r.itemName}"`, `${r.field} uses image "${r.assetId}" that is not in the asset library`); continue; }
    const want = ART_SLOTS.find((s) => s.file === r.file)?.category;
    if (want && a.category !== want) add('info', `${r.file} "${r.itemName}"`, `Uses a "${a.category}" image; it will be sized like ${a.category} (${want} expected)`);
  }
  for (const a of assets) if (!used.has(a.id)) add('info', `asset ${a.id}`, 'Not used by anything (it is left out of the build)');

  const errors = issues.filter((i) => i.level === 'error').length;
  const warnings = issues.filter((i) => i.level === 'warning').length;
  const order: Record<IssueLevel, number> = { error: 0, warning: 1, info: 2 };
  issues.sort((a, b) => order[a.level] - order[b.level]);
  return {
    ok: errors === 0, errors, warnings, issues, manifest, content, rules, assets,
    stats: {
      cards: content?.cards.size ?? 0, monsters: content?.monsters.size ?? 0, heroes: content?.characters.size ?? 0,
      relics: content?.relics.size ?? 0, potions: content?.potions.size ?? 0, giftRules: rules?.rules.length ?? 0,
      assets: assets.length, assetsUsed: used.size,
    },
  };
}

/** Report without the loaded objects (for the Studio API). */
export function report(v: Validated): ValidationReport {
  return { ok: v.ok, errors: v.errors, warnings: v.warnings, issues: v.issues, stats: v.stats };
}
