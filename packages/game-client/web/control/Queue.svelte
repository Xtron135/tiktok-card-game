<script lang="ts">
  import { c, cmd } from './ctl.svelte.ts';
  const q = $derived(c.queue);
  let confirmClear = $state(false);
  let ct: ReturnType<typeof setTimeout> | null = null;
  function clear() {
    if (!confirmClear) { confirmClear = true; ct = setTimeout(() => (confirmClear = false), 3000); return; }
    if (ct) clearTimeout(ct);
    confirmClear = false;
    void cmd('queue.clear', {}, 'Queue cleared');
  }
  const secs = (ms: number | null) => (ms === null ? '' : `${Math.ceil(ms / 1000)}s`);
</script>

<section class="card">
  <h2>🎁 Gift actions <span class="muted">({q?.actions.length ?? 0} waiting)</span></h2>
  <div class="row">
    {#if q?.paused}<button class="primary" onclick={() => cmd('actions.resume')}>▶ Resume actions</button>{:else}<button onclick={() => cmd('actions.pause')}>⏸ Pause actions</button>{/if}
    {#if q?.giftsPaused}<button class="primary" onclick={() => cmd('gifts.resume')}>▶ Resume gift intake</button>{:else}<button onclick={() => cmd('gifts.pause')}>⏸ Pause gift intake</button>{/if}
    <button onclick={() => cmd('queue.skipNext')} disabled={!q?.actions.length}>Skip next</button>
    <button class="danger" onclick={clear} disabled={!q?.actions.length}>{confirmClear ? `Sure? Clear ${q?.actions.length}` : 'Clear all'}</button>
    {#if q?.giftBacklog}<span class="muted">{q.giftBacklog} gifts buffered</span>{/if}
  </div>
  {#if q?.current}<div class="item cur">▶ {q.current.label} <small>{q.current.contributors.join(', ')}</small></div>{/if}
  <div class="list">
    {#each q?.actions ?? [] as a (a.id)}
      <div class="item" class:enemy={a.side !== 'helpPlayer'}>
        <span class="lbl">{a.label}</span>
        <small>{a.contributors.join(', ')} · {a.coins} coins · {a.timing}{a.expiresInMs !== null ? ` · expires ${secs(a.expiresInMs)}` : ''}</small>
        <button class="x" title="Cancel this action" onclick={() => cmd('queue.cancel', { id: a.id })}>✕</button>
      </div>
    {:else}<div class="muted">No gift actions waiting.</div>{/each}
  </div>
  {#if q?.buckets.length}
    <h3>Collecting (aggregation)</h3>
    {#each q.buckets as b (b.key)}<div class="item b">{b.ruleName}: {b.totalQty} gifts / {b.totalCoins} coins <small>{b.contributors.map((x) => x.nickname).join(', ')}{b.closesInMs !== null ? ` · closes ${secs(b.closesInMs)}` : ''}</small></div>{/each}
  {/if}
  {#if q?.recentDone.length}
    <h3>Recently done</h3>
    {#each q.recentDone.slice(0, 5) as a (a.id)}<div class="item done">{a.label} <small>{a.status}</small></div>{/each}
  {/if}
</section>

<style>
  .row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-bottom: 10px; }
  .list { max-height: 300px; overflow-y: auto; }
  .item { position: relative; padding: 7px 40px 7px 10px; margin: 5px 0; border-radius: 8px; background: #181c28; border-left: 4px solid #6fd08a; }
  .item.enemy { border-left-color: #f08a8a; } .item.cur { border-left-color: #ffb648; background: #2b2450; } .item.done { opacity: .6; border-left-color: #556; } .item.b { border-left-color: #9b7bff; }
  .item small { display: block; color: #8b93a7; font-size: 12px; } .lbl { font-weight: 600; }
  .x { position: absolute; right: 6px; top: 6px; padding: 2px 8px; font-size: 12px; }
  h3 { font-size: 14px; margin: 12px 0 4px; color: #b8bfd0; }
</style>
