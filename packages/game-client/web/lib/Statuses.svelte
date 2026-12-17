<script lang="ts">
  import type { StatusView } from '../../../runtime/src/view.ts';
  let { list }: { list: StatusView[] } = $props();
</script>

<div class="statuses">
  {#each list as s (s.id)}
    <span class="st {s.kind}" title={s.text || s.name}>{s.name} {s.stacks}</span>
  {/each}
</div>

<style>
  .statuses { display: flex; flex-wrap: wrap; gap: 6px; min-height: 28px; justify-content: center; }
  .st { font-size: 15px; padding: 2px 8px; border-radius: 10px; background: #1c2130; border: 1px solid currentColor; }
</style>
