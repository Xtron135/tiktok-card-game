# Install, run, update, uninstall

One script does install + run + update. Nothing is installed system-wide: Node.js 24 LTS goes into the project's own `.runtime/` folder (no admin rights), packages into `node_modules/`.

Platform: **Windows 10/11 only** (the stream runs through TikTok LIVE Studio on Windows).

| | Windows 10/11 |
|---|---|
| Install + run (menu) | double-click **`run.bat`** |
| Run one thing directly | `run.bat tiktok` / `run.bat studio-check` / `run.bat doctor` … |
| Options | `run.bat tiktok --anon` |
| Force clean reinstall | `run.bat repair` (or menu 7) |
| Platform checks (typecheck + client check + unit tests) | `run.bat check` (or menu 8) |
| Play the engine in text mode | `run.bat play` (or menu 9) |
| Balance simulation (bot, 200 runs) | `run.bat sim` (or menu 10) |
| Gift Lab: play + simulated TikTok gifts | `run.bat giftlab` (or menu 11) |
| **Play in the browser + Control Panel** | menu **P** or just Enter (or `run.bat game`; menu 12 asks the difficulty first), opens http://127.0.0.1:7420/control.html and /game.html. TikTok connect, Super Attack, gift simulator, overlays and leaderboard: see [LIVE.md](./LIVE.md) |
| **Studio: projects, art, Build for Live** | menu **S** (or `run.bat studio`, menu 13), opens http://127.0.0.1:7430/studio.html. See [STUDIO.md](./STUDIO.md) |
| **Local network access** (phone / other PC): on, off, new code | `run.bat lan` (or menu 14), see below |
| Uninstall | double-click **`uninstall.bat`** |

## What the run script does

1. Checks it is in the project root (`.tcg-root` marker file).
2. **Node.js**: if `.runtime/node` does not have Node 24, it downloads the official build from nodejs.org, checks the SHA-256 against nodejs.org's checksum list, and unpacks it into `.runtime/node`. (Set `TCG_USE_SYSTEM_NODE=1` to use a Node you installed yourself instead.)
3. **Packages**: runs `npm ci` (exact versions from `package-lock.json`) when packages are missing or out of date.
4. Shows the menu, or runs the command you gave.

### Switching between Play and Studio (one window)

Play and Studio never run at the same time, but you never need to go back to the terminal to switch:
- In the game view (top bar) or the control panel (header): **✎ Studio** stops the game (leaderboards are saved; the
  current run and TikTok connection stop) and opens the Studio in the same tab.
- In the Studio: **▶ Play** closes the Studio and starts the game with your latest saved changes (it builds them
  first). If another project is selected, it asks to make that the LIVE project.
- Keys in the run.bat window: **G** game, **S** Studio, **O** open the page again, **Q** or **Ctrl+C** stop and go
  back to the menu (the window stays open).

### Open the game or Studio from a phone or another PC (same Wi-Fi / LAN)

1. Start the game or the Studio as usual. The run.bat window prints the addresses for other devices, for example
   `http://192.168.1.20:7420/game.html`, and a 6-digit **access code**.
2. The first time, Windows Firewall asks about **Node.js**: tick **Private networks** and press **Allow**. If you never
   saw that question or pressed Cancel: Windows Security → Firewall → *Allow an app through firewall* → Node.js → Private.
   Your Wi-Fi must be set to **Private network** in Windows (Settings → Network → your Wi-Fi).
3. Open the address on the other device and type the code. It is asked once per device, for the game and Studio together.

- This PC never needs the code, and the overlay links in TikTok LIVE Studio stay `http://127.0.0.1:7420/...`.
- Anyone with the code can use the control panel and edit your projects. Menu 14 makes a new code (this signs every
  device out) or turns network access off. Restart the game or Studio after a change.
- It is plain HTTP for home networks. Turn it off on public Wi-Fi, and never forward these ports on your router.
- If the address changes after a router restart, look at the run.bat window again.
- OpenRouter login (AI art) must be done on the PC itself.

Requirements: internet for the first run. It uses the PowerShell 5.1 built into Windows, so there is nothing else to install.

## Updating (after every update I give you)

You do **not** need to uninstall. Just:

1. `git pull` (as you do now)
2. run `run.bat` again

The script remembers which Node version and which `package-lock.json` it installed with (a stamp file in `node_modules/`). If an update changes dependencies or the Node version, it reinstalls automatically. If nothing changed, it starts immediately. Your projects, assets, leaderboards and settings are never touched by an update.

Use **`repair`** only if something looks broken (e.g. a half-finished install after the internet dropped, or an antivirus quarantined a file). It deletes `.runtime/` and every `node_modules/` (root and `spikes/`) and reinstalls them. Data stays.

When the real app arrives (Phase 1+), the same scripts will start it; project files get automatic format migrations when loaded, so old projects keep working.

## Uninstall

`uninstall.bat` asks:

1. **Uninstall, keep my data** (recommended): removes `.runtime/`, all `node_modules/`, build output (`.build/`), logs, caches and local settings (incl. the saved TikTok username / Euler key). **Keeps** `projects/` (your games and their assets), `userdata/leaderboards/` (leaderboard CSV), `userdata/sessions/` (gift ledger CSV), `userdata/settings/`, `userdata/trash/` (projects deleted in Studio) and Phase 0 gift recordings.
2. **Clean delete**: also deletes those data folders. You must type `DELETE` to confirm. No Recycle Bin.
0. Cancel.

Non-interactive: `uninstall.bat --keep` / `uninstall.bat --clean` (clean still asks for `DELETE`).

Never touched: source code, `docs/`, `.git/`. To remove the whole thing, delete the folder yourself afterwards. npm's shared download cache (`%LocalAppData%\npm-cache`) is used by other programs too, so it is left alone.

Reinstalling after an uninstall: just run `run.bat` again.
