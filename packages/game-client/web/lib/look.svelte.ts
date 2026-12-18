/**
 * Look & sound settings from the runtime (`settings.visual` topic): theme colours → CSS variables on <html>,
 * quality tier + reduce motion → data attributes (CSS and the FX player read them), SFX volume.
 */
import type { VisualView } from '../../../runtime/src/visual.ts';
import { setSfx } from './sfx.ts';

export type { VisualView };
export type Quality = 'low' | 'normal' | 'high';

class Look {
  quality = $state<Quality>('normal');
  reduceMotion = $state(false);
  giftSfx = $state(true);
  /** Animations allowed at all (Low quality or reduce motion = mostly static). */
  get motion(): boolean { return !this.reduceMotion && this.quality !== 'low'; }
  /** Extra particles / glow (High only). */
  get fancy(): boolean { return this.quality === 'high' && !this.reduceMotion; }
}
export const look = new Look();

function hexA(hex: string, a: number): string {
  return hex + Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, '0');
}

/** Apply theme + quality to this page. `sound` = this page plays SFX (game view only). */
export function applyLook(v: VisualView | null, sound = false): void {
  if (!v) return;
  const r = document.documentElement;
  const c = v.theme.colors;
  r.style.setProperty('--bg', c.bg);
  r.style.setProperty('--panel', c.panel);
  r.style.setProperty('--border', c.border);
  r.style.setProperty('--text', c.text);
  r.style.setProperty('--muted', c.muted);
  r.style.setProperty('--accent', c.accent);
  r.style.setProperty('--accent-soft', hexA(c.accent, 0.25));
  r.style.setProperty('--good', c.good);
  r.style.setProperty('--bad', c.bad);
  r.style.setProperty('--font', `'${v.theme.font}', 'Segoe UI', system-ui, sans-serif`);
  look.quality = v.settings.quality;
  look.reduceMotion = v.settings.reduceMotion;
  look.giftSfx = v.settings.sfx.gifts;
  r.dataset.quality = v.settings.quality;
  r.dataset.motion = look.motion ? 'on' : 'off';
  if (sound) setSfx(v.settings.sfx);
}
