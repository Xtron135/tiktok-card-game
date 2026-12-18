/**
 * Content editors (Phase 7): read every content file of a project, save one file at a time, and test gift rules.
 * A save is checked like a build: the whole project content is loaded with the changed file (same loader and
 * cross-reference checks the engine uses), gift rules are parsed and their card/status ids checked. Nothing is
 * written if there is any error, so a project on disk always stays playable.
 */
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CONTENT_FILES, describeEffects, loadContent, type Content, type RawContent } from '@tcg/mode-roguelike';
import { GiftPipeline, GiftSimulator, parseRuleSet, renderLabel, type RuleSet } from '@tcg/gift-pipeline';
import { FakeClock, writeFileAtomic } from '@tcg/shared';
import { StudioError } from './projects.ts';

export const EDITABLE = [...CONTENT_FILES, 'gift_rules'] as const;
export type EditableFile = (typeof EDITABLE)[number];
export type SaveIssue = { where: string; message: string };

const pathOf = (dir: string, file: EditableFile) => (file === 'gift_rules' ? join(dir, 'live', 'gift_rules.json') : join(dir, 'content', `${file}.json`));

async function readJsonFile(path: string): Promise<unknown> {
  return JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
}

/** Raw JSON of every editable file (missing files = undefined). Lists are unwrapped from { items }. */
export async function readAllContent(dir: string): Promise<{ files: Record<string, unknown>; wrapped: string[] }> {
  const files: Record<string, unknown> = {};
  const wrapped: string[] = [];
  for (const f of EDITABLE) {
    const p = pathOf(dir, f);
    if (!existsSync(p)) continue;
    let v: unknown;
    try { v = await readJsonFile(p); } catch (e) { throw new StudioError(`${f}.json is not valid JSON: ${(e as Error).message}`, 422); }
    if (f !== 'gift_rules' && f !== 'dungeon' && v && typeof v === 'object' && !Array.isArray(v) && 'items' in v) { wrapped.push(f); v = (v as { items: unknown }).items; }
    files[f] = v;
  }
  return { files, wrapped };
}

/** Card / status ids used inside effect lists. */
function effectRefs(v: unknown, out: { status: Set<string>; card: Set<string> }): void {
  if (Array.isArray(v)) { for (const x of v) effectRefs(x, out); return; }
  if (!v || typeof v !== 'object') return;
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if (k === 'status' && typeof x === 'string' && x !== 'allDebuffs' && x !== 'allBuffs') out.status.add(x);
    else if (k === 'card' && typeof x === 'string') out.card.add(x);
    else if (x && typeof x === 'object') effectRefs(x, out);
  }
}

export function ruleRefIssues(rules: RuleSet, content: Content): SaveIssue[] {
  const out: SaveIssue[] = [];
  const seen = new Set<string>();
  for (const r of rules.rules) {
    if (seen.has(r.id)) out.push({ where: `gift rule "${r.name}"`, message: `Duplicate rule id "${r.id}"` });
    seen.add(r.id);
    const refs = { status: new Set<string>(), card: new Set<string>() };
    effectRefs(r.action, refs);
    for (const s of refs.status) if (!content.statuses.has(s)) out.push({ where: `gift rule "${r.name}"`, message: `Uses buff/debuff "${s}" that does not exist` });
    for (const c of refs.card) if (!content.cards.has(c)) out.push({ where: `gift rule "${r.name}"`, message: `Uses card "${c}" that does not exist` });
  }
  return out;
}

/** Check the project with `file` replaced by `data`. Returns issues (empty = OK to save). */
export async function checkContent(dir: string, file: EditableFile, data: unknown): Promise<SaveIssue[]> {
  const { files } = await readAllContent(dir);
  files[file] = data;
  const raw: RawContent = {};
  for (const f of CONTENT_FILES) if (files[f] !== undefined) (raw as Record<string, unknown>)[f] = files[f];
  const issues: SaveIssue[] = [];
  const c = loadContent(raw);
  if (!c.ok) for (const i of c.error) issues.push({ where: i.path || 'content', message: i.message });
  if (files.gift_rules !== undefined) {
    const r = parseRuleSet(files.gift_rules);
    if (!r.ok) for (const i of r.issues) issues.push({ where: `gift_rules ${i.path}`.trim(), message: i.message });
    else if (c.ok) issues.push(...ruleRefIssues(r.value, c.value));
  }
  return issues;
}

/** Validate then write one file atomically (keeps the { schemaVersion, items } wrapper if the file had one). */
export async function saveContent(dir: string, file: string, data: unknown): Promise<{ ok: true } | { ok: false; issues: SaveIssue[] }> {
  if (!(EDITABLE as readonly string[]).includes(file)) throw new StudioError(`Unknown content file "${file}"`, 404);
  const f = file as EditableFile;
  const listFile = f !== 'gift_rules' && f !== 'dungeon';
  if (listFile && !Array.isArray(data)) throw new StudioError(`${f} must be a list`);
  if (!listFile && (!data || typeof data !== 'object' || Array.isArray(data))) throw new StudioError(`${f} must be an object`);
  const issues = await checkContent(dir, f, data);
  if (issues.length) return { ok: false, issues };
  const p = pathOf(dir, f);
  let out: unknown = data;
  if (listFile && existsSync(p)) {
    const cur = await readJsonFile(p).catch(() => null);
    if (cur && typeof cur === 'object' && !Array.isArray(cur) && 'items' in cur) out = { ...(cur as object), items: data };
  }
  await writeFileAtomic(p, JSON.stringify(out, null, 2) + '\n');
  return { ok: true };
}

// ---------- gift rule test bench ----------

export type BenchGift = { atMs: number; viewer: string; gift: string; coins: number; qty: number; streak?: boolean | undefined };
export type BenchAction = { at: number; ruleId: string; ruleName: string; label: string; does: string; timing: string; viewers: string[]; coins: number; qty: number; side: string };
export type BenchResult = { actions: BenchAction[]; open: { ruleId: string; text: string }[]; ignored: number; limited: string[]; issues: SaveIssue[] };

/**
 * Run a gift script through a fresh pipeline with virtual time (same code as a LIVE, no game needed).
 * `rules` is the rule set being edited (not saved yet). Time runs `settleMs` past the last gift so windows close.
 */
export async function testRules(dir: string, rulesJson: unknown, script: BenchGift[], settleMs = 15_000): Promise<BenchResult> {
  const r = parseRuleSet(rulesJson);
  if (!r.ok) return { actions: [], open: [], ignored: 0, limited: [], issues: r.issues.map((i) => ({ where: `gift_rules ${i.path}`.trim(), message: i.message })) };
  let content: Content | null = null;
  try {
    const { files } = await readAllContent(dir);
    const c = loadContent(files as RawContent);
    if (c.ok) content = c.value;
  } catch { content = null; }
  const clock = new FakeClock(0);
  const rules: RuleSet = { ...r.value, balancing: { ...r.value.balancing }, superAttack: { ...r.value.superAttack, enabled: false } };
  const p = new GiftPipeline({ clock, rules, source: 'tiktok-live-connector' });
  const limited: string[] = [];
  p.on((e) => { if (e.type === 'limited') limited.push(`${e.ruleId}: ${e.reason}`); });
  const sim = new GiftSimulator((raw) => p.pushRaw(raw), clock);
  const steps = [...script].sort((a, b) => a.atMs - b.atMs).slice(0, 500);
  for (const s of steps) {
    if (s.atMs > clock.now()) clock.advance(s.atMs - clock.now());
    const user = { id: `bench-${s.viewer.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'viewer'}`, nickname: s.viewer || 'Viewer' };
    const gift = { id: `bench-${s.gift.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, name: s.gift, coinValue: Math.max(1, Math.round(s.coins)), streakable: !!s.streak };
    const qty = Math.max(1, Math.min(1000, Math.round(s.qty)));
    if (s.streak) sim.streakNow(user, gift, Array.from({ length: qty }, (_, i) => i + 1));
    else sim.gift(user, gift, qty);
  }
  clock.advance(Math.max(0, settleMs));
  const actions = p.actions.list().map((a) => ({
    at: Math.round(a.createdAt), ruleId: a.ruleId, ruleName: a.ruleName, label: renderLabel(a.label, a),
    does: describeEffects(content, a.effects), timing: typeof a.timing === 'string' ? a.timing : `on ${a.timing.trigger}`,
    viewers: [...new Set(a.contributors.map((c) => c.nickname || c.userId))], coins: a.totalCoins, qty: a.totalQty, side: a.side,
  }));
  const open = p.buckets().map((b) => ({ ruleId: b.ruleId, text: `${b.ruleName}: ${b.progress ? `${b.progress.have}/${b.progress.need}` : `${b.totalCoins} coins, ${b.totalQty} gifts`} (still collecting)` }));
  const ignored = p.gifts.recent().filter((g) => g.status === 'ignored').length;
  return { actions, open, ignored, limited, issues: [] };
}
