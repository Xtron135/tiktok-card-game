/**
 * Gift icons: one picture per TikTok gift, for overlays (gift rules, later more).
 *  - `tiktok`: TikTok's own icon URL, learned automatically from real LIVE gifts (tiktok-live-connector gives
 *    gift.image.url_list in every gift message; normalizer.ts keeps the first URL as GiftEvent.gift.iconUrl).
 *    Before that, the official gift list (gift-catalog.ts) gives the icon, so every gift has one from the start.
 *  - `custom`: the host's own link, wins over both. Either an https:// URL, or a file the host drops in
 *    userdata/gift-icons/ written as "/gift-icons/<file>" (served by server.ts).
 * Gifts are TikTok-wide (not per project), so this lives in userdata/settings/gift-icons.json:
 *   { "version": 1, "showOnOverlay": true, "gifts": { "rose": { "name": "Rose", "tiktok": "https://...", "custom": null } } }
 * Keyed by lower-case gift name because gift rules name gifts, not TikTok gift ids.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { writeFileAtomic } from '@tcg/shared';
import { findGift, type CatalogGift } from './gift-catalog.ts';

export const LOCAL_ICON_RE = /^\/gift-icons\/[A-Za-z0-9 _.()-]+\.(png|webp|jpe?g|gif|svg)$/i;
const IconUrl = z.string().max(2000).refine((s) => /^https:\/\/\S+$/i.test(s) || LOCAL_ICON_RE.test(s), 'Use an https:// link or /gift-icons/<file>.png');

const Entry = z.object({
  name: z.string().min(1).max(64),
  giftId: z.string().max(64).nullable().default(null),
  tiktok: z.string().max(2000).nullable().default(null),
  custom: IconUrl.nullable().default(null),
});
export const GiftIconFileSchema = z.object({
  version: z.literal(1).default(1),
  showOnOverlay: z.boolean().default(true),
  gifts: z.record(z.string().max(64), Entry).default({}),
});
export type GiftIconEntry = z.infer<typeof Entry>;
export type GiftIconData = z.infer<typeof GiftIconFileSchema>;
export type GiftIconRow = { name: string; icon: string | null; tiktok: string | null; custom: string | null; coins: number | null };
export type CatalogIndex = ReadonlyMap<string, CatalogGift>;
const NO_CATALOG: CatalogIndex = new Map();

export const giftKey = (name: string) => name.trim().toLowerCase();
export const emptyGiftIcons = (): GiftIconData => ({ version: 1, showOnOverlay: true, gifts: {} });
export const iconFor = (d: GiftIconData, name: string, cat: CatalogIndex = NO_CATALOG): string | null => {
  const e = d.gifts[giftKey(name)];
  return e?.custom ?? e?.tiktok ?? findGift(cat, name)?.icon ?? null;
};

/** Validate a custom icon link ('' or null clears it). */
export function checkIconUrl(url: string | null): { ok: true; value: string | null } | { ok: false; error: string } {
  const s = (url ?? '').trim();
  if (!s) return { ok: true, value: null };
  const r = IconUrl.safeParse(s);
  return r.success ? { ok: true, value: r.data } : { ok: false, error: r.error.issues[0]?.message ?? 'Bad link' };
}

/** Remember TikTok's icon for a gift. Returns the new data, or null when nothing changed. */
export function learnTikTokIcon(d: GiftIconData, name: string, url: string | undefined, giftId?: string): GiftIconData | null {
  if (!url || !/^https:\/\//i.test(url) || name === 'Unknown gift') return null;
  const k = giftKey(name);
  const cur = d.gifts[k];
  if (cur && cur.tiktok === url) return null;
  return { ...d, gifts: { ...d.gifts, [k]: { name: cur?.name ?? name, giftId: giftId ?? cur?.giftId ?? null, tiktok: url, custom: cur?.custom ?? null } } };
}

export function setCustomIcon(d: GiftIconData, name: string, url: string | null): GiftIconData {
  const k = giftKey(name);
  const cur = d.gifts[k];
  if (!cur && !url) return d;
  const next = { name: cur?.name ?? name.trim(), giftId: cur?.giftId ?? null, tiktok: cur?.tiktok ?? null, custom: url };
  const gifts = { ...d.gifts };
  if (!next.tiktok && !next.custom) delete gifts[k]; else gifts[k] = next;
  return { ...d, gifts };
}

/** Rows for the control panel: every gift the rules / simulator name, plus every gift seen so far. */
export function giftIconRows(d: GiftIconData, names: readonly string[], cat: CatalogIndex = NO_CATALOG): GiftIconRow[] {
  const seen = new Map<string, string>();
  for (const n of names) if (n.trim() && !seen.has(giftKey(n))) seen.set(giftKey(n), n.trim());
  for (const [k, e] of Object.entries(d.gifts)) if (!seen.has(k)) seen.set(k, e.name);
  return [...seen].map(([k, name]) => {
    const e = d.gifts[k];
    const official = findGift(cat, name);
    return { name, icon: iconFor(d, name, cat), tiktok: e?.tiktok ?? official?.icon ?? null, custom: e?.custom ?? null, coins: official?.coins ?? null };
  });
}

export interface GiftIconPort {
  load(): GiftIconData;
  save(d: GiftIconData): Promise<void>;
}

/** userdata/settings/gift-icons.json (a broken file is ignored, not fatal). */
export class GiftIconFile implements GiftIconPort {
  readonly file: string;
  constructor(userdata: string) { this.file = join(userdata, 'settings', 'gift-icons.json'); }
  load(): GiftIconData {
    if (!existsSync(this.file)) return emptyGiftIcons();
    try {
      const r = GiftIconFileSchema.safeParse(JSON.parse(readFileSync(this.file, 'utf8')));
      return r.success ? r.data : emptyGiftIcons();
    } catch { return emptyGiftIcons(); }
  }
  async save(d: GiftIconData): Promise<void> { await writeFileAtomic(this.file, JSON.stringify(d, null, 2) + '\n'); }
}
