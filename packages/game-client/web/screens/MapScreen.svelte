<script lang="ts">
  import type { GameView } from '../../../runtime/src/view.ts';
  import { conn } from '../lib/conn.svelte.ts';
  import { ui } from '../lib/ui.svelte.ts';

  let { g }: { g: GameView } = $props();
  const ICON: Record<string, string> = { monster: '⚔', elite: '💀', boss: '👑', shop: '💰', event: '?', treasure: '🎁', rest: '🔥' };
  const W = 1500, H = 900;
  const maxRow = $derived(Math.max(1, ...g.map.nodes.map((n) => n.row)));
  const maxCol = $derived(Math.max(1, ...g.map.nodes.map((n) => n.col)));
  const pos = $derived(new Map(g.map.nodes.map((n) => [n.id, {
    x: n.id === g.map.bossId ? W / 2 : 80 + (n.col / maxCol) * (W - 160),
    y: H - 50 - (n.row / maxRow) * (H - 100),
  }])));
  const go = (id: string) => ui.run(conn.play({ type: 'selectNode', nodeId: id }));
</script>

<div class="map">
  <h2>Act {g.act + 1} · choose your path</h2>
  <svg width={W} height={H} viewBox="0 0 {W} {H}">
    {#each g.map.nodes as n (n.id)}
      {#each n.next as to}
        {@const a = pos.get(n.id)}{@const b = pos.get(to)}
        {#if a && b}<line x1={a.x} y1={a.y} x2={b.x} y2={b.y} class:walked={n.state === 'visited' || n.state === 'current'} />{/if}
      {/each}
    {/each}
  </svg>
  <div class="nodes" style:width="{W}px" style:height="{H}px">
    {#each g.map.nodes as n (n.id)}
      {@const p = pos.get(n.id)!}
      <button class="node {n.state} {n.room}" style:left="{p.x}px" style:top="{p.y}px" disabled={n.state !== 'available' || ui.busy} onclick={() => go(n.id)} title={n.room}>
        {ICON[n.room] ?? '•'}
      </button>
    {/each}
  </div>
  <div class="legend muted">⚔ monster · 💀 elite · 👑 boss · 💰 shop · ? event · 🎁 treasure · 🔥 rest</div>
</div>

<style>
  .map { position: absolute; inset: 70px 0 0 0; display: flex; flex-direction: column; align-items: center; padding-top: 10px; }
  svg { position: absolute; top: 60px; }
  line { stroke: #3a4258; stroke-width: 3; stroke-dasharray: 8 8; }
  line.walked { stroke: #8a95b0; stroke-dasharray: none; }
  .nodes { position: absolute; top: 60px; }
  .node { position: absolute; width: 56px; height: 56px; margin: -28px 0 0 -28px; padding: 0; border-radius: 50%; font-size: 26px; background: #1c2130; }
  .node.boss { width: 96px; height: 96px; margin: -48px 0 0 -48px; font-size: 48px; }
  .node.available { border: 3px solid var(--accent); box-shadow: 0 0 16px #ffd75e88; opacity: 1; }
  .node.current { border: 3px solid #4fae66; background: #24402c; opacity: 1; }
  .node.visited { background: #2a3142; opacity: .55; }
  .node.locked:disabled { opacity: .7; }
  .legend { position: absolute; bottom: 14px; }
</style>
