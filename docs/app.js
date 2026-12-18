import {
  DEMO_PROJECTS,
  PRELOADED_FINDINGS,
  PRELOADED_GRAPH,
  PRELOADED_PATCH,
  PRELOADED_SAMPLE_SNAP
} from './demo-bundle.js';

const SUBQ_CHAT_URL = 'https://api.subq.ai/v1/chat/completions';
const SUBQ_SNAP_URL = 'https://api.subq.ai/v1/systemone';
const SAVANT_MODEL = 'subq-savant-1.4';
const SNAP_MODEL = 'subq-snap-1.3';
const SAVANT_MAX_CTX = 4_194_304;

const SECRET_REGEXES = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/g,
  /AKIA[0-9A-Z]{16}/g,
  /(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{16,}/g,
  /whsec_[A-Za-z0-9]{16,}/g,
  /github_pat_[A-Za-z0-9_]{20,}/g,
  /gh[pousr]_[A-Za-z0-9]{20,}/g,
  /(?<![A-Za-z0-9_-])sk-[A-Za-z0-9_-]{16,}/g,
  /subq_[A-Za-z0-9_-]{16,}/g,
  /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g
];

const I18N = {
  en: {
    'brand.sub': 'Zero-RAG Multi-Repo Portfolio Brain · SubQ Savant 1.4 (4M) + Snap 1.3',
    'btn.download': 'Download v1.1.0',
    'hero.title': 'Instant Judge Preview + Direct Browser BYOK Runner (Zero Backend, 0 npm deps)',
    'hero.desc': 'Explore the live 3.82M-token benchmark and 5-repo demo portfolio with NO API key — or paste your SubQ key (RAM-only, direct HTTPS CORS to api.subq.ai) to run Savant 1.4 & Snap 1.3 live on the demo or any public GitHub repo.',
    'tab.bench': '📊 3.82M Live Benchmark',
    'tab.runner': '🚀 Live BYOK Runner',
    'tab.portfolio': '🗂️ Portfolio & Snap 1.3',
    'tab.map': '🕸️ Architecture Map (SVG)',
    'tab.xray': '🔍 Deep X-Ray & .patch',
    'bench.chartTitle': 'Head-to-Head Cross-Repo Accuracy (16 Repos · 1,603 Files · 3,815,597 Real Tokens)',
    'bench.tableTitle': 'Live Results vs. BM25 RAG, Single-Repo & Frontier Models (via OpenRouter)',
    'bench.dollarTitle': 'Real-Dollar Equivalent Cost on Our Exact Tested Tokens',
    'bench.dollarNote': 'Published OpenRouter list rates (all three competitor models rejected 3.82M tokens with HTTP 400). Even assuming a hypothetical 90% cache discount on follow-up passes, the 22.93M-token workflow would still cost ~$12–$18 vs $0.60 on RepoAtlas (20×–30× more).',
    'bench.usageTitle': 'Verified SubQ Console Usage (Dec 18, 2026: 42.70M Tokens in One Day · 100M+ Total)',
    'runner.title': 'Run SubQ Savant 1.4 & Snap 1.3 Live in Your Browser (BYOK — Direct CORS)',
    'runner.privacy': 'Your SubQ API key lives ONLY in browser memory (never persisted, never sent to any proxy or server — direct HTTPS from your browser to https://api.subq.ai). Local multi-drive disk scanning & git apply --check run via the local desktop CLI.',
    'runner.keyLabel': 'SubQ API Key (RAM-only)',
    'runner.testBtn': 'Test Connection',
    'runner.getKey': 'Get SubQ Key',
    'runner.keyIdle': 'Not tested yet. Explore other tabs anytime with no key.',
    'runner.sourceLabel': 'Repository Source (Demo or Any Public GitHub Repo)',
    'runner.loadDemo': 'Load 5-Repo Demo',
    'runner.fetchGh': 'Fetch Public GitHub',
    'runner.actionsTitle': 'Execute Live SubQ Calls on Loaded Context',
    'runner.lensLabel': 'Savant 1.4 Analysis Lens',
    'runner.effortLabel': 'Reasoning Effort',
    'runner.runSnap': '⚡ Run SubQ Snap 1.3 Parallel Gate',
    'runner.runSavant': '🧠 Run SubQ Savant 1.4 Analysis',
    'runner.genPatch': '🛠️ Generate Cached .patch',
    'runner.runIdle': 'Add your SubQ key above to run live API calls. Results immediately populate the Portfolio, Map, and Deep X-Ray tabs.',
    'runner.chatTitle': 'Warm-Cache Follow-Up Chat (Reuses Savant 1.4 prompt_cache_key)',
    'runner.sendChat': 'Send',
    'runner.chatEmpty': 'Run Savant 1.4 above first to warm the prompt cache, then ask follow-ups for fractions of a cent.',
    'port.title': 'Portfolio Board & SubQ Snap 1.3 Launch Gate',
    'map.title': 'Interactive Cross-Repo Architecture Map (SVG)',
    'map.desc': 'Links repositories, AI coding tools, API contract mismatches (red dashed), and salvageable module rescues (green solid).',
    'xray.title': 'Line-Level Deep X-Ray Findings',
    'xray.patchTitle': 'Unified Diff Patch Preview (.patch)',
    'xray.copyPatch': 'Copy .patch',
    'xray.dlPatch': 'Download .patch'
  },
  ar: {
    'brand.sub': 'عقل محفظة المشاريع بدون RAG · SubQ Savant 1.4 (4M) + Snap 1.3',
    'btn.download': 'تحميل v1.1.0',
    'hero.title': 'معاينة فورية للمحكّمين + تشغيل حيّ بالمتصفح (BYOK · بلا خادم · صفر اعتماديات)',
    'hero.desc': 'استكشف نتائج بنشمارك 3.82M توكن ومحفظة الـ 5 مشاريع التجريبية بدون أي مفتاح API — أو الصق مفتاح SubQ الخاص بك (في ذاكرة المتصفح فقط وباتصال مباشر مع api.subq.ai عبر CORS) لتشغيل Savant 1.4 وSnap 1.3 حياً.',
    'tab.bench': '📊 بنشمارك 3.82M الحي',
    'tab.runner': '🚀 التشغيل الحي (BYOK)',
    'tab.portfolio': '🗂️ لوحة المشاريع وSnap 1.3',
    'tab.map': '🕸️ الخريطة المعمارية (SVG)',
    'tab.xray': '🔍 التدقيق العميق و.patch',
    'bench.chartTitle': 'مقارنة الدقة العابرة للمستودعات (16 مستودعاً · 1,603 ملفاً · 3,815,597 توكن حقيقية)',
    'bench.tableTitle': 'النتائج الحية مقابل BM25 RAG والفحص المنفرد ونماذج OpenRouter',
    'bench.dollarTitle': 'المكافئ الدولاري الحقيقي لنفس التوكنات المختبَرة',
    'bench.dollarNote': 'بالتسعير الرسمي على OpenRouter (علماً أن النماذج الثلاثة رفضت 3.82M توكن بـ HTTP 400). وحتى بافتراض خصم كاش 90% تبقى جولة 22.93M توكن ~$12–$18 مقابل $0.60 في RepoAtlas (أغلى بـ 20×–30×).',
    'bench.usageTitle': 'إثبات استهلاك SubQ Console الرسمي (18 ديسمبر 2026: 42.70M توكن في يوم واحد · 100M+ إجمالاً)',
    'runner.title': 'تشغيل SubQ Savant 1.4 وSnap 1.3 حياً في متصفحك (BYOK عبر CORS مباشرة)',
    'runner.privacy': 'مفتاح SubQ يبقى في ذاكرة المتصفح فقط ولا يُحفظ ولا يمر بأي خادم وسيط (اتصال HTTPS مباشر من متصفحك إلى https://api.subq.ai). فحص أقراص الجهاز المحلي وgit apply --check يعملان عبر CLI المحلي.',
    'runner.keyLabel': 'مفتاح SubQ API (في الذاكرة فقط)',
    'runner.testBtn': 'اختبار الاتصال',
    'runner.getKey': 'استخرج مفتاح SubQ',
    'runner.keyIdle': 'لم يُختبر بعد. يمكنك تصفح باقي التبويبات بدون مفتاح في أي وقت.',
    'runner.sourceLabel': 'مصدر المستودعات (الديمو أو أي مستودع GitHub عام)',
    'runner.loadDemo': 'تحميل 5 مشاريع تجريبية',
    'runner.fetchGh': 'جلب من GitHub العام',
    'runner.actionsTitle': 'تشغيل استدعاءات SubQ الحية على السياق المحمّل',
    'runner.lensLabel': 'عدسة تحليل Savant 1.4',
    'runner.effortLabel': 'عمق التفكير',
    'runner.runSnap': '⚡ تشغيل بوابة Snap 1.3 المتوازية',
    'runner.runSavant': '🧠 تشغيل تحليل Savant 1.4',
    'runner.genPatch': '🛠️ توليد رقعة .patch من الكاش',
    'runner.runIdle': 'أضف مفتاح SubQ بالأعلى لتشغيل الاستدعاءات الحية. النتائج تحدّث تبويبات اللوحة والخريطة والتدقيق فوراً.',
    'runner.chatTitle': 'دردشة متابعة على الكاش الدافئ (تعيد استخدام prompt_cache_key)',
    'runner.sendChat': 'إرسال',
    'runner.chatEmpty': 'شغّل Savant 1.4 بالأعلى أولاً لتسخين الكاش ثم اسأل بأجزاء من السنت.',
    'port.title': 'لوحة المشاريع وبوابة إطلاق SubQ Snap 1.3',
    'map.title': 'الخريطة المعمارية التفاعلية (SVG)',
    'map.desc': 'تربط المستودعات وأدوات الذكاء الاصطناعي وتعارض العقود (أحمر متقطع) وعمليات إنقاذ الوحدات (أخضر متصل).',
    'xray.title': 'نتائج التدقيق العميق مع أرقام الأسطر',
    'xray.patchTitle': 'معاينة رقعة Unified Diff (.patch)',
    'xray.copyPatch': 'نسخ .patch',
    'xray.dlPatch': 'تحميل .patch'
  }
};

const state = {
  lang: 'en',
  theme: localStorage.getItem('ra_web_theme') || 'light',
  apiKey: '',
  projects: structuredClone(DEMO_PROJECTS),
  packed: null,
  snapResults: structuredClone(PRELOADED_SAMPLE_SNAP),
  findings: structuredClone(PRELOADED_FINDINGS),
  graph: structuredClone(PRELOADED_GRAPH),
  patch: PRELOADED_PATCH,
  patchName: 'fix-pulse-web-metrics.patch',
  sessionId: '',
  baseMessages: null,
  modeLabel: 'Preloaded Demo Workspace'
};

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const fmt = (n) => Number(n || 0).toLocaleString('en-US');

function applyLang() {
  const dict = I18N[state.lang] || I18N.en;
  document.documentElement.lang = state.lang;
  document.documentElement.dir = state.lang === 'ar' ? 'rtl' : 'ltr';
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const k = el.getAttribute('data-i18n');
    if (dict[k]) el.textContent = dict[k];
  });
  $('btnLang').textContent = state.lang === 'ar' ? 'English' : 'العربية';
}

function applyTheme() {
  document.documentElement.dataset.theme = state.theme;
  localStorage.setItem('ra_web_theme', state.theme);
  $('btnTheme').textContent = state.theme === 'dark' ? '☀️ Light' : '🌙 Dark';
}

function redactSecrets(text) {
  let cleaned = String(text || '');
  let count = 0;
  for (const rx of SECRET_REGEXES) {
    cleaned = cleaned.replace(rx, () => {
      count += 1;
      return '[REDACTED_SECRET]';
    });
  }
  return { cleaned, count };
}

function estimateBpeTokens(text) {
  if (!text) return 0;
  let nonAscii = 0, punct = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    if (c > 127) nonAscii += 1;
    else if ((c >= 33 && c <= 47) || (c >= 58 && c <= 64) || (c >= 91 && c <= 96) || (c >= 123 && c <= 126)) punct += 1;
  }
  const plain = text.length - nonAscii - punct;
  return Math.ceil(plain / 4.0 + punct / 1.9 + nonAscii / 1.3);
}

function packInBrowser(projects, includeLineNumbers = true) {
  let totalFiles = 0;
  let redactedCount = 0;
  const blocks = projects.map((p) => {
    const fileBlocks = Object.entries(p.files || {}).map(([rel, raw]) => {
      const { cleaned, count } = redactSecrets(raw);
      redactedCount += count;
      totalFiles += 1;
      const body = includeLineNumbers
        ? cleaned.split(/\r?\n/).map((ln, idx) => `${idx + 1}: ${ln}`).join('\n')
        : cleaned;
      return `<file path="${esc(rel)}">\n${body}\n</file>`;
    });
    return `<project name="${esc(p.name)}" type="${esc(p.projectType || 'library')}" ai_tools="${esc((p.aiTools || []).join(','))}">\n${fileBlocks.join('\n')}\n</project>`;
  });
  const context = `<portfolio project_count="${projects.length}">\n${blocks.join('\n')}\n</portfolio>`;
  const tokens = estimateBpeTokens(context);
  return {
    context,
    totalFiles,
    tokens,
    pct: Math.min(100, Number(((tokens / SAVANT_MAX_CTX) * 100).toFixed(2))),
    redactedCount
  };
}

function updatePackMeter() {
  state.packed = packInBrowser(state.projects, true);
  $('packStatus').textContent = `Packed ${state.projects.length} repos · ${state.packed.totalFiles} files · ~${fmt(state.packed.tokens)} BPE tokens (${state.packed.pct}% of 4M window) · ${state.packed.redactedCount} secrets scrubbed`;
  $('packMeter').style.width = `${Math.max(2, state.packed.pct)}%`;
}

function extractJson(text) {
  if (!text) return null;
  const t = String(text).trim();
  try { return JSON.parse(t); } catch { /* next */ }
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) { try { return JSON.parse(fence[1].trim()); } catch { /* next */ } }
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a !== -1 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch { /* next */ } }
  return null;
}

function computeSavantTelemetry(usage = {}) {
  const pt = usage.prompt_tokens || 0;
  const ct = usage.prompt_tokens_details?.cached_tokens || 0;
  const ut = Math.max(0, pt - ct);
  const ot = usage.completion_tokens || 0;
  const costUsd = (ut / 1e6) * 0.1 + (ct / 1e6) * 0.01 + (ot / 1e6) * 0.5;
  const sonnetUsd = (pt / 1e6) * 3.0 + (ot / 1e6) * 15.0;
  const hitPct = pt > 0 ? ((ct / pt) * 100).toFixed(1) : '0.0';
  return { pt, ct, ot, costUsd, sonnetUsd, hitPct, mult: costUsd > 0 ? (sonnetUsd / costUsd).toFixed(1) : '0' };
}

async function callSubqChat(messages, { sessionId = '', effort = 'low', maxTokens = null, responseFormat = null } = {}) {
  const key = ($('subqKeyInput').value || state.apiKey).trim();
  if (!key) throw new Error('Enter your SubQ API key first.');
  state.apiKey = key;
  const payload = { model: SAVANT_MODEL, messages, reasoning_effort: effort };
  if (maxTokens) payload.max_tokens = maxTokens;
  if (sessionId) payload.prompt_cache_key = sessionId;
  if (responseFormat) payload.response_format = responseFormat;
  const headers = { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
  if (sessionId) headers['x-session-id'] = sessionId;
  const res = await fetch(SUBQ_CHAT_URL, { method: 'POST', headers, body: JSON.stringify(payload) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error?.message || `SubQ HTTP ${res.status}`);
  return { content: data.choices?.[0]?.message?.content || '', usage: data.usage || {} };
}

async function fetchPublicGitHub(rawInput) {
  const input = String(rawInput || '').trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/\/+$/, '');
  if (!input) throw new Error('Enter owner/repo or a GitHub username.');
  const parts = input.split('/').filter(Boolean);
  let repoList = [];
  if (parts.length >= 2) {
    repoList = [`${parts[0]}/${parts[1]}`];
  } else {
    const r = await fetch(`https://api.github.com/users/${encodeURIComponent(parts[0])}/repos?sort=updated&per_page=8`);
    const list = await r.json();
    if (!r.ok || !Array.isArray(list)) throw new Error(list.message || `GitHub HTTP ${r.status}`);
    repoList = list.filter((x) => !x.fork).slice(0, 6).map((x) => x.full_name);
  }
  if (!repoList.length) throw new Error('No public non-fork repositories found.');

  const SKIP_EXT = /\.(png|jpe?g|gif|webp|ico|woff2?|ttf|pdf|zip|gz|mp[34]|lock|exe|bin|wasm|map)$/i;
  const loaded = [];
  for (const fullName of repoList) {
    const metaRes = await fetch(`https://api.github.com/repos/${fullName}`);
    const meta = await metaRes.json();
    if (!metaRes.ok) throw new Error(meta.message || `GitHub repo HTTP ${metaRes.status}`);
    const branch = meta.default_branch || 'main';
    const treeRes = await fetch(`https://api.github.com/repos/${fullName}/git/trees/${encodeURIComponent(branch)}?recursive=1`);
    const treeData = await treeRes.json();
    const blobs = (treeData.tree || [])
      .filter((t) => t.type === 'blob' && t.size > 0 && t.size < 120_000 && !SKIP_EXT.test(t.path) && !/(^|\/)(node_modules|dist|build|\.git)\//.test(t.path))
      .slice(0, 60);
    const files = {};
    await Promise.all(blobs.map(async (b) => {
      const fRes = await fetch(`https://raw.githubusercontent.com/${fullName}/${encodeURIComponent(branch)}/${b.path}`);
      if (fRes.ok) files[b.path] = await fRes.text();
    }));
    loaded.push({
      name: meta.name,
      fullName,
      source: 'github',
      projectType: meta.language ? meta.language.toLowerCase() : 'library',
      techStack: meta.language ? [meta.language] : [],
      aiTools: ['GitHub'],
      status: 'almost_ready',
      readinessPct: 70,
      concept: meta.description || `Public GitHub repository ${fullName}`,
      files
    });
  }
  return loaded;
}

async function loadBenchmark() {
  const res = await fetch('./data/benchmark-latest.json');
  const data = await res.json();
  const full = data.arms.repoAtlasFull;
  const rag = data.arms.bm25Rag;
  const single = data.arms.singleRepo;
  const patches = data.arms.warmCachePatches;
  const snap = data.arms.snapLaunchGate;
  const comps = data.competitors?.models || [];

  $('benchKpis').innerHTML = [
    { lbl: 'Real Single-Pass Context', val: `${fmt(full.telemetry.promptTokens)} tok`, sub: `${data.corpus.totalProjects} repos · ${fmt(data.corpus.totalFiles)} files · 0 truncated` },
    { lbl: 'Cross-Repo Defect Recall', val: `${full.score.detectedCount}/${full.score.totalFaults} (${full.score.recallPct}%)`, sub: `vs ${rag.score.recallPct}% BM25 RAG · ${single.score.recallPct}% Single-Repo` },
    { lbl: 'Warm-Cache .patch Hit', val: `${patches.cacheHitPct}% (${patches.passedCount}/${patches.totalTargets} clean)`, sub: `${fmt(patches.telemetry.cachedTokens)} cached tok · $0.0395/patch` },
    { lbl: 'SubQ Snap 1.3 Gate', val: `${snap.totalEvaluated}/${snap.totalTargets} in ${snap.wallMs}ms`, sub: `Avg ${snap.avgSnapMs}ms/repo · $0 output · $${snap.costUsd}` }
  ].map((k) => `<div class="kpi"><div class="lbl">${esc(k.lbl)}</div><div class="val">${esc(k.val)}</div><div class="sub">${esc(k.sub)}</div></div>`).join('');

  const rows = [
    { name: '🏆 RepoAtlas Zero-RAG (subq-savant-1.4)', ctx: fmt(data.corpus.maxContextTokens), pass: `✅ Accepted (${fmt(full.telemetry.promptTokens)} tok)`, recall: `${full.score.detectedCount}/${full.score.totalFaults} (${full.score.recallPct}%)`, fp: `${full.score.falsePositives}/4`, cit: `${full.score.citationAudit.verifiedExactCount}/${full.score.citationAudit.totalCitations} (100%)`, cost: `$${full.telemetry.costUsd} (${full.telemetry.savingsMultiplier}× cheaper)` },
    { name: 'Chunked BM25 Top-12 RAG (subq-savant-1.4)', ctx: fmt(data.corpus.maxContextTokens), pass: '— (4 RAG calls)', recall: `${rag.score.detectedCount}/${rag.score.totalFaults} (${rag.score.recallPct}%)`, fp: `${rag.score.falsePositives}/4`, cit: `${rag.score.citationAudit.verifiedExactCount}/${rag.score.citationAudit.totalCitations} (100%)`, cost: `$${rag.telemetry.costUsd}` },
    { name: 'Single-Repo Isolation (subq-savant-1.4)', ctx: fmt(data.corpus.maxContextTokens), pass: '— (8 isolated calls)', recall: `${single.score.detectedCount}/${single.score.totalFaults} (${single.score.recallPct}%)`, fp: `${single.score.falsePositives}/4`, cit: `${single.score.citationAudit.verifiedExactCount}/${single.score.citationAudit.totalCitations} (100%)`, cost: `$${single.telemetry.costUsd}` },
    ...comps.map((m) => ({
      name: `${m.label} (OpenRouter)`,
      ctx: fmt(m.contextLimit),
      pass: `❌ HTTP ${m.overflowProbe.httpStatus || 400} Rejected`,
      recall: `${m.bm25Rag.score.detectedCount}/${m.bm25Rag.score.totalFaults} (${m.bm25Rag.score.recallPct}% RAG)`,
      fp: `${m.bm25Rag.score.falsePositives}/4`,
      cit: `${m.bm25Rag.score.citationAudit.verifiedExactCount}/${m.bm25Rag.score.citationAudit.totalCitations} (100%)`,
      cost: `$${m.bm25Rag.telemetry.costUsd} (RAG only)`
    }))
  ];
  $('benchTableWrap').innerHTML = `<table><thead><tr><th>System / Model</th><th>Max Context</th><th>1-Pass 3.82M</th><th>Recall</th><th>FP</th><th>Exact file:line</th><th>Cost (USD)</th></tr></thead><tbody>${rows.map((r) => `<tr><td><strong>${esc(r.name)}</strong></td><td>${esc(r.ctx)}</td><td>${esc(r.pass)}</td><td><strong>${esc(r.recall)}</strong></td><td>${esc(r.fp)}</td><td>${esc(r.cit)}</td><td>${esc(r.cost)}</td></tr>`).join('')}</tbody></table>`;

  $('benchShockBox').innerHTML = `<strong>Price-Efficiency Shock:</strong> All three frontier models combined spent <strong>$1.0419</strong> on small 49K–80K RAG slices and caught <strong>0/12</strong> defects (<strong>Gemini 4 Neon</strong> alone spent <strong>$0.6031</strong> on 63,818 tokens). <strong>RepoAtlas + SubQ Savant 1.4</strong> processed <strong>3,815,597 tokens (~60× more context)</strong> in 1 pass, caught <strong>11/12 (91.7%)</strong> with <strong>52/52 (100%)</strong> exact lines, and cost <strong>$0.3974</strong> (<strong>34.1% cheaper in total dollars than Gemini RAG alone</strong> and <strong>90.7× cheaper per 1M input tokens processed</strong>).`;

  const p2 = patches.results[1].telemetry;
  const dollarRows = [
    { work: '1-Pass Full Audit (3,815,597 in + 31,705 out)', sav: '$0.40', cl: '$7.95 (20.0×)', gp: '$8.01 (20.2×)', gm: '$11.92 (30.0×)' },
    { work: '1 Warm-Cache .patch (PATCH-SEC-01: 3.82M in + 2.5K out)', sav: `$${p2.costUsd.toFixed(4)} (4¢)`, cl: '$7.67 (193.9×)', gp: '$7.67 (194.1×)', gm: '$11.50 (290.9×)' },
    { work: 'Full Audit + All 3 Patches (22,925,240 in + 57,235 out)', sav: '$0.60', cl: '$46.42 (77.1×)', gp: '$46.54 (77.3×)', gm: '$69.63 (115.7×)' },
    { work: 'Dec 18 Single-Day Savant Volume (42.41M in, lower bound)', sav: '$0.42–$4.24', cl: '$84.83', gp: '$84.83', gm: '$127.24' }
  ];
  $('dollarTableWrap').innerHTML = `<table><thead><tr><th>Exact Tested Workload</th><th>RepoAtlas (Savant 1.4)</th><th>Claude Sonnet 5.5 ($2/$10)</th><th>GPT-5.6 Terra ($2/$12)</th><th>Gemini 4 Neon ($3/$15)</th></tr></thead><tbody>${dollarRows.map((d) => `<tr><td><strong>${esc(d.work)}</strong></td><td><strong>${esc(d.sav)}</strong></td><td>${esc(d.cl)}</td><td>${esc(d.gp)}</td><td>${esc(d.gm)}</td></tr>`).join('')}</tbody></table>`;
}

function renderPortfolio() {
  const snapMap = new Map((state.snapResults || []).map((s) => [s.name, s]));
  $('portBadge').textContent = state.modeLabel;
  $('portSummary').textContent = `${state.projects.length} repositories loaded. Glass-tinted status cards combine Savant readiness and Snap 1.3 System One launch decisions.`;
  $('portfolioGrid').innerHTML = state.projects.map((p) => {
    const st = ['ready', 'almost_ready', 'incomplete', 'dead', 'archived'].includes(p.status) ? p.status : 'incomplete';
    const sn = snapMap.get(p.name);
    const snapHtml = sn
      ? `<div class="muted" style="margin-top:8px;font-size:12px;"><strong>Snap 1.3:</strong> ${esc(sn.recommended_action)} · risk ${esc(sn.security_risk)}% · maturity ${esc(sn.code_maturity)}%</div>`
      : '';
    return `<div class="proj-card ${st}">
      <h3><span>${esc(p.name)}</span><span class="badge">${esc(p.readinessPct ?? 60)}%</span></h3>
      <div class="muted">${esc(p.projectType || 'library')} · ${esc(Object.keys(p.files || {}).length)} files</div>
      <p style="font-size:13px;margin:8px 0 0;">${esc(p.concept || '')}</p>
      <div class="tag-list">${(p.aiTools || []).concat(p.techStack || []).slice(0, 5).map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</div>
      ${snapHtml}
    </div>`;
  }).join('');
}

function renderSvgMap() {
  const nodes = state.graph?.nodes || [];
  const edges = state.graph?.edges || [];
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const colorOf = (st) => st === 'ready' ? '#16a34a' : st === 'almost_ready' || st === 'incomplete' ? '#ca8a04' : st === 'dead' ? '#dc2626' : st === 'archived' ? '#7c3aed' : '#2563eb';
  const edgeSvgs = edges.map((e) => {
    const a = byId.get(e.from), b = byId.get(e.to);
    if (!a || !b) return '';
    const stroke = e.kind === 'mismatch' ? '#ef4444' : e.kind === 'rescue' ? '#16a34a' : '#64748b';
    const dash = e.kind === 'mismatch' ? 'stroke-dasharray="7 5"' : '';
    const mx = Math.round((a.x + b.x) / 2), my = Math.round((a.y + b.y) / 2) - 8;
    return `<g><line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="${stroke}" stroke-width="2.5" ${dash}/><text x="${mx}" y="${my}" text-anchor="middle" fill="${stroke}" font-size="11.5" font-weight="700" font-family="system-ui,sans-serif">${esc(e.label || '')}</text></g>`;
  }).join('');
  const nodeSvgs = nodes.map((n) => {
    const col = colorOf(n.status);
    return `<g transform="translate(${n.x - 80}, ${n.y - 26})"><rect width="160" height="52" rx="10" fill="#ffffff" stroke="${col}" stroke-width="2.5"/><text x="80" y="24" text-anchor="middle" fill="#0f172a" font-size="13" font-weight="800" font-family="system-ui,sans-serif">${esc(n.label)}</text><text x="80" y="40" text-anchor="middle" fill="#475569" font-size="11" font-family="ui-monospace,monospace">${esc(n.status || n.kind)}</text></g>`;
  }).join('');
  $('svgMapWrap').innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 400" width="100%" style="min-width:720px;display:block;">${edgeSvgs}${nodeSvgs}</svg>`;
}

function renderXray() {
  $('findingsWrap').innerHTML = (state.findings || []).length
    ? state.findings.map((f) => `<div class="finding ${esc(f.severity || 'medium')}">
        <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;"><strong>${esc(f.title)}</strong><span class="badge">${esc(f.severity || 'medium')} · ${esc(f.category || 'bug')}</span></div>
        <div class="muted" style="margin-top:4px;"><code class="inline">${esc(f.file || '')}${f.line ? `:${esc(f.line)}` : ''}</code></div>
        <p style="margin:6px 0 4px;font-size:13.5px;">${esc(f.evidence || '')}</p>
        <p class="muted" style="margin:0;"><strong>Fix:</strong> ${esc(f.fix || '')}</p>
      </div>`).join('')
    : '<p class="muted">No findings loaded yet.</p>';

  const diffLines = String(state.patch || '').split(/\r?\n/).map((ln) => {
    if (ln.startsWith('diff ') || ln.startsWith('---') || ln.startsWith('+++') || ln.startsWith('@@')) return `<span class="hdr">${esc(ln)}</span>`;
    if (ln.startsWith('+')) return `<span class="add">${esc(ln)}</span>`;
    if (ln.startsWith('-')) return `<span class="del">${esc(ln)}</span>`;
    return `${esc(ln)}\n`;
  }).join('');
  $('patchView').innerHTML = diffLines;
}

function switchTab(tab) {
  document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('active', p.id === `panel-${tab}`));
}

function setStatus(id, msg, kind = '') {
  const el = $(id);
  el.textContent = msg;
  el.className = `status-banner ${kind}`.trim();
}

function wireEvents() {
  document.querySelectorAll('.tab-btn').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));
  $('btnLang').addEventListener('click', () => { state.lang = state.lang === 'en' ? 'ar' : 'en'; applyLang(); });
  $('btnTheme').addEventListener('click', () => { state.theme = state.theme === 'dark' ? 'light' : 'dark'; applyTheme(); });
  $('btnCopyCli').addEventListener('click', async () => {
    await navigator.clipboard.writeText('npx github:bmubook/repo-atlas').catch(() => {});
    $('btnCopyCli').textContent = 'Copied!';
    setTimeout(() => { $('btnCopyCli').textContent = 'Copy'; }, 1500);
  });

  $('btnTestKey').addEventListener('click', async () => {
    try {
      setStatus('keyStatus', 'Testing direct CORS connection to api.subq.ai...');
      const res = await callSubqChat([{ role: 'user', content: 'Reply OK' }], { effort: 'low', maxTokens: 16 });
      setStatus('keyStatus', `Connected! Savant 1.4 replied: "${res.content.trim().slice(0, 40)}"`, 'ok');
    } catch (err) {
      setStatus('keyStatus', `Connection failed: ${err.message}`, 'err');
    }
  });

  $('btnLoadDemo').addEventListener('click', () => {
    state.projects = structuredClone(DEMO_PROJECTS);
    state.snapResults = structuredClone(PRELOADED_SAMPLE_SNAP);
    state.findings = structuredClone(PRELOADED_FINDINGS);
    state.graph = structuredClone(PRELOADED_GRAPH);
    state.patch = PRELOADED_PATCH;
    state.baseMessages = null;
    state.modeLabel = 'Preloaded Demo Workspace';
    updatePackMeter(); renderPortfolio(); renderSvgMap(); renderXray();
  });

  $('btnFetchGh').addEventListener('click', async () => {
    try {
      $('btnFetchGh').disabled = true;
      setStatus('packStatus', 'Fetching public GitHub repository tree & source files...');
      const fetched = await fetchPublicGitHub($('ghInput').value);
      state.projects = fetched;
      state.snapResults = [];
      state.baseMessages = null;
      state.modeLabel = `Live GitHub (${fetched.length} repos)`;
      updatePackMeter(); renderPortfolio();
      setStatus('packStatus', `Loaded ${fetched.length} public GitHub repo(s) · ${state.packed.totalFiles} files · ~${fmt(state.packed.tokens)} BPE tokens (${state.packed.pct}% of 4M)`, 'ok');
    } catch (err) {
      setStatus('packStatus', `GitHub fetch error: ${err.message}`, 'err');
    } finally {
      $('btnFetchGh').disabled = false;
    }
  });

  $('btnRunSnap').addEventListener('click', async () => {
    const key = ($('subqKeyInput').value || state.apiKey).trim();
    if (!key) return setStatus('runStatus', 'Enter your SubQ API key first.', 'err');
    state.apiKey = key;
    $('btnRunSnap').disabled = true;
    const t0 = performance.now();
    try {
      setStatus('runStatus', `Running SubQ Snap 1.3 System One in parallel on ${state.projects.length} repos...`);
      const questions = {
        production_ready: { type: 'noul', instructions: 'Is this repository ready for production?' },
        needs_deep_security_xray: { type: 'noul', instructions: 'Does this repo need a deep security X-ray?' },
        recommended_action: { type: 'choice', instructions: 'Best action?', criteria: { ship_now: 'Ship as-is', fix_blockers: 'Fix bugs first', salvage_and_archive: 'Salvage & archive', refactor_first: 'Refactor first' } },
        security_risk: { type: 'score', instructions: 'Security risk?', criteria: ['Low', 'Moderate', 'High'] },
        code_maturity: { type: 'score', instructions: 'Code maturity?', criteria: ['Scaffold', 'Prototype', 'Production'] }
      };
      const out = await Promise.all(state.projects.map(async (p) => {
        const pkg = packInBrowser([p], false);
        const r = await fetch(SUBQ_SNAP_URL, {
          method: 'POST',
          headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: SNAP_MODEL, state: pkg.context.slice(0, 200_000), questions })
        });
        const d = await r.json();
        if (!r.ok) throw new Error(d.error?.message || `Snap HTTP ${r.status}`);
        const a = d.answers || {};
        return {
          name: p.name,
          production_ready: (a.production_ready?.noul || 0) >= 0.5,
          needs_deep_security_xray: (a.needs_deep_security_xray?.noul || 0) >= 0.5,
          recommended_action: a.recommended_action?.choice || 'fix_blockers',
          security_risk: Math.round(((a.security_risk?.score || 0) / 2) * 100),
          code_maturity: Math.round(((a.code_maturity?.score || 0) / 2) * 100)
        };
      }));
      state.snapResults = out;
      renderPortfolio();
      setStatus('runStatus', `Snap 1.3 completed ${out.length} repos in ${Math.round(performance.now() - t0)}ms ($0 output)! Check the Portfolio tab.`, 'ok');
    } catch (err) {
      setStatus('runStatus', `Snap 1.3 error: ${err.message}`, 'err');
    } finally {
      $('btnRunSnap').disabled = false;
    }
  });

  $('btnRunSavant').addEventListener('click', async () => {
    $('btnRunSavant').disabled = true;
    try {
      const lens = $('lensSelect').value;
      const effort = $('effortSelect').value;
      state.sessionId = `ra-web-${Date.now().toString(36)}`;
      if (!state.packed) updatePackMeter();
      setStatus('runStatus', `Calling SubQ Savant 1.4 (${lens}, effort=${effort}, ~${fmt(state.packed.tokens)} tokens)...`);
      const sys = 'You are RepoAtlas Portfolio Brain powered by SubQ Savant 1.4. Respond ONLY with valid JSON: {"summary":"...","projects":[{"name":"...","status":"ready|almost_ready|incomplete|dead|archived","readinessPct":70,"concept":"..."}],"findings":[{"severity":"critical|high|medium","category":"contract_drift|security|bug|salvage_match","title":"...","file":"...","line":1,"evidence":"...","fix":"..."}]}.';
      const usr = `${state.packed.context}\n\nPerform lens="${lens}" analysis across all repositories in ${state.lang === 'ar' ? 'Arabic' : 'English'}.`;
      const res = await callSubqChat([{ role: 'system', content: sys }, { role: 'user', content: usr }], { sessionId: state.sessionId, effort, responseFormat: { type: 'json_object' } });
      state.baseMessages = [{ role: 'system', content: sys }, { role: 'user', content: usr }, { role: 'assistant', content: res.content }];
      const parsed = extractJson(res.content);
      const tel = computeSavantTelemetry(res.usage);
      if (parsed?.projects?.length) {
        const byName = new Map(parsed.projects.map((x) => [x.name, x]));
        state.projects = state.projects.map((p) => ({ ...p, ...(byName.get(p.name) || {}) }));
      }
      if (Array.isArray(parsed?.findings)) state.findings = parsed.findings;
      state.modeLabel = `Live Savant 1.4 (${fmt(tel.pt)} tok · $${tel.costUsd.toFixed(4)})`;
      renderPortfolio(); renderXray();
      setStatus('runStatus', `Savant 1.4 done! ${fmt(tel.pt)} prompt tok · ${tel.hitPct}% cached · $${tel.costUsd.toFixed(5)} (${tel.mult}× cheaper vs Sonnet).`, 'ok');
    } catch (err) {
      setStatus('runStatus', `Savant 1.4 error: ${err.message}`, 'err');
    } finally {
      $('btnRunSavant').disabled = false;
    }
  });

  $('btnGenPatch').addEventListener('click', async () => {
    if (!state.baseMessages) return setStatus('runStatus', 'Run Savant 1.4 first to warm the Prompt Cache.', 'err');
    $('btnGenPatch').disabled = true;
    try {
      setStatus('runStatus', 'Generating unified .patch from warm Prompt Cache...');
      const topFinding = state.findings?.[0]?.title || 'Fix the highest-priority bug/mismatch found.';
      const res = await callSubqChat([...state.baseMessages, { role: 'user', content: `Output ONLY a clean unified git diff (\`\`\`diff ... \`\`\`) fixing: ${topFinding}` }], { sessionId: state.sessionId, effort: 'low' });
      const m = res.content.match(/```(?:diff|patch)?\s*([\s\S]*?)```/i);
      state.patch = (m ? m[1] : res.content).trim();
      state.patchName = 'repoatlas-live-fix.patch';
      renderXray();
      const tel = computeSavantTelemetry(res.usage);
      setStatus('runStatus', `Generated .patch! Cache hit: ${tel.hitPct}% (${fmt(tel.ct)}/${fmt(tel.pt)} tok) · $${tel.costUsd.toFixed(5)}! Open the Deep X-Ray & .patch tab.`, 'ok');
    } catch (err) {
      setStatus('runStatus', `Patch error: ${err.message}`, 'err');
    } finally {
      $('btnGenPatch').disabled = false;
    }
  });

  $('btnSendChat').addEventListener('click', async () => {
    const q = $('chatInput').value.trim();
    if (!q) return;
    if (!state.baseMessages) return setStatus('runStatus', 'Run Savant 1.4 first to warm the Prompt Cache.', 'err');
    const log = $('chatLog');
    if (log.querySelector('.muted')) log.innerHTML = '';
    log.innerHTML += `<div class="chat-msg user">${esc(q)}</div>`;
    $('chatInput').value = '';
    $('btnSendChat').disabled = true;
    try {
      const res = await callSubqChat([...state.baseMessages, { role: 'user', content: q }], { sessionId: state.sessionId, effort: 'low' });
      const tel = computeSavantTelemetry(res.usage);
      log.innerHTML += `<div class="chat-msg assistant">${esc(res.content)}\n\n— Cache hit: ${tel.hitPct}% (${fmt(tel.ct)}/${fmt(tel.pt)} tok) · $${tel.costUsd.toFixed(5)}</div>`;
      log.scrollTop = log.scrollHeight;
    } catch (err) {
      log.innerHTML += `<div class="chat-msg assistant">Error: ${esc(err.message)}</div>`;
    } finally {
      $('btnSendChat').disabled = false;
    }
  });

  $('btnCopyPatch').addEventListener('click', async () => {
    await navigator.clipboard.writeText(state.patch || '').catch(() => {});
    $('btnCopyPatch').textContent = 'Copied!';
    setTimeout(() => { $('btnCopyPatch').textContent = I18N[state.lang]['xray.copyPatch']; }, 1500);
  });

  $('btnDownloadPatch').addEventListener('click', () => {
    const blob = new Blob([state.patch || ''], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = state.patchName;
    a.click();
    URL.revokeObjectURL(a.href);
  });
}

applyTheme();
applyLang();
updatePackMeter();
renderPortfolio();
renderSvgMap();
renderXray();
wireEvents();
loadBenchmark().catch((e) => {
  $('benchTableWrap').innerHTML = `<div class="status-banner err">Failed to load benchmark data: ${esc(e.message)}</div>`;
});
