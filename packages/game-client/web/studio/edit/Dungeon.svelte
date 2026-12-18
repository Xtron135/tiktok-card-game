<script lang="ts">
  import Issues from './Issues.svelte';
  import Json from './Json.svelte';
  import MapPreview from './MapPreview.svelte';
  import { ROOMS, uniqueId } from './schema.ts';
  import type { ProjectContent } from './content.svelte.ts';
  let { pc }: { pc: ProjectContent } = $props();
  const F = 'dungeon';
  const d = $derived(pc.files[F] as any);
  let actIdx = $state(0);
  const act = $derived(d?.acts?.[actIdx] ?? null);
  const TIERS = ['easy', 'normal', 'hard', 'elite', 'boss'] as const;
  function setD(patch: Record<string, unknown>) { pc.files[F] = { ...d, ...patch }; pc.touch(F); }
  function setAct(patch: Record<string, unknown>) { const acts = [...d.acts]; const n = { ...acts[actIdx], ...patch }; for (const [k, v] of Object.entries(patch)) if (v === undefined) delete n[k]; acts[actIdx] = n; setD({ acts }); }
  function setMap(patch: Record<string, unknown>) { setAct({ map: { ...act.map, ...patch } }); }
  function setBand(i: number, patch: Record<string, unknown>) { const a = [...act.map.roomWeights]; a[i] = { ...a[i], ...patch }; setMap({ roomWeights: a }); }
  function setWeight(i: number, room: string, v: string) { const w = { ...act.map.roomWeights[i].weights }; if (v === '' || Number(v) === 0) delete w[room]; else w[room] = Number(v); setBand(i, { weights: w }); }
  function toggle(list: string[] | undefined, id: string, on: boolean) { const cur = list ?? []; return on ? [...new Set([...cur, id])] : cur.filter((x) => x !== id); }
  function addAct() {
    const base = structuredClone($state.snapshot(d.acts[d.acts.length - 1]));
    setD({ acts: [...d.acts, { ...base, id: uniqueId(`act_${d.acts.length + 1}`, d.acts.map((a: any) => a.id)), name: `Act ${d.acts.length + 1}` }] }); actIdx = d.acts.length - 1;
  }
  function setDiff(i: number, patch: Record<string, unknown>) { const a = [...d.difficulties]; a[i] = { ...a[i], ...patch }; setD({ difficulties: a }); }
  const encs = $derived(pc.list('encounters'));
  let allTiers = $state(false);
  const rw = $derived(d?.rewards ?? {});
  function setRw(patch: Record<string, unknown>) { const n = { ...rw, ...patch }; for (const [k, v] of Object.entries(patch)) if (v === undefined) delete n[k]; setD({ rewards: n }); }
</script>

<Issues {pc} file={F} />
{#if d}
<div class="cols">
  <div class="left">
    <div class="tabs">
      {#each d.acts as a, i (i)}<button class:on={i === actIdx} onclick={() => (actIdx = i)}>Act {i + 1}: {a.name}</button>{/each}
      <button onclick={addAct}>+ Add act</button>
    </div>
    {#if act}
      <div class="grid">
        <label>Act name<input value={act.name} oninput={(e) => setAct({ name: e.currentTarget.value })} /></label>
        <label>Id<input value={act.id} disabled /></label>
        <label>Shop<select value={act.shop ?? ''} onchange={(e) => setAct({ shop: e.currentTarget.value || undefined })}><option value="">(none)</option>{#each pc.list('shops') as s (s.id)}<option value={s.id}>{s.id}</option>{/each}</select></label>
        {#if d.acts.length > 1}<button class="x" onclick={() => { setD({ acts: d.acts.filter((_: unknown, n: number) => n !== actIdx) }); actIdx = 0; }}>✕ Remove this act</button>{/if}
      </div>
      {#if act.map.kind === 'generated'}
        <h3>Map</h3>
        <div class="grid">
          <label>Floors (rows)<input class="n" type="number" min="3" max="30" value={act.map.rows} onchange={(e) => setMap({ rows: Number(e.currentTarget.value) })} /></label>
          <label>Width (columns)<input class="n" type="number" min="1" max="9" value={act.map.columns} onchange={(e) => setMap({ columns: Number(e.currentTarget.value) })} /></label>
          <label>Paths<input class="n" type="number" min="1" max="8" value={act.map.paths} onchange={(e) => setMap({ paths: Number(e.currentTarget.value) })} /></label>
          <label>Easy summons first<input class="n" type="number" min="0" value={act.easyFirstN ?? 3} onchange={(e) => setAct({ easyFirstN: Number(e.currentTarget.value) })} /></label>
          <label>Hard summons from floor<input class="n" type="number" min="0" value={act.hardFromRow ?? ''} onchange={(e) => setAct({ hardFromRow: e.currentTarget.value === '' ? undefined : Number(e.currentTarget.value) })} /></label>
        </div>
        <table>
          <thead><tr><th>Floors</th>{#each ROOMS.filter((r) => r !== 'boss') as r (r)}<th>{r}</th>{/each}<th></th></tr></thead>
          <tbody>
            {#each act.map.roomWeights as b, i (i)}
              <tr>
                <td><input class="s" type="number" min="0" value={b.fromRow} onchange={(e) => setBand(i, { fromRow: Number(e.currentTarget.value) })} />–<input class="s" type="number" min="0" value={b.toRow} onchange={(e) => setBand(i, { toRow: Number(e.currentTarget.value) })} /></td>
                {#each ROOMS.filter((r) => r !== 'boss') as r (r)}<td><input class="s" type="number" min="0" value={b.weights[r] ?? ''} onchange={(e) => setWeight(i, r, e.currentTarget.value)} /></td>{/each}
                <td>{#if act.map.roomWeights.length > 1}<button class="x" onclick={() => setMap({ roomWeights: act.map.roomWeights.filter((_: unknown, n: number) => n !== i) })}>✕</button>{/if}</td>
              </tr>
            {/each}
          </tbody>
        </table>
        <button onclick={() => setMap({ roomWeights: [...act.map.roomWeights, { fromRow: 0, toRow: act.map.rows - 1, weights: { monster: 50, event: 25, rest: 10, shop: 8, elite: 7 } }] })}>+ Add floor band</button>
        <p class="muted">Numbers are chances (weights) for each room type on those floors. Floor 0 is always fights; the boss is above the top floor.</p>
        <div class="row"><span class="lbl">Fixed floors:</span>
          {#each act.map.fixedRows ?? [] as f, i (i)}
            <span class="chip">floor <input class="s" type="number" min="0" value={f.row} onchange={(e) => { const a = [...act.map.fixedRows]; a[i] = { ...f, row: Number(e.currentTarget.value) }; setMap({ fixedRows: a }); }} />
              = <select value={f.room} onchange={(e) => { const a = [...act.map.fixedRows]; a[i] = { ...f, room: e.currentTarget.value }; setMap({ fixedRows: a }); }}>{#each ROOMS as r (r)}<option value={r}>{r}</option>{/each}</select>
              <button class="x" onclick={() => setMap({ fixedRows: act.map.fixedRows.filter((_: unknown, n: number) => n !== i) })}>✕</button></span>
          {/each}
          <button onclick={() => setMap({ fixedRows: [...(act.map.fixedRows ?? []), { row: act.map.rows - 1, room: 'rest' }] })}>+ fixed floor</button>
        </div>
        <div class="row">
          <label>Elite from floor<input class="s" type="number" min="0" value={act.map.rules?.eliteMinRow ?? 0} onchange={(e) => setMap({ rules: { ...act.map.rules, eliteMinRow: Number(e.currentTarget.value) } })} /></label>
          <label>Shop from floor<input class="s" type="number" min="0" value={act.map.rules?.shopMinRow ?? 0} onchange={(e) => setMap({ rules: { ...act.map.rules, shopMinRow: Number(e.currentTarget.value) } })} /></label>
          <label>Rest from floor<input class="s" type="number" min="0" value={act.map.rules?.restMinRow ?? 0} onchange={(e) => setMap({ rules: { ...act.map.rules, restMinRow: Number(e.currentTarget.value) } })} /></label>
          <span class="lbl">Never twice in a row:</span>
          {#each ['elite', 'shop', 'rest', 'event', 'treasure'] as r (r)}<label class="chk"><input type="checkbox" checked={(act.map.rules?.noConsecutive ?? []).includes(r)} onchange={(e) => setMap({ rules: { ...act.map.rules, noConsecutive: toggle(act.map.rules?.noConsecutive, r, e.currentTarget.checked) } })} />{r}</label>{/each}
        </div>
      {:else}
        <p class="muted">This act uses a hand-made (fixed) map.</p>
        <Json value={act.map} onchange={(v) => setAct({ map: v })} label="Edit fixed map (JSON)" />
      {/if}

      <h3>Summons in this act</h3>
      {#each TIERS as t (t)}
        <div class="row"><span class="tier">{t}</span>
          {#each encs.filter((e) => allTiers || e.tier === t || (act.encounterPools?.[t] ?? []).includes(e.id)) as e (e.id)}
            <label class="chk" class:other={e.tier !== t}><input type="checkbox" checked={(act.encounterPools?.[t] ?? []).includes(e.id)} onchange={(ev) => setAct({ encounterPools: { ...act.encounterPools, [t]: toggle(act.encounterPools?.[t], e.id, ev.currentTarget.checked) } })} />{e.name ?? e.id}</label>
          {/each}
        </div>
      {/each}
      <label class="chk"><input type="checkbox" bind:checked={allTiers} /> Also show summons made for other tiers (dimmed)</label>
      <h3>Events in this act</h3>
      <div class="row">{#each pc.list('events') as e (e.id)}<label class="chk"><input type="checkbox" checked={(act.eventPool ?? []).includes(e.id)} onchange={(ev) => setAct({ eventPool: toggle(act.eventPool, e.id, ev.currentTarget.checked) })} />{e.title}</label>{/each}</div>
    {/if}

    <h3>Difficulties</h3>
    <table>
      <thead><tr><th>Name</th><th>Id</th><th>Monster HP %</th><th>Monster damage %</th><th>Start gold ±</th><th>Heal after boss %</th><th></th></tr></thead>
      <tbody>
        {#each d.difficulties ?? [] as df, i (i)}
          <tr>
            <td><input value={df.name} oninput={(e) => setDiff(i, { name: e.currentTarget.value })} /></td>
            <td><input class="m" value={df.id} onchange={(e) => setDiff(i, { id: e.currentTarget.value.trim() })} /></td>
            <td><input class="s" type="number" min="10" max="1000" value={df.monsterHpPercent ?? 100} onchange={(e) => setDiff(i, { monsterHpPercent: Number(e.currentTarget.value) })} /></td>
            <td><input class="s" type="number" min="10" max="1000" value={df.monsterDamagePercent ?? 100} onchange={(e) => setDiff(i, { monsterDamagePercent: Number(e.currentTarget.value) })} /></td>
            <td><input class="s" type="number" value={df.startingGoldDelta ?? 0} onchange={(e) => setDiff(i, { startingGoldDelta: Number(e.currentTarget.value) })} /></td>
            <td><input class="s" type="number" min="0" max="100" value={df.healAfterBossPercent ?? 100} onchange={(e) => setDiff(i, { healAfterBossPercent: Number(e.currentTarget.value) })} /></td>
            <td>{#if d.difficulties.length > 1}<button class="x" onclick={() => setD({ difficulties: d.difficulties.filter((_: unknown, n: number) => n !== i) })}>✕</button>{/if}</td>
          </tr>
        {/each}
      </tbody>
    </table>
    <button onclick={() => setD({ difficulties: [...(d.difficulties ?? []), { id: uniqueId('custom', (d.difficulties ?? []).map((x: any) => x.id)), name: 'Custom', monsterHpPercent: 100, monsterDamagePercent: 100 }] })}>+ Add difficulty</button>

    <h3>Rewards</h3>
    <div class="row">
      <label>Card choices after a fight<input class="s" type="number" min="0" max="5" value={rw.cardChoices ?? 3} onchange={(e) => setRw({ cardChoices: Number(e.currentTarget.value) })} /></label>
      <label>Potion drop chance (0-1)<input class="s" type="number" min="0" max="1" step="0.05" value={rw.potionChance ?? 0.35} onchange={(e) => setRw({ potionChance: Number(e.currentTarget.value) })} /></label>
      <label>Rest heals % of max HP<input class="s" type="number" min="0" max="100" value={rw.restHealPercent ?? 30} onchange={(e) => setRw({ restHealPercent: Number(e.currentTarget.value) })} /></label>
      <label>Max hand size<input class="s" type="number" min="1" max="20" value={rw.maxHandSize ?? 10} onchange={(e) => setRw({ maxHandSize: Number(e.currentTarget.value) })} /></label>
    </div>
    <Json value={d} onchange={(v) => setD(v)} label="Edit whole dungeon (JSON)" />
  </div>
  <div class="right">{#if act}<MapPreview {act} />{/if}</div>
</div>
{/if}

<style>
  .cols { display: grid; grid-template-columns: 1fr 440px; gap: 16px; } .left { min-width: 0; display: flex; flex-direction: column; gap: 8px; }
  .right { position: sticky; top: 10px; align-self: start; }
  .tabs { display: flex; gap: 6px; flex-wrap: wrap; } .tabs .on { background: #3a4a7a; border-color: #7c8bd0; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 8px; align-items: end; }
  label { display: flex; flex-direction: column; gap: 3px; font-size: 13px; color: #b8bfd0; } label.chk { flex-direction: row; align-items: center; gap: 4px; }
  label.other { opacity: .55; }
  .row { display: flex; flex-wrap: wrap; gap: 8px; align-items: flex-end; font-size: 13px; }
  .tier { width: 60px; color: #ffd75e; font-weight: 700; }
  .chip { background: #1a1f2c; padding: 3px 8px; border-radius: 6px; display: inline-flex; gap: 4px; align-items: center; }
  .n { width: 80px; } .s { width: 62px; } .m { width: 110px; } .lbl { color: #8a93a8; } .x { color: #f0a090; }
  h3 { margin: 10px 0 0; font-size: 15px; } .muted { color: #8a93a8; font-size: 12px; margin: 0; }
  table { border-collapse: collapse; font-size: 13px; } th { text-align: left; color: #8a93a8; font-weight: 500; padding: 4px 6px; } td { padding: 3px 4px; }
</style>
