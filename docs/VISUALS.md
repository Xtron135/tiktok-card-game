# Look & sound: animations, sound effects, quality, themes, overlay designer (Phase 8)

Everything here is set in the **control panel** (`run.bat game`, then `http://127.0.0.1:7420/control.html`),
card **🎨 Look & sound** and the **Design** button on each overlay. Settings are saved on this PC in
`userdata\settings\visual.json` (not inside a project; `uninstall.bat` keep mode keeps it)
and apply live to the game view and every overlay; no reload or re-adding of LIVE Studio sources needed.

## 1. Animations in the game view

| When | What you see |
|---|---|
| You play a card | the card flies from your hand to the target |
| Something is hit | red damage number (purple = from a gift), shake + white flash, HP bar drains (yellow trail), `🛡N` for the blocked part, `MISS` on a dodge |
| Block / heal / buff / debuff | blue `+N 🛡` with a pop on the block badge, green `+N`, coloured `+2 Strength` text |
| End turn | **ENEMY TURN** banner, then the monsters act **one by one** (each lunges, its hits land and your HP steps down hit by hit), then **YOUR TURN** and the new hand flies in |
| Monster dies | flash, grey-out and fade; boss deaths also shake the screen |
| Gift action runs | purple toast top-right: what it did and who sent it |
| Super Attack ready | glowing banner, attack cards in your hand glow orange |
| Super Attack fires | full-screen cinematic (lightning, big text, screen shake), then the hits |
| Combat won / run over | VICTORY banner; confetti on High quality |

While the enemy turn (or a Super Attack) plays, End turn shows "Wait…" and cards/potions are locked for that moment.
The game state itself is never delayed by more than the animation: reload the page any time and you see the real state.

## 2. Quality

| Quality | Use it when |
|---|---|
| Low | slow PC or the stream lags: no motion, only numbers, banners and sounds |
| Normal (default) | all animations, no particles |
| High | adds hit sparks, glow and confetti |

**Reduce motion** keeps Normal/High colours but turns off shaking, flying and zooming. Quality also applies to overlays.

## 3. Sound effects

Original sounds made by the browser (WebAudio), no audio files. Music is not part of the game: play your own.
- On/off, volume, and "Gift sound" (the sparkle when a gift action runs).
- Sound comes from the **game view** page, so LIVE Studio records it with your PC audio. Browsers block sound until
  you click once inside the page.
- **Test** buttons (Hit, Block, Gift, Super Attack, Victory) play that effect on the open game view.

## 4. Themes

Presets: Malam (default), Hutan, Senja, Laut, Neon. Each sets the colours and a font; you can override any colour
(background, panels, borders, text, soft text, highlight, good/buttons, HP/danger, overlay accent) and the font
(Windows fonts only). **Reset colours** goes back to the preset. The preview box shows the result.

## 5. Overlay designer

Press **Design** next to an overlay in the Overlays card:
- **Position in the source** (9 spots) and **Size** (50-150 %): place the overlay inside a bigger Link source.
- Panel opacity, corners, accent colour (default: theme's overlay accent), text colour, font.
- Gift alert and Super Attack popup: how many seconds they stay.
- The live preview uses sample data (Oreo, Budi, Cici) when nothing real is there; pages opened with `?preview=1`
  do the same. The real Link URL (without `?preview=1`) only shows real data.

## 6. For developers

- Runtime topic `game.fx`: batches of render hints built from engine events (`packages/runtime/src/fx.ts`), each with
  `hpAfter`/`blockAfter` so the view can step bars while it replays. Topic `settings.visual` + commands `visual.set`
  (partial patch), `visual.reset`, `visual.test` (`packages/runtime/src/visual.ts`).
- Client: `web/lib/fx.svelte.ts` (player, holds the previous snapshot during enemy turn / Super Attack),
  `FxScreen.svelte` (banners, toasts, cinematic), `sfx.ts` (sounds), `look.svelte.ts` (theme vars on `<html>`,
  `data-quality`, `data-motion`). Overlays: `overlay/Stage.svelte` applies the designer settings.
