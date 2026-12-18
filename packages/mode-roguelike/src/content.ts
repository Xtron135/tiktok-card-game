/**
 * Content bundle: all game-mode content files, validated and indexed by id.
 * `loadContent` validates each file with Zod, then checks cross references (ids that point nowhere),
 * and returns readable issues instead of throwing.
 */
import { z } from 'zod';
import { toIssues, type ValidationIssue } from '@tcg/schema';
import { ok, err, type Result } from '@tcg/shared';
import { validateFormula } from '@tcg/engine-core';
import {
  AttributeDefSchema, CardDefSchema, CardTypeDefSchema, CharacterDefSchema, DungeonDefSchema, EncounterDefSchema,
  EventDefSchema, MonsterDefSchema, PotionDefSchema, RelicDefSchema, ShopDefSchema, StatusDefSchema,
  type AttributeDef, type CardDef, type CardTypeDef, type CharacterDef, type DungeonDef, type EffectOp, type EncounterDef,
  type EventDef, type IntentPattern, type MonsterDef, type PotionDef, type RelicDef, type ShopDef, type StatusDef, type Condition,
} from './content-schema.ts';

/** Raw parsed JSON of each content file (as on disk). */
export type RawContent = {
  cards?: unknown; card_types?: unknown; statuses?: unknown; attributes?: unknown; monsters?: unknown;
  encounters?: unknown; relics?: unknown; potions?: unknown; events?: unknown; shops?: unknown;
  dungeon?: unknown; characters?: unknown;
};

export const CONTENT_FILES = ['cards', 'card_types', 'statuses', 'attributes', 'monsters', 'encounters', 'relics', 'potions', 'events', 'shops', 'dungeon', 'characters'] as const;

export type Content = {
  cards: Map<string, CardDef>;
  cardTypes: Map<string, CardTypeDef>;
  statuses: Map<string, StatusDef>;
  attributes: Map<string, AttributeDef>;
  monsters: Map<string, MonsterDef>;
  encounters: Map<string, EncounterDef>;
  relics: Map<string, RelicDef>;
  potions: Map<string, PotionDef>;
  events: Map<string, EventDef>;
  shops: Map<string, ShopDef>;
  characters: Map<string, CharacterDef>;
  dungeon: DungeonDef;
};

/** Default card types used when card_types.json is absent. */
export const DEFAULT_CARD_TYPES: CardTypeDef[] = [
  { id: 'attack', name: 'Attack', countsAsAttack: true, removedOnPlay: false },
  { id: 'skill', name: 'Skill', countsAsAttack: false, removedOnPlay: false },
  { id: 'power', name: 'Power', countsAsAttack: false, removedOnPlay: true },
];

/** Files may be either a bare array or `{ schemaVersion, items: [...] }`. */
function items(raw: unknown): unknown {
  if (raw && typeof raw === 'object' && !Array.isArray(raw) && 'items' in raw) return (raw as { items: unknown }).items;
  return raw ?? [];
}

function parseList<T extends { id: string }>(
  file: string, schema: z.ZodType<T>, raw: unknown, issues: ValidationIssue[],
): Map<string, T> {
  const out = new Map<string, T>();
  const parsed = z.array(schema).safeParse(items(raw));
  if (!parsed.success) {
    for (const i of toIssues(parsed.error)) issues.push({ path: `${file}${i.path ? '.' + i.path : ''}`, message: i.message });
    return out;
  }
  for (const def of parsed.data) {
    if (out.has(def.id)) issues.push({ path: `${file}`, message: `Duplicate id '${def.id}'` });
    out.set(def.id, def);
  }
  return out;
}

export function loadContent(raw: RawContent): Result<Content, ValidationIssue[]> {
  const issues: ValidationIssue[] = [];
  const cardTypes = raw.card_types === undefined
    ? new Map(DEFAULT_CARD_TYPES.map((t) => [t.id, t]))
    : parseList('card_types', CardTypeDefSchema, raw.card_types, issues);
  const content: Partial<Content> = {
    cards: parseList('cards', CardDefSchema, raw.cards, issues),
    cardTypes,
    statuses: parseList('statuses', StatusDefSchema, raw.statuses, issues),
    attributes: parseList('attributes', AttributeDefSchema, raw.attributes, issues),
    monsters: parseList('monsters', MonsterDefSchema, raw.monsters, issues),
    encounters: parseList('encounters', EncounterDefSchema, raw.encounters, issues),
    relics: parseList('relics', RelicDefSchema, raw.relics, issues),
    potions: parseList('potions', PotionDefSchema, raw.potions, issues),
    events: parseList('events', EventDefSchema, raw.events, issues),
    shops: parseList('shops', ShopDefSchema, raw.shops, issues),
    characters: parseList('characters', CharacterDefSchema, raw.characters, issues),
  };
  const d = DungeonDefSchema.safeParse(raw.dungeon);
  if (!d.success) for (const i of toIssues(d.error)) issues.push({ path: `dungeon${i.path ? '.' + i.path : ''}`, message: i.message });
  else content.dungeon = d.data;
  if (issues.length) return err(issues);
  const c = content as Content;
  checkReferences(c, issues);
  return issues.length ? err(issues) : ok(c);
}

/** Pools: a pool id matches any def whose `pools` contains it. */
export function poolMembers<T extends { id: string; pools?: string[] }>(map: Map<string, T>, pool: string): T[] {
  return [...map.values()].filter((d) => d.pools?.includes(pool));
}

function checkReferences(c: Content, issues: ValidationIssue[]): void {
  const need = (path: string, map: Map<string, unknown>, id: string, what: string) => {
    if (!map.has(id)) issues.push({ path, message: `Unknown ${what} '${id}'` });
  };
  const poolOrId = (path: string, map: Map<string, { id: string; pools?: string[] }>, ref: string | { pool: string }, what: string) => {
    if (typeof ref === 'string') need(path, map, ref, what);
    else if (poolMembers(map, ref.pool).length === 0) issues.push({ path, message: `${what} pool '${ref.pool}' is empty` });
  };
  const amount = (path: string, a: unknown) => {
    if (a && typeof a === 'object' && 'formula' in a) {
      try { validateFormula((a as { formula: string }).formula); } catch (e) { issues.push({ path, message: (e as Error).message }); }
    }
  };
  const cond = (path: string, k: Condition | undefined): void => {
    if (!k) return;
    if ('hasStatus' in k) need(path, c.statuses, k.hasStatus, 'status');
    if ('attribute' in k) need(path, c.attributes, k.attribute, 'attribute');
    if ('all' in k) k.all.forEach((x, i) => cond(`${path}.all[${i}]`, x));
    if ('any' in k) k.any.forEach((x, i) => cond(`${path}.any[${i}]`, x));
    if ('not' in k) cond(`${path}.not`, k.not);
  };
  const effects = (path: string, list: EffectOp[] | undefined): void => {
    (list ?? []).forEach((e, i) => {
      const p = `${path}[${i}]`;
      for (const key of ['amount', 'hits', 'stacks', 'count', 'times', 'turns', 'add'] as const) amount(`${p}.${key}`, (e as Record<string, unknown>)[key]);
      switch (e.op) {
        case 'applyStatus': need(p, c.statuses, e.status, 'status'); break;
        case 'removeStatus': if (e.status !== 'allDebuffs' && e.status !== 'allBuffs') need(p, c.statuses, e.status, 'status'); break;
        case 'addCard': poolOrId(p, c.cards, e.card, 'card'); break;
        case 'addRelic': poolOrId(p, c.relics, e.relic, 'relic'); break;
        case 'addPotion': poolOrId(p, c.potions, e.potion, 'potion'); break;
        case 'spawnMonster': poolOrId(p, c.monsters, e.monster, 'monster'); break;
        case 'setAttribute': need(p, c.attributes, e.attribute, 'attribute'); break;
        case 'conditional': cond(`${p}.if`, e.if); effects(`${p}.then`, e.then); effects(`${p}.else`, e.else); break;
        case 'repeat': effects(`${p}.effects`, e.effects); break;
        case 'randomOf': e.options.forEach((o, j) => effects(`${p}.options[${j}].effects`, o.effects)); break;
        default: break;
      }
    });
  };
  const pattern = (path: string, m: MonsterDef, pt: IntentPattern): void => {
    const intentIds = new Set(m.intents.map((x) => x.id));
    const ref = (id: string) => { if (!intentIds.has(id)) issues.push({ path, message: `Unknown intent '${id}' in monster '${m.id}'` }); };
    if (pt.type === 'sequence') pt.intents.forEach(ref);
    else if (pt.type === 'weightedRandom') pt.options.forEach((o) => ref(o.intent));
    else { pt.rules.forEach((r) => { ref(r.intent); cond(path, r.if); }); pattern(path, m, pt.fallback); }
  };

  for (const card of c.cards.values()) {
    need(`cards.${card.id}.type`, c.cardTypes, card.type, 'card type');
    effects(`cards.${card.id}.effects`, card.effects);
    card.upgrade?.patches.forEach((pa, i) => effects(`cards.${card.id}.upgrade.patches[${i}].effects`, pa.effects));
    effects(`cards.${card.id}.onTurnEndInHand`, card.onTurnEndInHand);
    card.extraCosts.forEach((x) => need(`cards.${card.id}.extraCosts`, c.attributes, x.attribute, 'attribute'));
  }
  for (const s of c.statuses.values()) for (const [h, list] of Object.entries(s.hooks ?? {})) effects(`statuses.${s.id}.hooks.${h}`, list);
  for (const m of c.monsters.values()) {
    m.intents.forEach((it) => effects(`monsters.${m.id}.intents.${it.id}`, it.effects));
    m.phases.forEach((ph, i) => { pattern(`monsters.${m.id}.phases[${i}]`, m, ph.pattern); cond(`monsters.${m.id}.phases[${i}].enterWhen`, ph.enterWhen); effects(`monsters.${m.id}.phases[${i}].onEnter`, ph.onEnter); });
    m.startingStatuses.forEach((s) => need(`monsters.${m.id}.startingStatuses`, c.statuses, s.status, 'status'));
  }
  for (const e of c.encounters.values()) e.monsters.forEach((id) => need(`encounters.${e.id}`, c.monsters, id, 'monster'));
  for (const r of c.relics.values()) {
    for (const [h, list] of Object.entries(r.hooks)) effects(`relics.${r.id}.hooks.${h}`, list);
    if (r.onCardPlayed) effects(`relics.${r.id}.onCardPlayed`, r.onCardPlayed.effects);
  }
  for (const p of c.potions.values()) effects(`potions.${p.id}.effects`, p.effects);
  for (const ev of c.events.values()) {
    const pageIds = new Set(ev.pages.map((p) => p.id));
    ev.pages.forEach((pg) => pg.choices.forEach((ch, i) => {
      effects(`events.${ev.id}.${pg.id}.choices[${i}]`, ch.effects);
      cond(`events.${ev.id}.${pg.id}.choices[${i}].requires`, ch.requires);
      if (ch.next && !pageIds.has(ch.next)) issues.push({ path: `events.${ev.id}`, message: `Unknown page '${ch.next}'` });
    }));
  }
  for (const ch of c.characters.values()) {
    ch.startingDeck.forEach((id) => need(`characters.${ch.id}.startingDeck`, c.cards, id, 'card'));
    ch.startingRelics.forEach((id) => need(`characters.${ch.id}.startingRelics`, c.relics, id, 'relic'));
    ch.showAttributes.forEach((id) => need(`characters.${ch.id}.showAttributes`, c.attributes, id, 'attribute'));
    if (poolMembers(c.cards, ch.cardPool).length === 0) issues.push({ path: `characters.${ch.id}.cardPool`, message: `Card pool '${ch.cardPool}' is empty` });
  }
  if (c.characters.size === 0) issues.push({ path: 'characters', message: 'At least one character is required' });
  c.dungeon.acts.forEach((act, i) => {
    const p = `dungeon.acts[${i}]`;
    for (const [tier, ids] of Object.entries(act.encounterPools)) (ids ?? []).forEach((id) => need(`${p}.encounterPools.${tier}`, c.encounters, id, 'encounter'));
    if (!act.encounterPools.boss?.length) issues.push({ path: `${p}.encounterPools.boss`, message: 'Each act needs at least one boss encounter' });
    if (!act.encounterPools.easy?.length && !act.encounterPools.normal?.length) issues.push({ path: `${p}.encounterPools`, message: 'Each act needs easy or normal encounters' });
    act.eventPool.forEach((id) => need(`${p}.eventPool`, c.events, id, 'event'));
    if (act.shop) need(`${p}.shop`, c.shops, act.shop, 'shop');
  });
}
