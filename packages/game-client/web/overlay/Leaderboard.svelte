<script lang="ts">
  import Stage from './Stage.svelte';
  import { liveConnection } from './live.svelte.ts';
  let { scope }: { scope: 'session' | 'daily' | 'alltime' } = $props();
  // svelte-ignore state_referenced_locally
  const c = liveConnection([`leaderboard.${scope}`]);
  import { preview } from './live.svelte.ts';
  const SAMPLE = { label: 'preview', top: [{ rank: 1, userId: 'a', name: 'Oreo', coins: 1200 }, { rank: 2, userId: 'b', name: 'Budi', coins: 640 }, { rank: 3, userId: 'c', name: 'Cici', coins: 99 }] };
  const b = $derived(preview && !c.board(scope)?.top.length ? SAMPLE : c.board(scope));
  const medal = ['🥇', '🥈', '🥉'];
</script>

<Stage w={480} h={640}>
  <div class="ov-panel lb">
    <div class="ov-title">🏆 Top Gifters <small>{b?.label ?? ''}</small></div>
    {#each b?.top ?? [] as r (r.userId)}
      <div class="row" class:first={r.rank === 1}><span class="rk">{medal[r.rank - 1] ?? r.rank}</span><span class="nm">{r.name}</span><span class="co">{r.coins.toLocaleString()}</span></div>
    {:else}
      <div class="empty">No gifts yet. Be the first!</div>
    {/each}
  </div>
</Stage>

<style>
  .lb { width: 100%; height: 100%; overflow: hidden; }
  small { font-size: 16px; color: color-mix(in srgb, var(--ov-text) 70%, #888); font-weight: 600; }
  .row { display: flex; align-items: center; gap: 12px; padding: 8px 10px; margin: 6px 0; border-radius: calc(var(--ov-radius) * .6); background: var(--ov-row); font-size: 24px; }
  .row.first { background: color-mix(in srgb, var(--ov-row) 70%, var(--ov-gold)); border: 1px solid var(--ov-gold); }
  .rk { width: 40px; text-align: center; font-weight: 800; } .nm { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 700; } .co { color: var(--ov-gold); font-weight: 800; }
  .empty { color: color-mix(in srgb, var(--ov-text) 70%, #888); font-size: 20px; }
</style>
