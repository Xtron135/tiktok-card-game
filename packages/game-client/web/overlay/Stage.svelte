<script lang="ts">
  /**
   * Fixed design size, scaled to fit whatever size the Link source / browser source gives the page.
   * The overlay designer (control panel) adds: position in the page (anchor), size %, colours, font, corners.
   */
  import type { Snippet } from 'svelte';
  import { pageConnection, overlayKey } from './live.svelte.ts';
  import { applyLook } from '../lib/look.svelte.ts';
  let { w, h, children }: { w: number; h: number; children: Snippet } = $props();
  let vw = $state(window.innerWidth), vh = $state(window.innerHeight);
  const c = pageConnection();
  const v = $derived(c?.visual ?? null);
  const st = $derived(v?.settings.overlays[overlayKey] ?? null);
  $effect(() => applyLook(v));
  const AX: Record<string, [number, number]> = {
    'top-left': [0, 0], top: [0.5, 0], 'top-right': [1, 0], left: [0, 0.5], center: [0.5, 0.5], right: [1, 0.5], 'bottom-left': [0, 1], bottom: [0.5, 1], 'bottom-right': [1, 1],
  };
  const scale = $derived(Math.min(vw / w, vh / h) * ((st?.scale ?? 100) / 100));
  const pos = $derived.by(() => {
    const [ax, ay] = AX[st?.anchor ?? 'top-left'] ?? [0, 0];
    return { x: (vw - w * scale) * ax, y: (vh - h * scale) * ay };
  });
  const hexA = (hex: string, a: number) => hex + Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, '0');
  const vars = $derived.by(() => {
    const t = v?.theme;
    const accent = st?.accent ?? t?.colors.glow ?? '#9b7bff';
    const bg = t?.colors.bg ?? '#0d0f14';
    const op = (st?.panelOpacity ?? 85) / 100;
    return [
      `--ov-accent:${accent}`, `--ov-accent-soft:${hexA(accent, 0.45)}`,
      `--ov-text:${st?.text ?? '#ffffff'}`, `--ov-title:${st?.text ?? t?.colors.text ?? '#d9c8ff'}`,
      `--ov-panel:${hexA(bg, op)}`, `--ov-row:${hexA(t?.colors.panel ?? '#1d2233', Math.min(1, op + 0.1))}`,
      `--ov-border:${t?.colors.border ?? '#3a4258'}`, `--ov-gold:${t?.colors.accent ?? '#ffd75e'}`,
      `--ov-radius:${st?.radius ?? 16}px`, `--ov-font:'${st?.font ?? t?.font ?? 'Segoe UI'}', 'Segoe UI', system-ui, sans-serif`,
    ].join(';');
  });
</script>

<svelte:window bind:innerWidth={vw} bind:innerHeight={vh} />
<div class="stage" style={vars} style:width="{w}px" style:height="{h}px" style:transform="translate({pos.x}px, {pos.y}px) scale({scale})">{@render children()}</div>

<style>
  .stage { position: absolute; top: 0; left: 0; transform-origin: top left; color: var(--ov-text); font-family: var(--ov-font); }
</style>
