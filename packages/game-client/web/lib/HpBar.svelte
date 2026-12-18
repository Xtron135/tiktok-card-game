<script lang="ts">
  let { hp, maxHp, block = 0, width = 260 }: { hp: number; maxHp: number; block?: number; width?: number } = $props();
  const pct = $derived(maxHp > 0 ? Math.max(0, Math.min(100, (hp / maxHp) * 100)) : 0);
</script>

<div class="bar" style:width="{width}px">
  <div class="trail" style:width="{pct}%"></div>
  <div class="fill" class:low={pct <= 30} style:width="{pct}%"></div>
  <span class="text">{hp} / {maxHp}</span>
  {#if block > 0}{#key block}<span class="block" title="Block">🛡 {block}</span>{/key}{/if}
</div>

<style>
  .bar { position: relative; height: 26px; background: #3a1d1d; border: 2px solid #000; border-radius: 6px; }
  .fill, .trail { position: absolute; left: 0; top: 0; height: 100%; border-radius: 3px; }
  .fill { background: var(--bad, #c0392b); transition: width .25s ease-out; }
  .trail { background: #ffe2a0; transition: width .6s ease-in .35s; }
  :global(html[data-motion='off']) .fill, :global(html[data-motion='off']) .trail { transition: none; }
  :global(html[data-motion='on']) .block { animation: pop .25s ease-out; }
  @keyframes pop { from { transform: scale(1.5); } to { transform: none; } }
  .fill.low { background: color-mix(in srgb, var(--bad, #c0392b) 80%, #fff); }
  .text { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 16px; text-shadow: 0 1px 2px #000; }
  .block { position: absolute; left: -14px; top: -10px; background: #2c5d8a; border: 2px solid #9cc8f0; border-radius: 50%; min-width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 14px; }
</style>
