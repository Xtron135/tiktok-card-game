# Dependencies (pinned)

Policy (master prompt §19 "Version Management"): exact versions only (`save-exact`), one lockfile per package root, upgrades are deliberate and recorded here.
Default rule: use the newest **patch** of a stable line that has been out for ~2 weeks. Exceptions are listed with a reason.

Verified on 2026-12-17.

## Runtime

| Tool | Pinned | Why / notes |
|---|---|---|
| Platform | **Windows 10/11** only | Owner decision D7. |
| Node.js | **24 LTS** (latest 24.x) | Maintenance LTS until April 2028. Spikes also run on Node 22. Node 26 LTS to be evaluated in 2027. |
| npm | the one bundled with Node 24 | Spikes and the app both use npm. The app is an **npm workspaces** monorepo (`packages/*`), not pnpm: corepack (which shipped pnpm) is removed from Node 25+, so npm avoids an extra tool for the host. |

## Phase 0 spikes (`spikes/package.json`, `spikes/package-lock.json`)

| Package | Pinned | Released | Notes |
|---|---|---|---|
| `tiktok-live-connector` | **2.6.0** | 2026-12-10 | Unofficial (reverse engineering), MIT. Exception to the 2-week rule: TikTok's internal protocol changes often, and older connector versions tend to stop working, so for this library "newest stable" is usually required. Fallback: 2.5.0 (2026-09-16). Requires Node ≥ 20. Pulls in Euler Stream SDKs (`tiktok-live-api-sdk` 0.9.2, `tiktok-api-sdk` 0.2.1) and `tiktok-live-proto` 0.2.4. |
| `ws` | **8.23.2** | 2026-12-09 | WebSocket server. Matches the connector's own `^8.23.2` range, so only one copy is installed. 8.23.3 is 1 day old, not taken yet. |
| `sharp` | **0.35.6** | 2026-11-28 | libvips 8.18.8. Prebuilt Windows x64/ARM64 binaries via optional dependencies (`npm ci` installs only the one for your PC; the lockfile also lists other platforms' packages, that is normal and they are never downloaded on Windows). |

## Phase 1 app monorepo (root `package.json`, `package-lock.json`)

| Package | Pinned | Used by | Notes |
|---|---|---|---|
| `typescript` | **6.0.3** | root (dev) | Type checking only (`tsc --noEmit`, strict). 7.x (the native Go port) is skipped for now: newer and its API/plugin story is still settling. |
| `vitest` | **5.1.2** | root (dev) | Unit tests (`npm test`). |
| `@types/node` | **24.19.5** | root (dev) | Matches Node 24 LTS. |
| `zod` | **4.6.7** | `@tcg/schema`, `@tcg/protocol` | Runtime validation of project files, gift events and WS messages. |

No build step: Node 24 runs `.ts` files directly (native type stripping), so the tsconfig uses `erasableSyntaxOnly` + `allowImportingTsExtensions` (no enums/namespaces/parameter properties). Lint for now = `tsc` strict; ESLint may be added later.

Phase 2 (engine) added **no new dependencies**: `@tcg/engine-core` and `@tcg/mode-roguelike` only use Zod and the Phase 1 packages.

Phase 3 (gift pipeline) added **no new dependencies** either: `@tcg/gift-pipeline` uses Zod, `@tcg/shared` and the engine packages.

### Phase 4 (runtime server + game view)

| Package | Pinned | Released | Used by | Notes |
|---|---|---|---|---|
| `ws` | **8.23.2** | 2026-12-09 | `@tcg/runtime` | Same version as the spikes and tiktok-live-connector, so only one copy. |
| `@types/ws` | **8.18.2** | 2026-09-29 | `@tcg/runtime` (dev) | |
| `svelte` | **5.60.1** | 2026-12-03 | `@tcg/game-client` (dev) | UI framework (D6). 5.61.x is newer than two weeks, so not taken yet. |
| `@sveltejs/vite-plugin-svelte` | **7.3.3** | 2026-12-03 | `@tcg/game-client` (dev) | Needs Vite 8. |
| `vite` | **8.4.4** | 2026-12-15 | `@tcg/game-client` (dev) | Exception to the 2-week rule: it is the exact copy Vitest 5.1.2 already installs, so it adds nothing new. Builds the client to `packages/game-client/dist` (git-ignored). |
| `svelte-check` | **4.7.9** | 2026-11-30 | `@tcg/game-client` (dev) | Type-checks `.svelte` files in `run.bat check`. |

The client is built on your PC by `run.bat game` (about 1 second). The built files are not committed.

### Phase 5 (TikTok connection in the runtime)

| Package | Pinned | Released | Used by | Notes |
|---|---|---|---|---|
| `tiktok-live-connector` | **2.6.0** | 2026-12-10 | `@tcg/runtime` | Same version the Phase 0 spike proved on a real LIVE (exception to the 2-week rule, see above). Loaded only when you press Connect. Its dependencies resolve to the same versions as the spike (`tiktok-live-api-sdk` 0.9.2, `tiktok-api-sdk` 0.2.1, `tiktok-live-proto` 0.2.4, `ws` 8.23.2 shared). |

### Phase 6 (Studio core)

| Package | Pinned | Released | Used by | Notes |
|---|---|---|---|---|
| `sharp` | **0.35.6** | 2026-11-28 | `@tcg/studio` | Same version as the Phase 0 spike. Reads uploads, makes thumbnails and the WebP images for Build for Live. |
| `fflate` | **0.8.3** | 2026-05-16 | `@tcg/studio` | Zip for `.tcgpack` export/import. Pure JS, no native code. 0.8.4 (2026-12-07) is newer than two weeks, so not taken yet. |

### Local AI (Studio, AI art tab): downloads, not npm packages

The Studio's **Install local AI** button downloads these into `.local-ai\` (git-ignored, removed by `uninstall.bat`). Nothing is downloaded until you press it. No new npm packages.

| What | Pinned | Size | From | Notes |
|---|---|---|---|---|
| ComfyUI portable (NVIDIA) | **v0.49.0** | 2.06 GB download, 5.8 GB unpacked (CUDA 12.6 build: 1.95 GB) | github.com/Comfy-Org/ComfyUI releases | Official build with embedded Python, no admin rights. CUDA 13 build if `nvidia-smi` reports CUDA 13+, else the CUDA 12.6 build. Pinned so an update can't change ComfyUI's API under the Studio. Started with `--listen 127.0.0.1 --disable-auto-launch` (+ `--lowvram` on GPUs with 6 GB or less). |
| DreamShaper 8 (SD 1.5) | `DreamShaper_8_pruned.safetensors` | 2.13 GB | huggingface.co/Lykon/DreamShaper | sha256 checked (`879db523…abd7fd`). CreativeML OpenRAIL-M (see civitai.com/models/4384). |
| LCM LoRA for SD 1.5 | `pytorch_lora_weights.safetensors` | 135 MB | huggingface.co/latent-consistency/lcm-lora-sdv1-5 | "Fast mode": 8 steps, CFG 1.5, sampler `lcm`, scheduler `sgm_uniform`. OpenRAIL++. |
| Same-character pack (optional) | add-on `cubiq/ComfyUI_IPAdapter_plus` @ `a0f451a` (2025-04-14) + `h94/IP-Adapter` `models/image_encoder/model.safetensors` (saved as `CLIP-ViT-H-14-laion2B-s32B-b79K.safetensors`) + `ip-adapter-plus_sd15.safetensors` + `comfyanonymous/ControlNet-v1-1_fp16_safetensors` `control_lora_rank128_v11p_sd15_openpose_fp16.safetensors` | about 2.8 GB | codeload.github.com, huggingface.co | Only when you press "Get the Same-character pack". The add-on has no extra Python requirements for the nodes the Studio uses (IPAdapterModelLoader, IPAdapterAdvanced). Licences: GPL-3.0 (add-on), MIT (CLIP ViT-H), Apache-2.0 (IP-Adapter), OpenRAIL (ControlNet). |
| Quality model (optional) | `Lykon/dreamshaper-xl-lightning` `DreamShaperXL_Lightning.safetensors` | 6.94 GB | huggingface.co | CreativeML OpenRAIL++-M. 6 steps, CFG 2, dpmpp_sde / karras. Same character (SDXL) adds `h94/IP-Adapter` `sdxl_models/ip-adapter-plus_sdxl_vit-h.safetensors` (848 MB, Apache-2.0) and shares CLIP Vision ViT-H. |
| Best model pack (optional) | add-on `city96/ComfyUI-GGUF` @ `6ea2651` (2026-01-12, pip: `gguf>=0.13.0 sentencepiece protobuf` into ComfyUI's embedded Python) + `city96/FLUX.1-schnell-gguf` `flux1-schnell-Q4_K_S.gguf` (6.78 GB) + `city96/t5-v1_1-xxl-encoder-gguf` `…-Q4_K_M.gguf` (2.9 GB) + `comfyanonymous/flux_text_encoders` `clip_l.safetensors` (246 MB) + `Comfy-Org/Lumina_Image_2.0_Repackaged` `split_files/vae/ae.safetensors` (335 MB, the FLUX VAE without the gated repo) | about 10.3 GB | codeload.github.com, huggingface.co, pypi.org | All Apache-2.0 (CLIP-L: MIT). 4 steps, CFG 1, euler / simple. |
| 7-Zip extractor | `7zr.exe` (latest) | 0.6 MB | 7-zip.org | Only if 7-Zip is not installed (the ComfyUI archive uses BCJ2, which Windows' built-in tar can't unpack). |


## Planned for later phases

Tauri 2 (current 2.13.1) is only added in Phase 10.
