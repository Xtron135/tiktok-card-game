# Going LIVE: control panel, TikTok connection, overlays, leaderboard (Phase 5)

> Animations, sound effects, quality, themes and the overlay designer: see [VISUALS.md](./VISUALS.md).

Start everything with **`run.bat game`** (menu **12**). It builds the browser client, starts the Live Runtime on
`http://127.0.0.1:7420` and opens two pages:

| Page | What it is for |
|---|---|
| `/game.html` | The game you play with the mouse (capture this window in TikTok LIVE Studio). |
| `/control.html` | The **Control Panel**: TikTok connection, Super Attack threshold, gift queue controls, gift simulator, leaderboard, overlay links, log. Keep it on a second monitor or behind the game. |

Stop with **Ctrl+C** in the run.bat window. The leaderboards are saved before it exits.

**Which game is loaded:** the project you picked with **Use for LIVE** in the Studio (`run.bat studio`, see
[STUDIO.md](./STUDIO.md)), using its newest build. With no pick it loads the starter project. The run.bat window
prints the project and build at start.

## 1. Connect TikTok LIVE

1. In the Control Panel, card **TikTok LIVE**: type your TikTok username (`@name`, `name` or your profile link).
2. Euler Stream API key: **optional**. Leave it empty for the free tier. Add a key only if the log shows
   "rate limit" messages.
3. Press **Connect**. You can connect before you go live: the status shows *Waiting for LIVE* until you press
   **Go Live** in TikTok LIVE Studio, then *Connected*.

What happens behind the scenes (from the Phase 0 real-LIVE tests):

- The room LIVE Studio prepares before *Go Live* gets no gifts, and *Go Live* creates a **new room id**. The runtime
  checks the room every 10-15 s while waiting, and every 30 s while connected, and moves to the new room by itself.
- `DEVICE_BLOCKED` from TikTok is retried after 3 s with a fresh connection (new device fingerprint).
- Rate limit (free tier): waits 60 s. Lost connection: reconnects after 10 s, 20 s, 40 s, max 60 s.

Privacy and safety:

- **Read-only and anonymous.** No TikTok login or password is ever asked for or needed.
- Username and key are remembered in `userdata\settings\tiktok.json` (git-ignored, outside any project). The key is
  **encrypted with Windows DPAPI** for your Windows account, so the file is useless on another PC or account.
  Tick *Remove saved key* to delete it.

## 2. Super Attack

Card **Super Attack** in the Control Panel:

- **Threshold** (change any time during the LIVE, also with the −/+ and 5/10/20/50 buttons).
- When the number of waiting gift actions reaches the threshold (**≥**), it shows **READY**. Your next attack card
  fires **all** waiting actions in one burst and **every monster skips its next turn** (once).
- The game view shows a ⚡ meter in the top bar and a banner over the battlefield when it is ready.
- Untick *Enabled* to switch it off.

## 3. Gift queue controls

Card **Gift actions**: pause/resume actions (gifts keep being counted and queued), pause/resume gift intake (gifts
are buffered, nothing is lost), skip the next action, cancel one action (✕), clear all (click twice to confirm).
The *Collecting* list shows combos and community goals that are still gathering gifts.

## 4. Gift simulator (test without a LIVE)

Pick a viewer (or type a custom name), a quantity, then click a gift. *×10* sends a streak (combo). You can send a
custom gift with any coin value. Simulated gifts use exactly the same pipeline as real gifts. They appear on the
**This LIVE** leaderboard only and are **never** written to the saved daily / all-time CSV files.

Under each gift button you see which gift rules it feeds (→ lines), and the line under the custom gift says what any
other gift does.

### Gift rules panel

The **Gift rules** card lists every rule of the project in plain words (When / Does / timing) with an ON/OFF switch.
Switches work during a LIVE (open combos of that rule are closed first) and are saved per project in
`userdata\settings\gift-rules.json`, so they survive a restart; the project files are not changed. The live Super
Attack threshold is kept when you flip a switch.

**Gift icons** (under the Gift rules card): one picture per gift for the Gift rules overlay. Icons come from
TikTok's official gift list (about 850 gifts with name, coins and icon). A copy ships with the game
(`packages/runtime/data/gift-catalog.json`) and it is refreshed from TikTok once a day at game start, or with
**Update gift list**; if TikTok can't be reached the saved list is used. Search the whole list by name or coins in the
same panel. A rule must use the gift's exact TikTok name. When a real viewer sends a gift, the icon in that message is
saved and used instead. Type your own link to override it: an `https://` URL, or put a picture in `userdata\gift-icons\` and type `/gift-icons/<file>.png`.
Saved for every project in `userdata\settings\gift-icons.json`. Untick
"Show icons on the Gift rules overlay" for text only (icons are on by default).

**Gift tables** (card under Gift rules): every gift table made in the Studio (Gift rules tab) with its rules, so you can
look them up during a LIVE. The Gift rules overlay is still one link: it shows one table after another (title, at most
5 rules at a time, a slow scroll down when there are more, then a fade to the next table) and starts again. Rules in
no table come last without a title; tables with no rule ON are skipped. With quality Low or Reduce motion it jumps 5
rules at a time instead of scrolling.

Starter project rules (testing set):

| Gift | Does | When |
|---|---|---|
| 5× Rose, same viewer, within 10 s | Heal 10 | right away |
| Rose + Finger Heart, same viewer, within 8 s | +10 Block (stays until your next turn, so you see it before the monsters hit) | right away |
| Perfume | +[coins] (20) damage | your next attack card |
| Lion | Execute (not bosses) | your next attack card |
| Any other gift | Damage = coins, 1 to 40, to the front enemy; same viewer's gifts within 1.5 s are added up | right away |
| Every 30 coins from everyone | 8 damage to ALL monsters (**OFF** by default since 2026-12-18) | right away |
| TikTok gift | Monsters +3 damage (example, OFF) | next monster attack |

Roses that do not finish the 5-Rose combo, and a Finger Heart alone, fall through to "any other gift".
Editing what a rule does comes with the rule editor (Phase 7).

## 5. Overlays (TikTok LIVE Studio Link sources)

Each overlay is its own page, so you can place and size each one separately. All URLs end in `.html` (LIVE Studio
only accepts those). Pages are transparent and scale to the size you give the source; keep the suggested
width:height ratio.

| Overlay | URL | Suggested size |
|---|---|---|
| Gift action queue | `http://127.0.0.1:7420/overlay/action-queue.html` | 480×720 |
| Super Attack meter | `http://127.0.0.1:7420/overlay/super-attack-meter.html` | 480×140 |
| Super Attack popup (big "READY" / "SUPER ATTACK!") | `http://127.0.0.1:7420/overlay/super-attack-popup.html` | 1280×400 |
| Gift alert ("Oreo sent 5× Rose") | `http://127.0.0.1:7420/overlay/gift-alert.html` | 900×220 |
| Leaderboard, this LIVE | `http://127.0.0.1:7420/overlay/leaderboard.html` | 480×640 |
| Leaderboard, today | `http://127.0.0.1:7420/overlay/leaderboard-daily.html` | 480×640 |
| Leaderboard, all time | `http://127.0.0.1:7420/overlay/leaderboard-alltime.html` | 480×640 |
| All-in-one (meter + queue, saves RAM) | `http://127.0.0.1:7420/overlay/all-queues.html` | 480×900 |
| Gift rules (rules that are ON, one gift table after another) | `http://127.0.0.1:7420/overlay/gift-rules.html` | 560×720 |

In LIVE Studio: **Add source → Link →** paste the URL (the Control Panel has *Copy* buttons). Every Link source is a
small browser of its own, so use the all-in-one page if your PC is short on memory.

Viewers are shown by **display name** (nickname, e.g. "Oreo"), counted by TikTok user id (two "Oreo"s stay separate).
Animations are minimal for now (Phase 8 adds the polished ones).

## 6. Leaderboard and CSV files

Counted on every gift (not on actions), in three scopes: **This LIVE**, **Today** (your PC's local date, rolls over at
midnight) and **All time**. Files, all in `userdata\` (never inside a project, so sharing a project never shares
viewer data):

```
userdata\leaderboards\alltime.csv
userdata\leaderboards\daily\2026-12-18.csv
userdata\leaderboards\sessions\<session>.csv
userdata\sessions\<session>\gift_ledger.csv     one row per gift: the source of truth
userdata\sessions\<session>\pipeline.jsonl      gift pipeline journal (crash recovery)
```

- Columns: `rank, user_id, unique_id, nickname, total_coins, total_gifts, gift_events, first_at, last_at,
  last_gift_name, last_gift_qty`. UTF-8 with BOM (Excel shows emoji names), RFC 4180 quoting. Names starting with
  `= + - @` get a leading `'` so a nickname can never run as an Excel formula.
- Saved every 5 s when something changed, and on exit, with safe writes (temp file + rename): a crash leaves the old
  or the new file, never half a file.
- If a CSV is open in Excel while saving, the app keeps the data in memory, shows a warning, and retries.
- **Rebuild** (Today / All time tabs) recalculates both boards from every `gift_ledger.csv`, skipping duplicates.
  Use it if a CSV was deleted or edited by mistake.
- **Reset** clears the This LIVE board only.
- `uninstall.bat` in *keep* mode keeps `userdata\leaderboards`, `userdata\sessions` and `userdata\settings`.

## Code map

| File | What |
|---|---|
| `packages/runtime/src/leaderboard.ts` | Boards, ledger rows, CSV (pure, tested without disk) |
| `packages/runtime/src/leaderboard-fs.ts` | CSV/ledger files in `userdata\` |
| `packages/runtime/src/tiktok.ts` | Connection state machine (waiting / connected / retrying, room following) behind a `LiveDriver` interface |
| `packages/runtime/src/tiktok-connector.ts` | The real driver: tiktok-live-connector 2.6.0 (loaded lazily) |
| `packages/runtime/src/settings.ts` | Saved username + DPAPI-encrypted Euler key |
| `packages/runtime/src/session.ts` | New commands: `tiktok.connect`, `tiktok.disconnect`, `leaderboard.resetSession`, `leaderboard.rebuild`; topics `leaderboard.*`, `alerts.gift`, `connection.tiktok` |
| `packages/game-client/control.html`, `web/control/` | Control Panel |
| `packages/game-client/overlay/*.html`, `web/overlay/` | Overlay pages |
| `packages/runtime/test/live.test.ts` | Leaderboard, CSV, files, TikTok state machine (fake driver), session integration |
