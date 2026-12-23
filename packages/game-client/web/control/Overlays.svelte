<script lang="ts">
  /** Overlay links + overlay designer (position, size, colours, font, corners, how long popups stay) with a live preview. */
  import { c, cmd, toast } from './ctl.svelte.ts';
  const list = $derived(c.health?.overlays ?? []);
  const v = $derived(c.visual);
  // always this PC's own address: LIVE Studio runs here and can't type the network access code
  const url = (p: string) => `http://127.0.0.1:${location.port}${p}`;
  const keyOf = (p: string) => p.split('/').pop()!.replace(/\.html$/, '');
  async function copy(p: string) {
    try { await navigator.clipboard.writeText(url(p)); toast.show('Link copied. In LIVE Studio: Add source → Link → paste.'); }
    catch { toast.show(url(p)); }
  }
  let open = $state<string | null>(null);
  const DEF = { anchor: 'top-left', scale: 100, accent: null as string | null, text: null as string | null, panelOpacity: 85, radius: 16, font: null as string | null, holdSec: 4 };
  const style = (k: string) => ({ ...DEF, ...(v?.settings.overlays[k] ?? {}) });
  const set = (k: string, patch: Record<string, unknown> | null) => cmd('visual.set', { patch: { overlays: { [k]: patch } } });
  const HOLD = new Set(['gift-alert', 'super-attack-popup']);
  // preview box keeps the overlay's own width:height
  const box = (size: string) => { const [w, h] = size.split('x').map(Number); const s = Math.min(380 / (w ?? 1), 300 / (h ?? 1)); return { w: Math.round((w ?? 0) * s), h: Math.round((h ?? 0) * s) }; };
  let reload = $state(0);
</script>

<section class="card">
  <h2>🖼 Overlays <span class="muted small">(one Link source each in TikTok LIVE Studio)</span></h2>
  {#each list as o (o.path)}
    {@const k = keyOf(o.path)}
    <div class="ov">
      <div class="info"><span class="nm">{o.name}</span> <span class="muted sz">{o.size}</span>{#if v?.settings.overlays[k]}<span class="tag">designed</span>{/if}<code>{url(o.path)}</code></div>
      <button onclick={() => copy(o.path)}>Copy</button>
      <button class:on={open === k} onclick={() => (open = open === k ? null : k)}>Design</button>
      <a href={o.path} target="_blank" rel="noreferrer">Open</a>
    </div>
    {#if open === k && v}
      {@const st = style(k)}
      {@const b = box(o.size)}
      <div class="designer">
        <div class="controls">
          <div class="lbl">Position in the source</div>
          <div class="anchors">
            {#each v.anchors as a (a)}<button class:on={st.anchor === a} title={a} aria-label={a} onclick={() => set(k, { anchor: a })}>●</button>{/each}
          </div>
          <label>Size <input type="range" min="50" max="150" step="5" value={st.scale} onchange={(e) => set(k, { scale: Number(e.currentTarget.value) })} /> <span>{st.scale}%</span></label>
          <label>Panel opacity <input type="range" min="0" max="100" step="5" value={st.panelOpacity} onchange={(e) => set(k, { panelOpacity: Number(e.currentTarget.value) })} /> <span>{st.panelOpacity}%</span></label>
          <label>Corners <input type="range" min="0" max="40" value={st.radius} onchange={(e) => set(k, { radius: Number(e.currentTarget.value) })} /> <span>{st.radius}px</span></label>
          <label>Accent <input type="color" value={st.accent ?? v.theme.colors.glow} onchange={(e) => set(k, { accent: e.currentTarget.value })} />
            {#if st.accent}<button class="mini" onclick={() => set(k, { accent: null })}>theme</button>{:else}<span class="muted small">theme</span>{/if}</label>
          <label>Text <input type="color" value={st.text ?? '#ffffff'} onchange={(e) => set(k, { text: e.currentTarget.value })} />
            {#if st.text}<button class="mini" onclick={() => set(k, { text: null })}>default</button>{/if}</label>
          <label>Font <select value={st.font ?? ''} onchange={(e) => set(k, { font: e.currentTarget.value || null })}>
            <option value="">Theme font</option>{#each v.fonts as f (f)}<option value={f}>{f}</option>{/each}</select></label>
          {#if HOLD.has(k)}<label>Stays for <input type="range" min="1" max="15" value={st.holdSec} onchange={(e) => set(k, { holdSec: Number(e.currentTarget.value) })} /> <span>{st.holdSec}s</span></label>{/if}
          <div class="row">
            <button onclick={() => set(k, null)}>Reset this overlay</button>
            <button onclick={() => reload++} title="Reload preview">↻</button>
          </div>
        </div>
        <div class="pv">
          <div class="lbl">Preview <span class="muted small">(sample data when nothing is live)</span></div>
          {#key reload}
            <iframe title="Overlay preview" src="{o.path}?preview=1" style:width="{b.w}px" style:height="{b.h}px"></iframe>
          {/key}
        </div>
      </div>
    {/if}
  {/each}
  <p class="muted small">Pages are transparent and scale to the source size. Suggested source size is shown; keep the same width:height ratio, or use Position + Size to place it inside a bigger source. Changes apply live, no need to re-add the source.</p>
</section>

<style>
  .ov { display: grid; grid-template-columns: 1fr auto auto auto; gap: 8px; align-items: center; padding: 5px 0; border-bottom: 1px solid #1f2433; }
  .info { min-width: 0; } .nm { font-weight: 600; } .sz { font-size: 12px; }
  .tag { font-size: 11px; margin-left: 6px; padding: 1px 6px; border-radius: 6px; background: #3a4f8a; }
  button.on { background: #3a4f8a; border-color: #7c9be0; }
  code { display: block; font-size: 12px; color: #9fc0f0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; user-select: all; }
  a { color: #9fc0f0; font-size: 13px; } .small { font-size: 12px; } p.small { margin: 8px 0 0; }
  .designer { display: flex; gap: 14px; flex-wrap: wrap; padding: 10px; margin: 6px 0 10px; border: 1px solid #3a4f8a; border-radius: 10px; background: #10131b; }
  .controls { display: flex; flex-direction: column; gap: 6px; min-width: 240px; flex: 1; }
  .controls label { display: flex; align-items: center; gap: 8px; font-size: 13px; }
  .controls input[type='range'] { flex: 1; } .controls input[type='color'] { width: 34px; height: 26px; padding: 0; border: none; background: none; }
  .lbl { font-weight: 700; font-size: 13px; }
  .anchors { display: grid; grid-template-columns: repeat(3, 32px); gap: 4px; }
  .anchors button { padding: 2px; font-size: 10px; height: 26px; }
  .mini { padding: 2px 8px; font-size: 12px; }
  .row { display: flex; gap: 6px; margin-top: 4px; }
  .pv iframe { display: block; border: 1px dashed #4a5570; border-radius: 6px;
    background: repeating-conic-gradient(#2a2f3a 0% 25%, #1b1f28 0% 50%) 50% / 20px 20px; }
</style>
