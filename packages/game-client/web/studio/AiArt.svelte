<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { act, call, toast, type ProjectSummary } from './api.svelte.ts';
  import LocalAi from './LocalAi.svelte';
  import { aiDraft, loadPuter, money, type RefPick, puterError, puterGenerate, puterUsage, type AiSettings, type AiStyle, type Job, type Usage } from './ai.svelte.ts';
  let { project, categories }: { project: ProjectSummary; categories: string[] } = $props();

  let s = $state<AiSettings | null>(null);
  let style = $state<AiStyle | null>(null);
  let jobs = $state<Job[]>([]);
  let gameRunning = $state(false);
  let testMsg = $state<{ ok: boolean; message: string } | null>(null);
  let checkpoints = $state<string[]>([]);
  let orModels = $state<string[]>([]);
  let puterUser = $state<string | null>(null);
  let busy = $state(false);
  let progress = $state('');
  let styleDirty = $state(false);
  let usage = $state<Usage | null>(null);
  let usageErr = $state('');
  let orLimit = $state('');
  async function loadUsage() {
    usageErr = '';
    if (!s?.enabled) { usage = null; return; }
    try {
      if (s.provider === 'puter') { usage = puterUser ? await puterUsage() : null; }
      else if (s.provider === 'openrouter' && !s.openrouterConnected) usage = null;
      else usage = await call<Usage>('GET', 'ai/usage');
    } catch (e) { usage = null; usageErr = (e as Error).message; }
  }
  $effect(() => { void s?.provider; void s?.enabled; void s?.openrouterConnected; void puterUser; untrack(() => void loadUsage()); });

  // generate form
  let prompt = $state('');
  let category = $state('cards');
  let shape = $state<'square' | 'portrait' | 'landscape'>('portrait');
  let n = $state(1);
  let seed = $state<string>('');
  let transparent = $state(false);
  let useStyle = $state(true);
  let parent = $state<string | undefined>(undefined);
  let keepNames = $state<Record<string, string>>({});
  let refSel = $state<RefPick | null>(null);
  let refStrength = $state(0.6);
  // ComfyUI: "same character, new pose" (IP-Adapter + OpenPose) or "same picture" (img2img)
  let refMode = $state<'character' | 'picture'>('character');
  let likeness = $state(0.8);
  let pose = $state('');
  let poseStrength = $state(0.85);
  let poses = $state<{ id: string; name: string; hint: string }[]>([]);
  const charMode = $derived(s?.provider === 'comfyui' && !!s.localCharacter && refMode === 'character');
  $effect(() => { if (refSel && s?.provider === 'comfyui' && s.localCharacter && !poses.length) untrack(() => void call<{ poses: typeof poses }>('GET', 'ai/poses').then((r) => (poses = r.poses)).catch(() => {})); });
  async function getPack() {
    if (!s || s.localFamily === 'flux') return;
    const r = await act(call('POST', 'ai/local/pack', { pack: `character-${s.localFamily}` }));
    if (r) toast.show('Downloading the Same character pack. Progress is in the Local AI box above.');
  }
  let gender = $state<'auto' | 'any' | 'male' | 'female'>('auto');
  let tags = $state(true);
  const sdLocal = $derived(s?.provider === 'comfyui' && s.localFamily !== 'flux');
  // "Sent:" line: the server builds the real prompt (tags, gender words, pose words)
  let sent = $state<{ prompt: string; negative: string } | null>(null);
  let pvTimer: ReturnType<typeof setTimeout> | null = null;
  $effect(() => {
    const body = { prompt: prompt.trim() || '…', category, shape, useStyle, gender, tags, ...(refSel ? { ref: refSel.ref, refMode: charMode ? 'character' : 'picture', pose: charMode ? pose : '' } : {}) };
    void s?.provider; void s?.comfyui.checkpoint; void style;
    if (pvTimer) clearTimeout(pvTimer);
    pvTimer = setTimeout(() => { void call<{ prompt: string; negative: string }>('POST', `projects/${project.id}/ai/preview`, body).then((r) => (sent = r)).catch(() => {}); }, 250);
  });

  async function loadAll() {
    const [a, b, c, d] = await Promise.all([
      act(call<AiSettings>('GET', 'ai/settings')), act(call<AiStyle>('GET', `projects/${project.id}/ai/style`)),
      act(call<{ jobs: Job[] }>('GET', `ai/history?project=${project.id}`)), call<{ gameRunning: boolean }>('GET', 'ai/status').catch(() => ({ gameRunning: false })),
    ]);
    if (a) s = a;
    if (b) { style = b; styleDirty = false; }
    if (c) jobs = c.jobs;
    gameRunning = d.gameRunning;
    if (s?.enabled && s.provider === 'puter') void checkPuter();
  }
  onMount(() => {
    const d = aiDraft.value;
    if (d) { prompt = d.prompt; category = d.category; shape = (d.shape as typeof shape) || 'square'; parent = d.parent; seed = ''; if (d.ref) { refSel = d.ref; if (!d.prompt) prompt = ''; } aiDraft.value = null; }
  });
  $effect(() => { void project.id; untrack(() => void loadAll()); });

  async function patch(p: Record<string, unknown>, ok?: string) {
    const r = await act(call<AiSettings>('PUT', 'ai/settings', p), ok);
    if (r) s = r;
    testMsg = null;
    if (r?.enabled && r.provider === 'puter') void checkPuter();
  }

  // ---- Puter
  async function checkPuter() {
    try { const p = await loadPuter(); puterUser = p.auth.isSignedIn() ? ((await p.auth.getUser()).username ?? 'signed in') : null; }
    catch (e) { puterUser = null; testMsg = { ok: false, message: (e as Error).message }; }
  }
  async function puterSignIn() {
    try { const p = await loadPuter(); await p.auth.signIn(); await checkPuter(); if (puterUser) toast.show(`Signed in to Puter as ${puterUser}`); }
    catch (e) { toast.show(puterError(e), true); }
  }
  async function puterSignOut() { try { const p = await loadPuter(); await p.auth.signOut(); } catch { /* ignore */ } puterUser = null; }

  // ---- OpenRouter
  let polling: ReturnType<typeof setInterval> | null = null;
  async function orLogin() {
    const lim = Number(orLimit);
    const r = await act(call<{ url: string }>('POST', 'ai/openrouter/login', String(orLimit).trim() && lim >= 0.5 ? { limitUsd: lim } : {}));
    if (!r) return;
    window.open(r.url, '_blank');
    toast.show('Log in on the OpenRouter page that just opened, then come back here.');
    if (polling) clearInterval(polling);
    const until = Date.now() + 5 * 60_000;
    polling = setInterval(async () => {
      const st = await call<AiSettings>('GET', 'ai/settings').catch(() => null);
      if (st?.openrouterConnected) { s = st; toast.show('Logged in to OpenRouter ✔'); clearInterval(polling!); polling = null; }
      else if (Date.now() > until) { clearInterval(polling!); polling = null; }
    }, 2000);
  }
  onMount(() => () => { if (polling) clearInterval(polling); });
  async function loadModels() {
    const r = await act(call<{ models: string[] }>('GET', 'ai/models'));
    if (!r) return;
    if (s?.provider === 'openrouter') { orModels = r.models; toast.show(`${r.models.length} image models`); }
    else if (s?.provider === 'comfyui') checkpoints = r.models;
  }
  async function test() {
    testMsg = { ok: true, message: 'Checking…' };
    const r = await act(call<{ ok: boolean; message: string; checkpoints?: string[] }>('POST', 'ai/test'));
    testMsg = r ?? null;
    if (r?.checkpoints) checkpoints = r.checkpoints;
  }

  // ---- style
  async function saveStyle() {
    if (!style) return;
    const r = await act(call<AiStyle>('PUT', `projects/${project.id}/ai/style`, style), 'Style saved (it travels with the project)');
    if (r) { style = r; styleDirty = false; }
  }
  // ---- generate
  const ready = $derived(!!s?.enabled && (s.provider !== 'puter' || !!puterUser) && (s.provider !== 'openrouter' || s.openrouterConnected));
  async function generate(over: Partial<{ prompt: string; category: string; shape: string; seed: number | undefined; parent: string | undefined }> = {}) {
    if (!s || busy) return;
    if (styleDirty && !confirm('Your style changes are not saved. Generate with the saved style?')) return;
    busy = true; progress = 'Sending…';
    let poll: ReturnType<typeof setInterval> | null = null;
    try {
      const sd = over.seed !== undefined ? over.seed : seed.trim() ? Number(seed) : undefined;
      const par = 'parent' in over ? over.parent : parent;
      const body = { prompt: over.prompt ?? prompt, category: over.category ?? category, shape: over.shape ?? shape, n, useStyle, transparent: transparent && s.provider === 'openrouter', ...(sd !== undefined && Number.isFinite(sd) ? { seed: sd } : {}), ...(par ? { parent: par } : {}), gender, tags, ...(refSel ? { ref: refSel.ref, refStrength, ...(s.provider === 'comfyui' ? { refMode: charMode ? 'character' : 'picture', likeness, pose: charMode ? pose : '', poseStrength } : {}) } : {}) };
      progress = s.provider === 'comfyui' ? 'ComfyUI is drawing… (first image after starting ComfyUI is slower)' : 'Making the image… (10–60 s)';
      if (s.provider === 'comfyui') {
        const t0 = Date.now();
        poll = setInterval(async () => {
          const p = await call<{ busy: boolean; phase: string; value: number; max: number }>('GET', 'ai/progress').catch(() => null);
          if (!p?.busy) return;
          const secs = Math.round((Date.now() - t0) / 1000);
          progress = p.max ? `🎨 Drawing: step ${p.value} of ${p.max} · ${secs}s` : `${p.phase || 'ComfyUI is working…'} · ${secs}s`;
        }, 700);
      }
      let job = await call<Job>('POST', `projects/${project.id}/ai/generate`, body);
      if (job.status === 'waiting' && job.provider === 'puter') {
        try {
          const imgs = await puterGenerate(job, s.puter.model, s.puter.quality, (k) => (progress = `Puter: ${k}/${job.n} done…`));
          progress = 'Saving…';
          job = await call<Job>('POST', `ai/jobs/${job.id}/images`, { images: imgs, model: s.puter.model });
        } catch (e) {
          const msg = puterError(e);
          await call('POST', `ai/jobs/${job.id}/images`, { images: [], error: msg }).catch(() => {});
          throw new Error(msg);
        }
      }
      jobs = [job, ...jobs.filter((j) => j.id !== job.id)];
      void loadUsage();
      toast.show(`${job.images.length} image${job.images.length > 1 ? 's' : ''} ready. Press Keep on the ones you like.`);
    } catch (e) { toast.show((e as Error).message, true); await refreshHistory(); }
    finally { if (poll) clearInterval(poll); busy = false; progress = ''; }
  }
  async function refreshHistory() { const c = await call<{ jobs: Job[] }>('GET', `ai/history?project=${project.id}`).catch(() => null); if (c) jobs = c.jobs; }
  async function keep(j: Job, i: number) {
    const k = `${j.id}/${i}`;
    const r = await act(call<{ id: string; name: string }>('POST', `projects/${project.id}/ai/keep`, { job: j.id, i, name: keepNames[k] || j.prompt.slice(0, 60), category: j.category }));
    if (r) { toast.show(`Kept as "${r.name}" in Assets (${j.category}). Assign it in the Art tab.`); await refreshHistory(); }
  }
  function reuse(j: Job) { prompt = j.prompt; category = j.category; shape = j.shape; seed = String(j.seed); useStyle = j.useStyle; parent = j.parent; window.scrollTo({ top: 0, behavior: 'smooth' }); toast.show('Prompt and seed copied to the form'); }
  function useRef(j: Job, i: number) {
    refSel = { ref: { job: j.id, i }, url: `/api/ai/jobs/${j.id}/${i}`, label: `${j.prompt.slice(0, 40)}${j.prompt.length > 40 ? '…' : ''} #${i + 1}` };
    category = j.category; shape = j.shape; prompt = ''; seed = ''; parent = j.images.find((x) => x.i === i)?.keptAs;
    window.scrollTo({ top: 0, behavior: 'smooth' });
    toast.show('Reference set. Now describe the new pose or scene.');
  }
  function more(j: Job, i?: number) { void generate({ prompt: j.prompt, category: j.category, shape: j.shape, seed: undefined, parent: i !== undefined ? j.images.find((x) => x.i === i)?.keptAs ?? j.parent : j.parent }); }
  const when = (iso: string) => new Date(iso).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const PROVIDERS = [
    { id: 'puter', name: 'Puter', tag: 'Login · free to start', text: 'Sign in with a Puter account (Google works). No API key. Free monthly allowance, then top up in Puter. Many models (GPT Image, Gemini, Flux).' },
    { id: 'openrouter', name: 'OpenRouter', tag: 'Login · pay per image', text: 'Log in once; the key is saved encrypted on this PC (you never copy it). Paid from your OpenRouter credits, about 1–20 cents per image.' },
    { id: 'comfyui', name: 'Local AI (ComfyUI)', tag: 'Free · no limits · your GPU', text: 'Runs on this PC\'s NVIDIA GPU (4 GB+). One-click install here in the Studio. No account, no cost, nothing leaves the PC.' },
  ] as const;
</script>

{#if s}
  <section class="card">
    <div class="row head">
      <h2>🤖 AI images <span class="muted small">(optional)</span></h2>
      <label class="switch"><input type="checkbox" checked={s.enabled} onchange={(e) => patch({ enabled: (e.currentTarget as HTMLInputElement).checked }, (e.currentTarget as HTMLInputElement).checked ? 'AI images ON' : 'AI images OFF')} /> {s.enabled ? 'ON' : 'OFF'}</label>
    </div>
    <p class="small muted">Make card, monster and background art from a short description. Off by default. Your prompts are sent to the provider you pick (not for ComfyUI, which stays on this PC). Check the provider's terms before using images commercially.</p>
    {#if s.enabled}
      <div class="provs">
        {#each PROVIDERS as p}
          <button class="prov" class:on={s.provider === p.id} onclick={() => patch({ provider: p.id })}>
            <b>{p.name}</b><span class="tag">{p.tag}</span><small>{p.text}</small>
          </button>
        {/each}
      </div>

      {#if s.provider === 'puter'}
        <div class="row">
          {#if puterUser}<span class="okc">✔ Signed in to Puter as <b>{puterUser}</b></span><button onclick={puterSignOut}>Sign out</button>
          {:else}<button class="primary" onclick={puterSignIn}>Sign in with Puter</button><span class="small muted">A Puter window opens. Make a free account or log in with Google.</span>{/if}
        </div>
        <div class="row">
          <label>Model<input list="puter-models" value={s.puter.model} onchange={(e) => patch({ puter: { model: (e.currentTarget as HTMLInputElement).value.trim() || 'gpt-image-2.6-flare' } })} /></label>
          <datalist id="puter-models">{#each s.models.puter as m}<option value={m}></option>{/each}</datalist>
          <label>Quality<select value={s.puter.quality} onchange={(e) => patch({ puter: { quality: (e.currentTarget as HTMLSelectElement).value } })}><option value="low">low (cheapest)</option><option value="medium">medium</option><option value="high">high</option><option value="auto">auto</option></select></label>
        </div>
      {:else if s.provider === 'openrouter'}
        <div class="row">
          {#if s.openrouterConnected}<span class="okc">✔ Logged in to OpenRouter</span><button onclick={() => patch({ openrouterKey: '' }, 'Logged out (key forgotten)')}>Log out</button><button onclick={test}>Test</button>
          {:else}<label>Spending limit (USD, optional)<input type="number" min="0.5" step="0.5" placeholder="no limit" bind:value={orLimit} size="8" /></label><button class="primary" onclick={orLogin}>Login with OpenRouter</button><span class="small muted">Opens openrouter.ai. Log in (Google works), press Authorize, and you are done. Add credits there to make images.</span>{/if}
        </div>
        <div class="row">
          <label>Model<input list="or-models" value={s.openrouter.model} onchange={(e) => patch({ openrouter: { model: (e.currentTarget as HTMLInputElement).value.trim() || 'google/gemini-2.5-flash-image' } })} /></label>
          <datalist id="or-models">{#each orModels.length ? orModels : s.models.openrouter as m}<option value={m}></option>{/each}</datalist>
          <button onclick={loadModels}>Load model list</button>
          <label>Quality<select value={s.openrouter.quality} onchange={(e) => patch({ openrouter: { quality: (e.currentTarget as HTMLSelectElement).value } })}><option value="auto">auto</option><option value="low">low (cheapest)</option><option value="medium">medium</option><option value="high">high</option></select></label>
        </div>
      {:else}
        <LocalAi {s} {patch} />
        {#if !s.comfyui.managed}
        <p class="small muted">Or use a ComfyUI you run yourself:</p>
        <div class="row">
          <label>ComfyUI address<input value={s.comfyui.url} onchange={(e) => patch({ comfyui: { url: (e.currentTarget as HTMLInputElement).value.trim() } })} /></label>
          <button onclick={test}>Test</button>
          <label>Model (checkpoint)<select value={s.comfyui.checkpoint} onchange={(e) => patch({ comfyui: { checkpoint: (e.currentTarget as HTMLSelectElement).value } })}>
            <option value="">(first one found)</option>{#each checkpoints as c}<option value={c}>{c}</option>{/each}{#if s.comfyui.checkpoint && !checkpoints.includes(s.comfyui.checkpoint)}<option value={s.comfyui.checkpoint}>{s.comfyui.checkpoint}</option>{/if}
          </select></label>
          <label>Size<select value={String(s.comfyui.base)} onchange={(e) => patch({ comfyui: { base: Number((e.currentTarget as HTMLSelectElement).value) } })}><option value="512">512 (SD 1.5)</option><option value="768">768</option><option value="1024">1024 (SDXL/Flux)</option></select></label>
          <label>Steps<input type="number" min="1" max="150" value={s.comfyui.steps} onchange={(e) => patch({ comfyui: { steps: Number((e.currentTarget as HTMLInputElement).value) } })} /></label>
          <label>CFG<input type="number" min="1" max="30" step="0.5" value={s.comfyui.cfg} onchange={(e) => patch({ comfyui: { cfg: Number((e.currentTarget as HTMLInputElement).value) } })} /></label>
        </div>
        <details><summary class="small">Advanced: my own ComfyUI workflow</summary>
          <p class="small muted">In ComfyUI use "Export (API)", paste it here and put <code>{'{{prompt}}'}</code>, <code>{'{{negative}}'}</code>, <code>{'{{seed}}'}</code>, <code>{'{{width}}'}</code>, <code>{'{{height}}'}</code> where they belong. Leave empty to use the built-in simple workflow.</p>
          <textarea rows="5" value={s.comfyui.workflow} onchange={(e) => patch({ comfyui: { workflow: (e.currentTarget as HTMLTextAreaElement).value } }, 'Workflow saved')}></textarea>
        </details>
        {/if}
      {/if}
      {#if usage || usageErr}
        <div class="usage">
          <b>💰 {s.provider === 'comfyui' ? 'This PC' : 'Usage'}</b>
          {#if usageErr}<span class="bad small">⚠ {usageErr}</span>
          {:else if usage?.provider === 'puter'}
            {#if typeof usage.allowance === 'number' && typeof usage.remaining === 'number'}
              <span>Free allowance this month: <b>{money(usage.remaining)}</b> left of {money(usage.allowance)}</span>
              <div class="bar"><i style:width="{Math.max(0, Math.min(100, (usage.remaining / (usage.allowance || 1)) * 100))}%"></i></div>
              {#if usage.remaining <= 0}<span class="bad small">Used up. Top up in your Puter account, or wait for next month.</span>{/if}
            {:else}<span class="small muted">Puter did not report the allowance.</span>{/if}
          {:else if usage?.provider === 'openrouter'}
            <span>Spent: today <b>{money(usage.usedToday)}</b> · this month <b>{money(usage.usedMonth)}</b> · total {money(usage.usedTotal)} <span class="small muted">(this login)</span></span>
            {#if typeof usage.limit === 'number' && typeof usage.remaining === 'number'}
              <span>Limit {money(usage.limit)}{usage.reset ? ` (${usage.reset})` : ''}: <b>{money(usage.remaining)}</b> left</span>
              <div class="bar"><i style:width="{Math.max(0, Math.min(100, (usage.remaining / (usage.limit || 1)) * 100))}%"></i></div>
            {:else}<span class="small muted">No spending limit on this login. Your account balance is on <a href="https://openrouter.ai/settings/credits" target="_blank" rel="noreferrer">openrouter.ai, Credits</a> (OpenRouter shows the balance only there). Tip: log out and log in again with a spending limit to see what is left here.</span>{/if}
          {:else if usage?.provider === 'comfyui'}
            <span>No quota and no cost (runs on your PC). {usage.gpu ?? 'GPU'}{typeof usage.vramFreeGB === 'number' ? `: ${usage.vramFreeGB} GB free of ${usage.vramTotalGB} GB VRAM` : ''}</span>
          {/if}
          <button class="small-btn" onclick={loadUsage} title="Refresh">↻</button>
        </div>
      {/if}
      {#if testMsg}<p class="small" class:okc={testMsg.ok} class:bad={!testMsg.ok}>{testMsg.ok ? '✔' : '⚠'} {testMsg.message}</p>{/if}
      <label class="inline"><input type="checkbox" checked={s.allowWhileLive} onchange={(e) => patch({ allowWhileLive: (e.currentTarget as HTMLInputElement).checked })} /> Allow while the game runs (one image at a time, 15 s apart). Off = AI pauses while the game is open, so a LIVE never stutters.</label>
      {#if gameRunning}<p class="small bad">⚠ The game is running right now{s.allowWhileLive ? '' : ': AI images are paused'}.</p>{/if}
    {/if}
  </section>

  {#if s.enabled && style}
    <section class="card">
      <h2>✍ Make images</h2>
      {#if refSel}
        <div class="refbox">
          <img src={refSel.url} alt="reference" />
          <div>
            <b>🎯 Reference: {refSel.label}</b>
            <p class="small">New images keep <b>this character / design</b>. In "What to draw", describe only what changes, e.g. <i>same character kneeling and casting a spell</i> or <i>close-up portrait, angry face</i>.</p>
            {#if s.provider === 'comfyui'}
              {#if s.localCharacter}
                <div class="modes">
                  <label class="inline"><input type="radio" bind:group={refMode} value="character" /> 🧍 <b>Same character, new pose</b></label>
                  <label class="inline"><input type="radio" bind:group={refMode} value="picture" /> 🖼 Same picture, small changes</label>
                </div>
              {/if}
              {#if charMode}
                <label class="inline">How alike <input type="range" min="0.4" max="1.2" step="0.05" bind:value={likeness} /> {Math.round(likeness * 100)}% <span class="small muted">(higher = closer copy of the look, but the pose and your words matter less)</span></label>
                <div class="poses">
                  <button class="pose" class:on={pose === ''} onclick={() => (pose = '')}><span class="nopose">✍</span><small>From my words</small></button>
                  {#each poses as p (p.id)}
                    <button class="pose" class:on={pose === p.id} title={p.hint} onclick={() => (pose = p.id)}><img src="/api/ai/poses/{p.id}.png?shape={shape}&w=96" alt="" /><small>{p.name}</small></button>
                  {/each}
                </div>
                {#if !s.localPose}<p class="small muted">Quality (SDXL) models: the pose is added as words only (there is no pose skeleton model small enough for 4 GB).</p>{/if}
                {#if pose && s.localPose}<label class="inline">Follow the pose <input type="range" min="0.4" max="1.2" step="0.05" bind:value={poseStrength} /> {Math.round(poseStrength * 100)}%</label>{/if}
                <p class="small muted">IP-Adapter copies the character's look (face, hair, outfit, colours) and the pose skeleton sets the body. Describe the action in "What to draw" too, e.g. <i>blocking with the sword, sinister smile</i>. Try 2-4 images: small details (weapon, emblem) can still change.</p>
              {:else}
                <label class="inline">How much may change <input type="range" min="0.3" max="0.95" step="0.05" bind:value={refStrength} /> {Math.round(refStrength * 100)}%</label>
                <p class="small muted">Low = small tweaks (same pose), high = new pose but less alike. This copies the picture, not the character.</p>
                {#if !s.localCharacter}
                  {#if s.comfyui.managed && s.localFamily === 'flux'}
                    <p class="small muted">"Same character" does not work with FLUX. Pick a Fast or Quality model in Local AI.</p>
                  {:else if s.comfyui.managed}
                    <div class="row"><button class="primary small-btn" onclick={getPack}>⬇ Get the Same character pack ({s.localFamily === 'sdxl' ? 'SDXL' : 'SD 1.5'})</button><span class="small muted">Adds <b>Same character, new pose</b>: keeps the look of this character and puts it in a pose you pick (attack, block, cast, kneel…).</span></div>
                  {:else}<p class="small muted">Tip: install <b>Local AI</b> above to get "Same character, new pose".</p>{/if}
                {/if}
              {/if}
            {:else}
              <p class="small muted">Works best with models made for this: <b>{s.provider === 'puter' ? 'gemini-3.1-flash-image' : 'google/gemini-2.5-flash-image'}</b> (Nano Banana) or GPT Image. Some models ignore the reference.</p>
            {/if}
            <button class="small-btn" onclick={() => (refSel = null)}>✕ Remove reference</button>
          </div>
        </div>
      {/if}
      {#if parent}<p class="small">More like asset <b>{parent}</b> (same idea, new seed). <button class="link" onclick={() => (parent = undefined)}>clear</button></p>{/if}
      <label>What to draw<textarea rows="2" placeholder="e.g. a tiger spirit with glowing green stripes" bind:value={prompt}></textarea></label>
      <div class="row">
        <label>For<select bind:value={category} onchange={() => { if (category === 'cards' || category === 'characters' || category === 'monsters') shape = 'portrait'; else if (category === 'backgrounds') shape = 'landscape'; else shape = 'square'; }}>{#each categories as c}<option value={c}>{c}</option>{/each}</select></label>
        <label>Shape<select bind:value={shape}><option value="square">square</option><option value="portrait">portrait (tall)</option><option value="landscape">landscape (wide)</option></select></label>
        <label>How many<select bind:value={n}>{#each [1, 2, 3, 4] as k}<option value={k}>{k}</option>{/each}</select></label>
        <label>Seed<input placeholder="random" bind:value={seed} size="10" /></label>
        <label>Gender<select bind:value={gender}><option value="auto">auto (from your words)</option><option value="male">male</option><option value="female">female</option><option value="any">any / not a person</option></select></label>
        <label class="inline"><input type="checkbox" bind:checked={useStyle} /> Use project style</label>
        {#if sdLocal}<label class="inline" title="SD models understand short tags better than long sentences"><input type="checkbox" bind:checked={tags} /> Short tags (SD)</label>{/if}
        {#if s.provider === 'openrouter'}<label class="inline"><input type="checkbox" bind:checked={transparent} /> Transparent background</label>{/if}
      </div>
      <p class="small muted full">Sent: <i>{sent?.prompt ?? '…'}</i>{sent?.negative ? ` · avoid: ${sent.negative}` : ''}</p>
      <div class="row">
        <button class="primary big" disabled={busy || !prompt.trim() || !ready} onclick={() => generate()}>{busy ? 'Working…' : '✨ Generate'}</button>
        {#if progress}<span class="small">{progress}</span>{/if}
        {#if !ready && !busy}<span class="small bad">{s.provider === 'puter' ? 'Sign in with Puter first.' : s.provider === 'openrouter' ? 'Login with OpenRouter first.' : ''}</span>{/if}
      </div>
    </section>

    <section class="card">
      <details>
        <summary><b>🎨 Project style</b> <span class="small muted">(added to every prompt; saved in the project, shared with .tcgpack)</span>{#if styleDirty} <span class="bad small">● unsaved</span>{/if}</summary>
        <label>Art style<textarea rows="2" bind:value={style.style} oninput={() => (styleDirty = true)}></textarea></label>
        <label>Avoid<input bind:value={style.negative} oninput={() => (styleDirty = true)} /></label>
        <p class="small muted">Templates per type. <code>{'{subject}'}</code> = what you typed.</p>
        {#each categories as c}<label>{c}<input bind:value={style.templates[c]} oninput={() => (styleDirty = true)} /></label>{/each}
        <button class="primary" onclick={saveStyle} disabled={!styleDirty}>Save style</button>
      </details>
    </section>
  {/if}

  {#if jobs.length}
    <section class="card">
      <h2>🕘 History <span class="muted small">(last {jobs.length}; images you don't keep are cleaned up after 10 jobs)</span></h2>
      {#each jobs as j (j.id)}
        <div class="job">
          <div class="meta">
            <b>{j.prompt}</b>
            <small>{when(j.at)} · {j.provider} · {j.model} · seed {j.seed} · {j.category} · {j.shape}{j.ms ? ` · ${Math.round(j.ms / 1000)}s` : ''}{j.parent ? ` · more like ${j.parent}` : ''}</small>
            {#if j.ref}<small class="refline"><img src="/api/ai/jobs/{j.id}/ref" alt="" /> 🎯 from {j.ref.from}{j.provider === 'comfyui' ? (j.ref.mode === 'character' ? ` · same character ${Math.round((j.ref.likeness ?? 0) * 100)}%${j.ref.pose ? ` · pose ${j.ref.pose}` : ''}` : ` · change ${Math.round(j.ref.strength * 100)}%`) : ''}</small>{/if}
            {#if j.status === 'error'}<small class="bad">⚠ {j.error}</small>{:else if j.status === 'waiting'}<small class="muted">not finished</small>{/if}
            <div class="row"><button class="small-btn" onclick={() => reuse(j)}>Use again</button>{#if s.enabled}<button class="small-btn" disabled={busy || !ready} onclick={() => more(j)}>More like this</button>{/if}</div>
          </div>
          <div class="imgs">
            {#each j.images as im (im.i)}
              <figure>
                <a href="/api/ai/jobs/{j.id}/{im.i}" target="_blank"><img src="/api/ai/jobs/{j.id}/{im.i}" alt="" loading="lazy" /></a>
                {#if s.enabled}<button class="small-btn refbtn" title="Make new images of this same character / design" onclick={() => useRef(j, im.i)}>🎯 Use as reference</button>{/if}
                {#if im.keptAs}<figcaption class="okc">✔ kept: {im.keptAs}</figcaption>
                {:else}<figcaption><input placeholder="name" bind:value={keepNames[`${j.id}/${im.i}`]} /><button class="primary small-btn" onclick={() => keep(j, im.i)}>Keep</button></figcaption>{/if}
              </figure>
            {/each}
          </div>
        </div>
      {/each}
    </section>
  {/if}
{:else}<p class="muted">Loading…</p>{/if}

<style>
  .row { display: flex; gap: 10px; align-items: end; flex-wrap: wrap; margin: 8px 0; } .head { align-items: center; margin: 0; } .head h2 { margin: 0; }
  label { display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: #b8bfd0; }
  label.inline, .switch { flex-direction: row; align-items: center; gap: 6px; }
  .switch { margin-left: auto; font-weight: 700; font-size: 15px; color: #e8ecf4; }
  textarea { width: 100%; box-sizing: border-box; font: inherit; }
  .provs { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin: 10px 0; }
  .prov { display: flex; flex-direction: column; gap: 4px; text-align: left; padding: 10px 12px; } .prov.on { border-color: #ffd75e; background: #2a2f45; }
  .prov small { color: #a3abbe; font-size: 12px; } .tag { font-size: 11px; color: #9fd0a0; }
  .small { font-size: 12px; margin: 0; } .okc { color: #8fdc9a; } .bad { color: #f0a060; }
  .full { margin: 6px 0; word-break: break-word; }
  .big { font-size: 17px; padding: 9px 18px; }
  .link { background: none; border: none; color: #9fc0f0; padding: 0; cursor: pointer; text-decoration: underline; }
  .job { display: grid; grid-template-columns: 260px 1fr; gap: 12px; border-top: 1px solid #2a3142; padding: 10px 0; }
  .meta { display: flex; flex-direction: column; gap: 3px; } .meta small { color: #8b93a7; font-size: 11px; word-break: break-word; }
  .imgs { display: flex; gap: 10px; flex-wrap: wrap; }
  figure { margin: 0; display: flex; flex-direction: column; gap: 4px; width: 170px; }
  figure img { width: 170px; height: 170px; object-fit: contain; background: #0d0f14; border-radius: 8px; }
  figcaption { display: flex; gap: 4px; font-size: 12px; } figcaption input { flex: 1; min-width: 0; font-size: 12px; }
  .small-btn { font-size: 12px; padding: 3px 8px; }
  details summary { cursor: pointer; }
  .refbox { display: flex; gap: 12px; align-items: flex-start; background: #1b2030; border: 1px solid #ffd75e66; border-radius: 10px; padding: 10px; margin: 6px 0 10px; }
  .refbox img { width: 110px; height: 110px; object-fit: contain; background: #0d0f14; border-radius: 8px; flex: none; }
  .refbox > div { display: flex; flex-direction: column; gap: 6px; align-items: flex-start; }
  .refline { display: flex; align-items: center; gap: 6px; color: #e0c070 !important; } .refline img { width: 28px; height: 28px; object-fit: cover; border-radius: 4px; }
  .refbtn { width: 100%; }
  .modes { display: flex; gap: 16px; flex-wrap: wrap; }
  .poses { display: flex; gap: 6px; flex-wrap: wrap; }
  .pose { display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 4px; width: 84px; } .pose.on { border-color: #ffd75e; background: #2a2f45; }
  .pose img { width: 72px; height: 72px; object-fit: contain; background: #000; border-radius: 4px; } .pose small { font-size: 10px; text-align: center; line-height: 1.1; }
  .nopose { width: 72px; height: 72px; display: flex; align-items: center; justify-content: center; font-size: 26px; background: #0d0f14; border-radius: 4px; }
  .usage { display: flex; flex-wrap: wrap; gap: 6px 14px; align-items: center; background: #161b28; border: 1px solid #2f3850; border-radius: 8px; padding: 8px 12px; margin: 8px 0; font-size: 13px; }
  .usage a { color: #9fc0f0; }
  .bar { width: 180px; height: 8px; background: #2a3142; border-radius: 4px; overflow: hidden; } .bar i { display: block; height: 100%; background: #5fc07a; }
</style>
