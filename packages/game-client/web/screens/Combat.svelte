<script lang="ts">
  import type { GameView, MonsterView } from '../../../runtime/src/view.ts';
  import Card from '../lib/Card.svelte';
  import HpBar from '../lib/HpBar.svelte';
  import Statuses from '../lib/Statuses.svelte';
  import { conn } from '../lib/conn.svelte.ts';
  import { ui } from '../lib/ui.svelte.ts';
  import { fx, fxEl } from '../lib/fx.svelte.ts';
  import { look } from '../lib/look.svelte.ts';
  import { fly, scale } from 'svelte/transition';
  import { cubicOut } from 'svelte/easing';

  let { g }: { g: GameView } = $props();
  const c = $derived(g.combat!);
  const selCard = $derived(ui.selectedCard === null ? null : c.hand.find((h) => h.uid === ui.selectedCard) ?? null);
  const selPotion = $derived(ui.selectedPotion === null ? null : g.player.potions[ui.selectedPotion] ?? null);
  const targeting = $derived(selCard !== null || selPotion !== null);
  const validTargets = $derived(new Set(selCard ? selCard.targets : selPotion ? selPotion.targets : []));

  // Monsters that just died stay on screen for their death animation.
  let fading = $state<Set<number>>(new Set());
  let wasAlive = new Map<number, boolean>();
  $effect(() => {
    const ms = c.monsters;
    const next = new Map<number, boolean>();
    for (const m of ms) {
      if (wasAlive.get(m.uid) === true && !m.alive && look.motion) {
        fading = new Set([...fading, m.uid]);
        const uid = m.uid;
        setTimeout(() => { const f = new Set(fading); f.delete(uid); fading = f; }, 900);
      }
      next.set(m.uid, m.alive);
    }
    wasAlive = next;
  });
  const shownMonsters = $derived(c.monsters.filter((m) => m.alive || fading.has(m.uid)));
  const d = (ms: number) => (look.motion ? ms : 0);
  /** Leaving cards can't be clicked while they fly away. */
  function leave(node: Element, p: Parameters<typeof fly>[1]) { (node as HTMLElement).style.pointerEvents = 'none'; return fly(node, p); }
  const locked = $derived(ui.busy || fx.holding);
  /** Gift damage waiting for the next attack. Live from the queue (not the held FX snapshot), so it goes away once used. */
  const pendingDmg = $derived(conn.queue?.pendingDamage ?? 0);

  const ICON: Record<string, string> = { attack: '⚔', defend: '🛡', buff: '▲', debuff: '☠', attackDefend: '⚔🛡', attackDebuff: '⚔☠', special: '✦', unknown: '?' };

  async function playCard(uid: number) {
    if (fx.holding) return;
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
    else if (e.key === 'e' || e.key === 'E') { if (c.canEndTurn && !locked) void endTurn(); }
    else if (/^[1-9]$/.test(e.key)) { const card = c.hand[Number(e.key) - 1]; if (card) void playCard(card.uid); }
  }
</script>

<svelte:window onkeydown={onKey} oncontextmenu={(e) => { if (targeting) { e.preventDefault(); ui.clearSelection(); } }} />

<div class="combat">
  <div class="field">
    <div class="player" use:fxEl={'player'}>
      {#if pendingDmg > 0}
        <div class="pending" out:fly={{ y: -30, duration: d(250) }}>{#key pendingDmg}<div class="ptext">+{pendingDmg} Damage Next Turn</div>{/key}</div>
      {/if}
      <div class="figure hero" class:pic={!!g.player.art}>{#if g.player.art}<img src={g.player.art} alt={g.player.name} draggable="false" />{:else}{g.player.name}{/if}</div>
      <HpBar hp={g.player.hp} maxHp={g.player.maxHp} block={g.player.block} />
      <Statuses list={g.player.statuses} />
      {#if c.nextPlayerAttack && (c.nextPlayerAttack.multiply !== 1 || c.nextPlayerAttack.execute)}
        <div class="mod">Next attack:{c.nextPlayerAttack.multiply !== 1 ? ` ×${c.nextPlayerAttack.multiply}` : ''}{c.nextPlayerAttack.execute ? ' EXECUTE' : ''}</div>
      {/if}
    </div>

    <div class="monsters">
      {#each shownMonsters as m (m.uid)}
        <button class="monster" class:dead={!m.alive} use:fxEl={'m' + m.uid} in:scale={{ duration: d(350), start: 0.6, easing: cubicOut }} class:target={targeting && validTargets.has(m.uid)} class:dim={targeting && !validTargets.has(m.uid)}
          class:boss={m.category === 'boss'} class:elite={m.category === 'elite'} onclick={() => clickMonster(m)} disabled={!targeting}>
          <div class="intent" title={m.intent?.text ?? ''}>
            {#if m.intent}{#key `${m.intent.id}:${m.intent.damage}:${m.intent.hits}`}<div class="ipop">
              <span class="icon {m.intent.kind}">{ICON[m.intent.kind]}</span>
              {#if m.intent.damage !== null}<span class="dmg">{m.intent.damage}{m.intent.hits > 1 ? `×${m.intent.hits}` : ''}</span>{/if}
              <div class="itext">{m.intent.text}</div>
            </div>{/key}{/if}
          </div>
          <div class="figure idle" class:pic={!!m.art} style:animation-delay="{(m.uid % 5) * -0.7}s">{#if m.art}<img src={m.art} alt={m.name} draggable="false" />{:else}{m.name}{/if}</div>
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
      {#key g.player.energy}<div class="energy" class:zero={g.player.energy === 0} title="Energy">{g.player.energy}/{g.player.maxEnergy}</div>{/key}
      <div class="pile">Draw {c.drawCount}</div>
    </div>
    <div class="hand" class:armed={!!conn.superAttack?.armed} use:fxEl={'hand'}>
      {#each c.hand as card, i (card.uid)}
        <div class="slot" style:--i={i - (c.hand.length - 1) / 2}
          in:fly={{ x: -700, y: 60, duration: d(320), delay: d(i * 70), easing: cubicOut }}
          out:leave={{ y: -160, duration: d(200), opacity: 0 }}>
          <Card {card} playable={card.playable} selected={ui.selectedCard === card.uid} onclick={card.playable ? () => playCard(card.uid) : undefined} />
          <span class="key">{i + 1}</span>
        </div>
      {/each}
    </div>
    <div class="right">
      <button class="primary end" disabled={!c.canEndTurn || locked} onclick={endTurn}>{fx.holding ? 'Wait…' : 'End turn (E)'}</button>
      <div class="pile">Discard {c.discardCount} · Exhaust {c.exhaustCount}</div>
      <div class="muted">Turn {c.turn}</div>
    </div>
  </div>
</div>

<style>
  .combat { position: absolute; inset: 70px 0 0 0; display: flex; flex-direction: column; }
  .field { flex: 1; display: flex; align-items: center; justify-content: space-between; padding: 40px 120px 0 440px; }
  .player, .monster { display: flex; flex-direction: column; align-items: center; gap: 10px; }
  .figure { width: 220px; height: 220px; border-radius: 18px; background: var(--panel); border: 3px solid var(--border); display: flex; align-items: center; justify-content: center;
    font-size: 22px; font-weight: 700; text-align: center; padding: 10px; }
  .player { position: relative; }
  .pending { position: absolute; bottom: calc(100% + 16px); left: 50%; translate: -50% 0; white-space: nowrap; pointer-events: none; z-index: 4; }
  .ptext { padding: 8px 20px; border-radius: 12px; background: #2a1208ee; border: 2px solid #ff9a4a; color: #ffc27a; font-size: 28px; font-weight: 900; text-shadow: 0 2px 6px #000; box-shadow: 0 0 20px #ff9a4a66; }
  :global(html[data-motion='on']) .ptext { animation: ppop .35s ease-out; }
  @keyframes ppop { 0% { transform: scale(.6); opacity: 0; } 60% { transform: scale(1.12); opacity: 1; } 100% { transform: none; } }
  .hero { background: #1d2a22; border-color: #3f7a52; }
  .monsters { display: flex; gap: 40px; align-items: flex-end; }
  .monster { background: none; border: 3px solid transparent; border-radius: 18px; padding: 10px; }
  .monster:disabled { opacity: 1; cursor: default; }
  .figure.pic { background: transparent; border-color: transparent; overflow: hidden; }
  .figure.pic img { width: 100%; height: 100%; object-fit: contain; }
  .monster.boss .figure { width: 300px; height: 300px; border-color: #a33; background: #2a1717; }
  .monster.elite .figure { border-color: #c98a2b; }
  .monster.target { border-color: var(--accent); cursor: crosshair; }
  .monster.target:hover { background: var(--accent-soft); }
  .monster.dead { pointer-events: none; animation: death .9s ease-in forwards; }
  @keyframes death { 0% { filter: brightness(3); } 30% { filter: grayscale(1) brightness(.8); opacity: 1; transform: none; } 100% { filter: grayscale(1) brightness(.3); opacity: 0; transform: translateY(40px) scale(.85); } }
  :global(html[data-motion='on']) .figure.idle { animation: breathe 3.2s ease-in-out infinite; }
  @keyframes breathe { 0%, 100% { transform: none; } 50% { transform: translateY(-5px) scale(1.012); } }
  :global(html[data-motion='on']) .ipop { animation: ipop .3s ease-out; }
  .ipop { display: flex; flex-direction: column; align-items: center; }
  @keyframes ipop { from { transform: scale(.4); opacity: 0; } to { transform: none; opacity: 1; } }
  :global(html[data-motion='on']) .icon.attack, :global(html[data-motion='on']) .icon.attackDefend, :global(html[data-motion='on']) .icon.attackDebuff { animation: bob 1.4s ease-in-out infinite; }
  @keyframes bob { 0%, 100% { transform: none; } 50% { transform: translateY(-4px); } }
  .monster.dim { opacity: .5; }
  .intent { min-height: 74px; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; }
  .icon { font-size: 30px; } .icon.attack, .icon.attackDefend, .icon.attackDebuff { color: #ff6b5b; }
  .dmg { font-size: 26px; font-weight: 800; color: #ff8a7a; }
  .itext { font-size: 13px; color: var(--muted); max-width: 240px; }
  .mod { color: var(--accent); font-weight: 700; }
  .banner { position: absolute; top: 20px; left: 50%; transform: translateX(-50%); background: #5a4a12; border: 2px solid var(--accent); padding: 8px 20px; border-radius: 10px; font-weight: 700; }
  .hint { position: absolute; top: 60px; left: 50%; transform: translateX(-50%); color: var(--accent); font-size: 18px; }
  .bottom { height: 340px; display: flex; align-items: flex-end; padding: 0 40px 24px; gap: 20px; }
  .left, .right { width: 260px; display: flex; flex-direction: column; align-items: center; gap: 12px; padding-bottom: 20px; }
  .energy { width: 110px; height: 110px; border-radius: 50%; background: radial-gradient(circle at 40% 35%, #a8741c, #5a3a0c); border: 4px solid #f0c05e; display: flex; align-items: center; justify-content: center; font-size: 34px; font-weight: 800; box-shadow: 0 0 20px #f0c05e55; }
  .energy.zero { filter: grayscale(.7) brightness(.7); box-shadow: none; }
  :global(html[data-motion='on']) .energy { animation: epulse .35s ease-out; }
  @keyframes epulse { from { transform: scale(1.18); } to { transform: none; } }
  .pile { color: var(--muted); font-size: 16px; }
  .hand { flex: 1; display: flex; justify-content: center; align-items: flex-end; gap: 6px; min-width: 0; }
  .slot { position: relative; margin: 0 -10px; }
  .key { position: absolute; bottom: -20px; left: 50%; transform: translateX(-50%); font-size: 12px; color: #667; }
  .end { font-size: 22px; padding: 16px 30px; }
  .superbar { position: absolute; top: 84px; left: 50%; transform: translateX(-50%); padding: 10px 26px; border-radius: 12px; background: #4a2a00ee; border: 2px solid #ffb648; color: #ffd27a; font-size: 22px; font-weight: 700; box-shadow: 0 0 24px #ffb64866; z-index: 5; white-space: nowrap; }
  :global(html[data-motion='on']) .superbar { animation: sglow 1.1s ease-in-out infinite alternate; }
  @keyframes sglow { from { box-shadow: 0 0 14px #ffb64855; } to { box-shadow: 0 0 40px #ffb648cc; } }
  .hand.armed :global(.card.attack:not(.off)) { box-shadow: 0 0 0 3px #ffb648, 0 0 26px #ffb648aa; }
</style>
