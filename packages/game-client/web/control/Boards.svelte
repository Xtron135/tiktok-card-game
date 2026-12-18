<script lang="ts">
  import { c, cmd } from './ctl.svelte.ts';
  let scope = $state<'session' | 'daily' | 'alltime'>('session');
  const b = $derived(c.board(scope));
</script>

<section class="card">
  <h2>🏆 Leaderboard</h2>
  <div class="tabs">
    {#each [['session', 'This LIVE'], ['daily', 'Today'], ['alltime', 'All time']] as [id, label]}
      <button class:on={scope === id} onclick={() => (scope = id as typeof scope)}>{label}</button>
    {/each}
    <span class="spacer"></span>
    {#if scope === 'session'}<button onclick={() => cmd('leaderboard.resetSession', {}, 'Session leaderboard reset')}>Reset</button>{/if}
    {#if scope !== 'session'}<button title="Recalculate from every saved gift ledger" onclick={() => cmd('leaderboard.rebuild', {}, 'Leaderboards rebuilt')}>Rebuild</button>{/if}
  </div>
  {#if b?.warning}<div class="warn">⚠ {b.warning}</div>{/if}
  <div class="muted small">{b?.label} · {b?.viewers ?? 0} gifters · {b?.total ?? 0} coins</div>
  <table>
    <tbody>
      {#each b?.top ?? [] as r (r.userId)}<tr><td>{r.rank}</td><td class="nm">{r.name}</td><td class="co">{r.coins}</td><td class="muted">{r.gifts} gifts</td></tr>
      {:else}<tr><td class="muted">No gifts yet.</td></tr>{/each}
    </tbody>
  </table>
  <p class="muted small">CSV files: userdata\leaderboards\ (alltime.csv, daily\, sessions\). Safe to open in Excel; if a file is open while saving, the app retries.</p>
</section>

<style>
  .tabs { display: flex; gap: 6px; align-items: center; margin-bottom: 8px; } .tabs .on { background: #3a4a7a; border-color: #7c8bd0; } .spacer { flex: 1; }
  table { width: 100%; border-collapse: collapse; margin-top: 6px; } td { padding: 4px 6px; border-bottom: 1px solid #1f2433; }
  .nm { font-weight: 600; } .co { color: #ffd75e; font-weight: 700; text-align: right; }
  .warn { color: #f0c060; font-size: 13px; margin: 4px 0; } .small { font-size: 12px; margin: 6px 0 0; }
</style>
