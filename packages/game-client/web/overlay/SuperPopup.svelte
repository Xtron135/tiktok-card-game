<script lang="ts">
  /** Big popup: "SUPER ATTACK READY" while armed, "SUPER ATTACK!" for a few seconds when a burst fires. Empty otherwise. */
  import Stage from './Stage.svelte';
  import { liveConnection } from './live.svelte.ts';
  const c = liveConnection(['queues.superAttack']);
  let seenBursts: number | null = null;
  let firedUntil = $state(0);
  let now = $state(Date.now());
  setInterval(() => (now = Date.now()), 250);
  $effect(() => {
    const b = c.superAttack?.bursts;
    if (b === undefined) return;
    if (seenBursts !== null && b > seenBursts) firedUntil = Date.now() + 4000;
    seenBursts = b;
  });
  const fired = $derived(firedUntil > now);
  const armed = $derived(!!c.superAttack?.enabled && !!c.superAttack?.armed);
</script>

<Stage w={1280} h={400}>
  {#if fired}
    <div class="pop fired ov-shadow"><div class="big">⚡ SUPER ATTACK! ⚡</div><div class="small">All gift actions fire. Monsters skip their turn!</div></div>
  {:else if armed}
    <div class="pop armed ov-shadow"><div class="big">⚡ SUPER ATTACK READY</div><div class="small">{c.superAttack?.count} gift actions waiting for the next attack</div></div>
  {/if}
</Stage>

<style>
  .pop { position: absolute; inset: 40px 60px; border-radius: 30px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px; animation: in .25s ease-out; }
  .big { font-size: 80px; font-weight: 900; letter-spacing: 2px; white-space: nowrap; }
  .small { font-size: 36px; font-weight: 700; }
  .armed { background: #2a1a00cc; border: 4px solid #ffb648; color: #ffd27a; box-shadow: 0 0 40px #ffb64888; }
  .fired { background: #4a0a00dd; border: 4px solid #ff5a3a; color: #fff1c0; box-shadow: 0 0 60px #ff5a3aaa; }
  @keyframes in { from { transform: scale(.85); opacity: 0; } to { transform: scale(1); opacity: 1; } }
</style>
