<script lang="ts">
  import { onMount } from 'svelte';
  import { act, call, toast, type ArtSlot, type ProjectSummary } from './api.svelte.ts';
  import Overview from './Overview.svelte';
  import Assets from './Assets.svelte';
  import Art from './Art.svelte';
  import Build from './Build.svelte';

  let projects = $state<ProjectSummary[]>([]);
  let liveProject = $state<string | null>(null);
  let selected = $state<string | null>(null);
  let tab = $state<'overview' | 'assets' | 'art' | 'build'>('overview');
  let slots = $state<ArtSlot[]>([]);
  let categories = $state<string[]>([]);
  let newName = $state('');
  let online = $state(true);
  let fileInput: HTMLInputElement | undefined = $state();

  async function refresh(select?: string) {
    try {
      const r = await call<{ projects: ProjectSummary[]; liveProject: string | null }>('GET', 'projects');
      projects = r.projects; liveProject = r.liveProject; online = true;
      if (select) selected = select;
      if (!selected || !projects.some((p) => p.id === selected)) selected = projects[0]?.id ?? null;
    } catch { online = false; }
  }
  onMount(async () => {
    await refresh();
    const info = await act(call<{ artSlots: ArtSlot[]; categories: string[] }>('GET', 'info'));
    if (info) { slots = info.artSlots; categories = info.categories; }
  });
  async function create() {
    const p = await act(call<ProjectSummary>('POST', 'projects', { name: newName.trim() || 'My Game' }), 'Project created from the starter');
    if (p) { newName = ''; await refresh(p.id); tab = 'overview'; }
  }
  async function importPack(e: Event) {
    const f = (e.currentTarget as HTMLInputElement).files?.[0];
    if (!f) return;
    const r = await act(call<{ project: ProjectSummary; skipped: string[] }>('POST', 'import', await f.arrayBuffer()));
    if (r) { toast.show(`Imported as "${r.project.name}"${r.skipped.length ? ` (${r.skipped.length} unknown files skipped)` : ''}`); await refresh(r.project.id); }
    if (fileInput) fileInput.value = '';
  }
  const cur = $derived(projects.find((p) => p.id === selected) ?? null);
</script>

<div class="studio">
  <aside>
    <h1>🎨 Studio</h1>
    <p class="muted small">Edit here, then <b>Build for Live</b>. A running LIVE is never changed by Studio.</p>
    <div class="new"><input placeholder="New project name" bind:value={newName} onkeydown={(e) => e.key === 'Enter' && create()} /><button class="primary" onclick={create}>New</button></div>
    <label class="imp">⬆ Import .tcgpack<input type="file" accept=".tcgpack,.zip" bind:this={fileInput} onchange={importPack} hidden /></label>
    <div class="list">
      {#each projects as p (p.id)}
        <button class="proj" class:on={p.id === selected} onclick={() => (selected = p.id)}>
          <b>{p.name}</b>{#if p.id === liveProject}<span class="live">LIVE</span>{/if}
          <small>{p.id} · {p.latestBuild ? `built ${p.latestBuild.slice(0, 8)}` : 'not built'}</small>
          {#if p.error}<small class="err">⚠ {p.error}</small>{/if}
        </button>
      {:else}
        <p class="muted">No projects yet. Type a name and press New: you get a copy of the starter game to change.</p>
      {/each}
    </div>
  </aside>
  <main>
    {#if !online}<div class="offline">Studio server not running. Start it with run.bat (menu "Studio").</div>{/if}
    {#if cur}
      <nav>
        {#each [['overview', 'Overview'], ['assets', 'Assets'], ['art', 'Art'], ['build', 'Validate & Build']] as [id, label]}
          <button class:on={tab === id} onclick={() => (tab = id as typeof tab)}>{label}</button>
        {/each}
        <span class="title">{cur.name}</span>
      </nav>
      {#key cur.id}
        {#if tab === 'overview'}<Overview project={cur} live={liveProject === cur.id} onchange={(id?: string) => refresh(id)} />
        {:else if tab === 'assets'}<Assets project={cur} {categories} />
        {:else if tab === 'art'}<Art project={cur} {slots} {categories} />
        {:else}<Build project={cur} live={liveProject === cur.id} onchange={() => refresh()} />{/if}
      {/key}
    {/if}
  </main>
  {#if toast.text}<div class="toast" class:err={toast.error}>{toast.text}</div>{/if}
</div>

<style>
  .studio { display: grid; grid-template-columns: 300px 1fr; min-height: 100%; }
  aside { background: #11141c; border-right: 1px solid #2a3142; padding: 16px; display: flex; flex-direction: column; gap: 10px; }
  h1 { font-size: 22px; margin: 0; } .small { font-size: 12px; margin: 0; }
  .new { display: flex; gap: 6px; } .new input { flex: 1; min-width: 0; }
  .imp { cursor: pointer; color: #9fc0f0; font-size: 14px; }
  .list { display: flex; flex-direction: column; gap: 6px; overflow-y: auto; }
  .proj { text-align: left; display: flex; flex-direction: column; gap: 2px; } .proj.on { background: #2f3d63; border-color: #7c8bd0; }
  .proj small { color: #8b93a7; font-size: 12px; } .proj .err { color: #f0c060; }
  .live { display: inline-block; margin-left: 6px; font-size: 11px; background: #8a2a2a; padding: 1px 6px; border-radius: 5px; vertical-align: middle; }
  main { padding: 16px 22px 60px; min-width: 0; }
  nav { display: flex; gap: 6px; align-items: center; margin-bottom: 14px; } nav .on { background: #3a4a7a; border-color: #7c8bd0; }
  .title { margin-left: auto; font-weight: 700; font-size: 18px; }
  .offline { background: #6f2f2f; padding: 10px 14px; border-radius: 8px; margin-bottom: 12px; }
  .toast { position: fixed; bottom: 18px; left: 50%; transform: translateX(-50%); background: #24402c; border: 1px solid #4fae66; padding: 10px 18px; border-radius: 10px; max-width: 80vw; z-index: 50; }
  .toast.err { background: #6f2f2f; border-color: #ae4f4f; }
  :global(.card) { background: #141824; border: 1px solid #2a3142; border-radius: 12px; padding: 14px 16px; margin-bottom: 14px; }
  :global(.card h2) { font-size: 17px; margin: 0 0 10px; }
</style>
