<script lang="ts">
  /** Shows each new gift for 4 s, one after another (old gifts are not replayed when the page loads). */
  import Stage from './Stage.svelte';
  import { liveConnection } from './live.svelte.ts';
  import type { GiftAlert } from '../lib/conn.svelte.ts';
  import { preview, overlayKey } from './live.svelte.ts';
  const c = liveConnection(['alerts.gift']);
  const holdMs = $derived((c.visual?.settings.overlays[overlayKey]?.holdSec ?? 4) * 1000);
  const SAMPLE: GiftAlert = { seq: -1, at: '', name: 'Oreo', gift: 'Rose', qty: 5, coins: 5, iconUrl: null, simulated: true };
  let lastSeq: number | null = null;
  let queue: GiftAlert[] = [];
  let shown = $state<GiftAlert | null>(null);
  let timer: ReturnType<typeof setTimeout> | null = null;
  function next() {
    timer = null;
    shown = queue.shift() ?? null;
    if (shown) timer = setTimeout(next, queue.length > 3 ? Math.min(1500, holdMs) : holdMs);
  }
  $effect(() => {
    const list = c.alerts;
    if (lastSeq === null) { lastSeq = list.at(-1)?.seq ?? 0; return; }
    const fresh = list.filter((a) => a.seq > lastSeq!);
    if (!fresh.length) return;
    lastSeq = fresh.at(-1)!.seq;
    queue.push(...fresh);
    if (queue.length > 20) queue = queue.slice(-20);
    if (!timer) next();
  });
</script>

<Stage w={900} h={220}>
  {#if shown ?? (preview ? SAMPLE : null)}
    {@const shown2 = (shown ?? SAMPLE)}
    {#key shown2.seq}
      <div class="alert ov-shadow">
        {#if shown2.iconUrl}<img src={shown2.iconUrl} alt="" />{:else}<div class="ico">🎁</div>{/if}
        <div class="txt"><div class="who">{shown2.name}</div><div class="what">sent {shown2.qty}× {shown2.gift} <span>({shown2.coins} coins)</span></div></div>
      </div>
    {/key}
  {/if}
</Stage>

<style>
  .alert { position: absolute; inset: 20px; display: flex; align-items: center; gap: 24px; padding: 0 30px; border-radius: calc(var(--ov-radius) * 1.5); background: var(--ov-panel); border: 3px solid var(--ov-accent); box-shadow: 0 0 30px var(--ov-accent-soft); animation: in .35s cubic-bezier(.2,1.4,.4,1); }
  img, .ico { width: 130px; height: 130px; object-fit: contain; font-size: 100px; line-height: 130px; text-align: center; flex: none; }
  .who { font-size: 52px; font-weight: 900; color: var(--ov-gold); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 640px; }
  .what { font-size: 38px; font-weight: 700; } .what span { color: color-mix(in srgb, var(--ov-text) 75%, #888); font-size: 30px; }
  @keyframes in { from { transform: translateY(30px) scale(.9); opacity: 0; } to { transform: none; opacity: 1; } }
  img, .ico { animation: wob 1.2s ease-in-out .3s 2; }
  @keyframes wob { 0%, 100% { transform: none; } 25% { transform: rotate(-10deg) scale(1.08); } 75% { transform: rotate(10deg) scale(1.08); } }
</style>
