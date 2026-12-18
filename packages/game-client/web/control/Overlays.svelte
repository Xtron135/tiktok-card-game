<script lang="ts">
  import { c, toast } from './ctl.svelte.ts';
  const list = $derived(c.health?.overlays ?? []);
  const url = (p: string) => `${location.origin}${p}`;
  async function copy(p: string) {
    try { await navigator.clipboard.writeText(url(p)); toast.show('Link copied. In LIVE Studio: Add source → Link → paste.'); }
    catch { toast.show(url(p)); }
  }
</script>

<section class="card">
  <h2>🖼 Overlays <span class="muted small">(one Link source each in TikTok LIVE Studio)</span></h2>
  {#each list as o (o.path)}
    <div class="ov">
      <div class="info"><span class="nm">{o.name}</span> <span class="muted sz">{o.size}</span><code>{url(o.path)}</code></div>
      <button onclick={() => copy(o.path)}>Copy</button><a href={o.path} target="_blank" rel="noreferrer">Open</a>
    </div>
  {/each}
  <p class="muted small">Pages are transparent and scale to the source size. Suggested source size is shown; keep the same width:height ratio.</p>
</section>

<style>
  .ov { display: grid; grid-template-columns: 1fr auto auto; gap: 10px; align-items: center; padding: 5px 0; border-bottom: 1px solid #1f2433; }
  .info { min-width: 0; } .nm { font-weight: 600; } .sz { font-size: 12px; }
  code { display: block; font-size: 12px; color: #9fc0f0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; user-select: all; }
  a { color: #9fc0f0; font-size: 13px; } .small { font-size: 12px; } p.small { margin: 8px 0 0; }
</style>
