<script lang="ts">
  import type { GameView } from '../../../runtime/src/view.ts';
  import Card from '../lib/Card.svelte';
  import { conn } from '../lib/conn.svelte.ts';
  import { ui } from '../lib/ui.svelte.ts';
  let { g }: { g: GameView } = $props();
  const s = $derived(g.shop!);
  const buy = (index: number) => ui.run(conn.play({ type: 'shopBuy', index }));
</script>

<div class="screen">
  <h1>Shop <span class="muted">· you have {g.player.gold} gold</span></h1>
  <div class="cards">
    {#each s.items.filter((i) => i.card) as it (it.index)}
      <div class:sold={it.sold}>
        <Card card={it.card!} playable={it.legal} footer={it.sold ? 'SOLD' : `${it.price} gold`} onclick={it.legal && !ui.busy ? () => buy(it.index) : undefined} />
      </div>
    {/each}
  </div>
  <div class="others">
    {#each s.items.filter((i) => !i.card) as it (it.index)}
      <button disabled={!it.legal || ui.busy} title={it.item.text} onclick={() => buy(it.index)}>
        {it.kind}: <b>{it.item.name}</b> — {it.sold ? 'SOLD' : `${it.price} gold`}<br /><span class="muted small">{it.item.text}</span>
      </button>
    {/each}
    <button disabled={!s.canRemove || ui.busy} onclick={() => ui.run(conn.play({ type: 'shopRemoveCard' }))}>Remove a card — {s.removePrice} gold</button>
  </div>
  <button class="primary" disabled={!g.canProceed || ui.busy} onclick={() => ui.run(conn.play({ type: 'proceed' }))}>Leave shop</button>
</div>

<style>
  .screen { position: absolute; inset: 70px 0 0 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 26px; }
  .cards { display: flex; gap: 24px; flex-wrap: wrap; justify-content: center; }
  .others { display: flex; gap: 14px; flex-wrap: wrap; justify-content: center; max-width: 1500px; }
  .others button { max-width: 360px; text-align: left; }
  .small { font-size: 13px; }
  .sold { opacity: .4; }
</style>
