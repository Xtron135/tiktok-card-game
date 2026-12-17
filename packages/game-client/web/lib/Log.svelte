<script lang="ts">
  import { conn } from './conn.svelte.ts';
  let box: HTMLDivElement | undefined = $state();
  const lines = $derived(conn.log.slice(-60));
  $effect(() => { void lines.length; if (box) box.scrollTop = box.scrollHeight; });
</script>

<div class="log" bind:this={box}>
  {#each lines as l (l.seq)}<div class="l {l.kind}">{l.text}</div>{/each}
</div>

<style>
  .log { position: absolute; top: 84px; left: 14px; width: 360px; height: 330px; overflow-y: auto; background: #0d0f14cc; border: 1px solid #2a3142; border-radius: 10px; padding: 8px 10px; font-size: 14px; z-index: 4; }
  .l { padding: 1px 0; color: #b8bfd0; } .l.damage { color: #f0a090; } .l.system { color: #8fc0f0; } .l.warning { color: #f0c060; } .l.gift, .l.action, .l.super { color: #c9a8f0; }
</style>
