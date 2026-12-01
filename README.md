# MemeDex

A self-hosted library for reaction memes, built so you can find the right image to reply with, fast.

You know the meme you want: the dog raising its eyebrows, the slow clap, the "this is fine" dog. But when a message comes in, you can't find it in a folder of 800 images called `IMG_4821.png`. MemeDex fixes that. Every image gets **many** descriptions, written as the things you'd *mean* by sending it ("really?", "what did you just say", "excuse me?"). Then you search by meaning instead of by file name.

## Features

- **Upload** JPG, PNG, WebP and GIF images: drag and drop, paste with Ctrl+V, or pick files. The same image is never stored twice.
- **Many descriptions per image**, one per line, plus tags. A meme can be found by any one of its descriptions, so "wait, you did WHAT?" finds the eyebrow dog through "what did you just say", even though the two share no words.
- **✨ AI describe:** Claude looks at an image (or a whole selection, or every new upload) and writes 25–35 description lines, tags, a title and any text on the image. Your own lines and tags are never removed.
- **Find a reaction:** type what you want to say ("eye roll", "slow clap", "really?"). It's instant and free, with no AI call involved.
- **Reply to a message:** paste the message you got, or a screenshot of it. Claude works out what a good reply would say, searches your library, and picks the best few with a reason for each.
- **Describe a situation:** "my coworker presented my idea as his own in the meeting". Claude works out how it feels and what you'd say about it, then picks memes that capture it.
- **More like this:** in the image view. **Same vibe** finds memes that say something similar (from their descriptions); **Same look** finds the same template, character or scene, even with a different caption (from the picture itself). Each result has a Copy button.
- **Browse without closing:** ← → (or the arrows on the image) move to the previous / next image in whatever list you opened it from: your library, search results, Claude's picks, or "More like this".
- **Find duplicates:** finds images that are the same picture at another size, format or quality. Keep one (the largest is suggested), and the others' descriptions and tags are merged into it before they're deleted.
- **Improve quality** for low-res images, two ways. Results always wait for your review: you compare **Current vs. New** side by side and choose **Use this version** or **Discard**. Nothing is replaced without your OK, and descriptions and tags always stay.
  - **🔎 Find better copy online:** reverse image search (TinEye or SerpApi / Google Lens, with your own key) finds bigger copies. They're downloaded and only offered if they're truly the same picture (the same check the duplicate finder uses).
  - **✨ AI enhance:** upscaling with Real-ESRGAN, running locally on the server, to at most 1200 px wide. It's free and offline, and good at blur and JPEG blockiness, but it can warp small text, so check before using.
- **Copy image** puts the meme on your clipboard, ready to paste into any chat.
- **Private libraries:** each person who signs in gets their own library and uses their own Claude API key, chosen in Settings.

## How it works

| Part | What it is |
|---|---|
| Client | Angular 22 with the shared wormkit design (`frontend/`, light and dark themes) |
| Server | NestJS + SQLite (`backend/`). It also serves the web app, so everything runs in one container. |
| Sign-in | OIDC with PKCE in the browser. Register MemeDex as a **public** client; no client secret is used. |
| AI | Claude, through each user's own API key. Keys are stored encrypted with `SETTINGS_ENCRYPTION_KEY` and never sent back to the browser. You can pick Opus 5.5, Sonnet 5.5 or Haiku 5.5. |
| Image similarity | CLIP (`clip-vit-base-patch32`, image half only, ~86 MB), run locally. Each image is indexed in the background after upload (~30 ms each); existing images are indexed at startup. |
| Upscaling | Real-ESRGAN General x4v3 (ONNX, ~5 MB), baked into the image and run on CPU in tiles. A typical meme takes a few seconds. |
| Search | A small embedding model (`all-MiniLM-L6-v2`) runs inside the container, with no external API, plus SQLite full-text search. |

**Why search works well:** every description line gets its own embedding, and an image's score is its *best* matching line. Averaging all of an image's lines would blur them together; this way one meme can be found by many different phrasings. Keyword matches (title, tags, descriptions, text on the image) and meaning matches are combined with reciprocal rank fusion.

**Reply to a message** and **Describe a situation** take three steps:
1. Claude reads the message or situation and writes 6–10 things the meme could express.
2. Those phrases are searched.
3. Claude looks at the top 16 results (thumbnails and descriptions) and picks the best ones.

**Duplicates** are found in two stages. A 128-bit perceptual hash of each image (light/dark edges on a 9×9 grid) quickly rules out most pairs. The remaining pairs are compared as 32×32 colour thumbnails, pixel by pixel. Resizing and re-compressing barely change those thumbnails, but a different caption or colour does. Identical files are refused at upload.

## Deploy

```sh
cp .env.example .env   # fill in OIDC_ISSUER, OIDC_CLIENT_ID, SETTINGS_ENCRYPTION_KEY
docker compose up -d --build
```

| Variable | Description |
|---|---|
| `OIDC_ISSUER` | Your OIDC provider, e.g. `https://oidc.example.com` (no trailing slash) |
| `OIDC_CLIENT_ID` | The public client registered for MemeDex |
| `SETTINGS_ENCRYPTION_KEY` | At least 32 characters (`openssl rand -base64 32`). Encrypts users' Claude and image-search API keys. |
| `PUBLIC_URL` | Optional. The address MemeDex is reached at from the internet, e.g. `https://memedex.example.com`. Only needed for SerpApi (Google fetches the image from MemeDex) when the proxy doesn't pass the host through. TinEye uploads the image instead, so it works either way. |

### OIDC setup

Create a client for MemeDex in your OIDC provider (e.g. Pocket ID) with:

- [ ] **Public client: on.** MemeDex signs in from the browser and never sends a client secret. With a confidential client, sign-in fails at the token step. Ignore any secret the provider shows.
- [ ] **PKCE: on** (recommended). MemeDex always uses PKCE; turning this on makes the provider insist on it.
- [ ] **Redirect (callback) URI:** `https://<host>/callback`
- [ ] **Post-logout redirect URI:** `https://<host>`
- [ ] Copy the client ID into `OIDC_CLIENT_ID`, and the provider's base URL into `OIDC_ISSUER`.

For local development, also add `http://localhost:4200/callback` and `http://localhost:4200`, or use a separate dev client.

The compose file joins the external `dokploy-network`. The container listens on port 8080.

All data (database, images, thumbnails) lives in the `memedex_data` volume (`/app/data`), so back that up. If `SETTINGS_ENCRYPTION_KEY` is ever changed or lost, saved Claude keys can't be decrypted, and Settings asks each user to enter theirs again. Nothing else is affected.

Anyone your OIDC provider allows to sign in gets a library. To limit who can use MemeDex, restrict the client to certain users or groups in your provider.

## Local development

Requires Node ≥ 22.22.3 (Angular 22).

```sh
cd backend && npm install && npm run fetch-model && npm run start:dev  # API on :8080, reads ../.env
cd frontend && npm install && npm start                                # http://localhost:4200, proxies /api and /env.js
```

For local sign-in, also register `http://localhost:4200/callback` with the OIDC client, or use a separate dev client.

## Disclaimer

This project was made entirely by AI, just for fun. I wanted a way to search my reaction memes by what they *mean* and get suggestions for what to reply with. I couldn't find anything on the internet that did this, so I'm making it.

It's provided as-is, with no warranty. AI features use your own Claude API key and are billed to your Anthropic account.
