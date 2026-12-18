<script lang="ts">
  import { generateMap } from '../../../../mode-roguelike/src/map.ts';
  import { Rng, seedRng } from '../../../../engine-core/src/rng.ts';
  import type { ActDef } from '../../../../mode-roguelike/src/content-schema.ts';
  let { act }: { act: ActDef } = $props();
  let seed = $state(1);
  const COLORS: Record<string, string> = { monster: '#b65a4a', elite: '#e0802a', boss: '#c03050', shop: '#e0c040', event: '#5a9ae0', treasure: '#d0a020', rest: '#4ab070' };
  const ICON: Record<string, string> = { monster: '⚔', elite: '☠', boss: '👑', shop: '$', event: '?', treasure: '◆', rest: '♨' };
  const map = $derived.by(() => { try { return generateMap(act, new Rng(seedRng(`preview-${seed}`))); } catch (e) { return String(e); } });
  const W = 420, H = 380;
  const pos = (r: number, c: number, rows: number, cols: number) => ({ x: 24 + (c / Math.max(1, cols - 1)) * (W - 48), y: H - 24 - (r / Math.max(1, rows)) * (H - 48) });
  const counts = $derived(typeof map === 'string' ? {} : Object.values(map.nodes).reduce((a: Record<string, number>, n) => ((a[n.room] = (a[n.room] ?? 0) + 1), a), {}));
</script>

<div class="mp">
  <div class="hd"><b>Map preview</b><button onclick={() => seed++}>🎲 Another random map</button></div>
  {#if typeof map === 'string'}<p class="err">{map}</p>
  {:else}
    <svg viewBox="0 0 {W} {H}" width={W} height={H}>
      {#each Object.values(map.nodes) as n (n.id)}
        {#each n.next as nx (nx)}
          {@const a = pos(n.row, n.col, map.rows, map.columns)}{@const t = map.nodes[nx]}
          {#if t}{@const b = pos(t.row, t.col, map.rows, map.columns)}<line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#3a4256" stroke-width="1.5" />{/if}
        {/each}
      {/each}
      {#each Object.values(map.nodes) as n (n.id)}
        {@const p = pos(n.row, n.col, map.rows, map.columns)}
        <circle cx={p.x} cy={p.y} r={n.room === 'boss' ? 13 : 9} fill={COLORS[n.room] ?? '#666'} />
        <text x={p.x} y={p.y + 4} text-anchor="middle" font-size="10" fill="#111">{ICON[n.room] ?? ''}</text>
      {/each}
    </svg>
    <div class="legend">{#each Object.entries(counts) as [k, v] (k)}<span style:color={COLORS[k]}>{ICON[k]} {k} {v}</span>{/each}</div>
  {/if}
</div>

<style>
  .mp { background: #0f121a; border: 1px solid #2a3142; border-radius: 10px; padding: 8px; }
  .hd { display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px; font-size: 13px; }
  .legend { display: flex; flex-wrap: wrap; gap: 8px; font-size: 12px; } .err { color: #f0a090; font-size: 12px; }
</style>
