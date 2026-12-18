<script lang="ts">
  /** Left column of an editor: search, the items, add / duplicate / delete. */
  import type { Item } from './content.svelte.ts';
  let { items, selected, onselect, onadd, onduplicate, ondelete, label = (x: Item) => x.name ?? x.title ?? x.id, sub = (x: Item) => x.id, addText = '+ New' }:
    { items: Item[]; selected: string | null; onselect: (id: string) => void; onadd: () => void; onduplicate?: (id: string) => void; ondelete?: (id: string) => void;
      label?: (x: Item) => string; sub?: (x: Item) => string; addText?: string } = $props();
  let q = $state('');
  let confirm = $state<string | null>(null);
  const shown = $derived(items.filter((x) => !q || `${label(x)} ${x.id} ${sub(x)}`.toLowerCase().includes(q.toLowerCase())));
  function del(id: string) { if (confirm !== id) { confirm = id; setTimeout(() => (confirm = null), 3000); return; } confirm = null; ondelete?.(id); }
</script>

<div class="pane">
  <div class="row"><input placeholder="Search…" bind:value={q} /><button class="primary" onclick={onadd}>{addText}</button></div>
  <div class="items">
    {#each shown as x (x.id)}
      <button class="it" class:on={x.id === selected} onclick={() => onselect(x.id)}><b>{label(x)}</b><small>{sub(x)}</small></button>
    {/each}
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
  .it { text-align: left; display: flex; flex-direction: column; padding: 6px 10px; } .it.on { background: #2f3d63; border-color: #7c8bd0; }
  .it small { color: #8b93a7; font-size: 11px; }
  .danger { color: #f0a090; }
</style>
