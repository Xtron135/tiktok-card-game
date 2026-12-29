<script lang="ts">
  /** Every gift table made in the Studio with its rules, for the host to look up during a LIVE. */
  import { c } from './ctl.svelte.ts';
  const v = $derived(c.rules);
  let open = $state(true);
  const groups = $derived.by(() => {
    if (!v) return [];
    const out = v.tables.map((t) => ({ id: t.id, title: t.title, rules: v.rules.filter((r) => r.table === t.id) }));
    const loose = v.rules.filter((r) => r.table === null);
    if (out.length && loose.length) out.push({ id: '', title: 'Not in a table', rules: loose });
    return out;
  });
</script>

<section class="card">
  <h2 class="hd"><span>📋 Gift tables</span><button class="small" onclick={() => (open = !open)}>{open ? 'Hide' : 'Show'}</button></h2>
  {#if v && open}
    {#each groups as g (g.id)}
      <div class="tbl">
        <h3 class:loose={!g.id}>{g.title} <span class="muted">{g.rules.length}</span></h3>
        {#each g.rules as r (r.id)}
          <div class="r" class:off={!r.enabled} class:monster={r.side === 'helpMonsters'}>
            <span class="pics">{#each r.gifts as x (x.name)}{#if x.icon}<img src={x.icon} alt={x.name} title={x.name} referrerpolicy="no-referrer" />{/if}{/each}{#if !r.gifts.some((x) => x.icon)}🎁{/if}</span>
            <div><b>{r.name}</b>{#if !r.enabled}<span class="tag">OFF</span>{/if}<div class="muted">{r.when}</div><div class="muted">{r.does}</div></div>
          </div>
        {:else}<p class="muted">No rules in this table yet, so the overlay skips it.</p>{/each}
      </div>
    {:else}<p class="muted">No gift tables yet. Make them in Studio → Gift rules.</p>{/each}
    {#if groups.length}<p class="muted">The Gift rules overlay shows these tables one after another, only with rules that are ON. Titles and order are set in Studio → Gift rules.</p>{/if}
  {/if}
</section>

<style>
  .hd { display: flex; justify-content: space-between; align-items: center; } .small { font-size: 12px; padding: 3px 10px; }
  .tbl { background: #10131b; border: 1px solid #2a3142; border-radius: 10px; padding: 8px 12px; margin-bottom: 8px; }
  h3 { margin: 0 0 4px; font-size: 15px; color: #ffd75e; overflow-wrap: anywhere; } h3.loose { color: #b8bfd0; }
  .r { display: grid; grid-template-columns: 72px 1fr; gap: 10px; align-items: center; padding: 6px 0; border-top: 1px solid #1f2533; font-size: 13px; }
  .r > div { min-width: 0; overflow-wrap: anywhere; }
  .pics { display: flex; flex-wrap: wrap; gap: 3px; font-size: 20px; } .pics img { width: 32px; height: 32px; object-fit: contain; }
  .r.off { opacity: .5; } .r.monster b { color: #f0a090; }
  .tag { font-size: 11px; margin-left: 6px; padding: 1px 6px; border-radius: 6px; background: #4a3030; }
  .muted { color: #8a93a8; font-size: 12px; margin: 2px 0 0; font-weight: 400; }
</style>
