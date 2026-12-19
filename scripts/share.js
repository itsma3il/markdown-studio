/**
 * Markdown Studio — share.js
 * Pure, dependency-free URL-embedded sharing codec (Task 2) with optional
 * remote share API hook reserved for Task 3 (Workers + KV/R2).
 *
 * No DOM or Vue coupling so this module can be imported directly in Node tests.
 */

export const SHARE_API_URL = "https://drop.mousdik.me";
export const SHARE_TURNSTILE_SITE_KEY = "0x4AAAAAAG34MEa5o00YtHHI";

export const SHARE_HASH_PREFIX = "#share=";
export const SHARE_CODEC_DEFLATE = "v1";
export const SHARE_CODEC_PLAIN = "v1u";
export const SHARE_PAYLOAD_VERSION = 1;

export const SHARE_QR_MAX_URL_LENGTH = 2048;
export const SHARE_WARN_URL_LENGTH = 8000;
export const SHARE_MAX_URL_LENGTH = 32000;
export const SHARE_MAX_DECOMPRESSED_BYTES = 512 * 1024;

export const DROP_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTVWXYZ23456789";
export const DROP_CODE_LENGTH = 6;
export const DROP_MAX_PAYLOAD_BYTES = 100 * 1024;
export const DROP_DEFAULT_TTL_SECONDS = 600;

const DROP_CODE_REGEX = new RegExp(`^[${DROP_CODE_ALPHABET}]{${DROP_CODE_LENGTH}}$`);
const DROP_CODE_FILTER_REGEX = new RegExp(`[^${DROP_CODE_ALPHABET}]`, "g");

const MAX_SHARED_NAME_LENGTH = 120;
const BASE64_CHUNK_SIZE = 8192;
const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder("utf-8", { fatal: true });

export function isRemoteShareConfigured(apiUrl = SHARE_API_URL) {
  return Boolean(String(apiUrl || "").trim());
}

export function normalizeDropCode(input) {
  return String(input || "")
    .toUpperCase()
    .replace(/[\s-]+/g, "");
}

export function sanitizeDropCodeInput(input) {
  return normalizeDropCode(input)
    .replace(DROP_CODE_FILTER_REGEX, "")
    .slice(0, DROP_CODE_LENGTH);
}

export function isValidDropCode(input) {
  return DROP_CODE_REGEX.test(normalizeDropCode(input));
}

export function formatDropCode(input) {
  const clean = sanitizeDropCodeInput(input);
  if (clean.length <= 3) return clean;
  return `${clean.slice(0, 3)}-${clean.slice(3)}`;
}

function cleanImageAlt(alt) {
  return String(alt || "")
    .replace(/[\[\]*\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim() || "Image";
}

function extractMarkdownImageUrl(rawTarget) {
  const trimmed = String(rawTarget || "").trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("<")) {
    const end = trimmed.indexOf(">");
    if (end > 1) return trimmed.slice(1, end).trim();
  }
  const match = trimmed.match(/^(\S+)/);
  return match ? match[1] : "";
}

function isExternalHttpUrl(url) {
  return /^https?:\/\//i.test(String(url || "").trim());
}

function classifyNonExternalImage(url) {
  return /^data:/i.test(String(url || "").trim()) ? "data-uri" : "local";
}

function extractHtmlAttr(tag, attrName) {
  const pattern = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i");
  const match = String(tag || "").match(pattern);
  if (!match) return "";
  return match[1] ?? match[2] ?? match[3] ?? "";
}

/**
 * Replaces local workspace image refs (`images/...`, relative paths) and inline
 * `data:image/...` URIs with readable placeholders in the shared copy only.
 * Leaves external `http(s)://` images and fenced code blocks untouched.
 */
export function prepareMarkdownForShare(markdown) {
  const source = String(markdown || "");
  const lines = source.split("\n");
  const strippedImages = [];
  let inFence = false;
  let fenceChar = "";
  let fenceLength = 0;

  const processedLines = lines.map((line) => {
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!inFence) {
        inFence = true;
        fenceChar = marker[0];
        fenceLength = marker.length;
      } else if (marker[0] === fenceChar && marker.length >= fenceLength) {
        const trailing = line.slice(fenceMatch[0].length);
        if (/^\s*$/.test(trailing)) {
          inFence = false;
          fenceChar = "";
          fenceLength = 0;
        }
      }
      return line;
    }

    if (inFence) return line;

    let next = line.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (match, alt, rawTarget) => {
      const url = extractMarkdownImageUrl(rawTarget);
      if (isExternalHttpUrl(url)) return match;
      const altText = cleanImageAlt(alt);
      strippedImages.push({
        alt: altText,
        kind: classifyNonExternalImage(url),
        source: "markdown",
      });
      return `*[Image omitted from shared link: ${altText}]*`;
    });

    next = next.replace(/<img\b[^>]*>/gi, (tag) => {
      const src = extractHtmlAttr(tag, "src");
      if (!src || isExternalHttpUrl(src)) return tag;
      const altText = cleanImageAlt(extractHtmlAttr(tag, "alt"));
      strippedImages.push({
        alt: altText,
        kind: classifyNonExternalImage(src),
        source: "html",
      });
      return `*[Image omitted from shared link: ${altText}]*`;
    });

    return next;
  });

  return {
    markdown: processedLines.join("\n"),
    strippedCount: strippedImages.length,
    strippedImages,
  };
}

export function bytesToBase64Url(bytes) {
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

export function base64UrlToBytes(str) {
  const input = String(str || "");
  if (!input || !/^[A-Za-z0-9_-]+$/.test(input)) {
    const err = new Error("Invalid base64url characters.");
    err.code = "INVALID_BASE64";
    throw err;
  }
  const rem = input.length % 4;
  if (rem === 1) {
    const err = new Error("Truncated base64url payload.");
    err.code = "INVALID_BASE64";
    throw err;
  }
  const pad = rem === 0 ? "" : "=".repeat(4 - rem);
  const base64 = input.replace(/-/g, "+").replace(/_/g, "/") + pad;
  let binary;
  try {
    binary = atob(base64);
  } catch {
    const err = new Error("Could not decode base64url payload.");
    err.code = "INVALID_BASE64";
    throw err;
  }
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function concatUint8Arrays(chunks, totalLength) {
  const out = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

export async function compressBytes(bytes) {
  if (typeof CompressionStream !== "function") {
    const err = new Error("CompressionStream is not supported in this environment.");
    err.code = "COMPRESSION_UNSUPPORTED";
    throw err;
  }
  const input = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const stream = new CompressionStream("deflate-raw");
  const writer = stream.writable.getWriter();
  const writePromise = writer
    .write(input)
    .then(() => writer.close())
    .catch((err) => err);

  const reader = stream.readable.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  const writeErr = await writePromise;
  if (writeErr) throw writeErr;
  return concatUint8Arrays(chunks, total);
}

export async function decompressBytes(bytes, maxBytes = SHARE_MAX_DECOMPRESSED_BYTES) {
  if (typeof DecompressionStream !== "function") {
    const err = new Error("DecompressionStream is not supported in this environment.");
    err.code = "DECOMPRESSION_UNSUPPORTED";
    throw err;
  }
  const input = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const stream = new DecompressionStream("deflate-raw");
  const writer = stream.writable.getWriter();
  const writePromise = writer
    .write(input)
    .then(() => writer.close())
    .catch((err) => err);

  const reader = stream.readable.getReader();
  const chunks = [];
  let total = 0;
  let abortedForSize = false;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        abortedForSize = true;
        await reader.cancel("Decompressed payload exceeded limit").catch(() => {});
        const err = new Error(`Shared document exceeds the ${Math.round(maxBytes / 1024)} KB safety limit.`);
        err.code = "DECOMPRESSED_TOO_LARGE";
        throw err;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const writeErr = await writePromise;
  if (writeErr && !abortedForSize) throw writeErr;
  return concatUint8Arrays(chunks, total);
}

export async function encodeSharePayload(
  { name = "", renderTheme = "default", content = "" } = {},
  options = {},
) {
  const cleanName = String(name || "").trim();
  const cleanTheme = String(renderTheme || "").trim();
  const envelope = { v: SHARE_PAYLOAD_VERSION };
  if (cleanName && cleanName !== "untitled.md") {
    envelope.n = cleanName.slice(0, MAX_SHARED_NAME_LENGTH);
  }
  if (cleanTheme && cleanTheme !== "default") {
    envelope.t = cleanTheme;
  }
  envelope.c = String(content ?? "");

  const utf8Bytes = TEXT_ENCODER.encode(JSON.stringify(envelope));

  let payloadBytes = utf8Bytes;
  let codec = SHARE_CODEC_PLAIN;

  if (!options.forceUncompressed && typeof CompressionStream === "function") {
    payloadBytes = await compressBytes(utf8Bytes);
    codec = SHARE_CODEC_DEFLATE;
  }

  const encoded = bytesToBase64Url(payloadBytes);
  return {
    codec,
    encoded,
    hash: `${SHARE_HASH_PREFIX}${codec}.${encoded}`,
    rawBytes: utf8Bytes.length,
    compressedBytes: payloadBytes.length,
    encodedLength: encoded.length,
  };
}

export async function buildShareUrl(
  { name = "", renderTheme = "default", content = "" } = {},
  baseUrl = "",
  options = {},
) {
  const prepared = options.skipImageSanitize
    ? { markdown: String(content ?? ""), strippedCount: 0, strippedImages: [] }
    : prepareMarkdownForShare(content);

  const encoded = await encodeSharePayload(
    { name, renderTheme, content: prepared.markdown },
    options,
  );

  const cleanBase = String(baseUrl || "").split("#")[0];
  const url = cleanBase + encoded.hash;
  const maxUrlLength = options.maxUrlLength ?? SHARE_MAX_URL_LENGTH;
  const warnUrlLength = options.warnUrlLength ?? SHARE_WARN_URL_LENGTH;
  const qrMaxUrlLength = options.qrMaxUrlLength ?? SHARE_QR_MAX_URL_LENGTH;
  const withinLimit = url.length <= maxUrlLength;

  return {
    ok: withinLimit,
    reason: withinLimit ? null : "too-large",
    url,
    hash: encoded.hash,
    urlLength: url.length,
    maxUrlLength,
    warnUrlLength,
    qrMaxUrlLength,
    warnLarge: withinLimit && url.length > warnUrlLength,
    qrEligible: withinLimit && url.length <= qrMaxUrlLength,
    codec: encoded.codec,
    rawBytes: encoded.rawBytes,
    compressedBytes: encoded.compressedBytes,
    strippedImagesCount: prepared.strippedCount,
  };
}

export function parseShareHash(hashString) {
  const raw = String(hashString || "");
  if (!raw) return null;
  const normalized = raw.startsWith("#") ? raw.slice(1) : raw;
  if (!normalized.startsWith("share=")) return null;

  const body = normalized.slice("share=".length);
  const dotIndex = body.indexOf(".");
  if (dotIndex <= 0 || dotIndex === body.length - 1) {
    return {
      error: "INVALID_FORMAT",
      message: "This share link is malformed or truncated.",
    };
  }

  const codec = body.slice(0, dotIndex);
  const payload = body.slice(dotIndex + 1);
  if (!codec || !payload) {
    return {
      error: "INVALID_FORMAT",
      message: "This share link is malformed or truncated.",
    };
  }

  return { codec, payload };
}

function sanitizeSharedTheme(theme, validThemes) {
  const candidate = String(theme || "").trim();
  if (!candidate) return "default";
  if (validThemes instanceof Set) {
    return validThemes.has(candidate) ? candidate : "default";
  }
  if (Array.isArray(validThemes)) {
    return validThemes.includes(candidate) ? candidate : "default";
  }
  return candidate;
}

export async function decodeSharePayload(codec, encodedPayload, options = {}) {
  if (codec === "r1") {
    return {
      ok: false,
      code: "REMOTE_UNCONFIGURED",
      message: "This link points to a remote share that requires a configured share server.",
    };
  }

  if (codec !== SHARE_CODEC_DEFLATE && codec !== SHARE_CODEC_PLAIN) {
    return {
      ok: false,
      code: "UNSUPPORTED_VERSION",
      message: "This share link was created with a newer version of Markdown Studio.",
    };
  }

  try {
    const rawBytes = base64UrlToBytes(encodedPayload);
    let jsonBytes = rawBytes;

    if (codec === SHARE_CODEC_DEFLATE) {
      if (typeof DecompressionStream !== "function") {
        return {
          ok: false,
          code: "DECOMPRESSION_UNSUPPORTED",
          message: "Your browser does not support opening compressed share links.",
        };
      }
      const maxBytes = options.maxDecompressedBytes ?? SHARE_MAX_DECOMPRESSED_BYTES;
      jsonBytes = await decompressBytes(rawBytes, maxBytes);
    } else if (rawBytes.length > (options.maxDecompressedBytes ?? SHARE_MAX_DECOMPRESSED_BYTES)) {
      return {
        ok: false,
        code: "DECOMPRESSED_TOO_LARGE",
        message: "Shared document exceeds the safety size limit.",
      };
    }

    const text = TEXT_DECODER.decode(jsonBytes);
    const data = JSON.parse(text);

    if (!data || typeof data !== "object" || data.v !== SHARE_PAYLOAD_VERSION || typeof data.c !== "string") {
      return {
        ok: false,
        code: "INVALID_PAYLOAD",
        message: "This share link contains an invalid document payload.",
      };
    }

    const rawName = typeof data.n === "string" ? data.n.trim() : "";
    const name = (rawName || "shared-note.md").slice(0, MAX_SHARED_NAME_LENGTH);
    const renderTheme = sanitizeSharedTheme(data.t, options.validThemes);

    return {
      ok: true,
      doc: {
        version: SHARE_PAYLOAD_VERSION,
        name,
        renderTheme,
        content: data.c,
      },
    };
  } catch (err) {
    if (err?.code === "DECOMPRESSED_TOO_LARGE") {
      return {
        ok: false,
        code: "DECOMPRESSED_TOO_LARGE",
        message: err.message,
      };
    }
    return {
      ok: false,
      code: "INVALID_PAYLOAD",
      message: "This share link is invalid or truncated.",
    };
  }
}

export async function decodeShareHash(hashString, options = {}) {
  const parsed = parseShareHash(hashString);
  if (!parsed) return null;
  if (parsed.error) {
    return {
      ok: false,
      code: parsed.error,
      message: parsed.message,
    };
  }
  return decodeSharePayload(parsed.codec, parsed.payload, options);
}

function normalizeApiBaseUrl(apiUrl) {
  return String(apiUrl || "").trim().replace(/\/+$/, "");
}

export async function createShortCodeDrop(
  { name = "", renderTheme = "default", content = "" } = {},
  options = {},
) {
  const apiUrl = normalizeApiBaseUrl(options.apiUrl ?? SHARE_API_URL);
  if (!isRemoteShareConfigured(apiUrl)) {
    return {
      ok: false,
      code: "NOT_CONFIGURED",
      fallbackToLink: true,
      message: "Short-code server is not configured.",
    };
  }

  const fetchImpl = options.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    return {
      ok: false,
      code: "FETCH_UNAVAILABLE",
      fallbackToLink: true,
      message: "Network requests are unavailable in this environment.",
    };
  }

  try {
    const prepared = options.skipImageSanitize
      ? { markdown: String(content ?? ""), strippedCount: 0, strippedImages: [] }
      : prepareMarkdownForShare(content);

    const encoded = await encodeSharePayload(
      { name, renderTheme, content: prepared.markdown },
      options,
    );

    const bodyJson = JSON.stringify({
      payload: encoded.encoded,
      codec: encoded.codec,
      ttlSeconds: options.ttlSeconds ?? DROP_DEFAULT_TTL_SECONDS,
      burnAfterRead: options.burnAfterRead !== false,
      turnstileToken: options.turnstileToken || "",
    });

    const bodyBytes = TEXT_ENCODER.encode(bodyJson).length;
    if (bodyBytes > DROP_MAX_PAYLOAD_BYTES) {
      return {
        ok: false,
        code: "PAYLOAD_TOO_LARGE",
        fallbackToLink: true,
        message: "Document exceeds the 100 KB short-code limit.",
      };
    }

    const resp = await fetchImpl(`${apiUrl}/v1/drops`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: bodyJson,
    });

    let data = null;
    try {
      data = await resp.json();
    } catch {
      data = null;
    }

    if (!resp.ok) {
      const code =
        resp.status === 429
          ? "RATE_LIMITED"
          : resp.status === 413
            ? "PAYLOAD_TOO_LARGE"
            : resp.status === 403
              ? "FORBIDDEN"
              : "SERVER_ERROR";
      return {
        ok: false,
        code,
        fallbackToLink: true,
        message: data?.error || `Short-code server returned ${resp.status}.`,
      };
    }

    return {
      ok: true,
      code: data.code,
      formattedCode: data.formattedCode || formatDropCode(data.code),
      expiresAt: data.expiresAt,
      ttlSeconds: data.ttlSeconds ?? DROP_DEFAULT_TTL_SECONDS,
      burnAfterRead: Boolean(data.burnAfterRead),
      strippedImagesCount: prepared.strippedCount,
    };
  } catch (err) {
    return {
      ok: false,
      code: "NETWORK_ERROR",
      fallbackToLink: true,
      message: err?.message || "Could not reach the short-code server.",
    };
  }
}

export async function fetchShortCodeDrop(codeInput, options = {}) {
  const code = normalizeDropCode(codeInput);
  if (!isValidDropCode(code)) {
    return {
      ok: false,
      code: "INVALID_CODE",
      message: "Enter a valid 6-character code.",
    };
  }

  const apiUrl = normalizeApiBaseUrl(options.apiUrl ?? SHARE_API_URL);
  if (!isRemoteShareConfigured(apiUrl)) {
    return {
      ok: false,
      code: "NOT_CONFIGURED",
      message: "Short-code server is not configured.",
    };
  }

  const fetchImpl = options.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    return {
      ok: false,
      code: "FETCH_UNAVAILABLE",
      message: "Network requests are unavailable in this environment.",
    };
  }

  try {
    const resp = await fetchImpl(`${apiUrl}/v1/drops/${encodeURIComponent(code)}`, {
      method: "GET",
    });

    let data = null;
    try {
      data = await resp.json();
    } catch {
      data = null;
    }

    if (resp.status === 404) {
      return {
        ok: false,
        code: "NOT_FOUND",
        message: "Drop not found or expired.",
      };
    }
    if (resp.status === 429) {
      return {
        ok: false,
        code: "RATE_LIMITED",
        message: data?.error || "Too many failed attempts. Please wait and try again.",
      };
    }
    if (!resp.ok || !data?.payload) {
      return {
        ok: false,
        code: "SERVER_ERROR",
        message: data?.error || "Could not open this short code.",
      };
    }

    const decoded = await decodeSharePayload(data.codec || "v1", data.payload, {
      validThemes: options.validThemes,
      maxDecompressedBytes: options.maxDecompressedBytes,
    });
    if (!decoded.ok) return decoded;

    return {
      ok: true,
      doc: decoded.doc,
      burned: Boolean(data.burned),
      expiresAt: data.expiresAt,
    };
  } catch (err) {
    return {
      ok: false,
      code: "NETWORK_ERROR",
      message: err?.message || "Could not reach the short-code server.",
    };
  }
}

export function buildQrSvgDataUrl(url, qrFactory = globalThis.qrcode) {
  if (!url || typeof qrFactory !== "function" || url.length > SHARE_QR_MAX_URL_LENGTH) {
    return "";
  }
  try {
    const qr = qrFactory(0, "L");
    qr.addData(url, "Byte");
    qr.make();
    const count = qr.getModuleCount();
    const margin = 4;
    const size = count + margin * 2;
    const paths = [];
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (qr.isDark(r, c)) {
          paths.push(`M${c + margin},${r + margin}h1v1h-1z`);
        }
      }
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#ffffff"/><path d="${paths.join("")}" fill="#000000"/></svg>`;
    return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  } catch {
    return "";
  }
}
