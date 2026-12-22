# AI images (Phase 9, optional)

Make card, monster, hero, background and icon art from a short description, inside the Studio
(tab **AI art**). It is **OFF by default**. Nothing is sent anywhere until you turn it on and press Generate.

## Providers

| Provider | How you link it | Cost | Notes |
|---|---|---|---|
| **Puter** (recommended to start) | Press **Sign in with Puter**. A Puter window opens: make a free account or log in with Google. **No API key.** | A free monthly allowance per account, then you top up in Puter ("user pays"). | Runs in the Studio page via Puter.js (`js.puter.com`). Many models: `gpt-image-2.6-flare` (default, quality *low* = cheapest), `gemini-3.1-flash-image`, Flux 2, Grok Imagine, SD 3.5. You can type any model id Puter offers. |
| **OpenRouter** | Press **Login with OpenRouter**, log in, then press Authorize. OpenRouter sends the Studio a key itself (OAuth PKCE), so you never copy it. | Pay per image from your OpenRouter credits (about $0.006 to $0.20 per image, depending on model and quality). No free image models. | The key is saved **DPAPI-encrypted** in `userdata/settings/ai.json` (only your Windows account on this PC can read it). It is never sent to the page and never put in a project. **Log out** forgets it. "Load model list" shows every image model. Supports a transparent background. |
| **Local AI (ComfyUI)** | Press **⬇ Install local AI** once (see below). Or use a ComfyUI you run yourself: type its address and press **Test**. | Free. No account, no limits, nothing leaves the PC. | Needs an NVIDIA GPU (4 GB VRAM + 16 GB RAM is enough). The Studio's Local AI draws with **FLUX.2 klein 9B** (text-to-image and same character from a reference) and starts/stops ComfyUI for you. A ComfyUI you run yourself gets a simple SD checkpoint workflow (txt2img / img2img). Under *Advanced* (own ComfyUI only) you can paste your own workflow ("Export (API)") with the placeholders `{{prompt}} {{negative}} {{seed}} {{width}} {{height}}`. |

Claude cannot make images. ChatGPT and Gemini subscriptions cannot be linked by logging in from other apps; they only offer API keys. That is why the Studio uses Puter and OpenRouter.

## Local AI: one-click ComfyUI on your own GPU

In **AI art**, pick **Local AI (ComfyUI)** and press **⬇ Install local AI**. The Studio:

1. Checks your GPU with `nvidia-smi` (name, VRAM, driver) and the free disk space, and shows what it will download.
2. Downloads the official **ComfyUI portable** build (pinned v0.49.0, about 2.1 GB, 5.8 GB unpacked). New drivers (CUDA 13+) get the CUDA 13 build, older ones the CUDA 12.6 build. Downloads resume if the internet drops; press the button again after a Cancel.
3. Unpacks it with 7-Zip (uses your installed 7-Zip, or downloads the small official `7zr.exe`).
4. Downloads **FLUX.2 klein 9B**: the model (GGUF Q4_K_M, 5.7 GB), the Qwen3 8B text encoder (8.7 GB), the FLUX.2 VAE (0.3 GB), all checked with sha256, and the *ComfyUI-GGUF* add-on (pinned, its Python packages go into ComfyUI's own Python).

Total: about **17 GB download, 21 GB on disk**, all in `.local-ai\` in the app folder (not in git; `uninstall.bat` removes it). You can keep working in the Studio while it downloads. If ComfyUI is already installed, the button says **⬇ Download FLUX.2 klein 9B** and only fetches what is missing.

Why only klein? It is the one local model that fits a 4 GB GPU, reads normal sentences well, and can take a reference picture to keep the same character in a new pose. SD 1.5 / SDXL (with IP-Adapter) and FLUX.1 schnell were removed: they mixed up details like gender or could not use a reference.

After that:

- **Generate** starts ComfyUI in the background (no extra window) and waits until it is ready. The progress line shows *Drawing: step 2 of 4*.
- **Speed** (estimate, RTX 3050 Laptop 4 GB + 16 GB RAM): about 1.5-4 min per picture at 832x1216; the first picture after a start also loads ~15 GB from disk. "How many" makes one picture after the other (seed, seed+1, …), so 4 pictures take 4x as long. A job may take up to 20 min before the Studio gives up.
- ComfyUI stops when the Studio closes, when you press **▶ Play**, or with **■ Stop** (frees GPU memory). A ComfyUI you started yourself is never stopped by the Studio.
- **GPU memory**: *auto* uses ComfyUI's low-VRAM mode on GPUs with 6 GB or less. If you get "out of memory", pick *low-VRAM mode*; with 8 GB+ pick *normal*.
- **Sizes**: 1024x1024 (square), 832x1216 (portrait), 1216x832 (landscape). 4 steps, CFG 1, euler (the distilled klein settings); there is no negative prompt.
- **Laptop safety**: long GPU runs are safe. The GPU slows itself down when it gets hot (around 87 °C) instead of getting damaged. Keep the charger in, the vents free (not on a bed or pillow); a cooling pad helps.
- **Show log** shows ComfyUI's output (also saved in `userdata\ai\comfyui.log`). **🗑 Remove local AI** deletes `.local-ai\` (your kept images stay in the project).
- **Licence**: the klein 9B model is under the FLUX Non-Commercial licence; the pictures you make may be used, also commercially.

### Gender and short tags

- **Gender** (Make images): *auto* reads it from your words (male, man, boy… / female, woman, girl…). klein and online models get a plain "a male character (a man)" first. For a ComfyUI you run yourself with SD models, the Studio puts weighted words first, e.g. `(1boy, solo male, man:1.3)`, and adds the other gender to "avoid".
- **Short tags (SD)** (only with your own ComfyUI): long sentences are turned into short tags, e.g. *"A card for basic attack. Male character holding cyberpunk sword."* → *card basic attack, male character holding cyberpunk sword*. The **Sent:** line always shows exactly what goes to the model.

### Storage

**📦 Storage** lists each file klein needs (add-on, model, text encoder, VAE) with its size and a **⬇ Download** or **🗑 Delete** button, plus ComfyUI itself. The header shows how much Local AI uses and what is free on the drive.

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
3. Optional: press a **pose** button (attack, block, cast, kneel…). It adds the pose in words.
4. Press Generate. The reference image is sent with the prompt, and the prompt starts with "Use the reference image: keep the exact same character design".

| Provider | How it works | Tip |
|---|---|---|
| Puter | `input_image` on `puter.ai.txt2img` | `gemini-3.1-flash-image` (Nano Banana) or GPT Image keep the character best. |
| OpenRouter | `input_references` on `/api/v1/images` | `google/gemini-2.5-flash-image` works well. Some models ignore references. |
| Local AI (FLUX.2 klein) | The reference is encoded with the VAE and attached to the prompt (`ReferenceLatent`, the official klein edit workflow). The prompt is **only your edit instruction** (+ pose words, + "Keep the same face, hairstyle, outfit colours and art style." when *Keep the look* is ticked); the card template and project style are left out, because describing the whole picture again makes klein copy it unchanged (BFL editing guide). **How much may change** sets the size of the reference given to the model: *a little* 1.0 MP (near copy), *medium* 0.45 MP (default), *a lot* 0.2 MP (new pose / angle / framing, also faster). | Write only what changes, as an order, most important first: *Change his pose: he leaps toward the viewer, both hands swinging the sword overhead, low camera angle.* If nothing changes, pick *a lot* and say it more strongly. Tips are under 💡 in the reference box. |
| Your own ComfyUI | img2img (LoadImage, VAEEncode, KSampler with denoise), slider *How much may change*. | Low = small tweaks, high = new pose but less alike. In a custom workflow, use `{{ref_image}}` and `{{denoise}}`. |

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
- `GET /api/ai/local` (local AI state), `GET /api/ai/local/log`, `POST /api/ai/local/install | model {id} | item-remove {id} | cancel | start | stop | use | remove`; `GET /api/ai/poses` (pose presets: name + words; `/<id>.png` preview)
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
