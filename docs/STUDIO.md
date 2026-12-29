# Studio (Phase 6)

The Studio is where you make your own version of the game without touching code: projects, art, checks and
"Build for Live". It runs on your PC, at **http://127.0.0.1:7430/studio.html**.
To open it from another device on the same Wi-Fi, see [INSTALL.md](./INSTALL.md).

```
run.bat studio        (or menu 13)
```

The Studio and the game (`run.bat game`, port 7420) are separate programs. You can keep both open.

## 1. Projects

- Every project is a folder in `projects\<id>\` (your data; `uninstall.bat` keep mode never deletes it).
- **New project** copies the starter project (`examples\starter-project`): all cards, monsters, both heroes, relics,
  potions and gift rules. Then you change what you want.
- **Duplicate**, **Rename** and **Delete** are in the Overview tab. Delete moves the folder to
  `userdata\trash\projects\` so it can be recovered by hand.
- **Export .tcgpack** downloads the project as one file (a zip). **Import** (sidebar) always creates a new project,
  it never overwrites one. Builds (`.build\`) are not inside a pack; the receiver presses Build.

## 2. Assets tab

- Drag images onto the page or press **Upload**. PNG, JPEG, WebP, GIF, AVIF, TIFF up to 25 MB. SVG and other
  non-image files are refused.
- Pick a **category** so the build knows the right size: cards, monsters, characters, backgrounds, icons, events, ui.
- The original file is kept untouched in `assets\source\<category>\`. Info (name, tags, size) is in `assets\meta\`.
- **Replace** swaps the picture but keeps the same asset id, so every card using it updates.
- **Delete** is refused while a card, monster etc. still uses the asset (it lists who uses it).

## 3. Art tab

Tabs for cards, monsters, characters (heroes), relics, potions, statuses and events. For each item you can pick an
existing asset from the list, or press **Upload** on the item to upload and assign in one step. "No art" items keep
the plain coloured look. Items are colour-coded (cards by rarity, monsters by normal/elite/boss, statuses by
buff/debuff) and the coloured chips above the list filter them. The **Statuses** list shows what each buff/debuff
does and how long it lasts. Buffs/debuffs work the same on the player and on monsters (whoever has it gets the
effect). Their effects are fixed for now; a fully custom buff/debuff editor is planned after all phases.

## 4. Build tab

- **Check project** runs the validator. Errors (red) stop a build; warnings (yellow) and info (grey) do not.
  It checks: project file, all content (cards, monsters, statuses, map, rooms), the default hero, gift rules and the
  cards/statuses they use, duplicate rule ids, missing asset files, art pointing at a missing asset, wrong category,
  unused assets, and images that are very large.
- **Build for Live** makes an optimised copy for streaming in `projects\<id>\.build\<date-time-hash>\`:
  only the images that are actually used, resized for their category and converted to WebP. Results are cached, so
  the second build is fast. The last 5 builds are kept.

  | Category | Max size in a build (longest side) |
  |---|---|
  | cards | 512 px |
  | icons | 128 px |
  | monsters, characters, events | 768 px |
  | ui | 1024 px |
  | backgrounds | 1920 px |

- **Use for LIVE** tells the game which project to load (saved in `userdata\settings\live.json`). Next time you run
  `run.bat game` it loads that project's newest build. If you saved changes in Studio after that build (gift rules, cards, art...),
  `run.bat game` makes a fresh build by itself first, so the game always plays your latest saved version. A game that
  is already running only picks up changes after a restart. If that build fails, the game plays the old build and
  says why in its window. If the project has no build yet, the game uses its source
  files without art and says so in the window.
- **Rollback**: the builds list has **Use this build** on older builds.

## 5. Content editors (Phase 7)

Tabs **Cards**, **Monsters**, **Events & shops**, **Dungeon** and **Gift rules** edit the project's JSON for you.
Lists (cards, monsters, summons) are colour-coded by rarity / tier, and the coloured chips above each list filter
it (pick one or more; **all** clears). When you pick a buff/debuff in the effect builder its description shows under
the box. Each tab shows a dot when it has unsaved changes; press **Save** at the top of the tab. A save is checked like a
build (same loader and cross-checks the game uses), so if anything would break the game (a card type that does not
exist, a deck card you deleted, a summon with a missing monster, a gift rule using a missing buff) **nothing is
written** and the problems are listed. **Undo changes** reloads the file from disk.

- **Effect builder** (cards, monster moves, events, gift rules): pick an effect (deal damage, block, heal, buff,
  draw, energy, gold, add card, change next attack, spawn, execute, ...), fill its fields; the italic line shows the
  text the game will write. Amounts take a number or a formula (`coins`, `qty`, `coins * 2`, with optional min/max).
  "If/repeat/random" effects use a small JSON box. Every item also has **Edit as JSON** for anything not on the form.
- **Cards**: name, type, rarity, energy cost (0-10, X, unplayable), target, card pools (where it can drop), effects,
  custom text, keywords, extra attribute cost (e.g. Ammo), end-of-turn-in-hand effects (curses) and the upgraded (+)
  version. Live card preview (normal and +). Ids are fixed after creation because decks and rules point to them.
- **Monsters**: HP (fixed or range), kind (normal/elite/boss), starting block and buffs, gold drop, moves (intents)
  with effects and icon, phases (fixed order with loop point, random by weight, or JSON conditions) incl. boss
  phases that start under an HP %, gift protection (resistance %, max gift damage per turn, immune to execute).
  **Summons** sub-tab: which monsters appear together and their tier (colour-coded).
- **Events & shops**: event pages, choices (button text, effects, next page, optional requirement), weight, first
  act, once per run. Shops: rows of cards/relics/potions with pool, count, price range, sale chance; remove-card price.
- **Dungeon**: acts (map size, paths, room-type chances per floor band, fixed floors, min floors for elite/shop/rest,
  never-twice-in-a-row), which summons/events/shop each act uses, difficulties (monster HP/damage %, gold, heal after
  boss) and rewards. A **map preview** draws a random map from the current settings (🎲 for another).
- **Gift rules**: which gifts (names, coin range), how they are counted (each gift, add up coins with a time window,
  every N coins/gifts goal, combos in any order or in sequence), what happens (effects with `coins`/`qty`), when
  (right away, next attack, before monsters act, ...), queue text, priority, merge, cooldown, plus Super Attack
  defaults and safety limits. Order and tier decide which rule gets a gift first.
- **Gift tables** (top of the Gift rules tab): make as many titled tables as you like (rename, reorder, delete), then
  pick **Gift table** in each rule. They only group rules for viewers and for you; what a gift does never changes.
  Deleting a table keeps its rules.
- **Test bench** (Gift rules tab): list gifts (time, viewer, gift, coins, qty, streak), press **Run test**: the
  rules on screen (even unsaved) run through the real gift pipeline with virtual time and you see every action that
  would be queued, what is still collecting, and gifts that match no rule. No game or LIVE needed.

After saving, use **Validate & Build** → **Build for Live** so the game picks up the changes.

## 6. Typical flow

1. `run.bat studio` → **New project**.
2. Assets tab: drag your images in.
3. Art tab: assign them to cards, monsters, heroes.
4. Build tab: **Check project** → **Build for Live** → **Use for LIVE**.
5. Close the Studio window (Ctrl+C), then `run.bat game`.

## Safety

- Other devices on the same network need the 6-digit access code (or turn network access off: `run.bat lan`).
- Every change needs the header `x-tcg-studio: 1` and an Origin from this PC's own address, so a web page you
  visit cannot change your projects.
- Project ids are checked (letters, digits, `-`), and paths cannot leave the project folder.
- `.tcgpack` import: zip only, max 5000 files / 500 MB, only project files (json, csv, images, audio) are taken,
  paths like `..\` are refused, and it always becomes a new project.
- The game server only serves built images from `/media/*.webp`.

## Code map

| Path | What |
|---|---|
| `packages/studio/src/projects.ts` | Project store: list, create from template, duplicate, rename, delete to trash |
| `packages/studio/src/assets.ts` | Asset library (sharp), categories, live sizes, art slots, usage |
| `packages/studio/src/validate.ts` | Validator report |
| `packages/studio/src/build.ts` | Build for Live (WebP, cache, atomic build folder, keep 5) |
| `packages/studio/src/pack.ts` | `.tcgpack` export/import |
| `packages/studio/src/content.ts` | Content editors API: read, validated save, gift rule test bench |
| `packages/studio/src/server.ts` | REST API on port 7430 |
| `packages/studio/cli/studio.ts` | `run.bat studio` entry |
| `packages/runtime/src/live-project.ts` | Which project/build the game loads |
| `packages/game-client/web/studio/` | Studio UI (Svelte); editors in `studio/edit/` |
| `packages/studio/test/studio.test.ts` | Tests |

## AI art tab (optional)

Make art from a description with Puter (login), OpenRouter (login) or a local ComfyUI. It is off by default. Kept images land in Assets with their prompt and seed. See [AI_IMAGES.md](./AI_IMAGES.md).
