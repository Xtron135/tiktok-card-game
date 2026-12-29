<script lang="ts">
  /**
   * Gift rules overlay: the gift rules that are ON right now ("what each gift does"), updated live when the host
   * flips a rule in the control panel. One link shows every gift table in turn: title, at most 5 rules at a time,
   * a slow scroll down when there are more, then a fade to the next table, and round again. Rules in no table come
   * last, without a table title. A table with no rule ON is skipped.
   * Each rule shows the icons of the gifts it names (TikTok's official icons, or the host's custom link) unless
   * "Show icons" is off in the control panel's Gift icons list. A rule for any gift shows a gift box.
   */
  import { tick, untrack } from 'svelte';
  import Stage from './Stage.svelte';
  import { liveConnection, preview } from './live.svelte.ts';
  import { look } from '../lib/look.svelte.ts';
  import type { RulesView } from '../lib/conn.svelte.ts';
  const c = liveConnection(['rules.gift']);
  type Row = RulesView['rules'][number];
  type Page = { key: string; title: string | null; rows: Row[] };

  const H = 720; // page height; the rows get what is left under the titles (18 = panel padding + border)
  const MAX_ROWS = 5, GAP = 8, MAX_ICONS = 10;
  const HOLD_MS = 8000;       // a table that fits
  const EDGE_MS = 3000;       // stop at the top and at the bottom of a long one
  const STEP_MS = 6000;       // per 5 rules when motion is off (jumps instead of scrolling)
  const PX_PER_SEC = 45;
  const FADE_MS = 600;

  const sample = (id: string, table: string, name: string, gift: string, side = 'helpPlayer'): Row => ({ id, table, name, enabled: true, side, when: '', does: '', timing: '', gifts: [{ name: gift, icon: null }] });
  const SAMPLE: Page[] = [
    { key: 'a', title: 'Help the player', rows: ['5 Roses = Heal 10', 'Perfume = +20 damage', 'Doughnut = +10 Block', 'Hat = Draw 2 cards', 'Heart = +1 Energy', 'Lion = Execute', 'Galaxy = Full heal'].map((n, i) => sample(`a${i}`, 'a', n, n)) },
    { key: 'b', title: 'Help the enemies', rows: ['TikTok = Monsters hit 3 harder', 'Ice Cream = Monster heals 10'].map((n, i) => sample(`b${i}`, 'b', n, n, 'helpMonsters')) },
  ];
  // `tables` / `table` are missing when the running game is older than this page: then it is one list without a title
  const live = $derived.by((): Page[] => {
    const on = (c.rules?.rules ?? []).filter((r) => r.enabled);
    const tables = c.rules?.tables ?? [];
    const ids = new Set(tables.map((t) => t.id));
    return [
      ...tables.map((t) => ({ key: `t:${t.id}`, title: t.title, rows: on.filter((r) => r.table === t.id) })),
      { key: 'rest', title: null, rows: on.filter((r) => !r.table || !ids.has(r.table)) },
    ].filter((p) => p.rows.length);
  });
  const pages = $derived(preview && !live.length ? SAMPLE : live);
  const showIcons = $derived(c.rules?.icons.showOnOverlay ?? false);

  let key = $state('');
  const page = $derived(pages.find((p) => p.key === key) ?? pages[0] ?? null);
  let list: HTMLDivElement | undefined = $state();
  let room: HTMLDivElement | undefined = $state();
  let y = $state(0), moveMs = $state(0), shown = $state(true);

  // All rows of a table are as tall as its tallest one, so 5 rows is always the same height.
  let rowH = $state(0), roomH = $state(0);
  function measure() {
    rowH = (list?.firstElementChild as HTMLElement | null | undefined)?.offsetHeight ?? 0;
    roomH = room ? H - room.offsetTop - 18 : 0;
  }
  $effect(() => {
    if (!list || !room) return;
    const ro = new ResizeObserver(measure);
    ro.observe(list); ro.observe(room);
    measure();
    return () => ro.disconnect();
  });
  const rowsTall = (n: number) => (n ? n * rowH + (n - 1) * GAP : 0);
  const count = $derived(page?.rows.length ?? 0);
  /** Rows that fit: 5, or fewer when the rows are very tall. Never half a row. */
  const fit = $derived(rowH && roomH ? Math.max(1, Math.min(MAX_ROWS, Math.floor((roomH + GAP) / (rowH + GAP)))) : MAX_ROWS);
  const viewH = $derived(rowsTall(Math.min(count, fit)));

  // The show restarts only when what is listed changes, not on every update (e.g. an icon learned from a gift).
  const signature = $derived(JSON.stringify([look.motion, showIcons, pages.map((p) => [p.key, p.title, p.rows.map((r) => [r.id, r.name])])]));
  $effect(() => {
    void signature;
    const stop = new AbortController();
    untrack(() => void run(stop.signal));
    return () => stop.abort();
  });
  const wait = (ms: number, s: AbortSignal) => new Promise<void>((ok) => { const t = setTimeout(ok, ms); s.addEventListener('abort', () => { clearTimeout(t); ok(); }, { once: true }); });

  async function run(s: AbortSignal) {
    if (!pages.some((p) => p.key === key)) key = pages[0]?.key ?? '';
    y = 0; moveMs = 0; shown = true;
    while (!s.aborted) {
      await tick();
      if (s.aborted) return;
      measure(); // now, not when the observer gets to it: the timings below need it
      const long = count > fit;
      if (!long && pages.length < 2) return; // everything is on screen: nothing to do
      if (!long) await wait(HOLD_MS, s);
      else if (look.motion) {
        await wait(EDGE_MS, s);
        if (s.aborted) return;
        const dist = rowsTall(count) - viewH;
        moveMs = Math.round((dist / PX_PER_SEC) * 1000);
        y = dist;
        await wait(moveMs + EDGE_MS, s);
      } else {
        for (let first = 0; !s.aborted; first += fit) {
          y = Math.min(first, count - fit) * (rowH + GAP);
          await wait(STEP_MS, s);
          if (first + fit >= count) break;
        }
      }
      if (s.aborted) return;
      shown = false;
      await wait(look.motion ? FADE_MS : 0, s);
      if (s.aborted) return;
      const i = pages.findIndex((p) => p.key === key);
      key = pages[(i + 1) % pages.length]?.key ?? '';
      moveMs = 0; y = 0; shown = true;
    }
  }
</script>

<Stage w={560} h={H}>
  <div class="ov-panel gr">
    <div class="ov-title">🎁 Gifts = Action</div>
    {#if page}
      <div class="body" class:hide={!shown} style:--fade="{FADE_MS}ms">
        {#if page.title}<div class="tt ov-shadow">{page.title}</div>{/if}
        <div class="room" bind:this={room}>
          <div class="vp" style:height={rowH ? `${viewH}px` : null}>
            <div class="list" style:gap="{GAP}px" style:transform="translateY({-y}px)" style:transition="transform {moveMs}ms linear" bind:this={list}>
              {#each page.rows as r (r.id)}
                {@const pics = r.gifts.filter((g) => g.icon)}
                <div class="row" class:monster={r.side === 'helpMonsters'}>
                  {#if showIcons}
                    <div class="icons" class:many={pics.length > 3}>
                      {#each pics.slice(0, MAX_ICONS) as g (g.name)}<img src={g.icon} alt={g.name} title={g.name} referrerpolicy="no-referrer" onerror={(e) => ((e.currentTarget as HTMLImageElement).style.display = 'none')} />{:else}<span class="box">🎁</span>{/each}
                      {#if pics.length > MAX_ICONS}<span class="more">+{pics.length - MAX_ICONS}</span>{/if}
                    </div>
                  {/if}
                  <div class="when ov-shadow">{r.name}</div>
                </div>
              {/each}
            </div>
          </div>
        </div>
      </div>
    {:else}
      <div class="empty">No gift rules are on.</div>
    {/if}
  </div>
</Stage>

<style>
  .gr { width: 100%; max-height: 100%; display: flex; flex-direction: column; overflow: hidden; }
  .body { display: flex; flex-direction: column; min-height: 0; transition: opacity var(--fade) ease; }
  .body.hide { opacity: 0; }
  .tt { flex-shrink: 0; font-size: 24px; font-weight: 800; line-height: 1.2; margin: 0 0 10px; color: var(--ov-gold); display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; overflow-wrap: anywhere; }
  .vp { overflow: hidden; }
  .list { display: grid; grid-auto-rows: 1fr; }
  .row { display: flex; align-items: center; gap: 12px; padding: 10px 12px; border-radius: calc(var(--ov-radius) * .6); background: var(--ov-row); border-left: 4px solid var(--ov-accent); }
  .row.monster { border-left-color: #e06a5a; }
  .icons { display: flex; gap: 4px; flex-shrink: 0; align-items: center; }
  .icons img { width: 48px; height: 48px; object-fit: contain; }
  .icons.many { flex-wrap: wrap; width: 176px; } .icons.many img { width: 32px; height: 32px; }
  .more { font-size: 16px; font-weight: 800; }
  .box { width: 48px; font-size: 36px; line-height: 48px; text-align: center; }
  .when { min-width: 0; font-size: 22px; font-weight: 800; line-height: 26px; /* whole px: row heights are multiplied */ overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; line-clamp: 3; overflow: hidden; }
  .row.monster .when { color: #ffb0a4; }
  .empty { color: color-mix(in srgb, var(--ov-text) 70%, #888); font-size: 20px; }
</style>
