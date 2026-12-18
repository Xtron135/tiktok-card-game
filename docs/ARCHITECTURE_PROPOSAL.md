# Technical Proposal: Customizable Roguelike Card Battler with TikTok LIVE Gifting

Status: **Draft for review, no implementation yet** (per master prompt §19 and §20)
Date: 2026-12-17 (rev 4: Windows only, see §0.1 D7)
Companion document: [DATA_MODELS.md](./DATA_MODELS.md) (schemas and type sketches)

---

## 0. TL;DR (the decisions in one page)

| Decision | Recommendation |
|---|---|
| Overall shape | **Headless Live Runtime + separate UI processes** (a refined Approach C). The Live Runtime is a small Node.js process with no UI of its own. Everything visual is a web page it serves. |
| Config vs Live | **Separate processes, shared code.** Studio (Configuration Mode) and Live Runtime never share a process. Live loads an immutable **built snapshot** of the project, so editing in Studio can never change a running stream. |
| Language | **TypeScript everywhere** (engine, gift pipeline, server, UIs). One language means the Gift Simulator, Studio preview and Live Mode all run the *same* engine code. |
| Runtime | **Node.js 24 LTS** (maintenance support to April 2028), pinned. Re-evaluate Node 26 LTS in 2027. |
| TikTok connector | **`tiktok-live-connector` (unofficial, community-maintained)** behind a replaceable `GiftSource` interface. It depends on a third-party signing service (Euler Stream). There is **no public official TikTok API for real-time LIVE gift events** that we could find. |
| Game rendering | **DOM + CSS (Svelte 5)** for cards, HUD and overlays, with a tiny optional `<canvas>` layer for particles. **Not** PixiJS/Phaser for the MVP. A card game is mostly text and static images; the DOM idles at ~0% CPU/GPU when nothing moves, while a WebGL render loop does not. |
| Desktop shell | **MVP: none** (open the pages in a browser / OBS browser source). **Later: Tauri 2** launcher + Studio window (uses the OS webview, much lighter than Electron). |
| Data | **JSON project files** (versioned, schema-validated with Zod), **CSV** for leaderboard and gift ledger, **append-only JSONL journal** for crash recovery. **No database** in the MVP. |
| Assets | `sharp` (libvips) pipeline: keep originals for Studio, generate **WebP live variants** and thumbnails at build time. Live never loads originals. |
| Real-time comms | One local HTTP server + one WebSocket endpoint with topic subscriptions, snapshot-then-delta, and coalesced broadcasts (≤15 Hz). Bound to `127.0.0.1` by default. |
| AI images | Optional Studio-only plugin; provider interface (cloud APIs with the user's key, or a user-run local server such as ComfyUI). **Blocked while a Live session runs** unless explicitly overridden. |
| MVP | One playable roguelike run (map, combat, rewards, shop, rest, boss), JSON-editable content, full gift pipeline (all six aggregation modes incl. combos), both queues, **Super Attack**, simulator, leaderboard CSV, 5 overlays. Visual editors come right after MVP. |

### 0.1 Owner decisions (rev 2)

| # | Decision | Consequence in this proposal |
|---|---|---|
| D1 | **The host plays the game.** It must be a good, fun, challenging game **with 0 viewers**; viewers and gifts only spice it up. | No auto-pilot. Base difficulty is tuned for solo play; gifts are additive and capped so they never decide a run on their own (§5.4, §15). Every gift feature degrades to "nothing happens" with zero viewers. |
| D2 | **Landscape first** (16:9, 1920×1080 reference). | Game view, overlays and presets target landscape; portrait becomes a later layout preset (§3.2, §14.2). |
| D3 | **Super Attack threshold**: user-set number (e.g. 10). When the Pending Action Queue holds that many actions, the **next player attack fires all of them at once and the monster turn is skipped**. The number can be changed **at any time during the live stream**. | New mechanic in §13.2, data model in DATA_MODELS §8.5, live control in the Control Panel, meter overlay. |
| D4 | Super Attack uses **≥ threshold**, and skips **all monsters' actions for that one turn only** (cards may have AOE, so a partial skip makes no sense). | §13.2 defaults confirmed; partial-skip options removed. |
| D5 | **TikTok LIVE Studio is the primary capture tool**; OBS is "KIV", a future improvement. | Capture guide, overlay presets and Phase 0/5 tests target LIVE Studio first (§14.3a). OBS support stays possible (same URLs) but is not tested for MVP. |
| D6 | UI framework left to our recommendation → **Svelte 5**. | §4 unchanged. |
| D7 | **Windows only** (Windows 10/11). The streaming setup is TikTok LIVE Studio on Windows, so Linux support is dropped (overrides master prompt §2.14 / §19 "Cross-Platform"). | No Linux scripts, builds, CI or testing. Tauri uses WebView2 only; WebKitGTK concerns removed. |
| D8 | **Show the viewer's display name** (TikTok nickname, e.g. "Oreo"), not the @username, in leaderboards, overlays and in-game text. | Identity rule in §16.1: key = TikTok user id, display = latest nickname (fallback @username). |

---

## 1. Understanding of the project

You want a **platform**, not just a game:

1. **A game runtime** that a streamer plays on stream (initially a deck-building roguelike), whose state viewers can influence through TikTok LIVE gifts.
2. **A gift-to-gameplay pipeline** that is fully data-driven: any gift / coin value / combination / sequence, aggregated per viewer or across the community, mapped to any game action with configurable timing, all visible to viewers in real time through queue overlays.
3. **A content studio** where non-programmers create cards, monsters, bosses, dungeons, events, shops, card templates, overlays and gift rules, using their own (or AI-generated) art.
4. **Strict performance isolation**: the streaming PC is already running TikTok LIVE Studio / OBS, so Live Mode must be lean, and heavy tools (editors, asset processing, AI) must never compete with it.
5. **A foundation for future modes** (TCG-style battlers) without building them now.

The two non-negotiable success criteria are: **(a)** the roguelike is genuinely fun and stable on its own, played by the host, with zero viewers (confirmed by the owner, D1: gifts are an add-on; the game works offline), and **(b)** the gift pipeline is **correct** (no double execution, no lost gifts, transparent to viewers).

Things that were not explicitly asked but matter (covered below): TikTok's own LIVE rules about gift-triggered games of chance (§22, risk 3), privacy of viewer data when sharing projects (§16.4), CSV/Excel formula injection from usernames (§16.3), the "streamer went AFK so the pending action never fires" problem (§14.5), whale balancing (§15), and gift streak semantics (§9.4).

---

## 2. Recommended overall system architecture

### 2.1 Process view

```
┌────────────────────────── Streaming PC ──────────────────────────────┐
│                                                                       │
│  [Launcher]  (Phase 10: tiny Tauri tray app; MVP: run.bat)            │
│     │ starts/stops, shows RAM/CPU of children                          │
│     ├──────────────┬───────────────────────────┐                      │
│     ▼              ▼                           ▼                      │
│  ┌──────────────────────────┐   ┌─────────────────────────────────┐   │
│  │  LIVE RUNTIME (Node)      │   │  STUDIO (only when editing)     │   │
│  │  headless, ~60-100 MB     │   │  studio-server (Node) + Studio  │   │
│  │                           │   │  UI (browser / Tauri window)    │   │
│  │  GiftSource adapters      │   │  editors, asset pipeline,       │   │
│  │  Gift pipeline            │   │  simulator, AI plugin, builder  │   │
│  │  Game engine (authority)  │   └──────────────┬──────────────────┘   │
│  │  Leaderboard + CSV        │                  │ writes              │
│  │  HTTP + WS server         │◄─── reads ── project/.build/<snapshot>  │
│  └────────────┬──────────────┘                                         │
│               │ ws://127.0.0.1:PORT  (topics)                          │
│     ┌─────────┼───────────────┬──────────────────────┐                 │
│     ▼         ▼               ▼                      ▼                 │
│  Game View  Control Panel   Overlays (queues,     OBS / TikTok LIVE    │
│  (streamer  (queue pause,   leaderboard, HP...)   Studio browser/link  │
│  plays it)  cancel, conn.)  transparent pages  ── sources capture them │
└───────────────────────────────────────────────────────────────────────┘
          ▲
          │ WebSocket (unofficial webcast feed via signing provider)
     TikTok LIVE  ←→  Euler Stream sign server (third party)
```

### 2.2 Layer view (logical separation, master prompt §2.17 and §19)

| Layer | Responsibility | Knows about TikTok? | Knows about rendering? |
|---|---|---|---|
| `connectors` | Talk to TikTok/simulator, emit normalized `GiftEvent`s | Yes (only layer that does) | No |
| `gift-pipeline` | Dedupe, Gift Event Queue, aggregation, combos, mapping, Pending Action Queue | No (only normalized events) | No |
| `engine-core` + `mode-roguelike` | Deterministic game rules, trigger points, command execution | No | No |
| `runtime` | Wires the above, owns clock, persistence, HTTP/WS | Via adapters | No |
| `live-client`, `overlays` | Render state received over WS, send player input | No | Yes |
| `studio` | Edit project data, build snapshots | No (uses simulator + connection test) | Yes |

Each arrow points one way: connectors → pipeline → engine. The engine never imports anything from the pipeline or connector; it only exposes **commands** and **trigger points**. This is what keeps the TikTok connector replaceable and the engine testable.

### 2.3 Why the runtime is headless

The single biggest performance lever: **the authoritative game state lives in a ~60-100 MB Node process, not in a browser.** Any window (game view, overlays, Studio) can be closed, crash or reload without losing state; on reconnect it receives a snapshot. This directly satisfies "closing Configuration Mode must not affect Live", "overlay disconnects must not break the game", and "the overlay server must not require the configuration UI to stay open".

---

## 3. Configuration Mode vs Live Mode

### 3.1 Comparison of the three approaches

Numbers below are **order-of-magnitude estimates** from typical Chromium/WebView/Node footprints, not measurements of this project. Phase 0 includes a spike to measure them on your hardware.

| Criterion | A: Single app (switch modes) | B: Two separate apps | C: Launcher + separate processes (**recommended, headless variant**) |
|---|---|---|---|
| RAM during stream | Worst: editor code, asset tools and AI client stay loaded unless carefully lazy-loaded. Electron: 250-500 MB. | Good: only Live app. | **Best**: Node runtime (~60-100 MB) + game view webview (~150-250 MB) + OBS sources. Studio absent. |
| CPU idle | Risk of editor background work (file watchers, thumbnailing) | Low | **Lowest** (no editor, DOM idles) |
| GPU | Same renderer as B/C | Same | Same; DOM/CSS compositor only animates on change |
| Startup | Slow (loads everything) | Fast | Fast for Live; Studio starts only on demand |
| Dev complexity | Lowest at first, grows badly (mode leaks) | Medium (two packaging pipelines, duplicated settings) | Medium (IPC/WS contract, but we need WS anyway for overlays) |
| Maintainability | Poor long-term (everything coupled) | OK, but code sharing must be disciplined | **Good**: shared packages, one protocol |
| Reliability | One crash kills the stream | Isolated | **Isolated**; UIs are stateless clients |
| Windows support | Fine | Fine | Fine |
| Run both simultaneously | Not really (one process) | Yes | **Yes**, with a guard (Studio cannot push changes into a running session) |

**Recommendation: C, headless variant.** We need a local server anyway (overlays are required to be browser sources), so making *every* UI a client of that server costs almost nothing extra and gives isolation for free. A pure Approach B would duplicate the server and packaging. Approach A is only better for the first two weeks of development.

**Disadvantages of C** (accepted): two Node entrypoints to package; a versioned WS protocol to maintain; slightly more moving parts for users (mitigated by the launcher and one-click "Go Live").

### 3.2 Who renders the game the streamer plays?

The streamer must *click cards*, so the game view needs input. Options:

| Option | Pros | Cons |
|---|---|---|
| **Game view in a dedicated window (Tauri webview, or browser app-window in MVP), captured by LIVE Studio window/game capture** (recommended; OBS later) | One render, real mouse input, can be resized freely | Window capture needs the window un-minimized |
| Game view as OBS browser source with "Interact" | Zero extra window | Awkward input, LIVE Studio "link source" interaction is limited |
| Interactive window + separate spectator browser source | Clean capture | **Renders twice** (double GPU/RAM). Only as an option. |

**Layout (D2): landscape first.** The game view is designed for 16:9 at a 1920×1080 reference resolution and scales to 1280×720 / 2560×1440 (CSS scaling of one fixed-size stage, so layouts never reflow mid-stream). Default arrangement: monsters right, player left, hand along the bottom, queue panels and Super Attack meter in a configurable side column, so a capture of only the game window already shows everything. Portrait layout is a later preset, not part of the MVP.

### 3.3 Project staging ("Build / Prepare for Live") — recommended

Yes, this improves both performance and reliability:

1. Studio edits the **source project** (`project/`).
2. **Validate**: schema checks, broken references, missing assets, unreachable rooms, gift rules that can never fire, conflicting exclusive rules, action targets the game mode does not support.
3. **Build** into `project/.build/<buildId>/`: resolved JSON (all references inlined/indexed), optimized assets, an asset manifest with content hashes and preload groups per room.
4. Live Runtime loads a specific `buildId` and treats it as **read-only**. Editing in Studio produces a *new* build; the running session keeps using its own.
5. "Hot apply" is allowed **only** for a whitelisted subset (overlay colors/fonts, queue display options, balancing caps) and only when the streamer presses **Apply to live session** in the Control Panel, never automatically.

Cost: a build step (seconds, mostly image encoding, cached by hash). Benefit: Live never decodes a 4000×4000 PNG, never hits a broken reference mid-stream, and Studio crashes cannot corrupt the running game.

---

## 4. Technology stack (with justification)

Versions: exact versions are **pinned in `package-lock.json`** (done in Phase 1) and documented in `docs/DEPENDENCIES.md`. Below are the lines we will pin to, verified current on 2026-12-17.

| Concern | Choice | Why | Alternatives considered |
|---|---|---|---|
| Language | **TypeScript (strict)** | One language for engine, pipeline, server, UI. Game logic shared by simulator, Studio preview and Live. Best TikTok connector ecosystem is JS. | Python (great `TikTokLive` lib, but forces a second language for UI and duplicates engine logic); Rust (fast, but TikTok libs less maintained, slower iteration for game rules); Go (no UI story) |
| Runtime | **Node.js 24 LTS** | Mature, Maintenance LTS until Apr 2028; native WebSocket/fetch; official Windows x64/ARM64 builds. | Node 26 LTS (newer Active LTS; move to it in 2027 once deps confirm); Bun/Deno (smaller ecosystem guarantees for `sharp` and the connector) |
| Package manager / repo | **npm workspaces monorepo** (changed from pnpm in Phase 1) | Ships with Node, one lockfile, no corepack (removed in Node 25+) | pnpm, Nx/Turborepo (overkill for now) |
| UI framework | **Svelte 5** | Compiles away, tiny runtime, no virtual DOM, very fast updates of many small numbers (HP, queue counters). Same components in Studio, game view and overlays (e.g. the **card renderer**). | React (bigger runtime, more re-render care; better if you plan to hire React devs); Vue (fine middle ground); Qt (native, but splits UI from web overlays and makes the card renderer non-shareable) |
| Game rendering | **DOM + CSS transforms/opacity**, optional small canvas particle layer | Cards are text-heavy layouts; DOM text is crisp and localizable; CSS transform/opacity animations run on the compositor; **zero work when idle**. Easy quality tiers. | **PixiJS 8** (v8.19 is current; excellent if we later need hundreds of sprites/particles; keep as an optional effect layer); Phaser (full engine, heavier, own scene system we don't need); Three/WebGL (no) |
| Desktop shell | **Tauri 2** (2.13.x current), **Phase 10** | Uses the Windows WebView2 runtime (Chromium-based, preinstalled on Windows 10/11): installer ~10 MB vs ~100 MB+, much lower RAM than Electron. Node runtime ships as a sidecar. | Electron (heavier: bundles its own Chromium; fallback if WebView2 causes problems); no shell at all (MVP) |
| HTTP/WS server | `node:http` + **`ws`** | Minimal deps, proven, low overhead | Fastify (+plugin) if routing grows; uWebSockets.js (faster but native binary, unnecessary at our scale) |
| Validation / schemas | **Zod** | TS types + runtime validation + JSON Schema export (for the Studio forms and external tooling) from one definition | TypeBox, Ajv + hand-written schemas |
| Image processing | **`sharp`** (libvips) | Fast, low memory, prebuilt binaries for Windows x64/ARM64, WebP/AVIF/GIF support | `@napi-rs/image`, ImageMagick CLI |
| Tests | **Vitest** + fake clock | Pipeline correctness tests with virtual time (all 10 required scenarios) | Jest |
| Storage | JSON (project), CSV (leaderboard/ledger), JSONL (journal) | Human-readable, diffable in git, no DB server | SQLite (only if we later need queries over millions of gift rows; `node:sqlite` exists as a future option) |

### 4.1 Platform: Windows only (D7)

Target is Windows 10/11 x64 (ARM64 best-effort). The game view is a local URL, so it can also be opened in Chrome/Edge as a fallback to the Tauri/WebView2 window. All paths use Node's `path` module and per-user folders (e.g. `%LocalAppData%`) rather than hard-coded drive letters.

---

## 5. Game engine architecture

### 5.1 Principles

- **Deterministic reducer**: `(state, command, rng) -> (newState, events[])`. Seeded RNG per run. Same inputs → same outputs. Enables replays, tests, and crash recovery by replaying the journal.
- **Headless**: no DOM, no timers. Time comes from an injected `Clock`.
- **Data-driven effects**: cards, monster intents, statuses, relics, events, shop items **and gift actions** all use the same **Effect op list** (e.g. `damage`, `gainBlock`, `applyStatus`, `draw`, `gainGold`, `spawnMonster`). One effect interpreter, one place to balance and test.
- **Trigger points**: the engine announces well-defined moments (`run.roomEnter`, `combat.playerTurnStart`, `combat.beforePlayerAttack`, `combat.monsterTurnEnd`, …). The Pending Action Queue subscribes to these. The engine does not know gifts exist.
- **Safe action windows**: external actions (from gifts) are only executed at trigger points or between player commands, never in the middle of resolving a card, so state is always consistent.

### 5.2 State machine (roguelike mode)

```
Run ─► MapSelect ─► Room
                    ├─ Combat: StartOfCombat → [PlayerTurn: start → draw → (play | potion | end) → end]
                    │                         → [MonsterTurn: start → intents resolve → end] → loop
                    │                         → Victory → Rewards | Defeat → RunOver
                    ├─ Shop / Event / Rest / Treasure / Upgrade / Custom
                    └─ back to MapSelect (next floor at boss clear)
```

### 5.3 Mechanics coverage (master prompt §3)

- **Attributes**: core (HP, maxHP, energy, maxEnergy, block, gold) plus **user-defined attributes** declared in data (e.g. `mana`, `rage`) usable by effects and conditions.
- **Statuses** (Strength, Weak, Vulnerable, Poison, Burn, Regen, Stun, Slow, custom): defined in data with `stacking` (`intensity | duration | both | none`), `decay` rule, and hooks (`onTurnStart`, `onDamageDealt`, `modifyOutgoingDamage`, …) expressed as effect ops and modifiers.
- **Cards**: type is a string enum the user can extend; keywords (`exhaust`, `retain`, `ethereal`, `innate`, custom); upgrades as patch objects; targeting (`self | singleEnemy | allEnemies | randomEnemy | none`).
- **Monsters**: intent patterns without code: `sequence`, `weightedRandom` with no-repeat rules, `conditional` (hp below X, turn N, ally dead), and **phases** for multi-phase bosses (phase switch triggers, e.g. at 50% HP, with entrance effects).
- **Advanced scripting**: **postponed**. If basic ops prove insufficient, add sandboxed scripts later (e.g. QuickJS compiled to WASM, with CPU/time limits). Never `eval` user code in the runtime.
- **Dungeon**: per-act generator config: rows, columns, path count, room-type weights per row band, guaranteed rows (e.g. treasure at mid, rest before boss), elite min floor, no consecutive shops, encounter pools by difficulty tier. Or a **hand-authored fixed map**.

### 5.4 Solo-first design (D1)

The host plays, and the game must be good with **zero viewers**:

- **Difficulty is tuned without gifts.** Encounter tiers, elite/boss HP and the reward economy are balanced (and play-tested in Phase 2) as a normal solo roguelike. Gifts are never needed to win.
- **Optional difficulty levels** (e.g. Normal / Hard / Ascension-style modifiers defined in data) so the host keeps a real challenge over many streams.
- **Gift effects are additive and bounded.** Helpful gifts are capped per turn/encounter by the limiter, so a big gifter makes a fight exciting, not trivial. Harmful gifts (Mode B/C) have player protection so trolls cannot end a run alone (§15).
- **Silent degradation.** With no viewers or no TikTok connection, queues and meters hide or show "idle"; no feature waits on gifts.
- **Engine test**: an automated "no-gift" simulation of many seeded runs with a simple bot player gives win-rate and run-length stats to catch broken balance early (the bot is a test tool only, not an auto-pilot for streams).

### 5.5 Game-mode plugin boundary (future modes, §16)

```ts
interface GameModeModule {
  id: string; schemaVersion: number;
  contentSchemas: ZodSchemas;          // what content types this mode needs
  createRun(content, seed): State;
  reduce(state, command, ctx): Result; // deterministic
  triggerPoints: TriggerPointDef[];    // e.g. 'combat.beforePlayerAttack'
  actionCatalog: ActionDef[];          // gift-targetable actions + params
  clientBundle: string;                // renderer for the game view
}
```

Shared platform services (assets, gifts, queues, leaderboard, overlays, projects, audio, logging) only depend on this interface. That is the **only** abstraction we build for future modes now.

---

## 6. Card and monster asset management

### 6.1 Storage layout

- `assets/source/<category>/` originals as uploaded (Studio only).
- `assets/meta/<assetId>.json` metadata: id, name, tags, category, dimensions, bytes, hash, licence/source note, created-by (upload | AI with prompt).
- References in content use **asset IDs**, never paths, so rename/replace never breaks cards.
- Reference index (computed): "used by" lists for safe delete and "find unused assets".

### 6.2 Optimization pipeline (Studio + build)

| Variant | Used by | Typical settings |
|---|---|---|
| `source` | Studio editors | untouched |
| `thumb` | asset browser | 256 px WebP q70 |
| `live` | Live game view & overlays | per-category max size (e.g. card art 512 px, monster 768 px, backgrounds 1920 px), WebP q80, alpha preserved |
| `sprite` | animations | GIF / frame sequences converted to sprite sheets (or animated WebP) at live size |

- Warnings for oversized uploads and a **memory estimate**: decoded RGBA ≈ w × h × 4 bytes (a 2048² image is 16 MB in RAM/VRAM regardless of file size). This is the real reason to downscale.
- SVG: sanitized on import (strip scripts/external refs), rasterized for live when complex.

### 6.3 Runtime loading

- Asset manifest groups assets **per room/encounter**. Preload the next reachable rooms' groups while the player is on the map screen; release previous combat's monster art after leaving.
- `<img decoding="async">` / `createImageBitmap` to keep decode off the main thread.
- No "load everything at startup".

---

## 7. Built-in card designer

**Approach: template = layered layout spec (JSON) rendered by the same Svelte `CardView` component used in Live.** True WYSIWYG, one renderer.

- Template layers: frame/background image, art window (with crop/position/scale per card), text boxes (name, cost, type line, description with keyword/icon tokens like `{dmg}` `{blk}` `[icon:energy]`), rarity gem, stat badges.
- Each layer binds to card fields or constants; style options: font (bundled or uploaded), size, color, stroke/shadow, alignment, auto-shrink to fit.
- Rarity/type **variants** inside a template (e.g. gold border for rare) instead of separate templates.
- Description text is **generated from the effect list** with overrides allowed, so "Deal 6 damage" updates automatically when upgraded or buffed in combat (like the reference games show modified values).
- Editor UX: drag/resize on a canvas with snapping; property panel; live preview with sample cards. Build: Phase 4 (MVP uses one default template, configurable via JSON).
- Optional "bake" step at build time is **not** needed: CSS-rendered cards are cheap; baking would break dynamic numbers.

---

## 8. AI image generation integration

**Optional Studio plugin, provider-based. Never part of Live.**

```ts
interface ImageProvider {
  id: string; kind: 'cloud' | 'local';
  listModels(): Promise<Model[]>;
  generate(req: {prompt, negativePrompt?, width, height, seed?, model, n}): Promise<Job>;
  estimateCost?(req): CostEstimate | null;
}
```

- **Cloud** providers the user can link by logging in (owner, 2026-12-18: no manual API keys): **Puter** (Puter.js, user-pays, free monthly allowance) and **OpenRouter** (OAuth PKCE login gives the key). See [AI_IMAGES.md](./AI_IMAGES.md).
- **Local**: talk to a **user-run** local server (e.g. ComfyUI or AUTOMATIC1111-style HTTP APIs). We do not bundle or start models.
- **Keys** stored in the OS credential store (Tauri secure storage / OS keychain), **never in project files** (projects get shared).
- History (prompt, seed, model, provider, cost if known) saved in asset metadata → "regenerate / variations".
- **Live guard**: when the Live Runtime reports an active session, Studio disables local generation by default and shows a warning; cloud generation is allowed (no local GPU) but throttled. Override is explicit per session.
- Prompt templates per category ("card art, centered subject, transparent background…") to get consistent style.

---

## 9. TikTok LIVE integration: feasibility and limitations

> This section is the most time-sensitive. Re-verify before Phase 5.

### 9.1 What is official vs unofficial (as of 2026-12-17)

| Option | Status | What it gives | Notes |
|---|---|---|---|
| **TikTok for Developers public APIs** (Login Kit, Display, Content Posting, Research API…) | **Official** | Account/profile/content features | We found **no public official API that streams real-time LIVE gift events to third-party apps**. Do not plan around one. |
| **TikTok LIVE Studio "Interactive Games" library** | **Official (TikTok product)** | Curated games where gifts trigger in-game effects inside LIVE Studio | A third-party write-up states there is **no public application form or developer program** for getting a game into this library. Not a path for us now; watch for changes. |
| **`tiktok-live-connector`** (Node.js, zerodytrash) | **Unofficial**, community-maintained, MIT. Its README: *not an official API, a reverse engineering project.* | Real-time `gift`, `chat`, `like`, `member`, `social`, room info, streak info (`repeatCount`, `repeatEnd`, `giftType`), extended gift info (name, cost, images) | Latest release on its GitHub page: **v2.5.0** (breaking changes in the 2.x line, ESM-only since 2.0). Uses **Euler Stream** signing by default; v2.3 "decoupled" Euler via a configurable route. **Recommended primary adapter.** |
| **`TikTokLive`** (Python, isaackogan) | **Unofficial**, community | Same feed | Latest release seen: 6.2.0. Same author as Euler Stream. Would be our choice only if the stack were Python. |
| **Euler Stream** (signing service / WebSocket API) | **Third-party commercial service**, not TikTok | Signs webcast connection requests; also offers a direct WS event API with SDKs | Free tier is **rate-limited per IP** (a third-party comparison lists ~1,000 requests/day and 10 WS connections, paid tier ~$50/month); outages or TikTok changes can make it temporarily unavailable. Pricing claims come from a competitor's article, verify on Euler's site. |
| Other proxies (e.g. TikSync / tik.tools) | **Third-party commercial** | Similar to Euler | Self-reported claims, untested. Could be another adapter. |
| **TikFinity** (streamer tool many creators already use) | **Third-party**, unofficial | Reportedly exposes a local events API | Possible future adapter ("use the TikFinity you already run"). Verify before committing. |

**Conclusion:** Real-time gift integration is **feasible but unofficial**. It can break without notice when TikTok changes its internal protocol, and depends on a third-party signer. The design must assume that and degrade gracefully.

### 9.2 Account connection and security

- Connect by **username (uniqueId) only**, read-only, anonymous. This needs no TikTok password or session cookie.
- We will **not** ask for TikTok passwords and will not ship features that log in as the user. Newer connector versions support authenticated WebSocket sessions with cookies; we keep that **off** and out of scope (security + ToS risk).
- Sending chat messages requires an API key in the connector; out of scope.
- An optional **Euler API key** field (stored in OS keychain) for streamers who hit the free rate limit.

### 9.3 Adapter interface (replaceability)

```ts
interface GiftSource {
  id: 'tiktok-live-connector' | 'simulator' | 'euler-ws' | 'tikfinity' | string;
  connect(target: { uniqueId: string }, opts): Promise<void>;
  disconnect(): Promise<void>;
  status$: Observable<ConnectionStatus>;      // disconnected | connecting | connected | offline (user not live) | error(reason) | rateLimited(retryAt)
  events$: Observable<NormalizedSourceEvent>; // gifts + optionally chat/like/follow for future use
  fetchGiftCatalog?(): Promise<GiftCatalogEntry[]>;
}
```

The **simulator implements the same interface**, so the pipeline cannot tell the difference (§18 requirement).

### 9.4 Gift streak semantics (important correctness detail)

TikTok "streakable" gifts (`giftType: 1`, e.g. Rose combos) emit **several events during one streak** with `repeatEnd: false` and an increasing `repeatCount`, then a final event with `repeatEnd: true`. Two naive approaches are wrong:

- Counting every event → **double counting** (`repeatCount` is cumulative).
- Counting only `repeatEnd: true` → **correct but delayed** until the viewer stops tapping (can be many seconds), bad UX.

**Our approach: delta normalization.** Track `lastRepeatCount` per streak key `(userId, giftId, groupId-or-first-seen-time)`. For each event emit a normalized `GiftEvent` with `quantity = repeatCount - lastRepeatCount` (skip if ≤0). Close the streak on `repeatEnd` or after a timeout. Result: viewers see gifts arrive instantly, totals are exact, and duplicates from a reconnect produce delta 0 → ignored.

### 9.5 Value semantics (do not invent)

- The connector exposes a per-gift cost field (`diamondCount` in the webcast data) which the community treats as the **coin price** of the gift. Creator-side diamond earnings are **not** what this field represents. We label it **"coin value (as reported by connector)"** and let users override per gift in the Gift Catalog.
- Unknown/new gifts: value 0 + flagged in the event log → mapping can use a fallback rule or ignore.

### 9.6 Failure behaviour

- Exponential backoff reconnect with jitter (respect rate limits: start at ~10 s, cap ~5 min); visible status in Control Panel and an optional overlay badge.
- Offline (streamer not live) is a normal state, not an error.
- Game always continues; gift features simply idle.
- On reconnect: dedupe by event ID and streak delta (§11.2) so already processed gifts never execute twice.

### 9.7 Latency expectation

End-to-end latency from viewer tap to our process is outside our control (a third-party article quotes ~3-5 s first-event latency via Euler's proxy; direct connections may be faster). Design overlays around "a few seconds is normal" and keep our own pipeline latency < 100 ms excluding intentional aggregation windows.

---

## 10. Gift-to-action mapping architecture

### 10.1 Pipeline stages (five separate components, as required in §5.4)

```
GiftSource ─► Normalizer ─► Deduper ─► [1] GIFT EVENT QUEUE
                                             │ (bounded, journaled)
                                             ▼
                                     [2] AGGREGATION SYSTEM
                               (buckets per rule & scope, windows,
                                thresholds, combo detectors)
                                             │ AggregateResult
                                             ▼
                                     [3] MAPPING ENGINE
                         (priority tiers, conflict resolution, claims,
                          value formulas, balancing limiter)
                                             │ ActionInstance
                                             ▼
                                     [4] PENDING ACTION QUEUE
                     (trigger conditions, priority, merge, expiry, pause)
                                             │ when trigger point fires
                                             ▼
                                     [5] GAME ENGINE  (command executor)
```

Every stage writes status transitions to the event bus (feeds the queue overlays) and to the journal.

### 10.2 Mapping rule = match + aggregation + action

A **mapping rule** is the user-facing unit ("When **Roses** from **the same viewer** total **≥10 coins** within **5 s** → **Deal 10 damage** to **front monster** on **next player attack**"):

- **Filter**: which gifts count (by gift id/name, value range, any gift, viewer allow/deny lists, team/side for Community Battle).
- **Aggregation**: mode A-F (§11) + scope + window.
- **Action template**: action id from the game mode's `actionCatalog`, parameters with **value formulas** (`amount = coins * 1`, `stacks = floor(quantity / 5)`, clamp min/max), target selector, execution timing, priority, expiry, merge key.
- **Priority tier and claim policy** (§10.3).
- Enabled/disabled, notes, tags; duplicate/edit/delete in Studio.

No gift names or values are hardcoded anywhere; even the defaults ship as an example project file.

### 10.3 Priority and conflict resolution

Rules live in ordered **tiers** (defaults: `combo` > `specificGift` > `valueThreshold` > `fallback`; users can reorder and add tiers). Each rule has a **claim policy**:

| Claim policy | Meaning |
|---|---|
| `exclusive` | Once this rule *uses* a gift event, lower tiers cannot use it. |
| `shared` | Gift also flows to other rules (explicit opt-in to multi-trigger). |
| `firstMatchInTier` | Within a tier, only the highest-ordered matching rule gets it. |

Each gift event carries **contribution units** (its coin value and quantity). A rule claims units; the ledger records `eventId → [ruleId, units]`. This is how we **prevent accidental double execution** and how the preview can explain "why did this gift do X and not Y".

**Combo vs lower tiers (the tricky case)**: a Rose might be the first part of "5 Roses = Heal 10" (combo) or just "1 coin = 1 damage" (value rule). Three selectable strategies per combo rule:

1. **Hold** (default for combos): while a combo is *possibly completable* within its window, its candidate gifts are held from lower exclusive tiers; if the window expires incomplete, they are released downstream. Correct, adds up to one window of delay.
2. **Parallel**: both fire (combo is a bonus). Zero delay, "double" effect by design.
3. **Retroactive**: lower tiers fire immediately; if the combo completes, the lower-tier actions that are **still pending** are cancelled and replaced. Zero delay, but only works if those actions haven't executed.

The Studio validator warns about rule sets where the same gift can match multiple exclusive rules ambiguously.

### 10.4 Balancing limiter (applied after mapping, before queueing)

Caps from §8: max value per event, per viewer per minute, max action value per second (token bucket), per-rule cooldown (global or per viewer), boss resistance/scaling, player/monster protection (e.g. "cannot drop below 1 HP from gifts", "boss immune to execute"), temporary immunity, max stacks of gift-sourced statuses, activity-based difficulty scaling. Clamped/blocked actions are logged with the reason and visible in the preview.

---

## 11. Gift aggregation and combo architecture

### 11.1 Buckets

Each rule owns **buckets** keyed by its scope:

| Scope | Bucket key |
|---|---|
| per viewer | `ruleId + userId` |
| community | `ruleId` |
| per gift type | `ruleId + giftId` (optionally `+ userId`) |
| custom grouping | `ruleId + hash(selected fields)` e.g. team |
| session | `ruleId + sessionId` (never closes on time) |

A bucket holds `{ events[], totalCoins, totalQty, perGift{}, perViewer{}, openedAt, lastAt, carry }`.

### 11.2 Windows (and the latency trade-off)

| Window type | Closes when | Use |
|---|---|---|
| `instant` | immediately | Mode A |
| `fixed` (tumbling) N s | N s after first gift | predictable timers, countdown on overlay |
| `debounce` N s, `maxWait` M s (**recommended default**) | N s after the *last* gift, but at most M s after the first | captures streaks/bursts while capping delay |
| `session` | never (threshold-driven) | long community goals |

**Trade-off** (for docs/UI): longer windows merge more gifts into bigger, more satisfying single actions and reduce queue spam, but add delay between gifting and seeing the effect. For livestream feel, keep effective delay under ~2-3 s for small gifts (e.g. debounce 1.5 s, maxWait 5 s) and use longer windows only for community goals, where the overlay shows a **countdown and running total** so waiting itself becomes engaging.

### 11.3 Modes A-F as one evaluator

| Mode | Implementation |
|---|---|
| A Individual | `instant` window, one result per event (quantity can be expanded to N actions or one action × N, configurable) |
| B Total value | sum `coins` in bucket at close |
| C Quantity | sum `quantity` at close |
| D Mixed | B with filter matching multiple gift ids |
| E Threshold | on every add: `while (total >= T)` emit; remainder policy: `carryOver` / `discard` / `onceThenReset` / `exactOnly`; optional max emits per close |
| F Combo | combo detector (below) |

Test case 5 (threshold 10, 25 coins, carry-over) → two 10-coin results immediately as thresholds cross, 5 coins kept in the bucket.

### 11.4 Combo detection

- **Multiset combo** ("3 Roses + 1 Perfume within 10 s, any order"): bucket keeps counts per gift; completes when all requirements ≥ required; consumed units removed (remaining stay for next combo). Optional `repeatable` and `maxPerWindow`.
- **Sequence combo** ("Rose → Finger Heart → Perfume in order"): small state machine per scope; each matching gift advances, wrong gift either resets or is ignored (`strictOrder` flag); timeout resets.
- **Same-viewer vs community**: scope as in §11.1; community combos can require **N distinct contributors**.
- Overlay shows partial progress ("Combo: 3/5 Roses, 4 s left").

### 11.5 Clock and concurrency

- Single-threaded event loop + **monotonic clock** (`performance.now()`), so no locking issues. Gifts arriving "simultaneously" are serialized in arrival order with a sequence number. This gives deterministic, uncorrupted aggregation (test 8).
- The clock is injected, so tests and the Studio preview can **fast-forward virtual time**.

### 11.6 Preview / test bench (§6.6)

Studio's Mapping Preview runs the **exact same pipeline package** in a sandbox runtime with a virtual clock and the simulator source. It shows a timeline: incoming events → bucket contents → rule match/claims → limiter → generated actions → (optionally) engine result against a test combat. Scenarios can be saved and re-run (they double as regression tests).

---

## 12. Gift Event Queue architecture

- **Bounded in-memory ring buffer** (default capacity e.g. 5,000 events) + **append-only JSONL journal** (`userdata/sessions/<id>/gifts.jsonl`), fsync batched every ~250 ms.
- Event ID: the webcast message id if the connector exposes one; otherwise a deterministic hash of `(source, userId, giftId, streakKey, repeatCount)`. Plus an internal monotonic `seq`.
- **Deduper**: LRU set of recent IDs (e.g. last 50k) + streak delta logic; persisted IDs reloaded from the journal on restart.
- Status machine: `received → waitingForAggregation → aggregating → readyForMapping → processed | ignored(reason) | failed(reason)`.
- **Pause gift processing** stops dequeueing, **not** receiving: events keep landing in the buffer/journal. On overflow while paused: policy `spillToJournal` (default: keep only references in RAM, never drop), `dropOldest`, or `rejectNew`, always logged + Control Panel warning (test 9).
- Recovery: on crash restart, replay journal events whose status is not terminal.

## 13. Pending Action Queue architecture

- `ActionInstance { id, sourceAggregateId, contributors[], actionId, params, target, timing, priority, mergeKey, createdAt, expiresAt, status, attempts }`.
- **Timing → trigger binding**: `immediate` (next safe window), `nextPlayerTurn`, `nextMonsterTurn`, `nextPlayerAttack`, `nextMonsterAttack`, `endOfTurn`, `startOfNextTurn`, `nextRoom`, `nextEncounter`, or `custom` (any trigger point id from the game mode catalog + optional condition such as "player HP < 30%").
- **Validity check at execution**: target still exists? action allowed in current phase (e.g. "add block" outside combat)? Policy per action: `retarget`, `defer` (wait for next valid trigger), `convert` (e.g. to gold), or `cancel`. Prevents "actions become invalid" failures (§15).
- **Processing policies**: FIFO, priority (stable), grouped by viewer / action type / target; selectable per queue.
- **Merging**: only actions with identical `mergeKey` (derived from actionId + target + timing + compatible params) and `merge: true` are merged (`Deal 5 + 10 + 15 → Deal 30`). Contributors are kept for credit in the overlay.
- **Controls**: pause/resume execution, cancel, reorder priority, skip, clear, per-action delay between executions (so viewers can *see* each one), max length + overflow policy, expiry (default e.g. 10 min, and see §14.5), stacking limits, duplicate handling.
- **Executing** is exclusive: one action at a time with an optional presentation delay (animation length), keeps Panel D meaningful.
- Statuses: `pending → waitingForTrigger → ready → executing → completed | cancelled | expired | failed`.

### 13.1 How the queues interact (one gift's life)

```
t=0.0  Rose×2 from Player123          GEQ: received → aggregating   (Panel A, B)
t=0.8  Rose×3 from Player123          bucket(rule R7, Player123): 5 coins
t=2.3  debounce closes                AggregateResult{5 coins}       GEQ: processed
       Mapping R7: "coins → damage, next player attack"
       Limiter OK                     PAQ: waitingForTrigger          (Panel C)
t=9.1  streamer plays an attack card  engine emits combat.beforePlayerAttack
       PAQ: ready → executing         engine adds +5 dmg modifier     (Panel D)
t=9.6  card resolves                  PAQ: completed                  (Panel E)
       leaderboard already updated at t=0.0 / 0.8 (it counts gifts, not actions)
```

### 13.2 Super Attack (owner requirement D3)

**Rule:** when the number of queued actions in the Pending Action Queue reaches the **Super Attack threshold** (example: 10), Super Attack becomes **armed**. The host's **next attack** then executes **all** queued actions at once, and the **monster turn that follows is skipped**.

**Where it lives:** it is a policy of the Pending Action Queue plus one engine command, not a gift rule. So it works with any mapping/aggregation setup and the engine still knows nothing about gifts.

**Flow**

```
PAQ count changes ──► SuperAttackController: count >= threshold ?  ──► armed  (overlay: "SUPER ATTACK READY!")
                                                    │ no
                                                    └─► meter "7 / 10"
host plays an Attack card
  └► engine emits combat.beforePlayerAttack
       └► controller (armed) takes a snapshot of the queued actions (later gifts wait for the next cycle)
            ├─ merge compatible actions (same rules as §13: 5+10+15 dmg → 30 dmg)
            ├─ execute in queue-policy order as one "burst", inside the attack's resolution window
            ├─ engine command  skipMonsterTurns(1)
            └─ the attack card resolves normally (with any +damage modifiers from the burst)
  └► end of player turn → monster turn SKIPPED → next player turn starts (draw, energy reset)
controller: disarmed, counter recalculated from what is still queued
```

**Behaviour details (proposed defaults, all configurable)**

| Topic | Default | Why / options |
|---|---|---|
| Threshold | 10; `0` = feature off | User-set; **changeable live** from the Control Panel (number field + ± buttons), applied **instantly** without rebuild. It is on the hot-apply whitelist (§3.3) and saved back to the session settings. |
| Comparison | count **≥** threshold | Confirmed by owner (D4). |
| What counts | actions with status `pending` / `waitingForTrigger` (not executing/completed/expired) | Option: count only `helpPlayer` actions, or count **coin value** instead of action count. |
| What "all of it" executes | **all** queued actions, whatever their original timing (`nextPlayerTurn`, `nextRoom` etc. are pulled forward) | Option `helpPlayerOnly`: monster-side actions stay queued. Actions that only make sense on a monster attack (e.g. "+10 to next monster attack") **stay queued** because there is no monster attack this round. |
| Which attack | the next card of type `attack` (user-defined types can be marked "counts as attack") | Option: any card play. |
| Outside combat | stays armed until the next attack in the next combat | Prevents losing it on the map/shop screen. |
| Monster turn skip | the **next monster turn only**, for **all monsters** (confirmed, D4: cards can be AOE, so skipping only the target would be illogical). Their intents are kept for the following turn. | Option: also skip monster status ticks (default: poison etc. still ticks, only monster actions are skipped). |
| Boss handling | allowed; boss protections from the limiter still apply (resistance, no execute) | Option: disable skip on bosses, or on final boss phase only. |
| Burst size cap | none by default; optional `maxActionsPerBurst` | Safety for a huge queue. |
| Presentation | compressed per-action delay (e.g. 150 ms instead of normal delay), total burst capped at ~4 s, then a "SUPER ATTACK" banner + screen shake on the attack | Viewers see every action resolve without stalling the game. |
| Cooldown | at most once per player turn (natural) | Option: cooldown in turns. |
| Zero viewers | never arms; meter hidden when the queue is empty | Fits D1. |

**Edge cases handled**

- Gifts arriving **during** the burst are not included (snapshot), so they count toward the next Super Attack.
- If the attack kills all monsters mid-burst, the remaining combat-only actions follow their `onInvalid` policy (`defer` to next combat by default); non-combat ones (gold, heal) still execute.
- If the threshold is **lowered live** below the current count, it arms immediately; if **raised**, an armed state is cancelled before the next attack.
- Pausing action execution (§13) also freezes Super Attack (it won't fire while paused).
- Each burst is journaled as one `SuperAttackEvent` with the list of action ids, so crash recovery never runs it twice.

**Overlays/UI**: `/overlay/super-attack-meter.html` ("7 / 10", glow when armed) and a **separate** `/overlay/super-attack-popup.html` banner (owner request: separate Link sources), the same meter as a panel in `/game.html` and inside `/overlay/all-queues.html`.

**Engine change it needs**: a generic `skipMonsterTurns(n)` command / effect op (also usable by cards, relics or gift actions, e.g. a "Stun all" gift).

---

## 14. Queue visualization and overlays

### 14.1 Overlay pages

Served by the Live Runtime as static, pre-built pages (Svelte compiled, no framework runtime cost beyond a few KB):

`/overlay/gift-queue.html`, `/overlay/aggregation-queue.html`, `/overlay/action-queue.html`, `/overlay/current-action.html`, `/overlay/completed-actions.html`, `/overlay/super-attack-meter.html`, `/overlay/super-attack-popup.html`, `/overlay/all-queues.html`, `/overlay/leaderboard.html`, `/overlay/top-gifter.html`, `/overlay/latest-gift.html`, `/overlay/gift-alert.html`, `/overlay/player-hp.html`, `/overlay/monster-hp.html`, `/overlay/dungeon.html`, `/overlay/boss.html`, `/overlay/combat-log.html`, `/overlay/connection.html`.

Plus `/game.html` (streamer's game view) and `/control.html` (Control Panel). All URLs end in `.html` because TikTok LIVE Studio's Link source requires it (§14.3a).

### 14.2 Customization

- Each overlay reads an **overlay preset** from the build (`presentation/overlays/*.json`): layout (list/compact/ticker/grid), colors, fonts, sizes, max items, animation (none/fade/slide), transparent background, text templates with tokens (`"{user} sent {qty}× {gift}"`, where `{user}` is the display name per D8; `{username}` gives the @handle).
- Overrides via query string for quick tweaks (`?preset=compact&max=5&theme=dark`), so one preset can serve multiple scenes.
- Presets default to **landscape** (D2) scene placement (e.g. queues as a side column or bottom ticker at 1920×1080); portrait presets later.
- Overlay Designer in Studio (Phase 7) edits presets with live preview fed by the simulator.

### 14.3 Performance guidance for OBS/LIVE Studio

Every browser source is its own Chromium (CEF) renderer with its own memory. **Fewer sources is better**: separate pages give the host layout freedom (owner preference), while `/overlay/all-queues.html` (one page, configurable panels) stays available when RAM/CPU matters more than layout. Overlays set `prefers-reduced-motion` friendly modes and stop animating when idle.

### 14.3a TikTok LIVE Studio first (D5)

- **Game view**: captured as a window/game capture source in LIVE Studio (landscape scene).
- **Overlays**: LIVE Studio can add a web page as a **Link source** (per third-party guides). Phase 0 must verify on the current LIVE Studio version: (a) transparent backgrounds render transparent, (b) WebSocket connections to `127.0.0.1` work from the Link source, (c) memory cost per Link source. If transparency or localhost access fails, fallback: **draw the overlays inside the game window** (Panels A-E + leaderboard + Super Attack meter are already dockable in `/game.html`, §14.4), so LIVE Studio only needs one window capture.
- **Phase 0 finding (2026-12-17, confirmed):** LIVE Studio's Link source **only accepts URLs ending in `.html`**. `http://127.0.0.1:7420/overlay` and `http://localhost:7420/overlay` are rejected ("Enter correct URL"); `http://127.0.0.1:7420/<page>.html` works, connects to our WebSocket (LIVE Studio is Electron/Chromium) and **transparency works**. The Link source viewport is smaller than 1920×1080, so each overlay page must scale to its source size. Rule: **every overlay URL is `/overlay/<name>.html`**, and each overlay element (queue panel, Super Attack popup, leaderboard…) is its **own page / Link source** so the host can size and place each one separately (owner request).
- Because of that fallback, MVP treats "everything inside `/game.html`" as a first-class layout, not just an option.
- OBS (KIV): same overlay URLs work as OBS browser sources; a dedicated OBS guide and testing come after MVP.

### 14.4 Panels in the game view

Panels A-E can also be docked inside `/game.html` (show/hide each, compact/expanded), for streamers who capture only the game window.

### 14.5 The AFK / stalled trigger problem

If the streamer doesn't play (talking to chat), "next player attack" actions wait indefinitely and viewers think their gift did nothing. Mitigations (configurable): per-action expiry with fallback (`convertToImmediate`, `refundAsGold`, `cancel`), optional **turn timer** (auto end turn after N s), and an overlay countdown "Waiting for next attack…". **Default chosen (owner left it to our recommendation):** actions waiting on a player/monster trigger expire after **90 s** of no trigger and then `convertToImmediate` if still valid, otherwise `cancel`; the overlay shows the countdown. Per-rule override available. Super Attack (§13.2) has the same dependency (it fires on the host's next attack); with the host as the player (D1) this is mostly about breaks. A simple **"BRB / pause game"** button in the Control Panel freezes timers, expiry and the overlays' countdowns while the host is away.

---

## 15. Livestream interaction modes and balancing

- Each mapping rule has a **side** (`helpPlayer`, `helpMonsters`, `neutral/chaos`). Interaction mode is a **project-level preset** that enables/disables sides and sets default caps:
  - A Viewer helps player, B Viewer controls monsters, C Community battle (two meters; team chosen by gift type or by chat command later), D Competitive (per-viewer leaderboards affect who gets credit/titles), E Random chaos (weighted random action table).
- **Voting** (chat-based) is postponed: it needs chat parsing and UI; gifts first.
- Whale protection defaults (all editable): boss takes reduced gift damage (`resistance 50%`), "execute" disabled on bosses, max 1 instant-kill per encounter, per-viewer per-minute cap, global action-value/sec token bucket.

---

## 16. Leaderboard and CSV architecture

### 16.1 Model

- In-memory maps per scope: **session**, **daily** (local date of streamer), **all-time**. Updated on each normalized gift (not on actions).
- Row: `userId, uniqueId, nickname, totalCoins, totalGifts, giftEvents, firstAt, lastAt, lastGiftName, lastGiftQty`.
- **Viewer identity (D8)**: rows, buckets and per-viewer aggregation are keyed by the stable TikTok **user id** (display names can change and are not unique; two viewers can both be "Oreo"). What is **shown** everywhere (leaderboard, queue overlays, alerts, combat log) is the **display name** = the latest nickname seen for that user id, falling back to `@username` when the nickname is empty. Display names are sanitized for overlays (HTML-escaped, control characters stripped, max length with ellipsis, emoji kept). Option per overlay: `nickname` (default), `nickname (@username)`, or `@username`.
- Rank computed on read; top-N broadcast only when the top-N actually changes (cheap).

### 16.2 Files (in `userdata/`, not in the project)

```
userdata/leaderboards/
  alltime.csv
  daily/2026-12-17.csv
  sessions/2026-12-17T20-00-05_<sessionId>.csv
userdata/sessions/<sessionId>/gift_ledger.csv   # append-only, one row per normalized gift (source of truth)
userdata/sessions/<sessionId>/gifts.jsonl       # pipeline journal
userdata/backups/...                            # rotated snapshots
```

- **Ledger is the source of truth**; leaderboards are derived and can be **rebuilt** from ledgers (recovery, corrupted file, import).
- **Safe writes**: write `file.tmp` → fsync → rename over target. Periodic flush (e.g. every 5 s if dirty) + on graceful shutdown. Ledger appends are batched.
- **Windows file locks**: if a user opens the CSV in Excel, rename fails (`EBUSY/EPERM`). Retry with backoff, keep data in memory, warn in Control Panel, never crash.
- **Dedup**: ledger rows carry the event ID; import/rebuild skips duplicates.
- Reset (with automatic backup first), export, import previous files.

### 16.3 CSV hygiene

- UTF-8 **with BOM** so Excel shows emoji/non-Latin usernames correctly.
- RFC 4180 quoting.
- **Formula injection guard**: values starting with `= + - @` (tab/CR) are prefixed with `'` in exported CSVs, because viewer nicknames are attacker-controlled text.

### 16.4 Privacy

Viewer names/IDs are personal data of *your viewers*. Keeping them in `userdata/` (outside the project folder) means **sharing a project never leaks viewer history**. Exports are explicit.

---

## 17. Local HTTP and WebSocket architecture

- One server, default `127.0.0.1:<port>` (configurable; port conflict → next free port and show it). Optional LAN mode for two-PC setups, protected by a random **access token** in the URL.
- One WS endpoint `/ws`. Client sends `subscribe { topics: ['queues.actions', 'leaderboard.session', …] }`.
- **Snapshot-then-delta**: on subscribe, server sends the full current view for each topic, then deltas with a per-topic `seq`. If a client detects a gap, it requests a fresh snapshot. Clients reconnect with backoff automatically.
- **Coalescing**: deltas for a topic are batched and flushed at most every ~66 ms (≤15 Hz); HP or counters changing 100× per second still costs ≤15 messages.
- Envelope: `{ v: 1, t: 'delta', topic, seq, ts, data }`. Protocol types live in `packages/protocol` and are versioned.
- **Commands** (from `/game.html` and `/control.html`): `play_card`, `end_turn`, `choose_path`, `queue.pause`, `queue.cancel`, … validated server-side; the game view is a thin client, the runtime is authoritative.
- Studio ↔ Live: only (a) build output on disk and (b) a small control API (`status`, `loadBuild`, `applyHotSettings`, `injectSimulatedGift` for testing on a non-live session, with explicit confirmation). No shared memory, no shared process.

---

## 18. Performance strategy (RAM / CPU / GPU)

| Area | Measure |
|---|---|
| Process isolation | Headless runtime; Studio, AI, asset processing never in the live process. |
| Rendering | DOM + CSS `transform`/`opacity` only (compositor-friendly); no layout-thrashing animations (`top/left/width`); `will-change` only during animations; no continuous rAF loop when idle. |
| Quality tiers | `low` (no particles, no screen shake, simple fades, 30 fps cap for canvas layer), `normal`, `high`. `reduced motion` honored. |
| Effects | Particle layer is one shared `<canvas>`, pooled particles, hard cap per effect and global, stops its loop when empty. |
| Assets | WebP live variants, per-category max sizes, per-room preload/unload, async decode, sprite sheets instead of many small images. |
| Network | WS deltas, coalesced, top-N diffs; no polling; overlay pages static and cached. |
| Disk | Batched journal/ledger writes; atomic snapshots every few seconds, not per gift. |
| Memory bounds | Ring buffers for logs and completed actions (e.g. last 200 in memory, rest on disk); LRU for dedupe IDs. |
| Monitoring | `/control.html` shows runtime RSS/heap, event-loop lag, queue depths, WS clients; launcher shows child process RAM/CPU. Warnings when thresholds exceeded. |
| Budgets (targets to verify in Phase 0 spike) | Runtime RSS < 120 MB; idle CPU < 1% (runtime) and < 2% (game view); event→overlay latency < 100 ms; 200 gifts/s burst without queue loss. |

---

## 19. Project directory structure

### 19.1 Source repository (monorepo)

```
tiktok-card-game/
├── apps/
│   ├── runtime/            # Live Runtime (Node): wiring, HTTP/WS, persistence
│   ├── studio-server/      # Studio backend (Node): file ops, asset pipeline, builder, AI plugin host
│   ├── studio/             # Studio UI (Svelte) – Configuration Mode
│   ├── game-client/        # /game view (Svelte)
│   ├── control-panel/      # /control (Svelte)
│   ├── overlays/           # overlay pages (Svelte, multi-entry)
│   └── launcher/           # Tauri 2 shell (Phase 10)
├── packages/
│   ├── schema/             # Zod schemas, project format, migrations
│   ├── engine-core/        # mode-agnostic: commands, events, RNG, effect interpreter, trigger bus
│   ├── mode-roguelike/     # roguelike rules, content schemas, trigger/action catalog
│   ├── gift-pipeline/      # normalizer, deduper, GEQ, aggregation, combos, mapping, limiter, PAQ
│   ├── connectors/         # GiftSource interface + tiktok-live-connector adapter + simulator
│   ├── leaderboard/        # aggregates + CSV/ledger IO
│   ├── assets/             # manifest, sharp pipeline, validation
│   ├── protocol/           # WS message types, versioning
│   ├── ui-kit/             # shared Svelte components (CardView, HpBar, QueueList…)
│   └── shared/             # logger, clock, result types, ids
├── examples/
│   └── starter-project/    # original sample content (placeholder art) for tests and first run
├── docs/
├── tests/                  # cross-package integration & scenario tests (the 10 required)
└── package-lock.json
```

### 19.2 Game project format (improved from the prompt's example)

```
MyGame/                          # shareable, can live in git
├── project.json                 # id, name, schemaVersion, gameMode, createdWith, entry settings
├── content/                     # game-mode content
│   ├── cards.json
│   ├── card_types.json          # user-defined types
│   ├── statuses.json            # buffs/debuffs incl. custom
│   ├── attributes.json          # custom player attributes
│   ├── monsters.json            # normal/elite/miniboss/boss (category field) — bosses not a separate file
│   ├── encounters.json          # monster groups + difficulty tier
│   ├── relics.json
│   ├── consumables.json
│   ├── events.json
│   ├── shops.json
│   ├── dungeon.json             # acts, generator config or fixed map
│   └── characters.json          # starting decks, stats
├── live/                        # stream interaction
│   ├── gift_catalog.json        # known gifts, values, icon refs, overrides
│   ├── gift_rules.json          # mapping rules incl. aggregation + combo definitions
│   ├── queues.json              # GEQ/PAQ policies, limits, overflow
│   ├── balancing.json
│   └── interaction.json         # interaction mode preset
├── presentation/
│   ├── card_templates/
│   ├── themes/
│   ├── overlays/                # overlay presets
│   ├── animations.json          # effect presets, quality tiers
│   └── audio.json
├── assets/
│   ├── source/{cards,monsters,characters,backgrounds,icons,ui,animations,audio,fonts}/
│   └── meta/                    # per-asset metadata json
├── tests/                       # saved simulator scenarios
└── .build/                      # generated, git-ignored: <buildId>/ resolved json + live assets + manifest
```

Changes vs the prompt's example and why: bosses merged into monsters with a `category` (one editor, one schema, multi-phase works for any monster); content vs live vs presentation split mirrors the architecture layers; `gift_aggregation.json` and `gift_combos.json` merged into `gift_rules.json` because aggregation and combos are properties of a rule (separate files made consistency hard); `exports/` removed from the project (exports go wherever the user saves them); **runtime data** (leaderboards, ledgers, logs) moved out to `userdata/`.

Portable sharing: **Export → `MyGame.tcgpack`** (zip of the project minus `.build/`), with schema version check on import and migrations for older versions.

---

## 20. Data model design

See [DATA_MODELS.md](./DATA_MODELS.md) for type sketches of: Project, Card, Effect op, Status, Monster & intent patterns, Dungeon generator, GiftEvent, GiftRule (filter/aggregation/combo/action), AggregateResult, ActionInstance, Leaderboard rows, WS envelope.

Principles: every entity has a stable `id` (slug, user-editable display name separate); references by id; every file has `schemaVersion`; migrations are pure functions `vN → vN+1`; unknown fields are preserved (forward compatibility) but warned.

---

## 21. Development roadmap (reorganized)

Reordering rationale: the gift pipeline is priority #2-#4 and can be built and fully tested **headless** with the simulator, before any editor exists. Content can be hand-edited JSON until the editors arrive. Risky external dependencies are spiked first.

| Phase | Content | Exit criteria |
|---|---|---|
| **0. Spikes (1-2 wks)** ✅ passed 2026-12-18 | (a) connect `tiktok-live-connector` to a real LIVE, plus LIVE Studio Link-source checks (§14.3a), record gift events incl. streaks to a fixture file; (b) DOM card view + 20 animated cards in Edge/WebView2, measure CPU/GPU/RAM; (c) `sharp` on Windows; (d) pin versions | Measured numbers, recorded real gift fixtures, go/no-go on stack |
| **1. Foundations** ✅ passed 2026-12-18 (`run.bat check` green on Windows) | npm-workspaces monorepo (`packages/shared`, `schema`, `protocol`), schema package + migrations skeleton, logger, clock, ids, protocol, CI on Windows | Lint/type/test green on Windows |
| **2. Engine (headless)** ✅ code done 2026-12-18, see [ENGINE.md](./ENGINE.md) | solo-balanced (D1); effect interpreter, statuses, cards, deck piles, combat loop, monster intents/phases, map generator, rooms (shop/event/rest/treasure), run flow, trigger points; starter content in JSON | A full run can be played via tests/CLI; deterministic replay |
| **3. Gift pipeline (headless)** ✅ code done 2026-12-18, see [GIFT_PIPELINE.md](./GIFT_PIPELINE.md) | normalizer (streak deltas), deduper, GEQ + journal, buckets/windows, modes A-F, combos, mapping tiers/claims, limiter, PAQ, Super Attack controller, simulator source | **All 10 required test scenarios + Super Attack scenarios pass** with virtual time + recorded real fixtures |
| **4. Runtime + Game view** ✅ gameplay done 2026-12-18, see [GAME_VIEW.md](./GAME_VIEW.md); control panel, gift sim UI, Super Attack controls and TikTok connect delivered in Phase 5; animations held for Phase 8 (owner) | HTTP/WS server, snapshot/delta, game client (playable with mouse), control panel (connect TikTok, queue controls, event log) | Playable on stream with simulator and real TikTok |
| **5. Leaderboard + overlays** ✅ code done 2026-12-18, see [LIVE.md](./LIVE.md): control panel, Super Attack UI, real TikTok connect, leaderboard CSV, 8 overlay pages | ledger/CSV/atomic writes/rebuild, 5 MVP overlays + all-queues, in-game overlay layout | Overlays working in **TikTok LIVE Studio** (Link source or in-game fallback), CSV survives kill -9 |
| **— MVP release (internal) —** | | |
| **6. Studio core** ✅ code done 2026-12-18, see [STUDIO.md](./STUDIO.md) | project manager, asset library + optimization pipeline, validator, Build for Live, import/export `.tcgpack` | Non-programmer can swap all art and rebuild |
| **7. Content editors** ✅ code done 2026-12-18, see [STUDIO.md](./STUDIO.md) §5 | card editor + card designer templates, monster/boss editor, dungeon builder, event/shop builder, gift rule editor + mapping preview/test bench | Create a new game without touching JSON |
| **8. Visual polish** ✅ code done 2026-12-18, see [VISUALS.md](./VISUALS.md) (owner: SFX only, no music) | animations, sfx, quality tiers, overlay designer, themes | Perf budgets still met on "normal" |
| **9. AI image plugin** ✅ code done 2026-12-18, see [AI_IMAGES.md](./AI_IMAGES.md) (owner: login-based providers, no manual API keys) | provider interface, 1 cloud + 1 local provider, history, live guard | Optional, off by default |
| **10. Hardening + release** | long-duration (6-8 h) soak tests, reconnection chaos tests, memory leak checks, Tauri launcher, Windows installer, user manual | Release candidate |

Testing (§18) is continuous, not only Phase 9: every phase ships its tests.

---

## 22. Major technical risks

| # | Risk | Likelihood / Impact | Mitigation |
|---|---|---|---|
| 1 | **Unofficial TikTok protocol changes** break the connector | High / High | Adapter boundary, pin + monitor connector releases, simulator keeps game usable, second adapter (Euler WS / TikFinity) as fallback |
| 2 | **Signing provider** (Euler) rate limits, outage, pricing change | Medium / High | Backoff, clear status, optional user API key, adapter for alternatives |
| 3 | **TikTok Terms / LIVE rules**: reading the feed via unofficial means may conflict with TikTok's terms; gift-triggered **games of chance / raffles** are restricted by TikTok LIVE rules | Medium / High | Read-only anonymous connection; no login automation; document the risk to users; keep "Random Chaos" framed as in-game effects without real-world prizes, and let the user review TikTok's current LIVE guidelines before going live |
| 4 | **Double/lost execution** in reconnects, streaks, combos | Medium / High | Event IDs, streak deltas, claims ledger, journal, idempotent stages, recorded-fixture tests |
| 5 | **Latency** feels unresponsive | Medium / Medium | Debounce windows, overlays show "incoming" instantly, avoid long default windows |
| 6 | **Balance exploits** (one large gift trivializes boss; trolls kill the player) | High / Medium | Limiter, protections, per-viewer caps, presets |
| 7 | **Stalled triggers** (AFK streamer) | High / Medium | Expiry + fallback + optional turn timer (§14.5) |
| 8 | WebView2 rendering differences or missing runtime on older Windows 10 | Low / Medium | DOM/CSS rendering, Edge/Chrome fallback, WebView2 bootstrapper in installer, Electron as plan B |
| 9 | OBS/LIVE Studio browser source overhead | Medium / Medium | all-in-one overlay page, idle-friendly pages |
| 10 | Windows file locks / antivirus on CSV & journal | Medium / Low | retries, in-memory buffer, warnings |
| 11 | **Scope creep** (editors, AI, polish before the core game is fun) | High / High | Roadmap gates; MVP ships with JSON content |
| 12 | Gift value data inaccurate/missing for new gifts | Medium / Low | Catalog overrides, flags, fallback rules |
| 13 | IP/copyright: references (Slay the Spire etc.) | Low / High | Original mechanics names/wording, original placeholder art only, no copied assets |

---

## 23. Recommended MVP scope

**In:**

1. Roguelike: 1 act (configurable rows), map with branching paths, normal/elite/boss rooms, shop, rest, event, treasure; combat with energy/draw/discard/exhaust, block, 6-8 statuses (Strength, Dexterity, Weak, Vulnerable, Poison, Regen, Stun + 1 custom), intents (sequence/weighted/conditional) and a 2-phase boss; card rewards, gold, a few relics and consumables; upgrades.
2. Content in JSON + one default card template; starter project with **original placeholder art**; user can replace any image by file.
3. Gift pipeline: streak-delta normalizer, dedupe, GEQ + journal, aggregation modes A-F incl. per-viewer/community scopes and debounce/fixed/session windows, thresholds with remainder policies, multiset + sequence combos, priority tiers + claims, limiter, PAQ with all timing modes, merge, expiry, pause/resume/cancel, **Super Attack** (live-adjustable threshold, burst + monster-turn skip).
4. Connectors: `tiktok-live-connector` adapter + simulator (UI in Control Panel: custom gift name/value/user/qty, bursts, multiple viewers, scenario files).
5. Runtime HTTP/WS, `/game.html` (**landscape 16:9**), `/control.html` (incl. Super Attack threshold control), overlays: all-queues (with Super Attack meter), current-action, leaderboard, latest-gift/alert, player+monster HP.
6. Leaderboard session/daily/all-time CSV with ledger and rebuild.
7. Automated tests for the 10 required scenarios + Super Attack scenarios (arm at threshold, live threshold change, burst snapshot, monster turn skipped once, crash during burst) + no-gift balance simulation (§5.4) + engine rules; Windows run from source with a one-command start script (`run.bat`) and first-run environment check.

**Out (postponed, in order):** portrait layout presets, visual editors and card designer UI, asset library UI (pipeline exists, UI later), overlay designer, animations beyond basic, audio beyond basic, Tauri launcher/installers, AI images, voting/chat commands, custom scripting, multi-act campaigns beyond config, additional game modes.

---

## 24. Open questions for you

Answered: who plays → **host** (D1); orientation → **landscape** (D2); Super Attack → specified and confirmed (D3, D4); capture → **TikTok LIVE Studio**, OBS later (D5); UI → **Svelte 5** (D6); stalled-trigger default → our recommendation (§14.5).

Still open:

1. **Euler Stream free tier**: OK to rely on the free tier during development and only consider a paid key if rate limits actually bite? (Euler Stream is a third-party company, not TikTok, that runs the signing server the unofficial connector needs to open the LIVE feed; see §9.1.)

---

## Sources (accessed 2026-12-17)

- tiktok-live-connector on npm (unofficial disclaimer, signing, gift streak fields): https://npmjs.com/package/tiktok-live-connector
- tiktok-live-connector releases (v2.5.0, v2.3 Euler decoupling): https://github.com/zerodytrash/TikTok-Live-Connector/releases
- TikTokLive (Python) releases: https://github.com/isaackogan/TikTokLive/releases
- Euler Stream SDK: https://github.com/eulerstream/euler-api-sdk
- Social Stream Ninja, TikTok signing explainer (rate limits, failure modes): https://socialstream.ninja/docs/tiktok-signing.html
- TikSync vs EulerStream comparison (third-party, competitor-authored; pricing claims unverified): https://dev.to/0xwolfsync/tiksync-vs-eulerstream-which-tiktok-live-api-should-you-use-2026-1iif
- TikTok LIVE Studio Interactive Games write-up (no public developer program; gift game rules): https://tiklivegames.io/articles/tiktok-live-studio-interactive-games-library
- TikTok LIVE Studio help, "Bring Gifts into your gameplay" (official page, not machine-readable from our side): https://www.tiktok.com/live/studio/help/article/Boost-viewer-engagement/Bring-Gifts-into-your-gameplay?lang=en
- Node.js releases: https://nodejs.org/en/about/releases/
- Tauri core releases (2.13.1): https://v2.tauri.app/release/core/
- PixiJS blog (v8.19): https://pixijs.com/blog
