<script lang="ts">
  /** "Local AI (this PC)": one-click install of a portable ComfyUI + models into .local-ai, start/stop, model manager. */
  import { onMount } from 'svelte';
  import { act, call, toast } from './api.svelte.ts';
  import type { AiSettings } from './ai.svelte.ts';
  let { s, patch }: { s: AiSettings; patch: (p: Record<string, unknown>, ok?: string) => Promise<void> } = $props();

  type Gpu = { name: string; vramMB: number; driver: string; cuda: number | null };
  type Family = 'sd15' | 'sdxl' | 'flux';
  type Model = { id: string; name: string; kind: string; file: string; bytes: number; note: string; licence: string; recommended: boolean; installed: boolean; family?: Family };
  type Pack = { id: 'character-sd15' | 'character-sdxl' | 'flux'; name: string; note: string; family: Family; items: string[]; installed: boolean; bytes: number; missingBytes: number };
  type Brain = { file: string; name: string; family: Family; ready: boolean; note: string };
  type Task = { kind: string; label: string; phase: string; done: number; total: number; error?: string; startedAt: number; finished?: boolean };
  type State = {
    platformOk: boolean; gpu: Gpu | null; gpuError?: string; package: 'cu130' | 'cu126'; installed: boolean; version: string | null; dir: string;
    diskFreeBytes: number | null; needBytes: number; running: boolean; external: boolean; starting: boolean; port: number; startError?: string;
    task: Task | null; models: Model[]; packs: Pack[]; brains: Brain[]; usedBytes: number; extraModels: { kind: 'checkpoint' | 'lora'; file: string; bytes: number }[];
  };
  const PKG = { cu130: { label: 'CUDA 13', bytes: 2_061_674_932 }, cu126: { label: 'CUDA 12.6 (older driver)', bytes: 1_953_377_203 } };
  const EXTRACTED = 5_800_000_000;

  let st = $state<State | null>(null);
  let log = $state<string[] | null>(null);
  let url = $state('');
  let urlName = $state('');
  let urlKind = $state<'checkpoint' | 'lora'>('checkpoint');
  let speed = $state(0);
  let last = { done: 0, at: 0 };
  let timer: ReturnType<typeof setTimeout> | null = null;

  const gb = (n: number | null | undefined) => (typeof n === 'number' ? `${(n / 1e9).toFixed(n >= 1e10 ? 0 : 1)} GB` : '-');
  const working = $derived(!!st?.task && !st.task.finished);
  const recommended = $derived(st ? st.models.filter((m) => m.recommended) : []);
  const downloadBytes = $derived(st ? PKG[st.package].bytes + recommended.reduce((n, m) => n + m.bytes, 0) : 0);
  const diskBytes = $derived(st ? EXTRACTED + recommended.reduce((n, m) => n + m.bytes, 0) : 0);
  const enoughDisk = $derived(!st || st.diskFreeBytes == null || st.diskFreeBytes >= st.needBytes);
  const lcm = $derived(st?.models.find((m) => m.id === 'lcm-sd15'));
  const FAM: Record<Family, string> = { sd15: '⚡ Fast · SD 1.5', sdxl: '✨ Quality · SDXL', flux: '🏆 Best · FLUX (slow)' };
  const brains = $derived(st?.brains ?? []);
  const fam = $derived(s.localFamily);
  const pack = (id: Pack['id']) => st?.packs.find((p) => p.id === id);
  /** Which installed model families exist (an add-on is only useful with a model of its family). */
  const haveFam = (f: Family) => brains.some((b) => b.family === f);
  async function delItem(m: Model) {
    const inUse = m.file === s.comfyui.checkpoint;
    if (!confirm(`Delete ${m.name} (${gb(m.bytes)})?${inUse ? '\nIt is the model you use now: the Studio will switch to another installed model.' : ''}\nYou can download it again later.`)) return;
    if (await post('item-remove', { id: m.id }, `${m.name} deleted`)) await patch({});
  }
  async function delPack(p: Pack) {
    if (!confirm(`Delete ${p.name}?\nParts another installed pack still needs are kept.`)) return;
    if (await post('pack-remove', { pack: p.id }, `${p.name} deleted`)) await patch({});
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
      else toast.show(t.kind === 'install' ? 'Local AI installed ✔ Type what to draw and press Generate.' : 'Model downloaded ✔');
      await patch({}); // refresh settings + model list in the parent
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
    if (!confirm(`Download about ${gb(downloadBytes)} and use about ${gb(diskBytes)} of disk in\n${st.dir}\n\nYou can keep using the Studio while it downloads. Continue?`)) return;
    last = { done: 0, at: 0 };
    if (await post('install')) await patch({});
  }
  async function start() { toast.show('Starting ComfyUI… (up to a minute the first time)'); await post('start', {}, 'ComfyUI is running ✔'); }
  async function remove() {
    if (!confirm(`Delete local AI (ComfyUI and all its models, about ${gb(st?.usedBytes)})?\nYour kept images are not affected.`)) return;
    if (await post('remove', {}, 'Local AI removed')) await patch({});
  }
  async function addUrl() {
    if (!url.trim()) return;
    if (await post('model', { url: url.trim(), ...(urlName.trim() ? { name: urlName.trim() } : {}), kind: urlKind })) { url = ''; urlName = ''; }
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
        <p class="small">One click installs everything the Studio needs to make images <b>on your own GPU</b>: free, no account, no limits, nothing leaves the PC. No Python or admin rights needed.</p>
        <table class="dl">
          <tbody>
            <tr><td>ComfyUI {PKG[st.package].label} (portable, pinned version)</td><td>{gb(PKG[st.package].bytes)}</td><td class="muted">{gb(EXTRACTED)} on disk</td></tr>
            {#each recommended as m}<tr><td>{m.name} <span class="muted">· {m.note}</span></td><td>{gb(m.bytes)}</td><td class="muted">{m.licence}</td></tr>{/each}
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
          {:else if !st.running}<button disabled={st.starting} onclick={start}>▶ Start now</button>{/if}
          <span class="small muted">It starts by itself when you press Generate and stops when the Studio closes or you press ▶ Play.</span>
        </div>
        {#if st.startError && !st.running}<p class="small bad">⚠ {st.startError}</p>{/if}
        <div class="row">
          <label>Model<select value={s.comfyui.checkpoint} onchange={(e) => patch({ comfyui: { checkpoint: (e.currentTarget as HTMLSelectElement).value } })}>
            {#each brains as b}<option value={b.file}>{FAM[b.family]} · {b.name}</option>{/each}
            {#if s.comfyui.checkpoint && !brains.some((b) => b.file === s.comfyui.checkpoint)}<option value={s.comfyui.checkpoint}>{s.comfyui.checkpoint} (not downloaded)</option>{/if}
          </select></label>
          {#if fam === 'sd15'}
          <label class="inline" title="LCM LoRA: 8 steps instead of 25">
            <input type="checkbox" checked={s.comfyui.fast} disabled={!lcm?.installed} onchange={(e) => patch({ comfyui: { fast: (e.currentTarget as HTMLInputElement).checked } })} />
            ⚡ Fast mode {lcm?.installed ? '(about 3x faster, a bit softer)' : '(download the LCM LoRA below)'}
          </label>
          {/if}
          <label>GPU memory<select value={s.comfyui.vram} onchange={(e) => patch({ comfyui: { vram: (e.currentTarget as HTMLSelectElement).value } }, 'Saved. Press Stop, then Generate, to use it.')}>
            <option value="auto">auto (low-VRAM mode on 6 GB or less)</option><option value="low">low-VRAM mode (safest)</option><option value="normal">normal (8 GB+)</option>
          </select></label>
        </div>
        {#if fam === 'sdxl'}<p class="small muted">Quality model: 1024 px, 6 steps, CFG 2 (set automatically). Uses system RAM on a 4 GB GPU, so it is slower than Fast.</p>
        {:else if fam === 'flux'}<p class="small muted">FLUX schnell: 4 steps, CFG 1 (set automatically), 640x896 portrait. Understands long sentences, so no tag conversion. No "Same character" or negative prompt.</p>{/if}
        {#if fam === 'sd15' && (!s.comfyui.fast || !lcm?.installed)}
          <div class="row">
            <label>Steps<input type="number" min="1" max="150" value={s.comfyui.steps} onchange={(e) => patch({ comfyui: { steps: Number((e.currentTarget as HTMLInputElement).value) } })} /></label>
            <label>CFG<input type="number" min="1" max="30" step="0.5" value={s.comfyui.cfg} onchange={(e) => patch({ comfyui: { cfg: Number((e.currentTarget as HTMLInputElement).value) } })} /></label>
            <span class="small muted">SD 1.5 models: 20-30 steps, CFG 5-7.</span>
          </div>
        {/if}
      {/if}

      <details open={brains.length < 2}>
        <summary class="small">📦 Models & storage · Local AI uses <b>{gb(st.usedBytes)}</b> · free on this drive {gb(st.diskFreeBytes)}</summary>
        <table class="dl">
          <tbody>
            <tr class="grp"><td colspan="3">Models (pick one above to draw with)</td></tr>
            {#each st.models.filter((m) => m.kind === 'checkpoint') as m (m.id)}
              <tr>
                <td><b>{m.name}</b> <span class="fam">{FAM[m.family ?? 'sd15']}</span>{#if m.file === s.comfyui.checkpoint}<span class="okc small"> · in use</span>{/if}<br /><span class="muted small">{m.note} · {m.licence}</span></td>
                <td>{gb(m.bytes)}</td>
                <td>{#if m.installed}<span class="okc">✔</span> <button class="small-btn danger" disabled={working} onclick={() => delItem(m)}>🗑 Delete</button>{:else}<button class="small-btn" disabled={working} onclick={() => post('model', { id: m.id })}>⬇ Download</button>{/if}</td>
              </tr>
            {/each}
            {#each st.packs.filter((p) => p.id === 'flux') as p (p.id)}
              <tr>
                <td><b>FLUX.1 schnell</b> <span class="fam">{FAM.flux}</span>{#if s.comfyui.checkpoint.endsWith('.gguf')}<span class="okc small"> · in use</span>{/if}<br /><span class="muted small">{st.models.find((m) => m.family === 'flux' && m.kind === 'unet')?.note} Includes: {p.items.map((i) => st!.models.find((m) => m.id === i)?.name).filter(Boolean).join(', ')}. Needs 16 GB RAM.</span></td>
                <td>{gb(p.installed ? p.bytes : p.missingBytes)}</td>
                <td>{#if p.installed}<span class="okc">✔</span> <button class="small-btn danger" disabled={working} onclick={() => delPack(p)}>🗑 Delete</button>{:else}<button class="small-btn" disabled={working} onclick={() => post('pack', { pack: p.id })}>⬇ Download</button>{/if}</td>
              </tr>
            {/each}
            <tr class="grp"><td colspan="3">Add-ons (each works with one model family)</td></tr>
            {#each st.models.filter((m) => m.kind === 'lora') as m (m.id)}
              <tr>
                <td><b>{m.name}</b> <span class="fam">for {FAM[m.family ?? 'sd15']}</span>{#if !haveFam(m.family ?? 'sd15')}<span class="bad small"> · needs a {FAM[m.family ?? 'sd15']} model</span>{/if}<br /><span class="muted small">{m.note} · {m.licence}</span></td>
                <td>{gb(m.bytes)}</td>
                <td>{#if m.installed}<span class="okc">✔</span> <button class="small-btn danger" disabled={working} onclick={() => delItem(m)}>🗑 Delete</button>{:else}<button class="small-btn" disabled={working} onclick={() => post('model', { id: m.id })}>⬇ Download</button>{/if}</td>
              </tr>
            {/each}
            {#each st.packs.filter((p) => p.id !== 'flux') as p (p.id)}
              <tr>
                <td><b>🧍 {p.name}</b> <span class="fam">for {FAM[p.family]}</span>{#if !haveFam(p.family)}<span class="bad small"> · needs a {FAM[p.family]} model</span>{/if}<br />
                  <span class="muted small">{p.note} Includes: {p.items.map((i) => { const m = st!.models.find((x) => x.id === i); return m ? `${m.name}${m.installed ? ' ✔' : ''}` : ''; }).filter(Boolean).join(', ')}.</span></td>
                <td>{gb(p.installed ? p.bytes : p.missingBytes)}{#if !p.installed && p.missingBytes < p.bytes}<br /><span class="muted small">(rest already here)</span>{/if}</td>
                <td>{#if p.installed}<span class="okc">✔</span> <button class="small-btn danger" disabled={working} onclick={() => delPack(p)}>🗑 Delete</button>{:else}<button class="small-btn" disabled={working} onclick={() => post('pack', { pack: p.id })}>⬇ Download</button>{/if}</td>
              </tr>
            {/each}
            {#if st.extraModels.length}<tr class="grp"><td colspan="3">Added by you</td></tr>{/if}
            {#each st.extraModels as m}
              <tr><td>{m.file} <span class="muted">· {m.kind === 'lora' ? 'LoRA' : 'model'}</span></td><td>{gb(m.bytes)}</td>
                <td><button class="small-btn danger" onclick={() => confirm(`Delete ${m.file}?`) && post('model-remove', { kind: m.kind, file: m.file }, 'Model deleted')}>🗑 Delete</button></td></tr>
            {/each}
          </tbody>
        </table>
        <p class="small muted">Add another model by link (a <code>.safetensors</code> file, e.g. from Hugging Face). Names with "XL" are treated as SDXL, others as SD 1.5. Check the model's licence before selling art made with it.</p>
        <div class="row">
          <label class="grow">Link<input placeholder="https://huggingface.co/…/model.safetensors" bind:value={url} /></label>
          <label>Name (optional)<input bind:value={urlName} size="14" /></label>
          <label>Type<select bind:value={urlKind}><option value="checkpoint">model (checkpoint)</option><option value="lora">LoRA</option></select></label>
          <button disabled={working || !url.trim()} onclick={addUrl}>⬇ Download</button>
        </div>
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
  label { display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: #b8bfd0; } label.inline { flex-direction: row; align-items: center; gap: 6px; } .grow { flex: 1; min-width: 260px; }
  .small { font-size: 12px; margin: 0; } .muted { color: #8b93a7; } .okc { color: #8fdc9a; } .bad { color: #f0a060; }
  .pill { font-size: 12px; padding: 2px 8px; border-radius: 10px; background: #2a3142; color: #b8bfd0; } .pill.ok { background: #1e3a28; color: #8fdc9a; } .pill.warn { background: #3a331e; color: #f0d060; }
  .task { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; font-size: 13px; }
  .bar { width: 260px; height: 10px; background: #2a3142; border-radius: 5px; overflow: hidden; } .bar i { display: block; height: 100%; background: #5fc07a; transition: width 0.5s; }
  .dl { border-collapse: collapse; font-size: 12px; width: 100%; } .dl td { padding: 4px 8px 4px 0; border-top: 1px solid #262d3d; vertical-align: top; } .dl .tot td { font-weight: 700; }
  .small-btn { font-size: 12px; padding: 3px 8px; } .danger { color: #f0a060; }
  .grp td { font-weight: 700; color: #ffd75e; padding-top: 10px; border-top: none; } .fam { font-size: 11px; color: #9fd0a0; margin-left: 4px; }
  .link { background: none; border: none; color: #9fc0f0; padding: 0; cursor: pointer; text-decoration: underline; font-size: 12px; }
  .log { max-height: 220px; overflow: auto; background: #0d0f14; padding: 8px; font-size: 11px; border-radius: 6px; white-space: pre-wrap; margin: 0; }
  details summary { cursor: pointer; }
  code { font-size: 11px; }
</style>
