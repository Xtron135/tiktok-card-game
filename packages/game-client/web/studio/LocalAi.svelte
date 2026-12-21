<script lang="ts">
  /** "Local AI (this PC)": one-click install of a portable ComfyUI + FLUX.2 klein 9B into .local-ai, start/stop, storage. */
  import { onMount } from 'svelte';
  import { act, call, toast } from './api.svelte.ts';
  import type { AiSettings } from './ai.svelte.ts';
  let { s, patch }: { s: AiSettings; patch: (p: Record<string, unknown>, ok?: string) => Promise<void> } = $props();

  type Gpu = { name: string; vramMB: number; driver: string; cuda: number | null };
  type Model = { id: string; name: string; kind: string; file: string; bytes: number; note: string; licence: string; installed: boolean };
  type Task = { kind: string; label: string; phase: string; done: number; total: number; error?: string; startedAt: number; finished?: boolean };
  type State = {
    platformOk: boolean; gpu: Gpu | null; gpuError?: string; package: 'cu130' | 'cu126'; installed: boolean; version: string | null; dir: string;
    diskFreeBytes: number | null; needBytes: number; running: boolean; external: boolean; starting: boolean; port: number; startError?: string;
    task: Task | null; models: Model[]; ready: boolean; missingBytes: number; usedBytes: number;
  };
  const PKG = { cu130: { label: 'CUDA 13', bytes: 2_061_674_932 }, cu126: { label: 'CUDA 12.6 (older driver)', bytes: 1_953_377_203 } };
  const EXTRACTED = 5_800_000_000;

  let st = $state<State | null>(null);
  let log = $state<string[] | null>(null);
  let speed = $state(0);
  let last = { done: 0, at: 0 };
  let timer: ReturnType<typeof setTimeout> | null = null;

  const gb = (n: number | null | undefined) => (typeof n === 'number' ? `${(n / 1e9).toFixed(n >= 1e10 ? 0 : 1)} GB` : '-');
  const working = $derived(!!st?.task && !st.task.finished);
  const modelBytes = $derived(st ? st.models.reduce((n, m) => n + m.bytes, 0) : 0);
  const downloadBytes = $derived(st ? PKG[st.package].bytes + modelBytes : 0);
  const diskBytes = $derived(EXTRACTED + modelBytes);
  const enoughDisk = $derived(!st || st.diskFreeBytes == null || st.diskFreeBytes >= st.needBytes);
  async function delItem(m: Model) {
    if (!confirm(`Delete ${m.name} (${m.bytes ? gb(m.bytes) : 'add-on'})?\nFLUX.2 klein can't draw until you download it again.`)) return;
    if (await post('item-remove', { id: m.id }, `${m.name} deleted`)) await patch({});
  }

  async function load() {
    const r = await call<State>('GET', 'ai/local').catch((e) => { toast.show((e as Error).message, true); return null; });
    if (!r) return;
    const t = r.task;
    if (t && !t.finished) {
      const now = Date.now();
      if (last.at && t.done >= last.done) speed = speed * 0.6 + ((t.done - last.done) / ((now - last.at) / 1000)) * 0.4;
      last = { done: t.done, at: now };
    } else { speed = 0; last = { done: 0, at: 0 }; }
    const wasWorking = st?.task && !st.task.finished;
    st = r;
    if (wasWorking && t?.finished) {
      if (t.error) toast.show(t.error, true);
      else toast.show(r.ready ? 'FLUX.2 klein 9B is ready ✔ Type what to draw and press Generate.' : 'Downloaded ✔');
      await patch({}); // refresh settings in the parent
    }
    if (log) void loadLog();
  }
  function schedule() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(async () => { await load(); schedule(); }, working || st?.starting ? 800 : 4000);
  }
  onMount(() => { void load().then(schedule); return () => { if (timer) clearTimeout(timer); }; });

  async function post(path: string, body: unknown = {}, ok?: string) {
    const r = await act(call<State>('POST', `ai/local/${path}`, body), ok);
    if (r) st = r;
    schedule();
    return r;
  }
  async function install() {
    if (!st) return;
    const dl = st.installed ? st.missingBytes : downloadBytes;
    if (!confirm(`Download about ${gb(dl)}${st.installed ? '' : ` and use about ${gb(diskBytes)} of disk`} in\n${st.dir}\n\nYou can keep using the Studio while it downloads (resumes if the internet drops). Continue?`)) return;
    last = { done: 0, at: 0 };
    if (await post('install')) await patch({});
  }
  async function start() { toast.show('Starting ComfyUI… (up to a minute the first time)'); await post('start', {}, 'ComfyUI is running ✔'); }
  async function remove() {
    if (!confirm(`Delete local AI (ComfyUI and FLUX.2 klein, about ${gb(st?.usedBytes)})?\nYour kept images are not affected.`)) return;
    if (await post('remove', {}, 'Local AI removed')) await patch({});
  }
  async function loadLog() { const r = await call<{ lines: string[] }>('GET', 'ai/local/log').catch(() => null); if (r) log = r.lines; }
</script>

{#if st}
  <div class="local">
    <div class="row head">
      <b>🖥 Local AI on this PC</b>
      {#if st.installed}
        {#if st.starting}<span class="pill warn">● Starting…</span>
        {:else if st.running}<span class="pill ok">● Running{st.external ? ' (started outside the Studio)' : ''}</span>
        {:else}<span class="pill">● Stopped</span>{/if}
        <span class="small muted">ComfyUI {st.version} · {st.package === 'cu130' ? 'CUDA 13' : 'CUDA 12.6'}</span>
      {/if}
    </div>

    {#if st.gpu}<p class="small">GPU: <b>{st.gpu.name}</b>, {(st.gpu.vramMB / 1024).toFixed(0)} GB VRAM, driver {st.gpu.driver}{st.gpu.cuda ? ` (CUDA ${st.gpu.cuda})` : ''}</p>
    {:else}<p class="small bad">⚠ {st.gpuError ?? 'No NVIDIA GPU found.'}</p>{/if}

    {#if working && st.task}
      <div class="task">
        <span>{st.task.phase}</span>
        <div class="bar"><i style:width="{st.task.total ? Math.min(100, (st.task.done / st.task.total) * 100) : 3}%"></i></div>
        <span class="small muted">
          {#if st.task.total > 100}{gb(st.task.done)} of {gb(st.task.total)}{speed > 0 ? ` · ${(speed / 1e6).toFixed(1)} MB/s · about ${Math.max(1, Math.round((st.task.total - st.task.done) / speed / 60))} min left` : ''}
          {:else if st.task.total === 100}{st.task.done}%{/if}
        </span>
        <button class="small-btn" onclick={() => post('cancel')}>Cancel</button>
      </div>
    {:else if st.task?.error}
      <p class="small bad">⚠ {st.task.error}</p>
    {/if}

    {#if !st.installed}
      {#if !working}
        <p class="small">One click installs everything the Studio needs to make images <b>on your own GPU</b> with <b>FLUX.2 klein 9B</b>: understands normal sentences, and with a reference picture keeps the same character in a new pose. Free, no account, no limits, nothing leaves the PC. No Python or admin rights needed.</p>
        <table class="dl">
          <tbody>
            <tr><td>ComfyUI {PKG[st.package].label} (portable, pinned version)</td><td>{gb(PKG[st.package].bytes)}</td><td class="muted">{gb(EXTRACTED)} on disk</td></tr>
            {#each st.models as m}<tr><td>{m.name} <span class="muted">· {m.note}</span></td><td>{m.bytes ? gb(m.bytes) : 'small'}</td><td class="muted">{m.licence}</td></tr>{/each}
            <tr class="tot"><td>Total</td><td>{gb(downloadBytes)} download</td><td>{gb(diskBytes)} on disk</td></tr>
          </tbody>
        </table>
        <p class="small muted">Goes into <code>{st.dir}</code> (not in git). Free space on this drive: <b class:bad={!enoughDisk}>{gb(st.diskFreeBytes)}</b>{enoughDisk ? '' : ` (need about ${gb(st.needBytes)} while installing)`}. Downloads resume if the internet drops.</p>
        <div class="row">
          <button class="primary" disabled={!st.gpu || !enoughDisk || !st.platformOk} onclick={install}>⬇ Install local AI</button>
          {#if s.comfyui.managed}<button class="link" onclick={() => patch({ comfyui: { managed: false } })}>I run ComfyUI myself</button>{/if}
        </div>
      {/if}
    {:else}
      {#if !s.comfyui.managed}
        <div class="row"><button class="primary" onclick={async () => { await post('use'); await patch({}); }}>Use the Studio's local AI</button><span class="small muted">You are using your own ComfyUI address below.</span></div>
      {:else}
        <div class="row">
          {#if st.running && !st.external}<button onclick={() => post('stop', {}, 'ComfyUI stopped (GPU memory freed)')}>■ Stop</button>
          {:else if !st.running && st.ready}<button disabled={st.starting} onclick={start}>▶ Start now</button>{/if}
          <span class="small muted">It starts by itself when you press Generate and stops when the Studio closes or you press ▶ Play.</span>
        </div>
        {#if st.startError && !st.running}<p class="small bad">⚠ {st.startError}</p>{/if}
        {#if !st.ready}
          <div class="row">
            <button class="primary" disabled={working || !enoughDisk} onclick={install}>⬇ Download FLUX.2 klein 9B ({gb(st.missingBytes)})</button>
            <span class="small muted">Free on this drive: <b class:bad={!enoughDisk}>{gb(st.diskFreeBytes)}</b>. Downloads resume if the internet drops.</span>
          </div>
        {:else}
          <p class="small">🎨 Draws with <b>FLUX.2 klein 9B</b>: 4 steps, about 1.5-4 min per picture on a 4 GB GPU (the first picture after Start also loads the model, a bit longer). With a 🎯 reference it keeps the same character; say the new pose in your words.</p>
        {/if}
        <div class="row">
          <label>GPU memory<select value={s.comfyui.vram} onchange={(e) => patch({ comfyui: { vram: (e.currentTarget as HTMLSelectElement).value } }, 'Saved. Press Stop, then Generate, to use it.')}>
            <option value="auto">auto (low-VRAM mode on 6 GB or less)</option><option value="low">low-VRAM mode (safest)</option><option value="normal">normal (8 GB+)</option>
          </select></label>
        </div>
      {/if}

      <details open={!st.ready}>
        <summary class="small">📦 Storage · Local AI uses <b>{gb(st.usedBytes)}</b> · free on this drive {gb(st.diskFreeBytes)}</summary>
        <table class="dl">
          <tbody>
            <tr class="grp"><td colspan="3">FLUX.2 klein 9B needs all of these</td></tr>
            {#each st.models as m (m.id)}
              <tr>
                <td><b>{m.name}</b><br /><span class="muted small">{m.note} · {m.licence}</span></td>
                <td>{m.bytes ? gb(m.bytes) : 'small'}</td>
                <td>{#if m.installed}<span class="okc">✔</span> <button class="small-btn danger" disabled={working} onclick={() => delItem(m)}>🗑 Delete</button>{:else}<button class="small-btn" disabled={working} onclick={() => post('model', { id: m.id })}>⬇ Download</button>{/if}</td>
              </tr>
            {/each}
            <tr><td>ComfyUI {st.version} (the engine)</td><td>{gb(EXTRACTED)}</td><td class="muted">removed with "Remove local AI"</td></tr>
          </tbody>
        </table>
        <p class="small muted">Model licence: FLUX Non-Commercial for the model itself; the pictures you make may be used, also commercially.</p>
      </details>
      <div class="row">
        <button class="small-btn" onclick={() => (log ? (log = null) : loadLog())}>{log ? 'Hide log' : 'Show log'}</button>
        <button class="small-btn danger" disabled={working} onclick={remove}>🗑 Remove local AI</button>
      </div>
      {#if log}<pre class="log">{log.join('\n') || '(empty: ComfyUI has not been started yet)'}</pre>{/if}
    {/if}
  </div>
{/if}

<style>
  .local { background: #161b28; border: 1px solid #2f3850; border-radius: 10px; padding: 10px 12px; margin: 8px 0; display: flex; flex-direction: column; gap: 6px; }
  .row { display: flex; gap: 10px; align-items: end; flex-wrap: wrap; } .head { align-items: center; }
  label { display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: #b8bfd0; }
  .small { font-size: 12px; margin: 0; } .muted { color: #8b93a7; } .okc { color: #8fdc9a; } .bad { color: #f0a060; }
  .pill { font-size: 12px; padding: 2px 8px; border-radius: 10px; background: #2a3142; color: #b8bfd0; } .pill.ok { background: #1e3a28; color: #8fdc9a; } .pill.warn { background: #3a331e; color: #f0d060; }
  .task { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; font-size: 13px; }
  .bar { width: 260px; height: 10px; background: #2a3142; border-radius: 5px; overflow: hidden; } .bar i { display: block; height: 100%; background: #5fc07a; transition: width 0.5s; }
  .dl { border-collapse: collapse; font-size: 12px; width: 100%; } .dl td { padding: 4px 8px 4px 0; border-top: 1px solid #262d3d; vertical-align: top; } .dl .tot td { font-weight: 700; }
  .small-btn { font-size: 12px; padding: 3px 8px; } .danger { color: #f0a060; }
  .grp td { font-weight: 700; color: #ffd75e; padding-top: 10px; border-top: none; }
  .link { background: none; border: none; color: #9fc0f0; padding: 0; cursor: pointer; text-decoration: underline; font-size: 12px; }
  .log { max-height: 220px; overflow: auto; background: #0d0f14; padding: 8px; font-size: 11px; border-radius: 6px; white-space: pre-wrap; margin: 0; }
  details summary { cursor: pointer; }
  code { font-size: 11px; }
</style>
