<script lang="ts">
  import { c, cmd } from './ctl.svelte.ts';
  const v = $derived(c.rules);
  let open = $state(true);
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
</style>
