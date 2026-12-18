<script lang="ts">
  /** Fixed design size, scaled to fit whatever size the Link source / browser source gives the page. */
  import type { Snippet } from 'svelte';
  let { w, h, children }: { w: number; h: number; children: Snippet } = $props();
  let vw = $state(window.innerWidth), vh = $state(window.innerHeight);
  const scale = $derived(Math.min(vw / w, vh / h));
</script>

<svelte:window bind:innerWidth={vw} bind:innerHeight={vh} />
<div class="stage" style:width="{w}px" style:height="{h}px" style:transform="scale({scale})">{@render children()}</div>

<style>
  .stage { position: absolute; top: 0; left: 0; transform-origin: top left; }
</style>
