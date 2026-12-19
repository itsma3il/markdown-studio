# Markdown Studio — Share Architecture (Task 3)

This document specifies the production, hybrid sharing architecture for Markdown Studio. It preserves the zero-backend URL-embedded flow shipped in Task 2 (`#share=v1.<blob>`) while adding two optional Cloudflare-backed modes for effortless cross-device transfers (**Short-Code Drop**) and larger/persistent documents (**Remote Share**).

---

## 1. High-Level Architecture

```mermaid
flowchart LR
  subgraph Client["Browser Client (Markdown Studio SPA)"]
    UI["Editor, Share Modal & Read-Only Overlay"]
    Codec["Share Codec (scripts/share.js)\nv1 inline + QR | d1 drop | r1 remote"]
    IDB["IndexedDB (v3)\nfiles, snapshots, settings, images"]
    Sanitizer["Marked + DOMPurify\nStrict Mermaid + Empty imageMap"]
  end

  subgraph StaticHost["Static Hosting & CDN"]
    Pages["GitHub Pages\n(https://itsma3il.github.io/markdown-studio/)"]
    CDN["Edge CDN Cache"]
  end

  subgraph Backend["Optional Cloudflare Share Service"]
    WAF["Edge WAF, CORS & Rate Limiter"]
    Turnstile["Invisible Cloudflare Turnstile"]
    Worker["Cloudflare Worker API"]
    KV["Cloudflare KV\nShort-Code Drops & Share Metadata"]
    R2["Cloudflare R2\nLarge / Persistent Share Blobs"]
  end

  Client -- "Load SPA" --> Pages
  UI --> IDB
  UI --> Codec
  Codec -- "Inline share (<= 8 KB, up to 32 KB)\n#share=v1.<base64url> + QR" --> UI
  Codec -- "POST /v1/drops (6-char code)\nTurnstile token" --> Turnstile
  Turnstile --> WAF
  Codec -- "POST /v1/shares (large / revocable)" --> WAF
  WAF --> Worker
  Worker --> KV
  Worker --> R2
  Codec -- "GET /v1/drops/:code" --> WAF
  Codec -- "GET /v1/shares/:id" --> CDN
  CDN -- "Cache miss" --> Worker
  Codec --> Sanitizer
```

---

## 2. Mode Decision Matrix (ADR)

| Dimension | URL-Embedded (`#share=v1.<blob>`) | Short-Code Drop (`d1` via Workers + KV) | Remote Share (`#share=r1.<id>[.<key>]` via Workers + KV + R2) |
| :--- | :--- | :--- | :--- |
| **Primary use case** | Instant, permanent, zero-server sharing & phone QR transfer | Effortless cross-device universal clipboard (type `XXX-XXX`) | Large docs (> 32 KB), images/attachments, expiring & revocable links |
| **Size threshold** | Default ≤ **8 KB** (hard cap **32 KB**); QR preview ≤ **2 KB** | Up to **100 KB** compressed payload (enforced before buffering) | Up to **1 MB** Markdown + **5 MB** encrypted assets |
| **Storage** | None (entire payload in `#fragment`) | Cloudflare KV (free tier, 10-min TTL) | Cloudflare KV (metadata) + R2 (blobs) |
| **Encryption / Privacy** | Never touches a server (`#fragment` only) | Temporary plaintext/compressed drop — **not E2EE** (explicit UI warning) | Optional client-side **AES-256-GCM E2EE** (key stays in `#fragment`) |
| **Expiry** | Permanent (stateless) | **10 min default** (30 min hard max) | Configurable TTL (24h / 7d / 30d / 90d) |
| **Revocation / Burn** | Not possible | **Burn after reading ON by default** (delete on first `GET`) | Immediate via `DELETE /v1/shares/:id` capability `revokeToken` |
| **Offline / Quota fallback** | Always available | Seamlessly falls back to Task 2 `#share=v1` URL + QR | Seamlessly falls back to Copy MD / Download `.md` / `#share=v1` |

---

## 3. Short-Code Drop Specification (Cloudflare Workers + KV Free Tier)

### Goal & UX

1. **Send flow** (enabled when `SHARE_API_URL` is configured):
   - Inside the existing **Share by Link** modal, add a **"Get short code"** action alongside the inline URL and QR code.
   - Uploads compressed Markdown (`deflate-raw` + JSON envelope `{ v: 1, n, t, c }`) with an invisible **Cloudflare Turnstile** token.
   - Displays:
     - Large, high-contrast 6-character code formatted as `XXX-XXX`
     - Live countdown timer to expiration (e.g., `09:42 remaining`)
     - Pre-checked **"Delete after first open" (burn after reading)** toggle
     - Clear privacy note: *"Temporary 10-min drop — not end-to-end encrypted; don't paste passwords or secrets."*
2. **Receive flow**:
   - Add an **"Open code"** button/input in the `#topbar`.
   - Input auto-uppercases characters, ignores spaces and hyphens, accepts only valid Crockford Base32 characters, and **auto-fetches on the 6th character**.
   - Opens directly inside the existing read-only `.shared-overlay` (with **Import to my workspace**, **Copy Markdown**, **Download `.md`**, and **Open my workspace**).
3. **Graceful fallback**:
   - When `SHARE_API_URL` is empty (`""`, the default in `scripts/share.js`), unreachable, offline, or returning quota/rate-limit errors (`429`/`503`), the UI transparently falls back to Task 2's URL-embedded link + QR code.

### Security & Anti-Abuse Controls (Strict)

- **Code space**: 6-character **Crockford Base32** alphabet (`0123456789ABCDEFGHJKMNPQRSTVWXYZ` excluding visually ambiguous `0/O/1/I/L` — wait: canonical Crockford encoding with unambiguous display alphabet `23456789ABCDEFGHJKMNPQRSTVWXYZ` gives `30^6` or standard Crockford Base32 without `O/I/L/U` gives `32^6 ≈ 1.07 billion` combinations).
  - Recommended character set (strictly excluding `0`, `O`, `1`, `I`, `L`): use 32-symbol set or map `O→0`, `I/L→1` on input; to strictly exclude `0/O/1/I/L` as specified, generate using CSPRNG (`crypto.getRandomValues`) over a 32-symbol unambiguous Base32 table (`23456789ABCDEFGHJKMNPQRSTUVWXYZ` = 31 symbols, or add one safe symbol; with standard Crockford Base32 `32^6` ≈ **1.07B combinations**, excluding `0/O/1/I/L` during generation keeps zero visual ambiguity).
- **Short TTL**: Default **10 minutes** (`600 s`), hard server-side cap **30 minutes** (`1800 s`).
- **Burn after reading**: `burnAfterRead: true` by default. On first successful `GET /v1/drops/:code`, the Worker deletes the KV entry before returning the payload (best-effort atomic single-read on KV; note KV is eventually consistent across PoPs, so for strict single-read guarantees a single-region Durable Object can optionally replace KV later).
- **Per-IP rate limiting & brute-force lockout**:
  - `POST /v1/drops`: **5 requests / min**, **30 requests / day** per IP subnet.
  - `GET /v1/drops/:code`: lock IP for **15 minutes** after **5 failed lookups in 1 minute**.
- **Payload cap**: **100 KB** maximum enforced via `Content-Length` check + streaming byte counter **before** buffering the request body.
- **Anti-bot**: Invisible **Cloudflare Turnstile** token required and verified server-side on every `POST /v1/drops`.
- **Strict CORS**: Locked strictly to `https://itsma3il.github.io` (no wildcard `*` in production).
- **No enumeration**: Return a uniform `404 Not Found` (`{"error":"Drop not found or expired"}`) for nonexistent, expired, and already-burned codes.
- **No XSS / No HTML storage**:
  - Store compressed Markdown only (never server-rendered HTML).
  - Serve all responses with:
    - `Content-Type: application/json; charset=utf-8`
    - `X-Content-Type-Options: nosniff`
    - `Content-Security-Policy: default-src 'none'`
    - `Cache-Control: no-store` (for drops)
  - Client renders decoded Markdown through `DOMPurify.sanitize(..., { FORCE_BODY: true })`, Mermaid with `securityLevel: "strict"` + SVG sanitization, and empty `imageMap = {}`.

---

## 4. Data Models

### Short-Code Drop (Cloudflare KV)

Key: `drop:<NORMALIZED_6_CHAR_CODE>` (TTL = `600` to `1800` seconds)

```json
{
  "version": 1,
  "encoding": "deflate-raw",
  "payload": "<base64url compressed envelope { v, n, t, c }>",
  "byteLength": 1420,
  "burnAfterRead": true,
  "createdAt": 1797695100000,
  "expiresAt": 1797695700000
}
```

### Persistent / Large Remote Share (KV Metadata + R2 Blob)

Metadata key: `share:<id>` (in KV or D1):

```json
{
  "id": "sh_9kF2mP7xQ4vL8nR1",
  "version": 1,
  "contentKey": "blobs/2026/12/sh_9kF2mP7xQ4vL8nR1.bin",
  "contentEncoding": "deflate-raw",
  "encrypted": true,
  "byteLength": 18432,
  "sha256": "e3b0c442...",
  "readOnly": true,
  "revokeTokenHash": "sha256(<random-256-bit-token>)",
  "ownerId": null,
  "createdAt": 1797695100000,
  "expiresAt": 1798300000000,
  "revokedAt": null,
  "assetKeys": []
}
```

---

## 5. API Surface

| Method & Path | Purpose | Security & Responses |
| :--- | :--- | :--- |
| `POST /v1/drops` | Create temporary 6-char drop | Requires Turnstile token + rate limit (`5/min`, `30/day`) + ≤100 KB body.<br>**201**: `{ code: "ABC-DEF", expiresAt, burnAfterRead }`. |
| `GET /v1/drops/:code` | Fetch (and optionally burn) drop | Normalizes code, checks 15-min failed-lookup lockout.<br>**200**: `{ version, encoding, payload, expiresAt, burned }`.<br>**404**: uniform error for missing, expired, or burned. |
| `POST /v1/shares` | Create large / persistent share | Stores compressed (or AES-256-GCM encrypted) blob in R2.<br>**201**: `{ id, expiresAt, revokeToken, shareHash: "#share=r1.<id>" }`. |
| `GET /v1/shares/:id` | Fetch remote share | CDN `max-age=60`, `nosniff`, `default-src 'none'`.<br>**200**: `{ id, version, encrypted, encoding, payload, expiresAt }`.<br>**404**: uniform error for missing, expired, or revoked. |
| `DELETE /v1/shares/:id` | Revoke remote share | `Authorization: Bearer <revokeToken>`. Deletes R2 blob, marks metadata revoked, purges edge cache.<br>**204 No Content**. |

---

## 6. Deployment & Migration Plan

- **Zero breaking changes to IndexedDB**: `DB_VERSION = 3` (`files`, `snapshots`, `settings`, `images`) and `FILE_RECORD_VERSION = 1` remain unchanged for Task 2 and Short-Code Drops.
- **Optional future IDB v4**: Only needed when adding a local "My Shared Links" revocation history (`shares` object store: `{ id, fileId, url, revokeToken, expiresAt, createdAt }`) inside `onupgradeneeded`.
- **Feature-flagged client hook**: `scripts/share.js` exports `SHARE_API_URL = ""` and `isRemoteShareConfigured()`. When empty, the client stays strictly zero-backend (`#share=v1` + QR). When set, the Share modal enables **"Get short code"** (and later remote `r1` shares for >8 KB / revocable docs).
- **Rollout phases**:
  1. **Phase 1 (Task 2 — current branch)**: `#share=v1` URL-embedded share + QR preview + Mermaid hardening + read-only overlay.
  2. **Phase 2 (Short-Code Drop MVP)**: Single Cloudflare Worker + KV namespace + Turnstile widget (free tier: 100k req/day, 100k KV reads/day, 1k KV writes/day).
  3. **Phase 3 (Remote Shares)**: Add R2 bucket for >100 KB / image attachments, client-side AES-256-GCM E2EE (`#share=r1.<id>.<key>`), and optional IDB v4 revocation history.

---

## 7. Cost & Complexity Trade-Offs

| Option | Monthly Cost (Low–Med) | Complexity | Recommendation |
| :--- | :--- | :--- | :--- |
| URL-embedded (`#share=v1`) + QR | $0 | Zero infra | **Ship first (Task 2)** — instant universal clipboard with zero backend. |
| Cloudflare Workers + KV (Short-Code Drop) | $0 free tier (1k KV writes/day, 100k reads/day) | Low (~200 LOC Worker) | **Best MVP backend** — frictionless `XXX-XXX` cross-device drops. |
| Cloudflare Workers + KV + R2 (`r1` shares) | $0 free tier (10 GB R2, zero egress) / ~$5/mo paid | Medium | Add when users need >100 KB, embedded images, or revocation. |
| Self-hosted VPS + DB | $5–$10/mo | High (patching, TLS, WAF) | Only if strict private hosting / data residency is required. |
