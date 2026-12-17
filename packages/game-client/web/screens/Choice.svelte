<script lang="ts">
  import type { GameView } from '../../../runtime/src/view.ts';
  import Card from '../lib/Card.svelte';
  import { conn } from '../lib/conn.svelte.ts';
  import { ui } from '../lib/ui.svelte.ts';
  let { g }: { g: GameView } = $props();
  const ch = $derived(g.choice!);
  let picked = $state<number[]>([]);
  const VERB: Record<string, string> = { removeCard: 'remove', upgradeCard: 'upgrade', discard: 'discard' };
  function toggle(uid: number) {
    if (picked.includes(uid)) picked = picked.filter((u) => u !== uid);
    else if (picked.length < ch.count) picked = [...picked, uid];
    else if (ch.count === 1) picked = [uid];
  }
  async function confirm() { if (await ui.run(conn.play({ type: 'choose', uids: picked }))) picked = []; }
</script>

<div class="overlay">
  <h1>Choose {ch.count} card{ch.count > 1 ? 's' : ''} to {VERB[ch.kind] ?? ch.kind}</h1>
  <div class="cards">
    {#each ch.cards as card (card.uid)}
      <Card {card} compact selected={picked.includes(card.uid)} onclick={() => toggle(card.uid)} />
    {/each}
  </div>
  <button class="primary" disabled={picked.length !== Math.min(ch.count, ch.cards.length) || ui.busy} onclick={confirm}>Confirm ({picked.length}/{ch.count})</button>
</div>

<style>
  .overlay { position: absolute; inset: 70px 0 0 0; background: #0d0f14fa; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 30px; z-index: 5; }
  .cards { display: flex; flex-wrap: wrap; gap: 26px 18px; justify-content: center; max-width: 1700px; max-height: 720px; overflow-y: auto; padding: 40px 20px 10px; }
</style>
