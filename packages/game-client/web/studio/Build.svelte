<script lang="ts">
  import { act, call, toast, type BuildManifest, type ProjectSummary, type Report } from './api.svelte.ts';
  let { project, live, onchange }: { project: ProjectSummary; live: boolean; onchange: () => void } = $props();
  let rep = $state<Report | null>(null);
  let builds = $state<BuildManifest[]>([]);
  let latest = $state<string | null>(null);
  let busy = $state(false);
  let showInfo = $state(false);
  async function loadBuilds() { const r = await act(call<{ builds: { latest: string | null; builds: BuildManifest[] } }>('GET', `projects/${project.id}`)); if (r) { builds = r.builds.builds; latest = r.builds.latest; } }
  $effect(() => { void project.id; void loadBuilds(); void validate(); });
  async function validate() { busy = true; const r = await act(call<Report>('POST', `projects/${project.id}/validate`)); if (r) rep = r; busy = false; }
  async function build() {
    busy = true;
    try {
      const r = await call<{ buildId: string; report: Report; encoded: number; cached: number; ms: number; media: number }>('POST', `projects/${project.id}/build`);
      rep = r.report;
      toast.show(`Built ${r.buildId} in ${(r.ms / 1000).toFixed(1)} s (${r.media} images: ${r.encoded} new, ${r.cached} cached).${live ? ' Restart the game (run.bat game) to use it.' : ''}`);
      await loadBuilds(); onchange();
    } catch (e) {
      const d = (e as Error & { data?: { report?: Report } }).data;
      if (d?.report) rep = d.report;
      toast.show((e as Error).message, true);
    }
    busy = false;
  }
  async function use(id: string) { if (await act(call('POST', `projects/${project.id}/builds/${id}`), `Live will use build ${id}`)) { await loadBuilds(); onchange(); } }
  const shown = $derived(rep ? rep.issues.filter((i) => showInfo || i.level !== 'info') : []);
</script>

<section class="card">
  <div class="row">
    <button onclick={validate} disabled={busy}>Check project</button>
    <button class="primary" onclick={build} disabled={busy || (rep !== null && !rep.ok)}>{busy ? 'Working…' : '🚀 Build for Live'}</button>
    {#if rep}<span class:ok={rep.ok} class:bad={!rep.ok} class="sum">{rep.ok ? '✓ Ready to build' : `✗ ${rep.errors} error(s) to fix`} · {rep.warnings} warning(s)</span>{/if}
    <label class="chk"><input type="checkbox" bind:checked={showInfo} /> show info</label>
  </div>
  {#if rep}
    <p class="muted small">{Object.entries(rep.stats).map(([k, v]) => `${v} ${k}`).join(' · ')}</p>
    <div class="issues">
      {#each shown as i}<div class="iss {i.level}"><b>{i.level === 'error' ? '✗' : i.level === 'warning' ? '⚠' : 'ℹ'} {i.where}</b> {i.message}</div>
      {:else}<p class="muted">No problems found.</p>{/each}
    </div>
  {/if}
</section>

<section class="card">
  <h2>Builds</h2>
  <p class="muted small">The game ({live ? 'this project is used for LIVE' : 'set "Use for LIVE" in Overview to play this project'}) loads the build marked ★ when it starts, and makes a fresh build by itself first if you saved changes after it. Older builds stay for rollback (last 5).</p>
  {#each builds as b (b.buildId)}
    <div class="b"><span>{b.buildId === latest ? '★' : ''}</span><code>{b.buildId}</code><span class="muted">{new Date(b.createdAt).toLocaleString()} · {Object.keys(b.media).length} images · {b.warnings} warnings</span>
      {#if b.buildId !== latest}<button onclick={() => use(b.buildId)}>Use this build</button>{/if}</div>
  {:else}<p class="muted">Not built yet.</p>{/each}
</section>

<style>
  .row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
  .sum.ok { color: #7fd48a; } .sum.bad { color: #f08a8a; } .chk { display: flex; gap: 4px; align-items: center; font-size: 13px; margin-left: auto; }
  .small { font-size: 12px; margin: 8px 0; }
  .issues { max-height: 420px; overflow-y: auto; }
  .iss { padding: 5px 8px; margin: 3px 0; border-radius: 6px; background: #181c28; font-size: 13px; border-left: 4px solid #556; }
  .iss.error { border-left-color: #e05555; } .iss.warning { border-left-color: #f0c060; } .iss.info { border-left-color: #5a7fb0; color: #b8bfd0; }
  .b { display: flex; gap: 10px; align-items: center; padding: 5px 0; border-bottom: 1px solid #1f2433; font-size: 14px; }
</style>
