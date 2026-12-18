# AI images (Phase 9, optional)

Make card, monster, hero, background and icon art from a short description, inside the Studio
(tab **AI art**). It is **OFF by default**. Nothing is sent anywhere until you turn it on and press Generate.

## Providers

| Provider | How you link it | Cost | Notes |
|---|---|---|---|
| **Puter** (recommended to start) | Press **Sign in with Puter**. A Puter window opens: make a free account or log in with Google. **No API key.** | A free monthly allowance per account, then you top up in Puter ("user pays"). | Runs in the Studio page via Puter.js (`js.puter.com`). Many models: `gpt-image-2.6-flare` (default, quality *low* = cheapest), `gemini-3.1-flash-image`, Flux 2, Grok Imagine, SD 3.5. You can type any model id Puter offers. |
| **OpenRouter** | Press **Login with OpenRouter**, log in, then press Authorize. OpenRouter sends the Studio a key itself (OAuth PKCE), so you never copy it. | Pay per image from your OpenRouter credits (about $0.006 to $0.20 per image, depending on model and quality). No free image models. | The key is saved **DPAPI-encrypted** in `userdata/settings/ai.json` (only your Windows account on this PC can read it). It is never sent to the page and never put in a project. **Log out** forgets it. "Load model list" shows every image model. Supports a transparent background. |
| **ComfyUI (local)** | Run ComfyUI yourself (default `http://127.0.0.1:8188`) and press **Test**. | Free. No account, no internet. | Needs a decent GPU (NVIDIA 8 GB+) and a checkpoint model in `ComfyUI/models/checkpoints`. The built-in workflow is a simple txt2img. Under *Advanced* you can paste your own workflow ("Export (API)") with the placeholders `{{prompt}} {{negative}} {{seed}} {{width}} {{height}}`. |

Claude cannot make images. ChatGPT and Gemini subscriptions cannot be linked by logging in from other apps; they only offer API keys. That is why the Studio uses Puter and OpenRouter.

## Usage / quota (💰 box in the AI art tab)

- **Puter**: shows the free allowance left this month for the signed-in account, from `puter.auth.getMonthlyUsage()`. Puter counts in microcents; the Studio shows dollars.
- **OpenRouter**: shows what this login spent today, this month and in total, from `GET /api/v1/key`.
  - OpenRouter only gives the account balance to a "management key", so the Studio can't show it. Check it on openrouter.ai, Credits.
  - Tip: type a **Spending limit** before you press Login. The key then has a cap, and the Studio shows how much of it is left, with a bar.
- **ComfyUI**: there is no quota or cost. The box shows the GPU and how much VRAM is free.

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
| ComfyUI | Uploads the image (`/upload/image`) and runs img2img (LoadImage, VAEEncode, KSampler with denoise). | Use the **How much may change** slider: low = small tweaks, high = new pose but less alike. img2img copies the picture rather than the character, so big pose changes are hard. In a custom workflow, use `{{ref_image}}` and `{{denoise}}`. |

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
