<script lang="ts">
  import Amount from './Amount.svelte';
  import Json from './Json.svelte';
  import { ADVANCED, OPS, ROOMS, TARGETS, newEffect, refToText, textToRef, type Field } from './schema.ts';
  import type { ProjectContent } from './content.svelte.ts';
  let { pc, effects, onchange, monster = false, hint = '' }:
    { pc: ProjectContent; effects: any[] | undefined; onchange: (v: any[]) => void; monster?: boolean; hint?: string } = $props();
  const list = $derived(effects ?? []);
  const groups = $derived([...new Set(Object.values(OPS).map((o) => o.group))]);
  const statuses = $derived(pc.list('statuses'));
  const ctx = $derived({ firstStatus: statuses[0]?.id, firstAttr: pc.ids('attributes')[0], firstCard: pc.ids('cards')[0], firstMonster: pc.ids('monsters')[0], firstRelic: pc.ids('relics')[0], firstPotion: pc.ids('potions')[0] });
  const uid = Math.random().toString(36).slice(2, 8);

  function set(i: number, e: any) { const a = [...list]; a[i] = e; onchange(a); }
  function setField(i: number, f: Field, v: unknown) { const e = { ...list[i] }; if (v === undefined || v === '') delete e[f.key]; else e[f.key] = v; set(i, e); }
  function changeOp(i: number, op: string) { set(i, newEffect(op, ctx)); }
  function move(i: number, d: number) { const a = [...list]; const j = i + d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; onchange(a); }
  function remove(i: number) { onchange(list.filter((_, n) => n !== i)); }
  function add() { onchange([...list, newEffect(monster ? 'damage' : 'damage', ctx)]); }
</script>

<div class="effects">
  {#each list as e, i (i)}
    <div class="eff">
      <div class="top">
        <select value={e.op} onchange={(ev) => changeOp(i, ev.currentTarget.value)}>
          {#each groups as g (g)}<optgroup label={g}>{#each Object.entries(OPS).filter(([, o]) => o.group === g) as [op, o] (op)}<option value={op}>{o.label}</option>{/each}</optgroup>{/each}
          {#if !OPS[e.op]}<option value={e.op}>{e.op}</option>{/if}
        </select>
        <span class="say">{pc.text([e], monster)}</span>
        <span class="tools"><button title="Up" onclick={() => move(i, -1)}>↑</button><button title="Down" onclick={() => move(i, 1)}>↓</button><button class="x" title="Remove" onclick={() => remove(i)}>✕</button></span>
      </div>
      {#if ADVANCED.has(e.op) || !OPS[e.op]}
        <Json value={e} onchange={(v) => set(i, v)} label="Edit this effect (JSON)" />
      {:else}
        <div class="fields">
          {#each OPS[e.op]!.fields as f (f.key)}
            {@const has = e[f.key] !== undefined}
            <label class:opt={f.optional && !has}>
              <span>{f.label}{#if f.optional}<input type="checkbox" checked={has} onchange={(ev) => setField(i, f, ev.currentTarget.checked ? f.def : undefined)} />{/if}</span>
              {#if !f.optional || has}
                {#if f.kind === 'amount'}<Amount value={e[f.key]} onchange={(v) => setField(i, f, v)} {hint} />
                {:else if f.kind === 'target'}<select value={e[f.key]} onchange={(ev) => setField(i, f, ev.currentTarget.value)}>{#each TARGETS as t (t)}<option value={t}>{t}</option>{/each}</select>
                {:else if f.kind === 'room'}<select value={e[f.key]} onchange={(ev) => setField(i, f, ev.currentTarget.value)}>{#each ROOMS as t (t)}<option value={t}>{t}</option>{/each}</select>
                {:else if f.kind === 'status'}
                  <select value={e[f.key]} onchange={(ev) => setField(i, f, ev.currentTarget.value)}>
                    {#if e.op === 'removeStatus'}<option value="allDebuffs">all debuffs</option><option value="allBuffs">all buffs</option>{/if}
                    {#each statuses as s (s.id)}<option value={s.id} title={s.description ?? ''}>{s.name} ({s.kind})</option>{/each}
                  </select>
                  {#if statuses.find((s) => s.id === e[f.key])?.description}<small class="sd">{statuses.find((s) => s.id === e[f.key])?.description}</small>{/if}
                {:else if f.kind === 'attr'}<select value={e[f.key]} onchange={(ev) => setField(i, f, ev.currentTarget.value)}>{#each pc.list('attributes') as s (s.id)}<option value={s.id}>{s.name}</option>{/each}</select>
                {:else if f.kind === 'bool'}<input type="checkbox" checked={!!e[f.key]} onchange={(ev) => setField(i, f, ev.currentTarget.checked)} />
                {:else if f.kind === 'num'}<input class="n" type="number" value={e[f.key]} onchange={(ev) => setField(i, f, Number(ev.currentTarget.value))} />
                {:else if typeof f.kind === 'object' && 'select' in f.kind}<select value={e[f.key]} onchange={(ev) => setField(i, f, ev.currentTarget.value)}>{#each f.kind.select as t (t)}<option value={t}>{t}</option>{/each}</select>
                {:else if typeof f.kind === 'object' && 'ref' in f.kind}
                  <input list="{uid}-{f.kind.ref}" value={refToText(e[f.key])} onchange={(ev) => setField(i, f, textToRef(ev.currentTarget.value))} />
                  <datalist id="{uid}-{f.kind.ref}">{#each pc.list(f.kind.ref) as x (x.id)}<option value={x.id}>{x.name ?? x.id}</option>{/each}{#each pc.pools(f.kind.ref) as p (p)}<option value="pool:{p}">random from pool {p}</option>{/each}</datalist>
                {/if}
              {/if}
            </label>
          {/each}
        </div>
      {/if}
    </div>
  {/each}
  <button class="add" onclick={add}>+ Add effect</button>
</div>

<style>
  .effects { display: flex; flex-direction: column; gap: 6px; }
  .eff { background: #10131b; border: 1px solid #2a3142; border-radius: 8px; padding: 7px 9px; }
  .top { display: flex; gap: 8px; align-items: center; } .say { flex: 1; color: #c9d4ec; font-size: 13px; font-style: italic; }
  .tools { display: flex; gap: 3px; } .tools button { padding: 2px 7px; font-size: 12px; } .x { color: #f0a090; }
  .fields { display: flex; flex-wrap: wrap; gap: 6px 14px; margin-top: 6px; }
  label { display: flex; flex-direction: column; gap: 2px; font-size: 12px; color: #9aa3b8; }
  label span { display: flex; align-items: center; gap: 4px; } label.opt { opacity: .7; }
  .n { width: 80px; } .add { align-self: flex-start; font-size: 13px; }
  .sd { color: #9fb0d0; font-size: 11px; max-width: 260px; }
</style>
