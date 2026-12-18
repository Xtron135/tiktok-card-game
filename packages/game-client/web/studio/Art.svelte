<script lang="ts">
  import { act, call, toast, type ArtSlot, type AssetView, type ProjectSummary } from './api.svelte.ts';
  import { tagColor, tagSort } from './edit/tags.ts';
  let { project, slots, categories }: { project: ProjectSummary; slots: ArtSlot[]; categories: string[] } = $props();
  let slot = $state('cards');
  let items = $state<{ id: string; name: string; assetId: string | null; text: string; tag: string; lasts?: string }[]>([]);
  let only = $state('');
  let assets = $state<AssetView[]>([]);
  let q = $state('');
  const cur = $derived(slots.find((s) => s.file === slot));
  async function load() {
    const [i, a] = await Promise.all([act(call<{ items: typeof items }>('GET', `projects/${project.id}/art/${slot}`)), act(call<{ assets: AssetView[] }>('GET', `projects/${project.id}/assets`))]);
    if (i) items = i.items; if (a) assets = a.assets;
  }
  $effect(() => { void slot; void project.id; void load(); });
  const options = $derived([...assets].sort((x, y) => Number(y.category === cur?.category) - Number(x.category === cur?.category) || x.name.localeCompare(y.name)));
  const tags = $derived([...new Set(items.map((i) => i.tag).filter(Boolean))].sort(tagSort));
  $effect(() => { void slot; only = ''; });
  const SORTS = { name: 'Name A–Z', nameDesc: 'Name Z–A', tag: 'Rarity / type', noArt: 'No art first', hasArt: 'Has art first', file: 'File order' } as const;
  let sort = $state<keyof typeof SORTS>((localStorage.getItem('tcg.art.sort') as keyof typeof SORTS) || 'name');
  $effect(() => { localStorage.setItem('tcg.art.sort', sort); });
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
  const shown = $derived.by(() => {
    const list = items.filter((i) => (!q || `${i.name} ${i.id} ${i.text}`.toLowerCase().includes(q.toLowerCase())) && (!only || i.tag === only));
    if (sort === 'file') return list;
    return [...list].sort((a, b) =>
      sort === 'nameDesc' ? byName(b, a)
      : sort === 'tag' ? tagSort(a.tag, b.tag) || byName(a, b)
      : sort === 'noArt' ? Number(!!a.assetId) - Number(!!b.assetId) || byName(a, b)
      : sort === 'hasArt' ? Number(!!b.assetId) - Number(!!a.assetId) || byName(a, b)
      : byName(a, b));
  });
  async function assign(itemId: string, assetId: string | null) {
    if (await act(call('PUT', `projects/${project.id}/art/${slot}`, { itemId, assetId }))) { const it = items.find((x) => x.id === itemId); if (it) it.assetId = assetId; }
  }
  async function uploadFor(itemId: string, e: Event) {
    const f = (e.currentTarget as HTMLInputElement).files?.[0];
    if (!f || !cur) return;
    const a = await act(call<AssetView>('POST', `projects/${project.id}/assets`, await f.arrayBuffer(), { 'x-filename': encodeURIComponent(f.name), 'x-category': cur.category }));
    if (a) { await assign(itemId, a.id); toast.show(`Uploaded and assigned "${a.name}"`); await load(); }
  }
  const thumb = (id: string) => { const a = assets.find((x) => x.id === id); return a ? `/api/projects/${project.id}/assets/${id}/thumb?v=${a.updatedAt}` : ''; };
</script>

<section class="card">
  <div class="row">
    {#each slots as s (s.file)}<button class:on={slot === s.file} onclick={() => (slot = s.file)}>{s.label}</button>{/each}
    <label class="sort q">Sort <select bind:value={sort}>{#each Object.entries(SORTS) as [k, v]}<option value={k}>{v}</option>{/each}</select></label>
    <input placeholder="Search…" bind:value={q} />
  </div>
  {#if tags.length > 1}<div class="row tags">{#each tags as t (t)}<button class="tg" class:sel={only === t} style:--c={tagColor(t)} onclick={() => (only = only === t ? '' : t)}>{t} <small>{items.filter((i) => i.tag === t).length}</small></button>{/each}</div>{/if}
  {#if slot === 'statuses'}<p class="muted small">Buffs and debuffs work the same way on the player and on monsters: whoever has it gets the effect. Their effects are fixed for now (custom buffs/debuffs come later); here you only pick their icons.</p>{/if}
  <p class="muted small">Pick an image for each item, or upload one straight onto it. Changes are saved at once; press <b>Build for Live</b> to put them in the game. {categories.length ? '' : ''}</p>
  <div class="list">
    {#each shown as it (it.id)}
      <div class="item">
        <div class="pic">{#if it.assetId && thumb(it.assetId)}<img src={thumb(it.assetId)} alt="" />{:else if it.assetId}<span class="miss" title="Image not in the library">⚠</span>{:else}<span class="none">no art</span>{/if}</div>
        <div class="nm" style:--c={tagColor(it.tag)}>
          <b>{it.name}{#if it.tag}<span class="tag">{it.tag}</span>{/if}</b>
          {#if it.text}<span class="desc">{it.text}</span>{/if}
          {#if it.lasts}<span class="lasts">⏱ {it.lasts}</span>{/if}
          <small>{it.id}</small>
        </div>
        <select value={it.assetId ?? ''} onchange={(e) => assign(it.id, e.currentTarget.value || null)}>
          <option value="">(placeholder)</option>
          {#each options as a (a.id)}<option value={a.id}>{a.name} · {a.category}</option>{/each}
          {#if it.assetId && !assets.some((a) => a.id === it.assetId)}<option value={it.assetId}>⚠ missing: {it.assetId}</option>{/if}
        </select>
        <label class="btn">Upload…<input type="file" accept="image/*" hidden onchange={(e) => uploadFor(it.id, e)} /></label>
      </div>
    {:else}<p class="muted">Nothing here.</p>{/each}
  </div>
</section>

<style>
  .row { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; } .row .on { background: #3a4a7a; border-color: #7c8bd0; } .q { margin-left: auto; } .sort { display: flex; gap: 6px; align-items: center; font-size: 13px; color: #b8bfd0; }
  .small { font-size: 12px; margin: 8px 0; }
  .list { display: flex; flex-direction: column; gap: 6px; }
  .item { display: grid; grid-template-columns: 64px 1fr 280px auto; gap: 12px; align-items: center; padding: 6px 8px; background: #181c28; border-radius: 8px; }
  .pic { width: 64px; height: 64px; display: flex; align-items: center; justify-content: center; background: #0d0f14; border-radius: 6px; overflow: hidden; }
  .pic img { width: 100%; height: 100%; object-fit: contain; } .none { font-size: 11px; color: #667; } .miss { color: #f0c060; font-size: 24px; }
  .nm { display: flex; flex-direction: column; } .nm small { color: #8b93a7; font-size: 12px; }
  .btn { cursor: pointer; background: #2a3142; border: 1px solid #4a5570; border-radius: 8px; padding: 7px 12px; font-size: 14px; }
  .nm { display: flex; flex-direction: column; gap: 2px; border-left: 4px solid var(--c); padding-left: 10px; }
  .nm b { color: var(--c); } .tag { font-size: 11px; margin-left: 8px; padding: 1px 7px; border-radius: 8px; border: 1px solid var(--c); font-weight: 500; }
  .desc { color: #d8dce6; font-size: 13px; } .lasts { color: #9fb0d0; font-size: 12px; }
  .tags { margin-top: 8px; } .tg { font-size: 12px; padding: 2px 10px; border-radius: 10px; border: 1px solid var(--c); color: var(--c); background: transparent; } .tg.sel { background: var(--c); color: #111; }
</style>
