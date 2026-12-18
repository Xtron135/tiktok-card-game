<script lang="ts">
  import { act, call, type ProjectSummary } from './api.svelte.ts';
  let { project, live, onchange }: { project: ProjectSummary; live: boolean; onchange: (id?: string) => void } = $props();
  let name = $state(''), description = $state(''), hero = $state('');
  let heroes = $state<{ id: string; name: string }[]>([]);
  let confirmDel = $state(false);
  $effect(() => {
    void (async () => {
      const r = await act(call<{ manifest: { name: string; description?: string; defaultCharacter: string } }>('GET', `projects/${project.id}`));
      if (r) { name = r.manifest.name; description = r.manifest.description ?? ''; hero = r.manifest.defaultCharacter; }
      const h = await act(call<{ items: { id: string; name: string }[] }>('GET', `projects/${project.id}/art/characters`));
      if (h) heroes = h.items;
    })();
  });
  async function save() { if (await act(call('PATCH', `projects/${project.id}`, { name, description, defaultCharacter: hero }), 'Saved')) onchange(); }
  async function dup() { const p = await act(call<ProjectSummary>('POST', `projects/${project.id}/duplicate`, {}), 'Duplicated'); if (p) onchange(p.id); }
  async function useLive() { if (await act(call('POST', `projects/${project.id}/use-live`), 'This project will be used the next time you start the game (run.bat game)')) onchange(); }
  async function del() {
    if (!confirmDel) { confirmDel = true; setTimeout(() => (confirmDel = false), 3000); return; }
    if (await act(call('DELETE', `projects/${project.id}`), 'Moved to userdata\\trash (you can get it back from there)')) onchange();
  }
</script>

<section class="card">
  <h2>Project</h2>
  <div class="form">
    <label>Name<input bind:value={name} maxlength="100" /></label>
    <label>Starting hero<select bind:value={hero}>{#each heroes as h (h.id)}<option value={h.id}>{h.name}</option>{/each}</select></label>
    <label class="wide">Description<textarea rows="3" bind:value={description} maxlength="2000"></textarea></label>
  </div>
  <button class="primary" onclick={save}>Save</button>
  <p class="muted small">Folder: projects\{project.id}\ · id stays the same when you rename.</p>
</section>

<section class="card">
  <h2>Use, share, copy</h2>
  <div class="row">
    <button class:primary={!live} onclick={useLive} disabled={live}>{live ? '✓ Used for LIVE' : 'Use for LIVE'}</button>
    <a class="btn" href="/api/projects/{project.id}/export" download="{project.id}.tcgpack">⬇ Export .tcgpack</a>
    <button onclick={dup}>Duplicate</button>
    <button class="danger" onclick={del}>{confirmDel ? 'Sure? Delete' : 'Delete'}</button>
  </div>
  <p class="muted small">"Use for LIVE" picks which project <b>run.bat game</b> loads. When you start the game it rebuilds this project by itself if you saved changes since the last build, so edits (gift rules, cards, art) are always in. A game that is already running needs a restart. Export makes one file with content, gift rules and images (no viewer data, no builds) that you can import on another PC.</p>
</section>

<style>
  .form { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 10px; } .wide { grid-column: 1 / -1; }
  label { display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: #b8bfd0; }
  textarea { font: inherit; color: inherit; background: #10131b; border: 1px solid #3a4258; border-radius: 8px; padding: 7px 10px; resize: vertical; }
  .row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  .btn { color: inherit; text-decoration: none; background: #2a3142; border: 1px solid #4a5570; border-radius: 8px; padding: 7px 12px; }
  .small { font-size: 12px; margin: 8px 0 0; }
</style>
