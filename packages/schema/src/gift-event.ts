import { z } from 'zod';

/** A viewer as delivered by a gift source. Key = id; nickname is what we show (owner decision D8). */
export const ViewerSchema = z.object({
  /** Stable TikTok user id: the key for aggregation and leaderboards. */
  id: z.string().min(1),
  /** @username / handle, e.g. "liyaaisgoofy". */
  uniqueId: z.string(),
  /** Display name, e.g. "Oreo". Can change and is not unique. */
  nickname: z.string(),
  avatarUrl: z.string().optional(),
});
export type Viewer = z.infer<typeof ViewerSchema>;

/** Normalized gift event produced by every GiftSource adapter (proposal §9.3, DATA_MODELS §8.1). */
export const GiftEventSchema = z.object({
  eventId: z.string().min(1),
  seq: z.int().min(0),
  source: z.string().min(1),
  receivedAt: z.number(),
  wallClock: z.string(),
  user: ViewerSchema,
  gift: z.object({
    id: z.string().min(1),
    name: z.string(),
    iconUrl: z.string().optional(),
    coinValue: z.int().min(0),
    streakable: z.boolean(),
  }),
  quantity: z.int().min(1),
  streak: z.object({ key: z.string(), repeatCount: z.int(), ended: z.boolean() }).optional(),
  totalCoins: z.int().min(0),
});
export type GiftEvent = z.infer<typeof GiftEventSchema>;

export type DisplayNameMode = 'nickname' | 'nicknameAndHandle' | 'handle';

/**
 * Text shown for a viewer in overlays, leaderboards and the combat log (decision D8).
 * Sanitized: control characters removed, whitespace collapsed, length capped (emoji kept).
 * HTML escaping is the renderer's job.
 */
export function viewerDisplayName(v: Pick<Viewer, 'id' | 'uniqueId' | 'nickname'>, mode: DisplayNameMode = 'nickname', maxLength = 24): string {
  const nick = clean(v.nickname);
  const handle = v.uniqueId ? `@${clean(v.uniqueId)}` : '';
  let text: string;
  if (mode === 'handle') text = handle || nick;
  else if (mode === 'nicknameAndHandle') text = nick && handle && nick !== handle.slice(1) ? `${truncate(nick, maxLength)} (${handle})` : nick || handle;
  else text = nick || handle;
  if (!text) text = `viewer ${v.id.slice(-4)}`;
  return mode === 'nicknameAndHandle' ? text : truncate(text, maxLength);
}

function clean(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim();
}

function truncate(s: string, max: number): string {
  const chars = [...s]; // count by code point so emoji are not cut in half
  return chars.length <= max ? s : chars.slice(0, max - 1).join('') + '…';
}
