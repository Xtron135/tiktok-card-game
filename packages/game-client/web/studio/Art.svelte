<script lang="ts">
  import { act, call, toast, type ArtSlot, type AssetView, type ProjectSummary } from './api.svelte.ts';
  let { project, slots, categories }: { project: ProjectSummary; slots: ArtSlot[]; categories: string[] } = $props();
  let slot = $state('cards');
  let items = $state<{ id: string; name: string; assetId: string | null }[]>([]);
  let assets = $state<AssetView[]>([]);
  let q = $state('');
  const cur = $derived(slots.find((s) => s.file === slot));
  async function load() {
    const [i, a] = await Promise.all([act(call<{ items: typeof items }>('GET', `projects/${project.id}/art/${slot}`)), act(call<{ assets: AssetView[] }>('GET', `projects/${project.id}/assets`))]);
    if (i) items = i.items; if (a) assets = a.assets;
  }
  $effect(() => { void slot; void project.id; void load(); });
  const options = $derived([...assets].sort((x, y) => Number(y.category === cur?.category) - Number(x.category === cur?.category) || x.name.localeCompare(y.name)));
  const shown = $derived(q ? items.filter((i) => i.name.toLowerCase().includes(q.toLowerCase())) : items);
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
    <input class="q" placeholder="Search…" bind:value={q} />
  </div>
  <p class="muted small">Pick an image for each item, or upload one straight onto it. Changes are saved at once; press <b>Build for Live</b> to put them in the game. {categories.length ? '' : ''}</p>
  <div class="list">
    {#each shown as it (it.id)}
      <div class="item">
        <div class="pic">{#if it.assetId && thumb(it.assetId)}<img src={thumb(it.assetId)} alt="" />{:else if it.assetId}<span class="miss" title="Image not in the library">⚠</span>{:else}<span class="none">no art</span>{/if}</div>
        <div class="nm"><b>{it.name}</b><small>{it.id}</small></div>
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
  .row { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; } .row .on { background: #3a4a7a; border-color: #7c8bd0; } .q { margin-left: auto; }
  .small { font-size: 12px; margin: 8px 0; }
  .list { display: flex; flex-direction: column; gap: 6px; }
  .item { display: grid; grid-template-columns: 64px 1fr 280px auto; gap: 12px; align-items: center; padding: 6px 8px; background: #181c28; border-radius: 8px; }
  .pic { width: 64px; height: 64px; display: flex; align-items: center; justify-content: center; background: #0d0f14; border-radius: 6px; overflow: hidden; }
  .pic img { width: 100%; height: 100%; object-fit: contain; } .none { font-size: 11px; color: #667; } .miss { color: #f0c060; font-size: 24px; }
  .nm { display: flex; flex-direction: column; } .nm small { color: #8b93a7; font-size: 12px; }
  .btn { cursor: pointer; background: #2a3142; border: 1px solid #4a5570; border-radius: 8px; padding: 7px 12px; font-size: 14px; }
</style>
