<script lang="ts">
  /** Left column of an editor: search, the items, add / duplicate / delete. */
  import type { Item } from './content.svelte.ts';
  import { tagColor, tagSort } from './tags.ts';
  let { items, selected, onselect, onadd, onduplicate, ondelete, label = (x: Item) => x.name ?? x.title ?? x.id, sub = (x: Item) => x.id, addText = '+ New', tag }:
    { items: Item[]; selected: string | null; onselect: (id: string) => void; onadd: () => void; onduplicate?: (id: string) => void; ondelete?: (id: string) => void;
      label?: (x: Item) => string; sub?: (x: Item) => string; addText?: string; tag?: ((x: Item) => string) | undefined } = $props();
  let q = $state('');
  let confirm = $state<string | null>(null);
  let only = $state<Set<string>>(new Set());
  const tags = $derived(tag ? [...new Set(items.map((x) => tag(x)))].sort(tagSort) : []);
  const count = (t: string) => items.filter((x) => tag?.(x) === t).length;
  function flip(t: string) { const n = new Set(only); if (n.has(t)) n.delete(t); else n.add(t); only = n; }
  const shown = $derived(items.filter((x) => (!q || `${label(x)} ${x.id} ${sub(x)}`.toLowerCase().includes(q.toLowerCase())) && (!only.size || only.has(tag?.(x) ?? ''))));
  function del(id: string) { if (confirm !== id) { confirm = id; setTimeout(() => (confirm = null), 3000); return; } confirm = null; ondelete?.(id); }
</script>

<div class="pane">
  <div class="row"><input placeholder="Search…" bind:value={q} /><button class="primary" onclick={onadd}>{addText}</button></div>
  {#if tags.length > 1}
    <div class="tags">
      {#each tags as t (t)}<button class="tg" class:sel={only.has(t)} style:--c={tagColor(t)} onclick={() => flip(t)} title="Show only {t} (click again to clear)">{t} <small>{count(t)}</small></button>{/each}
      {#if only.size}<button class="tg clr" onclick={() => (only = new Set())}>all</button>{/if}
    </div>
  {/if}
  <div class="items">
    {#each shown as x (x.id)}
      <button class="it" class:on={x.id === selected} style:--c={tag ? tagColor(tag(x)) : 'transparent'} onclick={() => onselect(x.id)}><b style:color={tag ? tagColor(tag(x)) : undefined}>{label(x)}</b><small>{sub(x)}</small></button>
    {:else}<p class="none">Nothing matches.</p>{/each}
  </div>
  {#if selected}
    <div class="row">
      {#if onduplicate}<button onclick={() => onduplicate(selected!)}>Duplicate</button>{/if}
      {#if ondelete}<button class="danger" onclick={() => del(selected!)}>{confirm === selected ? 'Sure? Delete' : 'Delete'}</button>{/if}
    </div>
  {/if}
</div>

<style>
  .pane { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
  .row { display: flex; gap: 6px; } .row input { flex: 1; min-width: 0; }
  .items { display: flex; flex-direction: column; gap: 4px; max-height: 68vh; overflow-y: auto; }
  .it { text-align: left; display: flex; flex-direction: column; padding: 6px 10px; border-left: 4px solid var(--c); } .it.on { background: #2f3d63; border-color: #7c8bd0; border-left-color: var(--c); }
  .tags { display: flex; flex-wrap: wrap; gap: 4px; } .tg { font-size: 11px; padding: 2px 8px; border-radius: 10px; border: 1px solid var(--c); color: var(--c); background: transparent; }
  .tg.sel { background: var(--c); color: #111; } .tg small { opacity: .75; } .clr { border-color: #8a93a8; color: #8a93a8; } .none { color: #8a93a8; font-size: 12px; }
  .items { scrollbar-color: #3a4256 #11141c; }
  .it small { color: #8b93a7; font-size: 11px; }
  .danger { color: #f0a090; }
</style>
