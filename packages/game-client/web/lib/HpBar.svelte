<script lang="ts">
  let { hp, maxHp, block = 0, width = 260 }: { hp: number; maxHp: number; block?: number; width?: number } = $props();
  const pct = $derived(maxHp > 0 ? Math.max(0, Math.min(100, (hp / maxHp) * 100)) : 0);
</script>

<div class="bar" style:width="{width}px">
  <div class="fill" class:low={pct <= 30} style:width="{pct}%"></div>
  <span class="text">{hp} / {maxHp}</span>
  {#if block > 0}<span class="block" title="Block">🛡 {block}</span>{/if}
</div>

<style>
  .bar { position: relative; height: 26px; background: #3a1d1d; border: 2px solid #000; border-radius: 6px; }
  .fill { height: 100%; background: #c0392b; border-radius: 3px; }
  .fill.low { background: #e74c3c; }
  .text { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 16px; text-shadow: 0 1px 2px #000; }
  .block { position: absolute; left: -14px; top: -10px; background: #2c5d8a; border: 2px solid #9cc8f0; border-radius: 50%; min-width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 14px; }
</style>
