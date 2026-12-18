<script lang="ts">
  /** Full-stage FX layer: turn banners, gift action toasts, Super Attack cinematic, victory/defeat flash. */
  import { fx } from './fx.svelte.ts';
  import { look } from './look.svelte.ts';
  const CONFETTI = ['#ffd75e', '#ff6b8a', '#5ec8ff', '#7fe08a', '#c49bff'];
</script>

<div class="fxscreen" class:still={!look.motion}>
  {#if fx.banner}
    {#key fx.banner.id}
      <div class="banner {fx.banner.kind}"><div class="t">{fx.banner.text}</div>{#if fx.banner.sub}<div class="s">{fx.banner.sub}</div>{/if}</div>
    {/key}
  {/if}

  <div class="gifts">
    {#each fx.gifts as g (g.id)}
      <div class="gift"><span class="ico">🎁</span><div><div class="lbl">{g.label}</div>{#if g.who}<div class="who">from {g.who}</div>{/if}</div></div>
    {/each}
  </div>

  {#if fx.superId}
    {#key fx.superId}
      <div class="super">
        <div class="dark"></div>
        {#if look.motion}<div class="bolt b1"></div><div class="bolt b2"></div><div class="bolt b3"></div>{/if}
        <div class="sword">⚡ SUPER ATTACK ⚡</div>
        <div class="sub">All gift actions fire · monsters skip their turn</div>
      </div>
    {/key}
  {/if}

  {#if fx.ending}
    <div class="ending {fx.ending}">
      {#if fx.ending === 'victory' && look.fancy}
        {#each Array(40) as _, i (i)}<i class="conf" style:left="{(i * 37) % 100}%" style:background={CONFETTI[i % 5]} style:animation-delay="{(i % 10) * 70}ms" style:animation-duration="{1600 + (i % 7) * 180}ms"></i>{/each}
      {/if}
    </div>
  {/if}
</div>

<style>
  .fxscreen { position: absolute; inset: 0; pointer-events: none; z-index: 20; overflow: hidden; }
  .banner { position: absolute; top: 300px; left: 0; right: 0; display: flex; flex-direction: column; align-items: center; padding: 18px 0;
    background: linear-gradient(90deg, transparent, #000a 20%, #000a 80%, transparent); animation: bannerIn 900ms ease-out both; }
  .banner .t { font-size: 72px; font-weight: 900; letter-spacing: 6px; text-shadow: 0 4px 12px #000; }
  .banner .s { font-size: 24px; color: var(--muted, #aab); }
  .banner.player .t { color: var(--accent, var(--accent)); }
  .banner.enemy .t { color: #ff7a6a; }
  .banner.super .t, .banner.boss .t { color: #ffb648; }
  .banner.victory .t { color: var(--accent, var(--accent)); font-size: 96px; }
  .banner.boss .t { font-size: 96px; color: #ff4a3a; }
  @keyframes bannerIn { 0% { opacity: 0; transform: scaleY(.2); } 20% { opacity: 1; transform: none; } 80% { opacity: 1; } 100% { opacity: 0; } }

  .gifts { position: absolute; top: 90px; right: 30px; display: flex; flex-direction: column; gap: 10px; align-items: flex-end; }
  .gift { display: flex; align-items: center; gap: 12px; padding: 10px 18px; border-radius: 14px; background: #241a40ee; border: 2px solid #9b7bff; box-shadow: 0 0 22px #9b7bff88;
    max-width: 560px; animation: giftIn 2800ms ease-out both; }
  .gift .ico { font-size: 34px; } .gift .lbl { font-size: 22px; font-weight: 800; } .gift .who { font-size: 16px; color: #d9c8ff; }
  @keyframes giftIn { 0% { opacity: 0; transform: translateX(120px); } 10% { opacity: 1; transform: none; } 85% { opacity: 1; } 100% { opacity: 0; transform: translateX(40px); } }

  .super { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; }
  .super .dark { position: absolute; inset: 0; background: radial-gradient(ellipse at center, #3a1400cc, #000e 70%); animation: fadeIO 1900ms ease both; }
  .super .sword { position: relative; font-size: 130px; font-weight: 900; color: #fff1c0; letter-spacing: 4px; white-space: nowrap;
    text-shadow: 0 0 30px #ff7a1a, 0 0 60px #ff3a00, 0 6px 0 #6a1a00; animation: slam 1900ms cubic-bezier(.2,.9,.2,1) both; }
  .super .sub { position: relative; font-size: 34px; font-weight: 700; color: #ffd27a; animation: fadeIO 1900ms ease both; }
  .bolt { position: absolute; top: -10%; width: 14px; height: 120%; background: linear-gradient(#fff, #ffd27a 40%, transparent); filter: blur(2px) drop-shadow(0 0 20px #ffb648);
    transform: skewX(-18deg); opacity: 0; animation: bolt 1900ms steps(1) both; }
  .b1 { left: 22%; animation-delay: 150ms; } .b2 { left: 70%; animation-delay: 420ms; } .b3 { left: 48%; animation-delay: 820ms; width: 26px; }
  @keyframes slam { 0% { transform: scale(3); opacity: 0; } 30% { transform: scale(3); opacity: 0; } 45% { transform: scale(.92); opacity: 1; } 52% { transform: scale(1.04); } 85% { transform: scale(1); opacity: 1; } 100% { transform: scale(1.3); opacity: 0; } }
  @keyframes fadeIO { 0% { opacity: 0; } 12% { opacity: 1; } 82% { opacity: 1; } 100% { opacity: 0; } }
  @keyframes bolt { 0% { opacity: 1; } 8% { opacity: 0; } 12% { opacity: .8; } 18% { opacity: 0; } }

  .ending { position: absolute; inset: 0; animation: fadeIO 3400ms ease both; }
  .ending.victory { background: radial-gradient(ellipse at center, #ffd75e33, transparent 70%); }
  .ending.defeat { background: radial-gradient(ellipse at center, transparent 30%, #5a0000cc); }
  .conf { position: absolute; top: -20px; width: 12px; height: 18px; border-radius: 2px; animation: fall linear both; }
  @keyframes fall { from { transform: translateY(0) rotate(0); } to { transform: translateY(1150px) rotate(720deg); } }

  .still .banner, .still .gift, .still .super .sword { animation-name: fadeIO; }
</style>
