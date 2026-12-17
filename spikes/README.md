# Phase 0 spikes

Throwaway experiments to remove the big unknowns before we build the real app (see `docs/ARCHITECTURE_PROPOSAL.md` §21, Phase 0).
This is **not** the game yet. Code here is plain JavaScript (ESM) so it runs with zero build steps. The real app will be TypeScript.

| Spike | Question it answers | Command |
|---|---|---|
| A. TikTok connector | Can `tiktok-live-connector` read gifts from *your* LIVE reliably? What do real gift/streak events look like? | `npm run setup` then `npm run tiktok` |
| B. LIVE Studio check | Does a TikTok LIVE Studio **Link source** show transparency and reach `ws://127.0.0.1`? What does a DOM/CSS game view cost? | `npm run studio-check` |
| C. Asset pipeline | Does `sharp` work on your PC, and how big/fast are the WebP live variants? | `npm run assets` |
| Doctor | Is the environment OK? | `npm run doctor` |

All commands are also in the root `run.bat` menu (e.g. `run.bat tiktok` instead of `npm run tiktok`).

## 1. One-time setup (Windows 10/11)

Easiest: in the **project root** double-click **`run.bat`**. It downloads a private Node.js 24 into `.runtime/`, installs the pinned packages and shows a menu with every command below. See [docs/INSTALL.md](../docs/INSTALL.md) (also covers updating and uninstalling).

Manual alternative: install Node.js 24 LTS from https://nodejs.org, open a terminal in this `spikes` folder, run `npm ci`, then `npm run doctor`. Every line should be ✓ or !. A ✗ must be fixed first (the message says how).

## 2. Spike A: TikTok LIVE connection

### Setup wizard
```
npm run setup
```
It asks for:
1. **TikTok username** (required): your own `@username`, or the full `https://www.tiktok.com/@name/live` link.
2. **Euler Stream API key** (optional): press Enter to skip. You only need one if you start seeing "rate limit" messages. Keys come from https://www.eulerstream.com.

No TikTok password or login is asked for or needed. The connection is read-only, the same data any viewer sees.
Settings are saved in `spikes/.local/tiktok.json` (git-ignored). You can also use env vars `TIKTOK_USERNAME` / `EULER_API_KEY`.

### Record a real LIVE
1. Go LIVE with TikTok LIVE Studio.
2. Run:
   ```
   npm run tiktok
   ```
   (If you are not live yet it says so and retries every 30 s.)
3. Ask a friend (or a second account) to send: **5 single Roses slowly**, **one fast Rose streak (tap many times)**, **one non-streak gift** (e.g. a 5+ coin gift), and if possible **two people at the same time**.
   - The recorder first checks the room status and only connects once the room is really **live** (after Go Live). Until then it says "room prepared but NOT live yet" and checks again every 10 s.
   - Every 30 s it prints a `[status]` line with how many messages arrived from TikTok, and it reconnects by itself if TikTok moves the stream to a new room or the feed goes silent for 60 s.
   - Troubleshooting: `run.bat tiktok --debug` prints every message type as it arrives; `run.bat tiktok --force` connects even if the room does not look live.
   - `DEVICE_BLOCKED` on the first try is harmless: TikTok rejected the random device fingerprint; the recorder retries with a new one.
4. Press **Q** (or Ctrl+C) to stop; you go back to the menu. Choose 3 again to start a new recording. The "recording" is a set of **text log files of gift events, not a video**, in `spikes/.local/recordings/<time>/`:
   - `gifts.raw.jsonl` – the important raw fields of every gift event (msgId, repeatCount, repeatEnd, groupId, gift type, coin value)
   - `gifts.normalized.jsonl` – what our streak-delta normalizer made of them
   - `gift_catalog.json` – gifts available in your region with their coin values
   - `summary.json`
5. To share a recording without your viewers' names: `npm run tiktok -- --anon` (hashes user ids and names).

Check: does the total in the summary match what was really sent? Those recordings become test fixtures for the gift pipeline (Phase 3).

Unit tests for the normalizer (no internet needed): `npm test`.

## 3. Spike B: TikTok LIVE Studio check

```
npm run studio-check
```
It prints two URLs (default port 7420):

- `http://127.0.0.1:7420/game.html` – landscape (1920×1080) game-view mock with 20 animated DOM cards, fake monsters, queue panel. Open it in Chrome or Edge (full screen or a 1920×1080 window). Buttons: idle animation on/off, FPS meter on/off, "Burst" (plays all 20 cards).
- `http://127.0.0.1:7420/queue.html` – transparent queue panel + Super Attack meter (scales to the source width; `?max=6`, `?meter=0`).
- `http://127.0.0.1:7420/super-attack.html` – transparent Super Attack popup, separate source (`?test=1` shows it every 5 s for positioning).

TikTok LIVE Studio's Link source only accepts URLs ending in **`.html`** (plain `/overlay` is rejected with "Enter correct URL").

This option does **not** connect to TikTok: it only sends fake gifts to test the overlay/game view. Fake gifts arrive about once per second; every 10 actions it shows SUPER ATTACK. Press **Q** to stop the server.

In TikTok LIVE Studio:
1. Add the **game window** (browser window with `/game.html`) as a window/game capture source.
2. Add `queue.html` and `super-attack.html` as two **Link** sources and size/position each one in the scene.
3. Look at the result and fill in the table below.

## 4. Spike C: asset pipeline
```
npm run assets                  # uses a generated 2048×2048 test image
npm run assets -- C:\path\to\your-art.png   # or your own images (PNG/JPG/WebP/GIF/SVG)
```
Output and `report.json` go to `spikes/.local/assets-out/`.

## 5. Results to send back

Copy this table into the thread (or edit it here):

| Check | Result |
|---|---|
| `npm run doctor` all ✓/! | |
| Node version | |
| A: connected to your LIVE? | |
| A: gift totals correct (5 roses = 5, streak counted once)? | |
| A: any rate-limit / disconnect messages? | |
| A: delay from tapping a gift to the line in the terminal (rough seconds) | |
| B: overlay Link source shows the scene **behind** it (transparent)? | |
| B: green WS dot on overlay inside LIVE Studio? | |
| B: game window capture looks sharp at 1920×1080? | |
| B: CPU % of the browser (Task Manager) with idle anim ON / OFF | |
| B: CPU % of LIVE Studio before / after adding the overlay | |
| B: RAM of the browser tab (Task Manager → Details, or the "JS heap" value on /game) | |
| C: `npm run assets` worked? sizes/time | |
