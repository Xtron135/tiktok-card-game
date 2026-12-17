<script lang="ts">
  import { onMount } from 'svelte';
  import { conn } from './lib/conn.svelte.ts';
  import { ui } from './lib/ui.svelte.ts';
  import TopBar from './lib/TopBar.svelte';
  import Log from './lib/Log.svelte';
  import DeckModal from './lib/DeckModal.svelte';
  import Combat from './screens/Combat.svelte';
  import MapScreen from './screens/MapScreen.svelte';
  import Reward from './screens/Reward.svelte';
  import Shop from './screens/Shop.svelte';
  import Simple from './screens/Simple.svelte';
  import Choice from './screens/Choice.svelte';
  import End from './screens/End.svelte';

  // Landscape stage: designed at 1920x1080, scaled to fit any window / LIVE Studio source size.
  let scale = $state(1);
  const fit = () => { scale = Math.min(window.innerWidth / 1920, window.innerHeight / 1080); };
  onMount(() => {
    fit();
    conn.connect();
  });
  const g = $derived(conn.game);
</script>

<svelte:window onresize={fit} />

<div class="viewport">
  <div class="stage" style:transform="scale({scale})">
    {#if !g}
      <div class="center"><h1>{conn.status === 'offline' ? 'Game runtime not running' : 'Connecting…'}</h1><p class="muted">Start it with run.bat (menu "Play in browser").</p></div>
    {:else}
      <TopBar {g} />
      {#if g.result}<End {g} difficulties={conn.difficulties} />
      {:else if g.phase === 'combat' && g.combat}<Combat {g} />
      {:else if g.phase === 'map'}<MapScreen {g} />
      {:else if g.phase === 'reward' && g.reward}<Reward {g} />
      {:else if g.phase === 'shop' && g.shop}<Shop {g} />
      {:else}<Simple {g} />{/if}
      {#if g.choice}<Choice {g} />{/if}
      {#if ui.showDeck}<DeckModal {g} />{/if}
      {#if ui.showLog && g.phase === 'combat' && !g.result}<Log />{/if}
      {#if ui.error}<div class="toast">{ui.error}</div>{/if}
    {/if}
  </div>
</div>

<style>
  .viewport { position: fixed; inset: 0; display: flex; align-items: center; justify-content: center; overflow: hidden; }
  .stage { position: relative; width: 1920px; height: 1080px; flex: none; transform-origin: center center; background: radial-gradient(ellipse at 50% 40%, #1a2030 0%, #0d0f14 75%); }
  .center { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; }
  .toast { position: absolute; bottom: 360px; left: 50%; transform: translateX(-50%); background: #6f2f2f; border: 2px solid #f08a8a; padding: 12px 24px; border-radius: 10px; font-size: 20px; z-index: 9; }
</style>
