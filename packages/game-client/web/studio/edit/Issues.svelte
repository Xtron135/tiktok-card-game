<script lang="ts">
  import type { ProjectContent } from './content.svelte.ts';
  let { pc, file }: { pc: ProjectContent; file: string } = $props();
  const list = $derived(pc.issues[file] ?? []);
</script>

<div class="bar">
  <button class="primary" disabled={!pc.dirty[file] || pc.saving} onclick={() => pc.save(file)}>💾 Save {file.replace('_', ' ')}</button>
  <button disabled={!pc.dirty[file]} onclick={() => pc.revert(file)}>Undo changes</button>
  {#if pc.dirty[file]}<span class="warn">Unsaved changes</span>{:else}<span class="muted">Saved</span>{/if}
</div>
{#if list.length}
  <div class="issues">
    <b>Not saved. Fix these first:</b>
    {#each list.slice(0, 30) as i, n (n)}<div>⛔ <code>{i.where}</code> {i.message}</div>{/each}
  </div>
{/if}

<style>
  .bar { display: flex; gap: 8px; align-items: center; margin-bottom: 10px; flex-wrap: wrap; }
  .warn { color: #f0c060; font-size: 13px; } .muted { color: #8a93a8; font-size: 13px; }
  .issues { background: #3a1d1d; border: 1px solid #8a3a3a; border-radius: 8px; padding: 8px 12px; margin-bottom: 10px; font-size: 13px; display: flex; flex-direction: column; gap: 3px; }
  code { color: #f0b0a0; }
</style>
