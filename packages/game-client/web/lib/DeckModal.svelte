<script lang="ts">
  import type { GameView } from '../../../runtime/src/view.ts';
  import Card from './Card.svelte';
  import { ui } from './ui.svelte.ts';
  let { g }: { g: GameView } = $props();
  const sorted = $derived([...g.deck].sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name)));
</script>

<div class="modal" role="presentation" onclick={() => (ui.showDeck = false)}>
  <h2>Deck · {g.deck.length} cards <span class="muted">(click anywhere to close)</span></h2>
  <div class="cards">{#each sorted as card (card.uid)}<Card {card} compact />{/each}</div>
</div>

<style>
  .modal { position: absolute; inset: 70px 0 0 0; background: #0d0f14f2; z-index: 8; display: flex; flex-direction: column; align-items: center; padding-top: 30px; }
  .cards { display: flex; flex-wrap: wrap; gap: 26px 18px; justify-content: center; max-width: 1750px; overflow-y: auto; padding: 20px; }
</style>
