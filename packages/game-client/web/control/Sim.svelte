<script lang="ts">
  import { c, cmd } from './ctl.svelte.ts';
  import type { SimGift } from '../lib/conn.svelte.ts';
  const h = $derived(c.health);
  const routes = $derived(new Map((c.rules?.routes ?? []).map((x) => [x.gift, x.rules])));
  let viewerId = $state('7001');
  let customName = $state('');
  let qty = $state(1);
  let streak = $state(10);
  let cgName = $state('Custom gift');
  let cgCoins = $state(100);

  function viewer() {
    if (customName.trim()) {
      const name = customName.trim().slice(0, 40);
      return { id: `sim-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, nickname: name };
    }
    const v = h?.viewers.find((x) => x.id === viewerId) ?? h?.viewers[0];
    return v ? { id: v.id, nickname: v.nickname, ...(v.uniqueId ? { uniqueId: v.uniqueId } : {}) } : { id: '7001', nickname: 'Oreo' };
  }
  const send = (g: SimGift) => cmd('sim.gift', { viewer: viewer(), gift: g, qty: Math.max(1, Math.min(1000, qty)) });
  const sendStreak = (g: SimGift) => cmd('sim.streak', { viewer: viewer(), gift: { ...g, streakable: true }, count: Math.max(1, Math.min(200, streak)), gapMs: 200 });
  const custom = (): SimGift => ({ id: `g-custom-${cgCoins}`, name: cgName.trim() || 'Custom gift', coinValue: Math.max(1, Math.min(100000, cgCoins)) });
</script>

<section class="card">
  <h2>🧪 Gift simulator</h2>
  <div class="row">
    <label>Viewer
      <select bind:value={viewerId} disabled={!!customName.trim()}>{#each h?.viewers ?? [] as v (v.id)}<option value={v.id}>{v.nickname}</option>{/each}</select>
    </label>
    <label>or custom name<input bind:value={customName} placeholder="e.g. Dina" /></label>
    <label>Qty<input class="n" type="number" min="1" max="1000" bind:value={qty} /></label>
    <label>Streak<input class="n" type="number" min="1" max="200" bind:value={streak} /></label>
  </div>
  <div class="gifts">
    {#each h?.gifts ?? [] as g (g.id)}
      <div class="g">
        <button onclick={() => send(g)} title={`Send ${qty}× ${g.name}\n→ ${(routes.get(g.name) ?? []).join('\n→ ') || 'no rule (leaderboard only)'}`}>{g.name}<small>{g.coinValue} 🪙</small>{#each (routes.get(g.name) ?? ['no rule']) as r, i (i)}<em>→ {r.replace(/ \(if the combo.*$/, '')}</em>{/each}</button>
        {#if g.streakable}<button class="st" onclick={() => sendStreak(g)} title="Streak of {streak} (combo)">×{streak}</button>{/if}
      </div>
    {/each}
  </div>
  <div class="row">
    <label>Custom gift<input bind:value={cgName} /></label>
    <label>Coins<input class="n" type="number" min="1" max="100000" bind:value={cgCoins} /></label>
    <button onclick={() => send(custom())}>Send custom</button>
  </div>
  {#if c.rules}<p class="muted small">Custom / other gifts → {c.rules.otherGifts}</p>{/if}
  <p class="muted small">Simulated gifts run through the same pipeline as real ones. They count on the "This LIVE" leaderboard only, never in the saved daily / all-time CSVs.</p>
</section>

<style>
  .row { display: flex; gap: 10px; flex-wrap: wrap; align-items: flex-end; margin: 6px 0; }
  label { display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: #b8bfd0; }
  .n { width: 80px; }
  .gifts { display: flex; flex-wrap: wrap; gap: 8px; margin: 10px 0; }
  .g { display: flex; } .g button { display: flex; flex-direction: column; align-items: center; min-width: 96px; }
  .g button small { color: #ffd75e; font-size: 12px; }
  .g button em { font-style: normal; font-size: 10.5px; color: #9fb0d0; max-width: 190px; white-space: normal; line-height: 1.2; margin-top: 3px; }
  .g .st { min-width: 0; border-left: none; border-radius: 0 8px 8px 0; justify-content: center; } .g:has(.st) button:first-child { border-radius: 8px 0 0 8px; }
  .small { font-size: 12px; margin: 6px 0 0; }
</style>
