# Changelog

All notable changes to **Nassila** are documented here.

## [3.2.0] — 2026-12-31 · Tasnif Risk & Bibliography Fetch Overhaul

App version **3.2.0**. Ships deterministic **Tasnif Risk** signals (retractions, expressions of concern, corrections, confirm-before-apply preprint-to-published upgrades, citation currency / Price's Index, self-citation & venue concentration, and predatory-list freshness cadence) alongside a ground-up **Bibliography Fetch, PDF Extraction & Masdar Auto Overhaul** validated against real bilingual EN/AR manuscripts and a 30-check adversarial stress suite.

### Added

- **Deterministic Tasnif Risk Engine (`src/engine/tasnif/{retraction,preprint,citation-metrics,index}.ts`, `src/engine/predatory/cadence.ts`):**
  - **Retraction, Expression of Concern & Correction Signals:** Combines Crossref (`update-to`, `updated-by`, `relation`) and OpenAlex (`is_retracted`, `is_pulled` with `include_pulled=true`) notices, surfacing actionable chips with clickable OS-browser notice links and plain-language EN/AR hover explanations.
  - **Preprint → Published Upgrade (Confirm-Before-Apply):** Detects published journal counterparts for bioRxiv, medRxiv, arXiv, SSRN, Research Square, OSF, and PsyArXiv preprints with an explicit confirm bar (`Apply upgrade` / `Dismiss`) — never silently overwriting a citation.
  - **Citation Currency, Self-Citation & Venue Concentration (`citation-metrics.ts`, `sharh-lite.ts`):** Computes objective citation age stats (median age, `≤ 5y`, `≤ 10y`, `> 10y`, Hijri count isolated) with optional discipline profiles (`general`, `stem_clinical`, `humanities_legal`), optional `manuscriptAuthors` self-citation matching (family + given-initial + Arabic `Al-`/`ال` normalization, small-list guard `< 10`), and zero-config top-author / top-journal concentration advisories.
  - **Predatory List Freshness Cadence (`cadence.ts`, `PredatoryListSettings.tsx`):** Surfaces bundle/remote freshness (`fresh` ≤ 30d, `due` 31–90d, `stale` > 90d, `bundled_only`), age in days, last check date, and one-click refresh controls in Settings.
  - **Tasnif Risk UI & Settings (`TasnifRiskSettings.tsx`, `OutputPanel.tsx`, `SharhLitePanel.tsx`, `LoopSourcesTable.tsx`, `LoopAuditDetail.tsx`, `tasnif-ui.ts`):** Added the `Risk` filter pill, Risk & Currency strip, Settings controls, and full EN/AR localization (including 6-form Arabic CLDR plurals).
- **Europe PMC & arXiv Title Search Resolvers (`src/engine/resolver/{europepmc,arxiv}.ts`):**
  - Added free Europe PMC title/DOI search (returning `PMCID` + `DOI`) and arXiv title search for CS/ML preprints, plus `doi.org` CSL-JSON fallback (`resolveDoiOrgCslJson`) and first-class `'arxiv'` identifier support.

### Changed

- **Bibliography Fetch Waterfall & HTTP Resilience (`http.ts`, `tauri-api.ts`, `net_proxy.rs`, `src/engine/resolver/*`, `verify.ts`, `enhance.ts`):**
  - Flipped the search waterfall to **Crossref first** (`query.bibliographic` + polite-pool `mailto=` + publisher field) → **batched PubMed** (`esummary.fcgi` with unquoted & multi-word surname fallback) → **Europe PMC** → **arXiv** → **DataCite / ISBN** → **OpenAlex last-resort only** (guarded by a 10-minute 429 budget circuit breaker while keeping singleton `/works/doi:` and `/works/pmid:` active).
  - Hardened Rust `net_proxy.rs` and TS `http.ts` with streaming body-read timeouts, per-host polite rate pacing, `Retry-After` backoff (`DEFAULT_MAX_RETRIES = 3`), `%PDF-` magic-byte sniffing, and structured `FetchDiagnostic` status chips (`Rate-limited`, `Timed out`, `Offline`, `Blocked`, `Unindexed`).
  - Replaced ASCII-stripping title normalization with Unicode + Arabic orthography normalization (`hybridTitleSimilarity`) and Indic-digit folding, lifting Arabic non-DOI recall from `33.3%` to `100%` and eliminating false Arabic `doiTitleConflict` flags.
  - Added composite author + year + journal candidate ranking with erratum/preprint penalties, same-script author/journal mismatch guards, short-title containment guards, `report → article-journal` and `article-journal → book` reclassification, and L1-verified `DOI`/`container-title` backfill.
- **Streamlined Bibliography Studio UX (`AppHeader.tsx`, `SmartCitationInput.tsx`, `use-citation-engine.ts`):**
  - Removed duplicate `Import` buttons inside `SmartCitationInput` (single `Import` action in the header) and retired the redundant `More ▾` dropdown (replaced with a compact Clear icon when loaded; **Clean & Verify** executes the full pipeline automatically).
  - Added `AbortController` cancellation and eliminated concurrent verification storms during `Clean & Verify`.
- **License changed from MIT to MITNC-1.1 (`LicenseRef-MITNC-1.1`).** Nassila is now source-available under the MIT + No Capture License: MIT-style terms for everyone except Excluded Parties (AI labs that restrict public research or VIP-gate frontier models). Copies obtained under MIT keep their MIT rights.

### Fixed

- **Rust `maktab-cite` PDF Reference Extraction (`maktab-core/crates/maktab-cite/src/{topology,csl,lib}.rs`):**
  - Fixed shifted/merged numbered PDF bibliographies via FIFO `pending_nums` (`VecDeque<u32>`), `split_concatenated_entries()`, and Markdown URL line continuations.
  - Guarded title year-ranges (`1990–2021`) from masking actual publication years and preserved balanced-parenthesis DOIs (`10.1016/s0140-6736(11)61629-2`).
- **Masdar Auto & Audit Enrichment (`masdar-auto.ts`, `audit-runner.ts`):**
  - Added Europe PMC DOI→PMCID lookup with resilient OA PDF fallback when EBI `fullTextXML` returns HTTP 500, multi-location OpenAlex/Unpaywall OA PDF discovery, and `looksLikeBotOrPaywallStub` rejection of HTTP 200 publisher bot/JS stub pages.
  - Enriched missing canonical `DOI`, `container-title`, and `publisher` onto `finding.resolvedItem` during L1 audit matching so Sharh-lite venue concentration metrics work accurately on PDF manuscripts.
- **GitHub, Zenodo & Webpage Resolvers (`github.ts`, `zenodo.ts`, `webpage-metadata.ts`, `resolver/index.ts`):**
  - Routed GitHub/Zenodo URLs and Zenodo DOIs in `resolveIdentifier` with `10.5281/zenodo.<id>` DataCite fallback, stopped bare release tags (`v1.3.0`) and CI bots (`github-actions[bot]`) from overwriting repository titles/authors, and restricted `isDead: true` strictly to HTTP `404`/`410`.
- **Retraction Notice Links (`OutputPanel.tsx`, `tasnif-ui.ts`):** Fixed `Notice` links on retraction/correction chips so clicks open in the OS browser via `openExternalHref` rather than being swallowed by row `stopPropagation`.

## [3.1.1] — 2026-12-28 · RIS Export Page-Range Fix

App version **3.1.1**. Fixes RIS page-range and single-page export handling, plus adds the 60-second Nassila 3.1 feature showcase video.

### Fixed

- **RIS Export Page Ranges & Single-Page Records (`src/engine/formatter/ris-export.ts`, `tests/unit/ris-export.test.ts`, [#1](https://github.com/gsakkaf93/Nassila/issues/1), [PR #2](https://github.com/gsakkaf93/Nassila/pull/2)):**
  - Split only simple two-part ranges across `-`, `--` (BibTeX double-hyphen), `–`, and `—` when emitting `SP`/`EP`.
  - Keep single pages and compound page lists (e.g. `10-12, 16-18`, `11-12; 16`) intact in `SP` instead of truncating.
  - Fall back to CSL `page-first` when `page` is absent so standalone `SP` records survive RIS round-trip export.
  - Added regression and round-trip unit tests in `tests/unit/ris-export.test.ts`.

### Acknowledgements

- Special thanks to **[@AlanQiang0418](https://github.com/AlanQiang0418)** for reporting [#1](https://github.com/gsakkaf93/Nassila/issues/1) and contributing the tested fix!

## [3.1.0] — 2026-12-27 · Masdar Auto + Bibliography Redesign

App version **3.1.0**. Pairs **Masdar Auto** (zero-config OA cited-PDF ingest, configurable HTTPS library proxy prefixes, `maktab-ir` page provenance chips, and Zenodo/GitHub Resolve) with a redesigned one-click **Bibliography Studio**, plus two fixes reported in **3.0.3**: full Nib-Ouroboros desktop/favicon icon parity and zero-copy linking/scanning of existing local AI models & `llama-server` binaries.

### Added

- **Existing Local AI Linking & Folder Auto-Scan (`ai_runtime.rs`, `ManagedAiPanel.tsx`):**
  - Added **Scan existing folder…** and per-row **Locate file…** / **Change…** / **Unlink** controls so users who already have `llama-server.exe` (CUDA, Vulkan, or CPU) and `.gguf` weights (`*sanad*.gguf`, `embeddinggemma*.gguf`) can link them in place via `~/.nassila/ai-runtime/paths.json` with zero duplication.
  - Validates GGUF magic headers and minimum sizes, auto-detects `cuda`/`vulkan`/`cpu` from sibling DLLs (setting `--n-gpu-layers 99` for CUDA/Vulkan and `current_dir` for DLL resolution), queries the latest `ggml-org/llama.cpp` release automatically on startup (with offline fallback), labels the model row cleanly as **Sanad 7B**, and guarantees **Unlink** / **Remove** never deletes original user files outside `~/.nassila/ai-runtime/`.
- **Optimized Native Release Profile (`src-tauri/Cargo.toml`):**
  - Added unwind-safe LTO + symbol stripping (`lto = true`, `codegen-units = 1`, `opt-level = "s"`, `strip = true`, keeping `opt-level = 3` on `hayro`/`image`/`ndarray`/`maktab-ocr`/`maktab-pdf`) and trimmed unused `tokio` features — shrinking the NSIS installer to **~8.98 MiB** and portable `.exe` to **~26.8 MiB** (smaller than `3.0.0`).
- **Masdar Auto & Library Proxy Prefixes (`masdar-auto.ts`, `library-proxy.ts`, `oa-pdf-grounding.ts`, `SourceFetchSettings.tsx`):**
  - Added zero-config OA PDF waterfall: Europe PMC JATS → OpenAlex OA PDFs → arXiv direct PDFs → Unpaywall (when email set) → configurable HTTPS institutional proxy prefixes (max 5, strict SSRF check, no embedded login webview).
  - Detects HTTP `401`/`403` and SSO/login-wall HTML so login pages never feed into Sanad grounding; surfaces **Open via Library Proxy ↗** on closed/gated findings and caches extracted OA PDF text locally by SHA-256.
- **Page Provenance Chips (`maktab_bridge.rs`, `ir-adapter.ts`, `LoopEditorPane.tsx`, `SharhLitePanel.tsx`, `LoopVerdictUi.tsx`, `LoopSourcesTable.tsx`):**
  - Computes `PageProvenanceSummary` (digital vs. OCR pages, low-confidence page list, tier) in Rust and surfaces manuscript scan-coverage chips in the Loop footer and Sharh summary.
  - Threads `MS p. N` onto citation sites and shows `Source p. N` + extraction tier chips (`PDF text`, `OCR`, `JATS XML`, `HTML`, `Abstract`) in both the Sources Table and Evidence Inspector.
- **Zenodo + GitHub Resolve (`zenodo.ts`, `github.ts`, `raqim-resolve.ts`):**
  - Added first-class Zenodo record/DOI/search resolution (`10.5281/zenodo.*`, `zenodo.org/records/*`) and full GitHub repository/release/`CITATION.cff` resolution with `Dataset`, `Model card`, and `Software release` classification (confirm-before-apply).
- **Redesigned One-Click Bibliography Studio (`SmartCitationInput.tsx`, `StyleExportBar.tsx`, `RaqimWorkspace.tsx`, `OutputPanel.tsx`, `AppHeader.tsx`):**
  - Replaces the permanent 50/50 split with a **Single Smart Input** (auto-detecting DOIs/PMIDs/PMCIDs/arXiv/ISBNs/URLs, BibTeX/RIS/CSL-JSON, or plain text), expandable bulk paste, and workspace-wide drag-and-drop.
  - Adds a unified 1-click **Clean & Verify** pipeline (duplicates → autocorrect → missing DOIs → registry verify, preserving manual-only DOI↔title conflicts) and an always-visible **Style & Export Bar** with quick style chips, health filter pills, **Cards / Preview** toggle, and **Copy formatted**.

### Fixed

- **Desktop Icon & Favicon Parity (`scripts/rasterize-icon.mjs`, `src-tauri/nsis-hooks.nsh`, `src/renderer/index.html`, `AboutModal.tsx`):**
  - Re-encoded `src-tauri/icons/icon.ico` with uncompressed 32-bit BGRA DIB/BMP frames for `16–128 px` (PNG for `256 px`), wired `<link rel="icon">` in `src/renderer/index.html`, added NSIS `SHChangeNotify` post-install icon cache refresh, removed the legacy blue `build/nassila-icon.svg`, synced `build/icon.{png,ico}`, and added the Nib-Ouroboros mark to **About Nassila**.

## [3.0.3] — 2026-12-26 · Zero-Setup Local AI & In-App Updates

App version **3.0.3**. Makes local AI effortless for non-technical researchers with a Nassila-managed `llama.cpp` runtime (Dual-Process Split for Sanad 7B + EmbeddingGemma), adds Ed25519-signed in-app Windows updates for NSIS/MSI installs, and renders release notes in clean formatted Markdown inside **About Nassila**.

### Added

- **Managed Local AI Runtime (`src-tauri/src/ai_runtime.rs`, `ManagedAiPanel.tsx`):**
  - One-click resumable downloads into `~/.nassila/ai-runtime/` for pinned `llama.cpp` (`b13723` Vulkan GPU / CPU), bilingual **Sanad 7B (`DKL-5.6G`)**, and **EmbeddingGemma (`Q8_0`)** with live progress and cancel support.
  - **Dual-Process Split:** Runs EmbeddingGemma on CPU (~380 MB RAM, 0 MB VRAM) while Sanad 7B runs on your GPU (`~5.6 GB VRAM`) on auto-assigned ephemeral loopback ports — preventing port collisions and 8 GB GPU VRAM exhaustion.
  - **Crash-Safe Lifecycle:** Assigns managed child processes to a Windows Job Object (`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`) and stops them cleanly on exit so zero orphan `llama-server.exe` processes remain; automatically wakes installed managed servers during Manuscript audits.
- **In-App Signed Updates (`tauri-plugin-updater`, `updates.rs`, `AboutModal.tsx`):**
  - Detects NSIS vs. MSI vs. portable installs, verifies Ed25519-signed `latest.json` update packages, downloads with a live progress bar, installs passively, and restarts Nassila directly inside the app (portable builds retain a clear release-page fallback).
  - Added `scripts/generate-updater-manifest.mjs` to emit signed `latest.json` alongside NSIS/MSI release builds.
- **Zero-Dependency Markdown Renderer (`SimpleMarkdown.tsx`):**
  - Renders GitHub release notes cleanly inside **About Nassila** (headings, bold/italic, inline code, bullet/numbered lists, and allowlisted HTTPS links routed to the OS browser) with zero `dangerouslySetInnerHTML`.

### Fixed

- **About Modal Update Header Clipping (`AboutModal.tsx`):** Separated the `"Version vX.Y.Z is available."` heading from the scrollable release notes box and raised the release notes cap from `600` to `4000` characters.

## [3.0.2] — 2026-12-26 · Native Intelligence Wiring & Codebase Hardening

App version **3.0.2**. Completes native in-process wiring of vendored Rust **`maktab-cite`** and optional local **`maktab-embed`** (EmbeddingGemma-2) across the Tauri v2 desktop app, trims redundant TypeScript/Rust/i18n layers (`−8,064` raw LOC / `−12.1%`, zero new dependencies), and ships 6 verified accuracy fixes from a live 8-manuscript EN/AR re-audit.

### Added

- **Native Rust `maktab-cite` Pipeline End-to-End:** DOCX, PDF, and plain-text manuscript ingestion now flows through `maktab_cite::analyze_document` (`DocumentIr`), returning exact Rust-computed UTF-16 `citationUtf16Spans` and live `outline` headings without duplicating citation parsers in TypeScript (`src/engine/manuscript/ir-adapter.ts`).
- **Optional Local `maktab-embed` Integration (Loopback-Only):**
  - Added **Settings → Local Embedding Server** (`http://127.0.0.1:8090` default, loopback-only validation, graceful offline fallback) with EN/AR i18n and connection test.
  - Wired optional local EmbeddingGemma-2 (`Q8_0`) semantic heading classification (`maktab_classify_headings`), cross-script citation-to-bibliography resolution (`maktab_resolve_cross_script`), and session-cached hybrid dense+lexical excerpt retrieval (`maktab_retrieve_excerpts`) for L3 passage grounding.

### Changed

- **Codebase Simplification & Deduplication (Waves 1–3):**
  - Retired duplicated TypeScript citation parsers (`segments.ts`, `intext.ts`, `index.ts`), legacy Electron bridge shims, unused helper scripts, and `221` orphaned EN/AR i18n keys (`−8,064` raw LOC / `−5,302` production LOC, `−17.5%` under `src/`, `−22.1%` in locale JSON).
  - Consolidated shared HTTP/JSON fetch helpers, CSL metadata normalization, and Rust OCR/DOCX/PDF utilities while preserving full `sloplint --strict` compliance (`0` Floor / `0` Reflex / `0` Finish).

### Fixed

- **Sanad L3 Numeric Citation Key Matching (`grounding-llm.ts`):** Normalized `ref-N` / `chX-ref-N` bibliography keys in `filterClaimsForActiveBibKey` so claims citing `[27]` match their active bibliography row instead of being dropped.
- **L2 Metadata Verification & Vancouver Shorthand (`verify.ts`):** Prevented false missing-volume/missing-page warnings in `alignMetadata` while preserving DOI/PMID patch suggestions in `registryCheckOneItem`; normalized Vancouver short page ranges (`1404–12` → `1404-1412`), single-page spans (`X-X`), and `Volume ` prefixes.
- **Semantic Heading Re-Analysis (`maktab_bridge.rs`, `use-app-commands.ts`):** `maktab_classify_headings` now re-runs `analyze_document` whenever heading roles change and returns refreshed `bodyText`, `citationUtf16Spans`, and `outline`.
- **Arabic & Multi-Layout Citation Extraction (`maktab-cite`):**
  - Recognized Arabic `لائحة المصادر والمراجع` bibliography headers and numbered Arabic language subheadings (`1- المراجع باللغة العربية:`).
  - Skipped `TextBox` flowcharts (e.g., PRISMA boxes) inside reference sections and merged detached PDF `[N]` marker lines with their following reference block.
  - Suppressed front-matter author/affiliation `<sup>1</sup>` superscripts from false in-text citation extraction.

## [3.0.1] — 2026-12-26 · Native Stability & Audit Accuracy

App version **3.0.1**. Hardening and bug-fix release following real-world multi-manuscript EN/AR audits and interactive UI QA on **Nassila 3.0.0 Native** (`28` verified fixes across Rust/Tauri, `maktab-core` grounding/parsing, Editorial Studio UI, and Arabic RTL).

### Fixed

- **Security & Native Tauri Stability (`src-tauri/`):**
  - Closed an arbitrary file-existence / SHA-256 oracle in `maktab_load_source_artifact` (now requires `.pdf` + session allowlist or registered cache metadata).
  - Converted all 9 heavy extraction, OCR, and local embedding Rust IPC commands to `async` with `spawn_blocking` so WebView2 never freezes during scanned-PDF OCR.
  - Normalized `/v1` base URLs (preventing `/v1/v1/chat/completions` 404s), switched Sanad models to deterministic `temperature: 0.0`, and matched quantized Sanad GGUF names case-insensitively in `llm_chat`.
  - Added automatic one-time non-destructive migration of Nassila 2.x `%APPDATA%\Nassila` preferences, templates, provenance, and source PDF cache into `~/.nassila`.
  - Routed `target="_blank"` HTTPS links to the OS default browser instead of bare WebView2 popups, separated dev server origins into `devCsp`, and fixed double-counting in `maktab_cache_info`.
- **Manuscript Grounding & Citation Parsing (`src/engine/manuscript/`):**
  - Filtered author-affiliation `<sup>1</sup>` front-matter markers, standalone 4-digit years `(2023)`, parenthetical year ranges `(2022–2026)`, and place/label + year phrases (`in Taiz (2017)`, `Governorate (2024)`).
  - Added support for decimal subsection reference headers (`6.2 References`, skipping dot-leader TOC lines), Elsevier inline Markdown headers (`**References** [1]`) + single-line `[1] ... [2] ...` entries, and Arabic bibliography headers (`لائحة المصادر والمراجع`, `المصادر والمراجع`) without subheadings (`أولًا:`/`ثانيًا:`/`ثالثًا:`) overwriting the parent header.
  - Prevented `splitReferenceEntries` from gluing trailing references after a single skipped/wrapped number, prevented single-newline section headings (`المقدمة`) from merging into claims, and stopped `passage-window.ts` from splitting sentences on scientific abbreviations (`E. coli`, `Pseudomonas spp.`, `et al.`).
- **Editorial Studio UI, Menus & Arabic RTL (`src/renderer/`):**
  - Wired **Document Outline** clicks to focus, highlight, and scroll accurately to wrapped headings (LTR & RTL).
  - Fixed Tauri v2 Manuscript drag-and-drop via `arrayBuffer` bytes (replacing Electron-only `File.path`).
  - Portaled and viewport-clamped the `Sanad 7B` header popover with tested vs. untested status dot; wired `More → Duplicates` to open the filtered duplicates view with a toast; wired `References → Select Style` to open the Bibliography drawer; fixed `Export plain text (.txt)` (plus fallback formatter when no style is selected); defaulted `enhancedOcr: true`; persisted `selectedTemplateId`; tracked clean saved state in `sessionIsDirty()`; replaced no-op predatory update buttons with an offline-bundled notice.
  - Localized validation messages in Arabic (`validation-i18n.ts`), cleared stale `InputPanel` footer status on Undo/Clear, removed duplicate Manuscript word count, fixed `By Journal` debounce flash, scoped Bibliography `Clear all` to Bibliography only, and removed stale `Raqim`/`Masdar`/`pdf.js`/`Tesseract` UI copy.

## [3.0.0] — 2026-12-25 · Nassila Native

App version **3.0.0**. Migrates the Windows desktop app from Electron to **Tauri v2 + native in-process Rust `maktab-core`**, ships the **Editorial Studio** UI redesign, wires pure-Rust `hayro` + Apache-2.0 **Waraqa** OCR (with on-demand +171 MB Layout & Tables pack), and adds built-in **Check for Updates**. Release assets: `Nassila_3.0.0_x64-setup.exe` (`9.47 MiB`), `Nassila_3.0.0_x64_en-US.msi` (`13.81 MiB`), and `nassila-portable.exe` (`33.07 MiB`).

### Added

- **Native Tauri v2 Desktop Shell (`src-tauri/`):** Replaces Electron/Chromium with Rust commands (`reqwest` SSRF & DNS-rebinding-safe HTTP proxy, OS keyring secrets, dialog-gated canonical path allowlists, native EN/AR menus, dirty-close guard, OS notifications).
- **Vendored `maktab-core` In-Process (`maktab-core/crates/`):** Native Rust `maktab-ir`, `maktab-docx`, `maktab-cite`, `maktab-pdf` (with pure-Rust `hayro` rasterizer), `maktab-ocr` (Apache-2.0 Waraqa ONNX), and `maktab-embed` (optional local `Q8_0` EmbeddingGemma-2 HTTP commands).
- **Maktab OCR (Waraqa) Settings & On-Demand Downloads:** Settings → General now manages the ~25.8 MB **Base OCR pack** (`lines.onnx`, `v1-int8.onnx`, `english.onnx`) and the optional **on-demand +171 MB Layout & Tables pack** (`layout.onnx`, `tables.onnx`) with streaming download progress and one-click removal.
- **Editorial Studio UI Redesign:** Crisp Alabaster (light) / Deep Obsidian (dark) palette, 15 bundled offline `.woff2` fonts (IBM Plex Sans + Arabic, Paper Mono, Cascadia Code Arabic), collapsible sidebar with live Document Outline, Studio tabs (*Manuscript*, *Sources table*, *Visuals & tables*), `Ctrl+K` Command Palette, Focus Mode, and anti-slop `sloplint` gate (`0` Floor / `0` Reflex / `0` Finish).
- **Check for Updates:** Built-in GitHub Releases version check under **Help → Check for Updates…** and the **About** modal with allowlisted release-page launch.
- **Browser-Safe SHA-256 (`src/engine/crypto/sha256.ts`):** Synchronous FIPS 180-4 SHA-256 replaces `node:crypto` in `audit-runner.ts` and `audit-trail.ts` for full WebView2 manuscript audits.

### Removed

- **Electron & Legacy JS/WASM OCR Stack:** Removed `electron`, `electron-builder`, `electron-vite`, `mammoth`, `pdfjs-dist`, `@firecrawl/*`, `tesseract.js`, `ppu-paddle-ocr`, `onnxruntime-node`, `@napi-rs/canvas`, `canvas`, and the legacy Indra OCR UI/runtime (`279` npm packages pruned; `0` `.wasm` or `pdf.worker` assets in `dist-tauri/`).

## [2.2.0] — 2026-12-19 · Sanad Arabic

App version **2.2.0**. Ships bilingual English & Arabic L3 passage grounding powered by **`nassila-sanad-7b`** (**FT-7L / v131** on `inception42/Jais-3-7B`, published on Hugging Face), migrates the local LLM runner contract to **`llama.cpp` (`http://localhost:8080`)**, adds Jais `<ifm|think>` JSON repair and Path B grounding rubric parity (including Arabic-Indic numeral folding), and refines Arabic UI copy. Cut the Windows installer with `npm run build:win` when publishing the GitHub release.

### Added

- **Bilingual English & Arabic Sanad 7B (`nassila-sanad-7b`, FT-7L / v131):**
  - Wired `sanad7b: 'nassila-sanad-7b'` as the sole active Sanad tier (`sanad9b` retained as `@deprecated` for backwards config compatibility), supporting both English and Arabic full-text claim grounding.
  - Published five GGUF quantizations (`Q4_K_M`, `Q5_K_M`, `Q6_K`, `Q8_0`, `BF16`) on Hugging Face (`QinEmPeRoR93/nassila-sanad-7b`): **`Q6_K`** (~7.4 GB) is the recommended default, **`Q5_K_M`** (~6.5 GB) is the safe 8 GB VRAM tier, **`Q4_K_M`** (~5.6 GB) is a compact fallback with reduced Arabic precision, and **`Q3_K_M`** and lower are excluded.
- **`llama.cpp` local runner preset & automatic migration:**
  - Replaced legacy LM Studio and Ollama presets with **`llama.cpp`** (`http://localhost:8080`, requires build `>= b13432` for `k2-horizon` architecture support), alongside `vLLM`, `Cloud API`, and `Custom`.
  - Automatically migrates saved `lmstudio` / `ollama` presets and legacy `:1234` / `:11434` base URLs to `llamacpp` (`http://localhost:8080`) on load (`migrateLlmPresetId`, `migrateLegacyLlmBaseUrl`).
- **Jais-3 `<ifm|think>` trace stripping (`stripJaisThinkingTraces`):**
  - Strips Jais-3 thinking blocks (`<ifm|think*>` … `</ifm|think>` and orphan leading `</ifm|think>`) in `src/engine/manuscript/grounding-json-repair.ts` before JSON parsing, and sets `max_tokens: 2048` for `sanad7b` (and legacy `sanad9b`) in `src/main/ipc-llm.ts`.

### Changed

- **Path B grounding prompt & Arabic-Indic numeral parity:**
  - Updated `sanad-grounding-v1` (`src/engine/manuscript/grounding-llm.ts`) and golden prompt fixture with Path B rubric v2 rules (one independent clause per claim, clean handling of supported-plus-added compound passages, verbatim source quotes).
  - `hasContradictoryNumbers` folds Arabic-Indic (`٠–٩`) and Eastern Arabic-Indic (`۰–۹`) digits via `foldArabicIndicDigits` before citation stripping and numeric comparison so `[١]` is treated as a citation marker and `8` vs `٨` is not flagged as a conflict.
- **Arabic UI & Sanad setup polish:**
  - Audited and refined Arabic Sanad setup and local-model copy across `src/renderer/i18n/locales/{en,ar}/translation.json` (and removed 18 dead `sanadSetup` keys), aligning UI terminology with `docs/AR_I18N_GLOSSARY.md`.

## [2.1.2] — 2026-10-27 · Arabic localization & security hardening

App version **2.1.2**. Combines comprehensive Arabic UI copy audit, native CLDR 6-form pluralization, zero-dependency Windows ICO generation, Electron and PDF.js major version upgrades, and complete dependency vulnerability remediation (0 vulnerabilities). Cut the Windows installer with `npm run build:win` when publishing the GitHub release.

### Added

- **Full 6-form CLDR Arabic pluralization:**
  - Added native Arabic plural grammar forms (`zero`, `one`, `two`, `few`, `many`, `other`) for citation counts, detected issues, and verification tallies in `src/renderer/i18n/locales/ar/translation.json`.
  - Updated `tests/unit/i18n-key-parity.test.ts` to assert CLDR plural form compliance and 100% key parity with the English catalog.
- **Zero-dependency ICO rasterization:**
  - Implemented raw Device Independent Bitmap (DIB) stream encoding in `scripts/rasterize-icon.mjs` using `sharp`. The generated `resources/icon.ico` is bit-for-bit identical (361,102 bytes). Removed `to-ico` and eliminated 85 legacy transitive packages (including `jimp`, `request`, and obsolete image decoders).

### Fixed

- **Arabic translation & terminology audit:**
  - Audited and corrected Arabic UI translations across all views, eliminating English calques and transliterations in favor of scholarly terminology.
  - Standardized predatory journal terminology (`دوريات ومجلات وهمية / افتراسية / احتيالية`).
  - Aligned native menu strings (`src/main/menu-i18n.ts`) with Arabic platform conventions and RTL typographical layout.
- **PDF.js worker & resource lifecycle leaks:**
  - Wrapped loading tasks with `loadingTask.destroy()` in `finally` blocks across all 5 extraction and OCR call sites (`src/engine/manuscript/pdf-extract.ts`, `src/engine/papers/match.ts`, `src/main/maktab/indra-ocr.ts`, `src/main/maktab/arabic-paddle-ocr.ts`, `src/main/maktab/tesseract-ocr.ts`) and evaluation scripts (`scripts/probe-ocr-golden.mjs`, `scripts/eval-arabic-ocr.mjs`).
  - Prevents worker memory accumulation and dangling file locks during high-volume manuscript and folder-scan auditing.

### Security

- **Electron upgrade:** Upgraded `electron` to `^42.11.16` (`42.11.18`), resolving all 14 active Electron security advisories.
- **PDF.js upgrade:** Upgraded `pdfjs-dist` to `^6.2.108` (`6.4.299`), resolving known PDF parser vulnerabilities and adapting to the v6 worker destruction API.
- **0 dependency vulnerabilities:** Upgraded `sharp@^0.35.5`, pinned `onnxruntime-node@1.29.0`, and refreshed in-range transitive dependencies (`adm-zip@0.6.1`, `@xmldom/xmldom@0.8.15`, `postcss@8.5.32`, `vite@6.4.5`, `vitest@4.1.12`). Both `npm audit --omit=dev` and `npm audit` report 0 vulnerabilities.

### Changed

- **CI workflow:** Added `ONNXRUNTIME_NODE_INSTALL: skip` to `.github/workflows/ci.yml` to prevent Linux GPU package installation hangs.
- **Node runtime engines:** Updated `engines.node` in `package.json` to `>=22.13.0 || >=24`.

## [2.1.1] — 2026-10-23 · Arabic OCR fidelity

App version **2.1.1**. Arabic scan pages are read by Indra when its weights are installed, and by the packaged Paddle PP-OCRv5 adapter otherwise. This patch also fixes how Arabic text is read. Cut the Windows installer with `npm run build:win` when publishing the GitHub release.

### Added

- **Indra reads Arabic scans inside the app.** Settings → Local models → *Arabic OCR (Indra)* downloads eight weight files (~14 MB) to `userData/indra-ocr`. The app runs them with the ONNX Runtime it already ships. No Python. Once installed, Indra reads each Arabic OCR page first; PaddleOCR re-reads a page only when Indra throws or returns fewer than 40 characters. Without the download, Arabic scans stay on Paddle. The weights are a modified OpenRAIL-M license: they are **fetched, never bundled or redistributed** (see `resources/indra-ocr/README.md`). The TypeScript port matched the Python package on the 84 reference-valid pages (median CER 0.067, 76 wins vs Paddle where Python had 74).
- **Arabic OCR evaluation harness in-repo.** `npm run eval:ocr:arabic -- all --corpus <dir>` selects gold pages from clean Arabic text layers, rasterizes scan pages, runs PP-OCRv5 and the fetched Indra runtime on the same images, and writes a CER / 6-gram report. Operator setup: `npm run ocr:indra-fetch`. Harness guide: `scripts/eval-arabic-ocr/README.md`; evidence: `reports/arabic_ocr_real_holdout_20261023.md`.

### Fixed

- **Arabic OCR line order** — `logicalOrderArabicOcrText` reversed the whole page string. PP-OCR emits each line in visual order but the lines themselves top-to-bottom, so the whole-string reversal restored characters while flipping the order of lines. It now reverses per line; measured on real Arabic book pages against the PDF text layer (normalized CER): **0.037 per-line** vs 0.76 whole-string. Mixed AR/Latin line handling is unchanged.
- **Legacy-encoded Arabic text layers are now flagged.** A layer decoded through a pre-Unicode Arabic font has no cmap gaps and no `hasEncodingIssues` flag — every code maps, to the wrong character — so it used to reach citation parsing as mojibake. `arabicTextLooksMisEncoded` detects it from the share of rare Arabic letters (real books: 0.0000–0.0001 clean vs 0.0796 mis-encoded) and raises `ARABIC_MISENCODED_WARNING` + `needsReview`, which routes the document to OCR instead.
- **Arabic verbatim quotes survive edge punctuation and orthography.** `isVerbatimQuoteSubstring` strips boundary punctuation (`.` vs `،`) and folds tashkeel, tatweel, alef/ya/ta-marbuta, and Arabic-Indic digits, in lockstep with NassilaT `validate_dataset.py`. A supported Arabic quote is no longer demoted to `weak` for those differences alone.
- **Dropped brace between grounding claims is repaired.** A model that closes a rationale array and starts the next claim without the claim object's `}` is recovered by `fixMissingClaimObjectClose` instead of failing the parse.

### Changed

- **Maktab native tier: `@firecrawl/pdf-inspector` 1.17.0 → 1.25.2.** Text-only PDFs now go through `classifyPdf` → `processPdfAsync`, so they never load PDFium/ONNX/OCR models, and extraction no longer blocks the event loop. `processPdfWithOcr` runs only when a page is actually routed to OCR. The offline model directory (`resources/pdf-inspector/pp-ocrv6-small/`) is unchanged — upstream still pins PP-OCRv6 Small.
- **Structured text-layer signals replace the `في`/`يف` heuristic on the native path.** A `cmapGaps` unmapped-code ratio above 2%, or any page flagged `invisible_text_layer`, now raises an explicit warning plus `needsReview`; the old regex survives only for the pdf.js tier. Upstream 1.23–1.25 also fixes RTL visual-order reading, Arabic ligature reversal and broken subset ToUnicode maps — the defects behind most character-reversed Arabic imports.
- **Document info carried on native extractions** (`title`, `author`, `creator`, `creationDate`, …) for future Raqim/Masdar matching; no user-visible behavior yet.
- **Smaller Windows package.** `onnxruntime-node` ships only the target platform slice, and script-only `canvas` is no longer packed. Unpacked footprint measured **973.8 → 718.8 MB**. Hooks live in `scripts/prune-native-platforms.mjs` (`beforePack` / `afterPack`). `@napi-rs/canvas` stays — pdf.js needs it at runtime.
- WASM fallback stays pinned at `@firecrawl/pdf-inspector-wasm@0.1.3` (1.14+ changes the `processPdf` options surface).
- **2.2.0 Sanad Arabic stays paused.** FT-7 and FT-7b are NO-GO. FT-7c (v122) is frozen and will not be trained until budget returns. Vast is the only training ground. No Colab path.

## [2.1.0] — 2026-09-18 · Maktab Arabic

Windows installer `Nassila Setup 2.1.0.exe`. **GitHub Release:** [v2.1.0](https://github.com/gsakkaf93/Nassila/releases/tag/v2.1.0).

### Added

- **Production Arabic scan OCR (Track A)** — official Paddle PP-OCRv5 Arabic ONNX pack under `resources/arabic-ocr/`, main-process `ppu-paddle-ocr` runner, and IPC `ara` route. Arabic-heavy PDFs escalate to this adapter when the pack is present; **never Tesseract `ara` as the primary path**. Character-reversed ToUnicode PDFs still prefer **DOCX**.
- **Arabic-aware citation mapping (Track C)** — bibliography headings (قائمة المراجع), Arabic-Indic numeric cites (`[١]`), Arabic author-year (`الكتاب، 2020` / `الكتاب (2019)`), and `وآخرون` map onto bibliography keys without dropping Arabic family names.

### Changed

- Arabic-heavy DOCX deferral lifts when the Paddle pack is registered. **Arabic L3 grounding stays unvalidated** until 2.2.0 Sanad Arabic (FT-7).

## [2.0.0] — 2026-09-06 · MaktabOCR + Shahid

Windows installer `Nassila Setup 2.0.0.exe`. **GitHub Release:** [v2.0.0](https://github.com/gsakkaf93/Nassila/releases/tag/v2.0.0).

### Added

- **Maktab OCR (embedded + scan fallback)** — integrated high-performance native PDF layout inspection (`@firecrawl/pdf-inspector`) with selective scan OCR fallback. Born-digital PDFs extract vector text instantly, while scanned pages or degraded raster documents route automatically to bundled offline OCR (Tesseract English/French/Arabic) or the pretrained Arabic adapter.
- **Shahid Multimodal (table & figure extraction)** — deterministic extraction and binding of target Markdown tables, data cells, and figure captions from complex literature. Supports verification of numerical and visual claims with cell-level precision and visual proximity protection.
- **End-to-End Grounding Verification** — completed full Tier 3 validation across full-text manuscripts with 98.6% verbatim quote compliance, zero false-supported hallucinations, and independent claim scoring decoupled from UI triage pills.
- **Two-Tier UX Decoupling** — finding-level triage status (pill color: pass/warn/fail) is completely decoupled from claim-level scientific verdicts (supported/weak/contradicted/not_in_source/insufficient_evidence). Complex multi-claim passages and boundary warnings no longer conflate UI triage with factual verdict accuracy.
- **Abstract-Only Caution Chips** — distinct UI caution chips (`loop.coverage.abstractOnlyCaution`) display on paywalled or closed-access citations audited exclusively on abstracts, informing users to review full text if available.
- **Offline Stability & Packaged Parity** — full verification of zero-remote-dependency execution on clean Windows environments with complete local asset packaging, native OCR offline reliability, and strict Content Security Policy enforcement.

### Changed

- **Loop Stage Status** — promoted `shahidEvidence` and `maktabIngest` to **live** across the Ouroboros loop execution stages.

## [1.10.1] — 2026-08-23 · Packaged network parity

Windows installer `Nassila Setup 1.10.1.exe`. **GitHub Release:** [v1.10.1](https://github.com/gsakkaf93/Nassila/releases/tag/v1.10.1).

### Fixed

- **"Keep my title — find correct DOI" works in the packaged app** — the DOI↔title repair searched Crossref/PubMed/OpenAlex from the renderer, which production CSP (`connect-src 'self'`) blocks; every resolver swallowed the failure, so the button silently did nothing in installed builds (dev was unaffected). The registry search now runs in main process via the Raqim lookup IPC, keeping the same semantics: title is the trusted anchor, the replacement DOI must belong to it (≥0.6 title similarity, same-DOI short-circuit), and only empty fields fill from the new record (`resolveDoiFromCandidates`, `src/engine/autocorrect/enhance.ts`).
- **DOI lookup works in the packaged app** — the row-level "Find DOI" action and the "Find Missing DOIs" menu used the same renderer-fetch path; online enhancement now runs in main via `registry:enhanceCitations` IPC.
- **Autocorrect's online step works in the packaged app** — same migration through `registry:enhanceCitations`.
- **Input-bar "Resolve" works in the packaged app** — pasting DOI/ISBN/PMID/URL identifiers and pressing Resolve fetched registries from the renderer; resolution now runs in main via `registry:resolveIdentifiers` IPC (trimmed string inputs, 200×500 caps).
- **"Update list" (predatory banner) reports failure** — the Issue-panel update button swallowed errors silently; it now shows a toast on failure.

### Changed

- **Network boundary guard** — new architecture test (`renderer-network-boundary.test.ts`) fails CI if renderer code ever imports network-bound engine modules outside the guarded IPC-fallback sites in `use-citation-engine.ts`, making this bug class structurally impossible to reintroduce.

### Tests

- `resolve-doi-candidates.test.ts` — DOI swap + field fill, same-DOI short-circuit, <0.6 similarity rejection, no-DOI candidates, confidence ordering, doi.org URL fallback.
- `renderer-network-boundary.test.ts` — renderer import scan + IPC-fallback wiring assertions.

## [1.10.0] — 2026-08-22 · Masdar Papers

Windows installer `Nassila Setup 1.10.0.exe`. **GitHub Release:** [v1.10.0](https://github.com/gsakkaf93/Nassila/releases/tag/v1.10.0).

FT-6 shipped Hub-only on 2026-08-21 — **no 1.9.0 installer**; this is the next app cut.

### Added

- **Papers dedupe (#19)** — `dedupeBibEntries` in `src/engine/manuscript/mapping.ts`: bibliography entries merge by normalized DOI, else normalized title + year; title-only look-alikes are reported ambiguous, never silently merged. Number→canonicalKey aliases keep numeric cite sites (`[3]`, `[18]`) intact after a merge. Applied in `prepareAudit` for both manuscript-References and bibliography-library sources; outcome surfaces as `bibliographyDedupe` on the audit report and one conditional line in Sharh-lite (EN/AR).
- **Folder-scan PDF attach (#19)** — `papers:scanFolder` + `papers:identify` IPC (main-process directory dialog, recursive `*.pdf` walk under the chosen root only with count/size caps from `src/shared/papers-limits.ts`, SEC-01 allow-list pinning); first-page DOI/title signals via pdf.js (`src/engine/papers/match.ts`) plus filename heuristics; "Attach papers…" review flow in `LoopSourcesPanel` (matched / ambiguous / unmatched buckets) that attaches only matched mapped refs via the existing content-addressed cache and re-audits exactly those keys.
- **Targeted re-audit for multiple refs (#19)** — `bibKeyFilter` widened to `string[]` across the audit contract/IPC/prior-runs/renderer with per-item and array caps; legacy persisted single-string filters normalize to `[string]` so older sessions keep working.

### Changed

- **Raqim Resolve: URL rows search registries again (#20)** — the grey-web catalogue stub no longer suppresses resolution: recognized-host results merge with an always-on registry title search, and the stub appears only as a last resort when nothing else matched (`src/engine/resolver/raqim-resolve.ts`). Previously any paper landing page returned only a junk grey-web card.
- **Raqim Resolve: non-exact confidence rebalance (#20)** — title-search candidates now score `min(0.8, 0.24 + 0.58 × similarity)` instead of `0.62 × similarity`, so moderate (~0.55+) title matches clear the 0.42 threshold; weak/garbage lookups stay filtered.
- **Resolve panel field prefill parity (#20)** — switching the lookup kind auto-copies the row's matching field into the key box (DOI/PMID/PMCID/URL/title), never clobbering user edits; Verify-row syncs kind+key to the best identifier so the UI shows what will be searched.
- **Wayback archive links gated on snapshot existence (#18)** — unconditional `[Wayback ↗]` links removed from bibliography URL rows; the Resolve panel queries the availability API in main (`registry:checkWaybackAvailability` IPC) and renders a direct-to-snapshot link only when a snapshot exists. Archive lookups always target the page URL — the doi.org fallback no longer leaks into Wayback targets.

### Tests

- `raqim-url-title-fallback.test.ts` — URL+title registry resolution, host-result merging, grey-web last resort, garbage filtering, rebalanced-confidence bounds.
- `raqim-resolve-panel.test.tsx` — kind-switch prefill, dirty-input rule, verify-sync chain, Wayback gating (snapshot / no-snapshot / no-URL).
- `webpage-metadata.test.ts` — `queryWaybackSnapshot` hit/miss/failure/invalid-target.
- `manuscript-bib-mapping.test.ts` — DOI merge + aliases, title+year merge, conflicting-DOI separation, ambiguity bucket, alias rewrite through mapping.
- `manuscript-audit-contract.test.ts` — `normalizeBibKeyFilter` caps + legacy normalization; sanitized targeted re-audit requests.
- `papers-scan-match.test.ts` — folder walk + caps, DOI/title/ambiguous/unmatched matching, filename DOI, first-page heuristics, pdf.js identity extraction (mocked).
- Updated: `loop-audit-detail-attach.test.tsx` (array re-audit), `webpage-hosts.test.ts` (grey-web ordering moved to mocked coverage).

## [1.8.0] — 2026-08-13 · Sanad 9B

Windows installer `Nassila Setup 1.8.0.exe`. **GitHub Release:** [v1.8.0](https://github.com/gsakkaf93/Nassila/releases/tag/v1.8.0).

### Added

- **Qwen3.5 thinking handling** — `stripQwenThinkingTraces` as the first step of `repairGroundingJsonText` (`src/engine/manuscript/grounding-json-repair.ts`): removes a leading `thinking\n … \n response\n\n` block (anchored to the `response` marker line) plus a `<|start_thinking|>` defense variant. Fires only when markers are present, so clean output is byte-pass-through. One code path covers the 4B-class and 9B Qwen3.5 template family.
- **Sanad token budget** — `max_tokens: 2048` is sent for `nassila-sanad-9b` grounding calls in `src/main/ipc-llm.ts` (thinking burns token budget → mid-JSON truncation).
- **No-thinking template on the web** — the `--chat-template-file` template for llama.cpp users lives in the [Sanad setup guide](https://nassila-web.vercel.app/en/docs/sanad-setup); the Custom provider preset in Local Models links there. (Initial 1.8.0 shipped it bundled via `extraResources` + an in-app `SanadQwenTemplateCard` with `app:qwen-template` IPC; removed in favor of the website to keep the app surface precious and short.)
- **Sole-tier Sanad registry** — `sanad9b: 'nassila-sanad-9b'` in `src/shared/nassila-agent-tasks.ts`; `sanad4b` + `groundingE4bV1` dropped, `sanad12b` deprecated. `SanadTier = '9b'`, single 9B tier chip in `ManuscriptSanadBar` / `LocalModelsSettings`, `SanadSetupModal` single 9B HF link, `llm-presets` hints `[sanad9b]`, `SANAD_HF_9B_URL` / `OLLAMA_HF_PULL_9B`, defaults in `manuscript-audit-store` / `use-manuscript-audit-prefs-sync` → `nassila-sanad-9b`. Retired 4B/12B/E4B ids are no longer offered in the Sanad registry (hard-cut); stored ids fall back to generic local-model behavior while grounding still works.

### Changed

- **i18n (EN/AR)** — `sanadSetup.models.{4b,12b,e4b}` → `9b`; tier key groups (`settings.localModels.tier`, `sanad.tier`, `loop.sanadBar.tier`) → single `9b`; `settings.localModels.sanadTemplateCard.*` keys replaced by a single `sanadCustomGuide` link for the Custom preset.
- **Docs** — Sanad model references moved to the sole `nassila-sanad-9b` (FT-5) tier across README, BRAND, DESIGN, PRODUCT, USER_GUIDE, TRAINING, OUROBOROS, OUROBOROS_CONTEXT, Nassila-Ouroboros-Future, WEBPAGE_ROADMAP, AR_I18N_GLOSSARY; 4B S15 / 12B S14 marked retired.

### Tests

- `grounding-json-repair.test.ts` — thinking-wrapped, `<|start_thinking|>` variant, clean passthrough, 4B-format trace, truncated-JSON graceful fail.
- `sanad-setup-prompt.test.ts` / `sharh-lite-panel.test.tsx` / `manuscript-audit-contract.test.ts` updated to the sole 9B tier. (`packaged-boundary-smoke.test.ts` earlier asserted the bundled jinja ships; that assertion was removed with the bundled template in 1.8.0.)

## [1.7.0] — 2026-08-10 · Integrity Bundle

### Added

- **Structured DOCX ingest for the loop (Maktab Route C)** — manuscript DOCX import now uses `mammoth.convertToHtml` instead of flat raw text: Word structure is preserved and real heading levels (`Heading1..6`) are surfaced as a segmentation side-channel (`src/engine/maktab/docx-extract.ts`). New in-memory OOXML fixture builder (`tests/fixtures/maktab-docx-builder.ts`) and `tests/unit/docx-extract.test.ts`. Bibliography `parseDocx` untouched.
- **Dirty-close warning** — closing the window with unsaved work now asks for confirmation. Main-process close guard (`src/main/app-close-guard.ts`, channels `app:close-requested` / `app:confirm-close`) + renderer `useDirtyCloseGuard` hook reusing the existing confirm dialog (EN/AR).
- **Preflight+ mapping breakdown** — Sharh-lite now shows matched / ambiguous / unmatched citation counts alongside the coverage percentage (EN/AR).
- **Gamalix credit line** — About dialog shows "Made by Gamalix" (EN/AR).

### Fixed

- `mammoth.extractRawText({ arrayBuffer })` input-shape mismatch in the node build is replaced by `extractStructuredDocx`, which detects the correct input shape per environment.

## [1.6.0] — 2026-08-05 · Maktab Loop

Windows installer `Nassila Setup 1.6.0.exe`. **GitHub Release:** [v1.6.0](https://github.com/gsakkaf93/Nassila/releases/tag/v1.6.0).

### Added

- **Maktab OCR golden fixtures** — generated PDF suite (text + image/scan pages) with byte-level goldens and a real-Tesseract OCR probe (`scripts/probe-ocr-golden.mjs`) wired into the Windows CI packaging job. Signoff recorded in `tests/smoke/MAKTAB_OCR_GOLDEN_SIGNOFF.md`.
- **Cache controls** — settings → Storage section with source-artifact and Maktab extraction cache info + clear actions (new `sourceArtifactCacheInfo`/`clearSourceArtifactCache` and `maktab:extractionCacheInfo`/`maktab:clearExtractionCache` IPC, policy-policed).
- **Review-after-import banner** — dismissible needsReview notice in the loop when PDF import extraction needs human attention.
- **Richer deterministic Sharh summaries** — aggregate `coverageBreakdown`/`passageBuckets`/`claimBreakdownByFinding` in `sharh-lite.ts`, localized headline + per-finding copy (`sharh-copy.ts`), and an expanded SharhLitePanel (EN/AR).
- **LoopAuditDetail source-attach coverage** — renderer test asserting attach stores the artifact, surfaces descriptor, re-audits the single bibKey, and that attach/clear are guarded while an audit is in flight.
- **RTL acceptance pass** — swept physical-direction strays to logical utilities (`text-start`, `end-2`) across panels, settings, and tooltip chrome.

### Fixed

- Reconcile stale "local-PDF attach planned" wording across `OUROBOROS_CONTEXT`, `PRODUCT`, `OUROBOROS`, and `USER_GUIDE` — Masdar per-reference PDF attach and single-reference re-audit are live.

## [1.5.0] — 2026-07-29 · Raqim Web

Windows installer `Nassila Setup 1.5.0.exe`. **GitHub Release:** [v1.5.0](https://github.com/gsakkaf93/Nassila/releases/tag/v1.5.0).

### Added

- **Maktab Tier A Rust WASM Engine** — integrated `@firecrawl/pdf-inspector-wasm` into `extractManuscriptFromPdf` (`pdf-inspector-extract.ts`). Accelerates text-based PDF ingest by 10–20× (~10–50ms execution), extracts Markdown headings (`# Intro`) and vector/heuristic Markdown tables (`| ... |`), while maintaining seamless fallback to `pdfjs-dist` and Maktab Tesseract OCR.
- **Raqim Web metadata resolver** — deterministic webpage resolution (`webpage-metadata.ts`) extracting Open Graph (`og:*`), Dublin Core (`dc.*`), Schema.org JSON-LD, and standard HTML meta tags.
- **Host-specific platform extractors** — structured title/publisher extraction for GitHub repositories (`owner/repo`), Kaggle datasets, Hugging Face models/datasets, Substack, Medium, and YouTube videos (`webpage-hosts.ts`).
- **Wayback Machine archive integration** — automatic fallback link generation (`web.archive.org/web/*/${url}`) and `[Wayback ↗]` action on webpage URL citations.
- **IPC IPC bridge** — `registry:resolveWebpageMetadata` exposed via `window.api` for packaged Electron app parity (bypasses renderer CORS).
- **Raqim Resolve UX** — "Fetch webpage metadata" button and inline Wayback Machine archive link.
- **Parser & access date support** — plain-text parser extracts `accessed` dates and auto-classifies URL-only references as `type: 'webpage'`.

### Changed

- **Sanad model preset alignment** — swapped default Sanad model target from `nassila-sanad-e4b` to `nassila-sanad-4b` for S15 default grounding performance and compatibility.

## [1.4.0] — 2026-07-21 · Raqim Statute

Windows installer `Nassila Setup 1.4.0.exe`. **GitHub Release:** [v1.4.0](https://github.com/gsakkaf93/Nassila/releases/tag/v1.4.0).

### Added

- **Legislation catalogue** — US federal (`congress.gov`, `govinfo.gov`, `uscode.house.gov`), UK `legislation.gov.uk`, generic `.gov` official URLs; EU ELI retained from 1.3.x.
- **Raqim Resolve** — legislation-specific panel hint; provider labels for `us_federal`, `uk_legislation`, `official_catalogue`, `grey_web`.
- **Grey-web stubs** (1.5 prep) — deterministic webpage classification and URL catalogue items without page fetch.
- **Statute import** — merge statute numbers split across PDF/DOCX lines in plain-text bibliography import.
- **Masdar chunking** — paragraph/page-aware excerpt selection with page hints on cite sites.
- **Preflight+** — citation-mapping coverage block/warn thresholds; abstract-only and no-source warnings.
- **Submission integrity bundle** — export JSON from Sharh-lite (preflight + summary + provenance index, no manuscript body).

### Fixed

- **Documentation site (nassila-web)** — resolved 404 routing errors on related doc pages (`/docs/sanad-setup`, `/docs/verification`, `/docs/roadmap`).

### Tests / tooling

- Operator regression fixtures — EU AI Act, US PL 117-58, UK Act 2024/12, statute line-merge; US/UK catalogue and grey-web Resolve unit coverage.

## [1.3.1] — 2026-07-20 · Maktab OCR hardening

Windows installer `Nassila Setup 1.3.1.exe`. **GitHub Release:** [v1.3.1](https://github.com/gsakkaf93/Nassila/releases/tag/v1.3.1).

### Fixed

- **OCR packaging** — externalize and unpack `canvas` / `@napi-rs/canvas` / `tesseract.js` (+ core); resolve explicit Tesseract worker/core paths; rasterize PDF pages via pdf.js `canvasFactory` (fixes “Image or Canvas expected” and missing natives in packaged builds).
- **IPC clone errors** — copy PDF buffers before pdf.js / OCR so detached `ArrayBuffer`s no longer throw “An object could not be cloned”; return plain JSON from OCR IPC.
- **Bibliography import** — skip resume/CV preamble before the references block; every OutputPanel row has a delete control.
- **Manuscript PDF** — detect character-reversed Arabic ToUnicode; raise soft OCR page budget **50 → 200**; clearer DOCX guidance when encoding is broken.
- **CI lint** — fix `no-misleading-character-class` in Arabic OCR strip regex.

### Changed

- **Arabic Tesseract deferred** — Arabic-heavy or character-reversed PDFs keep embedded text and warn to prefer **DOCX**; Enhanced OCR runs **eng/fra** only for Latin scans until vision/LLM OCR ships. Settings hint and import warnings updated (EN/AR).
- **Installer size** — do not ship unused `ara.traineddata` (~12 MB); Latin packs remain `eng`/`fra` only until vision/LLM Arabic OCR.
- **OCR progress** — per-page progress IPC (`maktab:ocrProgress`) with loop banner + status bar during long imports.
- **Language packs** — download script ships `eng`/`fra` from `tessdata_fast` only.
- **Raqim Resolve** — EU legislation / EUR-Lex ELI lookup path for statute-style references.

### Added (tests / tooling)

- Unit coverage for OCR language gating, Latin/digit noise cleanup, canvas packaging boundaries, Tesseract worker paths, EU legislation resolve, and document/segment parser cases.
- Optional `scripts/probe-ocr-bundled.mjs` for packaged OCR smoke.

## [1.3.0] — 2026-07-20 · Ouroboros train (Projects → Sharh-lite)

Windows installer `Nassila Setup 1.3.0.exe`.

### Added / changed (1.2.2–1.3.0 train)

- **1.2.2 Throughput** — main-process audit scheduler, run-safe progress/cancellation, resilient partial audits, trust parity tests.
- **1.2.3 Evidence integrity** — per-claim quote validation, evidence provenance, clearer audit semantics, header wordmark cleanup.
- **1.2.4 Raqim Repair** — PMCID/arXiv/OUP/Springer resolver hardening, parser guards, identity-safe registry apply, operator regression fixtures.
- **1.2.5 Masdar Attach** — per-reference source PDF attach, content-addressed extraction cache, offline grounding precedence.
- **1.2.6 Raqim Resolve** — bibliography repair panel; Crossref/PubMed/OpenAlex/DataCite plus Hugging Face, Kaggle, and GitHub host lookup (user applies matches).
- **1.2.7 Projects + Help** — `.nassila` save/open, unified New Session, first-run bibliography tip, Help → website docs, Report issue → GitHub.
- **1.2.8 OCR O2 + a11y** — bundled tessdata_fast eng/fra/ara, enhanced OCR setting, loop findings keyboard navigation.
- **1.2.9 Preflight + quality ledger** — submission preflight gates; opt-in diagnostic export (no manuscript text).
- **1.3.0 Sharh-lite** — deterministic evidence summary panel (claim counts, next actions, deep-link ready).
- **Windows packaging** — correct app/taskbar/shortcut icons via extraResources + post-`--dir` exe stamp before NSIS.
- **Bibliography document import** — DOCX blank-line and PDF numbered-list splitting no longer under-/over-count references.

### Parallel NassilaT data work

- Curate field notes and Tier 3 data. **S15 is parked** until the corpus and holdout exist.

## [1.2.1] — 2026-07-17 · Masdar UX (trust + polish)

Windows installer `Nassila Setup 1.2.1.exe`. **GitHub Release:** [v1.2.1](https://github.com/gsakkaf93/Nassila/releases/tag/v1.2.1).

### Added

- **Audit in-progress panel (#4b)** — cited-sources table grows during the run; `LoopAuditDetail` stays locked until audit completes; no auto-select while `running`.
- **DOI↔title conflict — manual-only (#4c)** — verify does not auto-patch conflict rows; Autocorrect no longer auto-resolves DOI; predatory-list sync preserves mismatch panels. Buttons: **Keep my title — find correct DOI** / **Keep this DOI — update title** (AR: أبقِ عنواني — ابحث عن الـDOI الصحيح / أبقِ هذا الـDOI — حدِّث العنوان).
- **Shortcuts (#8)** — Ctrl/Cmd+Enter runs audit; **Copy evidence** and **Jump to Bibliography** on findings (re-audit deferred with #5).
- **Icon system (I2)** — toast kind icons, dropdown chevron, network wifi/offline + refresh, external-link on source URL, AppHeader toolbar icons. See NassilaT [`OUROBOROS_OPERATOR_MAP.md`](../../NassilaT/training/OUROBOROS_OPERATOR_MAP.md) § UI icon track.

### Deferred to later 1.2.x

- **Quote chip (#6)** + **header wordmark (#15)** → **1.2.3**.
- **Attach PDF (#5)** → **1.2.4**.

## [1.2.0] — 2026-07-15 · Masdar-lite

**GitHub Release:** [v1.2.0](https://github.com/gsakkaf93/Nassila/releases/tag/v1.2.0) · Windows installer `Nassila Setup 1.2.0.exe`. **Icon I0/I1** included; **I2** shipped in **1.2.1**.

### Added

- **Masdar-lite** — Open-access PDFs from Unpaywall are extracted via Maktab `extractFromPdf` (pdf.js tier A; OCR tier B when Tesseract is available) and fed into L3 passage grounding as `full_text_oa_unpaywall` instead of the previous `pdf_pending` stub.
- **Incremental audit progress** — cited-sources table fills as each reference completes; `N / M` progress chip next to the phase label (loop workspace + status bar).
- **Maktab OCR O1** — main-process Tesseract backend (`eng` / `fra` / `ara`) with IPC (`maktab:ocrExtract`); renderer registers the backend on loop bootstrap for scan fallback in `extractFromPdf`.
- **Icon system (I0/I1)** — `react-icons` Lucide subset; shared `Icon` + `SeverityIcon` components; issue severity markers and journal clear button use Lucide instead of unicode / inline SVG (`IssuePanel`, `OutputPanel`, `TargetSelector`). Shipped in **1.2.0** installer; **I2** affordances shipped in **1.2.1**.

### Changed

- **`oa:fetchOaUrl`** — PDF responses now return `pdfBytes` (capped) so the renderer can extract text instead of discarding the body.

### Fixed

- **Bibliography PDF import (dev)** — pdf.js worker URL in Vite dev no longer fails with "Setting up fake worker failed" (browser-specific worker bundle).
- **Duplicate Online indicator** — network status shown once in the app header (removed duplicate from status bar).

### Deferred to later 1.2.x

- Per-reference source PDF attach (#5), quote-verification chip (#6), bounded audit concurrency (#7).

## [1.1.3] — 2026-06-29 · Polish

### Added

- **Notifications** — in-app toasts for verify, autocorrect, DOI lookup, export, predatory-list update, and bibliography bridge; OS notifications when a manuscript audit finishes while the window is in the background (toggle in Settings → General).
- **Sanad setup guide link** — slim **Set up Sanad** modal with Hugging Face download links and a locale-aware link to the canonical website docs (`/docs/sanad-setup`).

### Changed

- **Arabic UI** — glossary-aligned copy across the app (workers, modes, panels, passage grounding); shipped with this release.
- **Bibliography busy state** — task-specific status strip (verify / autocorrect / DOI lookup) instead of a dimmed overlay on the reference list.
- **Sanad setup modal** — removed duplicated LM Studio / Ollama / vLLM walkthrough (now on nassila-web).

### Fixed

- **Windows app icon** — taskbar/titlebar now uses Nassila icon in dev and builds (generated `build/icon.png` + `build/icon.ico`).
- **Network status** — reduced false Offline flapping during verify/audit; added **Retry connection** when Offline.
- **DOI ↔ title conflicts** — when a DOI resolves to a different article than the row title, Nassila now treats it as an identity conflict. UI offers **Find DOI for title** or **Use DOI’s title**; autocorrect prefers fixing the DOI rather than overwriting the title.
- **Webpage titles** — placeholder titles like `()` are now replaced from fetched page metadata during autocorrect.

## [1.1.2] — 2026-06-27

### Added

- **Bibliography bridge** — send manuscript References to Raqim; audit from Bibliography library with `manuscript-ref:N` cite-key preservation.
- Unit tests: `bibliography-bridge`, `manuscript-preview-bridge`.

### Fixed

- **Bibliography PDF import** — reference extraction now uses manuscript-grade PDF text layout (line breaks, columns, de-hyphenation) so numbered bibliography entries split correctly; matches DOCX import quality instead of merging most refs into a handful of entries.
- **Bibliography verify references** — unified L1+L2 registry checks now run in the main process (IPC), so **Verify references** works in packaged builds where production CSP blocks renderer network calls to Crossref/PubMed.
- **PDF `9. References` heading** — IMRAD-style numbered reference headings detected on PDF export.
- **L3 rollup** — deduplicated insufficient-evidence reasons across cite sites.
- **Cited-sources table** — opaque sticky header (no row bleed-through on scroll).

### Changed

- **Loop audit detail** — compact layer summary and cite-site list (`LoopAuditDetail`).

## [1.1.1] — 2026-06-27

### Added

- **Bibliography-first workflow** — loop hint + link to Bibliography when references should be curated before audit; documented in `PRODUCT.md` / `USER_GUIDE.md`.
- **Bibliography DOCX import** — shared `segmentManuscriptText` extraction; import status feedback on File → Import References.
- **Journal search (CrossRef)** — main-process IPC (`registry:searchJournals`); always queries online when connected; bundled list capped at 8 matches.
- Unit tests: `document-parser`, `plain-text-doi-url`, `journal-target-search`, `content-security-policy`.

### Fixed

- **DOI from `https://doi.org/...` URLs** — plain-text parser populates `DOI` when only a doi.org link is present.
- Manuscript segmentation — numbered section headings no longer swallowed as bibliography.

### Changed

- Settings clarifies Unpaywall email is **not** university paywall login.

## [1.1.0] — 2026-06-27

### Added — Sanad & Ouroboros loop

- **Manuscript loop** — upload DOCX/PDF, run full audit (L1 registry + L2 metadata + L3 passage grounding), cited-sources table, and evidence detail (passage, source excerpt, quotes).
- **Passage grounding (Sanad)** — local runners (LM Studio, Ollama, vLLM, Custom) and Cloud API; E4B / 12B tier chips; **Set up Sanad** guide modal.
- **Settings → General → Manuscript source fetch** — one-time Unpaywall email for OA full-text lookups.
- **L1 multi-registry fallback** — DOI: Crossref/DataCite → OpenAlex → PubMed; PMID: PubMed → OpenAlex.
- **DOCX references fallback** — numbered bibliography block when no `References` heading.
- **Security (SEC-01–07):** LLM URL validation, redirect-safe OA fetch, production CSP, grounding prompt delimiters — see [`docs/SECURITY-FIX-PLAN.md`](docs/SECURITY-FIX-PLAN.md).

### Changed

- **Hydra worker tabs removed** — primary surfaces are **Manuscript loop** + **Bibliography**; Tasnif / Sharh inline in bibliography drawer and loop detail.
- **External Marker PDF CLI removed** — PDF ingest uses bundled pdf.js only.
- **OA fetch** — allows public `http://` Unpaywall links; soft-fails invalid URLs; tries multiple Unpaywall location fields.
- **L3 grounding engine:** JSON auto-repair, LLM retry on parse failure, passage/excerpt caps, system/user prompt split.

### Notes

- Ship checkpoints: `nassila-sanad-e4b` **v1.12**, `nassila-sanad-12b` **v1.14** (NassilaT). Re-run manuscript audit smoke after upgrade to validate L1/OA fixes on your corpus.

## [1.0.1] — 2026-06-03

### Fixed

- **More** menu closes when you click outside or choose an action (replaces native `<details>` that stayed open).
- **Import** (and other toolbar) hints dismiss when the pointer leaves the button, including after the file dialog closes.
- **Vancouver:** citation cards show six authors then “et al.” when there are seven or more; removed a validator rule that incorrectly flagged full author lists as “Needs fix” (export via CSL was already correct).

## [1.0.0] — 2026-05-24

Reference list verification baseline.

### Added

- Desktop app: import and validate bibliographies (BibTeX, RIS, CSL-JSON, plain text, DOCX/PDF extraction where supported).
- Unified registry verify (Crossref, PubMed, OpenAlex): L1 resolution + L2 metadata alignment (up to 200 rows per run).
- Autocorrect, duplicate detection, predatory-journal flags, CSL export (thousands of styles).
- English and Arabic UI with bilingual product positioning.

### Notes

- Windows `appId`: `com.nassila.app`.
