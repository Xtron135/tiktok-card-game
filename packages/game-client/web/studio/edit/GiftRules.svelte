<script lang="ts">
  import EffectList from './EffectList.svelte';
  import Issues from './Issues.svelte';
  import Json from './Json.svelte';
  import ListPane from './ListPane.svelte';
  import { TIMINGS, uniqueId } from './schema.ts';
  import catalog from '../../../../runtime/data/gift-catalog.json';
  import { call, toast } from '../api.svelte.ts';
  import type { Item, ProjectContent } from './content.svelte.ts';
  let { pc }: { pc: ProjectContent } = $props();
  const F = 'gift_rules';
  const rs = $derived(pc.files[F] as any);
  const rules = $derived((rs?.rules ?? []) as Item[]);
  let sel = $state<string | null>(null);
  const r = $derived(rules.find((x) => x.id === sel) ?? null);
  $effect(() => { if (!rules.some((x) => x.id === sel)) sel = rules[0]?.id ?? null; });
  const MODES = [
    ['individual', 'Each gift on its own'], ['totalValue', 'Add up coins (per viewer, within a time window)'], ['threshold', 'Every N coins / gifts (goal)'],
    ['combo', 'Combo (these gifts together)'], ['quantity', 'Count gifts'],
  ] as const;
  const SCOPES = [['viewer', 'one viewer'], ['community', 'everyone together'], ['giftType', 'per gift type'], ['viewerGiftType', 'one viewer, per gift type']] as const;
  // coins per gift: the test bench shortcuts, then every official TikTok gift (for name suggestions)
  const BENCH = ['Rose', 'TikTok', 'Finger Heart', 'Perfume', 'Doughnut', 'Hat and Mustache', 'Lion'];
  const KNOWN: Record<string, number> = {};
  for (const g of catalog.gifts) KNOWN[g.name] ??= g.coins;

  function setRs(patch: Record<string, unknown>) { pc.files[F] = { ...rs, ...patch }; pc.touch(F); }
  function upd(patch: Record<string, unknown>) {
    if (!r) return; const n = { ...r, ...patch };
    for (const [k, v] of Object.entries(patch)) if (v === undefined) delete n[k];
    setRs({ rules: rules.map((x) => (x.id === r.id ? n : x)) });
  }
  // ----- gift tables: titled groups of rules for the overlay + control panel (display only) -----
  type Table = { id: string; title: string };
  const tables = $derived((rs?.giftTables ?? []) as Table[]);
  const inTable = (id: string) => rules.filter((x) => x.table === id);
  const tableTitle = (x: Item) => tables.find((t) => t.id === x.table)?.title;
  const loose = $derived(rules.filter((x) => tableTitle(x) === undefined));
  function addTable() { setRs({ giftTables: [...tables, { id: uniqueId('gift_table', tables.map((t) => t.id)), title: `Gift Table ${tables.length + 1}` }] }); }
  function renameTable(id: string, title: string) { setRs({ giftTables: tables.map((t) => (t.id === id ? { ...t, title } : t)) }); }
  function moveTable(i: number, d: number) { const a = [...tables]; [a[i], a[i + d]] = [a[i + d]!, a[i]!]; setRs({ giftTables: a }); }
  let confirmTable = $state<string | null>(null);
  function delTable(id: string) {
    if (inTable(id).length && confirmTable !== id) { confirmTable = id; setTimeout(() => (confirmTable = null), 3000); return; }
    confirmTable = null;
    setRs({ giftTables: tables.filter((t) => t.id !== id), rules: rules.map((x) => { if (x.table !== id) return x; const n = { ...x }; delete n.table; return n; }) });
  }
  const agg = $derived((r?.aggregation ?? {}) as any);
  function setAgg(patch: Record<string, unknown>) { const n = { ...agg, ...patch }; for (const [k, v] of Object.entries(patch)) if (v === undefined) delete n[k]; upd({ aggregation: n }); }
  function setMode(mode: string) {
    if (mode === 'individual') upd({ aggregation: { mode, expandQuantity: true } });
    else if (mode === 'totalValue') upd({ aggregation: { mode, scope: 'viewer', window: { type: 'debounce', idleMs: 1500, maxWaitMs: 5000 } } });
    else if (mode === 'threshold') upd({ aggregation: { mode, scope: 'community', window: { type: 'session' }, threshold: { every: 100, basis: 'coins', remainder: 'carryOver' } }, claim: 'shared' });
    else if (mode === 'combo') upd({ aggregation: { mode, scope: 'viewer', combo: { kind: 'multiset', requires: [{ gift: 'Rose', qty: 3 }], withinMs: 10000, repeatable: true, strategy: 'hold' } } });
    else upd({ aggregation: { mode, scope: 'viewer', window: { type: 'fixed', ms: 5000 } } });
  }
  const action = $derived((r?.action ?? {}) as any);
  function setAction(patch: Record<string, unknown>) { const n = { ...action, ...patch }; for (const [k, v] of Object.entries(patch)) if (v === undefined) delete n[k]; upd({ action: n }); }
  function add() {
    const id = uniqueId('new_rule', rules.map((x) => x.id));
    setRs({ rules: [...rules, { id, name: 'New gift rule', enabled: true, tier: 'specificGift', filter: { gifts: ['Rose'] }, aggregation: { mode: 'individual', expandQuantity: true }, action: { effects: [{ op: 'damage', amount: 5, target: 'frontEnemy' }], label: '{user}: 5 damage', timing: 'immediate' } }] });
    sel = id;
  }
  function dup(id: string) { const s = rules.find((x) => x.id === id)!; const nid = uniqueId(`${id}_copy`, rules.map((x) => x.id)); setRs({ rules: [...rules, { ...structuredClone($state.snapshot(s)), id: nid, name: `${s.name} copy` }] }); sel = nid; }
  function del(id: string) { setRs({ rules: rules.filter((x) => x.id !== id) }); sel = rules[0]?.id ?? null; }
  function move(d: number) { const i = rules.findIndex((x) => x.id === sel); const j = i + d; if (i < 0 || j < 0 || j >= rules.length) return; const a = [...rules]; [a[i], a[j]] = [a[j]!, a[i]!]; setRs({ rules: a }); }
  const giftsText = $derived(r?.filter?.gifts === 'any' || !r?.filter?.gifts ? '' : (r.filter.gifts as string[]).join(', '));
  function setGifts(t: string) { const g = t.split(',').map((s) => s.trim()).filter(Boolean); upd({ filter: { ...(r!.filter ?? {}), gifts: g.length ? g : 'any' } }); }
  function setFilter(k: string, v: number | undefined) { const f = { ...(r!.filter ?? { gifts: 'any' }) }; if (v === undefined) delete f[k]; else f[k] = v; upd({ filter: f }); }
  const combo = $derived(agg.combo ?? null);
  function setCombo(patch: Record<string, unknown>) { setAgg({ combo: { ...combo, ...patch } }); }
  const win = $derived(agg.window ?? { type: 'instant' });
  const sa = $derived(rs?.superAttack ?? {});
  const bal = $derived(rs?.balancing ?? {});

  // ----- test bench -----
  type Row = { at: number; viewer: string; gift: string; coins: number; qty: number; streak: boolean };
  let script = $state<Row[]>([{ at: 0, viewer: 'Oreo', gift: 'Rose', coins: 1, qty: 5, streak: true }, { at: 1, viewer: 'Bob', gift: 'Doughnut', coins: 30, qty: 1, streak: false }]);
  let result = $state<any>(null);
  let running = $state(false);
  const benchGifts = $derived([...new Set([...BENCH, ...rules.flatMap((x) => [...(Array.isArray(x.filter?.gifts) ? x.filter.gifts : []), ...((x.aggregation?.combo?.requires ?? x.aggregation?.combo?.steps ?? []).map((q: any) => q.gift))])])]);
  function addRow(gift: string) { const last = script.at(-1); script = [...script, { at: last ? last.at + 1 : 0, viewer: last?.viewer ?? 'Oreo', gift, coins: KNOWN[gift] ?? 10, qty: 1, streak: false }]; }
  async function run() {
    running = true;
    try { result = await call('POST', `projects/${pc.project}/rules-test`, { rules: $state.snapshot(rs), script: script.map((s) => ({ atMs: Math.round(s.at * 1000), viewer: s.viewer, gift: s.gift, coins: s.coins, qty: s.qty, streak: s.streak })) }); }
    catch (e) { toast.show((e as Error).message, true); } finally { running = false; }
  }
</script>

<div class="ed">
  <div>
    <ListPane items={rules} selected={sel} onselect={(id) => (sel = id)} onadd={add} onduplicate={dup} ondelete={del} label={(x) => `${x.enabled === false ? '⏸ ' : ''}${x.name}`} sub={(x) => `${tableTitle(x) ? `📋 ${tableTitle(x)} · ` : ''}${x.tier ?? ''} · ${x.aggregation?.mode}`} addText="+ New rule" />
    {#if sel}<div class="mv"><button onclick={() => move(-1)}>↑ earlier</button><button onclick={() => move(1)}>↓ later</button></div>{/if}
    <p class="muted">Rules are tried by tier (combo → specific gift → value → fallback), then in list order. An "exclusive" rule uses up the gift; "shared" rules also get it.</p>
  </div>
  <div class="main">
    <Issues {pc} file={F} />
    <section class="box">
      <h3>📋 Gift tables</h3>
      <p class="muted">Group your rules under a title (buffs, nerfs, gifts for enemies...). The Gift rules overlay shows one table after another, in this order. Pick each rule's table in its form below.</p>
      {#each tables as t, i (t.id)}
        <div class="tb">
          <input value={t.title} maxlength="60" aria-label="Gift table title" placeholder="Title viewers see" oninput={(e) => renameTable(t.id, e.currentTarget.value)} />
          <button class="small" disabled={i === 0} title="Show earlier" onclick={() => moveTable(i, -1)}>↑</button>
          <button class="small" disabled={i === tables.length - 1} title="Show later" onclick={() => moveTable(i, 1)}>↓</button>
          <button class="small x" onclick={() => delTable(t.id)}>{confirmTable === t.id ? 'Sure? Rules are kept' : 'Delete'}</button>
          <div class="muted in">{#if inTable(t.id).length}{inTable(t.id).length} rule{inTable(t.id).length > 1 ? 's' : ''}: {inTable(t.id).map((x) => x.name.trim()).join(' · ')}{:else}No rules yet, so the overlay skips it.{/if}</div>
        </div>
      {/each}
      {#if tables.length && loose.length}<p class="muted">Not in a table (shown last, without a title): {loose.map((x) => x.name.trim()).join(' · ')}</p>{/if}
      <div><button disabled={tables.length >= 50} onclick={addTable}>+ New gift table</button></div>
    </section>
    {#if r}
      <div class="grid">
        <label class="wide2">Name (shown in the control panel)<input value={r.name} oninput={(e) => upd({ name: e.currentTarget.value })} /></label>
        <label>Id<input value={r.id} disabled /></label>
        <label>Gift table<select value={tableTitle(r) === undefined ? '' : r.table} onchange={(e) => upd({ table: e.currentTarget.value || undefined })}><option value="">(no table)</option>{#each tables as t (t.id)}<option value={t.id}>{t.title}</option>{/each}</select></label>
        <label class="chk"><input type="checkbox" checked={r.enabled !== false} onchange={(e) => upd({ enabled: e.currentTarget.checked })} /> Enabled</label>
        <label>Tier<select value={r.tier ?? 'valueThreshold'} onchange={(e) => upd({ tier: e.currentTarget.value })}>{#each rs.tiers ?? [] as t (t)}<option value={t}>{t}</option>{/each}</select></label>
        <label>Gift use<select value={r.claim ?? 'exclusive'} onchange={(e) => upd({ claim: e.currentTarget.value })}><option value="exclusive">exclusive (uses the gift up)</option><option value="shared">shared (others get it too)</option><option value="firstMatchInTier">first match in tier</option></select></label>
        <label>Helps<select value={r.side ?? 'helpPlayer'} onchange={(e) => upd({ side: e.currentTarget.value })}><option value="helpPlayer">the player</option><option value="helpMonsters">the MONSTERS (troll)</option><option value="neutral">neutral</option></select></label>
      </div>

      <h3>1. Which gifts</h3>
      <div class="row">
        <label class="wide2">Gift names (comma separated; empty = any gift)<input value={giftsText} placeholder="any gift" onchange={(e) => setGifts(e.currentTarget.value)} /></label>
        <label>Add a TikTok gift<input list="giftnames" placeholder="type to search" onchange={(e) => { const n = e.currentTarget.value.trim(); if (n) { setGifts(giftsText ? `${giftsText}, ${n}` : n); e.currentTarget.value = ''; } }} /></label>
        <datalist id="giftnames">{#each Object.keys(KNOWN) as g (g)}<option value={g}>{KNOWN[g]} coins</option>{/each}</datalist>
        <label>Min coins / gift<input class="n" type="number" min="0" value={r.filter?.minCoinValue ?? ''} onchange={(e) => setFilter('minCoinValue', e.currentTarget.value === '' ? undefined : Number(e.currentTarget.value))} /></label>
        <label>Max coins / gift<input class="n" type="number" min="0" value={r.filter?.maxCoinValue ?? ''} onchange={(e) => setFilter('maxCoinValue', e.currentTarget.value === '' ? undefined : Number(e.currentTarget.value))} /></label>
      </div>

      <h3>2. How gifts are counted</h3>
      <div class="row">
        <label>Mode<select value={agg.mode} onchange={(e) => setMode(e.currentTarget.value)}>{#each MODES as [v, t] (v)}<option value={v}>{t}</option>{/each}</select></label>
        {#if agg.mode !== 'individual'}<label>From<select value={agg.scope ?? 'viewer'} onchange={(e) => setAgg({ scope: e.currentTarget.value })}>{#each SCOPES as [v, t] (v)}<option value={v}>{t}</option>{/each}</select></label>{/if}
        {#if agg.mode === 'individual'}<label class="chk"><input type="checkbox" checked={agg.expandQuantity !== false} onchange={(e) => setAgg({ expandQuantity: e.currentTarget.checked })} /> 5× gift = 5 actions (off: one action per send)</label>{/if}
        {#if agg.mode === 'totalValue' || agg.mode === 'quantity'}
          <label>Window<select value={win.type} onchange={(e) => setAgg({ window: e.currentTarget.value === 'debounce' ? { type: 'debounce', idleMs: 1500, maxWaitMs: 5000 } : e.currentTarget.value === 'fixed' ? { type: 'fixed', ms: 5000 } : { type: e.currentTarget.value } })}><option value="instant">none (each send)</option><option value="debounce">until gifts stop</option><option value="fixed">fixed time</option><option value="session">whole LIVE</option></select></label>
          {#if win.type === 'debounce'}
            <label>Stop after quiet (s)<input class="n" type="number" min="0.1" step="0.1" value={win.idleMs / 1000} onchange={(e) => setAgg({ window: { ...win, idleMs: Math.round(Number(e.currentTarget.value) * 1000) } })} /></label>
            <label>Max wait (s)<input class="n" type="number" min="0.1" step="0.5" value={win.maxWaitMs / 1000} onchange={(e) => setAgg({ window: { ...win, maxWaitMs: Math.round(Number(e.currentTarget.value) * 1000) } })} /></label>
          {:else if win.type === 'fixed'}<label>Seconds<input class="n" type="number" min="0.1" step="0.5" value={win.ms / 1000} onchange={(e) => setAgg({ window: { ...win, ms: Math.round(Number(e.currentTarget.value) * 1000) } })} /></label>{/if}
          <label>Ignore totals below<input class="n" type="number" min="0" value={agg.minTotal ?? ''} onchange={(e) => setAgg({ minTotal: e.currentTarget.value === '' ? undefined : Number(e.currentTarget.value) })} /></label>
        {/if}
        {#if agg.mode === 'threshold' && agg.threshold}
          <label>Every<input class="n" type="number" min="1" value={agg.threshold.every} onchange={(e) => setAgg({ threshold: { ...agg.threshold, every: Number(e.currentTarget.value) } })} /></label>
          <label>Counting<select value={agg.threshold.basis ?? 'coins'} onchange={(e) => setAgg({ threshold: { ...agg.threshold, basis: e.currentTarget.value } })}><option value="coins">coins</option><option value="quantity">gifts</option></select></label>
          <label>Leftover<select value={agg.threshold.remainder ?? 'carryOver'} onchange={(e) => setAgg({ threshold: { ...agg.threshold, remainder: e.currentTarget.value } })}><option value="carryOver">carry over</option><option value="discard">throw away</option><option value="onceThenReset">once, then reset</option><option value="exactOnly">exact only</option></select></label>
          <label>Over<select value={win.type} onchange={(e) => setAgg({ window: e.currentTarget.value === 'fixed' ? { type: 'fixed', ms: 60000 } : { type: 'session' } })}><option value="session">whole LIVE</option><option value="fixed">time window</option></select></label>
          {#if win.type === 'fixed'}<label>Seconds<input class="n" type="number" min="1" value={win.ms / 1000} onchange={(e) => setAgg({ window: { ...win, ms: Math.round(Number(e.currentTarget.value) * 1000) } })} /></label>{/if}
        {/if}
      </div>
      {#if agg.mode === 'combo' && combo}
        <div class="row">
          <label>Combo type<select value={combo.kind} onchange={(e) => setAgg({ combo: e.currentTarget.value === 'sequence' ? { kind: 'sequence', steps: [{ gift: 'Rose', qty: 1 }, { gift: 'Finger Heart', qty: 1 }], withinMs: 10000, strictOrder: true, strategy: 'hold' } : { kind: 'multiset', requires: [{ gift: 'Rose', qty: 3 }], withinMs: 10000, repeatable: true, strategy: 'hold' } })}><option value="multiset">these gifts in any order</option><option value="sequence">these gifts in this order</option></select></label>
          <label>Within (s)<input class="n" type="number" min="0.5" step="0.5" value={combo.withinMs / 1000} onchange={(e) => setCombo({ withinMs: Math.round(Number(e.currentTarget.value) * 1000) })} /></label>
          <label>If not finished<select value={combo.strategy ?? 'hold'} onchange={(e) => setCombo({ strategy: e.currentTarget.value })}><option value="hold">hold gifts, then pass them on</option><option value="parallel">gifts also count elsewhere</option><option value="retroactive">retroactive</option></select></label>
          {#if combo.kind === 'multiset'}<label class="chk"><input type="checkbox" checked={combo.repeatable !== false} onchange={(e) => setCombo({ repeatable: e.currentTarget.checked })} /> Can repeat</label>{/if}
        </div>
        <div class="row">
          {#each (combo.kind === 'multiset' ? combo.requires : combo.steps) as q, k (k)}
            {@const key = combo.kind === 'multiset' ? 'requires' : 'steps'}
            <span class="chip"><input class="n" type="number" min="1" value={q.qty} onchange={(e) => { const a = [...combo[key]]; a[k] = { ...q, qty: Number(e.currentTarget.value) }; setCombo({ [key]: a }); }} /> ×
              <input list="giftnames" value={q.gift} onchange={(e) => { const a = [...combo[key]]; a[k] = { ...q, gift: e.currentTarget.value.trim() }; setCombo({ [key]: a }); }} />
              {#if combo[key].length > 1}<button class="x" onclick={() => setCombo({ [key]: combo[key].filter((_: unknown, n: number) => n !== k) })}>✕</button>{/if}</span>
            {#if combo.kind === 'sequence' && k < combo.steps.length - 1}<span>then</span>{:else if k < (combo[key]?.length ?? 0) - 1}<span>+</span>{/if}
          {/each}
          <button onclick={() => { const key = combo.kind === 'multiset' ? 'requires' : 'steps'; setCombo({ [key]: [...combo[key], { gift: 'Finger Heart', qty: 1 }] }); }}>+ gift</button>
        </div>
      {/if}

      <h3>3. What happens</h3>
      <p class="muted">In amounts you can use: <code>coins</code> (total coins), <code>qty</code> (number of gifts), <code>contributors</code>, e.g. <code>coins * 2</code>. Set min/max to cap it.</p>
      <EffectList {pc} effects={action.effects} onchange={(v) => setAction({ effects: v })} hint="number or formula: coins, qty, contributors" />
      <div class="row">
        <label>When<select value={typeof action.timing === 'string' ? action.timing : 'immediate'} onchange={(e) => setAction({ timing: e.currentTarget.value })}>{#each TIMINGS as t (t)}<option value={t}>{t}</option>{/each}</select></label>
        <label class="wide2">Queue text ({'{user}'} {'{coins}'} {'{qty}'} {'{amount}'})<input value={action.label ?? ''} oninput={(e) => setAction({ label: e.currentTarget.value || undefined })} /></label>
        <label>Priority<input class="n" type="number" value={action.priority ?? 0} onchange={(e) => setAction({ priority: Number(e.currentTarget.value) })} /></label>
        <label class="chk"><input type="checkbox" checked={!!action.merge} onchange={(e) => setAction({ merge: e.currentTarget.checked })} /> Merge with same waiting action</label>
        <label>Cooldown (s)<input class="n" type="number" min="0" value={action.cooldown ? action.cooldown.ms / 1000 : ''} onchange={(e) => setAction({ cooldown: Number(e.currentTarget.value) > 0 ? { ms: Math.round(Number(e.currentTarget.value) * 1000), per: action.cooldown?.per ?? 'viewer' } : undefined })} /></label>
      </div>
      <Json value={r} onchange={(v) => setRs({ rules: rules.map((x) => (x.id === r.id ? { ...v, id: r.id } : x)) })} />
    {/if}

    <details class="box">
      <summary>Super Attack & safety limits</summary>
      <div class="row">
        <label class="chk"><input type="checkbox" checked={sa.enabled !== false} onchange={(e) => setRs({ superAttack: { ...sa, enabled: e.currentTarget.checked } })} /> Super Attack on</label>
        <label>Default threshold<input class="n" type="number" min="0" max="1000" value={sa.threshold ?? 10} onchange={(e) => setRs({ superAttack: { ...sa, threshold: Number(e.currentTarget.value) } })} /></label>
        <label>Monster turns skipped<input class="n" type="number" min="0" max="3" value={sa.skipMonsterTurns ?? 1} onchange={(e) => setRs({ superAttack: { ...sa, skipMonsterTurns: Number(e.currentTarget.value) } })} /></label>
        <label>Max value per action<input class="n" type="number" min="1" value={bal.maxValuePerAction ?? ''} onchange={(e) => setRs({ balancing: { ...bal, maxValuePerAction: Number(e.currentTarget.value) || undefined } })} /></label>
        <label>Max value / viewer / min<input class="n" type="number" min="1" value={bal.maxValuePerViewerPerMinute ?? ''} onchange={(e) => setRs({ balancing: { ...bal, maxValuePerViewerPerMinute: Number(e.currentTarget.value) || undefined } })} /></label>
        <label>Gifts never take you below HP<input class="n" type="number" min="0" value={bal.playerMinHpFromGifts ?? 1} onchange={(e) => setRs({ balancing: { ...bal, playerMinHpFromGifts: Number(e.currentTarget.value) } })} /></label>
      </div>
      <p class="muted">The threshold can still be changed live in the control panel.</p>
    </details>

    <section class="box bench">
      <h3>🧪 Test bench (uses the rules above, even unsaved)</h3>
      <table>
        <thead><tr><th>At (s)</th><th>Viewer</th><th>Gift</th><th>Coins each</th><th>Qty</th><th>Streak</th><th></th></tr></thead>
        <tbody>
          {#each script as s, i (i)}
            <tr>
              <td><input class="s" type="number" min="0" step="0.1" bind:value={s.at} /></td>
              <td><input class="m" bind:value={s.viewer} /></td>
              <td><input list="giftnames" class="m" bind:value={s.gift} onchange={() => { if (KNOWN[s.gift]) s.coins = KNOWN[s.gift]!; }} /></td>
              <td><input class="s" type="number" min="1" bind:value={s.coins} /></td>
              <td><input class="s" type="number" min="1" bind:value={s.qty} /></td>
              <td><input type="checkbox" bind:checked={s.streak} /></td>
              <td><button class="x" onclick={() => (script = script.filter((_, n) => n !== i))}>✕</button></td>
            </tr>
          {/each}
        </tbody>
      </table>
      <div class="row">{#each benchGifts as g (g)}<button class="small" onclick={() => addRow(g)}>+ {g}</button>{/each}<button class="small" onclick={() => (script = [])}>Clear</button>
        <button class="primary" disabled={running} onclick={run}>▶ Run test</button></div>
      {#if result}
        {#if result.issues?.length}<div class="err">{#each result.issues as i, n (n)}<div>⛔ {i.where}: {i.message}</div>{/each}</div>{/if}
        <table class="res">
          <thead><tr><th>At</th><th>Rule</th><th>Action</th><th>When</th><th>From</th><th>Coins</th></tr></thead>
          <tbody>
            {#each result.actions as a, n (n)}<tr class:monster={a.side === 'helpMonsters'}><td>{(a.at / 1000).toFixed(1)}s</td><td>{a.ruleName}</td><td><b>{a.does}</b><div class="muted">{a.label}</div></td><td>{a.timing}</td><td>{a.viewers.join(', ')}</td><td>{a.coins}</td></tr>
            {:else}<tr><td colspan="6" class="muted">No actions.</td></tr>{/each}
          </tbody>
        </table>
        {#if result.open.length}<p class="muted">Still collecting at the end: {result.open.map((o: any) => o.text).join(' · ')}</p>{/if}
        {#if result.limited.length}<p class="warn">Limited by safety limits: {result.limited.join(' · ')}</p>{/if}
        {#if result.ignored}<p class="muted">{result.ignored} gift(s) matched no rule (leaderboard only).</p>{/if}
      {/if}
    </section>
  </div>
</div>

<style>
  .ed { display: grid; grid-template-columns: 280px 1fr; gap: 16px; } .main { min-width: 0; display: flex; flex-direction: column; gap: 8px; }
  .mv { display: flex; gap: 6px; margin-top: 6px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 8px; align-items: end; }
  .wide2 { grid-column: span 2; min-width: 260px; } .wide2 input { width: 100%; }
  label { display: flex; flex-direction: column; gap: 3px; font-size: 13px; color: #b8bfd0; } label.chk { flex-direction: row; align-items: center; gap: 5px; }
  .row { display: flex; flex-wrap: wrap; gap: 8px; align-items: flex-end; font-size: 13px; }
  .chip { background: #1a1f2c; padding: 3px 8px; border-radius: 6px; display: inline-flex; gap: 4px; align-items: center; }
  .n { width: 80px; } .s { width: 64px; } .m { width: 130px; } .x { color: #f0a090; } .small { font-size: 12px; padding: 3px 8px; }
  h3 { margin: 10px 0 0; font-size: 15px; } .muted { color: #8a93a8; font-size: 12px; margin: 0; } .warn { color: #f0c060; font-size: 13px; margin: 0; }
  code { color: #ffd75e; }
  .box { background: #121620; border: 1px solid #2a3142; border-radius: 10px; padding: 8px 12px; display: flex; flex-direction: column; gap: 8px; }
  .tb { display: grid; grid-template-columns: minmax(160px, 360px) auto auto auto 1fr; gap: 4px 6px; align-items: center; } .tb .in { grid-column: 1 / -1; }
  summary { cursor: pointer; color: #c9d4ec; }
  table { border-collapse: collapse; font-size: 13px; } th { text-align: left; color: #8a93a8; font-weight: 500; padding: 4px 6px; } td { padding: 3px 6px; vertical-align: top; }
  .res td { border-top: 1px solid #222838; } tr.monster b { color: #f0a090; }
  .err { color: #f0a090; font-size: 13px; }
</style>
