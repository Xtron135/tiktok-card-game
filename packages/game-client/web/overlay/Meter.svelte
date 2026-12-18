<script lang="ts">
  import type { Connection } from '../lib/conn.svelte.ts';
  let { c }: { c: Connection } = $props();
  const s = $derived(c.superAttack);
  const pct = $derived(s ? Math.min(100, (s.count / Math.max(1, s.threshold)) * 100) : 0);
</script>

{#if s?.enabled}
  <div class="ov-panel m" class:armed={s.armed}>
    <div class="top"><span>⚡ SUPER ATTACK</span><span class="num">{s.armed ? 'READY!' : `${Math.min(s.count, s.threshold)} / ${s.threshold}`}</span></div>
    <div class="bar"><i style:width="{pct}%"></i></div>
  </div>
{/if}

<style>
  .m { width: 100%; height: 100%; display: flex; flex-direction: column; justify-content: center; gap: 12px; }
  .top { display: flex; justify-content: space-between; font-size: 30px; font-weight: 800; color: #d9c8ff; text-shadow: 0 2px 4px #000; }
  .bar { height: 26px; border-radius: 13px; background: #1d2233; border: 2px solid #3a4258; overflow: hidden; }
  .bar i { display: block; height: 100%; background: linear-gradient(90deg, #6f4bff, #b89bff); transition: width .3s; }
  .armed { border-color: #ffb648; box-shadow: 0 0 24px #ffb64888; }
  .armed .top { color: #ffd27a; } .armed .bar i { background: linear-gradient(90deg, #ff8a00, #ffd27a); }
</style>
