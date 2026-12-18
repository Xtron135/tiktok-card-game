<script lang="ts">
  import { c, cmd } from './ctl.svelte.ts';
  const s = $derived(c.superAttack);
  let value = $state<number | null>(null);
  const shown = $derived(value ?? s?.threshold ?? 10);
  async function set(n: number) {
    const v = Math.max(1, Math.min(1000, Math.round(n)));
    value = v;
    if (await cmd('superAttack.threshold', { value: v })) value = null;
  }
</script>

<section class="card" class:armed={s?.armed}>
  <h2>⚡ Super Attack</h2>
  {#if s}
    <div class="row">
      <label class="chk"><input type="checkbox" checked={s.enabled} onchange={(e) => cmd('superAttack.enabled', { value: e.currentTarget.checked })} /> Enabled</label>
      <span class="muted">Threshold</span>
      <button onclick={() => set(shown - 1)}>−</button>
      <input class="num" type="number" min="1" max="1000" value={shown} onchange={(e) => set(Number(e.currentTarget.value))} />
      <button onclick={() => set(shown + 1)}>+</button>
      {#each [5, 10, 20, 50] as p}<button class="preset" onclick={() => set(p)}>{p}</button>{/each}
    </div>
    <div class="bar"><i style:width="{Math.min(100, (s.count / Math.max(1, s.threshold)) * 100)}%"></i><span>{s.count} / {s.threshold}{s.armed ? ' · READY: next attack fires all, monsters skip a turn' : ''}</span></div>
    <p class="muted small">Counts waiting gift actions. When the count reaches the threshold (≥), your next attack fires them all and every monster skips its next turn. Bursts this run: {s.bursts}.</p>
  {/if}
</section>

<style>
  .row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .chk { display: flex; align-items: center; gap: 6px; margin-right: 10px; }
  .num { width: 80px; text-align: center; } .preset { padding: 5px 9px; font-size: 13px; }
  .bar { position: relative; height: 28px; margin-top: 12px; border-radius: 8px; background: #10131b; border: 1px solid #3a4258; overflow: hidden; }
  .bar i { position: absolute; inset: 0 auto 0 0; background: #5a3fd0; }
  .bar span { position: relative; padding-left: 10px; line-height: 28px; font-weight: 700; font-size: 14px; }
  .armed { border-color: #ffb648 !important; box-shadow: 0 0 14px #ffb64855; } .armed .bar i { background: #b8700a; }
  .small { font-size: 12px; margin: 8px 0 0; }
</style>
