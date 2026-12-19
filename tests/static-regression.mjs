import { readFile } from "node:fs/promises";
import { strict as assert } from "node:assert";

import {
  SHARE_API_URL,
  SHARE_QR_MAX_URL_LENGTH,
  SHARE_WARN_URL_LENGTH,
  SHARE_MAX_URL_LENGTH,
  SHARE_MAX_DECOMPRESSED_BYTES,
  isRemoteShareConfigured,
  prepareMarkdownForShare,
  buildShareUrl,
  decodeShareHash,
  buildQrSvgDataUrl,
} from "../scripts/share.js";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

const [script, editor, index, manifest, cmEntry, pkg, mermaidRenderer, storage, style, constants, aiSkill, shareModule, shareArch] = await Promise.all([
  read("scripts/script.js"),
  read("scripts/editor.js"),
  read("index.html"),
  read("scripts/site.webmanifest"),
  read("scripts/vendor/cm-bundle-entry.js"),
  read("package.json"),
  read("scripts/preview/mermaid-renderer.js"),
  read("scripts/storage.js"),
  read("assets/style.css"),
  read("scripts/constants.js"),
  read("docs/AI_MARKDOWN_STUDIO_SKILL.md"),
  read("scripts/share.js"),
  read("docs/SHARE_ARCHITECTURE.md"),
]);

assert.match(script, /renderer\.code = function \(tokenOrCode/, "Marked code renderer supports token and positional APIs");
assert.match(script, /renderer\.heading = function \(tokenOrText/, "Marked heading renderer supports token and positional APIs");
assert.match(script, /renderer\.link = function \(tokenOrHref/, "Marked link renderer supports token and positional APIs");
assert.match(script, /function jumpToCorrespondingBlock/, "Sync scroll jump helper exists");
assert.match(script, /createMermaidRenderer/, "Preview Mermaid rendering is extracted from main script");
assert.match(script, /const previewSegments = computed/, "Preview is split into stable keyed segments");
assert.match(script, /latexCat\.value = "greek"/, "LaTeX builder starts on a valid category");
assert.doesNotMatch(script, /ADD_TAGS:\s*\["iframe"\]/, "DOMPurify does not allow raw iframes");
assert.doesNotMatch(script, /\bconfirm\(/, "Native confirm dialogs are not used");
assert.doesNotMatch(script, /\bprompt\(/, "Native prompt dialogs are not used");
assert.match(script, /normalizeFileForStorage/, "Files are normalized before persistence");
assert.match(script, /FILE_RECORD_VERSION/, "File records carry an app-level schema version");
assert.match(script, /function htmlToMarkdown/, "Paste-as-Markdown converter exists");
assert.match(script, /function onEditorPaste/, "Editor paste handler exists");
assert.match(script, /function renderTemplateVariables/, "Template variables render automatically");
assert.match(script, /source\.replace\(/, "Template variable parser replaces source tokens");
assert.match(script, /isodate/, "Template variable parser supports ISO date values");
assert.match(script, /buildTemplateVariableMap/, "Template variable values are centralized");
assert.match(script, /themeMode = ref\("system"\)/, "Theme mode defaults to system");
assert.match(script, /prefers-color-scheme: dark/, "System theme follows browser color preference");
assert.match(script, /function setThemeMode/, "Theme mode setter exists");
assert.match(script, /hasSeenGuide/, "First-run guide display is tracked");
assert.match(script, /viewMode.*setSetting\("viewMode"/s, "View mode layout is persisted");
assert.match(script, /editorWidth.*setSettingDebounced\("editorWidth"/s, "Split width layout is persisted");
assert.match(script, /function notebookToMarkdown/, "Jupyter notebook importer exists");
assert.match(script, /function renderNotebookOutput/, "Jupyter notebook outputs are converted");
assert.match(script, /previewCodeFontScale/, "Preview code font scaling is persisted");
assert.match(script, /previewLatexFontScale/, "Preview LaTeX font scaling is persisted");
assert.match(script, /previewTextWrap/, "Preview text wrapping is configurable");
assert.match(script, /previewCodeWrap/, "Preview code wrapping is configurable");
assert.match(script, /function extractQcmBlocks/, "QCM parser exists");
assert.match(script, /function renderQcmRichText/, "QCM content supports safe rich text and LaTeX");
assert.match(script, /QCMKATEXINLINE/, "QCM renderer preserves inline LaTeX placeholders");
assert.match(script, /function enhanceQcmWidgets/, "QCM preview widgets are interactive");
assert.match(script, /function getQcmExportScript/, "QCM exported HTML remains interactive");
assert.match(script, /const qcmQuestions = computed/, "QCM questions are exposed as structured data");
assert.match(script, /function exportQcmJson/, "QCM JSON export exists");
assert.match(script, /function exportQcmAnswerSheet/, "QCM printable answer sheet export exists");
assert.match(script, /addEventListener\("change", \(\) => updateQcmWidget/, "QCM checks trigger from answer selection");
assert.match(script, /function parseMarkdownTableBlock/, "Markdown table parser exists");
assert.match(script, /function serializeMarkdownTable/, "Markdown table serializer exists");
assert.match(script, /function openTableEditor/, "Preview table editor opens source-backed tables");
assert.match(script, /wrap\.dataset\.tableIndex/, "Preview table editor uses table-only source indexes");
assert.match(script, /function renderPreviewErrorHtml/, "Preview render error boundary exists");
assert.match(script, /previewBlockStyles/, "Per-block preview styles are persisted with file style");
assert.match(script, /function openBlockStyleEditor/, "Preview block style editor can open from toolbar");
assert.match(script, /function applyPreviewBlockStyle/, "Preview block style overrides are applied during post-processing");
assert.match(script, /function sanitizeSvgHtml/, "Mermaid viewer sanitizes SVG snapshots");
assert.match(script, /ADD_TAGS:\s*\["foreignObject"\]/, "Mermaid viewer preserves HTML label containers");
assert.match(script, /function openMermaidViewer/, "Mermaid fullscreen viewer can open from preview toolbar");
assert.match(script, /function setMermaidViewerZoom/, "Mermaid viewer exposes zoom controls");
assert.match(script, /function beginMermaidViewerPan/, "Mermaid viewer supports drag panning");
assert.match(script, /function downloadMermaidSvg/, "Mermaid viewer can export SVG");
assert.match(script, /function downloadMermaidPng/, "Mermaid viewer can export PNG");
assert.match(script, /const posterPanels = computed/, "Research poster builder derives panels from Markdown");
assert.match(script, /const posterSections = computed/, "Research poster builder exposes assignable sections");
assert.match(script, /posterCanvasStyle/, "Research poster builder exposes printable canvas sizing");
assert.match(script, /function setPosterSlot/, "Research poster builder supports manual slot assignment");
assert.match(script, /function dropPosterSection/, "Research poster builder supports drag/drop slot assignment");
assert.match(script, /function openPosterBuilder/, "Research poster builder can open from export flow");
assert.match(script, /function printPoster/, "Research poster builder supports print export");
assert.match(script, /poster-print-page-style/, "Research poster print export injects page size CSS");
assert.match(script, /function embedExportImages/, "HTML exports can embed image library data");
assert.match(script, /<img\\b\[\^>\]\*>/, "HTML image embedding preserves surrounding markup");
assert.match(script, /function getExportMetadata/, "Exports include template metadata");
assert.match(script, /markdown-studio-metadata/, "HTML exports include metadata script");
assert.match(script, /function createZipBlob/, "Export-all ZIP writer exists");
assert.match(script, /function exportAllZip/, "Workspace ZIP export action exists");
assert.match(script, /getAllImages/, "Image library loads from a dedicated IDB store");
assert.match(script, /replaceAllImages/, "Image library persists outside settings");
assert.match(script, /userTemplates/, "User template persistence is wired");
assert.match(editor, /setValue\(text, options = \{\}\)/, "Editor adapter supports silent setValue options");
assert.match(editor, /onPaste/, "Editor adapter forwards paste events");
assert.match(index, /v-for="f in filteredFiles"/, "Sidebar uses filtered file list");
assert.match(index, /onFileDragStart/, "File sidebar supports drag reorder");
assert.match(index, /sync-indicator-preview/, "Scroll sync preview indicator exists");
assert.match(index, /v-for="segment in previewSegments"/, "Preview renders keyed segments instead of one v-html blob");
assert.match(index, /appDialog\.open/, "App-native dialog markup exists");
assert.match(index, /workspaceFileInput/, "Workspace restore file input exists");
assert.match(index, /backupWorkspace/, "Workspace backup action is exposed in the UI");
assert.match(index, /\.ipynb/, "Notebook files are accepted by the upload control");
assert.match(index, /showTableEditor/, "Table editor modal is exposed in the UI");
assert.match(index, /tableEditor\.headers/, "Table editor supports header editing");
assert.match(index, /tableEditor\.rows/, "Table editor supports row editing");
assert.match(index, /showBlockStyleEditor/, "Block style editor modal is exposed in the UI");
assert.match(index, /blockStyleEditor\.backgroundMode/, "Block style editor supports background mode");
assert.match(index, /showMermaidViewer/, "Mermaid fullscreen viewer modal is exposed in the UI");
assert.match(index, /mermaidViewerZoomLabel/, "Mermaid fullscreen viewer shows zoom state");
assert.match(index, /downloadMermaidPng/, "Mermaid fullscreen viewer exposes PNG download");
assert.match(index, /exportAllZip/, "Workspace ZIP export is exposed in the UI");
assert.match(index, /showTutorial/, "User guide modal is exposed in the UI");
assert.match(index, /tutorialSections/, "User guide content is rendered from structured data");
assert.match(index, /Markdown Studio Guide/, "User guide has a visible title");
assert.match(index, /v-model="themeMode"/, "Theme mode selector is exposed in the UI");
assert.match(index, /previewCodeWrap=!previewCodeWrap/, "Preview toolbar exposes code-wrap toggle");
assert.match(index, /hasQcmQuestions/, "QCM export cards are shown only when useful");
assert.match(index, /exportQcmAnswerSheet/, "QCM answer sheet export is exposed in the UI");
assert.match(index, /showPosterBuilder/, "Research poster builder modal is exposed in the UI");
assert.match(index, /posterPreviewRef/, "Research poster builder preview has a render target");
assert.match(index, /openPosterBuilder/, "Research poster export card is exposed in the UI");
assert.match(index, /poster-slot-row/, "Research poster builder exposes layout slots");
assert.match(index, /beginPosterSectionDrag/, "Research poster sections can be dragged into slots");
assert.match(cmEntry, /from '@codemirror\/search'/, "CodeMirror search exports are bundled");
assert.match(pkg, /"@codemirror\/search"/, "CodeMirror search dependency is declared");
assert.match(manifest, /\.\.\/assets\/images\/android-chrome-192x192\.png/, "Manifest icon path is relative to manifest file");
assert.match(mermaidRenderer, /const cache = new Map/, "Mermaid renderer caches rendered diagrams");
assert.match(mermaidRenderer, /pending = new Map/, "Mermaid renderer de-duplicates pending renders");
assert.match(mermaidRenderer, /hasRenderedOutput/, "Mermaid renderer skips unchanged rendered blocks");
assert.match(storage, /_autosaveQueue/, "Autosave writes are serialized through a queue");
assert.match(storage, /_latestAutosaveByFile/, "Autosave skips stale queued saves by file");
assert.match(storage, /exportWorkspaceData/, "Workspace backup export API exists");
assert.match(storage, /importWorkspaceData/, "Workspace restore import API exists");
assert.match(storage, /DB_VERSION = 3/, "IndexedDB schema includes the images store migration");
assert.match(storage, /createObjectStore\('images'/, "Images use a dedicated IndexedDB store");
assert.match(style, /\.nb-output/, "Notebook output styles exist");
assert.match(style, /\.nb-cell-label/, "Notebook cell labels are styled");
assert.match(style, /--code-white-space/, "Code block wrap style variable exists");
assert.match(style, /--latex-font-size/, "LaTeX size style variable exists");
assert.match(style, /\.qcm-widget/, "QCM widget styles exist");
assert.match(style, /\.qcm-widget\.is-pending/, "QCM multi-answer pending state is styled");
assert.match(style, /\.qcm-choice\.is-selected/, "QCM selected choices are styled");
assert.match(style, /\.qcm-choice input\[data-correct\]/, "QCM native radio/checkbox controls are custom styled");
assert.match(style, /appearance:\s*none/, "QCM controls override native browser appearance");
assert.match(style, /\.poster-builder-modal/, "Research poster builder modal is styled");
assert.match(style, /\.tutorial-modal/, "User guide modal is styled");
assert.match(style, /\.tutorial-grid/, "User guide section grid is styled");
assert.match(style, /body\.document-printing \.modal-overlay/, "Document PDF print hides modals");
assert.match(style, /\.tb-mode-sel/, "Theme mode selector is styled");
assert.match(style, /\.poster-theme-academic-blue/, "Research poster themes are styled");
assert.match(style, /poster-printing/, "Research poster print mode is styled");
assert.match(constants, /qcm-practice/, "QCM practice template exists");
assert.match(constants, /qcm-exam/, "QCM exam template exists");
assert.match(constants, /notebook-report/, "Notebook report template exists");
assert.match(constants, /research-poster/, "Research poster template exists");
assert.match(constants, /algorithm-revision/, "Algorithm revision template exists");
assert.match(constants, /product-spec/, "Product specification template exists");
assert.match(constants, /ai-skill-prompt/, "AI skill prompt template exists");
assert.match(constants, /{{date}}/, "Default content documents template variables");
assert.match(constants, /{{title}}/, "Default content documents title variable");
assert.match(aiSkill, /Markdown Studio Document Generator Skill/, "AI Markdown Studio skill file exists");
assert.match(aiSkill, /QCM Exercise Syntax/, "AI skill documents QCM syntax");
assert.match(aiSkill, /Research Poster/, "AI skill documents poster-ready structure");
assert.match(script, /autosaveStatus\.value = "saving"/, "Autosave exposes an active saving state");
assert.match(script, /checkStorageQuota/, "Storage quota warning helper exists");
assert.match(script, /navigator\.storage\?\.estimate/, "Storage quota warning uses browser storage estimates");
assert.match(script, /persistFileOrder/, "File order persistence exists");
assert.match(script, /getEditorSyncPosition/, "Scroll sync uses ratio-aware editor positioning");
assert.match(script, /showSyncIndicator/, "Scroll sync visual indicator is wired");

// Share by link static assertions
assert.match(shareModule, /export const SHARE_API_URL/, "Share module exposes optional SHARE_API_URL hook");
assert.match(shareModule, /SHARE_QR_MAX_URL_LENGTH/, "Share module defines QR threshold");
assert.match(shareModule, /SHARE_WARN_URL_LENGTH/, "Share module defines warning threshold");
assert.match(shareModule, /SHARE_MAX_URL_LENGTH/, "Share module defines hard URL limit");
assert.match(shareModule, /SHARE_MAX_DECOMPRESSED_BYTES/, "Share module defines decompression-bomb limit");
assert.match(script, /from "\.\/share\.js"/, "Main script imports share module");
assert.match(script, /function loadSharedFromHash/, "Shared hash loader exists");
assert.match(script, /function importSharedDoc/, "Shared document import action exists");
assert.match(script, /function openShareModal/, "Share modal opener exists");
assert.match(script, /hashchange/, "Main script listens for hashchange events");
assert.match(script, /readOnly:\s*true/, "Shared preview runs in read-only mode");
assert.match(mermaidRenderer, /securityLevel:\s*"strict"/, "Mermaid runs in strict security mode");
assert.match(mermaidRenderer, /sanitizeMermaidSvg/, "Mermaid SVG output is sanitized before injection");
assert.match(index, /qrcode-generator/, "QR code generator library is loaded");
assert.match(index, /name="referrer"\s+content="no-referrer"/, "Referrer policy protects URL privacy");
assert.match(index, /openShareModal/, "Share button/card is exposed in the UI");
assert.match(index, /showShareModal/, "Share modal is exposed in the UI");
assert.match(index, /sharedDoc\.active/, "Shared read-only overlay is exposed in the UI");
assert.match(index, /importSharedDoc/, "Import to workspace button exists in shared overlay");
assert.match(index, /copySharedMarkdown/, "Copy Markdown button exists in shared overlay");
assert.match(index, /downloadSharedMarkdown/, "Download .md button exists in shared overlay");
assert.match(index, /dismissSharedDoc/, "Open my workspace button exists in shared overlay");
assert.match(style, /\.shared-overlay/, "Shared overlay is styled");
assert.match(style, /\.share-size-bar/, "Share size meter bar is styled");
assert.match(style, /\.share-qr-card/, "Share QR code card is styled");
assert.match(shareArch, /Short-Code Drop/, "Task 3 architecture documents Short-Code Drop");
assert.match(shareArch, /Crockford Base32/, "Task 3 architecture specifies Crockford Base32 codes");
assert.match(shareArch, /Turnstile/, "Task 3 architecture specifies Cloudflare Turnstile");
assert.match(shareArch, /Cloudflare Workers \+ KV/, "Task 3 architecture specifies Cloudflare Workers + KV");

// Share by link behavioral unit tests
assert.equal(SHARE_API_URL, "", "SHARE_API_URL defaults to empty string for zero-backend mode");
assert.equal(isRemoteShareConfigured(), false, "Remote share is disabled by default");
assert.equal(isRemoteShareConfigured("https://share.example.workers.dev"), true, "Remote share activates when URL is configured");
assert.equal(SHARE_WARN_URL_LENGTH, 8000, "Warning threshold is 8 KB");
assert.equal(SHARE_MAX_URL_LENGTH, 32000, "Hard URL limit is 32 KB");
assert.equal(SHARE_QR_MAX_URL_LENGTH, 2048, "QR threshold is ~2 KB");
assert.equal(SHARE_MAX_DECOMPRESSED_BYTES, 512 * 1024, "Decompression safety cap is 512 KB");

const baseTestUrl = "https://itsma3il.github.io/markdown-studio/";
const richMarkdown = [
  "# Notes 🚀 مرحبا 你好",
  "",
  "Inline math $E = mc^2$ and block:",
  "",
  "$$\\int_0^1 x^2 dx = \\frac{1}{3}$$",
  "",
  "```mermaid",
  "graph LR",
  "  A[Phone] --> B[Laptop]",
  "```",
  "",
  "?? What is 2+2?",
  "- [x] 4",
  "- [ ] 5",
  "?! Basic arithmetic.",
].join("\n");

const built = await buildShareUrl(
  { name: "study-notes.md", renderTheme: "technical", content: richMarkdown },
  baseTestUrl,
);
assert.equal(built.ok, true, "Rich markdown share URL builds cleanly");
assert.equal(built.codec, "v1", "Uses deflate-raw v1 codec when CompressionStream exists");
assert.equal(built.qrEligible, true, "Short note is eligible for QR code");
const decoded = await decodeShareHash(built.hash, { validThemes: ["default", "technical", "research"] });
assert.equal(decoded?.ok, true, "Deflate v1 round-trip decodes cleanly");
assert.equal(decoded.doc.name, "study-notes.md", "Filename round-trips");
assert.equal(decoded.doc.renderTheme, "technical", "Render theme round-trips");
assert.equal(decoded.doc.content, richMarkdown, "Unicode/emoji/math/mermaid/QCM content round-trips losslessly");

const plainBuilt = await buildShareUrl(
  { name: "plain.md", renderTheme: "unknown-theme", content: "Hello world 🌍" },
  baseTestUrl,
  { forceUncompressed: true },
);
assert.equal(plainBuilt.codec, "v1u", "Uncompressed fallback uses v1u codec");
const plainDecoded = await decodeShareHash(plainBuilt.hash, { validThemes: ["default", "technical"] });
assert.equal(plainDecoded?.ok, true, "v1u fallback decodes cleanly");
assert.equal(plainDecoded.doc.content, "Hello world 🌍", "v1u content round-trips");
assert.equal(plainDecoded.doc.renderTheme, "default", "Invalid themes safely fall back to default");

const imageDoc = [
  "![pic](images/foo.png)",
  "![inline](data:image/png;base64,AAA)",
  '<img src="data:image/png;base64,AAA" alt="Plot">',
  "![ext](https://example.com/a.png)",
  "```md",
  "![example](images/keep-in-code.png)",
  "```",
].join("\n");
const preparedImages = prepareMarkdownForShare(imageDoc);
assert.equal(preparedImages.strippedCount, 3, "Strips local markdown, data-URI markdown, and inline HTML data-URI images");
assert.match(preparedImages.markdown, /\*\[Image omitted from shared link: pic\]\*/, "Replaces local image with placeholder");
assert.match(preparedImages.markdown, /\*\[Image omitted from shared link: inline\]\*/, "Replaces inline data-URI image with placeholder");
assert.match(preparedImages.markdown, /\*\[Image omitted from shared link: Plot\]\*/, "Replaces HTML img tag with placeholder");
assert.match(preparedImages.markdown, /!\[ext\]\(https:\/\/example\.com\/a\.png\)/, "Keeps external https image untouched");
assert.match(preparedImages.markdown, /!\[example\]\(images\/keep-in-code\.png\)/, "Keeps image syntax inside fenced code blocks untouched");

// Oversized URL rejection
let pseudoRandom = 123456789;
const noiseChars = [];
for (let i = 0; i < 60000; i++) {
  pseudoRandom = (pseudoRandom * 1664525 + 1013904223) >>> 0;
  noiseChars.push(String.fromCharCode(33 + (pseudoRandom % 90)));
}
const oversized = await buildShareUrl({ name: "huge.md", content: noiseChars.join("") }, baseTestUrl);
assert.equal(oversized.ok, false, "Oversized document is rejected");
assert.equal(oversized.reason, "too-large", "Oversized document reports too-large reason");

// Corrupt / unsupported / remote hashes
assert.equal(await decodeShareHash(""), null, "Empty hash returns null");
assert.equal(await decodeShareHash("#other-anchor"), null, "Non-share hash returns null");
const malformed = await decodeShareHash("#share=v1.!!!");
assert.equal(malformed.ok, false, "Malformed base64 hash fails cleanly");
const futureVer = await decodeShareHash("#share=v9.abc");
assert.equal(futureVer.ok, false, "Unknown version hash fails cleanly");
assert.equal(futureVer.code, "UNSUPPORTED_VERSION", "Unknown version reports UNSUPPORTED_VERSION");
const remoteHash = await decodeShareHash("#share=r1.abc123");
assert.equal(remoteHash.ok, false, "Remote r1 hash fails cleanly when unconfigured");
assert.equal(remoteHash.code, "REMOTE_UNCONFIGURED", "Remote r1 hash reports REMOTE_UNCONFIGURED");

// Decompression bomb protection (600 KB repetitive string compresses way under 32 KB)
const bomb = await buildShareUrl({ name: "bomb.md", content: "A".repeat(600 * 1024) }, baseTestUrl);
assert.equal(bomb.ok, true, "Repetitive 600 KB text compresses below 32 KB URL cap");
const bombDecoded = await decodeShareHash(bomb.hash);
assert.equal(bombDecoded.ok, false, "Decompression bomb is rejected");
assert.equal(bombDecoded.code, "DECOMPRESSED_TOO_LARGE", "Decompression bomb reports DECOMPRESSED_TOO_LARGE");

// QR SVG builder
const mockQrFactory = () => ({
  addData() {},
  make() {},
  getModuleCount: () => 2,
  isDark: (r, c) => (r + c) % 2 === 0,
});
const qrUrl = buildQrSvgDataUrl("https://itsma3il.github.io/markdown-studio/#share=v1.abc", mockQrFactory);
assert.ok(qrUrl.startsWith("data:image/svg+xml;charset=utf-8,"), "QR builder outputs SVG data URL");
assert.match(decodeURIComponent(qrUrl), /<svg[\s\S]*<path d="M/, "QR SVG includes svg and path elements");
assert.equal(buildQrSvgDataUrl("x".repeat(SHARE_QR_MAX_URL_LENGTH + 1), mockQrFactory), "", "QR builder skips URLs over QR threshold");

console.log("Static regression checks passed.");
