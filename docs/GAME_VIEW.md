# Game view + Live Runtime (Phase 4, gameplay mechanics)

Phase 4 makes the engine playable in a browser with the mouse. Graphics are deliberately minimal (boxes, text, HP bars, no animations). The owner's call for this phase: mechanics first. The gift simulator UI, Super Attack controls, TikTok connect and animations come later, together.

## Run it (Windows)

`run.bat game` or menu **12**. It builds the client, starts the runtime and opens `http://127.0.0.1:7420/game.html` in your browser. Ctrl+C stops it.

The same URL works as a TikTok LIVE Studio **Link source** (it ends in `.html`). The page is designed at 1920×1080 and scales to any window or source size.

## Controls

| | |
|---|---|
| Play a card | Click it. Cards that need a target: click the card, then click a monster (highlighted yellow). With one monster alive it plays at once. |
| Cancel targeting | Right-click or Esc |
| Keyboard | `1`-`9` play the card in that hand slot, `E` ends the turn |
| Potions | Top bar. Click to use (targeted potions work like cards) |
| Deck | "Deck" button (top right) |
| Log | "Log" button: the combat log on the left |

Screens: map (pick a yellow node), combat, reward (card / potion / skip), shop (buy, remove a card), event, rest (heal or upgrade), treasure, card choice (remove/upgrade/discard), victory/defeat with stats and a **New run** button (pick the difficulty).

## How it fits together

```
browser (Svelte 5, packages/game-client)  ⇄  WebSocket /ws  ⇄  Live Runtime (packages/runtime, Node 24)
                                                                 └─ LiveSession: engine (mode-roguelike) + gift pipeline + bridge
```

- `packages/runtime/src/view.ts` builds a render-ready **GameView** from the run state: names, texts, playable cards and their legal targets, intents (icon kind + damage), map node states, shop/reward legality. The browser never loads content files and never decides rules. It only sends commands.
- `session.ts`: `LiveSession` (one run + gift pipeline). It accepts `game.command` (any engine command, validated by the reducer) and `game.newRun`. The gift/queue commands also exist on the server already, but have no UI yet.
- `server.ts` serves the built client from `packages/game-client/dist` and runs the WebSocket using the `@tcg/protocol` envelope (hello → subscribe → snapshot; command → commandResult).
  - Other devices on the same network need the access code (`packages/shared/src/lan.ts`, see INSTALL.md). With network access off it binds to 127.0.0.1 only.
  - WebSocket connections from other websites are refused (Origin check).
  - Only files inside `dist` are served.
- Topics used: `game.state`, `game.log`, `runtime.health`. Snapshots are coalesced (16 ms).
- `queues.actions` also carries `pendingDamage`: all gift damage held for the next attack or turn. The game view shows it above the hero as "+X Damage Next Turn" and it goes away once the attack uses it. Gifts that act right away are not counted.
- Gift journal: `userdata/sessions/<time>/pipeline.jsonl`.

## Dev tips

- `node packages/runtime/cli/serve.ts --seed abc --difficulty hard --port 7420` starts with a fixed seed.
- For live UI editing, run `npx vite packages/game-client` (port 5173, proxies `/ws` to 7420) next to the runtime.
- `run.bat check` now also runs `svelte-check` on the client.

## Tests

`packages/runtime/test/runtime.test.ts` covers:

- the map and combat views (playable flags match the engine's legal moves);
- a targeted card changing HP;
- illegal commands being refused without changing state;
- a full run played through the session, then New run;
- intent classification;
- HTTP static + WebSocket snapshot/command round trip and Origin refusal.

The UI was also driven end to end in headless Chrome (map → combat → targeting → potion → reward → event → rest → treasure → shop → remove card → defeat → new run) with no console errors.
