<script lang="ts">
  import type { GameView, MonsterView } from '../../../runtime/src/view.ts';
  import Card from '../lib/Card.svelte';
  import HpBar from '../lib/HpBar.svelte';
  import Statuses from '../lib/Statuses.svelte';
  import { conn } from '../lib/conn.svelte.ts';
  import { ui } from '../lib/ui.svelte.ts';

  let { g }: { g: GameView } = $props();
  const c = $derived(g.combat!);
  const selCard = $derived(ui.selectedCard === null ? null : c.hand.find((h) => h.uid === ui.selectedCard) ?? null);
  const selPotion = $derived(ui.selectedPotion === null ? null : g.player.potions[ui.selectedPotion] ?? null);
  const targeting = $derived(selCard !== null || selPotion !== null);
  const validTargets = $derived(new Set(selCard ? selCard.targets : selPotion ? selPotion.targets : []));

  const ICON: Record<string, string> = { attack: '⚔', defend: '🛡', buff: '▲', debuff: '☠', attackDefend: '⚔🛡', attackDebuff: '⚔☠', special: '✦', unknown: '?' };

  async function playCard(uid: number) {
    const card = c.hand.find((h) => h.uid === uid);
    if (!card || !card.playable) return;
    if (card.target === 'singleEnemy') {
      if (card.targets.length === 1) { await ui.run(conn.play({ type: 'playCard', uid, target: card.targets[0] })); ui.clearSelection(); return; }
      ui.selectedPotion = null;
      ui.selectedCard = ui.selectedCard === uid ? null : uid;
      return;
    }
    ui.clearSelection();
    await ui.run(conn.play({ type: 'playCard', uid }));
  }

  async function clickMonster(m: MonsterView) {
    if (!targeting || !validTargets.has(m.uid)) return;
    if (selCard) await ui.run(conn.play({ type: 'playCard', uid: selCard.uid, target: m.uid }));
    else if (selPotion) await ui.run(conn.play({ type: 'usePotion', slot: selPotion.slot, target: m.uid }));
    ui.clearSelection();
  }

  async function endTurn() { ui.clearSelection(); await ui.run(conn.play({ type: 'endTurn' })); }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') ui.clearSelection();
    else if (e.key === 'e' || e.key === 'E') { if (c.canEndTurn) void endTurn(); }
    else if (/^[1-9]$/.test(e.key)) { const card = c.hand[Number(e.key) - 1]; if (card) void playCard(card.uid); }
  }
</script>

<svelte:window onkeydown={onKey} oncontextmenu={(e) => { if (targeting) { e.preventDefault(); ui.clearSelection(); } }} />

<div class="combat">
  <div class="field">
    <div class="player">
      <div class="figure hero" class:pic={!!g.player.art}>{#if g.player.art}<img src={g.player.art} alt={g.player.name} draggable="false" />{:else}{g.player.name}{/if}</div>
      <HpBar hp={g.player.hp} maxHp={g.player.maxHp} block={g.player.block} />
      <Statuses list={g.player.statuses} />
      {#if c.nextPlayerAttack}
        <div class="mod">Next attack: +{c.nextPlayerAttack.add}{c.nextPlayerAttack.multiply !== 1 ? ` ×${c.nextPlayerAttack.multiply}` : ''}{c.nextPlayerAttack.execute ? ' EXECUTE' : ''}</div>
      {/if}
    </div>

    <div class="monsters">
      {#each c.monsters.filter((m) => m.alive) as m (m.uid)}
        <button class="monster" class:target={targeting && validTargets.has(m.uid)} class:dim={targeting && !validTargets.has(m.uid)}
          class:boss={m.category === 'boss'} class:elite={m.category === 'elite'} onclick={() => clickMonster(m)} disabled={!targeting}>
          <div class="intent" title={m.intent?.text ?? ''}>
            {#if m.intent}
              <span class="icon {m.intent.kind}">{ICON[m.intent.kind]}</span>
              {#if m.intent.damage !== null}<span class="dmg">{m.intent.damage}{m.intent.hits > 1 ? `×${m.intent.hits}` : ''}</span>{/if}
              <div class="itext">{m.intent.text}</div>
            {/if}
          </div>
          <div class="figure" class:pic={!!m.art}>{#if m.art}<img src={m.art} alt={m.name} draggable="false" />{:else}{m.name}{/if}</div>
          <HpBar hp={m.hp} maxHp={m.maxHp} block={m.block} width={220} />
          <Statuses list={m.statuses} />
        </button>
      {/each}
    </div>
  </div>

  {#if c.skipMonsterTurns > 0}<div class="banner">Monsters skip their next turn ×{c.skipMonsterTurns}</div>{/if}
  {#if conn.superAttack?.armed && c.side === 'player'}<div class="superbar">⚡ SUPER ATTACK READY! Your next attack fires {conn.superAttack.count} gift action{conn.superAttack.count === 1 ? '' : 's'} and ALL monsters skip their turn</div>{/if}
  {#if targeting}<div class="hint">Pick a target (right-click / Esc to cancel)</div>{/if}

  <div class="bottom">
    <div class="left">
      <div class="energy" title="Energy">{g.player.energy}/{g.player.maxEnergy}</div>
      <div class="pile">Draw {c.drawCount}</div>
    </div>
    <div class="hand">
      {#each c.hand as card, i (card.uid)}
        <div class="slot" style:--i={i - (c.hand.length - 1) / 2}>
          <Card {card} playable={card.playable} selected={ui.selectedCard === card.uid} onclick={card.playable ? () => playCard(card.uid) : undefined} />
          <span class="key">{i + 1}</span>
        </div>
      {/each}
    </div>
    <div class="right">
      <button class="primary end" disabled={!c.canEndTurn || ui.busy} onclick={endTurn}>End turn (E)</button>
      <div class="pile">Discard {c.discardCount} · Exhaust {c.exhaustCount}</div>
      <div class="muted">Turn {c.turn}</div>
    </div>
  </div>
</div>

<style>
  .combat { position: absolute; inset: 70px 0 0 0; display: flex; flex-direction: column; }
  .field { flex: 1; display: flex; align-items: center; justify-content: space-between; padding: 40px 120px 0 440px; }
  .player, .monster { display: flex; flex-direction: column; align-items: center; gap: 10px; }
  .figure { width: 220px; height: 220px; border-radius: 18px; background: #1b2232; border: 3px solid #3d4a66; display: flex; align-items: center; justify-content: center;
    font-size: 22px; font-weight: 700; text-align: center; padding: 10px; }
  .hero { background: #1d2a22; border-color: #3f7a52; }
  .monsters { display: flex; gap: 40px; align-items: flex-end; }
  .monster { background: none; border: 3px solid transparent; border-radius: 18px; padding: 10px; }
  .monster:disabled { opacity: 1; cursor: default; }
  .figure.pic { background: transparent; border-color: transparent; overflow: hidden; }
  .figure.pic img { width: 100%; height: 100%; object-fit: contain; }
  .monster.boss .figure { width: 300px; height: 300px; border-color: #a33; background: #2a1717; }
  .monster.elite .figure { border-color: #c98a2b; }
  .monster.target { border-color: #ffd75e; cursor: crosshair; }
  .monster.target:hover { background: #ffd75e22; }
  .monster.dim { opacity: .5; }
  .intent { min-height: 74px; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; }
  .icon { font-size: 30px; } .icon.attack, .icon.attackDefend, .icon.attackDebuff { color: #ff6b5b; }
  .dmg { font-size: 26px; font-weight: 800; color: #ff8a7a; }
  .itext { font-size: 13px; color: #a8b0c4; max-width: 240px; }
  .mod { color: #ffd75e; font-weight: 700; }
  .banner { position: absolute; top: 20px; left: 50%; transform: translateX(-50%); background: #5a4a12; border: 2px solid #ffd75e; padding: 8px 20px; border-radius: 10px; font-weight: 700; }
  .hint { position: absolute; top: 60px; left: 50%; transform: translateX(-50%); color: #ffd75e; font-size: 18px; }
  .bottom { height: 340px; display: flex; align-items: flex-end; padding: 0 40px 24px; gap: 20px; }
  .left, .right { width: 260px; display: flex; flex-direction: column; align-items: center; gap: 12px; padding-bottom: 20px; }
  .energy { width: 110px; height: 110px; border-radius: 50%; background: #6a4a12; border: 4px solid #f0c05e; display: flex; align-items: center; justify-content: center; font-size: 34px; font-weight: 800; }
  .pile { color: #a8b0c4; font-size: 16px; }
  .hand { flex: 1; display: flex; justify-content: center; align-items: flex-end; gap: 6px; min-width: 0; }
  .slot { position: relative; margin: 0 -10px; }
  .key { position: absolute; bottom: -20px; left: 50%; transform: translateX(-50%); font-size: 12px; color: #667; }
  .end { font-size: 22px; padding: 16px 30px; }
  .superbar { position: absolute; top: 84px; left: 50%; transform: translateX(-50%); padding: 10px 26px; border-radius: 12px; background: #4a2a00ee; border: 2px solid #ffb648; color: #ffd27a; font-size: 22px; font-weight: 700; box-shadow: 0 0 24px #ffb64866; z-index: 5; white-space: nowrap; }
</style>
