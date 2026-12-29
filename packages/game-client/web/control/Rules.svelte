<script lang="ts">
  import { c, cmd } from './ctl.svelte.ts';
  const v = $derived(c.rules);
  let open = $state(true);
  let iconsOpen = $state(false);
  let drafts = $state<Record<string, string>>({});
  const draft = (g: { name: string; custom: string | null }) => drafts[g.name] ?? g.custom ?? '';
  // TikTok's official gift list (all gifts), loaded when the search is first used
  type Official = { id: string; name: string; coins: number; icon: string };
  let all = $state.raw<Official[]>([]);
  let loadedFor = '';
  let find = $state('');
  const cat = $derived(v?.icons.catalog);
  async function loadAll() {
    const stamp = cat?.fetchedAt ?? '-';
    if (loadedFor === stamp) return;
    loadedFor = stamp;
    try { all = await (await fetch('/api/gift-catalog')).json(); } catch { loadedFor = ''; }
  }
  $effect(() => { if (iconsOpen) void loadAll(); });
  const found = $derived.by(() => {
    const q = find.trim().toLowerCase();
    if (!q) return [];
    const n = /^\d+$/.test(q) ? Number(q) : null;
    return all.filter((g) => g.name.toLowerCase().includes(q) || g.coins === n).sort((a, b) => a.coins - b.coins);
  });
  async function saveIcon(name: string, url: string | null) {
    if (await cmd('giftIcons.set', { gift: name, url }, url ? `Icon saved: ${name}` : `${name}: back to TikTok icon`)) delete drafts[name];
  }
</script>

<section class="card rules">
  <h2 class="hd"><span>🎁 Gift rules (what each gift does)</span><button class="small" onclick={() => (open = !open)}>{open ? 'Hide' : 'Show'}</button></h2>
  {#if v && open}
    <table>
      <thead><tr><th>On</th><th>When</th><th>Does</th></tr></thead>
      <tbody>
        {#each v.rules as r (r.id)}
          <tr class:off={!r.enabled} class:monster={r.side === 'helpMonsters'}>
            <td><input type="checkbox" checked={r.enabled} title={r.enabled ? 'Turn this rule off' : 'Turn this rule on'}
              onchange={(e) => cmd('rules.setEnabled', { id: r.id, value: e.currentTarget.checked }, `${e.currentTarget.checked ? 'ON' : 'OFF'}: ${r.name}`)} /></td>
            <td><b>{r.name}</b><div class="muted">{r.when}</div></td>
            <td>{r.does}<div class="muted">{r.timing}</div></td>
          </tr>
        {/each}
      </tbody>
    </table>
    <div class="icons-hd">
      <button class="small" onclick={() => (iconsOpen = !iconsOpen)}>{iconsOpen ? '▾' : '▸'} Gift icons (for overlays)</button>
      <label class="small"><input type="checkbox" checked={v.icons.showOnOverlay} onchange={(e) => cmd('giftIcons.showOnOverlay', { value: e.currentTarget.checked })} /> Show icons on the Gift rules overlay</label>
    </div>
    {#if iconsOpen}
      <div class="find">
        <input placeholder="Search all TikTok gifts by name or coins..." bind:value={find} />
        <span class="muted">{cat?.count ?? 0} official gifts{cat?.fetchedAt ? ` · updated ${new Date(cat.fetchedAt).toLocaleString()}` : ''}</span>
        <button class="small" disabled={cat?.refreshing} onclick={() => cmd('giftIcons.refreshCatalog')}>{cat?.refreshing ? 'Updating...' : 'Update gift list'}</button>
      </div>
      {#if cat?.error}<p class="small warn">Could not update from TikTok ({cat.error}). Using the saved list.</p>{/if}
      {#if find.trim()}
        <div class="found">
          {#each found.slice(0, 60) as g (g.id)}<div class="fg"><img src={g.icon} alt="" loading="lazy" referrerpolicy="no-referrer" /><b>{g.name}</b><small>{g.coins} 🪙</small></div>{:else}<span class="muted">No gift found.</span>{/each}
        </div>
        {#if found.length > 60}<p class="muted small">Showing 60 of {found.length}. Type more to narrow it down.</p>{/if}
        <p class="muted small">Use the exact name in a gift rule (Studio → Gift rules) and its icon shows up by itself.</p>
      {/if}
      <table class="icons">
        <tbody>
          {#each v.icons.gifts as g (g.name)}
            <tr>
              <td class="pic">{#if g.icon}<img src={g.icon} alt="" referrerpolicy="no-referrer" />{:else}<span class="none">🎁</span>{/if}</td>
              <td class="gn"><b>{g.name}</b><div class="muted">{g.custom ? 'your link' : g.tiktok ? 'TikTok icon' : 'not in the TikTok list: check the spelling'}{g.coins !== null ? ` · ${g.coins} 🪙` : ''}</div></td>
              <td class="in"><input placeholder="https://... or /gift-icons/rose.png" value={draft(g)} oninput={(e) => (drafts[g.name] = e.currentTarget.value)}
                onkeydown={(e) => { if (e.key === 'Enter') void saveIcon(g.name, draft(g).trim() || null); }} /></td>
              <td class="btns"><button class="small" disabled={draft(g).trim() === (g.custom ?? '')} onclick={() => saveIcon(g.name, draft(g).trim() || null)}>Save</button>
                {#if g.custom}<button class="small" title="Forget your link and use TikTok's own icon" onclick={() => saveIcon(g.name, null)}>Clear</button>{/if}</td>
            </tr>
          {/each}
        </tbody>
      </table>
      <p class="muted small">Icons come from TikTok's official gift list, updated once a day when the game starts. Your link wins over it. For your own pictures, put the file in the <code>userdata/gift-icons/</code> folder and type <code>/gift-icons/&lt;file name&gt;</code>. Saved on this PC for every project.</p>
    {/if}
    <p class="muted small">Switches are saved for this project and kept after a restart. Editing what a rule does comes with the rule editor (Phase 7); for now the rules come from the project's live/gift_rules.json.</p>
  {/if}
</section>

<style>
  .hd { display: flex; justify-content: space-between; align-items: center; }
  .small { font-size: 12px; padding: 3px 10px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th { text-align: left; color: #8a93a8; font-weight: 500; padding: 4px 6px; border-bottom: 1px solid #2a3142; }
  td { padding: 6px; vertical-align: top; border-bottom: 1px solid #1f2533; }
  td:first-child { width: 28px; }
  .muted { color: #8a93a8; font-size: 12px; margin-top: 2px; }
  tr.off td:not(:first-child) { opacity: 0.45; text-decoration: line-through; }
  tr.monster b { color: #f0a090; }
  p.small { font-size: 12px; margin: 8px 0 0; }
  .icons-hd { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; margin-top: 10px; }
  label.small { font-size: 12px; display: flex; gap: 6px; align-items: center; }
  table.icons td { vertical-align: middle; padding: 4px 6px; }
  table.icons td.pic { width: 40px; } .pic img { width: 32px; height: 32px; object-fit: contain; display: block; } .none { opacity: .4; font-size: 20px; }
  .gn { width: 160px; } .in input { width: 100%; box-sizing: border-box; font-size: 12px; }
  .btns { white-space: nowrap; width: 1%; }
  .find { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; margin-top: 8px; } .find input { flex: 1; min-width: 220px; }
  .warn { color: #ffb46a; }
  .found { display: grid; grid-template-columns: repeat(auto-fill, minmax(104px, 1fr)); gap: 6px; max-height: 320px; overflow: auto; margin-top: 8px; }
  .fg { display: flex; flex-direction: column; align-items: center; text-align: center; gap: 2px; padding: 6px 4px; background: #1a2030; border-radius: 8px; font-size: 12px; }
  .fg img { width: 44px; height: 44px; object-fit: contain; } .fg small { color: #ffd75e; }
  code { font-size: 11px; color: #9fc0f0; }
</style>
