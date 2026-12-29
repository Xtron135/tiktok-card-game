<script lang="ts">
  import { onMount } from 'svelte';
  import { c, cmd, toast } from './ctl.svelte.ts';
  import TikTok from './TikTok.svelte';
  import Super from './Super.svelte';
  import Queue from './Queue.svelte';
  import Sim from './Sim.svelte';
  import Boards from './Boards.svelte';
  import Overlays from './Overlays.svelte';
  import Rules from './Rules.svelte';
  import GiftTables from './GiftTables.svelte';
  import Look from './Look.svelte';
  import { STUDIO_URL, waitAndGo } from '../lib/switch.ts';
  onMount(() => c.connect());
  async function toStudio() {
    if (!confirm('Stop the game and open the Studio?\n\nThe current run, TikTok connection and gift queue stop (leaderboards are saved). Press Play in the Studio to come back.')) return;
    if (await cmd('app.switch', { to: 'studio' })) await waitAndGo(STUDIO_URL, 'Opening the Studio…');
  }
  const g = $derived(c.game);
  let box: HTMLDivElement | undefined = $state();
  const lines = $derived(c.log.slice(-120));
  $effect(() => { void lines.length; if (box) box.scrollTop = box.scrollHeight; });
  let difficulty = $state('');
  let character = $state('');
  let confirmRun = $state(false);
  async function newRun() {
    if (!confirmRun) { confirmRun = true; setTimeout(() => (confirmRun = false), 3000); return; }
    confirmRun = false;
    const args: Record<string, string> = {};
    if (difficulty) args.difficulty = difficulty;
    if (character) args.character = character;
    await cmd('game.newRun', args, 'New run started');
  }
</script>

<div class="page">
  <header>
    <h1>Control Panel</h1>
    <span class="conn {c.status}">{c.status}</span>
    {#if g}
      <span class="run">{g.player.name} · ❤ {g.player.hp}/{g.player.maxHp} · Act {g.act + 1} Floor {g.floor} · {g.phase}{g.result ? ` (${g.result})` : ''}</span>
    {/if}
    <span class="spacer"></span>
    <select bind:value={character}><option value="">(same hero)</option>{#each c.characters as ch (ch.id)}<option value={ch.id}>{ch.name}</option>{/each}</select>
    <select bind:value={difficulty}><option value="">(same difficulty)</option>{#each c.difficulties as d (d)}<option value={d}>{d}</option>{/each}</select>
    <button class="danger" onclick={newRun}>{confirmRun ? 'Sure? Start new run' : 'New run'}</button>
    <a class="btn" href="/game.html" target="tcg-game">Open game view</a>
    <button onclick={toStudio} title="Stop the game and edit in the Studio">✎ Studio</button>
  </header>
  {#if c.status !== 'online'}<div class="offline">Not connected to the game runtime. Start it with run.bat (menu "Play in browser").</div>{/if}
  <main>
    <div class="col"><TikTok /><Super /><Queue /></div>
    <div class="col"><Rules /><GiftTables /><Sim /><Boards /></div>
    <div class="col">
      <section class="card logc"><h2>Log</h2><div class="log" bind:this={box}>{#each lines as l (l.seq)}<div class="l {l.kind}">{l.text}</div>{/each}</div></section>
      <Look />
      <Overlays />
    </div>
  </main>
  {#if toast.text}<div class="toast" class:err={toast.error}>{toast.text}</div>{/if}
</div>

<style>
  .page { min-height: 100%; padding: 14px 18px 40px; }
  header { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 12px; }
  h1 { font-size: 22px; margin: 0; } .run { color: #c9cfdd; } .spacer { flex: 1; }
  .conn { font-size: 12px; padding: 3px 8px; border-radius: 6px; } .conn.online { background: #24402c; } .conn.offline, .conn.connecting { background: #6f2f2f; }
  .btn { color: inherit; text-decoration: none; background: #2a3142; border: 1px solid #4a5570; border-radius: 8px; padding: 7px 12px; }
  .offline { background: #6f2f2f; padding: 10px 14px; border-radius: 8px; margin-bottom: 12px; }
  main { display: grid; grid-template-columns: minmax(380px, 1fr) minmax(380px, 1fr) minmax(380px, 1fr); gap: 14px; align-items: start; }
  .col { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
  :global(.card) { background: #141824; border: 1px solid #2a3142; border-radius: 12px; padding: 14px 16px; }
  :global(.card h2) { font-size: 17px; margin: 0 0 10px; }
  .log { height: 360px; overflow-y: auto; font-size: 13px; background: #0d0f14; border-radius: 8px; padding: 6px 8px; }
  .l { padding: 1px 0; color: #b8bfd0; } .l.damage { color: #f0a090; } .l.system { color: #8fc0f0; } .l.warning { color: #f0c060; } .l.gift, .l.action, .l.super { color: #c9a8f0; }
  .toast { position: fixed; bottom: 18px; left: 50%; transform: translateX(-50%); background: #24402c; border: 1px solid #4fae66; padding: 10px 18px; border-radius: 10px; max-width: 80vw; }
  .toast.err { background: #6f2f2f; border-color: #ae4f4f; }
  @media (max-width: 1250px) { main { grid-template-columns: 1fr 1fr; } }
</style>
