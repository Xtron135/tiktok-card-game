# Studio (Phase 6)

The Studio is where you make your own version of the game without touching code: projects, art, checks and
"Build for Live". It runs on your PC only, at **http://127.0.0.1:7430/studio.html**.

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
the plain coloured look.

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
  `run.bat game` it loads that project's newest build. If the project has no build yet, the game uses its source
  files without art and says so in the window.
- **Rollback**: the builds list has **Use this build** on older builds.

## 5. Typical flow

1. `run.bat studio` → **New project**.
2. Assets tab: drag your images in.
3. Art tab: assign them to cards, monsters, heroes.
4. Build tab: **Check project** → **Build for Live** → **Use for LIVE**.
5. Close the Studio window (Ctrl+C), then `run.bat game`.

## Safety

- Listens on 127.0.0.1 only. Every change needs the header `x-tcg-studio: 1` and a local Origin, so a web page you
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
| `packages/studio/src/server.ts` | REST API on port 7430 |
| `packages/studio/cli/studio.ts` | `run.bat studio` entry |
| `packages/runtime/src/live-project.ts` | Which project/build the game loads |
| `packages/game-client/web/studio/` | Studio UI (Svelte) |
| `packages/studio/test/studio.test.ts` | Tests |
