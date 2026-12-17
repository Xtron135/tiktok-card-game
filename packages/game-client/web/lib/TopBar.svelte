<script lang="ts">
  import type { GameView } from '../../../runtime/src/view.ts';
  import { conn } from './conn.svelte.ts';
  import { ui } from './ui.svelte.ts';
  let { g }: { g: GameView } = $props();
  const inCombat = $derived(g.phase === 'combat' && g.combat?.side === 'player');

  async function potion(slot: number) {
    const p = g.player.potions[slot];
    if (!p || !p.usable) return;
    if (p.target === 'singleEnemy' && p.targets.length > 1) { ui.selectedCard = null; ui.selectedPotion = ui.selectedPotion === slot ? null : slot; return; }
    ui.clearSelection();
    await ui.run(conn.play({ type: 'usePotion', slot, target: p.targets[0] }));
  }
</script>

<div class="top">
  <span class="name">{g.player.name}</span>
  <span class="hp">❤ {g.player.hp}/{g.player.maxHp}</span>
  <span class="gold">💰 {g.player.gold}</span>
  <span class="muted">Act {g.act + 1} · Floor {g.floor} · {g.difficulty}</span>
  <div class="potions">
    {#each g.player.potions as p, slot}
      {#if p}
        <button class="potion" class:sel={ui.selectedPotion === slot} disabled={!inCombat || !p.usable || ui.busy} title="{p.name}: {p.text}" onclick={() => potion(slot)}>🧪 {p.name}</button>
      {:else}
        <span class="potion empty">empty</span>
      {/if}
    {/each}
  </div>
  <div class="relics">
    {#each g.player.relics as r (r.id)}<span class="relic" title={r.text}>◆ {r.name}</span>{/each}
  </div>
  <span class="spacer"></span>
  <button onclick={() => (ui.showDeck = !ui.showDeck)}>Deck ({g.player.deckSize})</button>
  <button onclick={() => (ui.showLog = !ui.showLog)}>Log</button>
  <span class="conn {conn.status}">{conn.status}</span>
</div>

<style>
  .top { position: absolute; top: 0; left: 0; right: 0; height: 70px; display: flex; align-items: center; gap: 22px; padding: 0 24px; background: #141824; border-bottom: 2px solid #2a3142; font-size: 20px; z-index: 6; }
  .name { font-weight: 700; } .hp { color: #ff7b6b; font-weight: 700; } .gold { color: #ffd75e; font-weight: 700; }
  .potions, .relics { display: flex; gap: 8px; }
  .potion { padding: 6px 10px; font-size: 15px; } .potion.sel { border-color: #ffd75e; box-shadow: 0 0 0 2px #ffd75e; }
  .potion.empty { border: 1px dashed #3a4258; border-radius: 8px; padding: 6px 10px; font-size: 13px; color: #556; }
  .relic { font-size: 15px; color: #c9b8f0; cursor: help; }
  .spacer { flex: 1; }
  .conn { font-size: 13px; padding: 3px 8px; border-radius: 6px; } .conn.online { background: #24402c; } .conn.offline, .conn.connecting { background: #6f2f2f; }
</style>
