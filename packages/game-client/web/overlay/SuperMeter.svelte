<script lang="ts">
  import Stage from './Stage.svelte';
  import Meter from './Meter.svelte';
  import { liveConnection } from './live.svelte.ts';
  const c = liveConnection(['queues.superAttack']);
</script>

<Stage w={480} h={140}><Meter {c} /></Stage>
