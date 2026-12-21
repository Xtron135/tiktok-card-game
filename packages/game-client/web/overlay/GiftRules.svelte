<script lang="ts">
  /**
   * Gift rules overlay: the gift rules that are ON right now ("what each gift does"), updated live when the host
   * flips a rule in the control panel. Text only by default; gift icons (TikTok's own, learned from real gifts, or
   * the host's custom link) show when "Show icons on the overlay" is on in the control panel's Gift icons list.
   * Long lists scroll slowly by themselves.
   */
  import Stage from './Stage.svelte';
  import { liveConnection, preview } from './live.svelte.ts';
  import type { RulesView } from '../lib/conn.svelte.ts';
  const c = liveConnection(['rules.gift']);
  type Row = RulesView['rules'][number];
  const SAMPLE: Row[] = [
    { id: 's1', name: '5 Roses = Heal 10', enabled: true, side: 'helpPlayer', when: '', does: 'Heal 10 HP.', timing: 'right away', gifts: [{ name: 'Rose', icon: null }] },
    { id: 's2', name: 'Perfume = +20 damage', enabled: true, side: 'helpPlayer', when: '', does: 'Your next attack: +20 damage.', timing: 'on your next attack card', gifts: [{ name: 'Perfume', icon: null }] },
  ];
  const live = $derived((c.rules?.rules ?? []).filter((r) => r.enabled));
  const rows = $derived(preview && !live.length ? SAMPLE : live);
  const showIcons = $derived(c.rules?.icons.showOnOverlay ?? false);

  // auto-scroll when the list is taller than the panel
  let viewport: HTMLDivElement | undefined = $state();
  let list: HTMLDivElement | undefined = $state();
  let overflow = $state(0);
  $effect(() => {
    if (!viewport || !list) return;
    const measure = () => { overflow = Math.max(0, list!.scrollHeight - viewport!.clientHeight); };
    const ro = new ResizeObserver(measure);
    ro.observe(viewport); ro.observe(list);
    measure();
    return () => ro.disconnect();
  });
  const scrollSec = $derived(Math.max(8, overflow / 25 + 6));
</script>

<Stage w={560} h={720}>
  <div class="ov-panel gr">
    <div class="ov-title">🎁 Gifts = Power</div>
    <div class="vp" bind:this={viewport}>
      <div class="list" class:scroll={overflow > 0} style:--dist="-{overflow}px" style:--dur="{scrollSec}s" bind:this={list}>
        {#each rows as r (r.id)}
          <div class="row" class:monster={r.side === 'helpMonsters'}>
            {#if showIcons && r.gifts.some((g) => g.icon)}
              <div class="icons">{#each r.gifts as g (g.name)}{#if g.icon}<img src={g.icon} alt={g.name} title={g.name} referrerpolicy="no-referrer" onerror={(e) => ((e.currentTarget as HTMLImageElement).style.display = 'none')} />{/if}{/each}</div>
            {/if}
            <div class="txt">
              <div class="when ov-shadow">{r.name}</div>
              <div class="does">→ {r.does} <span class="tm">({r.timing})</span></div>
            </div>
          </div>
        {:else}
          <div class="empty">No gift rules are on.</div>
        {/each}
      </div>
    </div>
  </div>
</Stage>

<style>
  .gr { width: 100%; max-height: 100%; display: flex; flex-direction: column; overflow: hidden; }
  .vp { flex: 0 1 auto; min-height: 0; overflow: hidden; }
  .list.scroll { animation: roll var(--dur) ease-in-out infinite alternate; }
  @keyframes roll { 0%, 12% { transform: translateY(0); } 88%, 100% { transform: translateY(var(--dist)); } }
  .row { display: flex; align-items: center; gap: 12px; padding: 10px 12px; margin: 0 0 8px; border-radius: calc(var(--ov-radius) * .6); background: var(--ov-row); border-left: 4px solid var(--ov-accent); }
  .row.monster { border-left-color: #e06a5a; }
  .icons { display: flex; gap: 4px; flex-shrink: 0; }
  .icons img { width: 48px; height: 48px; object-fit: contain; }
  .txt { min-width: 0; }
  .when { font-size: 22px; font-weight: 800; line-height: 1.2; }
  .row.monster .when { color: #ffb0a4; }
  .does { font-size: 18px; margin-top: 3px; color: var(--ov-gold); font-weight: 600; line-height: 1.25; }
  .tm { color: color-mix(in srgb, var(--ov-text) 65%, #888); font-weight: 500; font-size: 15px; }
  .empty { color: color-mix(in srgb, var(--ov-text) 70%, #888); font-size: 20px; }
</style>
