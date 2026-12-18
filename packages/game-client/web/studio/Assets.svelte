<script lang="ts">
  import { act, call, toast, type AssetView, type ProjectSummary } from './api.svelte.ts';
  import { aiDraft } from './ai.svelte.ts';
  let { project, categories, onmore }: { project: ProjectSummary; categories: string[]; onmore?: () => void } = $props();
  function useAsRef(a: AssetView) { aiDraft.value = { prompt: '', category: a.category, shape: a.ai?.shape ?? (a.height > a.width * 1.15 ? 'portrait' : a.width > a.height * 1.15 ? 'landscape' : 'square'), parent: a.id, ref: { ref: { asset: a.id }, url: `/api/projects/${project.id}/assets/${a.id}/thumb?v=${a.updatedAt}`, label: a.name } }; onmore?.(); }
  function moreLike(a: AssetView) { if (!a.ai) return; aiDraft.value = { prompt: a.ai.prompt, category: a.category, shape: a.ai.shape, parent: a.id }; onmore?.(); }
  let assets = $state<AssetView[]>([]);
  let filter = $state('all');
  let uploadCat = $state('cards');
  let sel = $state<AssetView | null>(null);
  let drag = $state(false);
  let busy = $state(false);
  let stamp = $state(Date.now());
  let confirmDel = $state(false);

  async function load() { const r = await act(call<{ assets: AssetView[] }>('GET', `projects/${project.id}/assets`)); if (r) { assets = r.assets; if (sel) sel = assets.find((a) => a.id === sel!.id) ?? null; } }
  $effect(() => { void project.id; void load(); });
  const SORTS = { name: 'Name A–Z', nameDesc: 'Name Z–A', newest: 'Newest first', oldest: 'Oldest first', type: 'Type', unused: 'Unused first', used: 'Most used', size: 'Biggest file', ai: 'AI images first' } as const;
  let sort = $state<keyof typeof SORTS>((localStorage.getItem('tcg.assets.sort') as keyof typeof SORTS) || 'name');
  let q = $state('');
  $effect(() => { localStorage.setItem('tcg.assets.sort', sort); });
  const byName = (a: AssetView, b: AssetView) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
  const shown = $derived.by(() => {
    const list = assets.filter((a) => (filter === 'all' || a.category === filter) && (!q || `${a.name} ${a.id} ${a.note} ${a.ai?.prompt ?? ''}`.toLowerCase().includes(q.toLowerCase())));
    return list.sort((a, b) =>
      sort === 'nameDesc' ? byName(b, a)
      : sort === 'newest' ? b.updatedAt.localeCompare(a.updatedAt)
      : sort === 'oldest' ? a.updatedAt.localeCompare(b.updatedAt)
      : sort === 'type' ? categories.indexOf(a.category) - categories.indexOf(b.category) || byName(a, b)
      : sort === 'unused' ? a.usedBy.length - b.usedBy.length || byName(a, b)
      : sort === 'used' ? b.usedBy.length - a.usedBy.length || byName(a, b)
      : sort === 'size' ? b.bytes - a.bytes
      : sort === 'ai' ? Number(b.source === 'ai') - Number(a.source === 'ai') || byName(a, b)
      : byName(a, b));
  });

  async function upload(files: FileList | File[]) {
    busy = true;
    let n = 0;
    for (const f of [...files]) {
      const r = await act(call('POST', `projects/${project.id}/assets`, await f.arrayBuffer(), { 'x-filename': encodeURIComponent(f.name), 'x-category': uploadCat }));
      if (r) n++;
    }
    busy = false;
    if (n) toast.show(`${n} image${n > 1 ? 's' : ''} added`);
    await load();
  }
  async function replace(e: Event) {
    const f = (e.currentTarget as HTMLInputElement).files?.[0];
    if (!f || !sel) return;
    if (await act(call('POST', `projects/${project.id}/assets/${sel.id}/replace`, await f.arrayBuffer()), 'Image replaced. Build again to see it in the game.')) { stamp = Date.now(); await load(); }
  }
  async function save() { if (sel && await act(call('PATCH', `projects/${project.id}/assets/${sel.id}`, { name: sel.name, category: sel.category, note: sel.note }), 'Saved')) await load(); }
  async function del() {
    if (!sel) return;
    if (!confirmDel) { confirmDel = true; setTimeout(() => (confirmDel = false), 3000); return; }
    confirmDel = false;
    if (await act(call('DELETE', `projects/${project.id}/assets/${sel.id}`), 'Deleted')) { sel = null; await load(); }
  }
  const kb = (b: number) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.round(b / 1024)} KB`);
</script>

<section class="card drop" class:drag ondragover={(e) => { e.preventDefault(); drag = true; }} ondragleave={() => (drag = false)} ondrop={(e) => { e.preventDefault(); drag = false; if (e.dataTransfer?.files.length) void upload(e.dataTransfer.files); }} aria-label="Upload images">
  <h2>Add images</h2>
  <div class="row">
    <label>Type<select bind:value={uploadCat}>{#each categories as c}<option value={c}>{c}</option>{/each}</select></label>
    <label class="btn">{busy ? 'Uploading…' : 'Choose files…'}<input type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/avif" multiple hidden onchange={(e) => { const f = (e.currentTarget as HTMLInputElement).files; if (f) void upload(f); }} /></label>
    <span class="muted small">or drag & drop here. PNG, JPG, WebP, GIF, AVIF up to 25 MB. Originals are kept; the game gets a small WebP copy when you build.</span>
  </div>
</section>

<div class="split">
  <section class="card">
    <div class="row"><h2>Library ({assets.length})</h2>
      <select bind:value={filter}><option value="all">All types</option>{#each categories as c}<option value={c}>{c}</option>{/each}</select>
      <label class="inl">Sort <select bind:value={sort}>{#each Object.entries(SORTS) as [k, v]}<option value={k}>{v}</option>{/each}</select></label>
      <input class="srch" placeholder="Search…" bind:value={q} />
    </div>
    <div class="grid">
      {#each shown as a (a.id)}
        <button class="tile" class:on={sel?.id === a.id} onclick={() => (sel = { ...a })}>
          <img src="/api/projects/{project.id}/assets/{a.id}/thumb?v={a.updatedAt}{stamp}" alt="" loading="lazy" />
          <b>{a.source === 'ai' ? '🤖 ' : ''}{a.name}</b><small>{a.category} · {a.width}×{a.height}</small>
          <small class:unused={!a.usedBy.length}>{a.usedBy.length ? `used ×${a.usedBy.length}` : 'unused'}{a.warnings.some((w) => w.level === 'warning') ? ' · ⚠' : ''}</small>
        </button>
      {:else}<p class="muted">No images yet.</p>{/each}
    </div>
  </section>
  {#if sel}
    <section class="card side">
      <h2>{sel.id}</h2>
      <img class="big" src="/api/projects/{project.id}/assets/{sel.id}/thumb?v={sel.updatedAt}{stamp}" alt="" />
      <label>Name<input bind:value={sel.name} /></label>
      <label>Type<select bind:value={sel.category}>{#each categories as c}<option value={c}>{c}</option>{/each}</select></label>
      <label>Note (source, licence…)<input bind:value={sel.note} /></label>
      <p class="small muted">{sel.width}×{sel.height} · {sel.format} · {kb(sel.bytes)} · ~{sel.decodedMB} MB in memory</p>
      {#each sel.warnings as w}<p class="small warn">{w.level === 'warning' ? '⚠' : 'ℹ'} {w.message}</p>{/each}
      {#if sel.ai}
        <div class="aibox small"><b>🤖 AI image</b> · {sel.ai.provider} · {sel.ai.model} · seed {sel.ai.seed}<br /><i>{sel.ai.prompt}</i>{#if sel.ai.parent}<br />more like {sel.ai.parent}{/if}
          <button class="primary" onclick={() => moreLike(sel!)}>✨ More like this</button></div>
      {/if}
      <button onclick={() => useAsRef(sel!)} title="Open AI art with this image as reference: new poses of the same character">🎯 Use as AI reference</button>
      <p class="small">{sel.usedBy.length ? `Used by: ${sel.usedBy.join(', ')}` : 'Not used yet (assign it in the Art tab).'}</p>
      <div class="row">
        <button class="primary" onclick={save}>Save</button>
        <label class="btn">Replace image…<input type="file" accept="image/*" hidden onchange={replace} /></label>
        <button class="danger" onclick={del} disabled={sel.usedBy.length > 0} title={sel.usedBy.length ? 'Remove it from cards/monsters first' : ''}>{confirmDel ? 'Sure?' : 'Delete'}</button>
      </div>
    </section>
  {/if}
</div>

<style>
  .row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; } .row h2 { margin: 0; }
  label { display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: #b8bfd0; }
  .btn { display: inline-block; cursor: pointer; color: inherit; background: #2a3142; border: 1px solid #4a5570; border-radius: 8px; padding: 7px 12px; font-size: 15px; }
  .drop.drag { border-color: #7c8bd0; background: #1b2238; }
  .split { display: grid; grid-template-columns: 1fr 340px; gap: 14px; align-items: start; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 10px; margin-top: 10px; }
  .tile { display: flex; flex-direction: column; gap: 3px; padding: 8px; text-align: left; } .tile.on { border-color: #ffd75e; }
  .tile img { width: 100%; height: 110px; object-fit: contain; background: #0d0f14; border-radius: 6px; }
  .tile b { font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .tile small { font-size: 11px; color: #8b93a7; } .unused { color: #c9a060 !important; }
  .side { display: flex; flex-direction: column; gap: 8px; position: sticky; top: 10px; }
  .big { width: 100%; max-height: 260px; object-fit: contain; background: #0d0f14; border-radius: 8px; }
  .small { font-size: 12px; margin: 0; } .warn { color: #f0c060; }
  .inl { flex-direction: row; align-items: center; gap: 6px; } .srch { margin-left: auto; }
  .aibox { background: #1a2030; border: 1px solid #3a4560; border-radius: 8px; padding: 8px; display: flex; flex-direction: column; gap: 6px; word-break: break-word; }
</style>
