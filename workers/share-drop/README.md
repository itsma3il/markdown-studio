# Markdown Studio — Short-Code Drop Worker

Standalone Cloudflare Worker + KV backend for temporary, burn-after-reading **Short-Code Drops** (`XXX-XXX`). Runs comfortably within the Cloudflare Workers & KV free tier.

- **Allowed production origins:** `https://md.mousdik.me`, `https://itsma3il.github.io`
- **Production custom domain route:** `drop.mousdik.me`

## 1. Prerequisites

- Cloudflare account (free tier works)
- Zone for `mousdik.me` active on Cloudflare (for the `drop.mousdik.me` custom domain route)
- Node.js 18+ and Wrangler CLI (`npx wrangler login`)

## 2. Create the KV Namespace

```bash
cd workers/share-drop
npx wrangler kv namespace create DROPS_KV
npx wrangler kv namespace create DROPS_KV --preview
```

Copy the returned `id` and `preview_id` into `wrangler.toml`.

## 3. Configure Production Secrets

Create an invisible **Cloudflare Turnstile** widget covering `md.mousdik.me` and `itsma3il.github.io`, then store the secret key (using `--env=""` to target the top-level production environment):

```bash
npx wrangler secret put TURNSTILE_SECRET_KEY --env=""
```

Add a random salt so rate-limit IP hashes are keyed to your deployment:

```bash
npx wrangler secret put RATE_LIMIT_SALT --env=""
```

## 4. Run Locally

Local dev uses `[env.dev.vars]` (`ALLOW_LOCALHOST = "true"` and `TURNSTILE_BYPASS = "true"`). Keep local overrides in `.dev.vars` (gitignored):

```bash
npx wrangler dev --env dev
```

## 5. Deploy to Production

Deploy the top-level production environment explicitly with `--env=""`:

```bash
npx wrangler deploy --env=""
```

This binds the Worker to `https://drop.mousdik.me`.

## 6. Connect Markdown Studio

- **Per-browser (no rebuild):** Open **Settings → Short-Code Drop Server**, enter `https://drop.mousdik.me` (and your public Turnstile Site Key), and click **Apply**.
- **Permanent default:** Set `SHARE_API_URL = "https://drop.mousdik.me"` and `SHARE_TURNSTILE_SITE_KEY` in `scripts/share.js`.

Leave `SHARE_API_URL` empty to run Markdown Studio in pure zero-backend mode (URL-embedded links + QR codes only).

## API Summary

- `POST /v1/drops` — stores compressed Markdown (`<= 100 KB`), default TTL `600s` (clamped `60..1800s`), `burnAfterRead` default `true`, rate-limited (`5/min`, `30/day` per IP via a single KV key), Turnstile verified.
- `GET /v1/drops/:code` — returns `{ version, codec, payload, expiresAt, burned }`, deletes immediately when `burnAfterRead` is `true`, locks IP for 15 min after 5 failed lookups in 1 min (via a single KV key), uniform `404` for missing/expired/burned codes.
