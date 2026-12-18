<script lang="ts">
  import type { CardView } from '../../../runtime/src/view.ts';
  let { card, playable = true, selected = false, compact = false, onclick, footer = '' }:
    { card: CardView; playable?: boolean; selected?: boolean; compact?: boolean; onclick?: (() => void) | undefined; footer?: string } = $props();
  const cost = $derived(card.cost === 'unplayable' ? '–' : String(card.cost));
</script>

<button class="card {card.type} {card.rarity}" class:full={!!card.art} class:off={!playable} class:selected class:compact disabled={!onclick} {onclick} title={card.text}>
  <span class="cost">{cost}</span>
  {#each card.extraCosts as xc (xc.attribute)}<span class="xcost" title="Also costs {xc.amount} {xc.name}">{xc.amount} {xc.name}</span>{/each}
  {#if card.art}<img class="art" src={card.art} alt="" decoding="async" draggable="false" />{/if}
  <span class="name">{card.name}</span>
  <span class="type">{card.type}{card.target === 'singleEnemy' ? ' · target' : card.target === 'allEnemies' ? ' · all' : ''}</span>
  <span class="text">{card.text}</span>
  {#if footer}<span class="footer">{footer}</span>{/if}
</button>

<style>
  .card { position: relative; width: 190px; height: 260px; padding: 34px 12px 12px; display: flex; flex-direction: column; align-items: center; gap: 8px;
    background: var(--panel); border: 3px solid #556; border-radius: 14px; text-align: center; transition: transform .08s; }
  .card:disabled { opacity: 1; cursor: default; }
  .card.compact { width: 160px; height: 220px; }
  .card.attack { border-color: #b65a4a; } .card.skill { border-color: #4a7fb6; } .card.power { border-color: #b69a4a; }
  .card.uncommon { background: #24303c; } .card.rare { background: #3a3324; }
  .card:not(:disabled):hover { transform: translateY(-14px); }
  .card.selected { transform: translateY(-30px); box-shadow: 0 0 0 4px var(--accent); }
  .card.off { filter: grayscale(.8) brightness(.6); }
  .cost { position: absolute; top: -12px; left: -12px; width: 44px; height: 44px; border-radius: 50%; background: #1f4f7a; border: 3px solid #9cc8f0;
    display: flex; align-items: center; justify-content: center; font-size: 22px; font-weight: 800; }
  .xcost { position: absolute; top: -10px; right: -8px; background: #5a3a12; border: 2px solid #f0a040; border-radius: 10px; padding: 1px 8px; font-size: 13px; font-weight: 700; }
  .name { font-size: 20px; font-weight: 700; }
  .type { font-size: 13px; color: var(--muted); text-transform: uppercase; letter-spacing: .05em; }
  .text { font-size: 15px; line-height: 1.3; flex: 1; display: flex; align-items: center; }
  .art { width: 100%; height: 92px; object-fit: cover; border-radius: 8px; flex: none; }
  .card.compact .art { height: 70px; }
  /* Full art: picture fills the card; title bar on top, type ribbon, text box at the bottom keep text readable. */
  .card.full { --edge: #556; padding: 0; gap: 0; justify-content: space-between; overflow: visible; background: #0d0f14; }
  .card.full.attack { --edge: #b65a4a; } .card.full.skill { --edge: #4a7fb6; } .card.full.power { --edge: #b69a4a; }
  .card.full .art { position: absolute; inset: 0; width: 100%; height: 100%; border-radius: 11px; object-fit: cover; z-index: 0; }
  .card.full::after { content: ''; position: absolute; inset: 0; border-radius: 11px; pointer-events: none; z-index: 1;
    box-shadow: inset 0 0 0 2px rgba(0, 0, 0, .55), inset 0 0 18px rgba(0, 0, 0, .55); }
  .card.full .name { position: relative; z-index: 2; align-self: stretch; margin: 0; padding: 7px 10px 6px 30px; font-size: 18px; line-height: 1.15;
    background: linear-gradient(180deg, rgba(10, 12, 20, .92), rgba(10, 12, 20, .72)); border-bottom: 2px solid var(--edge);
    border-radius: 11px 11px 0 0; text-shadow: 0 1px 3px #000; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .card.full .type { position: relative; z-index: 2; margin-top: auto; align-self: center; padding: 2px 10px; font-size: 11px; color: #e8ecf4;
    background: color-mix(in srgb, var(--edge) 80%, #000); border: 1px solid rgba(255, 255, 255, .25); border-radius: 8px 8px 0 0; text-shadow: 0 1px 2px #000; }
  .card.full .text { position: relative; z-index: 2; flex: none; align-self: stretch; justify-content: center; min-height: 34%; padding: 8px 10px 10px;
    font-size: 14px; line-height: 1.25; background: rgba(12, 14, 22, .86); backdrop-filter: blur(3px); border-top: 2px solid var(--edge);
    border-radius: 0 0 11px 11px; text-shadow: 0 1px 2px #000; }
  .card.full.compact .name { font-size: 16px; padding-left: 28px; } .card.full.compact .text { font-size: 13px; }
  .card.full .cost, .card.full .xcost { z-index: 3; }
  .card.full .footer { position: absolute; bottom: -13px; left: 50%; transform: translateX(-50%); z-index: 3; padding: 1px 10px; background: #14171f; border: 2px solid var(--edge); border-radius: 10px; white-space: nowrap; }
  .card.full.rare .name { color: #ffe08a; } .card.full.uncommon .name { color: #bfe3ff; }
  .footer { font-size: 15px; font-weight: 700; color: var(--accent); }
</style>
