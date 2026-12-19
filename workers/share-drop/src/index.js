/**
 * Markdown Studio — Short-Code Drop Worker (Cloudflare Workers + KV)
 * Zero-dependency ES module implementing temporary, burn-after-reading
 * 6-character Crockford Base32 drops with strict CORS, Turnstile,
 * pre-buffer payload caps, and per-IP rate limiting.
 */

export const DROP_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTVWXYZ23456789";
export const DROP_CODE_LENGTH = 6;
export const MAX_BODY_BYTES = 100 * 1024;
export const DEFAULT_TTL_SECONDS = 600;
export const MIN_TTL_SECONDS = 60;
export const MAX_TTL_SECONDS = 1800;

export const POST_LIMIT_PER_MIN = 5;
export const POST_LIMIT_PER_DAY = 30;
export const GET_FAIL_LIMIT_PER_MIN = 5;
export const GET_LOCKOUT_SECONDS = 900;

const CODE_REGEX = new RegExp(`^[${DROP_CODE_ALPHABET}]{${DROP_CODE_LENGTH}}$`);
const BASE64URL_REGEX = /^[A-Za-z0-9_-]+$/;
const DEFAULT_ALLOWED_ORIGINS = "https://itsma3il.github.io";
const LOCALHOST_ORIGIN_REGEX = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const BASE64_CHUNK_SIZE = 8192;
const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder("utf-8", { fatal: true });

export const UNIFORM_NOT_FOUND_BODY = Object.freeze({
  error: "Drop not found or expired.",
});

export function normalizeCode(input) {
  return String(input || "")
    .toUpperCase()
    .replace(/[\s-]+/g, "");
}

export function isValidCode(input) {
  return CODE_REGEX.test(normalizeCode(input));
}

export function formatCode(input) {
  const clean = normalizeCode(input);
  if (clean.length <= 3) return clean;
  return `${clean.slice(0, 3)}-${clean.slice(3, DROP_CODE_LENGTH)}`;
}

function bytesToBase64Url(bytes) {
  const input = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const chunks = [];
  for (let offset = 0; offset < input.length; offset += BASE64_CHUNK_SIZE) {
    const slice = input.subarray(offset, offset + BASE64_CHUNK_SIZE);
    let binary = "";
    for (let i = 0; i < slice.length; i++) {
      binary += String.fromCharCode(slice[i]);
    }
    chunks.push(binary);
  }
  return btoa(chunks.join(""))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function randomCodeString() {
  const alphabetLen = DROP_CODE_ALPHABET.length;
  const maxUnbiased = Math.floor(256 / alphabetLen) * alphabetLen;
  const out = [];
  const buf = new Uint8Array(16);
  while (out.length < DROP_CODE_LENGTH) {
    crypto.getRandomValues(buf);
    for (let i = 0; i < buf.length && out.length < DROP_CODE_LENGTH; i++) {
      const value = buf[i];
      if (value < maxUnbiased) {
        out.push(DROP_CODE_ALPHABET[value % alphabetLen]);
      }
    }
  }
  return out.join("");
}

export async function generateDropCode(kv, maxAttempts = 8) {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const candidate = randomCodeString();
    const existing = await kv.get(`drop:${candidate}`);
    if (existing == null) return candidate;
  }
  throw new Error("Could not allocate a unique drop code.");
}

export function resolveCorsOrigin(origin, env = {}) {
  const rawOrigin = String(origin || "").trim();
  if (!rawOrigin) return { allowed: true, origin: "" };

  const allowedList = String(env.ALLOWED_ORIGINS || DEFAULT_ALLOWED_ORIGINS)
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);

  if (allowedList.includes(rawOrigin)) {
    return { allowed: true, origin: rawOrigin };
  }

  if (env.ALLOW_LOCALHOST === "true" && LOCALHOST_ORIGIN_REGEX.test(rawOrigin)) {
    return { allowed: true, origin: rawOrigin };
  }

  return { allowed: false, origin: "" };
}

function buildSecurityHeaders(corsOrigin, extra = {}) {
  const headers = {
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'",
    "Cache-Control": "no-store",
    Vary: "Origin",
    ...extra,
  };
  if (corsOrigin) {
    headers["Access-Control-Allow-Origin"] = corsOrigin;
    headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
    headers["Access-Control-Allow-Headers"] =
      "Content-Type, X-Drop-TTL, X-Drop-Burn, X-Drop-Codec, X-Turnstile-Token";
    headers["Access-Control-Max-Age"] = "600";
  }
  return headers;
}

function jsonResponse(body, status, corsOrigin, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: buildSecurityHeaders(corsOrigin, {
      "Content-Type": "application/json; charset=utf-8",
      ...extraHeaders,
    }),
  });
}

function concatChunks(chunks, total) {
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

async function readLimitedBody(request, maxBytes = MAX_BODY_BYTES) {
  const clHeader = request.headers.get("Content-Length");
  if (clHeader != null) {
    const parsedLength = Number(clHeader);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      return { tooLarge: true, bytes: null };
    }
  }

  if (!request.body) {
    return { tooLarge: false, bytes: new Uint8Array(0) };
  }

  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
      total += chunk.byteLength;
      if (total > maxBytes) {
        await reader.cancel("Payload exceeds size limit").catch(() => {});
        return { tooLarge: true, bytes: null };
      }
      chunks.push(chunk);
    }
  } finally {
    reader.releaseLock();
  }

  return { tooLarge: false, bytes: concatChunks(chunks, total) };
}

function getClientIp(request) {
  const cfIp = request.headers.get("CF-Connecting-IP");
  if (cfIp) return cfIp.trim();
  const forwarded = request.headers.get("X-Forwarded-For");
  if (forwarded) return forwarded.split(",")[0].trim();
  return "unknown";
}

async function hashIp(ip, salt = "") {
  const data = TEXT_ENCODER.encode(`${salt}:${ip}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return bytesToBase64Url(new Uint8Array(digest)).slice(0, 22);
}

async function readJsonRecord(kv, key) {
  try {
    const record = await kv.get(key, { type: "json" });
    return record && typeof record === "object" ? record : null;
  } catch {
    return null;
  }
}

async function verifyTurnstile(token, ip, env, fetchImpl) {
  if (env.TURNSTILE_BYPASS === "true") {
    return { ok: true };
  }
  const secret = String(env.TURNSTILE_SECRET_KEY || "").trim();
  const cleanToken = String(token || "").trim();
  if (!secret || !cleanToken) {
    return { ok: false };
  }
  try {
    const form = new URLSearchParams();
    form.set("secret", secret);
    form.set("response", cleanToken);
    if (ip && ip !== "unknown") form.set("remoteip", ip);
    const resp = await fetchImpl(TURNSTILE_VERIFY_URL, {
      method: "POST",
      body: form,
    });
    if (!resp.ok) return { ok: false };
    const data = await resp.json();
    return { ok: Boolean(data?.success) };
  } catch {
    return { ok: false };
  }
}

function clampTtl(value) {
  const parsed = Number.parseInt(String(value ?? DEFAULT_TTL_SECONDS), 10);
  if (!Number.isFinite(parsed)) return DEFAULT_TTL_SECONDS;
  return Math.min(MAX_TTL_SECONDS, Math.max(MIN_TTL_SECONDS, parsed));
}

async function handleCreateDrop(request, env, corsOrigin, now, fetchImpl) {
  // Reject declared oversized bodies before spending any KV operations.
  const clHeader = request.headers.get("Content-Length");
  if (clHeader != null) {
    const parsedLength = Number(clHeader);
    if (Number.isFinite(parsedLength) && parsedLength > MAX_BODY_BYTES) {
      return jsonResponse(
        { error: "Payload exceeds the 100 KB limit." },
        413,
        corsOrigin,
      );
    }
  }

  const kv = env.DROPS_KV;
  const ip = getClientIp(request);
  const ipHash = await hashIp(ip, env.RATE_LIMIT_SALT || "");
  const minuteBucket = Math.floor(now / 60000);
  const dayBucket = Math.floor(now / 86400000);

  const rlKey = `rl:post:${ipHash}`;
  const rlState = (await readJsonRecord(kv, rlKey)) || {};
  const minCount = rlState.mBucket === minuteBucket ? Number(rlState.mCount || 0) : 0;
  const dayCount = rlState.dBucket === dayBucket ? Number(rlState.dCount || 0) : 0;

  if (minCount >= POST_LIMIT_PER_MIN) {
    return jsonResponse(
      { error: "Rate limit exceeded. Try again later." },
      429,
      corsOrigin,
      { "Retry-After": "60" },
    );
  }
  if (dayCount >= POST_LIMIT_PER_DAY) {
    return jsonResponse(
      { error: "Daily share limit reached. Try again tomorrow." },
      429,
      corsOrigin,
      { "Retry-After": "3600" },
    );
  }

  const bodyResult = await readLimitedBody(request, MAX_BODY_BYTES);
  if (bodyResult.tooLarge) {
    return jsonResponse(
      { error: "Payload exceeds the 100 KB limit." },
      413,
      corsOrigin,
    );
  }

  const contentType = String(request.headers.get("Content-Type") || "").toLowerCase();
  let payload = "";
  let codec = "v1";
  let ttlSeconds = DEFAULT_TTL_SECONDS;
  let burnAfterRead = true;
  let turnstileToken = request.headers.get("X-Turnstile-Token") || "";

  if (contentType.includes("application/octet-stream")) {
    if (!bodyResult.bytes.length) {
      return jsonResponse({ error: "Empty payload." }, 400, corsOrigin);
    }
    payload = bytesToBase64Url(bodyResult.bytes);
    const headerCodec = String(request.headers.get("X-Drop-Codec") || "").trim();
    codec = headerCodec === "v1u" ? "v1u" : "v1";
    ttlSeconds = clampTtl(request.headers.get("X-Drop-TTL"));
    burnAfterRead = request.headers.get("X-Drop-Burn") !== "false";
  } else {
    let parsed;
    try {
      const text = TEXT_DECODER.decode(bodyResult.bytes);
      parsed = JSON.parse(text);
    } catch {
      return jsonResponse({ error: "Invalid JSON body." }, 400, corsOrigin);
    }
    if (!parsed || typeof parsed !== "object") {
      return jsonResponse({ error: "Invalid request payload." }, 400, corsOrigin);
    }
    payload = typeof parsed.payload === "string" ? parsed.payload.trim() : "";
    codec = parsed.codec === "v1u" ? "v1u" : parsed.codec === "v1" || parsed.codec == null ? "v1" : "";
    ttlSeconds = clampTtl(parsed.ttlSeconds);
    burnAfterRead = parsed.burnAfterRead !== false;
    if (typeof parsed.turnstileToken === "string" && parsed.turnstileToken.trim()) {
      turnstileToken = parsed.turnstileToken.trim();
    }
  }

  if (!payload || !BASE64URL_REGEX.test(payload) || !codec) {
    return jsonResponse({ error: "Invalid compressed payload." }, 400, corsOrigin);
  }

  await kv.put(
    rlKey,
    JSON.stringify({
      mBucket: minuteBucket,
      mCount: minCount + 1,
      dBucket: dayBucket,
      dCount: dayCount + 1,
    }),
    { expirationTtl: 90000 },
  );

  const verification = await verifyTurnstile(turnstileToken, ip, env, fetchImpl);
  if (!verification.ok) {
    return jsonResponse(
      { error: "Human verification failed." },
      403,
      corsOrigin,
    );
  }

  const code = await generateDropCode(kv);
  const expiresAt = now + ttlSeconds * 1000;
  const record = {
    version: 1,
    codec,
    payload,
    burnAfterRead,
    createdAt: now,
    expiresAt,
  };

  await kv.put(`drop:${code}`, JSON.stringify(record), {
    expirationTtl: ttlSeconds,
  });

  return jsonResponse(
    {
      code,
      formattedCode: formatCode(code),
      expiresAt,
      ttlSeconds,
      burnAfterRead,
    },
    201,
    corsOrigin,
  );
}

async function recordFailedLookup(kv, rlKey, rlState, minuteBucket, now) {
  const currentFails = rlState?.mBucket === minuteBucket ? Number(rlState.fails || 0) : 0;
  const nextFails = currentFails + 1;
  const lockNow = nextFails >= GET_FAIL_LIMIT_PER_MIN;
  await kv.put(
    rlKey,
    JSON.stringify({
      mBucket: minuteBucket,
      fails: nextFails,
      lockedUntil: lockNow ? now + GET_LOCKOUT_SECONDS * 1000 : 0,
    }),
    { expirationTtl: lockNow ? GET_LOCKOUT_SECONDS : 120 },
  );
}

async function handleGetDrop(request, rawCodeParam, env, corsOrigin, now) {
  const kv = env.DROPS_KV;
  const ip = getClientIp(request);
  const ipHash = await hashIp(ip, env.RATE_LIMIT_SALT || "");
  const rlKey = `rl:get:${ipHash}`;
  const rlState = (await readJsonRecord(kv, rlKey)) || {};

  if (Number(rlState.lockedUntil || 0) > now) {
    return jsonResponse(
      { error: "Too many failed lookups. Please wait 15 minutes." },
      429,
      corsOrigin,
      { "Retry-After": String(GET_LOCKOUT_SECONDS) },
    );
  }

  const minuteBucket = Math.floor(now / 60000);
  let decodedParam;
  try {
    decodedParam = decodeURIComponent(rawCodeParam);
  } catch {
    await recordFailedLookup(kv, rlKey, rlState, minuteBucket, now);
    return jsonResponse(UNIFORM_NOT_FOUND_BODY, 404, corsOrigin);
  }

  const code = normalizeCode(decodedParam);
  if (!isValidCode(code)) {
    await recordFailedLookup(kv, rlKey, rlState, minuteBucket, now);
    return jsonResponse(UNIFORM_NOT_FOUND_BODY, 404, corsOrigin);
  }

  const record = await kv.get(`drop:${code}`, { type: "json" });
  if (!record || typeof record !== "object" || now > Number(record.expiresAt || 0)) {
    await recordFailedLookup(kv, rlKey, rlState, minuteBucket, now);
    return jsonResponse(UNIFORM_NOT_FOUND_BODY, 404, corsOrigin);
  }

  const burned = Boolean(record.burnAfterRead);
  if (burned) {
    await kv.delete(`drop:${code}`);
  }

  return jsonResponse(
    {
      version: record.version || 1,
      codec: record.codec || "v1",
      payload: record.payload,
      expiresAt: record.expiresAt,
      burned,
    },
    200,
    corsOrigin,
  );
}

export async function handleRequest(request, env = {}, options = {}) {
  const now = typeof options.now === "number" ? options.now : Date.now();
  const fetchImpl = options.fetchImpl || fetch;
  const cors = resolveCorsOrigin(request.headers.get("Origin"), env);

  if (!cors.allowed) {
    return jsonResponse({ error: "Origin not allowed." }, 403, "");
  }

  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: buildSecurityHeaders(cors.origin),
    });
  }

  if (!env.DROPS_KV) {
    return jsonResponse({ error: "Storage binding not configured." }, 500, cors.origin);
  }

  const url = new URL(request.url);
  if (request.method === "POST" && url.pathname === "/v1/drops") {
    return handleCreateDrop(request, env, cors.origin, now, fetchImpl);
  }

  const getMatch = url.pathname.match(/^\/v1\/drops\/([^/]+)$/);
  if (request.method === "GET" && getMatch) {
    return handleGetDrop(request, getMatch[1], env, cors.origin, now);
  }

  return jsonResponse({ error: "Not found." }, 404, cors.origin);
}

export default {
  fetch(request, env) {
    return handleRequest(request, env);
  },
};
