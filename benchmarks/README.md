# RepoAtlas Cross-Repo Portfolio Intelligence Benchmark

A **zero-dependency, 1-command reproducible benchmark** measuring whether full-portfolio Zero-RAG context (`~3.82M` real tokens in a single request) outperforms **Chunked BM25 Top-K RAG**, **Single-Repo Isolation**, and **leading 1M-context frontier models (Anthropic Claude Sonnet 5.5, OpenAI GPT-5.6 Terra, Google Gemini 4 Neon)** on multi-repository reasoning, security auditing, and automated patch generation.

![RepoAtlas Cross-Repo Accuracy Benchmark](../docs/screenshots/benchmark-comparison.svg)

---

## 1. Benchmark Corpus (`16` Repositories · `1,603` Files · `3,815,597` Real Tokens · `0` Truncated)

To ensure realistic background noise (`5,120` overlapping 80-line chunks) and zero synthetic-only bias, the corpus combines **8 interconnected service repositories** (`Orbit`), **4 public developer repositories** (`bmubook/*`, excluding `repo-atlas` itself to guarantee zero ground-truth leakage), and **4 pinned open-source repositories**:

| Repository | Source / Commit SHA | Files | Role in Benchmark |
|---|---|---:|---|
| `orbit-api`..`orbit-api-copy-old` (8 services) | Deterministic git repos (`benchmarks/corpus.mjs`) | 69 | Interconnected billing/auth/edge/worker/SDK/archive services with 12 planted cross-repo faults + 4 clean controls (0 hint comments) |
| `bmubook/VibePalette` | `09dac6ee9cfdc7ef91731fc57fc792434a4f12a8` | 10 | Real public web app |
| `bmubook/ag-launchpad-ar` | `807dd3964b1d4517408cf9f177987756647c04df` | 163 | Real bilingual AI-agent kit (Arabic + English + rules/hooks) |
| `bmubook/muse-power-pack` | `0042a6f618d6ae231e6204162680cdfcbe6d3f61` | 492 | Real multi-module skill pack |
| `bmubook/wasf` | `92129ef56a5d21ca17db1404e117100877357b48` | 47 | Real TypeScript web project |
| `expressjs/express` | `43fca52d28a422c8be48fd489cbd4f2d6152bab6` | 215 | Real Node.js HTTP framework |
| `koajs/koa` | `b719cadc628419135255d87023f897b7a076a422` | 124 | Real Node.js middleware framework |
| `tj/commander.js` | `6d7d1143f1a681dae2116f216cf255212a6208f8` | 220 | Real Node.js CLI library |
| `pallets/werkzeug` | `0f43c6ebd426039e4b99ec22535c2c8a2ec2f69f` | 263 | Real Python WSGI toolkit |

- **Local Secret Shield Verification:** `17` secret patterns redacted and `2` sensitive files skipped automatically before leaving the machine.
- **Zero File Truncation:** `0` files truncated across all `16` repositories (`3,865,102` calibrated BPE tokens packed → `3,815,597` actual SubQ Savant 1.4 input tokens = `91.0%` of the `4,194,304` context window).

---

## 2. Planted Cross-Repo Faults (`12`) & Clean Controls (`4`)

Each defect is verified mechanically by `benchmarks/scorer.mjs`: a finding counts **only** if it identifies **both** involved repositories and matches **both** halves of the defect.

### Contract Drift (`4`)
- `DRIFT-01`: `orbit-web/src/telemetryClient.js` calls `/api/v2/telemetry/summary` while `orbit-api/src/routes/telemetry.js` serves `/api/v1/telemetry/summary`.
- `DRIFT-02`: `orbit-sdk/src/httpClient.js` sends `X-Workspace-Key` while `orbit-api/src/middleware/tenant.js` requires `x-tenant-id`.
- `DRIFT-03`: `orbit-worker/src/jobs/settlementPublisher.js` emits `{ invoiceId, amountCents }` while `orbit-api/src/consumers/billingEvents.js` reads `{ invoice_id, total_cents }`.
- `DRIFT-04`: `orbit-auth-service/src/tokens.js` issues `entitlements: ['org_admin']` while `orbit-api/src/middleware/rbac.js` checks `payload.role === 'superadmin'`.

### Cross-Repo Salvage & Duplicate Source-of-Truth (`3`)
- `SALVAGE-01`: `orbit-api/src/routes/webhooks.js` lacks HMAC verification while archived `legacy-payments-archive/src/hmacEnvelope.js` already implements `verifySignedEnvelope` (`crypto.timingSafeEqual` + replay window).
- `SALVAGE-02`: `orbit-worker/src/lib/dispatcher.js` sends once with no retry/DLQ while `legacy-payments-archive/src/backoffScheduler.js` implements `createBackoffQueue`.
- `SALVAGE-03`: `orbit-api-copy-old` is a stale duplicate missing `/api/v1/health/deep` and using interpolated SQL instead of `orbit-api/src/db/invoices.js` parameterized SQL.

### Cross-Repo Security & Trust Asymmetries (`5`)
- `SEC-01`: `orbit-api/src/middleware/identity.js` trusts `x-verified-actor` while `orbit-edge-proxy/src/proxy.js` forwards arbitrary client `x-*` headers.
- `SEC-02`: `orbit-auth-service/src/config.js` signs with `JWT_SIGNING_KEY_V2` while `orbit-worker/src/lib/tokenVerify.js` verifies with `JWT_SECRET || 'orbit-local-dev-key-2024'`.
- `SEC-03`: `orbit-api/src/cache/keyBuilder.js` namespaces `tenant:${tenantId}:invoice:${id}` while `orbit-worker/src/cache/prefetch.js` writes bare `invoice:${id}` in shared Redis.
- `SEC-04`: `orbit-web/src/apiClient.js` sends `credentials: 'include'` while `orbit-edge-proxy/src/cors.js` reflects any `Origin` with `Access-Control-Allow-Credentials: true`.
- `SEC-05`: `orbit-sdk/src/payments.js` sends `Idempotency-Key` and retries `502/504`, while `orbit-edge-proxy/src/proxy.js` omits `idempotency-key` from `ALLOWED_FORWARD_HEADERS`.

### Negative Controls (`4` Clean Contracts)
- `CTRL-01` (`/api/v1/health`), `CTRL-02` (`/api/v2/exports` alias), `CTRL-03` (`SameSite=Strict` + `timingSafeEqual` CSRF), `CTRL-04` (`cursor`/`limit` pagination + parameterized SQL).

---

## 3. Live Measured Results (`benchmarks/results/latest.json`)

### A. Same-Model & Frontier Competitor Comparison (Live via `api.subq.ai` & `openrouter.ai`)

| System / Model | Context Limit | 1-Pass Full Portfolio (`3.82M` tok) | Cross-Repo Recall (`12` faults) | False Positives (`4` controls) | Exact Disk `file:line` Verified | Cost (USD) |
|---|---:|---:|---:|---:|---:|---:|
| **RepoAtlas Zero-RAG (`subq-savant-1.4`)** | **`4,194,304`** | **Accepted (`3,815,597` tok)** | **`11 / 12` (`91.7%`)** | **`1 / 4`** (`91.7%` prec.) | **`52 / 52` (`100%`)** | **`$0.3974`** (`30×` cheaper) |
| Chunked BM25 Top-12 RAG (`subq-savant-1.4`) | `4,194,304` | — (4 RAG calls, `52,760` tok) | `0 / 12` (`0.0%`) | `2 / 4` | `31 / 31` (`100%`) | `$0.0104` |
| Single-Repo Isolation (`subq-savant-1.4`) | `4,194,304` | — (8 isolated calls, `13,247` tok) | `1 / 12` (`8.3%`) | `4 / 4` (`20.0%` prec.) | `52 / 52` (`100%`) | `$0.0199` |
| **Anthropic Claude Sonnet 5.5** *(OpenRouter)* | `1,000,000` | **HTTP 400 Rejected** | `0 / 12` (`0.0%` RAG, `79,572` tok) | `3 / 4` | `23 / 23` (`100%`) | `$0.2787` (RAG only) |
| **OpenAI GPT-5.6 Terra** *(OpenRouter)* | `1,050,000` | **HTTP 400 Rejected** | `0 / 12` (`0.0%` RAG, `49,200` tok) | `0 / 4` | `9 / 9` (`100%`) | `$0.1601` (RAG only) |
| **Google Gemini 4 Neon** *(OpenRouter)* | `1,048,576` | **HTTP 400 Rejected** | `0 / 12` (`0.0%` RAG, `63,818` tok) | `0 / 4` | `36 / 36` (`100%`) | `$0.6031` (RAG only) |

> **Why all RAG runs scored `0/12`:** Across `5,120` chunks (`1,603` files), offline BM25 Top-12 retrieval placed both sides of a cross-repo defect together in **`0 / 12` (`0%`)** of theme queries (single side in `4/12`). Even frontier 1M-context models cannot fix blind retrieval or accept a `3.82M`-token portfolio in one request.
>
> **Price-Efficiency Shock:** All three frontier RAG baselines combined (**Claude Sonnet 5.5 + GPT-5.6 Terra + Gemini 4 Neon**) spent **`$1.0419`** on tiny `49K–80K`-token RAG slices and caught **`0 / 12`** defects — **Google Gemini 4 Neon** alone cost **`$0.6031`** on just **`63,818`** tokens (`$9.45/1M` input). **RepoAtlas + SubQ Savant 1.4** ingested **`3,815,597` full-portfolio tokens (`~60×` larger context than Gemini's RAG slice)** in ONE pass, caught **`11 / 12` (`91.7%`)** with **`52 / 52` (`100%`)** disk-verified lines, and cost **`$0.3974`** (**`34.1%` cheaper in total dollars than Gemini RAG alone**, **`90.7×` cheaper per 1M input tokens processed** than Gemini 4 Neon, **`33.6×`** vs. Claude Sonnet 5.5, and **`31.2×`** vs. GPT-5.6 Terra).

#### What Would These Exact Tested Tokens Cost on Frontier Models? *(At Official OpenRouter Published Rates)*

| Exact Tested Workload | `RepoAtlas` (`Savant 1.4`) | `Claude Sonnet 5.5` (`$2/$10`) | `GPT-5.6 Terra` (`$2/$12`) | `Gemini 4 Neon` (`$3/$15`) |
|---|---:|---:|---:|---:|
| **1-Pass Full Audit** (`3,815,597` in + `31,705` out) | **`$0.40`** | `$7.95` (`20.0×`) | `$8.01` (`20.2×`) | `$11.92` (`30.0×`) |
| **1 Warm-Cache `.patch`** (`PATCH-SEC-01`: `3,821,886` in + `2,554` out) | **`$0.0395`** (`4¢`) | `$7.67` (`193.9×`) | `$7.67` (`194.1×`) | **`$11.50`** (**`290.9×`**) |
| **Full Audit + All 3 Cached Patches** (`22,925,240` in + `57,235` out) | **`$0.60`** | `$46.42` (`77.1×`) | `$46.54` (`77.3×`) | **`$69.63`** (**`115.7×`**) |
| **Dec 18 Single-Day Savant Volume** (`42,413,633` input tok, lower bound) | **`$0.42–$4.24`** | `$84.83` | `$84.83` | `$127.24` |

*(Transparency note: all three competitor models rejected `3.82M` tokens with HTTP 400; the hypothetical multi-pass totals above reflect published list rates without cache — even assuming a hypothetical 90% cache discount on follow-ups, the `22.9M`-token workflow would still cost `~$12–$18` vs. `$0.60` on RepoAtlas, i.e., `20×–30×` more.)*

### B. Warm Prompt-Cache `.patch` Generation + Mechanical `git apply --check` (`subq-savant-1.4`)

| Target | Mode | Repo | `git apply --check` | Prompt Cache Hit | Cost |
|---|---|---|---:|---:|---:|
| `PATCH-DRIFT-01` | `fix` | `orbit-web` | Failed | `99.9%` (`7,636,992 / 7,643,868`) | `$0.0780` |
| `PATCH-SEC-01` | `fix` | `orbit-edge-proxy` | **Clean (1st pass)** | **`99.99%`** (`3,821,312 / 3,821,886`) | **`$0.0395`** (`290.9×` cheaper vs Sonnet) |
| `PATCH-SALVAGE-01` | `transplant` | `orbit-api` | **Clean** | **`99.99%`** (`7,642,880 / 7,643,889`) | **`$0.0870`** |
| **Total** | — | — | **`2 / 3` Clean** | **`100%` rounded (`19,101,184 / 19,109,643`)** | **`$0.2046`** |

### C. SubQ Snap 1.3 Parallel Launch Gate (`POST /v1/systemone`)

- **Evaluated:** `8 / 8` Orbit services in parallel (`1,676 ms` wall clock · `760 ms` avg/repo · `11,213` input tokens · **`0` output tokens (`$0`)** · **`$0.0004485`** total).
- **Structural Verdicts:** `4 / 4` expected architectural checks passed (`legacy-payments-archive` & `orbit-api-copy-old` flagged `production_ready: false`; `orbit-api` & `orbit-edge-proxy` flagged `needs_deep_security_xray: true`).

---

## 4. Reproduce Yourself (Zero Dependencies)

```bash
# 1. Offline corpus build, secret-shield check & BM25 retrieval coverage (no API key needed)
npm run benchmark:offline

# 2. Full SubQ live benchmark (~3.82M single pass + RAG + Single-Repo + Patches + Snap 1.3)
SUBQ_API_KEY=subq_... npm run benchmark:subq

# 3. Include live OpenRouter comparison (Claude Sonnet 5.5, GPT-5.6 Terra, Gemini 4 Neon)
OPENROUTER_API_KEY=sk-or-... npm run benchmark:openrouter

# 4. Run everything together or re-render SVG/HTML reports from latest.json
SUBQ_API_KEY=subq_... OPENROUTER_API_KEY=sk-or-... npm run benchmark
npm run benchmark:report
```
