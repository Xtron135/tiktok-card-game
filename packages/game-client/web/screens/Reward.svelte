<script lang="ts">
  import type { GameView } from '../../../runtime/src/view.ts';
  import Card from '../lib/Card.svelte';
  import { conn } from '../lib/conn.svelte.ts';
  import { ui } from '../lib/ui.svelte.ts';
  let { g }: { g: GameView } = $props();
  const r = $derived(g.reward!);
</script>

<div class="screen">
  <h1>Victory!</h1>
  <div class="items">
    {#if r.gold}<div class="pill">+{r.gold} gold (taken)</div>{/if}
    {#if r.relic}<div class="pill" title={r.relic.text}>Relic: {r.relic.name} (taken)</div>{/if}
    {#if r.potion}<button disabled={!r.canTakePotion || ui.busy} title={r.potion.text} onclick={() => ui.run(conn.play({ type: 'rewardPotion' }))}>Take potion: {r.potion.name}</button>{/if}
  </div>
  {#if r.cards.length && !r.cardTaken}
    <h3>Pick one card for your deck</h3>
    <div class="cards">
      {#each r.cards as card (card.index)}
        <Card {card} playable={card.legal} onclick={card.legal && !ui.busy ? () => ui.run(conn.play({ type: 'rewardCard', index: card.index })) : undefined} />
      {/each}
    </div>
  {/if}
  <button class="primary" disabled={!g.canProceed || ui.busy} onclick={() => ui.run(conn.play({ type: 'proceed' }))}>{r.cardTaken || !r.cards.length ? 'Continue' : 'Skip card & continue'}</button>
</div>

<style>
  .screen { position: absolute; inset: 70px 0 0 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 26px; }
  .items { display: flex; gap: 16px; }
  .pill { padding: 10px 18px; border-radius: 8px; background: #1c2130; border: 1px solid #4a5570; }
  .cards { display: flex; gap: 30px; }
</style>
