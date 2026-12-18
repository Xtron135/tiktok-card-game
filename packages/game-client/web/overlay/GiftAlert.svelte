<script lang="ts">
  /** Shows each new gift for 4 s, one after another (old gifts are not replayed when the page loads). */
  import Stage from './Stage.svelte';
  import { liveConnection } from './live.svelte.ts';
  import type { GiftAlert } from '../lib/conn.svelte.ts';
  const c = liveConnection(['alerts.gift']);
  let lastSeq: number | null = null;
  let queue: GiftAlert[] = [];
  let shown = $state<GiftAlert | null>(null);
  let timer: ReturnType<typeof setTimeout> | null = null;
  function next() {
    timer = null;
    shown = queue.shift() ?? null;
    if (shown) timer = setTimeout(next, queue.length > 3 ? 1500 : 4000);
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
  {#if shown}
    {#key shown.seq}
      <div class="alert ov-shadow">
        {#if shown.iconUrl}<img src={shown.iconUrl} alt="" />{:else}<div class="ico">🎁</div>{/if}
        <div class="txt"><div class="who">{shown.name}</div><div class="what">sent {shown.qty}× {shown.gift} <span>({shown.coins} coins)</span></div></div>
      </div>
    {/key}
  {/if}
</Stage>

<style>
  .alert { position: absolute; inset: 20px; display: flex; align-items: center; gap: 24px; padding: 0 30px; border-radius: 24px; background: #1a1430e0; border: 3px solid #9b7bff; box-shadow: 0 0 30px #9b7bff77; animation: in .25s ease-out; }
  img, .ico { width: 130px; height: 130px; object-fit: contain; font-size: 100px; line-height: 130px; text-align: center; flex: none; }
  .who { font-size: 52px; font-weight: 900; color: #ffd27a; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 640px; }
  .what { font-size: 38px; font-weight: 700; } .what span { color: #c9c3e8; font-size: 30px; }
  @keyframes in { from { transform: translateY(20px); opacity: 0; } to { transform: none; opacity: 1; } }
</style>
