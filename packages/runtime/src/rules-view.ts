/**
 * Plain-language view of the gift rules for the control panel: "which gift / how many coins does what",
 * plus per-rule ON/OFF switches that the host can flip during a LIVE (saved in userdata/settings/gift-rules.json,
 * per project, never inside the project itself).
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describeEffects, type Content } from '@tcg/mode-roguelike';
import { orderedRules, type GiftRule, type GiftTable, type RuleSet } from '@tcg/gift-pipeline';
import { writeFileAtomic } from '@tcg/shared';
import { giftIconRows, iconFor, emptyGiftIcons, type CatalogIndex, type GiftIconData, type GiftIconRow } from './gift-icons.ts';

/**
 * `gifts`: the gifts this rule names, each with its icon (custom link, else TikTok's, else null) for overlays.
 * `table`: id of its gift table, null = not in a table.
 */
export type RuleRow = { id: string; table: string | null; name: string; enabled: boolean; side: string; when: string; does: string; timing: string; gifts: { name: string; icon: string | null }[] };
/** TikTok's official gift list: how many gifts we have, how fresh, and the last refresh problem. */
export type CatalogStatus = { count: number; fetchedAt: string | null; refreshing: boolean; error: string | null };
export type GiftRoute = { gift: string; coins: number; rules: string[] };
export type RulesView = { tables: GiftTable[]; rules: RuleRow[]; routes: GiftRoute[]; otherGifts: string; icons: { showOnOverlay: boolean; gifts: GiftIconRow[]; catalog: CatalogStatus } };

/** Gift names a rule mentions (filter list + combo parts), in order, no duplicates. */
export function ruleGiftNames(r: GiftRule): string[] {
  const out: string[] = [];
  const add = (n: string) => { if (!out.some((x) => x.toLowerCase() === n.toLowerCase())) out.push(n); };
  const combo = r.aggregation.mode === 'combo' ? r.aggregation.combo : undefined;
  if (combo) for (const u of combo.kind === 'multiset' ? combo.requires : combo.steps) add(u.gift);
  if (r.filter.gifts !== 'any') for (const g of r.filter.gifts) add(g);
  return out;
}

const secs = (ms: number) => `${Math.round(ms / 100) / 10} s`;
const giftList = (r: GiftRule) => (r.filter.gifts === 'any' ? null : r.filter.gifts.join(' / '));
const who = (scope: string) => ({ viewer: 'one viewer', community: 'everyone together', session: 'everyone together', giftType: 'everyone, per gift type', viewerGiftType: 'one viewer, per gift type' } as Record<string, string>)[scope] ?? scope;

export const TIMING_TEXT: Record<string, string> = {
  immediate: 'right away', nextPlayerTurn: 'at the start of your next turn', nextMonsterTurn: 'before the monsters act',
  nextPlayerAttack: 'on your next attack card', nextMonsterAttack: 'on the next monster attack', endOfTurn: 'at end of turn',
  startOfNextTurn: 'at the start of next turn', nextRoom: 'in the next room', nextEncounter: 'at the next fight',
};

export function describeWhen(r: GiftRule): string {
  const a = r.aggregation;
  const gifts = giftList(r);
  const coinRange = [
    r.filter.minCoinValue !== undefined ? `worth ${r.filter.minCoinValue}+ coins` : '',
    r.filter.maxCoinValue !== undefined ? `worth up to ${r.filter.maxCoinValue} coins` : '',
  ].filter(Boolean).join(', ');
  const what = (gifts ?? (r.tier === 'fallback' ? 'Any gift not used by a rule above' : 'Any gift')) + (coinRange ? ` (${coinRange})` : '');
  switch (a.mode) {
    case 'combo': {
      const c = a.combo!;
      if (c.kind === 'multiset') return `${who(a.scope)[0]!.toUpperCase()}${who(a.scope).slice(1)} sends ${c.requires.map((x) => `${x.qty}× ${x.gift}`).join(' + ')} within ${secs(c.withinMs)}`;
      return `${c.steps.map((x) => `${x.qty}× ${x.gift}`).join(', then ')} within ${secs(c.withinMs)}`;
    }
    case 'individual': return `${what}: every ${a.expandQuantity ? 'single gift' : 'send'} counts`;
    case 'threshold': {
      const t = a.threshold!;
      return `Every ${t.every} ${t.basis === 'coins' ? 'coins' : 'gifts'} from ${who(a.scope)}${gifts ? ` (${gifts})` : ''}`;
    }
    case 'totalValue': {
      const w = a.window;
      const win = w.type === 'debounce' ? `, gifts within ${secs(w.idleMs)} of each other are added up` : w.type === 'fixed' ? `, added up over ${secs(w.ms)}` : '';
      return `${what}: coins from ${who(a.scope)}${win}`;
    }
    case 'quantity': return `${what}: number of gifts from ${who(a.scope)}`;
    default: return what;
  }
}

function amountNote(r: GiftRule): string {
  const caps: string[] = [];
  const walk = (v: unknown): void => {
    if (!v || typeof v !== 'object') return;
    const o = v as Record<string, unknown>;
    if (typeof o.formula === 'string' && (o.min !== undefined || o.max !== undefined)) caps.push(`${String(o.min ?? 0)} to ${String(o.max ?? '∞')}`);
    for (const x of Object.values(o)) walk(x);
  };
  walk(r.action.effects);
  return caps.length ? ` (limit ${caps[0]})` : '';
}

export function describeDoes(content: Content | null, r: GiftRule): string {
  const txt = describeEffects(content, r.action.effects).replace(/\(coins\)/g, '[coins]').replace(/\(qty\)/g, '[gift count]');
  return (txt || r.action.label || r.name) + amountNote(r) + (r.side === 'helpMonsters' ? ' [helps the MONSTERS]' : '');
}

const timingText = (r: GiftRule) => (typeof r.action.timing === 'string' ? TIMING_TEXT[r.action.timing] ?? r.action.timing : `on ${r.action.timing.trigger}`);

function matchesGift(r: GiftRule, name: string, coins: number): boolean {
  const f = r.filter;
  if (f.gifts !== 'any' && !f.gifts.some((g) => g.toLowerCase() === name.toLowerCase())) return false;
  if (f.minCoinValue !== undefined && coins < f.minCoinValue) return false;
  if (f.maxCoinValue !== undefined && coins > f.maxCoinValue) return false;
  return true;
}

/** Which enabled rules one gift feeds, in routing order (combo rules first; an exclusive rule stops the list). */
export function routeGift(rs: RuleSet, name: string, coins: number): string[] {
  const out: string[] = [];
  for (const r of orderedRules(rs)) {
    if (!r.enabled || !matchesGift(r, name, coins)) continue;
    const combo = r.aggregation.mode === 'combo' ? r.aggregation.combo : undefined;
    if (combo) {
      const uses = combo.kind === 'multiset' ? combo.requires : combo.steps;
      if (!uses.some((u) => u.gift.toLowerCase() === name.toLowerCase())) continue;
      out.push(`${r.name}${combo.strategy === 'hold' ? ' (if the combo is not finished, it goes on below)' : ''}`);
      continue;
    }
    out.push(r.name);
    if (r.claim === 'exclusive') break;
  }
  return out;
}

export function buildRulesView(content: Content | null, rs: RuleSet, gifts: readonly { name: string; coinValue: number }[], icons: GiftIconData = emptyGiftIcons(), cat: CatalogIndex = new Map(), catalog: CatalogStatus = { count: 0, fetchedAt: null, refreshing: false, error: null }): RulesView {
  const tableIds = new Set(rs.giftTables.map((t) => t.id));
  const rows = orderedRules(rs).map((r) => ({
    id: r.id, table: r.table !== undefined && tableIds.has(r.table) ? r.table : null, name: r.name, enabled: r.enabled, side: r.side, when: describeWhen(r), does: describeDoes(content, r), timing: timingText(r),
    gifts: ruleGiftNames(r).map((n) => ({ name: n, icon: iconFor(icons, n, cat) })),
  }));
  const named = [...orderedRules(rs).flatMap(ruleGiftNames), ...gifts.map((g) => g.name)];
  const fb = orderedRules(rs).find((r) => r.enabled && r.filter.gifts === 'any' && r.claim === 'exclusive');
  return {
    tables: rs.giftTables,
    rules: rows,
    routes: gifts.map((g) => ({ gift: g.name, coins: g.coinValue, rules: routeGift(rs, g.name, g.coinValue) })),
    otherGifts: fb ? fb.name : 'No rule: other gifts only count on the leaderboard',
    icons: { showOnOverlay: icons.showOnOverlay, gifts: giftIconRows(icons, named, cat), catalog },
  };
}

/** Copy of the rule set with these rule switches applied (unknown ids are ignored). */
export function applyRuleSwitches(rs: RuleSet, sw: Record<string, boolean>): RuleSet {
  return { ...rs, rules: rs.rules.map((r) => (Object.hasOwn(sw, r.id) ? { ...r, enabled: sw[r.id] === true } : r)) };
}

/** userdata/settings/gift-rules.json: { "<project>": { "<ruleId>": true|false } }. */
export class RuleSwitchFile {
  readonly file: string;
  readonly project: string;
  constructor(userdata: string, project: string) { this.file = join(userdata, 'settings', 'gift-rules.json'); this.project = project; }
  #all(): Record<string, Record<string, boolean>> {
    if (!existsSync(this.file)) return {};
    try { const v = JSON.parse(readFileSync(this.file, 'utf8')) as unknown; return v && typeof v === 'object' ? v as Record<string, Record<string, boolean>> : {}; } catch { return {}; }
  }
  load(): Record<string, boolean> {
    const p = this.#all()[this.project];
    if (!p || typeof p !== 'object') return {};
    return Object.fromEntries(Object.entries(p).filter(([, v]) => typeof v === 'boolean'));
  }
  async save(sw: Record<string, boolean>): Promise<void> {
    const all = this.#all();
    all[this.project] = sw;
    await writeFileAtomic(this.file, JSON.stringify(all, null, 2) + '\n');
  }
}
