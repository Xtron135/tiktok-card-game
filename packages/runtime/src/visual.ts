/**
 * Look & sound settings (Phase 8): quality tier, reduce motion, sound effects, colour theme and the per-overlay
 * designer. Saved in userdata/settings/visual.json (this PC's stream setup, not part of a project), published on
 * the `settings.visual` topic so the game view, control panel and every overlay page restyle live.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { writeFileAtomic } from '@tcg/shared';

const Hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
export const FONTS = ['Segoe UI', 'Bahnschrift', 'Arial Black', 'Trebuchet MS', 'Georgia', 'Consolas', 'Comic Sans MS'] as const;
export const ANCHORS = ['top-left', 'top', 'top-right', 'left', 'center', 'right', 'bottom-left', 'bottom', 'bottom-right'] as const;

/** `glow` = overlay accent (borders, badges, meter). */
export const ThemeColors = z.object({ bg: Hex, panel: Hex, border: Hex, text: Hex, muted: Hex, accent: Hex, good: Hex, bad: Hex, glow: Hex });
export type ThemeColors = z.infer<typeof ThemeColors>;

export const THEMES: { id: string; name: string; font: (typeof FONTS)[number]; colors: ThemeColors }[] = [
  { id: 'malam', name: 'Malam (default)', font: 'Segoe UI', colors: { bg: '#0d0f14', panel: '#1b2232', border: '#3d4a66', text: '#e8e6e3', muted: '#8b93a7', accent: '#ffd75e', good: '#4fae66', bad: '#c0392b', glow: '#9b7bff' } },
  { id: 'hutan', name: 'Hutan', font: 'Trebuchet MS', colors: { bg: '#0b130e', panel: '#16261b', border: '#35603f', text: '#e6efe3', muted: '#8aa392', accent: '#b8e05a', good: '#4fbf6a', bad: '#c9483a', glow: '#6fe08a' } },
  { id: 'senja', name: 'Senja', font: 'Bahnschrift', colors: { bg: '#150d14', panel: '#2a1824', border: '#6a3a55', text: '#f4e6ea', muted: '#ad8c9b', accent: '#ff9f4a', good: '#58b87a', bad: '#e0434f', glow: '#ff7ab8' } },
  { id: 'laut', name: 'Laut', font: 'Segoe UI', colors: { bg: '#071216', panel: '#10252c', border: '#2e5b66', text: '#e3f2f4', muted: '#86a7ad', accent: '#4ad8e0', good: '#47c18a', bad: '#e0565a', glow: '#5ab8ff' } },
  { id: 'neon', name: 'Neon', font: 'Bahnschrift', colors: { bg: '#09060f', panel: '#170f26', border: '#5b2fa0', text: '#f1ecff', muted: '#9d90c0', accent: '#ff3fd2', good: '#2fe0a0', bad: '#ff4060', glow: '#00e5ff' } },
];

export const OverlayStyle = z.object({
  anchor: z.enum(ANCHORS).default('top-left'),
  /** 50..150 % of the fitted size. */
  scale: z.number().int().min(50).max(150).default(100),
  accent: Hex.nullable().default(null),
  text: Hex.nullable().default(null),
  /** Panel background opacity 0..100 %. */
  panelOpacity: z.number().int().min(0).max(100).default(85),
  radius: z.number().int().min(0).max(40).default(16),
  font: z.enum(FONTS).nullable().default(null),
  /** Seconds a gift alert / Super Attack popup stays (where it applies). */
  holdSec: z.number().min(1).max(15).default(4),
});
export type OverlayStyle = z.infer<typeof OverlayStyle>;

export const VisualSettings = z.object({
  quality: z.enum(['low', 'normal', 'high']).default('normal'),
  reduceMotion: z.boolean().default(false),
  sfx: z.object({
    enabled: z.boolean().default(true),
    volume: z.number().int().min(0).max(100).default(60),
    gifts: z.boolean().default(true),
  }).prefault({}),
  theme: z.object({
    preset: z.string().max(40).default('malam'),
    font: z.enum(FONTS).nullable().default(null),
    colors: ThemeColors.partial().default({}),
  }).prefault({}),
  overlays: z.record(z.string().max(60), OverlayStyle).default({}),
});
export type VisualSettings = z.infer<typeof VisualSettings>;

export const defaultVisual = (): VisualSettings => VisualSettings.parse({});
export const defaultOverlayStyle = (): OverlayStyle => OverlayStyle.parse({});

/** Merge a partial patch (deep for sfx/theme/overlays) and validate. */
export function patchVisual(cur: VisualSettings, patch: unknown): { ok: true; value: VisualSettings } | { ok: false; error: string } {
  if (!patch || typeof patch !== 'object') return { ok: false, error: 'Patch must be an object' };
  const p = patch as Record<string, any>;
  const merged: Record<string, unknown> = { ...cur, ...p };
  if (p.sfx) merged.sfx = { ...cur.sfx, ...p.sfx };
  if (p.theme) merged.theme = { ...cur.theme, ...p.theme, colors: p.theme.colors === null ? {} : { ...cur.theme.colors, ...(p.theme.colors ?? {}) } };
  if (p.overlays) {
    const o: Record<string, unknown> = { ...cur.overlays };
    for (const [k, v] of Object.entries(p.overlays as Record<string, unknown>)) {
      if (v === null) delete o[k]; else o[k] = { ...(cur.overlays[k] ?? {}), ...(v as object) };
    }
    merged.overlays = o;
  }
  const r = VisualSettings.safeParse(merged);
  return r.success ? { ok: true, value: r.data } : { ok: false, error: r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') };
}

/** Final theme: preset + the user's colour/font overrides. */
export function resolveTheme(v: VisualSettings): { font: string; colors: ThemeColors } {
  const base = THEMES.find((t) => t.id === v.theme.preset) ?? THEMES[0]!;
  const over = Object.fromEntries(Object.entries(v.theme.colors).filter(([, c]) => typeof c === 'string')) as Partial<ThemeColors>;
  return { font: v.theme.font ?? base.font, colors: { ...base.colors, ...over } };
}

export type VisualView = { settings: VisualSettings; theme: { font: string; colors: ThemeColors }; themes: typeof THEMES; fonts: readonly string[]; anchors: readonly string[] };
export const visualView = (v: VisualSettings): VisualView => ({ settings: v, theme: resolveTheme(v), themes: THEMES, fonts: FONTS, anchors: ANCHORS });

export interface VisualPort { load(): VisualSettings; save(v: VisualSettings): Promise<void> }

/** userdata/settings/visual.json; a broken file falls back to defaults (never blocks the game). */
export class VisualFile implements VisualPort {
  readonly file: string;
  constructor(userdata: string) { this.file = join(userdata, 'settings', 'visual.json'); }
  load(): VisualSettings {
    if (!existsSync(this.file)) return defaultVisual();
    try { const r = VisualSettings.safeParse(JSON.parse(readFileSync(this.file, 'utf8'))); return r.success ? r.data : defaultVisual(); } catch { return defaultVisual(); }
  }
  #chain: Promise<void> = Promise.resolve();
  /** Saves run one after another, so quick changes can't land out of order (the last change always wins). */
  save(v: VisualSettings): Promise<void> {
    const data = JSON.stringify(v, null, 2) + '\n';
    const next = this.#chain.catch(() => {}).then(() => writeFileAtomic(this.file, data));
    this.#chain = next;
    return next;
  }
}
