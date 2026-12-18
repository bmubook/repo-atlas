<div align="center">

**English** · [العربية](./README.ar.md) · [Français](./README.fr.md) · [Español](./README.es.md)

# RepoAtlas

**Zero-RAG Multi-Repo & AI-Tool Portfolio Brain powered by SubQ Savant 1.4 (`4,194,304`-token context + prompt caching).**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js >= 20](https://img.shields.io/badge/Node.js-%3E%3D20.0.0-brightgreen.svg)](https://nodejs.org/)
[![Dependencies: Zero](https://img.shields.io/badge/dependencies-0-success.svg)](#quickstart-for-beginners--developers)
[![BuiltWithSavant](https://img.shields.io/badge/%23BuiltWithSavant-SubQ%20Savant%201.4-4f6bff.svg)](https://console.subq.ai/api-keys)
[![Live Web Demo](https://img.shields.io/badge/Live%20Web%20Demo-GitHub%20Pages-16a34a.svg)](https://bmubook.github.io/repo-atlas/)

> **Try it in your browser right now (no install needed):** **[https://bmubook.github.io/repo-atlas/](https://bmubook.github.io/repo-atlas/)** — Instant zero-key explorer (live 3.82M benchmark + 5-repo demo portfolio + SVG map + `.patch` diffs) **plus** live direct-CORS BYOK runner for **SubQ Savant 1.4** & **SubQ Snap 1.3** on the demo or any public GitHub repository.

*Discover all your scattered AI-built projects across local drives and GitHub, pack them into one 4M-token context window without chunking or vector DBs, and audit readiness, duplicates, architecture, security bugs, and salvageable templates in a single pass.*

</div>

---

## Visual Tour

| Portfolio Board & Live Cost Telemetry | Cross-Repo Interactive Architecture Map |
|---|---|
| ![Portfolio Board](./docs/screenshots/portfolio-board.png) | ![Architecture Map](./docs/screenshots/architecture-map.png) |

| Line-Level Deep X-Ray Security Audit | Reusable Template Exporter & Prompt Cache |
|---|---|
| ![Deep Audit](./docs/screenshots/deep-audit.png) | ![Reusable Templates](./docs/screenshots/reusable-templates.png) |

---

## Why RepoAtlas? (The Contextmaxxing Problem)

**Contextmaxxing** means feeding an entire codebase into one multi-million-token context window instead of slicing files into fragments for vector search. Developers using AI coding tools (**Antigravity**, **Claude Code**, **Cursor**, **VS Code**, **Windsurf**, **OpenCode**, **Visual Studio**) end up with dozens of local folders across drives (`C:`, `D:`, `E:`, `~/Projects`, `~/Developer`) and GitHub repositories — half-finished experiments, production apps, stale duplicates, and dead prototypes hiding clean reusable code.

Traditional RAG / vector-chunked coding assistants fail on portfolio-wide reasoning because they cannot hold every repository at once to catch:
- When a frontend (`pulse-web`) calls `/api/v2/metrics` while its backend (`pulse-api`) still serves `/api/v1/metrics`.
- When an abandoned repository (`legacy-billing`) already contains the production HMAC verifier and exponential backoff queue that an active service marks as `TODO`.
- Which of three similar folders across local drives and GitHub is actually the newest source of truth.

**RepoAtlas eliminates RAG and vector databases completely.** It targets **SubQ Savant 1.4** (`4,194,304`-token context window, packing up to **3.5M tokens per pass** — reserving ~`694K` tokens for system instructions, reasoning, and JSON output) with fair **water-filling** allocation per project (unused budget from smaller repos automatically flows to larger repos instead of applying a flat per-repo cap). Portfolios above `3.5M` tokens auto-split into affinity-grouped batches followed by a **Cross-Batch Synthesis** pass (`POST /api/analyze/synthesize-batches`), running at ~30× lower cost than Sonnet-class models.

---

## How RepoAtlas Uses SubQ Savant 1.4 & Verified Live Benchmark

- **Direct Zero-SDK API Integration (`src/savant.js`):** Sends standard OpenAI-compatible SSE requests straight to `https://api.subq.ai/v1/chat/completions` (`model: "subq-savant-1.4"`) with selectable reasoning effort (`low` / `high`), live streaming telemetry, and phase timing (`Clone / Pack / Savant`).
- **Deterministic Zero-RAG XML Context Packing (`src/packer.js`):** Serializes your repositories into `<portfolio>` / `<project>` / `<file>` XML blocks using a fast zero-dependency **BPE** (Byte Pair Encoding) token estimator, fair water-filling per project, automatic secret scrubbing, and affinity-aware `≤ 3.5M` batch splitting + cross-batch synthesis for oversized portfolios.
- **Prompt Caching Economics (`$0.01 / 1M` cached vs. `$0.10 / 1M` uncached input):** Keeps the packed repository prefix warm in Savant's cache so switching between all 4 analysis lenses (Catalog, Templates, Audit, Launch) or asking follow-ups in **Cached Chat** runs for fractions of a cent.

### Verified Real-World Benchmark (15-Repo GitHub Account Run)

| Metric | Verified Live Result |
|---|---|
| **Portfolio Scope** | `15` GitHub repositories · `1,990` source files · `0` RAG / `0` vector DBs |
| **Tokens Processed** | `5,703,045` prompt tokens + `36,038` output tokens (auto-split batches) |
| **Actual Run Cost** | **`$0.5883`** (~`30×` cheaper than Sonnet-class baseline ≈ `$17.65` at `$3/1M` input + `$15/1M` output) |
| **Local Secret Shield** | **`34` secrets** automatically redacted locally before leaving the PC |
| **Prompt Cache Follow-Up** | **`794,496` cached tokens** (`$0.007945`) + uncached/output delta = **`$0.008658`** (`< 1¢`) |
| **SubQ Console Total** | **`42,413,633` tokens (`subq-savant-1.4`) + `281,643` tokens (`subq-snap-1.3`)** in one day (Dec 18, 2026); `100M+` cumulative across Dec 15–18 testing |

![Verified SubQ Console Usage (Savant 1.4 + Snap 1.3)](./docs/screenshots/subq-usage.jpg)

### Reproducible Head-to-Head Accuracy Benchmark (`3.82M` Zero-RAG vs. BM25 RAG vs. Single-Repo vs. Claude / GPT / Gemini)

Evaluated across **16 repositories (`1,603` files, `3,815,597` real Savant 1.4 input tokens in 1 pass, `0` truncated files, `17` secrets scrubbed locally)** against **12 planted cross-repo defects** + **4 clean negative controls** ([methodology & pinned SHAs](./benchmarks/README.md) · [raw receipt](./benchmarks/results/latest.json)):

![RepoAtlas Cross-Repo Accuracy Benchmark](./docs/screenshots/benchmark-comparison.svg)

| System / Model | Max Context | 1-Pass `3.82M` Portfolio | Cross-Repo Recall | False Positives | Exact `file:line` | Cost (USD) |
|---|---:|---:|---:|---:|---:|---:|
| **RepoAtlas Zero-RAG (`subq-savant-1.4`)** | **`4,194,304`** | **Accepted (`3,815,597` tok)** | **`11 / 12` (`91.7%`)** | **`1 / 4`** (`91.7%` prec.) | **`52 / 52` (`100%`)** | **`$0.3974`** (`30×` cheaper) |
| Chunked BM25 Top-12 RAG (`subq-savant-1.4`) | `4,194,304` | — (4 calls, `52,760` tok) | `0 / 12` (`0.0%`) | `2 / 4` | `31 / 31` (`100%`) | `$0.0104` |
| Single-Repo Isolation (`subq-savant-1.4`) | `4,194,304` | — (8 calls, `13,247` tok) | `1 / 12` (`8.3%`) | `4 / 4` (`20.0%` prec.) | `52 / 52` (`100%`) | `$0.0199` |
| **Anthropic Claude Sonnet 5.5** *(OpenRouter)* | `1,000,000` | **HTTP 400 Rejected** | `0 / 12` (`0.0%` RAG) | `3 / 4` | `23 / 23` (`100%`) | `$0.2787` (RAG) |
| **OpenAI GPT-5.6 Terra** *(OpenRouter)* | `1,050,000` | **HTTP 400 Rejected** | `0 / 12` (`0.0%` RAG) | `0 / 4` | `9 / 9` (`100%`) | `$0.1601` (RAG) |
| **Google Gemini 4 Neon** *(OpenRouter)* | `1,048,576` | **HTTP 400 Rejected** | `0 / 12` (`0.0%` RAG) | `0 / 4` | `36 / 36` (`100%`) | `$0.6031` (RAG) |

- **Price-Efficiency Shock (Full `3.82M` Portfolio vs. Frontier RAG):** All three frontier models combined (**Claude Sonnet 5.5 + GPT-5.6 Terra + Gemini 4 Neon**) spent **`$1.0419`** on small `49K–80K`-token RAG slices and caught **`0 / 12`** defects (**Gemini 4 Neon** alone cost **`$0.6031`** on just `63,818` tokens). **RepoAtlas + SubQ Savant 1.4** ingested **`3,815,597` tokens (`~60×` more context than Gemini's RAG slice)** in ONE pass, caught **`11 / 12` (`91.7%`)** with **`52 / 52` (`100%`)** disk-verified lines, and cost **`$0.3974`** (**`34.1%` cheaper in total dollars than Gemini RAG alone** and **`90.7×` cheaper per 1M input tokens processed** — `$0.104/1M` vs. `$9.45/1M`, `33.6×` vs. Claude Sonnet 5.5, `31.2×` vs. GPT-5.6 Terra).
- **Real-Dollar Equivalent on These Exact Tokens** *(official OpenRouter list rates; all 3 rejected `3.82M` at HTTP 400)*:
  - **1-Pass Full Audit (`3.82M` in + `31.7K` out):** RepoAtlas **`$0.40`** vs. Claude Sonnet 5.5 **`$7.95`** (`20.0×`), GPT-5.6 Terra **`$8.01`** (`20.2×`), Gemini 4 Neon **`$11.92`** (`30.0×`).
  - **1 Warm-Cache `.patch` (`PATCH-SEC-01`, `3.82M` in + `2.5K` out):** RepoAtlas **`$0.0395`** (`4¢`) vs. Claude Sonnet 5.5 **`$7.67`** (`193.9×`), GPT-5.6 Terra **`$7.67`** (`194.1×`), Gemini 4 Neon **`$11.50`** (**`290.9×`**).
  - **Full Audit + All 3 Cached Patches (`22.93M` in + `57.2K` out):** RepoAtlas **`$0.60`** vs. Claude Sonnet 5.5 **`$46.42`** (`77.1×`), GPT-5.6 Terra **`$46.54`** (`77.3×`), Gemini 4 Neon **`$69.63`** (**`115.7×`**; still `~$12–$18` or `20×–30×` more even assuming a hypothetical `90%` cache discount).
  - **Dec 18 Single-Day Savant Volume (`42.41M` input tokens, lower bound):** RepoAtlas **`$0.42–$4.24`** vs. Claude/GPT **`$84.83`** vs. Gemini 4 Neon **`$127.24`**.
- **Warm-Cache `.patch` + `git apply --check`:** **`2 / 3`** verified clean patches (including cross-repo transplant from `legacy-payments-archive` to `orbit-api`) at **`100%` rounded Prompt Cache hit** (`19,101,184 / 19,109,643` cached tokens · `$0.0395` / `290.9×` cheaper on `PATCH-SEC-01`).
- **SubQ Snap 1.3 Parallel Launch Gate:** **`8 / 8`** services evaluated in **`1,676 ms`** (`760 ms`/repo avg · **`$0` output** · `$0.0004485` total).
- **Reproduce in 1 command:** `npm run benchmark:offline` (no API key) or `SUBQ_API_KEY=... npm run benchmark:subq`.

> Built for the SubQ Contextmaxxing Challenge — [`https://subq.ai/contextmax`](https://subq.ai/contextmax) (`#BuiltWithSavant` `#contest` `@subquadratic`).

---

## Quickstart (For Beginners & Developers)

Zero external `npm` dependencies. Requires **[Node.js 20 or newer](https://nodejs.org/)** (and `git` on `PATH` for GitHub cloning and read-only `git apply --check` dry-runs).

### Option 1 — 1-Click Desktop App Window (Recommended for Beginners)
Download the ready-to-run package (**[`RepoAtlas-v1.1.0.zip`](https://github.com/bmubook/repo-atlas/releases/latest/download/RepoAtlas-v1.1.0.zip)** · [All Releases](https://github.com/bmubook/repo-atlas/releases/latest)), extract it, and double-click the launcher for your OS:
- **Windows:** Double-click [`Start-RepoAtlas.bat`](./Start-RepoAtlas.bat)
- **macOS:** Double-click [`Start-RepoAtlas.command`](./Start-RepoAtlas.command)
- **Linux:** Run [`./start-repoatlas.sh`](./start-repoatlas.sh)

It verifies Node.js ≥ 20, starts the local server on `127.0.0.1` (automatically picking a free port if `4173` is busy), and opens RepoAtlas cleanly in a standalone desktop-style app window.

### Option 2 — Install as a Desktop App via Browser (PWA)
Once running on `http://127.0.0.1:4173` (use `127.0.0.1` consistently so `localStorage` preferences stay on one origin), click the **Install RepoAtlas** icon in Chrome or Microsoft Edge's address bar to add a native desktop shortcut (0 MB overhead, no OS security warnings).

### Option 3 — Terminal / Instant Run via `npx`
Run straight from GitHub without manually installing dependencies:
```bash
npx github:bmubook/repo-atlas
```
Or clone locally and start (`node server.js` starts the HTTP server directly without opening a browser tab; `node cli.js start` adds `--port`, `--app`, and auto-browser-launch options):
```bash
git clone https://github.com/bmubook/repo-atlas.git
cd repo-atlas
node server.js
```
Then open:
```text
http://127.0.0.1:4173
```

---

## 30-Second Setup & Bundled Demo Mode

1. **Try Immediately Without an API Key:** Click **Explore demo workspace first (no API key needed)** on the welcome screen to inspect the bundled 5-project [`demo-workspace/`](./demo-workspace/README.md), test BPE token sizing, folder breakdown, local secret redaction, and zero-token template export right away. (Running Savant 1.4 analysis, Snap 1.3 gate, or Cached Chat requires adding your SubQ API key via **SubQ API & GitHub** in the top bar.)
2. **Connect SubQ Savant 1.4 (BYOK — Bring Your Own Key):** Click **Open SubQ API Keys (`https://console.subq.ai/api-keys`)**, create a named key (`Create New API Key`), paste it into RepoAtlas, and click **Test connection & continue**. Keys are saved locally in `.env` (git-ignored, `0600` permissions on POSIX) or session memory only.
3. **Connect GitHub (Optional):**
   - Click **Create GitHub Token (pre-filled)** (`repo` + `read:user` scopes), paste your token to inventory public, private, and archived repos — or authenticate once with `gh auth login`,
   - Or fetch public repos by username or inspect a single repository URL with no token required.

---

## Core Capabilities

- **Cross-Platform Local & IDE Discovery (`src/discovery.js`):**
  - **Smart Auto-Detect:** Reads workspace histories from Antigravity, Cursor, VS Code, Windsurf, Claude Code (`.claude.json` & transcripts), Git safe-directories, and common developer folders across Windows, macOS, and Linux.
  - **Live Full-PC Scan (All Drives):** Non-blocking breadth-first scan with per-drive progress, live path indicator, instant **Stop & keep results**, and OS-aware skipping (`node_modules`, `.venv`, `~/Library`, system directories). Optional **Smart AI Triage** (disabled by default so no folder metadata leaves your PC unless you opt in) uses Savant to flag SDKs, backups, and stale duplicates before packing.
  - **Folder Breakdown & Slice Sorter:** Inspect oversized monorepos folder-by-folder and exclude archives/backups to stay under Savant's 3.5M packing budget.
- **Zero-RAG Context Packer & Auto-Split `≤ 3.5M` (`src/packer.js`):**
  - Fast zero-dependency BPE token estimation, fair water-filling per-project token allocation, and one-click **Auto-Split (≤ 3.5M)** batch execution that keeps duplicate twins and cross-layer pairs (`*-web` + `*-api`) together, followed by **Cross-Batch Synthesis** (`POST /api/analyze/synthesize-batches`).
- **4 Lenses on Savant Prompt Cache (`src/savant.js`):**
  - **Portfolio Intelligence** (readiness, true vs. stubbed features, cloud bindings, blockers),
  - **Reusable Templates & Copy Comparison** (duplicate verdicts + salvageable utilities),
  - **Deep Security & Bug Audit** (run on full cache or target any single repository directly inside the **Deep Audit** tab),
  - **Production & Launch Readiness** + **Follow-Up Cached Chat** (`$0.01 / 1M` cached tokens) with live SSE streaming telemetry.
- **v1.1.0 — SubQ Snap 1.3 System One Instant Launch Gate (`src/snap.js`, `POST /v1/systemone`, `$0.04 / 1M` input, `$0` output):** Evaluates selected repositories in parallel using SubQ System One's structured **`noul`** (binary yes/no probability), **`choice`**, and **`score`** questions (`production_ready`, `needs_deep_security_xray`, `recommended_action`, `security_risk`, `code_maturity`) with confidence percentages.
- **v1.1.0 — Cached Unified Diff Patch Engine & Read-Only `git apply --check` (`POST /api/generate-patch`, `POST /api/patch/check`):** Reuses Savant 1.4's warm Prompt Cache (`< 1¢`) to generate downloadable `.patch` fixes for security/bug findings and cross-repo module transplants, verified via read-only `git apply --check` without modifying user files, plus scoped **AI Agent Handoff (`.md`)** exports.
- **Interactive SVG Architecture Map + Reusable Template Exporter (`src/templates.js`):**
  - Zoomable multi-layer graph linking projects, AI tools, and shared modules, plus one-click export to `exported-templates/` with inline secret redaction and `SONNET_HANDOFF_PROMPT.md` (a ready-to-paste handoff prompt for external coding agents like Claude Sonnet, Cursor, or Antigravity).
- **Persistent Disk Reports:**
  - Automatically saves the latest portfolio & Deep X-Ray analyses into `reports/` so a browser refresh never loses your work (**Load last saved report**), plus **Markdown (`.md`)** and **JSON (`.json`)** exports.
- **Accessible & Multilingual (WCAG 2.2 AAA + i18n):**
  - Light (default), Auto (device), and Dark themes with ≥ 7:1 text contrast, 44px interactive targets, full keyboard navigation, screen-reader support, and full LTR/RTL localization in **English**, **العربية**, **Français**, and **Español** (UI fonts load Google Fonts optionally with full system-font fallback).

---

## Security & Privacy Architecture

- **100% Local Processing (Until You Trigger an AI Call):** Runs exclusively on `127.0.0.1` with DNS-rebinding (`Host`) verification across all API routes, strict same-port `Origin` / `Sec-Fetch-Site` CSRF protection, `X-Frame-Options: DENY`, and `frame-ancestors 'none'`. UI fonts load optionally from Google Fonts with local system fallbacks; source code never leaves your machine unless you invoke a Savant/Snap/Triage action.
- **Automatic Local Secret Redaction (`src/packer.js` & `src/templates.js`):** Automatically skips `.env*`, `.dev.vars*`, `secrets/`, `keys/`, `certs/`, `.ssh/`, `.aws/`, `serviceAccount*.json`, `kubeconfig`, `.npmrc`, `.pem`/`.key`/`.jks`/`.keystore`, and scrubs `sk-`, `subq_`, `ghp_`/`github_pat_`/`ghs_`/`ghr_`, `AKIA...`, `AWS_SECRET_ACCESS_KEY`, `Basic` auth, webhooks, JWTs, PEM private keys, and DB/HTTP URLs containing credentials *before* any payload reaches Savant or exported templates.
- **Strict Path & Command Safety:** Git clone URLs are strictly derived from validated `owner/repo` slugs (with `--`, `protocol.file.allow=never`, empty `core.hooksPath`, `core.fsmonitor=false`, and `https://github.com/`-scoped auth headers); symlinks and UNC network paths (`\\...` and `//...`) are rejected across discovery, packing, templates, breakdown, and patch checking.

---

## CLI Usage

The CLI reads `SUBQ_API_KEY` and `GITHUB_TOKEN` from `.env` (in the RepoAtlas directory) or your shell environment variables:

```bash
# Start web dashboard (default: opens browser cleanly)
node cli.js start [--port 4173] [--app] [--no-open]

# Discover local AI-built projects
node cli.js discover
node cli.js discover ./demo-workspace --json

# Reconcile GitHub account repos with local folders
node cli.js github [username]

# Run Portfolio Brain from terminal
SUBQ_API_KEY=subq_... node cli.js portfolio ./demo-workspace --effort low --lang en

# Run Deep X-Ray audit on a single repository
SUBQ_API_KEY=subq_... node cli.js inspect ./demo-workspace/pulse-api --effort high
```

---

## Verification

Run the automated test suite (`0` external dependencies):
```bash
npm test
```

## License

Released under the [MIT License](./LICENSE).
