<script lang="ts">
  import Stage from './Stage.svelte';
  import Meter from './Meter.svelte';
  import QueueList from './QueueList.svelte';
  import { liveConnection } from './live.svelte.ts';
  const c = liveConnection(['queues.actions', 'queues.superAttack']);
</script>

<Stage w={480} h={900}>
  <div class="col"><div class="m"><Meter {c} /></div><div class="q"><QueueList {c} max={8} /></div></div>
</Stage>

<style>
  .col { display: flex; flex-direction: column; gap: 14px; height: 100%; } .m { height: 140px; flex: none; } .q { flex: 1; min-height: 0; }
</style>
