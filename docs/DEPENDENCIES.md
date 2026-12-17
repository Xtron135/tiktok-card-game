# Dependencies (pinned)

Policy (master prompt §19 "Version Management"): exact versions only (`save-exact`), one lockfile per package root, upgrades are deliberate and recorded here.
Default rule: use the newest **patch** of a stable line that has been out for ~2 weeks. Exceptions are listed with a reason.

Verified on 2026-12-17.

## Runtime

| Tool | Pinned | Why / notes |
|---|---|---|
| Platform | **Windows 10/11** only | Owner decision D7. |
| Node.js | **24 LTS** (latest 24.x) | Maintenance LTS until April 2028. Spikes also run on Node 22. Node 26 LTS to be evaluated in 2027. |
| npm | the one bundled with Node 24 | Spikes use npm (no extra install). Phase 1 moves the real app to a pnpm workspace (proposal §4). |

## Phase 0 spikes (`spikes/package.json`, `spikes/package-lock.json`)

| Package | Pinned | Released | Notes |
|---|---|---|---|
| `tiktok-live-connector` | **2.6.0** | 2026-12-10 | Unofficial (reverse engineering), MIT. Exception to the 2-week rule: TikTok's internal protocol changes often, and older connector versions tend to stop working, so for this library "newest stable" is usually required. Fallback: 2.5.0 (2026-09-16). Requires Node ≥ 20. Pulls in Euler Stream SDKs (`tiktok-live-api-sdk` 0.9.2, `tiktok-api-sdk` 0.2.1) and `tiktok-live-proto` 0.2.4. |
| `ws` | **8.23.2** | 2026-12-09 | WebSocket server. Matches the connector's own `^8.23.2` range, so only one copy is installed. 8.23.3 is 1 day old, not taken yet. |
| `sharp` | **0.35.6** | 2026-11-28 | libvips 8.18.8. Prebuilt Windows x64/ARM64 binaries via optional dependencies (`npm ci` installs only the one for your PC; the lockfile also lists other platforms' packages, that is normal and they are never downloaded on Windows). |

## Planned for Phase 1 (to be pinned when the monorepo is created)

TypeScript, pnpm, Svelte 5, Vite, Vitest, Zod. Tauri 2 (current 2.13.1) is only added in Phase 10.
