<script lang="ts">
  // Event, rest site and treasure rooms.
  import type { GameView } from '../../../runtime/src/view.ts';
  import { conn } from '../lib/conn.svelte.ts';
  import { ui } from '../lib/ui.svelte.ts';
  let { g }: { g: GameView } = $props();
  const play = (cmd: Record<string, unknown>) => ui.run(conn.play(cmd));
</script>

<div class="screen">
  {#if g.phase === 'event' && g.event}
    <h1>{g.event.title}</h1>
    <p class="story">{g.event.text}</p>
    <div class="choices">
      {#each g.event.choices as ch (ch.index)}
        <button disabled={!ch.legal || ui.busy} onclick={() => play({ type: 'eventChoice', index: ch.index })}>{ch.label}</button>
      {/each}
    </div>
  {:else if g.phase === 'rest' && g.rest}
    <h1>🔥 Rest site</h1>
    <div class="choices">
      <button disabled={!g.rest.canHeal || ui.busy} onclick={() => play({ type: 'rest', action: 'heal' })}>Rest: heal 30% max HP</button>
      <button disabled={!g.rest.canUpgrade || ui.busy} onclick={() => play({ type: 'rest', action: 'upgrade' })}>Train: upgrade a card</button>
    </div>
    <button class="primary" disabled={!g.canProceed || ui.busy} onclick={() => play({ type: 'proceed' })}>{g.rest.done ? 'Continue' : 'Skip & continue'}</button>
  {:else if g.phase === 'treasure' && g.treasure}
    <h1>🎁 Treasure</h1>
    <p>{g.treasure.gold} gold{g.treasure.relic ? ` + relic ${g.treasure.relic.name}: ${g.treasure.relic.text}` : ''}</p>
    <button class="primary" disabled={!g.canProceed || ui.busy} onclick={() => play({ type: 'proceed' })}>Take & continue</button>
  {/if}
</div>

<style>
  .screen { position: absolute; inset: 70px 0 0 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 26px; }
  .story { max-width: 1000px; font-size: 22px; line-height: 1.5; text-align: center; }
  .choices { display: flex; flex-direction: column; gap: 14px; min-width: 600px; }
  .choices button { font-size: 20px; padding: 16px; }
</style>
