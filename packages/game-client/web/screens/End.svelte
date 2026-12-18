<script lang="ts">
  import type { GameView } from '../../../runtime/src/view.ts';
  import NewRun from '../lib/NewRun.svelte';
  let { g }: { g: GameView } = $props();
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
  <NewRun current={g.player.characterId} difficulty={g.difficulty} />
</div>

<style>
  .screen { position: absolute; inset: 70px 0 0 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 26px; }
  h1 { font-size: 80px; color: #f08a8a; } h1.win { color: var(--accent); }
  table { font-size: 22px; border-spacing: 30px 8px; }
  td:last-child { font-weight: 700; text-align: right; }
</style>
