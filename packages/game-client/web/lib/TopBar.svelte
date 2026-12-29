<script lang="ts">
  import type { GameView } from '../../../runtime/src/view.ts';
  import { conn } from './conn.svelte.ts';
  import { ui } from './ui.svelte.ts';
  import { fx, fxEl } from './fx.svelte.ts';
  import { STUDIO_URL, waitAndGo } from './switch.ts';
  async function toStudio() {
    if (!confirm('Stop the game and open the Studio?\n\nThe current run, TikTok connection and gift queue stop (leaderboards are saved). Press Play in the Studio to come back.')) return;
    const r = await conn.command('app.switch', { to: 'studio' });
    if (!r.ok) { ui.toast(r.error ?? 'Could not switch'); return; }
    await waitAndGo(STUDIO_URL, 'Opening the Studio…');
  }
  let { g }: { g: GameView } = $props();
  const inCombat = $derived(g.phase === 'combat' && g.combat?.side === 'player' && !fx.holding);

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
  <span class="gold" use:fxEl={'gold'}>💰 {g.player.gold}</span>
  {#each g.player.attributes as a (a.id)}<span class="attr" title={a.name}>{a.name} {a.value}{a.max !== null ? `/${a.max}` : ''}</span>{/each}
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
  {#if conn.queue && conn.queue.actions.length}<span class="queued" title="Gift actions waiting">🎁 {conn.queue.actions.length}</span>{/if}
  {#if conn.superAttack?.enabled}
    <span class="super" class:armed={conn.superAttack.armed} title="Super Attack: when queued gift actions reach the threshold, your next attack fires them all and monsters skip their turn">
      ⚡ {conn.superAttack.armed ? 'SUPER READY' : 'Super'} {Math.min(conn.superAttack.count, conn.superAttack.threshold)}/{conn.superAttack.threshold}
      <i style:width="{Math.min(100, (conn.superAttack.count / Math.max(1, conn.superAttack.threshold)) * 100)}%"></i>
    </span>
  {/if}
  <button onclick={() => (ui.showNewRun = true)}>New run</button>
  <button onclick={() => (ui.showDeck = !ui.showDeck)}>Deck ({g.player.deckSize})</button>
  <a class="navbtn" href="/control.html" target="tcg-control" title="Control panel (gifts, Super Attack, TikTok, overlays, look & sound)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3v6M5 15v6M12 3v10M12 19v2M19 3v2M19 11v10" /><circle cx="5" cy="12" r="2.6" /><circle cx="12" cy="16" r="2.6" /><circle cx="19" cy="8" r="2.6" /></svg>Control Panel</a>
  <button title="Stop the game and edit in the Studio" onclick={toStudio}>✎ Studio</button>
  <span class="conn {conn.status}">{conn.status}</span>
</div>

<style>
  .top { position: absolute; top: 0; left: 0; right: 0; height: 70px; display: flex; align-items: center; gap: 22px; padding: 0 24px; background: #141824; border-bottom: 2px solid #2a3142; font-size: 20px; z-index: 6; }
  .name { font-weight: 700; } .hp { color: #ff7b6b; font-weight: 700; } .gold { color: var(--accent); font-weight: 700; }
  .navbtn { text-decoration: none; color: inherit; background: color-mix(in srgb, var(--panel) 80%, #fff 8%); border: 1px solid var(--border); border-radius: 8px; padding: 10px 18px; display: inline-flex; align-items: center; gap: 8px; white-space: nowrap; flex: none; }
  .navbtn:hover { background: color-mix(in srgb, var(--panel) 70%, #fff 16%); border-color: color-mix(in srgb, var(--border) 60%, #fff 30%); }
  .navbtn svg { width: 1em; height: 1em; flex: none; fill: none; stroke: currentColor; stroke-width: 2.2; stroke-linecap: round; }
  .attr { color: #f0a040; font-weight: 700; }
  .potions, .relics { display: flex; gap: 8px; }
  .potion { padding: 6px 10px; font-size: 15px; } .potion.sel { border-color: var(--accent); box-shadow: 0 0 0 2px var(--accent); }
  .potion.empty { border: 1px dashed #3a4258; border-radius: 8px; padding: 6px 10px; font-size: 13px; color: #556; }
  .relic { font-size: 15px; color: #c9b8f0; cursor: help; }
  .spacer { flex: 1; }
  .queued { font-size: 17px; color: #c9a8f0; }
  .super { position: relative; overflow: hidden; font-size: 16px; font-weight: 700; padding: 6px 12px; border-radius: 8px; border: 1px solid #5a4a90; background: #1f1a33; color: #d9c8ff; min-width: 150px; text-align: center; }
  .super i { position: absolute; left: 0; bottom: 0; height: 4px; background: #9b7bff; }
  .super.armed { background: #4a2a00; border-color: #ffb648; color: #ffd27a; box-shadow: 0 0 14px #ffb64888; }
  .super.armed i { background: #ffb648; }
  .conn { font-size: 13px; padding: 3px 8px; border-radius: 6px; } .conn.online { background: #24402c; } .conn.offline, .conn.connecting { background: #6f2f2f; }
</style>
