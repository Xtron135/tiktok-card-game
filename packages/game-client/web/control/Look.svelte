<script lang="ts">
  /** Look & sound: quality tier, reduce motion, sound effects (played by the game view), colour theme. Saved on this PC. */
  import { c, cmd } from './ctl.svelte.ts';
  const v = $derived(c.visual);
  const s = $derived(v?.settings);
  const set = (patch: Record<string, unknown>) => cmd('visual.set', { patch });
  const QUALITY = [
    { id: 'low', name: 'Low', text: 'No motion, only numbers and banners. For slow PCs or when the stream lags.' },
    { id: 'normal', name: 'Normal', text: 'All animations, no particles. Recommended.' },
    { id: 'high', name: 'High', text: 'Adds sparks, glow and confetti.' },
  ] as const;
  const COLORS = [
    ['bg', 'Background'], ['panel', 'Panels'], ['border', 'Borders'], ['text', 'Text'], ['muted', 'Soft text'],
    ['accent', 'Highlight'], ['good', 'Good / buttons'], ['bad', 'HP / danger'], ['glow', 'Overlay accent'],
  ] as const;
  const TESTS = [['hit', '💥 Hit'], ['block', '🛡 Block'], ['gift', '🎁 Gift'], ['super', '⚡ Super Attack'], ['victory', '🏆 Victory']] as const;
  let vol = $state<number | null>(null);
  const volume = $derived(vol ?? s?.sfx.volume ?? 60);
</script>

<section class="card">
  <h2>🎨 Look & sound <span class="muted small">(saved on this PC, applies live)</span></h2>
  {#if s && v}
    <div class="sub">Quality</div>
    <div class="seg">
      {#each QUALITY as q (q.id)}
        <button class:on={s.quality === q.id} title={q.text} onclick={() => set({ quality: q.id })}>{q.name}</button>
      {/each}
    </div>
    <p class="muted small">{QUALITY.find((q) => q.id === s.quality)?.text}</p>
    <label class="chk"><input type="checkbox" checked={s.reduceMotion} onchange={(e) => set({ reduceMotion: e.currentTarget.checked })} /> Reduce motion (no shaking, flying or zooming)</label>

    <div class="sub">Sound effects <span class="muted small">(no music: play yours from your own player)</span></div>
    <div class="row">
      <label class="chk"><input type="checkbox" checked={s.sfx.enabled} onchange={(e) => set({ sfx: { enabled: e.currentTarget.checked } })} /> On</label>
      <input type="range" min="0" max="100" value={volume} disabled={!s.sfx.enabled}
        oninput={(e) => (vol = Number(e.currentTarget.value))}
        onchange={async (e) => { await set({ sfx: { volume: Number(e.currentTarget.value) } }); vol = null; }} />
      <span class="num">{volume}%</span>
      <label class="chk"><input type="checkbox" checked={s.sfx.gifts} onchange={(e) => set({ sfx: { gifts: e.currentTarget.checked } })} /> Gift sound</label>
    </div>
    <p class="muted small">Sound plays from the game view window (so LIVE Studio picks it up with your PC audio). Click once inside the game view after opening it: browsers block sound until you do.</p>
    <div class="row tests">
      <span class="muted small">Test on the game view:</span>
      {#each TESTS as [id, label] (id)}<button onclick={() => cmd('visual.test', { what: id })}>{label}</button>{/each}
    </div>

    <div class="sub">Theme</div>
    <div class="row">
      <select value={s.theme.preset} onchange={(e) => set({ theme: { preset: e.currentTarget.value, colors: null } })}>
        {#each v.themes as t (t.id)}<option value={t.id}>{t.name}</option>{/each}
      </select>
      <select value={s.theme.font ?? ''} onchange={(e) => set({ theme: { font: e.currentTarget.value || null } })}>
        <option value="">Font: theme default ({v.themes.find((t) => t.id === s.theme.preset)?.font ?? 'Segoe UI'})</option>
        {#each v.fonts as f (f)}<option value={f} style:font-family={f}>{f}</option>{/each}
      </select>
      {#if Object.keys(s.theme.colors).length}<button onclick={() => set({ theme: { colors: null } })}>Reset colours</button>{/if}
    </div>
    <div class="colors">
      {#each COLORS as [k, name] (k)}
        <label class="col" class:custom={!!s.theme.colors[k]}>
          <input type="color" value={v.theme.colors[k]} onchange={(e) => set({ theme: { colors: { [k]: e.currentTarget.value } } })} />
          <span>{name}</span>
        </label>
      {/each}
    </div>
    <div class="preview" style:background={v.theme.colors.bg} style:color={v.theme.colors.text} style:font-family={v.theme.font}>
      <div class="pp" style:background={v.theme.colors.panel} style:border-color={v.theme.colors.border}>
        <b style:color={v.theme.colors.accent}>Pendekar</b> <span style:color={v.theme.colors.muted}>Act 1 · Floor 3</span>
        <div class="hp"><i style:background={v.theme.colors.bad}></i></div>
        <span class="btn" style:border-color={v.theme.colors.good} style:background={v.theme.colors.good + '88'}>End turn</span>
        <span class="btn" style:border-color={v.theme.colors.glow} style:color={v.theme.colors.glow}>🎁 overlay</span>
      </div>
    </div>
    <div class="row"><button class="danger" onclick={() => cmd('visual.reset', { part: 'all' }, 'Look & sound back to default')}>Reset all look & sound</button></div>
  {:else}
    <p class="muted">Waiting for the runtime…</p>
  {/if}
</section>

<style>
  .sub { font-weight: 700; margin: 12px 0 6px; }
  .seg { display: flex; gap: 0; } .seg button { border-radius: 0; flex: 1; } .seg button:first-child { border-radius: 8px 0 0 8px; } .seg button:last-child { border-radius: 0 8px 8px 0; }
  .seg button.on { background: #3a4f8a; border-color: #7c9be0; font-weight: 700; }
  .row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 6px 0; }
  .chk { display: flex; align-items: center; gap: 6px; }
  .num { width: 44px; } input[type='range'] { flex: 1; min-width: 120px; }
  .tests button { padding: 5px 9px; font-size: 13px; }
  .colors { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; margin: 6px 0; }
  .col { display: flex; align-items: center; gap: 6px; font-size: 13px; padding: 3px 6px; border-radius: 6px; border: 1px solid transparent; }
  .col.custom { border-color: #7c9be0; }
  .col input { width: 34px; height: 26px; padding: 0; border: none; background: none; }
  .preview { border-radius: 10px; padding: 10px; margin: 8px 0; }
  .pp { border: 2px solid; border-radius: 10px; padding: 10px; display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .hp { width: 120px; height: 12px; border-radius: 6px; background: #0006; overflow: hidden; } .hp i { display: block; width: 65%; height: 100%; }
  .btn { border: 1px solid; border-radius: 8px; padding: 4px 10px; font-size: 13px; }
  .small { font-size: 12px; } p.small { margin: 4px 0; }
</style>
