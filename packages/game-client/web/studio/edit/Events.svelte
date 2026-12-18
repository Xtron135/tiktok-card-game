<script lang="ts">
  import EffectList from './EffectList.svelte';
  import Issues from './Issues.svelte';
  import Json from './Json.svelte';
  import ListPane from './ListPane.svelte';
  import { uniqueId } from './schema.ts';
  import type { Item, ProjectContent } from './content.svelte.ts';
  let { pc }: { pc: ProjectContent } = $props();
  let view = $state<'events' | 'shops'>('events');
  let sel = $state<string | null>(null);
  let ssel = $state<string | null>(null);
  const evs = $derived(pc.list('events'));
  const ev = $derived(evs.find((x) => x.id === sel) ?? null);
  const shops = $derived(pc.list('shops'));
  const sh = $derived(shops.find((x) => x.id === ssel) ?? null);
  $effect(() => { if (!evs.some((x) => x.id === sel)) sel = evs[0]?.id ?? null; });
  $effect(() => { if (!shops.some((x) => x.id === ssel)) ssel = shops[0]?.id ?? null; });

  function put(file: string, id: string, next: Item) { const i = pc.list(file).findIndex((x) => x.id === id); pc.files[file][i] = next; pc.touch(file); }
  function upd(patch: Record<string, unknown>) { if (!ev) return; const n = { ...ev, ...patch }; for (const [k, v] of Object.entries(patch)) if (v === undefined) delete n[k]; put('events', ev.id, n); }
  function add() {
    const id = uniqueId('new_event', pc.ids('events'));
    pc.files.events = [...evs, { id, title: 'New Event', text: '', weight: 1, oncePerRun: true, pages: [{ id: 'start', text: 'Something happens.', choices: [{ label: 'Take 30 gold', effects: [{ op: 'gainGold', amount: 30 }] }, { label: 'Leave', effects: [] }] }] }];
    pc.touch('events'); sel = id;
  }
  function dup(id: string) { const s = evs.find((x) => x.id === id)!; const nid = uniqueId(`${id}_copy`, pc.ids('events')); pc.files.events = [...evs, { ...structuredClone($state.snapshot(s)), id: nid, title: `${s.title} copy` }]; pc.touch('events'); sel = nid; }
  function del(id: string) { pc.files.events = evs.filter((x) => x.id !== id); pc.touch('events'); sel = pc.list('events')[0]?.id ?? null; }
  const pages = $derived((ev?.pages ?? []) as Item[]);
  function setPage(i: number, patch: Record<string, unknown>) { const a: Record<string, any>[] = [...pages]; a[i] = { ...a[i], ...patch }; upd({ pages: a }); }
  function setChoice(i: number, k: number, patch: Record<string, unknown>) { const ch = [...pages[i]!.choices] as Record<string, any>[]; ch[k] = { ...ch[k], ...patch }; for (const [key, v] of Object.entries(patch)) if (v === undefined) delete ch[k][key]; setPage(i, { choices: ch }); }

  function sUpd(patch: Record<string, unknown>) { if (!sh) return; const n = { ...sh, ...patch }; for (const [k, v] of Object.entries(patch)) if (v === undefined) delete n[k]; put('shops', sh.id, n); }
  function sAdd() { const id = uniqueId('new_shop', pc.ids('shops')); pc.files.shops = [...shops, { id, slots: [{ kind: 'card', count: 5, price: { min: 45, max: 80 } }, { kind: 'relic', count: 2, price: { min: 140, max: 200 } }, { kind: 'potion', count: 3, price: { min: 45, max: 70 } }], removeCardPrice: 75, removeCardPriceIncrease: 25 }]; pc.touch('shops'); ssel = id; }
  function setSlot(k: number, patch: Record<string, unknown>) { const a = [...sh!.slots]; a[k] = { ...a[k], ...patch }; for (const [key, v] of Object.entries(patch)) if (v === undefined) delete a[k][key]; sUpd({ slots: a }); }
  const poolsFor = (kind: string) => pc.pools(kind === 'card' ? 'cards' : kind === 'relic' ? 'relics' : 'potions');
</script>

<nav class="sub"><button class:on={view === 'events'} onclick={() => (view = 'events')}>Events (? rooms)</button><button class:on={view === 'shops'} onclick={() => (view = 'shops')}>Shops</button></nav>

{#if view === 'events'}
<div class="ed">
  <ListPane items={evs} selected={sel} onselect={(id) => (sel = id)} onadd={add} onduplicate={dup} ondelete={del} label={(x) => x.title} sub={(x) => `${x.id} · ${x.pages.length} page(s)`} addText="+ New event" />
  <div class="main">
    <Issues {pc} file="events" />
    {#if ev}
      <div class="grid">
        <label>Title<input value={ev.title} oninput={(e) => upd({ title: e.currentTarget.value })} /></label>
        <label>Id<input value={ev.id} disabled /></label>
        <label>How often (weight)<input class="n" type="number" min="0" step="0.5" value={ev.weight ?? 1} onchange={(e) => upd({ weight: Number(e.currentTarget.value) })} /></label>
        <label>From act<input class="n" type="number" min="1" value={ev.minAct ?? ''} placeholder="1" onchange={(e) => upd({ minAct: Number(e.currentTarget.value) || undefined })} /></label>
        <label class="chk"><input type="checkbox" checked={ev.oncePerRun !== false} onchange={(e) => upd({ oncePerRun: e.currentTarget.checked })} /> Once per run</label>
      </div>
      {#each pages as pg, i (i)}
        <div class="box">
          <div class="row">
            <label>Page id<input value={pg.id} onchange={(e) => setPage(i, { id: e.currentTarget.value.trim() })} /></label>
            {#if i === 0}<span class="lbl">First page</span>{:else}<button class="x" onclick={() => upd({ pages: pages.filter((_, n) => n !== i) })}>✕ Remove page</button>{/if}
          </div>
          <label>Text<textarea rows="2" value={pg.text ?? (i === 0 ? ev.text : '')} oninput={(e) => setPage(i, { text: e.currentTarget.value })}></textarea></label>
          {#each pg.choices as ch, k (k)}
            <div class="choice">
              <div class="row">
                <label>Button<input value={ch.label} oninput={(e) => setChoice(i, k, { label: e.currentTarget.value })} /></label>
                <label>Then go to<select value={ch.next ?? ''} onchange={(e) => setChoice(i, k, { next: e.currentTarget.value || undefined })}><option value="">(end event)</option>{#each pages as p2 (p2.id)}{#if p2.id !== pg.id}<option value={p2.id}>{p2.id}</option>{/if}{/each}</select></label>
                <span class="say">{pc.text(ch.effects) || 'nothing happens'}</span>
                {#if pg.choices.length > 1}<button class="x" onclick={() => setPage(i, { choices: pg.choices.filter((_: unknown, n: number) => n !== k) })}>✕</button>{/if}
              </div>
              <EffectList {pc} effects={ch.effects} onchange={(v) => setChoice(i, k, { effects: v })} />
              <Json value={ch.requires ?? null} onchange={(v) => setChoice(i, k, { requires: v ?? undefined })} label={ch.requires ? 'Edit requirement (JSON)' : 'Add requirement, e.g. {"gold": {"op": ">=", "value": 50}}'} rows={3} />
            </div>
          {/each}
          <button onclick={() => setPage(i, { choices: [...pg.choices, { label: 'New choice', effects: [] }] })}>+ Add choice</button>
        </div>
      {/each}
      <button onclick={() => upd({ pages: [...pages, { id: uniqueId('page', pages.map((p) => p.id)), text: '', choices: [{ label: 'Continue', effects: [] }] }] })}>+ Add page</button>
      <Json value={ev} onchange={(v) => put('events', ev.id, { ...v, id: ev.id })} />
    {/if}
  </div>
</div>
{:else}
<div class="ed">
  <ListPane items={shops} selected={ssel} onselect={(id) => (ssel = id)} onadd={sAdd} label={(x) => x.id} sub={(x) => `${x.slots.length} slot type(s)`} addText="+ New shop" />
  <div class="main">
    <Issues {pc} file="shops" />
    {#if sh}
      <table>
        <thead><tr><th>Sells</th><th>From pool</th><th>How many</th><th>Price min</th><th>Price max</th><th>Sale chance</th><th></th></tr></thead>
        <tbody>
          {#each sh.slots as s, k (k)}
            <tr>
              <td><select value={s.kind} onchange={(e) => setSlot(k, { kind: e.currentTarget.value, pool: undefined })}><option value="card">cards</option><option value="relic">relics</option><option value="potion">potions</option></select></td>
              <td><select value={s.pool ?? ''} onchange={(e) => setSlot(k, { pool: e.currentTarget.value || undefined })}><option value="">(hero's own / any)</option>{#each poolsFor(s.kind) as p (p)}<option value={p}>{p}</option>{/each}</select></td>
              <td><input class="n" type="number" min="1" max="10" value={s.count} onchange={(e) => setSlot(k, { count: Number(e.currentTarget.value) })} /></td>
              <td><input class="n" type="number" min="0" value={s.price.min} onchange={(e) => setSlot(k, { price: { ...s.price, min: Number(e.currentTarget.value) } })} /></td>
              <td><input class="n" type="number" min="0" value={s.price.max} onchange={(e) => setSlot(k, { price: { ...s.price, max: Number(e.currentTarget.value) } })} /></td>
              <td><input class="n" type="number" min="0" max="1" step="0.05" value={s.saleChance ?? ''} onchange={(e) => setSlot(k, { saleChance: e.currentTarget.value === '' ? undefined : Number(e.currentTarget.value) })} /></td>
              <td><button class="x" onclick={() => sUpd({ slots: sh.slots.filter((_: unknown, n: number) => n !== k) })}>✕</button></td>
            </tr>
          {/each}
        </tbody>
      </table>
      <button onclick={() => sUpd({ slots: [...sh.slots, { kind: 'card', count: 1, price: { min: 50, max: 80 } }] })}>+ Add row</button>
      <div class="row">
        <label>Remove-a-card price<input class="n" type="number" min="0" value={sh.removeCardPrice ?? ''} onchange={(e) => sUpd({ removeCardPrice: e.currentTarget.value === '' ? undefined : Number(e.currentTarget.value) })} /></label>
        <label>+ price after each remove<input class="n" type="number" min="0" value={sh.removeCardPriceIncrease ?? 25} onchange={(e) => sUpd({ removeCardPriceIncrease: Number(e.currentTarget.value) })} /></label>
      </div>
      <p class="muted">Which shop each act uses is set in the Dungeon tab.</p>
    {/if}
  </div>
</div>
{/if}

<style>
  .sub { display: flex; gap: 6px; margin-bottom: 12px; } .sub .on { background: #3a4a7a; border-color: #7c8bd0; }
  .ed { display: grid; grid-template-columns: 260px 1fr; gap: 16px; } .main { min-width: 0; display: flex; flex-direction: column; gap: 8px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 8px; align-items: end; }
  label { display: flex; flex-direction: column; gap: 3px; font-size: 13px; color: #b8bfd0; } label.chk { flex-direction: row; align-items: center; gap: 5px; }
  textarea { width: 100%; background: #0d0f14; color: #d8dce6; border: 1px solid #3a4256; border-radius: 6px; padding: 6px; }
  .row { display: flex; flex-wrap: wrap; gap: 8px; align-items: flex-end; font-size: 13px; }
  .box { background: #121620; border: 1px solid #2a3142; border-radius: 10px; padding: 8px 10px; display: flex; flex-direction: column; gap: 6px; }
  .choice { border-left: 3px solid #3a4a7a; padding-left: 10px; display: flex; flex-direction: column; gap: 4px; }
  .say { flex: 1; color: #c9d4ec; font-size: 13px; font-style: italic; align-self: center; }
  .n { width: 80px; } .lbl { color: #8a93a8; font-size: 13px; } .x { color: #f0a090; } .muted { color: #8a93a8; font-size: 12px; margin: 0; }
  table { border-collapse: collapse; font-size: 13px; } th { text-align: left; color: #8a93a8; font-weight: 500; padding: 4px 6px; } td { padding: 3px 6px; }
</style>
