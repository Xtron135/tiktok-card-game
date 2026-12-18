<script lang="ts">
  import EffectList from './EffectList.svelte';
  import Issues from './Issues.svelte';
  import Json from './Json.svelte';
  import ListPane from './ListPane.svelte';
  import { INTENT_DISPLAYS, uniqueId } from './schema.ts';
  import type { Item, ProjectContent } from './content.svelte.ts';
  let { pc }: { pc: ProjectContent } = $props();
  const F = 'monsters';
  let view = $state<'monsters' | 'encounters'>('monsters');
  let sel = $state<string | null>(null);
  let esel = $state<string | null>(null);
  const mons = $derived(pc.list(F));
  const m = $derived(mons.find((x) => x.id === sel) ?? null);
  const encs = $derived(pc.list('encounters'));
  const en = $derived(encs.find((x) => x.id === esel) ?? null);
  const TIERS = ['easy', 'normal', 'hard', 'elite', 'boss'];
  $effect(() => { if (!mons.some((x) => x.id === sel)) sel = mons[0]?.id ?? null; });
  $effect(() => { if (!encs.some((x) => x.id === esel)) esel = encs[0]?.id ?? null; });

  function put(file: string, id: string, next: Item) { const a = pc.list(file); const i = a.findIndex((x) => x.id === id); pc.files[file][i] = next; pc.touch(file); }
  function upd(patch: Record<string, unknown>) { if (!m) return; const n = { ...m, ...patch }; for (const [k, v] of Object.entries(patch)) if (v === undefined) delete n[k]; put(F, m.id, n); }
  function add() {
    const id = uniqueId('new_monster', pc.ids(F));
    pc.files[F] = [...mons, { id, name: 'New Monster', category: 'normal', maxHp: { min: 20, max: 24 }, intents: [{ id: 'hit', display: 'attack', effects: [{ op: 'damage', amount: 6, target: 'player' }] }, { id: 'guard', display: 'defend', effects: [{ op: 'gainBlock', amount: 6, target: 'self' }] }], phases: [{ id: 'main', pattern: { type: 'sequence', intents: ['hit', 'guard'] } }], pools: [] }];
    pc.touch(F); sel = id;
  }
  function dup(id: string) { const s = mons.find((x) => x.id === id)!; const nid = uniqueId(`${id}_copy`, pc.ids(F)); pc.files[F] = [...mons, { ...structuredClone($state.snapshot(s)), id: nid, name: `${s.name} copy` }]; pc.touch(F); sel = nid; }
  function del(id: string) { pc.files[F] = mons.filter((x) => x.id !== id); pc.touch(F); sel = pc.list(F)[0]?.id ?? null; }

  const intents = $derived((m?.intents ?? []) as Item[]);
  function setIntent(i: number, patch: Record<string, unknown>) { const a: Record<string, any>[] = [...intents]; a[i] = { ...a[i], ...patch }; upd({ intents: a }); }
  function addIntent() { upd({ intents: [...intents, { id: uniqueId('move', intents.map((x) => x.id)), display: 'attack', effects: [{ op: 'damage', amount: 8, target: 'player' }] }] }); }
  const phases = $derived((m?.phases ?? []) as Item[]);
  function setPhase(i: number, patch: Record<string, unknown>) { const a: Record<string, any>[] = [...phases]; a[i] = { ...a[i], ...patch }; for (const [k, v] of Object.entries(patch)) if (v === undefined) delete a[i]![k]; upd({ phases: a }); }
  function setPattern(i: number, type: string) {
    const ids = intents.map((x) => x.id);
    const p = type === 'sequence' ? { type, intents: ids.slice(0, 2) } : type === 'weightedRandom' ? { type, options: ids.map((x) => ({ intent: x, weight: 1 })) } : { type: 'conditional', rules: [{ if: { hpBelowPercent: 50, of: 'self' }, intent: ids[0] }], fallback: { type: 'sequence', intents: ids.slice(0, 1) } };
    setPhase(i, { pattern: p });
  }
  const hpFixed = $derived(typeof m?.maxHp === 'number');
  const intentNames = (ids: string[]) => ids;

  function eUpd(patch: Record<string, unknown>) { if (!en) return; const n = { ...en, ...patch }; for (const [k, v] of Object.entries(patch)) if (v === undefined) delete n[k]; put('encounters', en.id, n); }
  function eAdd() { const id = uniqueId('new_summon', pc.ids('encounters')); pc.files.encounters = [...encs, { id, name: 'New summon', tier: 'normal', monsters: [pc.ids(F)[0]] }]; pc.touch('encounters'); esel = id; }
  function eDel(id: string) { pc.files.encounters = encs.filter((x) => x.id !== id); pc.touch('encounters'); esel = pc.list('encounters')[0]?.id ?? null; }
  const usedIn = $derived(m ? encs.filter((e) => (e.monsters as string[]).includes(m.id)).map((e) => e.name ?? e.id) : []);
</script>

<nav class="sub"><button class:on={view === 'monsters'} onclick={() => (view = 'monsters')}>Monsters & bosses</button><button class:on={view === 'encounters'} onclick={() => (view = 'encounters')}>Summons (monsters that appear together)</button></nav>

{#if view === 'monsters'}
<div class="ed">
  <ListPane items={mons} selected={sel} onselect={(id) => (sel = id)} onadd={add} onduplicate={dup} ondelete={del} sub={(x) => `${x.id} · ${x.category ?? 'normal'} · HP ${typeof x.maxHp === 'number' ? x.maxHp : `${x.maxHp.min}-${x.maxHp.max}`}`} tag={(x) => x.category ?? 'normal'} addText="+ New monster" />
  <div class="main">
    <Issues {pc} file={F} />
    {#if m}
      <div class="grid">
        <label>Name<input value={m.name} oninput={(e) => upd({ name: e.currentTarget.value })} /></label>
        <label>Id<input value={m.id} disabled /></label>
        <label>Kind<select value={m.category ?? 'normal'} onchange={(e) => upd({ category: e.currentTarget.value })}><option value="normal">normal</option><option value="elite">elite</option><option value="boss">boss</option></select></label>
        <label class="hpl">HP {hpFixed ? '(fixed)' : '(random range)'}
          <span class="hp">
            {#if hpFixed}<input class="n" type="number" min="1" value={m.maxHp} onchange={(e) => upd({ maxHp: Math.max(1, Number(e.currentTarget.value)) })} /><button onclick={() => upd({ maxHp: { min: m.maxHp, max: m.maxHp + 4 } })}>range</button>
            {:else}<input class="n" type="number" min="1" value={m.maxHp.min} onchange={(e) => upd({ maxHp: { ...m.maxHp, min: Number(e.currentTarget.value) } })} />–<input class="n" type="number" min="1" value={m.maxHp.max} onchange={(e) => upd({ maxHp: { ...m.maxHp, max: Number(e.currentTarget.value) } })} /><button onclick={() => upd({ maxHp: m.maxHp.max })}>fixed</button>{/if}
          </span>
        </label>
        <label>Starting block<input class="n" type="number" min="0" value={m.startingBlock ?? 0} onchange={(e) => upd({ startingBlock: Number(e.currentTarget.value) || undefined })} /></label>
        <label>Gold drop<span class="hp"><input class="n" type="number" min="0" value={m.loot?.gold?.min ?? ''} placeholder="min" onchange={(e) => upd({ loot: { gold: { min: Number(e.currentTarget.value) || 0, max: m.loot?.gold?.max ?? (Number(e.currentTarget.value) || 0) } } })} />–<input class="n" type="number" min="0" value={m.loot?.gold?.max ?? ''} placeholder="max" onchange={(e) => upd({ loot: { gold: { min: m.loot?.gold?.min ?? 0, max: Number(e.currentTarget.value) || 0 } } })} /></span></label>
      </div>
      <div class="row"><span class="lbl">Starts with:</span>
        {#each m.startingStatuses ?? [] as s, i (i)}
          <select value={s.status} onchange={(e) => { const a = [...m.startingStatuses]; a[i] = { ...s, status: e.currentTarget.value }; upd({ startingStatuses: a }); }}>{#each pc.list('statuses') as st (st.id)}<option value={st.id} title={st.description ?? ''}>{st.name} ({st.kind})</option>{/each}</select>
          <input class="n" type="number" value={s.stacks} onchange={(e) => { const a = [...m.startingStatuses]; a[i] = { ...s, stacks: Number(e.currentTarget.value) }; upd({ startingStatuses: a }); }} />
          <button onclick={() => upd({ startingStatuses: m.startingStatuses.filter((_: unknown, n: number) => n !== i) })}>✕</button>
        {/each}
        <button onclick={() => upd({ startingStatuses: [...(m.startingStatuses ?? []), { status: pc.ids('statuses')[0], stacks: 1 }] })}>+ buff/debuff</button>
      </div>

      <h3>Moves (intents)</h3>
      {#each intents as it, i (i)}
        <div class="box">
          <div class="row">
            <label>Move id<input value={it.id} onchange={(e) => setIntent(i, { id: e.currentTarget.value.trim() })} /></label>
            <label>Icon shown<select value={it.display ?? 'unknown'} onchange={(e) => setIntent(i, { display: e.currentTarget.value })}>{#each INTENT_DISPLAYS as d (d)}<option value={d}>{d}</option>{/each}</select></label>
            <span class="say">{pc.text(it.effects, true)}</span>
            <button class="x" onclick={() => upd({ intents: intents.filter((_, n) => n !== i) })}>✕ Remove move</button>
          </div>
          <EffectList {pc} effects={it.effects} monster onchange={(v) => setIntent(i, { effects: v })} />
        </div>
      {/each}
      <button onclick={addIntent}>+ Add move</button>

      <h3>Phases (what order the moves come in)</h3>
      {#each phases as ph, i (i)}
        <div class="box">
          <div class="row">
            <label>Phase id<input value={ph.id} onchange={(e) => setPhase(i, { id: e.currentTarget.value.trim() })} /></label>
            {#if i > 0}
              <label>Starts when HP below %<input class="n" type="number" min="1" max="99" value={ph.enterWhen?.hpBelowPercent ?? ''} onchange={(e) => setPhase(i, { enterWhen: e.currentTarget.value ? { hpBelowPercent: Number(e.currentTarget.value), of: 'self' } : undefined })} /></label>
            {:else}<span class="lbl">First phase (from the start)</span>{/if}
            <label>Order<select value={ph.pattern?.type} onchange={(e) => setPattern(i, e.currentTarget.value)}><option value="sequence">in a fixed order (loops)</option><option value="weightedRandom">random, by weight</option><option value="conditional">by condition (advanced)</option></select></label>
            {#if phases.length > 1}<button class="x" onclick={() => upd({ phases: phases.filter((_, n) => n !== i) })}>✕ Remove phase</button>{/if}
          </div>
          {#if ph.pattern?.type === 'sequence'}
            <div class="row">
              {#each ph.pattern.intents as id, k (k)}
                <select value={id} onchange={(e) => { const a = [...ph.pattern.intents]; a[k] = e.currentTarget.value; setPhase(i, { pattern: { ...ph.pattern, intents: a } }); }}>{#each intents as it2 (it2.id)}<option value={it2.id}>{it2.id}</option>{/each}</select>
                {#if ph.pattern.intents.length > 1}<button onclick={() => setPhase(i, { pattern: { ...ph.pattern, intents: ph.pattern.intents.filter((_: unknown, n: number) => n !== k) } })}>✕</button>{/if}<span>→</span>
              {/each}
              <button onclick={() => setPhase(i, { pattern: { ...ph.pattern, intents: [...ph.pattern.intents, intents[0]?.id] } })}>+ step</button>
              <label>Loop back to step<input class="n" type="number" min="1" value={(ph.pattern.loopFrom ?? 0) + 1} onchange={(e) => setPhase(i, { pattern: { ...ph.pattern, loopFrom: Math.max(0, Number(e.currentTarget.value) - 1) || undefined } })} /></label>
            </div>
          {:else if ph.pattern?.type === 'weightedRandom'}
            <div class="row">
              {#each ph.pattern.options as o, k (k)}
                <span class="opt">{o.intent} <input class="n" type="number" min="0" value={o.weight} title="weight" onchange={(e) => { const a = [...ph.pattern.options]; a[k] = { ...o, weight: Number(e.currentTarget.value) }; setPhase(i, { pattern: { ...ph.pattern, options: a } }); }} />
                  max in a row <input class="n" type="number" min="1" value={o.maxInARow ?? ''} onchange={(e) => { const a = [...ph.pattern.options]; a[k] = { ...o, maxInARow: Number(e.currentTarget.value) || undefined }; setPhase(i, { pattern: { ...ph.pattern, options: a } }); }} /></span>
              {/each}
            </div>
            <p class="muted">Weight 0 = never. Moves not listed here: switch Order away and back to list all moves.</p>
          {:else}<Json value={ph.pattern} onchange={(v) => setPhase(i, { pattern: v })} label="Edit pattern (JSON)" />{/if}
          {#if i > 0}<details><summary>When this phase starts · {ph.onEnter?.length ?? 0} effect(s)</summary><EffectList {pc} effects={ph.onEnter} monster onchange={(v) => setPhase(i, { onEnter: v.length ? v : undefined })} /></details>{/if}
        </div>
      {/each}
      <button onclick={() => upd({ phases: [...phases, { id: `phase${phases.length + 1}`, enterWhen: { hpBelowPercent: 50, of: 'self' }, pattern: { type: 'sequence', intents: intents.slice(0, 1).map((x) => x.id) } }] })}>+ Add phase (boss rage etc.)</button>

      <h3>Gift protection (for big gifts)</h3>
      <div class="row">
        <label>Gift damage resistance %<input class="n" type="number" min="0" max="100" value={m.giftProtection?.damageResistancePercent ?? ''} onchange={(e) => upd({ giftProtection: { ...m.giftProtection, damageResistancePercent: Number(e.currentTarget.value) || undefined } })} /></label>
        <label>Max gift damage / turn<input class="n" type="number" min="1" value={m.giftProtection?.maxGiftDamagePerTurn ?? ''} onchange={(e) => upd({ giftProtection: { ...m.giftProtection, maxGiftDamagePerTurn: Number(e.currentTarget.value) || undefined } })} /></label>
        <label class="chk"><input type="checkbox" checked={!!m.giftProtection?.immuneToExecute} onchange={(e) => upd({ giftProtection: { ...m.giftProtection, immuneToExecute: e.currentTarget.checked || undefined } })} /> Immune to execute (Lion)</label>
      </div>
      {#if usedIn.length}<p class="muted">Appears in summons: {usedIn.join(', ')}</p>{:else}<p class="warn">Not in any summon yet: add it under "Summons" or it never appears.</p>{/if}
      <Json value={m} onchange={(v) => put(F, m.id, { ...v, id: m.id })} />
    {:else}<p class="muted">Pick a monster or press New monster.</p>{/if}
  </div>
</div>
{:else}
<div class="ed">
  <ListPane items={encs} selected={esel} onselect={(id) => (esel = id)} onadd={eAdd} ondelete={eDel} label={(x) => x.name ?? x.id} sub={(x) => `${x.tier} · ${(x.monsters as string[]).map((id) => mons.find((m2) => m2.id === id)?.name ?? id).join(', ')}`} tag={(x) => x.tier} addText="+ New summon" />
  <div class="main">
    <Issues {pc} file="encounters" />
    {#if en}
      <div class="grid">
        <label>Name<input value={en.name ?? ''} oninput={(e) => eUpd({ name: e.currentTarget.value || undefined })} /></label>
        <label>Id<input value={en.id} disabled /></label>
        <label>Tier<select value={en.tier} onchange={(e) => eUpd({ tier: e.currentTarget.value })}>{#each TIERS as t (t)}<option value={t}>{t}</option>{/each}</select></label>
      </div>
      <h3>Monsters (left to right, max 6)</h3>
      <div class="row">
        {#each en.monsters as id, k (k)}
          <select value={id} onchange={(e) => { const a = [...en.monsters]; a[k] = e.currentTarget.value; eUpd({ monsters: a }); }}>{#each mons as mm (mm.id)}<option value={mm.id}>{mm.name}</option>{/each}</select>
          {#if en.monsters.length > 1}<button onclick={() => eUpd({ monsters: en.monsters.filter((_: unknown, n: number) => n !== k) })}>✕</button>{/if}
        {/each}
        {#if en.monsters.length < 6}<button onclick={() => eUpd({ monsters: [...en.monsters, mons[0]?.id] })}>+ monster</button>{/if}
      </div>
      <p class="muted">Which acts use this summon is set in the Dungeon tab (summons per tier).</p>
    {/if}
  </div>
</div>
{/if}

<style>
  .sub { display: flex; gap: 6px; margin-bottom: 12px; } .sub .on { background: #3a4a7a; border-color: #7c8bd0; }
  .ed { display: grid; grid-template-columns: 260px 1fr; gap: 16px; } .main { min-width: 0; display: flex; flex-direction: column; gap: 8px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 8px; }
  label { display: flex; flex-direction: column; gap: 3px; font-size: 13px; color: #b8bfd0; } label.chk { flex-direction: row; align-items: center; gap: 5px; }
  .row { display: flex; flex-wrap: wrap; gap: 8px; align-items: flex-end; font-size: 13px; }
  .hp { display: flex; gap: 4px; align-items: center; } .hpl { grid-column: span 2; } .hp button { padding: 4px 8px; font-size: 12px; } .n { width: 70px; }
  .lbl { color: #8a93a8; } .say { flex: 1; color: #c9d4ec; font-size: 13px; font-style: italic; align-self: center; }
  .box { background: #121620; border: 1px solid #2a3142; border-radius: 10px; padding: 8px 10px; display: flex; flex-direction: column; gap: 6px; }
  h3 { margin: 10px 0 0; font-size: 15px; } .x { color: #f0a090; } .opt { background: #1a1f2c; padding: 4px 8px; border-radius: 6px; }
  .muted { color: #8a93a8; font-size: 12px; margin: 0; } .warn { color: #f0c060; font-size: 13px; margin: 0; }
  details summary { cursor: pointer; color: #c9d4ec; font-size: 13px; }
</style>
