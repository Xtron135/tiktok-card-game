<script lang="ts">
  import { untrack } from 'svelte';
  import { conn } from './conn.svelte.ts';
  import { ui } from './ui.svelte.ts';
  let { current, difficulty, onDone }: { current: string; difficulty: string; onDone?: (() => void) | undefined } = $props();
  let character = $state(untrack(() => current));
  let diff = $state(untrack(() => difficulty));
  async function start() {
    if (await ui.run(conn.command('game.newRun', { character, difficulty: diff }))) onDone?.();
  }
</script>

<div class="newrun">
  <div class="chars">
    {#each conn.characters as c (c.id)}
      <button class="char" class:sel={c.id === character} onclick={() => (character = c.id)}>
        <b>{c.name}</b><span class="muted">{c.maxHp} HP</span><span class="desc">{c.description}</span>
      </button>
    {/each}
  </div>
  <div class="row">
    <select bind:value={diff}>{#each conn.difficulties as d}<option value={d}>{d}</option>{/each}</select>
    <button class="primary" disabled={ui.busy} onclick={start}>Start new run</button>
  </div>
</div>

<style>
  .newrun { display: flex; flex-direction: column; align-items: center; gap: 20px; }
  .chars { display: flex; gap: 20px; }
  .char { width: 300px; min-height: 150px; display: flex; flex-direction: column; gap: 8px; align-items: center; text-align: center; font-size: 22px; }
  .char.sel { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent); }
  .desc { font-size: 15px; color: #b8bfd0; }
  .row { display: flex; gap: 12px; }
  select { font: inherit; font-size: 20px; background: #2a3142; color: inherit; border: 1px solid #4a5570; border-radius: 8px; padding: 8px; }
</style>
