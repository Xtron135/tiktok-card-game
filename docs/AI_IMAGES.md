# AI images (Phase 9, optional)

Make card, monster, hero, background and icon art from a short description, inside the Studio
(tab **AI art**). It is **OFF by default**. Nothing is sent anywhere until you turn it on and press Generate.

## Providers

| Provider | How you link it | Cost | Notes |
|---|---|---|---|
| **Puter** (recommended to start) | Press **Sign in with Puter**. A Puter window opens: make a free account or log in with Google. **No API key.** | A free monthly allowance per account, then you top up in Puter ("user pays"). | Runs in the Studio page via Puter.js (`js.puter.com`). Many models: `gpt-image-2.6-flare` (default, quality *low* = cheapest), `gemini-3.1-flash-image`, Flux 2, Grok Imagine, SD 3.5. You can type any model id Puter offers. |
| **OpenRouter** | Press **Login with OpenRouter**, log in, then press Authorize. OpenRouter sends the Studio a key itself (OAuth PKCE), so you never copy it. | Pay per image from your OpenRouter credits (about $0.006 to $0.20 per image, depending on model and quality). No free image models. | The key is saved **DPAPI-encrypted** in `userdata/settings/ai.json` (only your Windows account on this PC can read it). It is never sent to the page and never put in a project. **Log out** forgets it. "Load model list" shows every image model. Supports a transparent background. |
| **Local AI (ComfyUI)** | Press **⬇ Install local AI** once (see below). Or use a ComfyUI you run yourself: type its address and press **Test**. | Free. No account, no limits, nothing leaves the PC. | Needs an NVIDIA GPU (4 GB+ is enough for SD 1.5 models). The Studio starts and stops it for you. Built-in workflow: txt2img / img2img, plus Fast mode (LCM). Under *Advanced* (own ComfyUI only) you can paste your own workflow ("Export (API)") with the placeholders `{{prompt}} {{negative}} {{seed}} {{width}} {{height}}`. |

Claude cannot make images. ChatGPT and Gemini subscriptions cannot be linked by logging in from other apps; they only offer API keys. That is why the Studio uses Puter and OpenRouter.

## Local AI: one-click ComfyUI on your own GPU

In **AI art**, pick **Local AI (ComfyUI)** and press **⬇ Install local AI**. The Studio:

1. Checks your GPU with `nvidia-smi` (name, VRAM, driver) and the free disk space, and shows what it will download.
2. Downloads the official **ComfyUI portable** build (pinned v0.49.0, about 2.1 GB, 5.8 GB unpacked). New drivers (CUDA 13+) get the CUDA 13 build, older ones the CUDA 12.6 build. Downloads resume if the internet drops; press the button again after a Cancel.
3. Unpacks it with 7-Zip (uses your installed 7-Zip, or downloads the small official `7zr.exe`).
4. Downloads **DreamShaper 8** (SD 1.5, 2.1 GB, checked with sha256) and the **LCM LoRA** (135 MB) for Fast mode.

Total: about **4.3 GB download, 8.1 GB on disk**, all in `.local-ai\` in the app folder (not in git; `uninstall.bat` removes it). You can keep working in the Studio while it downloads.

After that:

- **Generate** starts ComfyUI in the background (no extra window) and waits until it is ready: up to a minute the first time. The progress line shows *Drawing: step 5 of 8*.
- ComfyUI stops when the Studio closes, when you press **▶ Play**, or with **■ Stop** (frees GPU memory). A ComfyUI you started yourself is never stopped by the Studio.
- **⚡ Fast mode** (on by default): 8 steps instead of 25, about 3x faster, slightly softer detail. Turn it off for the most detail; then Steps and CFG apply (SD 1.5: 20-30 steps, CFG 5-7).
- **GPU memory**: *auto* uses ComfyUI's low-VRAM mode on GPUs with 6 GB or less (e.g. RTX 3050 4 GB). If you get "out of memory", pick *low-VRAM mode*; with 8 GB+ pick *normal*.
- **Sizes**: SD 1.5 models are made for 512 px, so the Studio makes 512x512 (square), 512x768 (portrait) and 768x512 (landscape).
- **📦 Models**: download more models, or add any `.safetensors` by link (Hugging Face page links work too). On a 4 GB GPU stay with SD 1.5 models (about 2 GB); SDXL models are slow or don't fit. Check each model's licence before selling art made with it.
- **🧍 Same-character pack** (about 2.8 GB, in 📦 Models or the button under a reference): the ComfyUI add-on *ComfyUI_IPAdapter_plus* (pinned, GPL-3.0), CLIP Vision ViT-H (2.5 GB), IP-Adapter Plus SD 1.5 (98 MB) and the OpenPose Control-LoRA (136 MB, small enough for 4 GB GPUs). After it downloads, ComfyUI restarts by itself on the next Generate to load the add-on. Pose presets are drawn by the Studio as OpenPose skeletons (`GET /api/ai/poses`), so no pose detector is needed.
- **Show log** shows ComfyUI's output (also saved in `userdata\ai\comfyui.log`). **🗑 Remove local AI** deletes `.local-ai\` (your kept images stay in the project).

### Models: Fast, Quality, Best

Pick the model in **Local AI → Model**. The Studio sets size, steps, CFG and sampler for each kind:

| Kind | Model (download) | Size / settings | On a 4 GB GPU + 16 GB RAM | Same character |
|---|---|---|---|---|
| ⚡ **Fast** (SD 1.5) | DreamShaper 8 (2.1 GB, installed with Local AI) | 512x768, Fast mode 8 steps (LCM) or 20-30 steps | about 4-15 s | ✔ look + 12 pose skeletons |
| ✨ **Quality** (SDXL Lightning) | DreamShaper XL Lightning (6.9 GB) | 832x1216, 6 steps, CFG 2, dpmpp_sde karras | roughly 30-90 s (uses system RAM) | ✔ look; pose from words only |
| 🏆 **Best** (FLUX schnell) | FLUX.1 schnell GGUF Q4 + T5 Q4 + CLIP-L + VAE + ComfyUI-GGUF add-on (about 10.3 GB) | 640x896, 4 steps, CFG 1 | roughly 1-3 min | ✖ |

SD 1.5 models often ignore single words in long sentences (e.g. "male"), and DreamShaper 8 leans female. Quality and Best follow the prompt much better.

### Gender and short tags

- **Gender** (Make images): *auto* reads it from your words (male, man, boy… / female, woman, girl…). For SD models the Studio puts weighted words first, e.g. `(1boy, solo male, man:1.3)`, and adds the other gender to "avoid". FLUX and online models get a plain "a male character (a man)".
- **Short tags (SD)**: long sentences are turned into short tags for SD 1.5 / SDXL, e.g. *"A card for basic attack. Male character holding cyberpunk sword. The attire should be mixed."* → *card basic attack, male character holding cyberpunk sword, attire mixed*. Untick it to send your words as they are. The **Sent:** line always shows exactly what goes to the model.

### Storage

**📦 Models & storage** lists every model, add-on and pack with its size, a **⬇ Download** or **🗑 Delete** button, and which model family it works with ("needs a Fast · SD 1.5 model" when you have none). The header shows how much Local AI uses and what is free on the drive. Deleting a pack keeps parts another installed pack still needs (CLIP Vision is shared by both Same character packs). If you delete the model you use, the Studio switches to another installed one.

Rough speed on an RTX 3050 Laptop (4 GB): about 10-20 s per 512x768 image in Fast mode, about 40-60 s without.

Why no Gemini, Copilot or other free online option? Gemini's API has no free image generation (it needs billing). Copilot / Bing Image Creator have no official API. Free online services that need no key add a watermark and limit size and speed. A local GPU has no limits.

## Usage / quota (💰 box in the AI art tab)

- **Puter**: shows the free allowance left this month for the signed-in account, from `puter.auth.getMonthlyUsage()`. Puter counts in microcents; the Studio shows dollars.
- **OpenRouter**: shows what this login spent today, this month and in total, from `GET /api/v1/key`.
  - OpenRouter only gives the account balance to a "management key", so the Studio can't show it. Check it on openrouter.ai, Credits.
  - Tip: type a **Spending limit** before you press Login. The key then has a cap, and the Studio shows how much of it is left, with a bar.
- **Local AI (ComfyUI)**: there is no quota or cost. The box shows the GPU and how much VRAM is free (while ComfyUI runs).

## Making images

1. **What to draw**: type the subject, e.g. *a tiger spirit with glowing green stripes*.
2. **For**: choose the asset type (cards, monsters, ...). This picks the prompt template and the folder the image goes to when you keep it.
3. **Shape** (square, portrait or landscape), **How many** (1 to 4), and **Seed** (leave empty for random; the same seed with the same prompt and model gives a similar image).
4. **Use project style**: adds the project's art style and its "avoid" list. The line **Sent:** shows exactly what goes to the provider.
5. Press **✨ Generate**. Results appear under **History**. Press **Keep** on the images you like: each one is copied into **Assets** with its prompt, seed, model and provider saved in its metadata (`source: "ai"`). Then assign it in the **Art** tab, like any upload, and build.

To make variations:

- **More like this**, in History or on an AI asset in Assets, uses the same prompt with a new seed.
- **Use again** copies the prompt and seed back into the form, so you can tweak them.

## Same character, new pose (reference image)

A new prompt makes a new character every time, even if the words are the same. To keep a character or design you like:

1. Press **🎯 Use as reference** under an image in History, or select any image in **Assets** and press **🎯 Use as AI reference**.
2. In **What to draw**, describe only what changes, for example *same character kneeling and casting a spell*, or *close-up portrait, angry face*.
3. Press Generate. The reference image is sent with the prompt (image-to-image), and the prompt starts with "keep the exact same character design".

| Provider | How it works | Tip |
|---|---|---|
| Puter | `input_image` on `puter.ai.txt2img` | `gemini-3.1-flash-image` (Nano Banana) or GPT Image keep the character best. |
| OpenRouter | `input_references` on `/api/v1/images` | `google/gemini-2.5-flash-image` works well. Some models ignore references. |
| Local AI (ComfyUI) | Two modes. **🧍 Same character, new pose** (needs the Same-character pack): IP-Adapter Plus copies the character's look from the reference, and an OpenPose ControlNet puts it in the pose you pick from 12 presets (or "From my words"). **🖼 Same picture, small changes**: img2img (LoadImage, VAEEncode, KSampler with denoise). | Character mode: *How alike* 70-90% and *Follow the pose* about 85% are good starts; describe the action in "What to draw" too, and make 2-4 images. Picture mode: low = small tweaks, high = new pose but less alike. In a custom workflow, use `{{ref_image}}` and `{{denoise}}`. |

The reference is saved with the job (`ref.png`, shown in History). A kept image records which reference it came from (`ai.ref`).

## Project style

The style is saved in `presentation/ai-style.json` inside the project, so it travels with a `.tcgpack`. It holds:

- `style`: added to every prompt.
- `negative`: what to avoid.
- `templates`: one per asset type. `{subject}` is what you typed.

## History

Every job goes to `userdata/ai/jobs/<job>/`: `job.json` plus the images. The Studio keeps the last 10 jobs and cleans up older images you didn't keep. Kept images live in the project, so they are not affected by the cleanup.

## Live guard

When the game is running (port 7420 answers), generation is **paused by default**, so the Studio never makes a LIVE stutter. Tick **Allow while the game runs** to override this. Even then, only one image is made at a time, at least 15 s apart. Since the launcher never runs Play and Studio together, this mostly matters if you start them by hand.

## Privacy

- Your prompts go to the provider you chose: Puter or OpenRouter, and through them to the model maker. With ComfyUI, nothing leaves the PC.
- Check the provider's or model's terms before selling art made with it.
- No key is ever stored in a project.

## API (Studio server, local only)

- `GET` and `PUT /api/ai/settings` (the response never includes the key; `{"openrouterKey":""}` logs out)
- `POST /api/ai/test`
- `GET /api/ai/progress` (current job: phase, step, steps)
- `POST /api/projects/<id>/ai/preview` (the prompt + negative the next Generate would send)
- `GET /api/ai/local` (local AI state), `GET /api/ai/local/log`, `POST /api/ai/local/install | model | pack | pack-remove | item-remove | model-remove | cancel | start | stop | use | remove`
- `GET /api/ai/models`
- `GET /api/ai/status`
- `GET /api/ai/usage`
- `GET /api/ai/history?project=`
- `POST /api/ai/openrouter/login` with body `{limitUsd?}` returns `{url}`. The callback is `GET /api/ai/openrouter/callback?code&state` on `http://localhost:7430`.
- `GET` and `PUT /api/projects/:id/ai/style`
- `POST /api/projects/:id/ai/generate`
  - Body: `{prompt, category, shape, n, seed?, transparent, useStyle, parent?, ref?: {job, i} | {asset}, refStrength?}`
  - Puter jobs come back as `waiting`. The page then posts the images to `POST /api/ai/jobs/:job/images`.
- `GET /api/ai/jobs/:job`, `GET /api/ai/jobs/:job/:i` (the image) and `GET /api/ai/jobs/:job/ref` (the reference)
- `POST /api/projects/:id/ai/keep` with body `{job, i, name?, category?}`

Code: `packages/studio/src/ai.ts` (providers, jobs, guard), `secret.ts` (DPAPI), and `game-client/web/studio/AiArt.svelte`. Tests: `packages/studio/test/ai.test.ts`, which uses fake OpenRouter, ComfyUI and game servers.
