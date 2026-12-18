<script lang="ts">
  /** Big popup: "SUPER ATTACK READY" while armed, "SUPER ATTACK!" for a few seconds when a burst fires. Empty otherwise. */
  import Stage from './Stage.svelte';
  import { liveConnection } from './live.svelte.ts';
  import { preview, overlayKey } from './live.svelte.ts';
  const c = liveConnection(['queues.superAttack']);
  const holdMs = $derived((c.visual?.settings.overlays[overlayKey]?.holdSec ?? 4) * 1000);
  let seenBursts: number | null = null;
  let firedUntil = $state(0);
  let now = $state(Date.now());
  setInterval(() => (now = Date.now()), 250);
  $effect(() => {
    const b = c.superAttack?.bursts;
    if (b === undefined) return;
    if (seenBursts !== null && b > seenBursts) firedUntil = Date.now() + holdMs;
    seenBursts = b;
  });
  const fired = $derived(firedUntil > now);
  const armed = $derived(preview || (!!c.superAttack?.enabled && !!c.superAttack?.armed));
</script>

<Stage w={1280} h={400}>
  {#if fired}
    <div class="pop fired ov-shadow"><div class="big">⚡ SUPER ATTACK! ⚡</div><div class="small">All gift actions fire. Monsters skip their turn!</div></div>
  {:else if armed}
    <div class="pop armed ov-shadow"><div class="big">⚡ SUPER ATTACK READY</div><div class="small">{c.superAttack?.count || 5} gift actions waiting for the next attack</div></div>
  {/if}
</Stage>

<style>
  .pop { position: absolute; inset: 40px 60px; border-radius: calc(var(--ov-radius) * 2); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px; animation: in .25s ease-out; }
  .big { font-size: 80px; font-weight: 900; letter-spacing: 2px; white-space: nowrap; }
  .small { font-size: 36px; font-weight: 700; }
  .armed { background: #2a1a00cc; border: 4px solid #ffb648; color: #ffd27a; box-shadow: 0 0 40px #ffb64888; }
  .fired { background: #4a0a00dd; border: 4px solid #ff5a3a; color: #fff1c0; box-shadow: 0 0 60px #ff5a3aaa; animation: slam .5s cubic-bezier(.2,1.5,.4,1), shake .4s .45s; }
  .armed { animation: in .25s ease-out, pulse 1.2s ease-in-out .25s infinite alternate; }
  @keyframes slam { from { transform: scale(2.2); opacity: 0; } to { transform: scale(1); opacity: 1; } }
  @keyframes shake { 0%, 100% { translate: 0 0; } 25% { translate: -14px 4px; } 50% { translate: 12px -4px; } 75% { translate: -6px 0; } }
  @keyframes pulse { from { box-shadow: 0 0 20px #ffb64866; } to { box-shadow: 0 0 60px #ffb648cc; } }
  @keyframes in { from { transform: scale(.85); opacity: 0; } to { transform: scale(1); opacity: 1; } }
</style>
