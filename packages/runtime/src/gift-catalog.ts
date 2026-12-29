/**
 * TikTok's official gift list (name, coins, icon), so every gift has its real icon before anyone sends it.
 *  - A copy ships with the game (packages/runtime/data/gift-catalog.json), so icons work on the first start.
 *  - It is refreshed from TikTok's public gift list (no login, no key, no LIVE room needed) at most once a day,
 *    or with "Update gift list" in the control panel. Saved in userdata/cache/gift-catalog.json.
 *  - A failed refresh keeps the list we already have. Gifts missing from a new list are kept too: TikTok's list
 *    changes by region and season, and rules may still name an older gift.
 * TikTok reuses some names (e.g. "Sports Car" at 4999 and 7000 coins): by name, the first entry wins.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { writeFileAtomic } from '@tcg/shared';

export const GIFT_LIST_URL = 'https://webcast.tiktok.com/webcast/gift/list/?aid=1988&app_language=en&app_name=tiktok_web&device_platform=web_pc&webcast_language=en';
export const CATALOG_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const Gift = z.object({ id: z.string().min(1).max(64), name: z.string().min(1).max(64), coins: z.number().int().min(0), icon: z.string().max(2000).regex(/^https:\/\/\S+$/i) });
const CatalogSchema = z.object({ version: z.literal(1), fetchedAt: z.iso.datetime(), gifts: z.array(Gift).min(1) });
export type CatalogGift = z.infer<typeof Gift>;
export type GiftCatalog = z.infer<typeof CatalogSchema>;

const cleanName = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();
const catalogKey = (s: string) => cleanName(s).toLowerCase();

/** Read TikTok's gift/list answer. Throws when it holds no usable gift (blocked, changed format...). */
export function parseGiftList(raw: unknown): CatalogGift[] {
  const list = (raw as { data?: { gifts?: unknown } } | null)?.data?.gifts;
  if (!Array.isArray(list)) throw new Error('TikTok did not return a gift list');
  const out: CatalogGift[] = [];
  const ids = new Set<string>();
  for (const g of list as any[]) {
    const urls = g?.image?.url_list;
    const r = Gift.safeParse({ id: String(g?.id ?? ''), name: cleanName(g?.name), coins: Number(g?.diamond_count ?? 0), icon: Array.isArray(urls) ? urls.find((u) => typeof u === 'string' && /^https:/i.test(u)) : undefined });
    if (!r.success || ids.has(r.data.id)) continue;
    ids.add(r.data.id);
    out.push(r.data);
  }
  if (!out.length) throw new Error('TikTok returned an empty gift list');
  return out;
}

/** Download the current list from TikTok. */
export async function fetchGiftList(fetchFn: typeof fetch = fetch): Promise<CatalogGift[]> {
  const res = await fetchFn(GIFT_LIST_URL, {
    signal: AbortSignal.timeout(20_000),
    headers: { accept: 'application/json', referer: 'https://www.tiktok.com/', 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36' },
  });
  if (!res.ok) throw new Error(`TikTok answered HTTP ${res.status}`);
  const text = await res.text();
  let json: unknown;
  try { json = JSON.parse(text); } catch { throw new Error('TikTok did not return a gift list'); }
  return parseGiftList(json);
}

/** New list first, then the old gifts it no longer has. */
export function mergeGifts(fresh: readonly CatalogGift[], old: readonly CatalogGift[]): CatalogGift[] {
  const ids = new Set(fresh.map((g) => g.id));
  return [...fresh, ...old.filter((g) => !ids.has(g.id))];
}

export function indexByName(gifts: readonly CatalogGift[]): Map<string, CatalogGift> {
  const m = new Map<string, CatalogGift>();
  for (const g of gifts) { const k = catalogKey(g.name); if (!m.has(k)) m.set(k, g); }
  return m;
}
export const findGift = (index: ReadonlyMap<string, CatalogGift>, name: string): CatalogGift | undefined => index.get(catalogKey(name));

export interface GiftCatalogPort {
  load(): GiftCatalog;
  save(c: GiftCatalog): Promise<void>;
  fetch(): Promise<CatalogGift[]>;
}

const BUNDLED = new URL('../data/gift-catalog.json', import.meta.url);
function read(file: string | URL): GiftCatalog | null {
  try { const r = CatalogSchema.safeParse(JSON.parse(readFileSync(file, 'utf8'))); return r.success ? r.data : null; } catch { return null; }
}
export const emptyCatalog = (): GiftCatalog => ({ version: 1, fetchedAt: new Date(0).toISOString(), gifts: [] });

/** The saved list, else the copy that ships with the game (whichever is newer). */
export class GiftCatalogFile implements GiftCatalogPort {
  readonly file: string;
  constructor(userdata: string) { this.file = join(userdata, 'cache', 'gift-catalog.json'); }
  load(): GiftCatalog {
    const saved = read(this.file), bundled = read(BUNDLED);
    if (saved && bundled) {
      const [a, b] = Date.parse(saved.fetchedAt) >= Date.parse(bundled.fetchedAt) ? [saved, bundled] : [bundled, saved];
      return { ...a, gifts: mergeGifts(a.gifts, b.gifts) };
    }
    return saved ?? bundled ?? emptyCatalog();
  }
  async save(c: GiftCatalog): Promise<void> { await writeFileAtomic(this.file, JSON.stringify(c) + '\n'); }
  fetch(): Promise<CatalogGift[]> { return fetchGiftList(); }
}
