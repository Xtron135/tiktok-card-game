<script lang="ts">
  import type { Connection } from '../lib/conn.svelte.ts';
  import { preview } from './live.svelte.ts';
  import type { QueueView } from '../lib/conn.svelte.ts';
  let { c, max = 7 }: { c: Connection; max?: number } = $props();
  const SAMPLE = { paused: false, current: { label: 'Oreo: 12 damage', contributors: ['Oreo'] },
    actions: [{ id: 's1', label: '+20 damage on next attack', contributors: ['Budi'], timing: 'nextPlayerAttack', side: 'helpPlayer' }, { id: 's2', label: 'Heal 10', contributors: ['Cici', 'Dina'], timing: 'immediate', side: 'helpPlayer' }],
    buckets: [] } as unknown as QueueView;
  const q = $derived(preview && !(c.queue?.actions.length || c.queue?.current) ? SAMPLE : c.queue);
  const timing: Record<string, string> = { immediate: 'now', nextPlayerAttack: 'next attack', nextPlayerTurn: 'next turn', nextMonsterAttack: 'monster attack', nextMonsterTurn: 'monster turn', nextCombat: 'next fight', nextEncounter: 'next fight' };
  const label = (t: string) => timing[t] ?? t;
</script>

<div class="ov-panel q">
  <div class="ov-title">🎁 Gift Queue {#if q?.actions.length}<span class="n">{q.actions.length}</span>{/if}</div>
  {#if q?.paused}<div class="paused">⏸ Paused by host</div>{/if}
  {#if q?.current}<div class="row cur"><b>▶ {q.current.label}</b><small>{q.current.contributors.join(', ')}</small></div>{/if}
  {#each (q?.actions ?? []).slice(0, max) as a (a.id)}
    <div class="row" class:enemy={a.side !== 'helpPlayer'}>
      <b>{a.label}</b>
      <small>{a.contributors.slice(0, 3).join(', ')}{a.contributors.length > 3 ? ` +${a.contributors.length - 3}` : ''}</small>
      <span class="t">{label(a.timing)}</span>
    </div>
  {:else}
    {#if !q?.current}<div class="empty">Send a gift to help the hero!</div>{/if}
  {/each}
  {#if q && q.actions.length > max}<div class="more">+{q.actions.length - max} more</div>{/if}
  {#each (q?.buckets ?? []).filter((b) => b.closesInMs !== null).slice(0, 2) as b (b.key)}
    <div class="bucket">⏳ {b.ruleName}: {b.totalQty} collecting…</div>
  {/each}
</div>

<style>
  .q { width: 100%; height: 100%; overflow: hidden; }
  .n { display: inline-block; min-width: 34px; padding: 0 8px; margin-left: 6px; border-radius: 17px; background: var(--ov-accent); color: #fff; font-size: 20px; text-align: center; }
  .row { position: relative; padding: 10px 12px; margin: 8px 0; border-radius: calc(var(--ov-radius) * .6); background: var(--ov-row); border-left: 6px solid #6fd08a; font-size: 22px; }
  .row.enemy { border-left-color: #f08a8a; }
  .row.cur { background: color-mix(in srgb, var(--ov-row) 60%, var(--ov-accent)); border-left-color: #ffb648; }
  .row b { display: block; padding-right: 110px; } .row small { color: color-mix(in srgb, var(--ov-text) 70%, #888); font-size: 17px; }
  .t { position: absolute; right: 10px; top: 10px; font-size: 14px; padding: 2px 8px; border-radius: 6px; background: #343c55; color: #d9dcea; }
  .empty, .more, .bucket { color: color-mix(in srgb, var(--ov-text) 70%, #888); font-size: 18px; margin-top: 8px; } .paused { color: #ffd27a; font-size: 20px; font-weight: 700; }
</style>
