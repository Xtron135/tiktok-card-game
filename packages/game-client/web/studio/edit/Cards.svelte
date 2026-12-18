<script lang="ts">
  import Card from '../../lib/Card.svelte';
  import EffectList from './EffectList.svelte';
  import Issues from './Issues.svelte';
  import Json from './Json.svelte';
  import ListPane from './ListPane.svelte';
  import { CARD_TARGETS, uniqueId } from './schema.ts';
  import type { Item, ProjectContent } from './content.svelte.ts';
  import type { CardView } from '../../../../runtime/src/view.ts';
  let { pc }: { pc: ProjectContent } = $props();
  const F = 'cards';
  let sel = $state<string | null>(null);
  let showUp = $state(false);
  const cards = $derived(pc.list(F));
  const c = $derived(cards.find((x) => x.id === sel) ?? null);
  $effect(() => { if (!cards.some((x) => x.id === sel)) sel = cards[0]?.id ?? null; });
  const types = $derived(pc.list('card_types').length ? pc.list('card_types') : [{ id: 'attack', name: 'Attack' }, { id: 'skill', name: 'Skill' }, { id: 'power', name: 'Power' }]);
  const pools = $derived([...new Set([...pc.pools(F), ...pc.list('characters').map((h) => h.cardPool)])].filter(Boolean).sort());
  const rarities = $derived([...new Set(['common', 'uncommon', 'rare', 'starter', 'curse', ...cards.map((x) => x.rarity ?? 'common')])]);
  let newPool = $state('');

  function upd(patch: Record<string, unknown>) {
    if (!c) return;
    const i = cards.findIndex((x) => x.id === c.id);
    const next = { ...c, ...patch };
    for (const [k, v] of Object.entries(patch)) if (v === undefined) delete next[k];
    pc.files[F][i] = next; pc.touch(F);
  }
  function add() {
    const id = uniqueId('new_card', pc.ids(F));
    pc.files[F] = [...cards, { id, name: 'New Card', type: types[0]?.id ?? 'attack', rarity: 'common', cost: 1, target: 'singleEnemy', effects: [{ op: 'damage', amount: 6, target: 'selectedEnemy' }], pools: pools[0] ? [pools[0]] : [] }];
    pc.touch(F); sel = id;
  }
  function dup(id: string) { const src = cards.find((x) => x.id === id)!; const nid = uniqueId(`${id}_copy`, pc.ids(F)); pc.files[F] = [...cards, { ...structuredClone($state.snapshot(src)), id: nid, name: `${src.name} copy` }]; pc.touch(F); sel = nid; }
  function del(id: string) { pc.files[F] = cards.filter((x) => x.id !== id); pc.touch(F); sel = pc.list(F)[0]?.id ?? null; }
  function togglePool(p: string, on: boolean) { const cur: string[] = c?.pools ?? []; upd({ pools: on ? [...new Set([...cur, p])] : cur.filter((x) => x !== p) }); }
  const costText = (v: unknown) => String(v ?? 1);
  const parseCost = (t: string) => (t === 'X' || t === 'unplayable' ? t : Math.max(0, Math.min(10, Math.round(Number(t) || 0))));
  const usedBy = $derived(c ? pc.list('characters').filter((h) => (h.startingDeck as string[]).includes(c.id)).map((h) => h.name) : []);
  const view = $derived<CardView | null>(c ? {
    uid: -1, id: c.id, name: c.name, level: 0, cost: c.cost, type: c.type, rarity: c.rarity ?? 'common', target: c.target ?? 'none', playable: true, targets: [],
    text: c.description || pc.text(c.effects), extraCosts: (c.extraCosts ?? []).map((x: any) => ({ attribute: x.attribute, name: pc.list('attributes').find((a) => a.id === x.attribute)?.name ?? x.attribute, amount: x.amount })),
    art: c.art ? `/api/projects/${pc.project}/assets/${c.art}/thumb` : null,
  } : null);
  const patch0 = $derived(((c?.upgrade?.patches ?? [])[0] ?? null) as Item | null);
  const upView = $derived<CardView | null>(view && patch0 ? { ...view, name: patch0.name ?? `${view.name}+`, cost: patch0.cost ?? view.cost, text: patch0.description || pc.text(patch0.effects ?? c!.effects) } : null);
  function setPatch(p: Record<string, unknown> | null) { upd({ upgrade: p ? { patches: [p, ...((c?.upgrade?.patches ?? []).slice(1))] } : undefined }); }
</script>

<div class="ed">
  <ListPane items={cards} selected={sel} onselect={(id) => (sel = id)} onadd={add} onduplicate={dup} ondelete={del} sub={(x) => `${x.id} · ${x.type} · ${x.rarity ?? 'common'} · cost ${x.cost}`} tag={(x) => x.rarity ?? 'common'} addText="+ New card" />
  <div class="main">
    <Issues {pc} file={F} />
    {#if c && view}
      <div class="split">
        <div class="form">
          <div class="grid">
            <label>Name<input value={c.name} oninput={(e) => upd({ name: e.currentTarget.value })} /></label>
            <label>Id<input value={c.id} disabled title="Ids stay fixed: decks, shops and gift rules point to them" /></label>
            <label>Type<select value={c.type} onchange={(e) => upd({ type: e.currentTarget.value })}>{#each types as t (t.id)}<option value={t.id}>{t.name}</option>{/each}</select></label>
            <label>Rarity<select value={c.rarity ?? 'common'} onchange={(e) => upd({ rarity: e.currentTarget.value })}>{#each rarities as r (r)}<option value={r}>{r}</option>{/each}</select></label>
            <label>Energy cost<input list="costs" value={costText(c.cost)} onchange={(e) => upd({ cost: parseCost(e.currentTarget.value) })} /><datalist id="costs"><option value="0"></option><option value="1"></option><option value="2"></option><option value="3"></option><option value="X"></option><option value="unplayable"></option></datalist></label>
            <label>Target<select value={c.target ?? 'none'} onchange={(e) => upd({ target: e.currentTarget.value })}>{#each CARD_TARGETS as t (t)}<option value={t}>{t}</option>{/each}</select></label>
          </div>
          <div class="pools">
            <span class="lbl">In card pools (who can find it in rewards/shops):</span>
            {#each pools as p (p)}<label class="chk"><input type="checkbox" checked={(c.pools ?? []).includes(p)} onchange={(e) => togglePool(p, e.currentTarget.checked)} />{p}</label>{/each}
            <input class="np" placeholder="new pool" bind:value={newPool} onkeydown={(e) => { if (e.key === 'Enter' && newPool.trim()) { togglePool(newPool.trim().toLowerCase(), true); newPool = ''; } }} />
          </div>
          <h3>Effects (when played)</h3>
          <EffectList {pc} effects={c.effects} onchange={(v) => upd({ effects: v })} />
          <label class="wide">Card text (leave empty = written from the effects)<input value={c.description ?? ''} placeholder={pc.text(c.effects)} oninput={(e) => upd({ description: e.currentTarget.value || undefined })} /></label>
          <label class="wide">Keywords (comma separated, e.g. exhaust, retain, ethereal)<input value={(c.keywords ?? []).join(', ')} onchange={(e) => upd({ keywords: e.currentTarget.value.split(',').map((s) => s.trim()).filter(Boolean) })} /></label>
          {#if pc.list('attributes').length}
            <div class="xc"><span class="lbl">Extra cost from an attribute:</span>
              {#each c.extraCosts ?? [] as x, i (i)}
                <select value={x.attribute} onchange={(e) => { const a = [...c.extraCosts]; a[i] = { ...x, attribute: e.currentTarget.value }; upd({ extraCosts: a }); }}>{#each pc.list('attributes') as a (a.id)}<option value={a.id}>{a.name}</option>{/each}</select>
                <input class="n" type="number" min="1" value={x.amount} onchange={(e) => { const a = [...c.extraCosts]; a[i] = { ...x, amount: Number(e.currentTarget.value) }; upd({ extraCosts: a }); }} />
                <button onclick={() => upd({ extraCosts: c.extraCosts.filter((_: unknown, n: number) => n !== i) })}>✕</button>
              {/each}
              <button onclick={() => upd({ extraCosts: [...(c.extraCosts ?? []), { attribute: pc.ids('attributes')[0], amount: 1 }] })}>+ Add</button>
            </div>
          {/if}
          <details>
            <summary>If still in hand at end of turn (curses) · {c.onTurnEndInHand?.length ?? 0} effect(s)</summary>
            <EffectList {pc} effects={c.onTurnEndInHand} onchange={(v) => upd({ onTurnEndInHand: v })} />
          </details>
          <details bind:open={showUp}>
            <summary>Upgraded version (+) {patch0 ? '· set' : '· none'}</summary>
            {#if patch0}
              <div class="grid">
                <label>Name<input value={patch0.name ?? ''} placeholder="{c.name}+" oninput={(e) => setPatch({ ...patch0, name: e.currentTarget.value || undefined })} /></label>
                <label>Cost<input value={patch0.cost ?? ''} placeholder={costText(c.cost)} onchange={(e) => setPatch({ ...patch0, cost: e.currentTarget.value === '' ? undefined : parseCost(e.currentTarget.value) })} /></label>
              </div>
              <label class="chk"><input type="checkbox" checked={!!patch0.effects} onchange={(e) => setPatch({ ...patch0, effects: e.currentTarget.checked ? structuredClone($state.snapshot(c.effects)) : undefined })} /> Different effects when upgraded</label>
              {#if patch0.effects}<EffectList {pc} effects={patch0.effects} onchange={(v) => setPatch({ ...patch0, effects: v })} />{/if}
              <button onclick={() => setPatch(null)}>Remove upgrade</button>
            {:else}
              <button onclick={() => setPatch({ effects: structuredClone($state.snapshot(c.effects)) })}>+ Add upgrade</button>
            {/if}
          </details>
          <Json value={c} onchange={(v) => { const i = cards.findIndex((x) => x.id === c.id); pc.files[F][i] = { ...v, id: c.id }; pc.touch(F); }} />
        </div>
        <div class="preview">
          <Card card={view} />
          {#if upView}<Card card={upView} compact />{/if}
          {#if usedBy.length}<p class="muted">In starting deck of: {usedBy.join(', ')}</p>{/if}
          <p class="muted">Art: set it in the Art tab.</p>
        </div>
      </div>
    {:else}<p class="muted">Pick a card or press New card.</p>{/if}
  </div>
</div>

<style>
  .ed { display: grid; grid-template-columns: 260px 1fr; gap: 16px; }
  .main { min-width: 0; }
  .split { display: grid; grid-template-columns: 1fr 220px; gap: 16px; }
  .form { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 8px; }
  label { display: flex; flex-direction: column; gap: 3px; font-size: 13px; color: #b8bfd0; }
  label.chk { flex-direction: row; align-items: center; gap: 5px; }
  .wide input { width: 100%; }
  .pools, .xc { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; font-size: 13px; }
  .lbl { color: #8a93a8; } .np { width: 110px; } .n { width: 60px; }
  h3 { margin: 6px 0 0; font-size: 15px; }
  details { background: #121620; border: 1px solid #2a3142; border-radius: 8px; padding: 6px 10px; }
  summary { cursor: pointer; color: #c9d4ec; font-size: 14px; }
  .preview { display: flex; flex-direction: column; gap: 14px; align-items: center; padding-top: 12px; position: sticky; top: 10px; align-self: start; }
  .muted { color: #8a93a8; font-size: 12px; text-align: center; }
</style>
