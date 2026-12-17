<script lang="ts">
  import type { GameView } from '../../../runtime/src/view.ts';
  import { conn } from '../lib/conn.svelte.ts';
  import { ui } from '../lib/ui.svelte.ts';
  import { untrack } from 'svelte';
  let { g, difficulties }: { g: GameView; difficulties: string[] } = $props();
  let diff = $state(untrack(() => g.difficulty));
</script>

<div class="screen">
  <h1 class:win={g.result === 'victory'}>{g.result === 'victory' ? 'VICTORY!' : 'DEFEAT'}</h1>
  <table>
    <tbody>
      <tr><td>Floor reached</td><td>{g.floor}</td></tr>
      <tr><td>Monsters killed</td><td>{g.stats.monstersKilled}</td></tr>
      <tr><td>Damage dealt</td><td>{g.stats.damageDealt}</td></tr>
      <tr><td>Damage taken</td><td>{g.stats.damageTaken}</td></tr>
      <tr><td>Cards played</td><td>{g.stats.cardsPlayed}</td></tr>
      <tr><td>Gold earned</td><td>{g.stats.goldEarned}</td></tr>
    </tbody>
  </table>
  <div class="row">
    <select bind:value={diff}>{#each difficulties as d}<option value={d}>{d}</option>{/each}</select>
    <button class="primary" disabled={ui.busy} onclick={() => ui.run(conn.command('game.newRun', { difficulty: diff }))}>New run</button>
  </div>
</div>

<style>
  .screen { position: absolute; inset: 70px 0 0 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 26px; }
  h1 { font-size: 80px; color: #f08a8a; } h1.win { color: #ffd75e; }
  table { font-size: 22px; border-spacing: 30px 8px; }
  td:last-child { font-weight: 700; text-align: right; }
  .row { display: flex; gap: 12px; }
  select { font: inherit; font-size: 20px; background: #2a3142; color: inherit; border: 1px solid #4a5570; border-radius: 8px; padding: 8px; }
</style>
