<script lang="ts">
  import Stage from './Stage.svelte';
  import QueueList from './QueueList.svelte';
  import { liveConnection } from './live.svelte.ts';
  const c = liveConnection(['queues.actions']);
</script>

<Stage w={480} h={720}><QueueList {c} max={7} /></Stage>
