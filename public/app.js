import {
  LOCALES,
  initialLocale,
  setLocale,
  onLocaleChange,
  currentLocale,
  currentIntlLocale,
  t,
  fmt
} from './i18n/index.js';

/* =========================================================================
   State
   ========================================================================= */
const state = {
  health: null,
  exploreDemoMode: false,
  sourceMode: null, // null | 'local' | 'github'
  githubSetupDone: false,
  localProjects: [],
  possibleProjects: [],
  duplicateGroups: [],
  selectedDrives: new Set(),
  lastScanInfo: null,
  lastScanProgress: null,
  activeScanId: null,
  scannedAt: null,
  restoredFromCache: false,
  batchPlan: null,
  activeLens: 'catalog',
  templateToast: '',
  previewAbort: null,
  previewTimer: null,
  githubRepos: [],
  githubSummary: null,
  selectedLocalPaths: new Set(),
  selectedGithubRepos: new Set(),
  aiFilter: 'ALL',
  statusFilter: 'all',
  severityFilter: 'all',
  sessionId: null,
  portfolioAnalysis: null,
  snapGate: null,
  snapGateCollapsed: false,
  boardViewMode: 'compact',
  xrayAnalysis: null,
  xrayScopeKind: null, // null | 'single' | 'portfolio_lens'
  xrayProjectName: '',
  xrayProjectPath: '',
  xrayHistory: {},
  portfolioSessionId: null,
  xraySessionId: null,
  triageResult: null,
  triageTelemetry: null,
  multiBatchCount: 0,
  batchSessionIds: [],
  localSearch: '',
  lastTelemetry: null,
  lastTimings: null,
  lastPackStats: null,
  portfolioTelemetry: null,
  portfolioTimings: null,
  portfolioPackStats: null,
  xrayTelemetry: null,
  xrayTimings: null,
  xrayPackStats: null,
  previewPackStats: null,
  activeBanner: null,
  lastWarningAnalysis: null,
  chatHistory: [],
  mapZoom: 1,
  mapGraph: null,
  mapLabel: { key: 'map.portfolio', vars: {} },
  selectedNodeId: null,
  loading: false,
  activeAbort: null
};

const NAV_SOURCE_KEY = 'ra-nav-source';
const NAV_GH_DONE_KEY = 'ra-nav-gh-done';
const NAV_GH_USER_KEY = 'ra-nav-gh-user';
const NAV_ACTIVE_TAB_KEY = 'ra-nav-active-tab';
const DISCOVERY_CACHE_KEY = 'ra-discovery-cache-v1';
const RESULTS_CACHE_KEY = 'ra-results-cache-v1';
const AUTO_TRIAGE_KEY = 'ra-auto-triage-v1';
const SNAP_COLLAPSED_KEY = 'ra-snap-collapsed-v1';
const BOARD_VIEW_KEY = 'ra-board-view-v1';
const GUIDE_DISMISSED_KEY = 'ra-guide-dismissed-v1';
// Legacy sessionStorage keys kept only for one-time migration
const TAB_SOURCE_KEY = 'ra-tab-source';
const TAB_GH_DONE_KEY = 'ra-tab-gh-done';
const TAB_GH_USER_KEY = 'ra-tab-gh-user';
const TAB_RESULTS_KEY = 'ra-tab-results';

let discoverySyncTimer = null;

function isAutoTriageEnabled() {
  try {
    const v = localStorage.getItem(AUTO_TRIAGE_KEY);
    return v === '1';
  } catch {
    return false;
  }
}

function normPathKey(p) {
  const s = String(p || '').trim();
  if (!s) return '';
  const isWin = state.health?.platform === 'win32' || /^[a-zA-Z]:[\\/]/.test(s) || /^\\\\/.test(s);
  const norm = isWin ? s.replace(/\//g, '\\') : s.replace(/\\/g, '/');
  return isWin ? norm.toLowerCase() : norm;
}

function getAiExcludedInfoMap() {
  const map = new Map();
  const tr = state.triageResult;
  if (!tr || !Array.isArray(tr.excludedItems)) return map;
  for (const it of tr.excludedItems) {
    if (!it?.path || String(it.reason || '') === 'too_large') continue;
    map.set(normPathKey(it.path), it);
  }
  return map;
}

function activeLocalProjects() {
  const excludedMap = getAiExcludedInfoMap();
  if (excludedMap.size === 0) return state.localProjects;
  return state.localProjects.filter((p) => !excludedMap.has(normPathKey(p.path)));
}

function clearActiveAnalysisView() {
  state.portfolioAnalysis = null;
  state.snapGate = null;
  state.xrayAnalysis = null;
  state.xrayScopeKind = null;
  state.xrayProjectName = '';
  state.xrayProjectPath = '';
  state.xrayHistory = {};
  state.sessionId = null;
  state.portfolioSessionId = null;
  state.xraySessionId = null;
  state.multiBatchCount = 0;
  state.batchSessionIds = [];
  state.chatHistory = [];
  state.lastTelemetry = null;
  state.lastTimings = null;
  state.portfolioTelemetry = null;
  state.portfolioTimings = null;
  state.portfolioPackStats = null;
  state.xrayTelemetry = null;
  state.xrayTimings = null;
  state.xrayPackStats = null;
  state.lastWarningAnalysis = null;
  state.mapGraph = null;
  state.mapLabel = { key: 'map.portfolio', vars: {} };
  state.selectedNodeId = null;
  persistTabResults();
  renderSnapGate();
  renderPortfolioBoard();
  renderCrossRepo();
  renderArchitectureMap();
  renderFindings();
  renderTemplatesTab();
  renderChatMessages();
  renderWarnings();
  renderExportBar();
  renderTelemetry();
}

function readJsonStorage(store, key) {
  try {
    const raw = store.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function isWorkInProgress() {
  return Boolean(state.loading || state.activeScanId || state.activeAbort);
}

function persistTabNavState() {
  try {
    if (state.sourceMode === 'local' || state.sourceMode === 'github') {
      localStorage.setItem(NAV_SOURCE_KEY, state.sourceMode);
      localStorage.setItem(NAV_GH_DONE_KEY, state.githubSetupDone ? '1' : '0');
    } else {
      localStorage.removeItem(NAV_SOURCE_KEY);
      localStorage.removeItem(NAV_GH_DONE_KEY);
      sessionStorage.removeItem(TAB_SOURCE_KEY);
      sessionStorage.removeItem(TAB_GH_DONE_KEY);
    }
  } catch {
    /* ignore storage errors */
  }
}

function buildDiscoverySnapshot() {
  return {
    sourceMode: state.sourceMode,
    localProjects: state.localProjects,
    possibleProjects: state.possibleProjects,
    duplicateGroups: state.duplicateGroups,
    githubRepos: state.githubRepos,
    githubSummary: state.githubSummary,
    selectedLocalPaths: Array.from(state.selectedLocalPaths),
    selectedGithubRepos: Array.from(state.selectedGithubRepos),
    selectedDrives: Array.from(state.selectedDrives),
    aiFilter: state.aiFilter,
    statusFilter: state.statusFilter,
    severityFilter: state.severityFilter,
    customRoot: $('customRootInput')?.value?.trim() || '',
    lastScanInfo: state.lastScanInfo,
    triageResult: state.triageResult,
    triageTelemetry: state.triageTelemetry,
    scannedAt: state.scannedAt,
    savedAt: new Date().toISOString()
  };
}

function persistDiscoveryState({ syncServer = true } = {}) {
  const snapshot = buildDiscoverySnapshot();
  try {
    localStorage.setItem(DISCOVERY_CACHE_KEY, JSON.stringify(snapshot));
  } catch {
    /* localStorage quota exceeded on huge scan — server cache handles it */
  }
  if (!syncServer) return;
  if (discoverySyncTimer) clearTimeout(discoverySyncTimer);
  discoverySyncTimer = setTimeout(() => {
    apiPost('/api/discovery/cache', snapshot).catch(() => {});
  }, 250);
}

function applyDiscoveryCache(cache) {
  if (!cache || typeof cache !== 'object') return false;
  const localProjects = Array.isArray(cache.localProjects) ? cache.localProjects : [];
  const possibleProjects = Array.isArray(cache.possibleProjects) ? cache.possibleProjects : [];
  const githubRepos = Array.isArray(cache.githubRepos) ? cache.githubRepos : [];
  const hasAny = localProjects.length > 0 || possibleProjects.length > 0 || githubRepos.length > 0;

  state.localProjects = localProjects;
  state.possibleProjects = possibleProjects;
  state.duplicateGroups = Array.isArray(cache.duplicateGroups) ? cache.duplicateGroups : [];
  state.githubRepos = githubRepos;
  state.githubSummary = cache.githubSummary && typeof cache.githubSummary === 'object' ? cache.githubSummary : null;
  state.lastScanInfo = cache.lastScanInfo && typeof cache.lastScanInfo === 'object' ? cache.lastScanInfo : null;
  state.triageResult = cache.triageResult && typeof cache.triageResult === 'object' ? cache.triageResult : null;
  state.triageTelemetry = cache.triageTelemetry && typeof cache.triageTelemetry === 'object' ? cache.triageTelemetry : null;
  state.scannedAt = typeof cache.scannedAt === 'string' ? cache.scannedAt : null;

  const validLocalPaths = new Set([...localProjects, ...possibleProjects].map((p) => p.path));
  const savedLocal = Array.isArray(cache.selectedLocalPaths) ? cache.selectedLocalPaths : [];
  state.selectedLocalPaths = new Set(savedLocal.filter((p) => validLocalPaths.has(p)));

  const validGhNames = new Set(githubRepos.map((r) => r.fullName));
  const savedGh = Array.isArray(cache.selectedGithubRepos) ? cache.selectedGithubRepos : [];
  state.selectedGithubRepos = new Set(savedGh.filter((n) => validGhNames.has(n)));

  if (Array.isArray(cache.selectedDrives) && cache.selectedDrives.length > 0) {
    state.selectedDrives = new Set(cache.selectedDrives);
  }
  if (typeof cache.aiFilter === 'string') state.aiFilter = cache.aiFilter;
  if (typeof cache.statusFilter === 'string') state.statusFilter = cache.statusFilter;
  if (typeof cache.severityFilter === 'string') state.severityFilter = cache.severityFilter;
  if (typeof cache.customRoot === 'string' && $('customRootInput')) {
    $('customRootInput').value = cache.customRoot;
  }
  state.restoredFromCache = hasAny;
  return hasAny;
}

async function clearDiscoveryAndRescan() {
  showError('');
  if (discoverySyncTimer) clearTimeout(discoverySyncTimer);
  state.localProjects = [];
  state.possibleProjects = [];
  state.duplicateGroups = [];
  state.githubRepos = [];
  state.githubSummary = null;
  state.selectedLocalPaths.clear();
  state.selectedGithubRepos.clear();
  state.lastScanInfo = null;
  state.lastScanProgress = null;
  state.batchPlan = null;
  state.triageResult = null;
  state.triageTelemetry = null;
  state.localSearch = '';
  if ($('localSearchInput')) $('localSearchInput').value = '';
  state.aiFilter = 'ALL';
  state.scannedAt = new Date().toISOString();
  state.restoredFromCache = false;
  try {
    localStorage.removeItem(DISCOVERY_CACHE_KEY);
  } catch {
    /* ignore */
  }
  await apiPost('/api/discovery/cache', { clear: true }).catch(() => {});
  renderScanProgress(null);
  renderScanSummary();
  renderAiFilterChips();
  renderProjectChecklist();
  renderTriageBanner();
  renderGithubList();
  renderSelectedCount();
  clearActiveAnalysisView();
  await updatePackPreview();
  if (state.sourceMode === 'github') $('btnFetchGithub')?.focus();
  else $('btnAutoDetect')?.focus();
}

function persistTabResults() {
  try {
    const hasHistory = Object.keys(state.xrayHistory || {}).length > 0;
    if (!state.portfolioAnalysis && !state.xrayAnalysis && !state.snapGate && !hasHistory && state.chatHistory.length === 0) {
      localStorage.removeItem(RESULTS_CACHE_KEY);
      sessionStorage.removeItem(TAB_RESULTS_KEY);
      return;
    }
    localStorage.setItem(
      RESULTS_CACHE_KEY,
      JSON.stringify({
        sourceMode: state.sourceMode,
        activeLens: state.activeLens,
        sessionId: state.sessionId,
        portfolioSessionId: state.portfolioSessionId,
        xraySessionId: state.xraySessionId,
        portfolioAnalysis: state.portfolioAnalysis,
        snapGate: state.snapGate,
        xrayAnalysis: state.xrayAnalysis,
        xrayScopeKind: state.xrayScopeKind,
        xrayProjectName: state.xrayProjectName,
        xrayProjectPath: state.xrayProjectPath,
        xrayHistory: state.xrayHistory,
        multiBatchCount: state.multiBatchCount,
        lastTelemetry: state.lastTelemetry,
        lastTimings: state.lastTimings,
        lastPackStats: state.lastPackStats,
        portfolioTelemetry: state.portfolioTelemetry,
        portfolioTimings: state.portfolioTimings,
        portfolioPackStats: state.portfolioPackStats,
        xrayTelemetry: state.xrayTelemetry,
        xrayTimings: state.xrayTimings,
        xrayPackStats: state.xrayPackStats,
        mapGraph: state.mapGraph,
        mapLabel: state.mapLabel,
        chatHistory: state.chatHistory,
        savedAt: new Date().toISOString()
      })
    );
  } catch {
    /* ignore quota errors */
  }
}

const $ = (id) => document.getElementById(id);
const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function apiPost(path, body = {}, { signal = null } = {}) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

async function apiPostStream(path, body = {}, { signal = null, onStage = null } = {}) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...body, stream: true }),
    signal
  });
  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new Error(errData.error || `HTTP ${res.status}`);
  }
  const ctype = res.headers.get('content-type') || '';
  if (!ctype.includes('ndjson') || !res.body) {
    return res.json();
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let finalData = null;

  const handleLine = (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let evt;
    try {
      evt = JSON.parse(trimmed);
    } catch {
      return;
    }
    if (evt.type === 'stage') {
      onStage?.(evt);
    } else if (evt.type === 'done') {
      finalData = evt.data;
    } else if (evt.type === 'error') {
      throw new Error(evt.error || 'Analysis failed.');
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let nlIdx;
    while ((nlIdx = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, nlIdx);
      buf = buf.slice(nlIdx + 1);
      handleLine(line);
    }
  }
  if (buf.trim()) handleLine(buf);
  if (!finalData) {
    throw new Error('Empty response stream.');
  }
  return finalData;
}

/* =========================================================================
   Accessible helpers
   ========================================================================= */
function localizeErrorMessage(message) {
  const raw = String(message || '').trim();
  if (!raw) return '';
  if (/context window|exceed.*4194304|maximum context length|shorten the messages/i.test(raw)) {
    return t('err.contextOverflow');
  }
  if (/401|403|unauthorized|invalid.*api.?key|bad credentials/i.test(raw)) {
    return t('err.authInvalid');
  }
  if (/session expired|analysis session.*not found/i.test(raw)) {
    return t('err.sessionExpired');
  }
  if (/429|rate limit|too many requests/i.test(raw)) {
    return t('err.rateLimit');
  }
  if (/github clone timed out/i.test(raw)) {
    return t('err.gitCloneTimeout');
  }
  if (/timed out|stalled|ceiling|timeout|ETIMEDOUT/i.test(raw)) {
    return t('err.timeout');
  }
  if (/fetch failed|networkerror|failed to fetch|ECONNREFUSED|ENOTFOUND/i.test(raw)) {
    return t('err.network');
  }
  if (/\b(500|502|503|504)\b|internal server error|bad gateway|service unavailable|subq snap api error/i.test(raw)) {
    return t('err.server');
  }
  return raw;
}

function renderBanner() {
  const el = $('errorBar');
  if (!el) return;
  const b = state.activeBanner;
  if (!b) {
    el.textContent = '';
    el.className = 'error-bar hidden';
    el.setAttribute('role', 'alert');
    return '';
  }
  const text = b.key ? t(b.key, b.vars || {}) : localizeErrorMessage(b.raw || '');
  if (!text) {
    el.textContent = '';
    el.className = 'error-bar hidden';
    return '';
  }
  const isInfo = b.tone === 'info';
  el.className = isInfo ? 'error-bar is-info' : 'error-bar';
  el.setAttribute('role', isInfo ? 'status' : 'alert');
  el.textContent = text;
  return text;
}

function showError(message, { tone = 'error', key = null, vars = null } = {}) {
  const cleanKey = key ? String(key) : null;
  const cleanRaw = message ? String(message).trim() : '';
  if (!cleanKey && !cleanRaw) {
    state.activeBanner = null;
    renderBanner();
    return;
  }
  state.activeBanner = { tone, key: cleanKey, vars, raw: cleanRaw };
  const shown = renderBanner();
  const el = $('errorBar');
  if (shown && el) {
    const r = el.getBoundingClientRect();
    if (r.top < 0 || r.top > window.innerHeight - 40) {
      el.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'nearest' });
    }
  }
}

function showErrorKey(key, vars = {}, { tone = 'error' } = {}) {
  showError('', { tone, key, vars });
}

function renderWarnings() {
  const bar = $('warningBar');
  const msgs = [];
  const trunc = state.lastPackStats?.truncatedFilesCount || 0;
  if (trunc > 0) {
    msgs.push(`<p>${esc(t('warn.truncated', { n: fmt(trunc) }))}</p>`);
  }
  if (state.lastWarningAnalysis?.partialBatchWarning || state.portfolioAnalysis?.partialBatchWarning) {
    msgs.push(`<p>${esc(t('warn.partialBatch'))}</p>`);
  }
  if (state.lastWarningAnalysis?.cancelledPartialWarning || state.portfolioAnalysis?.cancelledPartialWarning) {
    msgs.push(`<p>${esc(t('warn.batchCancelledPartial'))}</p>`);
  }
  if (state.lastWarningAnalysis?.parseWarning) {
    const raw = state.lastWarningAnalysis.rawFallback || '';
    msgs.push(
      `<p>${esc(t('warn.parseFallback'))}</p>` +
        (raw
          ? `<details><summary>${esc(t('warn.rawOutput'))}</summary><div class="code-snippet">${esc(raw.slice(0, 6000))}</div></details>`
          : '')
    );
  }
  if (msgs.length === 0) {
    bar.classList.add('hidden');
    bar.innerHTML = '';
  } else {
    bar.innerHTML = msgs.join('');
    bar.classList.remove('hidden');
  }
}

let loadingStartedAt = 0;
let loadingTimerId = null;
let loadingStateMeta = { maxTimeoutSec: 360, phasesNote: '', savantWaitStartedAt: 0 };

function formatElapsedMmSs(ms) {
  const totalSec = Math.max(0, Math.floor((ms || 0) / 1000));
  const m = String(Math.floor(totalSec / 60)).padStart(2, '0');
  const s = String(totalSec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

function updateLoadingTimerUi() {
  if (!loadingStartedAt) return;
  const elapsedMs = Date.now() - loadingStartedAt;
  const timerEl = $('loadingTimer');
  const subEl = $('loadingSub');
  if (timerEl) timerEl.textContent = formatElapsedMmSs(elapsedMs);
  if (subEl) {
    subEl.textContent = t('loading.elapsedSub', {
      elapsed: formatElapsedMmSs(elapsedMs),
      max: fmt(loadingStateMeta.maxTimeoutSec || 360),
      phases: loadingStateMeta.phasesNote || ''
    });
    subEl.classList.remove('hidden');
  }
  if (loadingStateMeta.savantWaitStartedAt > 0) {
    const fillEl = $('loadingProgressFill');
    if (fillEl) {
      const waitSec = (Date.now() - loadingStateMeta.savantWaitStartedAt) / 1000;
      const pct = Math.min(72, 55 + 17 * (1 - Math.exp(-waitSec / 18)));
      fillEl.style.width = `${pct.toFixed(1)}%`;
    }
  }
}

function setLoading(
  on,
  text = '',
  abortController = null,
  { keepTimer = false, progressPct = null, maxTimeoutSec = 360, phasesNote = '', inSavantWait = false } = {}
) {
  state.loading = on;
  state.activeAbort = on ? abortController : null;
  $('loadingText').textContent = text || t('loading.default');
  $('loadingBar').classList.toggle('hidden', !on);
  $('btnCancelRequest').hidden = !on || !abortController;

  if (on) {
    if (!keepTimer || !loadingStartedAt) {
      loadingStartedAt = Date.now();
    }
    loadingStateMeta.maxTimeoutSec = maxTimeoutSec || 360;
    loadingStateMeta.phasesNote = phasesNote || '';
    loadingStateMeta.savantWaitStartedAt = inSavantWait
      ? (loadingStateMeta.savantWaitStartedAt || Date.now())
      : 0;

    const fillEl = $('loadingProgressFill');
    if (fillEl && progressPct !== null) {
      fillEl.style.width = `${Math.min(100, Math.max(4, progressPct))}%`;
    }
    updateLoadingTimerUi();
    if (!loadingTimerId) {
      loadingTimerId = setInterval(updateLoadingTimerUi, 250);
    }
  } else {
    if (loadingTimerId) {
      clearInterval(loadingTimerId);
      loadingTimerId = null;
    }
    loadingStartedAt = 0;
    loadingStateMeta = { maxTimeoutSec: 360, phasesNote: '', savantWaitStartedAt: 0 };
    const subEl = $('loadingSub');
    if (subEl) {
      subEl.classList.add('hidden');
      subEl.textContent = '';
    }
    const fillEl = $('loadingProgressFill');
    if (fillEl) fillEl.style.width = '8%';
  }

  renderRunState();
}

function applyStreamStageToUi(evt, ac, batchPrefix = '') {
  if (!evt || evt.stage === 'heartbeat') return;
  const prefix = batchPrefix ? `${batchPrefix} · ` : '';
  if (evt.stage === 'cloning') {
    const ratio = evt.total > 0 ? (evt.current || 1) / evt.total : 0.2;
    setLoading(
      true,
      prefix + t('loading.stageCloning', { current: fmt(evt.current || 1), total: fmt(evt.total || 1), repo: evt.repo || '' }),
      ac,
      { keepTimer: true, progressPct: 10 + ratio * 30 }
    );
  } else if (evt.stage === 'packing') {
    const clonePart = evt.cloneMs > 0 ? ` · ${t('telemetry.timingBreakdown', { clone: (evt.cloneMs / 1000).toFixed(1), pack: '…', savant: '…', total: '…' })}` : '';
    setLoading(
      true,
      prefix + t('loading.stagePacking', { projects: fmt(evt.projectsCount || 1) }),
      ac,
      { keepTimer: true, progressPct: 45, phasesNote: clonePart }
    );
  } else if (evt.stage === 'savant') {
    const parts = [];
    if (evt.cloneMs > 0) parts.push(`${(evt.cloneMs / 1000).toFixed(1)}s`);
    if (evt.packMs >= 0) parts.push(`${(evt.packMs / 1000).toFixed(1)}s`);
    const phaseNote = parts.length > 0 ? ` (${parts.join(' / ')})` : '';
    setLoading(
      true,
      prefix + t('loading.stageSavant', { tokens: fmt(evt.estimatedTokens || 0), files: fmt(evt.totalFiles || 0) }),
      ac,
      { keepTimer: true, progressPct: 55, maxTimeoutSec: evt.timeoutSec || 360, phasesNote: phaseNote, inSavantWait: true }
    );
  } else if (evt.stage === 'streaming') {
    const chars = (evt.contentChars || 0) + (evt.reasoningChars || 0);
    const ttft = ((evt.ttftMs || 0) / 1000).toFixed(1);
    const pct = 70 + 26 * (1 - Math.exp(-chars / 6000));
    setLoading(
      true,
      prefix + t('loading.stageStreaming', { ttft, chars: fmt(chars) }),
      ac,
      { keepTimer: true, progressPct: pct, maxTimeoutSec: loadingStateMeta.maxTimeoutSec || 600, phasesNote: loadingStateMeta.phasesNote }
    );
  } else if (evt.stage === 'retrying') {
    loadingStateMeta.savantWaitStartedAt = Date.now();
    setLoading(
      true,
      prefix + t('loading.stageRetrying', { tokens: fmt(evt.nextBudget || 0), attempt: fmt(evt.attempt || 2) }),
      ac,
      { keepTimer: true, progressPct: 55, inSavantWait: true }
    );
  }
}

function focusResults() {
  const el = $('results');
  if (!el) return;
  if (window.matchMedia('(max-width: 1080px)').matches) {
    el.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'start' });
  }
  el.focus({ preventScroll: true });
}

/** WAI-ARIA tabs: roving tabindex, arrows (direction aware), Home/End. */
function setupTablist(list, onSelect) {
  const tabs = () => Array.from(list.querySelectorAll('[role="tab"]'));

  function select(tab, { focus = false } = {}) {
    for (const el of tabs()) {
      const active = el === tab;
      el.setAttribute('aria-selected', String(active));
      el.tabIndex = active ? 0 : -1;
      const pane = $(el.dataset.pane);
      if (pane) pane.hidden = !active;
    }
    if (focus) tab.focus();
    onSelect?.(tab.dataset.pane);
  }

  list.addEventListener('click', (e) => {
    const tab = e.target.closest('[role="tab"]');
    if (tab) select(tab);
  });

  list.addEventListener('keydown', (e) => {
    const all = tabs();
    const idx = all.indexOf(document.activeElement);
    if (idx < 0) return;
    const rtl = document.documentElement.dir === 'rtl';
    let next = null;
    if (e.key === 'ArrowRight') next = all[(idx + (rtl ? -1 : 1) + all.length) % all.length];
    else if (e.key === 'ArrowLeft') next = all[(idx + (rtl ? 1 : -1) + all.length) % all.length];
    else if (e.key === 'Home') next = all[0];
    else if (e.key === 'End') next = all[all.length - 1];
    if (next) {
      e.preventDefault();
      select(next, { focus: true });
    }
  });

  select(tabs()[0]);
  return {
    select,
    tabs,
    selectByPane: (paneId) => {
      const tab = tabs().find((x) => x.dataset.pane === paneId);
      if (tab) select(tab);
    },
    activePane: () => tabs().find((x) => x.getAttribute('aria-selected') === 'true')?.dataset.pane
  };
}

let mainTabs;

/* =========================================================================
   Theme (default light; "auto" follows the device)
   ========================================================================= */
const THEME_KEY = 'ra-theme';
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

function themeMode() {
  try {
    return localStorage.getItem(THEME_KEY) || 'light';
  } catch {
    return 'light';
  }
}

function applyTheme(mode) {
  const root = document.documentElement;
  root.classList.add('theme-switching');
  const dark = mode === 'dark' || (mode === 'auto' && darkQuery.matches);
  root.dataset.theme = dark ? 'dark' : 'light';
  root.dataset.themeMode = mode;
  $('themeSelect').value = mode;
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('theme-switching')));
}

/* =========================================================================
   Renderers (all text goes through t() so they re-render on language change)
   ========================================================================= */
function emptyState({ title = '', text = '', art = false }) {
  const artSvg = art
    ? `<div class="empty-art" aria-hidden="true"><svg viewBox="0 0 120 120" width="112" height="112" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><circle cx="60" cy="60" r="52" stroke-dasharray="3 7" opacity=".5"/><circle cx="60" cy="24" r="8"/><circle cx="26" cy="84" r="8"/><circle cx="94" cy="84" r="8"/><circle cx="60" cy="62" r="11"/><path d="M60 32v19M33 79l19-11M87 79 69 68"/></svg></div>`
    : '';
  return `<div class="empty-state">${artSvg}${title ? `<h3>${esc(title)}</h3>` : ''}<p>${esc(text)}</p></div>`;
}

function renderStage() {
  const hasKey = Boolean(state.health?.hasSubqKey);
  const gate = $('stageApiGate');
  const picker = $('stageSourcePicker');
  const ghSetup = $('stageGithubSetup');
  const ws = $('workspaceSection');

  for (const pillId of ['pickerStep1Pill', 'ghSetupStep1Pill']) {
    const pill = $(pillId);
    if (!pill) continue;
    pill.classList.toggle('done', hasKey);
    pill.textContent = t(hasKey ? 'gate.step1' : 'gate.step1Preview');
  }

  if (!hasKey && !state.exploreDemoMode) {
    state.sourceMode = null;
    state.githubSetupDone = false;
    persistTabNavState();
    gate.hidden = false;
    picker.hidden = true;
    ghSetup.hidden = true;
    ws.hidden = true;
    return;
  }

  if (!state.sourceMode) {
    gate.hidden = true;
    picker.hidden = false;
    ghSetup.hidden = true;
    ws.hidden = true;
    return;
  }

  if (state.sourceMode === 'github' && !state.githubSetupDone) {
    gate.hidden = true;
    picker.hidden = true;
    ghSetup.hidden = false;
    ws.hidden = true;
    const hasTok = Boolean(state.health?.hasGithubToken);
    const hasCli = Boolean(state.health?.ghCliAvailable);
    const statusBadge = $('ghSetupConnStatus');
    const myBtn = $('btnGhFetchMyAccount');
    const tokDetails = $('ghSetupTokenDetails');
    const tokInput = $('ghSetupTokenInput');
    if (hasTok || hasCli) {
      const via = hasTok ? `Token ${state.health.githubTokenMasked || ''}`.trim() : 'gh CLI';
      statusBadge.textContent = t('ghSetup.connectedVia', { via });
      statusBadge.classList.remove('hidden');
      myBtn.classList.remove('hidden');
    } else {
      statusBadge.classList.add('hidden');
      myBtn.classList.add('hidden');
    }
    if (tokDetails) tokDetails.open = !hasTok;
    if (tokInput) tokInput.placeholder = hasTok ? t('settings.keepSaved') : 'ghp_... / github_pat_...';
    return;
  }

  gate.hidden = true;
  picker.hidden = true;
  ghSetup.hidden = true;
  ws.hidden = false;

  const isLocal = state.sourceMode === 'local';
  const isDemoPreview = !hasKey && state.exploreDemoMode;
  $('activeSourceBadge').textContent = t(
    isDemoPreview
      ? (isLocal ? 'mode.activeDemo' : 'mode.activeDemoGithub')
      : (isLocal ? 'mode.activeLocal' : 'mode.activeGithub')
  );
  $('demoModeBanner')?.classList.toggle('hidden', !isDemoPreview);
  $('h-src').textContent = t(isLocal ? 'src.localTitle' : 'src.githubTitle');
  $('btnReopenGhSetup').classList.toggle('hidden', isLocal);

  $('paneLocal').hidden = !isLocal;
  $('paneGithub').hidden = isLocal;
  $('aiFilterChips').hidden = !isLocal;
  $('localSearchRow')?.toggleAttribute('hidden', !isLocal);
  $('btnAiTriage')?.classList.toggle('hidden', !isLocal || state.localProjects.length < 2);
  $('autoTriageWrap')?.classList.toggle('hidden', !isLocal);
  document.querySelector('[data-help="aiTriage"]')?.classList.toggle('hidden', !isLocal);
  $('triageBanner')?.classList.toggle('hidden', !isLocal || !state.triageResult);
  renderQuickStartBanner();
  if (activeHelpTrigger && (activeHelpTrigger.closest('[hidden]') || activeHelpTrigger.offsetParent === null)) {
    closeHelpPopover();
  }
  $('projectChecklist').hidden = !isLocal;
  $('ghRepoList').hidden = isLocal;
  if (!isLocal) {
    $('possibleDetails').hidden = true;
    const exDetails = $('aiExcludedDetails');
    if (exDetails) exDetails.hidden = true;
  }
}

function sameLocalPath(a, b) {
  if (!a || !b) return false;
  return normPathKey(a) === normPathKey(b);
}

function selectSourceMode(mode) {
  const prevMode = state.sourceMode;
  const autoEnterGithub = mode === 'github' && Boolean(state.health?.hasGithubToken);
  state.sourceMode = mode;
  state.githubSetupDone = autoEnterGithub;
  persistTabNavState();
  showError('');
  if (state.previewTimer) clearTimeout(state.previewTimer);
  state.previewAbort?.abort();
  state.lastScanProgress = null;
  state.batchPlan = null;
  state.selectedNodeId = null;
  $('ghSetupFeedback')?.classList.add('hidden');
  renderScanProgress(null);

  if (prevMode && mode && prevMode !== mode) {
    clearActiveAnalysisView();
  }

  if (mode === 'local' || mode === 'github') {
    const cached = readJsonStorage(localStorage, DISCOVERY_CACHE_KEY);
    if (mode === 'local' && state.localProjects.length === 0 && cached && ((cached.localProjects?.length || 0) > 0 || (cached.possibleProjects?.length || 0) > 0)) {
      applyDiscoveryCache(cached);
    } else if (mode === 'github' && state.githubRepos.length === 0 && cached && (cached.githubRepos?.length || 0) > 0) {
      state.githubRepos = cached.githubRepos;
      state.githubSummary = cached.githubSummary || null;
      const validGh = new Set(state.githubRepos.map((r) => r.fullName));
      state.selectedGithubRepos = new Set((cached.selectedGithubRepos || []).filter((n) => validGh.has(n)));
    }
  }

  if (state.selectedLocalPaths.size > 0 || state.selectedGithubRepos.size > 0) {
    state.previewPackStats = computeInstantPackStats();
    state.lastPackStats = state.previewPackStats;
  }

  renderAll();
  updatePackPreview();
  if (autoEnterGithub && state.githubRepos.length === 0) {
    fetchGithubInventory({ explicitUsername: '', useGhCli: true, fromSetup: false });
  }
}

function renderSavantBadge() {
  const h = state.health;
  $('savantStatusText').textContent =
    t('header.savantBadge') + (h?.hasSubqKey ? ` (${h.subqKeyMasked})` : '');
  $('keyStatusDot').classList.toggle('missing', !h?.hasSubqKey);
  const stBadge = $('modalSubqStatus');
  if (stBadge) {
    if (h?.hasSubqKey) {
      stBadge.textContent = t('settings.connectedBadge', { masked: h.subqKeyMasked || 'OK' });
      stBadge.classList.remove('hidden');
      $('modalSubqKey').placeholder = t('settings.keepSaved');
    } else {
      stBadge.classList.add('hidden');
      $('modalSubqKey').placeholder = 'SUBQ_API_KEY';
    }
  }

  const hasGhTok = Boolean(h?.hasGithubToken);
  const hasGhCli = Boolean(h?.ghCliAvailable);
  const ghVia = hasGhTok ? `Token ${h.githubTokenMasked || ''}`.trim() : hasGhCli ? 'gh CLI' : '';
  const ghMaskedShort = hasGhTok ? (h.githubTokenMasked || 'OK') : hasGhCli ? 'gh CLI' : '';

  const ghHeaderBadge = $('githubStatusBadge');
  const ghHeaderText = $('githubStatusText');
  if (ghHeaderBadge && ghHeaderText) {
    if (hasGhTok || hasGhCli) {
      ghHeaderText.textContent = `${t('header.githubBadge')} (${ghMaskedShort})`;
      ghHeaderBadge.classList.remove('hidden');
    } else {
      ghHeaderBadge.classList.add('hidden');
    }
  }

  const ghModalBadge = $('modalGithubStatus');
  const ghModalInput = $('modalGithubToken');
  if (ghModalBadge && ghModalInput) {
    if (hasGhTok) {
      ghModalBadge.textContent = t('settings.connectedBadge', { masked: h.githubTokenMasked || 'OK' });
      ghModalBadge.classList.remove('hidden');
      ghModalInput.placeholder = t('settings.keepSaved');
    } else if (hasGhCli) {
      ghModalBadge.textContent = t('settings.connectedBadge', { masked: 'gh CLI' });
      ghModalBadge.classList.remove('hidden');
      ghModalInput.placeholder = 'ghp_... / github_pat_...';
    } else {
      ghModalBadge.classList.add('hidden');
      ghModalInput.placeholder = 'ghp_... / github_pat_...';
    }
  }

  const pickerGh = $('pickerGithubStatus');
  if (pickerGh) {
    if (hasGhTok || hasGhCli) {
      pickerGh.textContent = t('settings.connectedBadge', { masked: ghMaskedShort });
      pickerGh.classList.remove('hidden');
    } else {
      pickerGh.classList.add('hidden');
    }
  }

  const wsGh = $('wsGithubConnStatus');
  if (wsGh) {
    if (hasGhTok || hasGhCli) {
      wsGh.textContent = t('ghSetup.connectedVia', { via: ghVia });
      wsGh.classList.remove('hidden');
    } else {
      wsGh.classList.add('hidden');
    }
  }

  renderStage();
}

const ROOT_KEYS = {
  demo: 'root.demo',
  antigravity: 'root.antigravity',
  claude: 'root.claude',
  github: 'root.github',
  local: 'root.local',
  desktop: 'root.desktop'
};

function renderSuggestedRoots() {
  const container = $('suggestedRoots');
  container.innerHTML = '';
  for (const r of state.health?.suggestedRoots || []) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'root-pill';
    const key = ROOT_KEYS[r.tag];
    const label = key && t(key) !== key ? t(key) : r.label;
    btn.textContent = `${label} (${fmt(r.candidateCount)})`;
    btn.title = r.path;
    btn.addEventListener('click', () => discoverLocal([r.path]));
    container.appendChild(btn);
  }
}

function renderScanSummary() {
  const el = $('scanSummary');
  const info = state.lastScanInfo;
  if (info) {
    el.textContent = t('disc.scanSummary', {
      drives: (info.drivesScanned || []).map((d) => `\u2066${d}\u2069`).join(', '),
      sec: ((info.durationMs || 0) / 1000).toFixed(1),
      confirmed: fmt(info.confirmedCount ?? 0),
      possible: fmt(info.possibleCount ?? 0)
    });
    el.classList.remove('hidden');
    return;
  }
  const totalLocal = state.localProjects.length + state.possibleProjects.length;
  if (state.restoredFromCache && totalLocal > 0 && state.sourceMode !== 'github') {
    el.textContent = t('disc.restoredNotice', { n: fmt(totalLocal) });
    el.classList.remove('hidden');
    return;
  }
  el.classList.add('hidden');
  el.textContent = '';
}

function selectedTotal() {
  if (state.sourceMode === 'github') return state.selectedGithubRepos.size;
  return state.selectedLocalPaths.size;
}

function renderSelectedCount() {
  const rawLocalTotal = state.localProjects.length + state.possibleProjects.length;
  const activeTotal = activeLocalProjects().length + state.possibleProjects.length;
  const totalDiscovered = state.sourceMode === 'github' ? state.githubRepos.length : activeTotal;
  const excludedCount = state.sourceMode === 'github' ? 0 : getAiExcludedInfoMap().size;
  $('selectedCountBadge').textContent =
    excludedCount > 0
      ? t('disc.countWithExcluded', {
          selected: fmt(selectedTotal()),
          total: fmt(totalDiscovered),
          excluded: fmt(excludedCount)
        })
      : t('disc.count', {
          selected: fmt(selectedTotal()),
          total: fmt(totalDiscovered)
        });
  $('btnClearRescan')?.classList.toggle('hidden', (state.sourceMode === 'github' ? state.githubRepos.length : rawLocalTotal) === 0);
  renderRunState();
  renderSteps();
  renderTemplatesTab();
}

function getRunPortfolioLabelText() {
  const n = selectedTotal();
  if (n === 0) return t('run.portfolio');
  const { selectedLocal, selectedGh } = getSelectedProjectObjects();
  const activeItems = state.sourceMode === 'github' ? selectedGh : selectedLocal;
  const estTokens = state.previewPackStats?.estimatedTokens ?? state.lastPackStats?.estimatedTokens ?? 0;
  const batchCount =
    estTokens > BATCH_BUDGET_TOKENS && activeItems.length > 1
      ? buildSmartBatchesClient(activeItems, BATCH_BUDGET_TOKENS).batchCount
      : 1;
  return batchCount > 1
    ? t('run.portfolioBatches', { n: fmt(n), batches: fmt(batchCount) })
    : t('run.portfolioN', { n: fmt(n) });
}

function getFirstXrayTargetName() {
  if (state.sourceMode === 'github') {
    const first = Array.from(state.selectedGithubRepos)[0] || '';
    return first ? first.split('/').pop() || first : '';
  }
  const firstPath = Array.from(state.selectedLocalPaths)[0] || '';
  if (!firstPath) return '';
  const matched = [...state.localProjects, ...state.possibleProjects].find((p) => p.path === firstPath);
  return matched?.name || firstPath.split(/[\\/]/).filter(Boolean).pop() || '';
}

function createEmptyStateCta() {
  const hasProjs = state.sourceMode === 'github'
    ? state.githubRepos.length > 0
    : state.localProjects.length + state.possibleProjects.length > 0;
  const cta = document.createElement('button');
  cta.type = 'button';
  cta.className = hasProjs ? 'btn btn-primary btn-sm welcome-run-cta' : 'btn btn-primary btn-sm';
  cta.textContent = hasProjs
    ? getRunPortfolioLabelText()
    : t(state.sourceMode === 'github' ? 'src.fetch' : 'src.loadDemo');
  cta.disabled = Boolean(state.loading) || (hasProjs && selectedTotal() === 0);
  cta.addEventListener('click', () => {
    if (hasProjs) runPortfolioBrain();
    else if (state.sourceMode === 'github') fetchGithubInventory();
    else $('btnLoadDemo')?.click();
  });
  return cta;
}

function renderRunState() {
  const n = selectedTotal();
  const busy = Boolean(state.loading);
  const blocked = busy || n === 0;
  $('btnRunPortfolio').disabled = blocked;
  const snapBtn = $('btnRunSnapGate');
  if (snapBtn) snapBtn.disabled = blocked;
  const xrayBtn = $('btnRunSingleXray');
  xrayBtn.disabled = blocked;
  const xrayLabelEl = xrayBtn.querySelector('span[data-i18n="run.xray"]');
  if (xrayLabelEl) {
    const targetName = getFirstXrayTargetName();
    xrayLabelEl.textContent = n > 0 && targetName ? t('run.xrayNamed', { name: targetName }) : t('run.xray');
  }
  $('runHint').hidden = n > 0;
  const label = getRunPortfolioLabelText();
  $('runPortfolioLabel').textContent = label;
  document.querySelectorAll('.welcome-run-cta').forEach((cta) => {
    cta.textContent = label;
    cta.disabled = blocked;
  });
  for (const id of [
    'btnAutoDetect',
    'btnFullPcScan',
    'btnScanCustom',
    'btnLoadDemo',
    'btnFetchGithub',
    'btnAddSingleRepo',
    'btnRunAllBatches',
    'btnAiTriage',
    'btnAuditDuplicates',
    'btnClearRescan'
  ]) {
    const el = $(id);
    if (el) el.disabled = busy;
  }
  document
    .querySelectorAll('#cachedLensBar button, .btn-run-batch, .btn-card-xray, .btn-snap-xray, .btn-gen-fix-patch, .btn-gen-transplant-patch')
    .forEach((b) => {
      b.disabled = busy;
    });
  const chatDisabled = busy || !state.sessionId;
  if ($('chatInput')) $('chatInput').disabled = chatDisabled;
  const chatSend = $('chatForm')?.querySelector('button[type="submit"]');
  if (chatSend) chatSend.disabled = chatDisabled;
  document.querySelectorAll('#quickPrompts button').forEach((b) => {
    b.disabled = chatDisabled;
  });
  renderXrayPicker();
}

function renderSteps() {
  const hasSourceData =
    state.sourceMode === 'github'
      ? state.githubRepos.length > 0
      : state.localProjects.length + state.possibleProjects.length > 0;
  const marks = [
    hasSourceData,
    selectedTotal() > 0,
    Boolean(state.lastTelemetry)
  ];
  marks.forEach((done, i) => {
    const el = $(`stepNo${i + 1}`);
    el.dataset.done = String(done);
    el.textContent = done ? '✓' : String(i + 1);
  });
}

function renderDrivePicker() {
  const drives = state.health?.drives || [];
  const row = $('drivePickerRow');
  const list = $('drivePicker');
  if (drives.length === 0) {
    row.classList.add('hidden');
    list.innerHTML = '';
    return;
  }
  if (state.selectedDrives.size === 0) {
    for (const d of drives) state.selectedDrives.add(d);
  }
  row.classList.remove('hidden');
  list.innerHTML = '';
  for (const d of drives) {
    const lbl = document.createElement('label');
    lbl.className = 'drive-check';
    lbl.innerHTML = `<input type="checkbox" ${state.selectedDrives.has(d) ? 'checked' : ''} /><span dir="ltr">${esc(d)}</span>`;
    const cb = lbl.querySelector('input');
    cb.addEventListener('change', () => {
      if (cb.checked) state.selectedDrives.add(d);
      else state.selectedDrives.delete(d);
      persistDiscoveryState();
    });
    list.appendChild(lbl);
  }
}

function renderScanProgress(prog) {
  state.lastScanProgress = prog || null;
  const panel = $('scanProgressPanel');
  if (!prog) {
    panel.classList.add('hidden');
    return;
  }
  panel.classList.remove('hidden');
  const isDone = prog.phase === 'done';
  $('btnStopFullScan').hidden = isDone;
  $('scanProgressTitle').textContent =
    prog.phase === 'registries'
      ? t('scan.registries')
      : prog.stoppedEarly
      ? t('scan.stopped')
      : isDone
      ? t('scan.title')
      : t('scan.scanning');

  const pills = $('scanDrivePills');
  pills.innerHTML = '';
  for (const d of prog.drives || []) {
    const icon = d.status === 'done' ? '✓' : d.status === 'stopped' ? '⏸' : '⟳';
    const sp = document.createElement('span');
    sp.className = `drive-pill ${esc(d.status)}`;
    sp.setAttribute('dir', 'ltr');
    sp.textContent = `${d.drive} ${icon} ${fmt(d.dirsVisited)}`;
    sp.title = d.currentPath || d.drive;
    pills.appendChild(sp);
  }

  const curPath = prog.currentPath || '';
  const pathEl = $('scanLivePath');
  pathEl.textContent = curPath;
  pathEl.title = curPath;
  pathEl.hidden = !curPath;

  $('scanLiveStats').textContent = t('scan.stats', {
    dirs: fmt(prog.dirsVisitedTotal ?? 0),
    confirmed: fmt(prog.confirmedCount ?? 0),
    possible: fmt(prog.possibleCount ?? 0),
    elapsed: ((prog.elapsedMs || 0) / 1000).toFixed(1),
    max: Math.round((prog.maxDurationMs || 45_000) / 1000)
  });
}

function formatShortDate(iso) {
  if (!iso) return '';
  try {
    return new Intl.DateTimeFormat(currentIntlLocale(), { dateStyle: 'medium' }).format(new Date(iso));
  } catch {
    return String(iso).slice(0, 10);
  }
}

function shortenPath(fullPath) {
  if (!fullPath) return '';
  const sep = fullPath.includes('\\') && !fullPath.startsWith('/') ? '\\' : '/';
  const parts = fullPath.split(/[\\/]+/).filter(Boolean);
  if (parts.length <= 3) return fullPath;
  const lead = fullPath.startsWith('/') ? `/${parts[0]}` : parts[0];
  return `${lead}${sep}…${sep}${parts.slice(-2).join(sep)}`;
}

async function openProjectFolder(dirPath) {
  showError('');
  try {
    await apiPost('/api/open-folder', { path: dirPath });
  } catch (err) {
    showError(err.message);
  }
}

function renderAiFilterChips() {
  const counts = new Map();
  let dupCount = 0;
  const active = activeLocalProjects();
  for (const p of active) {
    for (const tool of p.aiTools || []) counts.set(tool, (counts.get(tool) || 0) + 1);
    if (p.duplicateInfo) dupCount += 1;
  }

  const container = $('aiFilterChips');
  container.innerHTML = '';
  const make = (value, label) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'chip';
    chip.textContent = label;
    chip.setAttribute('aria-pressed', String(state.aiFilter === value));
    chip.addEventListener('click', () => {
      state.aiFilter = value;
      renderAiFilterChips();
      renderProjectChecklist();
      persistDiscoveryState();
    });
    container.appendChild(chip);
  };
  if (state.localProjects.length === 0) {
    $('btnAuditDuplicates').classList.add('hidden');
    $('btnSelectNewestOnly').classList.add('hidden');
    $('btnAiTriage')?.classList.add('hidden');
    return;
  }
  if (state.aiFilter !== 'ALL' && state.aiFilter !== 'DUPLICATES' && !counts.has(state.aiFilter)) {
    state.aiFilter = 'ALL';
  }
  make('ALL', `${t('disc.all')} (${fmt(active.length)})`);
  if (dupCount > 0) {
    make('DUPLICATES', t('disc.duplicatesChip', { n: fmt(dupCount) }));
  }
  for (const [tool, n] of counts) make(tool, `${tool} (${fmt(n)})`);

  $('btnAuditDuplicates').classList.toggle('hidden', dupCount === 0);
  $('btnSelectNewestOnly').classList.toggle('hidden', dupCount === 0);
  $('btnAiTriage')?.classList.toggle('hidden', state.localProjects.length < 2 || state.sourceMode === 'github');
}

function filteredLocalProjects() {
  let base = activeLocalProjects();
  if (state.aiFilter === 'DUPLICATES') {
    base = base.filter((p) => Boolean(p.duplicateInfo));
  } else if (state.aiFilter !== 'ALL') {
    base = base.filter((p) => (p.aiTools || []).includes(state.aiFilter));
  }
  const q = (state.localSearch || '').trim().toLowerCase();
  if (!q) return base;
  return base.filter((p) => {
    const hay = `${p.name || ''} ${p.path || ''} ${(p.techStack || []).join(' ')} ${p.localDescription || ''}`.toLowerCase();
    return hay.includes(q);
  });
}

function buildProjectCheckboxItem(p, { excludedInfo = null } = {}) {
  const row = document.createElement('div');
  row.className = 'project-item';
  row.title = p.path;
  const ghBadge = p.isGithubLinked
    ? `<span class="gh-pill">${esc(t('disc.githubLinked'))}</span>`
    : `<span class="local-pill">${esc(t('disc.localOnly'))}</span>`;

  const pTypeKey = `projType.${p.projectType || 'library'}`;
  const pTypeLabel = t(pTypeKey) !== pTypeKey ? t(pTypeKey) : (p.projectType || 'library');
  const typeBadge = p.projectType ? `<span class="type-pill">${esc(pTypeLabel)}</span>` : '';

  const svcs = Array.isArray(p.onlineServices) ? p.onlineServices : [];
  const svcBadges = svcs
    .slice(0, 4)
    .map((s) => `<span class="service-pill" dir="ltr">${esc(s)}</span>`)
    .join('') + (svcs.length > 4 ? `<span class="badge">+${fmt(svcs.length - 4)}</span>` : '');

  let dupBadge = '';
  if (p.duplicateInfo) {
    const reasonKey = `dup.reason.${p.duplicateInfo.reason || 'similar_structure'}`;
    const reasonLabel = t(reasonKey) !== reasonKey ? t(reasonKey) : '';
    const titleParts = [reasonLabel, p.duplicateInfo.matchedGithubRepo].filter(Boolean);
    const titleAttr = titleParts.length ? ` title="${esc(titleParts.join(' · '))}"` : '';
    if (p.duplicateInfo.role === 'newest') {
      const labelText = reasonLabel ? `${t('disc.newestCopy')} · ${reasonLabel}` : t('disc.newestCopy');
      dupBadge = `<span class="dup-newest"${titleAttr}>${esc(labelText)}</span>`;
    } else {
      const msg = p.duplicateInfo.daysBehind > 0
        ? t('disc.olderDupDays', { name: p.duplicateInfo.newestName, days: fmt(p.duplicateInfo.daysBehind) })
        : t('disc.olderDup', { name: p.duplicateInfo.newestName });
      const labelText = reasonLabel ? `${msg} · ${reasonLabel}` : msg;
      dupBadge = `<span class="dup-older"${titleAttr}>${esc(labelText)}</span>`;
    }
  }
  const simGhBadge = p.similarGithubRepo
    ? `<span class="dup-gh-match">${esc(t('disc.matchesGithub', { repo: p.similarGithubRepo.fullName }))}</span>`
    : '';
  let triageReasonBadge = '';
  if (excludedInfo) {
    const rCode = String(excludedInfo.reason || 'noise');
    const rKey = `triage.reason.${rCode}`;
    const rLabel = t(rKey) !== rKey ? t(rKey) : rCode;
    triageReasonBadge = `<span class="triage-reason-pill" title="${esc(excludedInfo.detail || '')}">${esc(rLabel)}</span>`;
  }
  const dateStr = formatShortDate(p.latestActivityDate);

  const showSplitBtn = (p.estimatedTokens || 0) >= 500_000;
  const cbId = `proj-cb-${Math.random().toString(36).slice(2, 9)}`;

  row.innerHTML = `
    <input id="${cbId}" type="checkbox" ${state.selectedLocalPaths.has(p.path) ? 'checked' : ''} />
    <div class="project-item-body">
      <label for="${cbId}" class="project-item-title" style="cursor:pointer"><span>${esc(p.name)}</span><span class="badge badge-mono">${esc(t('gauge.tokens', { n: fmt(p.estimatedTokens || 0) }))}</span></label>
      ${p.localDescription ? `<span class="local-desc" dir="auto">${esc(p.localDescription)}</span>` : ''}
      <div class="project-path-row">
        <span class="project-path-text" title="${esc(p.path)}">${esc(shortenPath(p.path))}</span>
        <span style="display:inline-flex;align-items:center;justify-content:space-between;gap:8px;flex:1 1 100%;min-width:0;flex-wrap:wrap">
          ${dateStr ? `<span>${esc(t('disc.updatedAt', { date: dateStr }))}</span>` : '<span></span>'}
          <span style="display:inline-flex;gap:5px;flex-shrink:0">
            ${showSplitBtn ? `<button type="button" class="btn-split-folders">${esc(t('split.btn'))}</button>` : ''}
            <button type="button" class="btn-open-folder" aria-label="${esc(t('disc.openFolderAria', { name: p.name }))}"><span aria-hidden="true">📁</span> ${esc(t('disc.openFolder'))}</button>
          </span>
        </span>
      </div>
      <div class="project-item-meta">
        ${typeBadge}
        ${ghBadge}
        ${triageReasonBadge}
        ${svcBadges}
        ${dupBadge}
        ${simGhBadge}
        ${(p.aiTools || []).map((x) => `<span class="tool-tag">${esc(x)}</span>`).join('')}
        ${p.techStack?.length ? `<span dir="ltr">${esc(p.techStack.join(', '))}</span>` : ''}
        ${p.branch ? `<span dir="ltr">git:${esc(p.branch)}${p.dirtyCount ? ` (${fmt(p.dirtyCount)}*)` : ''}</span>` : ''}
      </div>
    </div>`;
  const cb = row.querySelector('input');
  cb.addEventListener('change', async () => {
    state.batchPlan = null;
    if (cb.checked) state.selectedLocalPaths.add(p.path);
    else state.selectedLocalPaths.delete(p.path);
    renderSelectedCount();
    persistDiscoveryState();
    await updatePackPreview();
  });
  row.querySelector('.btn-split-folders')?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    openBreakdownModal(p.path);
  });
  const openBtn = row.querySelector('.btn-open-folder');
  openBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    openProjectFolder(p.path);
  });
  row.addEventListener('click', (e) => {
    if (e.target.closest('button, input, label, a')) return;
    cb.checked = !cb.checked;
    cb.dispatchEvent(new Event('change'));
  });
  return row;
}

function renderProjectChecklist() {
  const list = $('projectChecklist');
  renderSelectedCount();
  const items = filteredLocalProjects();
  if (items.length === 0) {
    list.innerHTML = `<div class="empty-mini">${esc(t('disc.none'))}</div>`;
  } else {
    list.innerHTML = '';
    for (const p of items) {
      list.appendChild(buildProjectCheckboxItem(p));
    }
  }
  renderAiExcludedChecklist();
  renderPossibleChecklist();
}

function renderAiExcludedChecklist() {
  const details = $('aiExcludedDetails');
  const summary = $('aiExcludedSummary');
  const list = $('aiExcludedChecklist');
  if (!details || !summary || !list) return;
  const excludedMap = getAiExcludedInfoMap();
  const excludedProjects = excludedMap.size > 0 && state.sourceMode !== 'github'
    ? state.localProjects
        .map((p) => ({
          project: p,
          info: excludedMap.get(normPathKey(p.path))
        }))
        .filter((x) => Boolean(x.info))
    : [];
  if (excludedProjects.length === 0) {
    details.hidden = true;
    list.innerHTML = '';
    return;
  }
  details.hidden = false;
  summary.textContent = t('triage.excludedSection', { n: fmt(excludedProjects.length) });
  list.innerHTML = '';
  for (const { project, info } of excludedProjects) {
    list.appendChild(buildProjectCheckboxItem(project, { excludedInfo: info }));
  }
}

function renderPossibleChecklist() {
  const details = $('possibleDetails');
  const summary = $('possibleSummary');
  const list = $('possibleChecklist');
  if (state.possibleProjects.length === 0) {
    details.hidden = true;
    list.innerHTML = '';
    return;
  }
  details.hidden = false;
  summary.textContent = t('disc.possibleTitle', { n: fmt(state.possibleProjects.length) });
  list.innerHTML = '';
  for (const p of state.possibleProjects) {
    list.appendChild(buildProjectCheckboxItem(p));
  }
}

const BATCH_BUDGET_TOKENS = 3_500_000;
const SAVANT_MAX_TOKENS = 4_194_304;

function getSelectedProjectObjects() {
  const byPath = new Map();
  for (const p of state.localProjects) byPath.set(p.path, p);
  for (const p of state.possibleProjects) byPath.set(p.path, p);
  const selectedLocal = [];
  for (const pPath of state.selectedLocalPaths) {
    const obj = byPath.get(pPath);
    if (obj) selectedLocal.push(obj);
  }
  const ghByName = new Map(state.githubRepos.map((r) => [r.fullName, r]));
  const selectedGh = [];
  for (const fullName of state.selectedGithubRepos) {
    const r = ghByName.get(fullName);
    if (r) {
      selectedGh.push({
        ...r,
        estimatedTokens: Math.max(500, Number(r.estimatedTokens) || 1500),
        projectType: r.language || 'github'
      });
    } else {
      selectedGh.push({ fullName, name: fullName, estimatedTokens: 1500, projectType: 'github' });
    }
  }
  return { selectedLocal, selectedGh };
}

function buildSmartBatchesClient(projects = [], budgetTokens = BATCH_BUDGET_TOKENS) {
  const valid = projects.filter(Boolean);
  const totalTokens = valid.reduce((acc, p) => acc + Math.max(1, Number(p.estimatedTokens) || 1), 0);
  if (valid.length === 0) {
    return { totalTokens: 0, needsSplit: false, batchCount: 0, batches: [] };
  }

  const dupBuckets = new Map();
  const singles = [];
  for (const p of valid) {
    const gid = p.duplicateInfo?.groupId;
    if (gid) {
      if (!dupBuckets.has(gid)) dupBuckets.set(gid, []);
      dupBuckets.get(gid).push(p);
    } else {
      singles.push(p);
    }
  }

  const clusters = [];
  for (const group of dupBuckets.values()) {
    const sorted = [...group].sort((a, b) => {
      if (a.duplicateInfo?.role === 'newest' && b.duplicateInfo?.role !== 'newest') return -1;
      if (b.duplicateInfo?.role === 'newest' && a.duplicateInfo?.role !== 'newest') return 1;
      return (Date.parse(b.latestActivityDate || '') || 0) - (Date.parse(a.latestActivityDate || '') || 0);
    });
    const sum = sorted.reduce((acc, p) => acc + Math.max(1, Number(p.estimatedTokens) || 1), 0);
    if (sum <= budgetTokens) {
      clusters.push({ tokens: sum, primaryType: sorted[0]?.projectType || 'library', projects: sorted });
    } else {
      let cur = [];
      let curTok = 0;
      for (const p of sorted) {
        const pt = Math.max(1, Number(p.estimatedTokens) || 1);
        if (cur.length > 0 && curTok + pt > budgetTokens) {
          clusters.push({ tokens: curTok, primaryType: cur[0]?.projectType || 'library', projects: cur });
          cur = [];
          curTok = 0;
        }
        cur.push(p);
        curTok += pt;
      }
      if (cur.length > 0) {
        clusters.push({ tokens: curTok, primaryType: cur[0]?.projectType || 'library', projects: cur });
      }
    }
  }

  const prefixOf = (p) => {
    const base = String(p?.name || '').toLowerCase().split(/[-_]/)[0];
    return base.length >= 3 ? base : '';
  };
  const ownerOf = (p) => {
    const slug = String(p?.githubSlug || p?.fullName || '').toLowerCase();
    return slug.includes('/') ? slug.split('/')[0] : '';
  };

  const familyBuckets = new Map();
  const remainingSingles = [];
  for (const p of singles) {
    const px = prefixOf(p);
    if (px) {
      if (!familyBuckets.has(px)) familyBuckets.set(px, []);
      familyBuckets.get(px).push(p);
    } else {
      remainingSingles.push(p);
    }
  }
  for (const fam of familyBuckets.values()) {
    const famTokens = fam.reduce((acc, p) => acc + Math.max(1, Number(p.estimatedTokens) || 1), 0);
    const famTypes = new Set(fam.map((p) => p.projectType || 'library'));
    if (fam.length >= 2 && famTypes.size >= 2 && famTokens <= budgetTokens) {
      clusters.push({
        tokens: famTokens,
        primaryType: fam[0]?.projectType || 'library',
        projects: fam
      });
    } else {
      for (const p of fam) remainingSingles.push(p);
    }
  }
  for (const p of remainingSingles) {
    clusters.push({
      tokens: Math.max(1, Number(p.estimatedTokens) || 1),
      primaryType: p.projectType || 'library',
      projects: [p]
    });
  }

  clusters.sort((a, b) => b.tokens - a.tokens);
  const bins = [];
  for (const cl of clusters) {
    const clPrefixes = new Set(cl.projects.map(prefixOf).filter(Boolean));
    const clOwners = new Set(cl.projects.map(ownerOf).filter(Boolean));
    if (cl.tokens > budgetTokens && cl.projects.length === 1) {
      bins.push({
        totalTokens: cl.tokens,
        trimmedNotice: true,
        types: new Set([cl.primaryType]),
        prefixes: clPrefixes,
        owners: clOwners,
        projects: [...cl.projects]
      });
      continue;
    }
    let bestIdx = -1;
    let bestScore = -Infinity;
    for (let i = 0; i < bins.length; i += 1) {
      const bin = bins[i];
      if (bin.trimmedNotice) continue;
      if (bin.totalTokens + cl.tokens <= budgetTokens) {
        let affinity = 0;
        for (const px of clPrefixes) {
          if (bin.prefixes.has(px)) affinity += 2_000_000;
        }
        for (const ow of clOwners) {
          if (bin.owners.has(ow)) affinity += 500_000;
        }
        const isClient = cl.primaryType === 'web' || cl.primaryType === 'mobile' || cl.primaryType === 'desktop';
        const isServer = cl.primaryType === 'backend' || cl.primaryType === 'ai_agent';
        const binHasServer = bin.types.has('backend') || bin.types.has('ai_agent');
        const binHasClient = bin.types.has('web') || bin.types.has('mobile') || bin.types.has('desktop');
        if ((isClient && binHasServer) || (isServer && binHasClient)) {
          affinity += 300_000;
        }
        const score = affinity - i;
        if (score > bestScore) {
          bestScore = score;
          bestIdx = i;
        }
      }
    }
    if (bestIdx === -1) {
      bins.push({
        totalTokens: cl.tokens,
        trimmedNotice: false,
        types: new Set([cl.primaryType]),
        prefixes: clPrefixes,
        owners: clOwners,
        projects: [...cl.projects]
      });
    } else {
      bins[bestIdx].totalTokens += cl.tokens;
      bins[bestIdx].types.add(cl.primaryType);
      for (const px of clPrefixes) bins[bestIdx].prefixes.add(px);
      for (const ow of clOwners) bins[bestIdx].owners.add(ow);
      bins[bestIdx].projects.push(...cl.projects);
    }
  }

  const batches = bins.map((b, i) => ({
    index: i + 1,
    totalTokens: b.totalTokens,
    pctOfWindow: Number(((b.totalTokens / SAVANT_MAX_TOKENS) * 100).toFixed(2)),
    projectCount: b.projects.length,
    trimmedNotice: b.trimmedNotice,
    projects: b.projects
  }));

  return {
    totalTokens,
    needsSplit: totalTokens > budgetTokens && valid.length > 1,
    batchCount: batches.length,
    batches
  };
}

function getSelectionKey() {
  if (state.sourceMode === 'github') {
    return `github|${Array.from(state.selectedGithubRepos).sort().join('\n')}`;
  }
  return `${state.sourceMode || 'local'}|${Array.from(state.selectedLocalPaths).sort().join('\n')}`;
}

function computeInstantPackStats() {
  const selectionKey = getSelectionKey();
  if (state.sourceMode === 'github') {
    const { selectedGh } = getSelectedProjectObjects();
    let estimatedTokens = 0;
    for (const r of selectedGh) {
      estimatedTokens += Math.max(500, Number(r.estimatedTokens) || 1500);
    }
    const pctOfWindow = Number(((estimatedTokens / SAVANT_MAX_TOKENS) * 100).toFixed(2));
    return {
      totalFiles: 0,
      totalChars: estimatedTokens * 4,
      estimatedTokens,
      maxContextTokens: SAVANT_MAX_TOKENS,
      pctOfWindow,
      perProjectStats: [],
      redactedFilesCount: 0,
      redactedPatternsCount: 0,
      truncatedFilesCount: 0,
      skippedLargeFilesCount: 0,
      unclonedGithubCount: selectedGh.length,
      _instant: true,
      _selectionKey: selectionKey
    };
  }
  const { selectedLocal } = getSelectedProjectObjects();
  let estimatedTokens = 0;
  let totalFiles = 0;
  for (const p of selectedLocal) {
    estimatedTokens += Math.max(1, Number(p.estimatedTokens) || 0);
    totalFiles += Number(p.fileCount) || 0;
  }
  const pctOfWindow = Number(((estimatedTokens / SAVANT_MAX_TOKENS) * 100).toFixed(2));
  return {
    totalFiles,
    totalChars: estimatedTokens * 4,
    estimatedTokens,
    maxContextTokens: SAVANT_MAX_TOKENS,
    pctOfWindow,
    perProjectStats: [],
    redactedFilesCount: 0,
    redactedPatternsCount: 0,
    truncatedFilesCount: 0,
    skippedLargeFilesCount: 0,
    unclonedGithubCount: 0,
    _instant: true,
    _selectionKey: selectionKey
  };
}

function renderBatchBannerAndPlan() {
  const { selectedLocal, selectedGh } = getSelectedProjectObjects();
  const isGithub = state.sourceMode === 'github';
  const activeItems = isGithub ? selectedGh : selectedLocal;
  const tokens = state.previewPackStats?.estimatedTokens ?? state.lastPackStats?.estimatedTokens ?? 0;
  const planPreview = buildSmartBatchesClient(activeItems, BATCH_BUDGET_TOKENS);

  const banner = $('batchBanner');
  if (tokens > BATCH_BUDGET_TOKENS && activeItems.length > 1) {
    banner.classList.remove('hidden');
    $('batchBannerText').textContent = t('batch.overLimit', {
      tokens: fmt(tokens),
      count: fmt(planPreview.batchCount)
    });
    const hasDups = !isGithub && state.localProjects.some((p) => p.duplicateInfo?.role === 'older_duplicate');
    $('btnBatchNewestOnly').hidden = isGithub || !hasDups;
  } else {
    banner.classList.add('hidden');
  }

  const panel = $('batchPlanPanel');
  const list = $('batchPlanList');
  if (!state.batchPlan || !state.batchPlan.batches?.length) {
    panel.classList.add('hidden');
    list.innerHTML = '';
    return;
  }

  panel.classList.remove('hidden');
  $('batchPlanTitle').textContent = t('batch.planTitle', { n: fmt(state.batchPlan.batches.length) });
  list.innerHTML = '';
  for (const batch of state.batchPlan.batches) {
    const row = document.createElement('div');
    row.className = 'batch-item';
    const previewNames = batch.projects.slice(0, 3).map((p) => p.name || p.fullName).join(', ') + (batch.projects.length > 3 ? ` +${fmt(batch.projects.length - 3)}` : '');
    row.innerHTML = `
      <div class="batch-item-info">
        <strong>${esc(t('batch.itemLabel', { i: fmt(batch.index), projects: fmt(batch.projectCount), tokens: fmt(batch.totalTokens), pct: fmt(batch.pctOfWindow) }))}</strong>
        <span class="hint" style="margin:0">${esc(previewNames)}${batch.trimmedNotice ? ` · ${esc(t('batch.trimmed'))}` : ''}</span>
      </div>
      <div class="batch-item-actions">
        <button type="button" class="btn btn-outline btn-sm btn-select-batch">${esc(t('batch.selectBatch'))}</button>
        <button type="button" class="btn btn-secondary btn-sm btn-run-batch">${esc(t('batch.runBatch'))}</button>
      </div>`;
    row.querySelector('.btn-select-batch').addEventListener('click', () => {
      if (isGithub) {
        state.selectedGithubRepos = new Set(batch.projects.map((p) => p.fullName || p.name));
        renderGithubList();
        renderSelectedCount();
        updatePackPreview();
      } else {
        state.selectedLocalPaths = new Set(batch.projects.map((p) => p.path));
        renderProjectChecklist();
        updatePackPreview();
      }
    });
    row.querySelector('.btn-run-batch').addEventListener('click', () => {
      if (isGithub) {
        const repos = batch.projects.map((p) => p.fullName || p.name);
        state.selectedGithubRepos = new Set(repos);
        renderGithubList();
        renderSelectedCount();
        updatePackPreview();
        runPortfolioBrain({ overrideProjectPaths: [], overrideGithubRepos: repos, keepBatchPanel: true });
      } else {
        const paths = batch.projects.map((p) => p.path);
        state.selectedLocalPaths = new Set(paths);
        renderProjectChecklist();
        updatePackPreview();
        runPortfolioBrain({ overrideProjectPaths: paths, overrideGithubRepos: [], keepBatchPanel: true });
      }
    });
    list.appendChild(row);
  }
}

function autoSplitSelection() {
  const { selectedLocal, selectedGh } = getSelectedProjectObjects();
  const activeItems = state.sourceMode === 'github' ? selectedGh : selectedLocal;
  state.batchPlan = buildSmartBatchesClient(activeItems, BATCH_BUDGET_TOKENS);
  renderBatchBannerAndPlan();
}

function selectNewestCopiesOnly() {
  state.batchPlan = null;
  const keepPaths = new Set();
  for (const p of state.localProjects) {
    if (p.duplicateInfo?.role !== 'older_duplicate') keepPaths.add(p.path);
  }
  state.selectedLocalPaths = keepPaths;
  renderProjectChecklist();
  renderPortfolioBoard();
  persistDiscoveryState();
  updatePackPreview();
}

function renderGauge() {
  const s = state.previewPackStats || state.lastPackStats;
  const tokens = s?.estimatedTokens || 0;
  const pct = s?.pctOfWindow || 0;
  const uncloned = s?.unclonedGithubCount || 0;
  const isGhEstimate = state.sourceMode === 'github' && uncloned > 0 && (s?.totalFiles || 0) === 0;
  $('packTokensBadge').textContent = t('gauge.tokens', {
    n: (isGhEstimate && tokens > 0 ? '~' : '') + fmt(tokens)
  });
  $('gaugeFill').style.width = `${Math.min(100, Math.max(tokens > 0 ? 2 : 0, pct))}%`;
  $('gaugeTrack').setAttribute('aria-valuenow', String(Math.min(100, Math.max(0, Math.round(pct)))));
  $('gaugeTrack').setAttribute('aria-valuetext', `${pct}%`);
  $('gaugePctText').textContent = isGhEstimate
    ? t('gauge.pctGh', {
        pct: fmt(pct),
        max: fmt(4194304),
        repos: fmt(uncloned)
      })
    : t('gauge.pct', {
        pct: fmt(pct),
        max: fmt(4194304),
        files: fmt(s?.totalFiles || 0)
      }) + (uncloned > 0 ? t('gauge.unclonedGh', { n: fmt(uncloned) }) : '');
  $('redactionBadge').textContent = t('gauge.redacted', {
    n: fmt((s?.redactedFilesCount || 0) + (s?.redactedPatternsCount || 0))
  });
  renderBatchBannerAndPlan();
  renderRunState();
  renderSteps();
}

async function updatePackPreview() {
  // Instant 0ms local update from discovered project stats in memory
  const instant = computeInstantPackStats();
  state.previewPackStats = instant;
  state.lastPackStats = instant;
  renderGauge();

  if (state.previewTimer) clearTimeout(state.previewTimer);
  if (state.previewAbort) {
    state.previewAbort.abort();
    state.previewAbort = null;
  }

  // Only fetch exact secret-redaction count in background when <= 10 local projects selected
  if (state.sourceMode === 'github' || state.selectedLocalPaths.size === 0 || state.selectedLocalPaths.size > 10) return;

  const expectedKey = instant._selectionKey;
  state.previewTimer = setTimeout(async () => {
    const ac = new AbortController();
    state.previewAbort = ac;
    try {
      const stats = await apiPost(
        '/api/pack/preview',
        {
          projectPaths: Array.from(state.selectedLocalPaths),
          githubRepos: []
        },
        { signal: ac.signal }
      );
      if (state.previewAbort === ac && getSelectionKey() === expectedKey) {
        const exact = { ...stats, _instant: false, _selectionKey: expectedKey };
        state.previewPackStats = exact;
        state.lastPackStats = exact;
        renderGauge();
      }
    } catch {
      /* preview is best-effort */
    }
  }, 350);
}

function renderGithubList() {
  const sum = state.githubSummary;
  const sumEl = $('ghSummary');
  if (sum) {
    sumEl.classList.remove('hidden');
    sumEl.textContent = t('gh.summary', {
      total: fmt(sum.totalGithub ?? 0),
      pub: fmt(sum.publicCount ?? 0),
      priv: fmt(sum.privateCount ?? 0),
      arch: fmt(sum.archivedCount ?? 0),
      synced: fmt(sum.syncedCount ?? 0),
      ghonly: fmt(sum.githubOnlyCount ?? 0)
    });
  } else {
    sumEl.classList.add('hidden');
    sumEl.textContent = '';
  }
  const list = $('ghRepoList');
  if (state.githubRepos.length === 0) {
    list.innerHTML = `<div class="empty-mini">${esc(t('disc.ghNone'))}</div>`;
    return;
  }
  list.innerHTML = '';
  for (const r of state.githubRepos) {
    const estTokens = Math.max(500, Number(r.estimatedTokens) || 1500);
    const shortDesc = r.description ? String(r.description).slice(0, 120) : '';
    const sizeText = r.sizeKb ? ` · ${fmt(r.sizeKb)} KB` : '';
    const item = document.createElement('label');
    item.className = 'project-item';
    item.innerHTML = `
      <input type="checkbox" ${state.selectedGithubRepos.has(r.fullName) ? 'checked' : ''} />
      <span class="project-item-body">
        <span class="project-item-title">
          <span dir="ltr">${esc(r.fullName)}</span>
          <span class="badge">${esc(t('gauge.tokens', { n: '~' + fmt(estTokens) }))}</span>
          <span class="badge">${esc(t(r.visibility === 'private' ? 'gh.private' : 'gh.public'))}</span>
        </span>
        ${shortDesc ? `<span class="local-desc" dir="auto">${esc(shortDesc)}</span>` : ''}
        <span class="project-item-meta"><span class="tool-tag">${esc(t('gh.sync.' + r.syncState))}</span><span>${esc(r.language)}${esc(sizeText)}</span></span>
      </span>`;
    const cb = item.querySelector('input');
    cb.addEventListener('change', async () => {
      if (cb.checked) state.selectedGithubRepos.add(r.fullName);
      else state.selectedGithubRepos.delete(r.fullName);
      renderSelectedCount();
      persistDiscoveryState();
      await updatePackPreview();
    });
    list.appendChild(item);
  }
  renderXrayPicker();
}

function isValidObj(x) {
  return Boolean(x && typeof x === 'object' && !Array.isArray(x));
}

function safeArr(v) {
  return Array.isArray(v) ? v : [];
}

function safeStrList(v) {
  return Array.isArray(v) ? v.map((x) => (typeof x === 'string' ? x.trim() : '')).filter(Boolean) : [];
}

function isValidFinding(f) {
  return Boolean(
    isValidObj(f) && (String(f.title || '').trim() || String(f.impact || '').trim())
  );
}

function sanitizeExportSlug(name) {
  return (
    String(name || 'project')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}_-]+/gu, '-')
      .replace(/^-+|-+$/g, '') || 'project'
  );
}

function findMatchingSnapResult(projectName, projectPath) {
  const results = state.snapGate?.results;
  if (!Array.isArray(results) || results.length === 0) return null;
  return (
    results.find(
      (r) =>
        (projectPath && r?.path && sameLocalPath(r.path, projectPath)) ||
        (projectName && r?.name && String(r.name).toLowerCase() === String(projectName).toLowerCase())
    ) || null
  );
}

function resolveExportScope(requestedScope = 'auto') {
  if (requestedScope === 'xray' && state.xrayAnalysis) {
    return state.xrayScopeKind === 'portfolio_lens' ? 'portfolio' : 'xray';
  }
  if (
    requestedScope === 'portfolio' &&
    (state.portfolioAnalysis || state.snapGate || (state.xrayAnalysis && state.xrayScopeKind === 'portfolio_lens'))
  ) {
    return 'portfolio';
  }
  const activePane = mainTabs?.activePane?.() || '';
  if (activePane === 'tab-findings' && state.xrayAnalysis) {
    return state.xrayScopeKind === 'portfolio_lens' ? 'portfolio' : 'xray';
  }
  if (activePane === 'tab-map' && state.mapLabel?.key === 'map.repo' && state.xrayAnalysis && state.xrayScopeKind !== 'portfolio_lens') {
    return 'xray';
  }
  if (state.portfolioAnalysis || state.snapGate || (state.xrayAnalysis && state.xrayScopeKind === 'portfolio_lens')) {
    return 'portfolio';
  }
  if (state.xrayAnalysis) return 'xray';
  return 'all';
}

function getScopedMetrics(scope = 'auto') {
  const eff = resolveExportScope(scope);
  if (eff === 'xray') {
    return {
      telemetry: state.xrayTelemetry || state.lastTelemetry,
      timings: state.xrayTimings || state.lastTimings,
      packStats: state.xrayPackStats || state.lastPackStats
    };
  }
  if (eff === 'portfolio') {
    return {
      telemetry: state.portfolioTelemetry || state.lastTelemetry,
      timings: state.portfolioTimings || state.lastTimings,
      packStats: state.portfolioPackStats || state.lastPackStats
    };
  }
  return {
    telemetry: state.portfolioTelemetry || state.xrayTelemetry || state.lastTelemetry,
    timings: state.portfolioTimings || state.xrayTimings || state.lastTimings,
    packStats: state.portfolioPackStats || state.xrayPackStats || state.lastPackStats
  };
}

function getExportLabelForScope(scope) {
  if (scope === 'xray') return t('export.labelProject', { name: state.xrayProjectName || 'Repository' });
  if (scope === 'portfolio') return t('export.labelPortfolio');
  return t('export.label');
}

function renderExportBar() {
  const bar = $('exportResultsBar');
  if (!bar) return;
  const hasResults = Boolean(state.portfolioAnalysis || state.xrayAnalysis || state.snapGate);
  bar.classList.toggle('hidden', !hasResults);
  if (hasResults) {
    const scope = resolveExportScope('auto');
    const lbl = bar.querySelector('.cached-lens-label');
    if (lbl) lbl.textContent = getExportLabelForScope(scope);
  }
  if (!hasResults) {
    const fb = $('exportFeedback');
    if (fb) {
      fb.classList.add('hidden');
      fb.textContent = '';
    }
  }
}

function createInlineExportActions(scope = 'auto') {
  const labelText = getExportLabelForScope(scope);
  const wrap = document.createElement('div');
  wrap.className = 'inline-export-actions';
  wrap.setAttribute('role', 'group');
  wrap.setAttribute('aria-label', labelText);

  const label = document.createElement('span');
  label.className = 'cached-lens-label';
  label.textContent = labelText;

  const btnHandoff = document.createElement('button');
  btnHandoff.type = 'button';
  btnHandoff.className = 'btn btn-primary btn-sm';
  btnHandoff.textContent = t('export.agentHandoff');
  btnHandoff.addEventListener('click', () => exportAgentHandoffMarkdown({ scope }));

  const btnMd = document.createElement('button');
  btnMd.type = 'button';
  btnMd.className = 'btn btn-secondary btn-sm';
  btnMd.textContent = t('export.md');
  btnMd.addEventListener('click', () => exportReportMarkdown({ scope }));

  const btnJson = document.createElement('button');
  btnJson.type = 'button';
  btnJson.className = 'btn btn-secondary btn-sm';
  btnJson.textContent = t('export.json');
  btnJson.addEventListener('click', () => exportReportJson({ scope }));

  const btnDisk = document.createElement('button');
  btnDisk.type = 'button';
  btnDisk.className = 'btn btn-outline btn-sm';
  btnDisk.textContent = t('export.saveDisk');
  btnDisk.addEventListener('click', () => saveReportToDisk({ scope }));

  const fb = document.createElement('span');
  fb.className = 'hint hidden inline-export-feedback';
  fb.style.margin = '0';
  fb.setAttribute('role', 'status');

  wrap.append(label, btnHandoff, btnMd, btnJson, btnDisk, fb);
  return wrap;
}

function renderXrayPicker() {
  const bar = $('xrayPickerBar');
  const sel = $('xrayProjectSelect');
  const btn = $('btnTabRunXray');
  if (!bar || !sel || !btn) return;

  const isGh = state.sourceMode === 'github';
  const allLocal = [...state.localProjects, ...state.possibleProjects];
  const dupNames = new Set();
  const seenLocalNames = new Set();
  for (const p of allLocal) {
    const k = (p.name || '').toLowerCase();
    if (seenLocalNames.has(k)) dupNames.add(k);
    seenLocalNames.add(k);
  }
  const items = isGh
    ? state.githubRepos.map((r) => ({ value: r.fullName, label: r.fullName, selected: state.selectedGithubRepos.has(r.fullName) }))
    : allLocal.map((p) => {
        const parent = String(p.path || '').replace(/\\/g, '/').split('/').slice(-2, -1)[0] || '';
        const label = dupNames.has((p.name || '').toLowerCase()) && parent ? `${p.name} (${parent})` : p.name;
        return { value: p.path, label, selected: state.selectedLocalPaths.has(p.path) };
      });

  if (items.length === 0) {
    bar.classList.add('hidden');
    sel.innerHTML = '';
    return;
  }

  const prev = sel.value;
  bar.classList.remove('hidden');
  sel.innerHTML = items.map((it) => `<option value="${esc(it.value)}">${esc(it.label)}</option>`).join('');

  if (prev && items.some((it) => it.value === prev)) {
    sel.value = prev;
  } else if (state.xrayProjectPath && items.some((it) => sameLocalPath(it.value, state.xrayProjectPath))) {
    const match = items.find((it) => sameLocalPath(it.value, state.xrayProjectPath));
    if (match) sel.value = match.value;
  } else if (state.xrayProjectName && items.some((it) => it.label === state.xrayProjectName || it.value === state.xrayProjectName)) {
    const match = items.find((it) => it.label === state.xrayProjectName || it.value === state.xrayProjectName);
    if (match) sel.value = match.value;
  } else {
    const firstSel = items.find((it) => it.selected);
    sel.value = (firstSel || items[0]).value;
  }
  btn.disabled = state.loading;
}

function renderCachedLensBar() {
  const bar = $('cachedLensBar');
  if (!state.sessionId) {
    bar.classList.add('hidden');
    bar.innerHTML = '';
    return;
  }
  bar.classList.remove('hidden');
  bar.innerHTML = `<span class="cached-lens-label">${esc(t('lens.cachedHint'))}</span>`;
  for (const lens of ['catalog', 'templates', 'audit', 'launch']) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pill-filter';
    btn.textContent = t(`lens.${lens}`);
    btn.setAttribute('aria-pressed', String(state.activeLens === lens));
    btn.addEventListener('click', () => runCachedLensAnalysis(lens));
    bar.appendChild(btn);
  }
  if (state.multiBatchCount > 1) {
    const warn = document.createElement('span');
    warn.className = 'hint';
    warn.style.margin = '0';
    warn.textContent = t('triage.multiBatchWarn', { n: fmt(state.multiBatchCount) });
    bar.appendChild(warn);
  }
}

async function copySonnetHandoffPrompt(spec, btnEl = null) {
  const promptLines = [
    `# Reusable Template: ${spec.name || spec.sourceProject}`,
    `Use this extracted component cleanly in the new project without reading the full source repo.`,
    spec.category ? `- Category: ${spec.category}` : '',
    spec.summary || spec.concept ? `- Purpose: ${spec.summary || spec.concept}` : '',
    spec.onlineServices?.length ? `- Online Services: ${spec.onlineServices.join(', ')}` : '',
    spec.dependencies?.length ? `- Install Dependencies: ${spec.dependencies.join(', ')}` : '',
    spec.envVars?.length ? `- Required Env Vars (names only): ${spec.envVars.join(', ')}` : '',
    spec.files?.length ? `- Files:\n${spec.files.map((f) => `  - files/${f}`).join('\n')}` : '',
    spec.integrationNotes ? `- Integration Notes: ${spec.integrationNotes}` : ''
  ].filter(Boolean).join('\n');

  try {
    await navigator.clipboard.writeText(promptLines);
    if (btnEl) {
      const orig = btnEl.textContent;
      btnEl.textContent = t('tpl.copied');
      setTimeout(() => { btnEl.textContent = orig; }, 2200);
    }
    state.templateToast = t('tpl.copied');
    renderTemplatesTab();
  } catch {
    showErrorKey('err.clipboardFailed');
  }
}

async function exportTemplateAction(spec) {
  showError('');
  try {
    const res = await apiPost('/api/templates/export', spec);
    state.templateToast = t('tpl.exportedToast', {
      files: fmt(res.filesCopied ?? 0),
      redacted: fmt(res.redactedCount ?? 0),
      dir: res.exportDir
    });
    renderTemplatesTab();
    mainTabs.selectByPane('tab-templates');
  } catch (err) {
    showError(err.message);
  }
}

function renderTemplatesTab() {
  const container = $('templatesContainer');
  if (!container) return;
  container.innerHTML = '';

  if (state.templateToast) {
    const toast = document.createElement('div');
    toast.className = 'toast-msg';
    toast.textContent = state.templateToast;
    container.appendChild(toast);
  }

  const systems = safeArr(state.portfolioAnalysis?.reusableSystems).filter(
    (s) => isValidObj(s) && String(s.name || '').trim()
  );
  if (systems.length > 0) {
    const hdr = document.createElement('h3');
    hdr.className = 'dup-section-title';
    hdr.textContent = t('tpl.sectionSystems');
    container.appendChild(hdr);

    const grid = document.createElement('div');
    grid.className = 'cards-grid';
    for (const sys of systems) {
      const matchedLocal = [...state.localProjects, ...state.possibleProjects].find(
        (lp) => (sys.sourcePath && sameLocalPath(lp.path, sys.sourcePath)) || lp.name === sys.sourceProject
      );
      // Only allow exporting from verified local paths discovered in this session (prevents indirect prompt injection)
      const exportPath = matchedLocal?.path || '';
      const sysFiles = safeStrList(sys.files);
      const sysDeps = safeStrList(sys.dependencies);
      const sysEnv = safeStrList(sys.envVars);
      const card = document.createElement('article');
      card.className = 'result-card';
      card.innerHTML = `
        <div class="result-card-head">
          <h3>${esc(sys.name)}</h3>
          <span class="type-pill">${esc(sys.category || 'module')}</span>
        </div>
        <div class="project-item-meta">
          <span class="tool-tag">${esc(sys.sourceProject || '')}</span>
          ${sysFiles.length ? `<span class="badge">${esc(t('tpl.filesCount', { n: fmt(sysFiles.length) }))}</span>` : ''}
        </div>
        <p class="card-text" dir="auto">${esc(sys.summary || '')}</p>
        ${sysDeps.length ? `<div><div class="card-sub">${esc(t('tpl.deps'))}</div><div class="project-item-meta">${sysDeps.map((d) => `<span class="badge badge-mono">${esc(d)}</span>`).join('')}</div></div>` : ''}
        ${sysEnv.length ? `<div><div class="card-sub">${esc(t('tpl.envVars'))}</div><div class="project-item-meta">${sysEnv.map((v) => `<span class="service-pill" dir="ltr">${esc(v)}</span>`).join('')}</div></div>` : ''}
        ${sysFiles.length ? `<ul class="mini-list">${sysFiles.slice(0, 8).map((f) => `<li dir="ltr"><code>${esc(f)}</code></li>`).join('')}</ul>` : ''}
        ${sys.integrationNotes ? `<div class="hint" style="margin:0">${esc(sys.integrationNotes)}</div>` : ''}
        <div class="template-actions">
          ${exportPath ? `<button type="button" class="btn btn-primary btn-sm btn-export-sys">${esc(t('tpl.exportBtn'))}</button>` : ''}
          <button type="button" class="btn btn-outline btn-sm btn-copy-sys">${esc(t('tpl.copySonnet'))}</button>
        </div>
        <div class="transplant-row">
          <select class="select select-compact transplant-target-select" aria-label="${esc(t('patch.targetLabel'))}"></select>
          <button type="button" class="btn btn-secondary btn-sm btn-gen-transplant-patch">${esc(t('patch.genTransplantBtn'))}</button>
        </div>`;
      const targetSel = card.querySelector('.transplant-target-select');
      const localCands = [...state.localProjects, ...state.possibleProjects].map((p) => {
        const parent = String(p.path || '').replace(/\\/g, '/').split('/').slice(-2, -1)[0] || '';
        return { name: p.name, label: parent ? `${p.name} (${parent})` : p.name, path: p.path };
      });
      const ghCands = state.githubRepos.map((r) => ({ name: r.fullName || r.name, label: r.fullName || r.name, path: '' }));
      const portfolioCands = safeArr(state.portfolioAnalysis?.projects).filter((p) => isValidObj(p) && String(p.name || '').trim()).map((p) => ({
        name: p.name,
        label: p.name,
        path: localCands.find((l) => l.name === p.name)?.path || ''
      }));
      const seenTgt = new Set();
      const targets = [];
      for (const item of [...localCands, ...ghCands, ...portfolioCands]) {
        const key = item.path ? item.path.toLowerCase() : `gh:${item.name.toLowerCase()}`;
        if (!item.name || seenTgt.has(key)) continue;
        seenTgt.add(key);
        targets.push(item);
      }
      const nonSourceTargets = targets.filter((it) => it.name !== sys.sourceProject);
      const listTargets = nonSourceTargets.length > 0 ? nonSourceTargets : targets;
      if (listTargets.length === 0) {
        const opt = document.createElement('option');
        opt.value = '';
        opt.textContent = t('patch.noTarget');
        targetSel.appendChild(opt);
        card.querySelector('.btn-gen-transplant-patch').disabled = true;
      } else {
        for (const tg of listTargets) {
          const opt = document.createElement('option');
          opt.value = tg.name;
          opt.dataset.path = tg.path || '';
          opt.textContent = tg.label || tg.name;
          targetSel.appendChild(opt);
        }
      }
      card.querySelector('.btn-gen-transplant-patch')?.addEventListener('click', () => {
        const chosenOpt = targetSel.selectedOptions?.[0];
        const targetProject = chosenOpt?.value || '';
        const targetPath = chosenOpt?.dataset?.path || '';
        if (!targetProject) {
          showError(t('patch.noTarget'));
          return;
        }
        generatePatchAction({
          mode: 'transplant',
          system: sys,
          sourceProject: sys.sourceProject || '',
          targetProject,
          targetPath
        });
      });
      card.querySelector('.btn-export-sys')?.addEventListener('click', () =>
        exportTemplateAction({
          name: sys.name,
          category: sys.category,
          summary: sys.summary,
          sourceProject: sys.sourceProject,
          sourcePath: exportPath,
          files: sys.files || [],
          dependencies: sys.dependencies || [],
          envVars: sys.envVars || [],
          integrationNotes: sys.integrationNotes || ''
        })
      );
      card.querySelector('.btn-copy-sys').addEventListener('click', (e) => copySonnetHandoffPrompt(sys, e.currentTarget));
      grid.appendChild(card);
    }
    container.appendChild(grid);
  } else {
    const emptyWrap = document.createElement('div');
    emptyWrap.innerHTML = emptyState({
      text: t(state.sourceMode === 'github' ? 'tpl.emptyGithub' : 'tpl.empty')
    });
    container.appendChild(emptyWrap);
  }

  // Zero-token local export shelf for any selected projects
  const { selectedLocal } = getSelectedProjectObjects();
  if (selectedLocal.length > 0) {
    const localHdr = document.createElement('div');
    localHdr.innerHTML = `<h3 class="dup-section-title">${esc(t('tpl.localReadyTitle'))}</h3><p class="hint" style="margin:4px 0 0">${esc(t('tpl.localReadyDesc'))}</p>`;
    container.appendChild(localHdr);

    const localGrid = document.createElement('div');
    localGrid.className = 'cards-grid';
    for (const lp of selectedLocal.slice(0, 12)) {
      const pTypeKey = `projType.${lp.projectType || 'library'}`;
      const pTypeLabel = t(pTypeKey) !== pTypeKey ? t(pTypeKey) : (lp.projectType || 'library');
      const card = document.createElement('article');
      card.className = 'result-card';
      card.innerHTML = `
        <div class="result-card-head">
          <h3>${esc(lp.name)}</h3>
          <span class="type-pill">${esc(pTypeLabel)}</span>
        </div>
        ${lp.localDescription ? `<p class="card-text">${esc(lp.localDescription)}</p>` : ''}
        <div class="project-item-meta">
          ${(lp.onlineServices || []).slice(0, 4).map((s) => `<span class="service-pill" dir="ltr">${esc(s)}</span>`).join('')}
        </div>
        <div class="template-actions">
          <button type="button" class="btn btn-secondary btn-sm btn-export-local">${esc(t('tpl.exportBtn'))}</button>
          <button type="button" class="btn btn-outline btn-sm btn-copy-local">${esc(t('tpl.copySonnet'))}</button>
        </div>`;
      const spec = {
        name: lp.name,
        category: lp.projectType || 'module',
        summary: lp.localDescription || '',
        sourceProject: lp.name,
        sourcePath: lp.path,
        techStack: lp.techStack || [],
        onlineServices: lp.onlineServices || []
      };
      card.querySelector('.btn-export-local').addEventListener('click', () => exportTemplateAction(spec));
      card.querySelector('.btn-copy-local').addEventListener('click', (e) => copySonnetHandoffPrompt(spec, e.currentTarget));
      localGrid.appendChild(card);
    }
    container.appendChild(localGrid);
  }
}

function renderTelemetry() {
  const activePane = mainTabs?.activePane?.() || '';
  const inXrayView =
    activePane === 'tab-findings' ||
    (activePane === 'tab-map' && state.mapLabel?.key === 'map.repo');
  const tm = inXrayView
    ? state.xrayTelemetry || state.portfolioTelemetry || state.lastTelemetry
    : state.portfolioTelemetry || state.lastTelemetry;
  const tim = inXrayView
    ? state.xrayTimings ?? state.portfolioTimings ?? state.lastTimings
    : state.portfolioTimings ?? state.lastTimings;
  const ps = inXrayView
    ? state.xrayPackStats || state.portfolioPackStats || state.lastPackStats
    : state.portfolioPackStats || state.lastPackStats;
  const strip = $('telemetryStrip');
  if (!tm) {
    strip.classList.add('hidden');
    renderCachedLensBar();
    return;
  }
  const redacted = (ps?.redactedFilesCount || 0) + (ps?.redactedPatternsCount || 0);
  const timingHtml = tim
    ? tim.cloneMs > 0
      ? esc(
          t('telemetry.timingBreakdown', {
            clone: (tim.cloneMs / 1000).toFixed(1),
            pack: (tim.packMs / 1000).toFixed(1),
            savant: (tim.savantMs / 1000).toFixed(1),
            total: (tim.totalMs / 1000).toFixed(1)
          })
        )
      : esc(
          t('telemetry.timingLocal', {
            pack: (tim.packMs / 1000).toFixed(1),
            savant: (tim.savantMs / 1000).toFixed(1),
            total: (tim.totalMs / 1000).toFixed(1)
          })
        )
    : `<span dir="ltr">${(tm.durationMs / 1000).toFixed(1)}s</span>`;
  strip.classList.remove('hidden');
  strip.innerHTML = `
    <span><strong dir="ltr">${esc(tm.model)}</strong></span>
    <span>${esc(t('telemetry.prompt'))}: <strong>${esc(t('telemetry.tokens', { n: fmt(tm.promptTokens) }))}</strong></span>
    <span>${esc(t('telemetry.cached'))}: <strong>${esc(t('telemetry.tokens', { n: fmt(tm.cachedTokens) }))}</strong></span>
    <span>${esc(t('telemetry.output'))}: <strong>${esc(t('telemetry.tokens', { n: fmt(tm.completionTokens) }))}</strong></span>
    <span><strong>${timingHtml}</strong></span>
    <span>${esc(t('telemetry.cost'))}: <strong dir="ltr">$${esc(tm.costUsd)}</strong> — ${esc(t('telemetry.cheaper', { x: tm.savingsMultiplier, y: tm.sonnetEquivalentUsd }))}</span>
    <span>${esc(t('telemetry.redacted'))}: <strong>${fmt(redacted)}</strong></span>`;
  renderCachedLensBar();
}

const STATUSES = ['all', 'ready', 'almost_ready', 'incomplete', 'dead', 'archived'];

function normalizeProjectStatus(p) {
  const raw = String(p?.status || 'incomplete');
  const pct = p?.readinessPct == null ? null : Number(p.readinessPct);
  if (raw === 'almost_ready') return 'almost_ready';
  if (raw === 'incomplete' && pct !== null && pct >= 70) return 'almost_ready';
  return ['ready', 'almost_ready', 'incomplete', 'dead', 'archived'].includes(raw) ? raw : 'incomplete';
}

function getXrayHistoryKey(name, projPath) {
  const p = normPathKey(projPath);
  if (p) return p;
  return String(name || '').trim().toLowerCase();
}

function rememberXrayResult(record) {
  if (!record || !record.analysis || !isValidObj(record.analysis)) return;
  const key = getXrayHistoryKey(record.project?.name || '', record.project?.path || record.project?.fullName || '');
  if (!key) return;
  if (!state.xrayHistory || typeof state.xrayHistory !== 'object') state.xrayHistory = {};
  const existing = state.xrayHistory[key];
  if (existing && !existing.analysis?.parseWarning && record.analysis?.parseWarning) return;
  const nextMs = record.savedAt ? Date.parse(record.savedAt) || 0 : Date.now();
  const prevMs = existing?.savedAt ? Date.parse(existing.savedAt) || 0 : 0;
  if (!existing || existing.analysis?.parseWarning || !record.analysis?.parseWarning || nextMs >= prevMs) {
    state.xrayHistory[key] = record;
  }
}

function findXrayForProject(name, projPath) {
  const entries = Object.values(state.xrayHistory || {}).filter((x) => isValidObj(x) && isValidObj(x.analysis));
  const found =
    entries.find(
      (x) =>
        (projPath && x.project?.path && sameLocalPath(x.project.path, projPath)) ||
        (projPath && x.project?.fullName && String(x.project.fullName).toLowerCase() === String(projPath).toLowerCase())
    ) ||
    entries.find((x) => name && x.project?.name && String(x.project.name).toLowerCase() === String(name).toLowerCase()) ||
    null;
  if (found) return found;
  if (
    state.xrayAnalysis &&
    ((projPath && state.xrayProjectPath && sameLocalPath(state.xrayProjectPath, projPath)) ||
      (name && state.xrayProjectName && String(state.xrayProjectName).toLowerCase() === String(name).toLowerCase()))
  ) {
    return {
      sessionId: state.sessionId,
      project: { name: state.xrayProjectName, path: state.xrayProjectPath },
      analysis: state.xrayAnalysis,
      telemetry: state.lastTelemetry,
      timings: state.lastTimings,
      packStats: state.lastPackStats,
      savedAt: new Date().toISOString()
    };
  }
  return null;
}

function openSavedXrayRecord(record) {
  if (!record || !record.analysis) return;
  if (record.sessionId) {
    state.sessionId = record.sessionId;
    state.xraySessionId = record.sessionId;
  }
  state.xrayScopeKind = 'single';
  state.xrayAnalysis = record.analysis;
  state.lastWarningAnalysis = record.analysis;
  state.xrayProjectName = record.project?.name || 'Repository';
  state.xrayProjectPath = record.project?.path || '';
  if (record.telemetry) {
    state.xrayTelemetry = record.telemetry;
    state.lastTelemetry = record.telemetry;
  }
  if (record.timings) {
    state.xrayTimings = record.timings;
    state.lastTimings = record.timings;
  }
  if (record.packStats) {
    state.xrayPackStats = record.packStats;
  }
  state.mapGraph = record.analysis.architecture || null;
  state.mapLabel = { key: 'map.repo', vars: { name: state.xrayProjectName } };
  state.selectedNodeId = null;
  state.severityFilter = 'all';
  renderGauge();
  renderWarnings();
  renderTelemetry();
  renderExportBar();
  renderFindings();
  renderArchitectureMap();
  persistTabResults();
  mainTabs.selectByPane('tab-findings');
  focusResults();
}

function getProjectCardTone(status, pct, hasPct) {
  if (status === 'ready') return 'ready';
  if (status === 'dead' || status === 'archived') return 'danger';
  if (status === 'almost_ready' || (hasPct && pct > 50)) return 'amber';
  return 'danger';
}

function getSnapCardTone(choice, prodReady, matPct) {
  if (choice === 'ship_now') return 'ready';
  if (choice === 'salvage_and_archive') return 'danger';
  if (prodReady || matPct > 50) return 'amber';
  return 'danger';
}

function isAbsoluteProjectRootPath(p) {
  const s = String(p || '').trim();
  if (!s) return false;
  const isAbs = /^[a-zA-Z]:[\\/]/.test(s) || s.startsWith('/');
  if (!isAbs) return false;
  if (/(^|[\\/])\.(claude|cursor|opencode|agents|agent|antigravity|github|vscode|aistudio)([\\/]|$)/i.test(s)) {
    return false;
  }
  if (/\.(tsx?|jsx?|mjs|cjs|py|kt|java|dart|go|rs|md|json|ya?ml)$/i.test(s)) {
    return false;
  }
  return true;
}

function isValidProjectDuplicateGroup(grp) {
  if (!isValidObj(grp) || !Array.isArray(grp.copies)) return false;
  const cleanCopies = grp.copies.filter((c) => {
    if (!isValidObj(c) || !String(c.name || '').trim()) return false;
    if (c.path && !isAbsoluteProjectRootPath(c.path)) return false;
    return true;
  });
  const normRoot = (p) => String(p || '').trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const absRoots = cleanCopies.map((c) => normRoot(c.path)).filter(Boolean);
  const nonNested = cleanCopies.filter((c) => {
    const cp = normRoot(c.path);
    return !cp || !absRoots.some((other) => other && other !== cp && cp.startsWith(other + '/'));
  });
  const distinctKeys = new Set(
    nonNested.map((c) => normRoot(c.path) || `name:${String(c.name).trim().toLowerCase()}`)
  );
  if (distinctKeys.size < 2) return false;

  const knownLocal = [...state.localProjects, ...state.possibleProjects];
  const matchedLocals = nonNested
    .map((c) =>
      knownLocal.find(
        (lp) =>
          (c.path && lp.path && sameLocalPath(lp.path, c.path)) ||
          (c.name && lp.name && lp.name.toLowerCase() === String(c.name).trim().toLowerCase())
      )
    )
    .filter(Boolean);

  if (matchedLocals.length >= 2) {
    const uniqueLocalPaths = new Set(matchedLocals.map((lp) => normPathKey(lp.path)));
    if (uniqueLocalPaths.size < 2) return false;
    const diffPkgs = new Set(matchedLocals.map((lp) => String(lp.packageName || '').toLowerCase()).filter(Boolean));
    const diffSlugs = new Set(matchedLocals.map((lp) => String(lp.githubSlug || '').toLowerCase()).filter(Boolean));
    if (diffPkgs.size > 1 && diffSlugs.size <= 0) return false;
  }
  return true;
}

function getProjectDuplicateInfo(name, localObj) {
  const normName = String(name || '').trim().toLowerCase();
  const localPath = localObj?.path || '';
  if (localObj?.duplicateInfo) {
    const d = localObj.duplicateInfo;
    const isPrimary = d.role === 'newest';
    const extraCopies = Math.max(1, (Number(d.peerCount) || 2) - 1);
    const reasonKey = `dup.reason.${d.reason || 'similar_structure'}`;
    const reasonLabel = t(reasonKey) !== reasonKey ? t(reasonKey) : (d.reason || '');
    const repoSuffix = d.matchedGithubRepo ? ` (${d.matchedGithubRepo})` : '';
    const ribbonText = isPrimary
      ? t('card.dupPrimaryRibbon', { n: fmt(extraCopies) })
      : d.newestName
        ? t('card.dupCopyRibbon', { name: d.newestName })
        : t('card.dupRibbon');
    const noteText = isPrimary
      ? `${t('card.dupPrimaryNote')} · ${reasonLabel}${repoSuffix}`
      : `${
          d.daysBehind > 0
            ? t('disc.olderDupDays', { name: d.newestName || '', days: fmt(d.daysBehind) })
            : t('disc.olderDup', { name: d.newestName || '' })
        } · ${reasonLabel}${repoSuffix}`;
    return {
      isDuplicate: true,
      role: isPrimary ? 'primary' : 'copy',
      groupKey: d.groupId || `dup:${String(d.newestName || name).toLowerCase()}`,
      primaryName: d.newestName || '',
      daysBehind: Number(d.daysBehind) || 0,
      ribbonText,
      noteText,
      tooltip: noteText
    };
  }
  const dupGroups = (Array.isArray(state.portfolioAnalysis?.duplicateGroups)
    ? state.portfolioAnalysis.duplicateGroups
    : []
  ).filter(isValidProjectDuplicateGroup);
  for (const grp of dupGroups) {
    if (!isValidObj(grp) || !Array.isArray(grp.copies)) continue;
    const match = grp.copies.find(
      (c) =>
        isValidObj(c) &&
        ((localPath && c.path && sameLocalPath(c.path, localPath)) ||
          (normName && c.name && String(c.name).trim().toLowerCase() === normName))
    );
    if (match) {
      const isPrimary =
        match.verdict === 'keep_primary' ||
        (grp.canonicalProject && String(grp.canonicalProject).trim().toLowerCase() === normName);
      const extraCopies = Math.max(1, grp.copies.length - 1);
      const ribbonText = isPrimary
        ? t('card.dupPrimaryRibbon', { n: fmt(extraCopies) })
        : grp.canonicalProject
          ? t('card.dupCopyRibbon', { name: grp.canonicalProject })
          : t('card.dupRibbon');
      const noteText = [isPrimary ? t('card.dupPrimaryNote') : '', match.comparisonNote || grp.groupTitle]
        .filter(Boolean)
        .join(' · ') || t('card.dupRibbon');
      return {
        isDuplicate: true,
        role: isPrimary ? 'primary' : 'copy',
        groupKey: `pgrp:${String(grp.canonicalProject || grp.groupTitle || name).toLowerCase()}`,
        primaryName: grp.canonicalProject || '',
        daysBehind: isPrimary ? 0 : 1,
        ribbonText,
        noteText,
        tooltip: noteText
      };
    }
  }
  const excluded = Array.isArray(state.triageResult?.excludedItems) ? state.triageResult.excludedItems : [];
  const triDup = excluded.find(
    (it) =>
      String(it?.reason || '') === 'duplicate' &&
      ((localPath && it?.path && sameLocalPath(it.path, localPath)) ||
        (normName && it?.name && String(it.name).trim().toLowerCase() === normName))
  );
  if (triDup) {
    const triNote = triDup.detail || t('card.dupRibbon');
    return {
      isDuplicate: true,
      role: 'copy',
      groupKey: '',
      primaryName: '',
      daysBehind: 0,
      ribbonText: t('card.dupRibbon'),
      noteText: triNote,
      tooltip: triNote
    };
  }
  return null;
}

function orderWithDuplicatesAdjacent(items, getDupMeta) {
  const groups = new Map();
  for (const item of items) {
    const key = getDupMeta(item)?.groupKey;
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  const emitted = new Set();
  const out = [];
  for (const item of items) {
    const key = getDupMeta(item)?.groupKey;
    if (!key) {
      out.push(item);
      continue;
    }
    if (emitted.has(key)) continue;
    emitted.add(key);
    const grpItems = [...groups.get(key)];
    grpItems.sort((a, b) => {
      const ma = getDupMeta(a);
      const mb = getDupMeta(b);
      if (ma?.role === 'primary' && mb?.role !== 'primary') return -1;
      if (mb?.role === 'primary' && ma?.role !== 'primary') return 1;
      return (ma?.daysBehind ?? 0) - (mb?.daysBehind ?? 0);
    });
    out.push(...grpItems);
  }
  return out;
}

function formatViewXrayLabel(savedXray) {
  const validCount = (savedXray?.analysis?.findings || []).filter(isValidFinding).length;
  const score = savedXray?.analysis?.healthScore;
  return score != null
    ? t('card.viewXrayResult', { score: fmt(score), n: fmt(validCount) })
    : t('card.viewXrayResultNoScore', { n: fmt(validCount) });
}

function renderBoardFilter() {
  const bar = $('boardFilterBar');
  bar.innerHTML = '';
  for (const s of STATUSES) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pill-filter';
    b.textContent = s === 'all' ? t('filter.all') : t('status.' + s);
    b.setAttribute('aria-pressed', String(state.statusFilter === s));
    b.addEventListener('click', () => {
      state.statusFilter = s;
      renderPortfolioBoard();
      persistDiscoveryState();
    });
    bar.appendChild(b);
  }
  const viewWrap = document.createElement('div');
  viewWrap.className = 'board-view-toggle';
  viewWrap.setAttribute('role', 'group');
  viewWrap.setAttribute('aria-label', t('board.viewToggleAria'));
  for (const mode of [
    { id: 'compact', key: 'board.viewCompact' },
    { id: 'detailed', key: 'board.viewDetailed' }
  ]) {
    const vb = document.createElement('button');
    vb.type = 'button';
    vb.className = 'pill-filter';
    vb.textContent = t(mode.key);
    vb.setAttribute('aria-pressed', String(state.boardViewMode === mode.id));
    vb.addEventListener('click', () => {
      state.boardViewMode = mode.id;
      try {
        localStorage.setItem(BOARD_VIEW_KEY, mode.id);
      } catch {
        /* ignore storage error */
      }
      renderPortfolioBoard();
    });
    viewWrap.appendChild(vb);
  }
  bar.appendChild(viewWrap);
}

function renderSnapGate() {
  const sec = $('snapGateSection');
  if (!sec) return;
  const sg = state.snapGate;
  if (!sg || !Array.isArray(sg.results) || sg.results.length === 0) {
    sec.classList.add('hidden');
    sec.innerHTML = '';
    return;
  }

  const sum = sg.summary || {};
  const statsText = t('snap.stats', {
    count: fmt(sum.totalEvaluated ?? sg.results.filter((r) => r.ok).length),
    avgMs: fmt(sum.avgSnapMs ?? 0),
    wallMs: fmt(sum.wallMs ?? 0),
    tokens: fmt(sum.totalInputTokens ?? 0),
    cost: Number(sum.totalCostUsd || 0).toFixed(6)
  });

  sec.classList.remove('hidden');
  sec.classList.toggle('is-collapsed', Boolean(state.snapGateCollapsed));
  const toggleText = state.snapGateCollapsed
    ? t('snap.expand', { n: fmt(sg.results.length) })
    : t('snap.collapse');
  sec.innerHTML = `
    <div class="snap-gate-head">
      <div class="snap-gate-title">
        <span>⚡ ${esc(t('snap.title'))}</span>
        <span class="badge">${esc(t('snap.pricingHint'))}</span>
      </div>
      <button type="button" class="btn btn-outline btn-sm" id="btnToggleSnapGate" aria-expanded="${String(!state.snapGateCollapsed)}">${esc(toggleText)}</button>
    </div>
    <div class="snap-gate-stats" role="status" aria-live="polite">${esc(statsText)}</div>
    <div class="snap-cards-grid" id="snapCardsGrid"></div>
  `;

  sec.querySelector('#btnToggleSnapGate')?.addEventListener('click', () => {
    state.snapGateCollapsed = !state.snapGateCollapsed;
    try {
      localStorage.setItem(SNAP_COLLAPSED_KEY, state.snapGateCollapsed ? '1' : '0');
    } catch {
      /* ignore storage error */
    }
    renderSnapGate();
  });

  const grid = sec.querySelector('#snapCardsGrid');
  const snapEntries = orderWithDuplicatesAdjacent(
    sg.results.map((r) => {
      const verifiedSnapLocal = r.path
        ? [...state.localProjects, ...state.possibleProjects].find((lp) => sameLocalPath(lp.path, r.path))
        : null;
      const dupInfo = r.ok ? getProjectDuplicateInfo(r.name, verifiedSnapLocal) : null;
      return { r, verifiedSnapLocal, dupInfo };
    }),
    (entry) => entry.dupInfo
  );

  for (const { r, verifiedSnapLocal, dupInfo } of snapEntries) {
    const card = document.createElement('article');
    if (!r.ok) {
      card.className = 'snap-card card-tone-danger';
      card.innerHTML = `
        <div class="snap-card-top">
          <span class="snap-card-name" dir="ltr">${esc(r.name)}</span>
          <span class="snap-action-pill salvage_and_archive">${esc(t('err.title') || 'Error')}</span>
        </div>
        <div class="hint" style="margin:0">${esc(r.error || '')}</div>
      `;
      grid.appendChild(card);
      continue;
    }

    const d = r.decisions || {};
    const act = d.recommended_action || {};
    const choice = ['ship_now', 'fix_blockers', 'salvage_and_archive', 'refactor_first'].includes(act.choice)
      ? act.choice
      : 'fix_blockers';
    const actKey = `snap.action.${choice}`;
    const actLabel = t(actKey) !== actKey ? t(actKey) : choice;

    const prod = d.production_ready || {};
    const xray = d.needs_deep_security_xray || {};
    const risk = d.security_risk || {};
    const mat = d.code_maturity || {};
    const riskPct = Math.max(0, Math.min(100, Number(risk.normalizedPct) || 0));
    const matPct = Math.max(0, Math.min(100, Number(mat.normalizedPct) || 0));
    const snapTone = getSnapCardTone(choice, Boolean(prod.value), matPct);
    const savedXray = findXrayForProject(r.name, r.path || r.fullName || '');
    card.className = `snap-card card-tone-${snapTone}${dupInfo ? ' has-dup-ribbon' : ''}`;

    card.innerHTML = `
      ${dupInfo ? `<span class="dup-edge-ribbon${dupInfo.role === 'primary' ? ' is-primary' : ''}" title="${esc(dupInfo.tooltip)}">${esc(dupInfo.ribbonText)}</span>` : ''}
      <div class="snap-card-top">
        <span class="snap-card-name" dir="ltr">${esc(r.name)}</span>
        <span class="snap-action-pill ${esc(choice)}">${esc(actLabel)}</span>
      </div>
      ${verifiedSnapLocal?.path ? `<div class="project-path-row"><span class="project-path-text" title="${esc(verifiedSnapLocal.path)}">${esc(shortenPath(verifiedSnapLocal.path))}</span></div>` : ''}
      ${dupInfo?.noteText ? `<div class="dup-inline-note">${esc(dupInfo.noteText)}</div>` : ''}
      <div class="snap-badges-row">
        <span class="badge">${esc(t('snap.confidence', { pct: fmt(act.confidencePct ?? act.choiceProbabilityPct ?? 0) }))}</span>
        <span class="snap-noul-pill ${prod.value ? 'ok' : 'warn'}">${esc(t('snap.prodReady'))}: ${esc(prod.value ? t('snap.yes') : t('snap.no'))} (${fmt(prod.probabilityPct ?? 0)}%)</span>
        <span class="snap-noul-pill ${xray.value ? 'warn' : 'ok'}">${esc(t('snap.needsXray'))}: ${esc(xray.value ? t('snap.yes') : t('snap.no'))} (${fmt(xray.probabilityPct ?? 0)}%)</span>
      </div>
      <div class="snap-metrics">
        <div class="snap-metric-row">
          <div class="snap-metric-label"><span>${esc(t('snap.secRisk'))}</span><span dir="ltr">${esc(String(risk.score ?? 0))}/${esc(String(risk.maxScore ?? 2))} (${fmt(riskPct)}%)</span></div>
          <div class="snap-meter-track"><div class="snap-meter-fill risk" style="width:${riskPct}%"></div></div>
        </div>
        <div class="snap-metric-row">
          <div class="snap-metric-label"><span>${esc(t('snap.codeMaturity'))}</span><span dir="ltr">${esc(String(mat.score ?? 0))}/${esc(String(mat.maxScore ?? 2))} (${fmt(matPct)}%)</span></div>
          <div class="snap-meter-track"><div class="snap-meter-fill" style="width:${matPct}%"></div></div>
        </div>
      </div>
      <div class="snap-card-foot">
        <span dir="ltr">${esc(t('snap.latencyMs', { ms: fmt(r.telemetry?.durationMs ?? 0) }))} · ${fmt(r.telemetry?.inputTokens ?? 0)} tok · $${Number(r.telemetry?.costUsd || 0).toFixed(6)}</span>
        <div class="template-actions" style="margin:0">
          ${savedXray ? `<button type="button" class="btn btn-sm btn-xray-result btn-snap-xray-view">${esc(formatViewXrayLabel(savedXray))}</button>` : ''}
          <button type="button" class="btn btn-outline btn-sm btn-snap-xray">${esc(savedXray ? t('card.rescanXray') : t('snap.openXray'))}</button>
          ${verifiedSnapLocal?.path ? `<button type="button" class="btn btn-outline btn-sm btn-snap-open-folder" aria-label="${esc(t('disc.openFolderAria', { name: r.name }))}"><span aria-hidden="true">📁</span> ${esc(t('disc.openFolder'))}</button>` : ''}
        </div>
      </div>
    `;
    card.querySelector('.btn-snap-xray-view')?.addEventListener('click', () => openSavedXrayRecord(savedXray));
    card.querySelector('.btn-snap-xray')?.addEventListener('click', () => {
      runSingleXray(r.path || '', r.fullName || '');
    });
    card.querySelector('.btn-snap-open-folder')?.addEventListener('click', () => {
      if (verifiedSnapLocal?.path) openProjectFolder(verifiedSnapLocal.path);
    });
    grid.appendChild(card);
  }
}

function renderPortfolioBoard() {
  const a = state.portfolioAnalysis;
  const grid = $('portfolioCards');
  const isGithubMode = state.sourceMode === 'github';
  const hasProjects = isGithubMode
    ? state.githubRepos.length > 0
    : state.localProjects.length + state.possibleProjects.length > 0;
  if (!a) {
    for (const id of ['kpiTotal', 'kpiReady', 'kpiAlmostReady', 'kpiIncomplete', 'kpiDead', 'kpiScore']) $(id).textContent = '—';
    $('portfolioSummaryBox').classList.add('hidden');
    $('boardFilterBar').classList.add('hidden');
    renderTelemetry();
    grid.innerHTML = emptyState({ title: t('welcome.title'), text: hasProjects ? t('welcome.next') : t('welcome.desc'), art: true });
    if (!hasProjects || selectedTotal() > 0) {
      const cta = document.createElement('button');
      cta.type = 'button';
      cta.className = hasProjects ? 'btn btn-primary btn-lg welcome-run-cta' : 'btn btn-primary btn-lg';
      cta.textContent = hasProjects
        ? getRunPortfolioLabelText()
        : t(isGithubMode ? 'src.fetch' : 'src.loadDemo');
      cta.addEventListener('click', () =>
        hasProjects ? runPortfolioBrain() : isGithubMode ? fetchGithubInventory() : $('btnLoadDemo').click()
      );
      grid.querySelector('.empty-state')?.appendChild(cta);
    }
    return;
  }

  const projects = (a.projects || []).filter((p) => isValidObj(p) && String(p.name || '').trim());
  if (projects.length === 0 && a.lens && a.lens !== 'catalog') {
    $('kpiTotal').textContent = a.analyzedCount > 0 ? fmt(a.analyzedCount) : '—';
    for (const id of ['kpiReady', 'kpiAlmostReady', 'kpiIncomplete', 'kpiDead', 'kpiScore']) $(id).textContent = '—';
    const sum = $('portfolioSummaryBox');
    sum.classList.toggle('hidden', !a.summary);
    sum.textContent = a.summary || '';
    if (a.summary) sum.appendChild(createInlineExportActions('portfolio'));
    $('boardFilterBar').classList.add('hidden');
    renderTelemetry();
    grid.innerHTML = emptyState({
      title: t('board.nonCatalogTitle'),
      text: t('board.nonCatalogDesc')
    });
    const cta = document.createElement('button');
    cta.type = 'button';
    cta.className = 'btn btn-primary btn-lg welcome-run-cta';
    cta.textContent = t('board.runCatalogCta');
    cta.addEventListener('click', () => {
      if (state.sessionId) runCachedLensAnalysis('catalog');
      else runPortfolioBrain({ overrideLens: 'catalog' });
    });
    grid.querySelector('.empty-state')?.appendChild(cta);
    return;
  }

  $('kpiTotal').textContent = fmt(projects.length);
  $('kpiReady').textContent = fmt(projects.filter((p) => normalizeProjectStatus(p) === 'ready').length);
  const almostEl = $('kpiAlmostReady');
  if (almostEl) almostEl.textContent = fmt(projects.filter((p) => normalizeProjectStatus(p) === 'almost_ready').length);
  $('kpiIncomplete').textContent = fmt(projects.filter((p) => normalizeProjectStatus(p) === 'incomplete').length);
  $('kpiDead').textContent = fmt(projects.filter((p) => {
    const s = normalizeProjectStatus(p);
    return s === 'dead' || s === 'archived';
  }).length);
  $('kpiScore').textContent = a.portfolioScore == null ? '—' : `${fmt(a.portfolioScore)}/100`;

  const sum = $('portfolioSummaryBox');
  sum.classList.remove('hidden');
  sum.innerHTML = a.parseWarning
    ? `<div class="parse-warning-banner" role="alert">${esc(t('warn.parseFallback'))}</div><div>${esc(a.summary || '')}</div>`
    : `<div>${esc(a.summary || '')}</div>`;
  sum.appendChild(createInlineExportActions('portfolio'));

  $('boardFilterBar').classList.remove('hidden');
  renderBoardFilter();
  renderTelemetry();

  const filtered = state.statusFilter === 'all' ? projects : projects.filter((p) => normalizeProjectStatus(p) === state.statusFilter);
  if (filtered.length === 0) {
    grid.classList.remove('compact-view');
    grid.innerHTML = emptyState({ text: t('board.filterEmpty') });
    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'btn btn-secondary btn-sm';
    resetBtn.textContent = t('board.showAll');
    resetBtn.addEventListener('click', () => {
      state.statusFilter = 'all';
      renderPortfolioBoard();
      persistDiscoveryState();
    });
    grid.querySelector('.empty-state')?.appendChild(resetBtn);
    return;
  }
  const allLocal = [...state.localProjects, ...state.possibleProjects];
  const claimedLocal = new Set();
  const claimedGh = new Set();
  const boardEntries = orderWithDuplicatesAdjacent(
    filtered.map((p) => {
      const pNameLow = String(p.name || '').trim().toLowerCase();
      const pPathStr = String(p.path || '').trim();
      const local =
        (pPathStr && allLocal.find((lp) => lp.path && sameLocalPath(lp.path, pPathStr))) ||
        allLocal.find((lp) => !claimedLocal.has(lp.path) && String(lp.name || '').trim().toLowerCase() === pNameLow) ||
        allLocal.find((lp) => String(lp.name || '').trim().toLowerCase() === pNameLow) ||
        null;
      if (local?.path) claimedLocal.add(local.path);
      const ghMatch = !local
        ? state.githubRepos.find(
            (gr) =>
              (pPathStr && gr.fullName && gr.fullName.toLowerCase() === pPathStr.toLowerCase()) ||
              (gr.fullName && gr.fullName.toLowerCase() === pNameLow)
          ) ||
          state.githubRepos.find((gr) => !claimedGh.has(gr.fullName) && String(gr.name || '').trim().toLowerCase() === pNameLow) ||
          state.githubRepos.find((gr) => String(gr.name || '').trim().toLowerCase() === pNameLow) ||
          null
        : null;
      if (ghMatch?.fullName) claimedGh.add(ghMatch.fullName);
      const dupInfo = getProjectDuplicateInfo(p.name, local);
      return { p, local, ghMatch, dupInfo };
    }),
    (entry) => entry.dupInfo
  );
  grid.classList.toggle('compact-view', state.boardViewMode === 'compact');
  grid.innerHTML = '';
  for (const { p, local, ghMatch, dupInfo } of boardEntries) {
    const hasPct = p.readinessPct != null && Number.isFinite(Number(p.readinessPct));
    const pct = hasPct ? Math.max(0, Math.min(100, Number(p.readinessPct))) : 0;
    const status = normalizeProjectStatus(p);
    const canXray = Boolean(local || ghMatch);

    const pTypeVal = p.projectType || local?.projectType || 'library';
    const pTypeKey = `projType.${pTypeVal}`;
    const pTypeLabel = t(pTypeKey) !== pTypeKey ? t(pTypeKey) : pTypeVal;
    const platforms = safeStrList(p.targetPlatforms).length ? safeStrList(p.targetPlatforms) : safeStrList(local?.targetPlatforms);
    const services = safeStrList(p.onlineServices).length ? safeStrList(p.onlineServices) : safeStrList(local?.onlineServices);
    const aiTools = safeStrList(p.aiTools);
    const realFeatures = safeStrList(p.realFeatures);
    const mockOrMissing = safeStrList(p.mockOrMissing);
    const blockers = safeStrList(p.blockers);
    const nextSteps = safeStrList(p.nextSteps);
    const salvageableAssets = safeStrList(p.salvageableAssets);
    const prioKey = `priority.${p.priorityBucket || ''}`;
    const prioBadge = p.priorityBucket && t(prioKey) !== prioKey
      ? `<span class="priority-pill priority-${esc(p.priorityBucket)}">${esc(t(prioKey))}</span>`
      : '';
    const conceptText = p.concept || p.summary || local?.localDescription || '';

    const savedXray = findXrayForProject(p.name, local?.path || ghMatch?.fullName || '');
    const tone = getProjectCardTone(status, pct, hasPct);

    const card = document.createElement('article');
    card.className = `result-card card-tone-${tone}${dupInfo ? ' has-dup-ribbon' : ''}`;
    card.innerHTML = `
      ${dupInfo ? `<span class="dup-edge-ribbon${dupInfo.role === 'primary' ? ' is-primary' : ''}" title="${esc(dupInfo.tooltip)}">${esc(dupInfo.ribbonText)}</span>` : ''}
      <div class="result-card-head">
        <h3>${esc(p.name)}</h3>
        <span class="status-badge status-${status}">${esc(t('status.' + status))}${hasPct ? ` · ${fmt(pct)}%` : ''}</span>
      </div>
      <div class="project-item-meta">
        <span class="type-pill">${esc(pTypeLabel)}</span>
        ${prioBadge}
        ${services.map((s) => `<span class="service-pill" dir="ltr">${esc(s)}</span>`).join('')}
        ${aiTools.map((x) => `<span class="tool-tag">${esc(x)}</span>`).join('')}
      </div>
      <div class="progress-track" role="img" aria-label="${esc(t('card.readiness'))} ${pct}%"><div class="progress-fill tone-${tone}" style="width:${pct}%"></div></div>
      ${local?.path ? `<div class="project-path-row"><span class="project-path-text" title="${esc(local.path)}">${esc(shortenPath(local.path))}</span></div>` : ''}
      ${dupInfo?.noteText ? `<div class="dup-inline-note">${esc(dupInfo.noteText)}</div>` : ''}
      ${platforms.length ? `<div class="hint" style="margin:0"><strong>${esc(t('card.platforms'))}:</strong> <span dir="ltr">${esc(platforms.join(', '))}</span></div>` : ''}
      ${conceptText ? `<p class="card-text" dir="auto">${esc(conceptText)}</p>` : ''}
      <div class="card-extra-details">
        ${realFeatures.length ? `<div><div class="card-sub">${esc(t('card.realFeatures'))}</div><ul class="mini-list">${realFeatures.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
        ${mockOrMissing.length ? `<div><div class="card-sub">${esc(t('card.mockMissing'))}</div><ul class="mini-list">${mockOrMissing.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
        ${blockers.length ? `<div><div class="card-sub">${esc(t('card.blockers'))}</div><ul class="mini-list">${blockers.map((b) => `<li>${esc(b)}</li>`).join('')}</ul></div>` : ''}
        ${nextSteps.length ? `<div><div class="card-sub">${esc(t('card.next'))}</div><ul class="mini-list">${nextSteps.map((s) => `<li>${esc(s)}</li>`).join('')}</ul></div>` : ''}
        ${salvageableAssets.length ? `<div><div class="card-sub">${esc(t('card.salvage'))}</div><div class="project-item-meta">${salvageableAssets.map((x) => `<span class="badge">${esc(x)}</span>`).join('')}</div></div>` : ''}
      </div>
      <div class="template-actions">
        ${savedXray ? `<button class="btn btn-sm btn-xray-result btn-card-xray-view" type="button">${esc(formatViewXrayLabel(savedXray))}</button>` : ''}
        ${canXray ? `<button class="btn btn-secondary btn-sm btn-card-xray" type="button">${esc(savedXray ? t('card.rescanXray') : t('card.xray'))}</button>` : ''}
        ${local?.path ? `<button class="btn btn-outline btn-sm btn-card-open-folder" type="button" aria-label="${esc(t('disc.openFolderAria', { name: p.name }))}"><span aria-hidden="true">📁</span> ${esc(t('disc.openFolder'))}</button>` : ''}
        ${local ? `<button class="btn btn-outline btn-sm btn-card-export" type="button">${esc(t('card.exportTemplate'))}</button>` : ''}
      </div>`;
    card.querySelector('.btn-card-xray-view')?.addEventListener('click', () => openSavedXrayRecord(savedXray));
    card.querySelector('.btn-card-xray')?.addEventListener('click', () => {
      if (local) runSingleXray(local.path);
      else if (ghMatch) runSingleXray('', ghMatch.fullName);
    });
    card.querySelector('.btn-card-open-folder')?.addEventListener('click', () => {
      if (local?.path) openProjectFolder(local.path);
    });
    card.querySelector('.btn-card-export')?.addEventListener('click', () => {
      if (!local) return;
      exportTemplateAction({
        name: p.name,
        category: pTypeVal,
        summary: conceptText,
        sourceProject: local.name,
        sourcePath: local.path,
        techStack: local.techStack || [],
        onlineServices: services
      });
    });
    grid.appendChild(card);
  }
}

function renderCrossRepo() {
  const dupSection = $('dupGroupsSection');
  const dupGroups = (state.portfolioAnalysis?.duplicateGroups || []).filter(isValidProjectDuplicateGroup);
  if (dupGroups.length > 0) {
    dupSection.classList.remove('hidden');
    dupSection.innerHTML = `<h3 class="dup-section-title">${esc(t('dup.sectionTitle'))}</h3><div class="cards-grid" id="dupGroupsGrid"></div>`;
    const dGrid = $('dupGroupsGrid');
    for (const grp of dupGroups) {
      const card = document.createElement('article');
      card.className = 'result-card';
      card.innerHTML = `
        <div class="result-card-head">
          <h3>${esc(grp.groupTitle)}</h3>
          <span class="dup-newest">${esc(grp.canonicalProject)}</span>
        </div>
        <p class="card-text">${esc(grp.canonicalReason || '')}</p>
        <div class="btn-stack grp-copies"></div>`;
      const copiesWrap = card.querySelector('.grp-copies');
      for (const copy of (grp.copies || []).filter((c) => isValidObj(c) && String(c.name || '').trim())) {
        const verifiedCopy = [...state.localProjects, ...state.possibleProjects].find(
          (lp) => lp.path === copy.path || lp.name === copy.name
        );
        const safeCopyPath = verifiedCopy?.path || '';
        const vKey = `dup.verdict.${copy.verdict}`;
        const vLabel = t(vKey) !== vKey ? t(vKey) : copy.verdict;
        const vCls =
          copy.verdict === 'keep_primary'
            ? 'status-ready'
            : copy.verdict === 'safe_to_delete'
            ? 'status-dead'
            : 'status-incomplete';
        const row = document.createElement('div');
        row.className = 'dup-copy-row';
        row.innerHTML = `
          <div class="dup-copy-head">
            <strong>${esc(copy.name)}</strong>
            <span class="status-badge ${vCls}">${esc(vLabel)}</span>
          </div>
          ${safeCopyPath ? `<div class="project-path-row"><span class="project-path-text" title="${esc(safeCopyPath)}">${esc(shortenPath(safeCopyPath))}</span><button type="button" class="btn-open-folder" aria-label="${esc(t('disc.openFolderAria', { name: copy.name }))}"><span aria-hidden="true">📁</span> ${esc(t('disc.openFolder'))}</button></div>` : ''}
          <div class="hint" style="margin:0">${esc(copy.comparisonNote || '')}</div>
          ${safeStrList(copy.uniqueCodeToRescue).length ? `<div class="card-sub" style="font-size:0.8rem">${esc(t('dup.rescue'))}</div><ul class="mini-list">${safeStrList(copy.uniqueCodeToRescue).map((u) => `<li>${esc(u)}</li>`).join('')}</ul>` : ''}`;
        if (safeCopyPath) {
          row.querySelector('.btn-open-folder')?.addEventListener('click', () => openProjectFolder(safeCopyPath));
        }
        copiesWrap.appendChild(row);
      }
      dGrid.appendChild(card);
    }
  } else {
    dupSection.classList.add('hidden');
    dupSection.innerHTML = '';
  }

  const box = $('crossRepoContainer');
  const patterns = safeArr(state.portfolioAnalysis?.crossRepoPatterns).filter(
    (item) => isValidObj(item) && (String(item.title || '').trim() || String(item.recommendation || '').trim())
  );
  if (patterns.length === 0 && dupGroups.length === 0) {
    box.innerHTML = emptyState({ text: t('empty.cross') });
    box.querySelector('.empty-state')?.appendChild(createEmptyStateCta());
    return;
  }
  box.innerHTML = '';
  for (const item of patterns) {
    const sev = ['critical', 'high', 'medium', 'info'].includes(item.severity) ? item.severity : 'medium';
    const invProjs = safeStrList(item.involvedProjects).length ? safeStrList(item.involvedProjects) : safeStrList(item.projects);
    const refs = safeStrList(item.fileRefs);
    const card = document.createElement('article');
    card.className = 'result-card';
    card.innerHTML = `
      <div class="result-card-head">
        <h3>${esc(item.title)}</h3>
        <span class="status-badge sev-${sev}">${esc(t('ptype.' + item.type) === 'ptype.' + item.type ? item.type : t('ptype.' + item.type))} · ${esc(t('sev.' + sev))}</span>
      </div>
      <div class="project-item-meta">${invProjs.map((n) => `<span class="tool-tag">${esc(n)}</span>`).join('')}</div>
      <p class="card-text" dir="auto">${esc(item.recommendation || item.detail || '')}</p>
      ${refs.length ? `<div class="project-item-meta">${refs.map((f) => `<span class="badge badge-mono">${esc(f)}</span>`).join('')}</div>` : ''}`;
    box.appendChild(card);
  }
}

/* ---------- Architecture map (accessible SVG with arrowheads & curved same-column paths) ---------- */
function renderMapLabel() {
  $('mapModeLabel').textContent = t(state.mapLabel.key, state.mapLabel.vars);
}

function renderInspectorHint() {
  $('nodeInspector').innerHTML = `<h3>${esc(t('map.inspector'))}</h3><p class="hint">${esc(t('map.inspectorHint'))}</p>`;
}

function renderArchitectureMap() {
  renderMapLabel();
  const graph = state.mapGraph;
  const stage = $('svgStage');
  const nodes = safeArr(graph?.nodes).filter((n) => isValidObj(n) && (String(n.id || '').trim() || String(n.label || '').trim()));
  const edges = safeArr(graph?.edges).filter((e) => isValidObj(e) && String(e.from || '').trim() && String(e.to || '').trim());
  $('mapTextAlt').hidden = nodes.length === 0;
  for (const zId of ['btnZoomIn', 'btnZoomOut', 'btnZoomReset']) {
    const zb = $(zId);
    if (zb) zb.disabled = nodes.length === 0;
  }

  if (nodes.length === 0) {
    stage.innerHTML = emptyState({ text: t('empty.map') });
    stage.querySelector('.empty-state')?.appendChild(createEmptyStateCta());
    renderInspectorHint();
    return;
  }

  const groups = new Map();
  for (const n of nodes) {
    const key = n.layer || n.kind || 'default';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(n);
  }
  const keys = Array.from(groups.keys());
  const colW = 290, rowH = 104, padX = 64, padY = 48;
  const maxRows = Math.max(...Array.from(groups.values()).map((g) => g.length), 1);
  const width = Math.max(820, keys.length * colW + padX * 2);
  const height = Math.max(440, maxRows * rowH + padY * 2);

  const pos = new Map();
  const nodeWidths = new Map();
  keys.forEach((k, c) =>
    groups.get(k).forEach((n, r) => {
      const lbl = String(n.label || n.id);
      const w = Math.min(220, Math.max(150, lbl.length * 8 + 32));
      nodeWidths.set(n.id, w);
      pos.set(n.id, { x: padX + c * colW + 110, y: padY + r * rowH + 28, col: c });
    })
  );

  const NS = 'http://www.w3.org/2000/svg';
  const el = (name, attrs = {}) => {
    const node = document.createElementNS(NS, name);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    return node;
  };

  const svg = el('svg', {
    width: width * state.mapZoom,
    height: height * state.mapZoom,
    viewBox: `0 0 ${width} ${height}`,
    class: state.mapZoom === 1 ? 'fit-stage' : '',
    role: 'group',
    'aria-label': t(state.mapLabel.key, state.mapLabel.vars)
  });

  // Arrowhead markers
  const defs = el('defs');
  const makeMarker = (id, cls) => {
    const m = el('marker', {
      id,
      viewBox: '0 0 10 10',
      refX: '9',
      refY: '5',
      markerWidth: '6',
      markerHeight: '6',
      orient: 'auto-start-reverse'
    });
    m.appendChild(el('path', { d: 'M 0 1 L 10 5 L 0 9 z', fill: cls === 'bad' ? 'var(--dead-fg)' : 'var(--edge)' }));
    return m;
  };
  defs.appendChild(makeMarker('arrow-ok', 'ok'));
  defs.appendChild(makeMarker('arrow-bad', 'bad'));
  svg.appendChild(defs);

  for (const e of edges) {
    const a = pos.get(e.from), b = pos.get(e.to);
    if (!a || !b) continue;
    const bad = e.kind === 'mismatch';
    const wa = (nodeWidths.get(e.from) || 160) / 2;
    const wb = (nodeWidths.get(e.to) || 160) / 2;
    let d;
    let labelX = (a.x + b.x) / 2;
    let labelY = (a.y + b.y) / 2 - 6;

    if (a.col === b.col) {
      // Same-column connection: curve smoothly to the side so it doesn't cross middle nodes
      const dir = a.y < b.y ? 1 : -1;
      const curveOffset = Math.max(70, Math.abs(b.y - a.y) * 0.35) * dir;
      const sx = a.x + wa * dir;
      const ex = b.x + wb * dir;
      const cx = a.x + wa * dir + curveOffset;
      const cy = (a.y + b.y) / 2;
      d = `M ${sx} ${a.y} Q ${cx} ${cy} ${ex} ${b.y}`;
      labelX = (sx + 2 * cx + ex) / 4;
      labelY = cy - 4;
    } else {
      const sign = b.x > a.x ? 1 : -1;
      const sx = a.x + wa * sign;
      const ex = b.x - wb * sign;
      const mx = (sx + ex) / 2;
      d = `M ${sx} ${a.y} C ${mx} ${a.y}, ${mx} ${b.y}, ${ex} ${b.y}`;
      labelX = mx;
      labelY = (a.y + b.y) / 2 - 6;
    }

    svg.appendChild(
      el('path', {
        d,
        class: bad ? 'edge edge-bad' : 'edge',
        'marker-end': `url(#${bad ? 'arrow-bad' : 'arrow-ok'})`,
        'aria-hidden': 'true'
      })
    );

    if (e.label && (edges.length <= 12 || bad)) {
      const tx = el('text', {
        x: labelX,
        y: labelY,
        'text-anchor': 'middle',
        class: bad ? 'edge-label bad' : 'edge-label',
        'aria-hidden': 'true'
      });
      tx.textContent = String(e.label).slice(0, 28);
      svg.appendChild(tx);
    }
  }

  const statusClass = (n) =>
    n.kind === 'ai_tool' || n.status === 'tool'
      ? 's-tool'
      : ['ready', 'incomplete', 'dead', 'archived'].includes(n.status)
      ? `s-${n.status}`
      : '';

  for (const n of nodes) {
    const p = pos.get(n.id);
    if (!p) continue;
    const w = nodeWidths.get(n.id) || 176;
    const lblText = String(n.label || n.id);
    const isSel = state.selectedNodeId === n.id;
    const g = el('g', {
      class: `node-g ${statusClass(n)}${isSel ? ' is-selected' : ''}`,
      tabindex: 0,
      role: 'button',
      'data-node-id': n.id,
      'aria-pressed': String(isSel),
      'aria-label': t('map.nodeAria', { label: lblText, kind: n.kind || n.layer || '' })
    });
    const title = el('title');
    title.textContent = lblText;
    g.appendChild(title);
    g.appendChild(el('rect', { x: p.x - w / 2, y: p.y - 24, width: w, height: 48, rx: 10, class: 'node-rect' }));
    const label = el('text', { x: p.x, y: p.y + 5, 'text-anchor': 'middle', class: 'node-text' });
    label.textContent = lblText.length > 26 ? `${lblText.slice(0, 24)}…` : lblText;
    g.appendChild(label);
    g.addEventListener('click', () => inspectNode(n));
    g.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        inspectNode(n);
      }
    });
    svg.appendChild(g);
  }
  stage.innerHTML = '';
  stage.appendChild(svg);

  $('mapTextList').innerHTML = edges
    .map((e) => `<li><span dir="ltr">${esc(e.from)} → ${esc(e.to)}</span>${e.label ? ` (${esc(e.label)})` : ''}</li>`)
    .join('');

  const selected = nodes.find((n) => n.id === state.selectedNodeId);
  if (selected) inspectNode(selected);
  else renderInspectorHint();
}

function inspectNode(node) {
  state.selectedNodeId = node.id;
  document.querySelectorAll('#svgStage .node-g').forEach((g) => {
    const active = g.getAttribute('data-node-id') === String(node.id);
    g.classList.toggle('is-selected', active);
    g.setAttribute('aria-pressed', String(active));
  });
  const edges = safeArr(state.mapGraph?.edges);
  const connected = edges.filter((e) => isValidObj(e) && (e.from === node.id || e.to === node.id));
  $('nodeInspector').innerHTML = `
    <h3>${esc(node.label || node.id)}</h3>
    <div class="project-item-meta">
      ${node.kind ? `<span class="tool-tag">${esc(node.kind)}</span>` : ''}
      ${node.layer ? `<span class="tool-tag">${esc(node.layer)}</span>` : ''}
      ${node.status ? `<span class="badge">${esc(node.status)}</span>` : ''}
      ${node.file ? `<span class="badge badge-mono">${esc(node.file)}</span>` : ''}
    </div>
    <p class="card-text" dir="auto" style="margin-block:10px">${esc(node.detail || node.role || '')}</p>
    <div class="card-sub">${esc(t('map.connections', { n: fmt(connected.length) }))}</div>
    <ul class="mini-list">${connected.map((c) => `<li><span dir="ltr">${esc(c.from)} → ${esc(c.to)}</span>${c.label || c.kind ? ` (${esc(c.label || c.kind)})` : ''}</li>`).join('')}</ul>`;
}

/* ---------- Findings ---------- */
const SEVERITIES = ['all', 'critical', 'high', 'medium', 'info'];

function renderFindings() {
  renderXrayPicker();
  const a = state.xrayAnalysis;
  const list = $('findingsContainer');
  const hdr = $('xrayHeader');
  const bar = $('findingsFilterBar');
  const check = $('shipChecklistBox');

  if (!a) {
    hdr.classList.add('hidden');
    bar.classList.add('hidden');
    check.classList.add('hidden');
    list.innerHTML = emptyState({ text: t('empty.findings') });
    return;
  }

  renderExportBar();
  hdr.classList.remove('hidden');
  const healthBadgeText = a.healthScore == null ? '—' : t('xray.health', { n: fmt(a.healthScore) });
  const isSingleXrayScope = state.xrayScopeKind !== 'portfolio_lens';
  const verifiedXrayLocal = isSingleXrayScope && state.xrayProjectPath
    ? [...state.localProjects, ...state.possibleProjects].find((lp) => sameLocalPath(lp.path, state.xrayProjectPath))
    : null;
  hdr.innerHTML = `<div class="summary-box">
    ${a.parseWarning ? `<div class="parse-warning-banner" role="alert">${esc(t('warn.parseFallback'))}</div>` : ''}
    <div class="result-card-head" style="margin-block-end:8px">
      <h3>${esc(state.xrayProjectName)} — ${esc(a.readinessVerdict || '')}</h3>
      <span class="badge">${esc(healthBadgeText)}</span>
    </div>
    ${verifiedXrayLocal?.path ? `<div class="project-path-row" style="margin-block-end:8px"><span class="project-path-text" title="${esc(verifiedXrayLocal.path)}">${esc(shortenPath(verifiedXrayLocal.path))}</span><button type="button" class="btn-open-folder btn-xray-open-folder" aria-label="${esc(t('disc.openFolderAria', { name: state.xrayProjectName }))}"><span aria-hidden="true">📁</span> ${esc(t('disc.openFolder'))}</button></div>` : ''}
    <div>${esc(a.summary || '')}</div></div>`;
  hdr.querySelector('.btn-xray-open-folder')?.addEventListener('click', () => {
    if (verifiedXrayLocal?.path) openProjectFolder(verifiedXrayLocal.path);
  });
  hdr.querySelector('.summary-box')?.appendChild(createInlineExportActions(isSingleXrayScope ? 'xray' : 'portfolio'));

  bar.classList.remove('hidden');
  bar.innerHTML = '';
  for (const sev of SEVERITIES) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pill-filter';
    b.textContent = t('sev.' + sev);
    b.setAttribute('aria-pressed', String(state.severityFilter === sev));
    b.addEventListener('click', () => {
      state.severityFilter = sev;
      renderFindings();
      persistDiscoveryState();
    });
    bar.appendChild(b);
  }

  const findings = safeArr(a.findings)
    .filter(isValidFinding)
    .filter((f) => state.severityFilter === 'all' || f.severity === state.severityFilter);
  list.innerHTML = '';
  if (findings.length === 0) {
    list.innerHTML = `<div class="empty-mini">${esc(t('xray.none'))}</div>`;
  }
  for (const f of findings) {
    const sev = ['critical', 'high', 'medium', 'info'].includes(f.severity) ? f.severity : 'info';
    const card = document.createElement('article');
    card.className = 'finding-card';
    card.innerHTML = `
      <div class="finding-head">
        <h3>${esc(f.title)}</h3>
        <div class="finding-tags">
          <span class="status-badge sev-${sev}">${esc(t('sev.' + sev))}</span>
          ${f.project ? `<span class="tool-tag">${esc(f.project)}</span>` : ''}
          <span class="badge">${esc(t('cat.' + f.category) === 'cat.' + f.category ? f.category : t('cat.' + f.category))}</span>
          <span class="badge badge-mono">${esc(f.file)}:${esc(f.line ?? 1)}</span>
        </div>
      </div>
      <p class="card-text" dir="auto" style="margin-block:8px">${esc(f.impact || '')}</p>
      ${f.evidence ? `<div class="code-snippet">${esc(f.evidence)}</div>` : ''}
      ${f.fix ? `<div class="card-sub" style="margin-block-start:10px">${esc(t('xray.fix'))}</div><div class="code-snippet">${esc(f.fix)}</div>` : ''}
      <div class="finding-actions">
        <button type="button" class="btn btn-secondary btn-sm btn-gen-fix-patch">${esc(t('patch.genFixBtn'))}</button>
      </div>`;
    card.querySelector('.btn-gen-fix-patch')?.addEventListener('click', () => {
      const targetName = f.project || (isSingleXrayScope ? state.xrayProjectName : '') || '';
      const fallbackPath = isSingleXrayScope ? state.xrayProjectPath : '';
      const matchedLocal =
        (!f.project && fallbackPath
          ? [...state.localProjects, ...state.possibleProjects].find((lp) => sameLocalPath(lp.path, fallbackPath))
          : null) ||
        [...state.localProjects, ...state.possibleProjects].find((lp) => lp.name === targetName);
      generatePatchAction({
        mode: 'fix',
        finding: f,
        targetProject: targetName,
        targetPath: matchedLocal?.path || (!f.project ? fallbackPath : '') || ''
      });
    });
    list.appendChild(card);
  }

  const cleanChecklist = safeStrList(a.shipChecklist);
  if (cleanChecklist.length) {
    check.classList.remove('hidden');
    check.innerHTML = `<div class="summary-box" style="margin-block-start:14px"><div class="card-sub">${esc(t('xray.checklist'))}</div><ul class="mini-list">${cleanChecklist.map((c) => `<li>${esc(c)}</li>`).join('')}</ul></div>`;
  } else {
    check.classList.add('hidden');
  }
}

/* ---------- Chat ---------- */
function renderQuickPrompts() {
  const box = $('quickPrompts');
  box.innerHTML = '';
  const disabled = !state.sessionId || Boolean(state.loading);
  for (const key of ['chat.q1', 'chat.q2', 'chat.q3']) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'root-pill';
    b.textContent = t(key);
    b.disabled = disabled;
    b.addEventListener('click', () => {
      $('chatInput').value = t(key);
      $('chatInput').focus();
    });
    box.appendChild(b);
  }
}

function renderChatMessages() {
  const box = $('chatMessages');
  if (!box) return;
  if (!Array.isArray(state.chatHistory) || state.chatHistory.length === 0) {
    box.innerHTML = emptyState({ text: t(state.sessionId ? 'empty.chat' : 'chat.disabledHint') });
    if (!state.sessionId) {
      box.querySelector('.empty-state')?.appendChild(createEmptyStateCta());
    }
    return;
  }
  box.innerHTML = '';
  for (const msg of state.chatHistory) {
    const bubble = document.createElement('div');
    bubble.className = `chat-bubble ${msg.role === 'user' ? 'user' : 'assistant'}`;
    if (msg.role === 'user') {
      bubble.textContent = msg.content || '';
    } else {
      const body = document.createElement('div');
      body.textContent = msg.content || '';
      bubble.appendChild(body);
      if (msg.telemetry) {
        const pill = document.createElement('span');
        pill.className = 'cache-hit-pill';
        pill.textContent = t('chat.cacheHit', {
          n: fmt(msg.telemetry.cachedTokens ?? 0),
          cost: msg.telemetry.costUsd ?? 0
        });
        bubble.appendChild(pill);
      }
    }
    box.appendChild(bubble);
  }
  box.scrollTop = box.scrollHeight;
}

function renderChatEmpty() {
  renderChatMessages();
}

/* =========================================================================
   Re-render everything
   ========================================================================= */
function renderAll() {
  renderSavantBadge();
  renderSuggestedRoots();
  renderDrivePicker();
  renderScanSummary();
  if (state.lastScanProgress) renderScanProgress(state.lastScanProgress);
  renderAiFilterChips();
  renderProjectChecklist();
  renderTriageBanner();
  renderGithubList();
  renderGauge();
  renderBanner();
  renderWarnings();
  renderTelemetry();
  renderExportBar();
  renderSnapGate();
  renderPortfolioBoard();
  renderCrossRepo();
  renderArchitectureMap();
  renderFindings();
  renderTemplatesTab();
  renderQuickPrompts();
  renderChatEmpty();
  if (state.loading) $('loadingText').textContent = t('loading.default');
}

function buildExportJsonPayload({ scope = 'auto' } = {}) {
  const eff = resolveExportScope(scope);
  const { telemetry, timings, packStats } = getScopedMetrics(eff);
  const cleanXray = state.xrayAnalysis
    ? {
        ...state.xrayAnalysis,
        findings: safeArr(state.xrayAnalysis.findings).filter(isValidFinding)
      }
    : null;

  if (eff === 'xray') {
    return {
      exportedAt: new Date().toISOString(),
      scope: 'xray',
      projectName: state.xrayProjectName,
      projectPath: state.xrayProjectPath,
      telemetry,
      timings,
      packStats,
      snapVerdict: findMatchingSnapResult(state.xrayProjectName, state.xrayProjectPath),
      xrayAnalysis: cleanXray
    };
  }
  if (eff === 'portfolio') {
    const out = {
      exportedAt: new Date().toISOString(),
      scope: 'portfolio',
      sourceMode: state.sourceMode,
      activeLens: state.activeLens,
      telemetry,
      timings,
      packStats,
      portfolioAnalysis: state.portfolioAnalysis,
      snapGate: state.snapGate
    };
    if (cleanXray && state.xrayScopeKind === 'portfolio_lens') {
      out.lensAuditAnalysis = cleanXray;
    }
    return out;
  }
  return {
    exportedAt: new Date().toISOString(),
    scope: 'all',
    sourceMode: state.sourceMode,
    activeLens: state.activeLens,
    telemetry,
    timings,
    packStats,
    portfolioAnalysis: state.portfolioAnalysis,
    snapGate: state.snapGate,
    xrayProjectName: state.xrayProjectName,
    xrayProjectPath: state.xrayProjectPath,
    xrayAnalysis: cleanXray
  };
}

function buildAgentHandoffMarkdown({ scope = 'auto' } = {}) {
  const eff = resolveExportScope(scope);
  const stampNow = new Date().toISOString().slice(0, 19).replace('T', ' ');
  const lines = [
    eff === 'xray'
      ? `# RepoAtlas — AI Agent Action Handoff: ${state.xrayProjectName || 'Repository'} (${stampNow})`
      : `# RepoAtlas — AI Agent Action Handoff (${stampNow})`,
    '',
    '> **Read-Only Audit Export**: Generated without modifying any repository files. Hand this file to your coding agent to resolve blockers, bugs, and security findings by priority.',
    ''
  ];

  if (eff === 'xray') {
    const snapMatch = findMatchingSnapResult(state.xrayProjectName, state.xrayProjectPath);
    if (snapMatch && snapMatch.ok) {
      const d = snapMatch.decisions || {};
      const act = d.recommended_action?.choice || 'fix_blockers';
      const conf = d.recommended_action?.confidencePct ?? 0;
      const risk = d.security_risk?.score ?? 0;
      const mat = d.code_maturity?.score ?? 0;
      lines.push('## 1. SubQ Snap 1.3 Launch Gate Verdict');
      lines.push(
        `- **${snapMatch.name}** (\`${snapMatch.path || snapMatch.fullName || ''}\`) -> Action: \`${act}\` (${conf}% conf) | ProdReady: ${d.production_ready?.value ? 'YES' : 'NO'} (${d.production_ready?.probabilityPct ?? 0}%) | SecurityRisk: ${risk}/2 | Maturity: ${mat}/2`
      );
      lines.push('');
    }
  } else {
    const sg = state.snapGate;
    if (sg && Array.isArray(sg.results) && sg.results.length > 0) {
      lines.push('## 1. SubQ Snap 1.3 Launch Gate Triage');
      for (const r of sg.results.filter((x) => x.ok)) {
        const d = r.decisions || {};
        const act = d.recommended_action?.choice || 'fix_blockers';
        const conf = d.recommended_action?.confidencePct ?? 0;
        const risk = d.security_risk?.score ?? 0;
        const mat = d.code_maturity?.score ?? 0;
        lines.push(`- **${r.name}** (\`${r.path || r.fullName || ''}\`) -> Action: \`${act}\` (${conf}% conf) | ProdReady: ${d.production_ready?.value ? 'YES' : 'NO'} (${d.production_ready?.probabilityPct ?? 0}%) | SecurityRisk: ${risk}/2 | Maturity: ${mat}/2`);
      }
      lines.push('');
    }
  }

  const pa = eff === 'xray' ? null : state.portfolioAnalysis;
  const paProjects = pa && Array.isArray(pa.projects) ? pa.projects.filter((p) => isValidObj(p) && String(p.name || '').trim()) : [];
  if (paProjects.length > 0) {
    const groups = [
      { key: 'ready', title: 'Ready / Live in Production' },
      { key: 'almost_ready', title: 'Almost Ready (Minor Polish Left)' },
      { key: 'incomplete', title: 'In Progress / Prototype' },
      { key: 'dead', title: 'Neglected / Dead (Salvage & Archive)' },
      { key: 'archived', title: 'Archived' }
    ];
    lines.push('## 2. Portfolio Classification');
    for (const g of groups) {
      const matched = paProjects.filter((p) => normalizeProjectStatus(p) === g.key);
      if (matched.length === 0) continue;
      lines.push(`### ${g.title} (${matched.length})`);
      for (const p of matched) {
        const pctStr = p.readinessPct == null ? '—' : `${p.readinessPct}%`;
        const bList = safeStrList(p.blockers);
        const nList = safeStrList(p.nextSteps);
        const sList = safeStrList(p.salvageableAssets);
        lines.push(`- **${p.name}** (${pctStr})`);
        if (bList.length) lines.push(`  - Blockers: ${bList.join(' | ')}`);
        if (nList.length) lines.push(`  - Next Actions: ${nList.join(' | ')}`);
        if (sList.length) lines.push(`  - Salvageable Modules: ${sList.join(' | ')}`);
      }
      lines.push('');
    }
  }

  const includeLensAuditInPortfolio = eff === 'portfolio' && state.xrayScopeKind === 'portfolio_lens';
  const xa = eff === 'portfolio' && !includeLensAuditInPortfolio ? null : state.xrayAnalysis;
  if (xa) {
    lines.push(`## Deep X-Ray Summary — ${state.xrayProjectName || 'Repository'}`);
    if (state.xrayScopeKind !== 'portfolio_lens' && state.xrayProjectPath) {
      lines.push(`- **Local Path**: \`${state.xrayProjectPath}\``);
    }
    if (xa.healthScore != null) lines.push(`- **Health Score**: ${xa.healthScore}/100${xa.readinessVerdict ? ` (${xa.readinessVerdict})` : ''}`);
    if (xa.summary) lines.push('', xa.summary);
    lines.push('');
  }

  const findings = [
    ...(eff === 'portfolio' && !includeLensAuditInPortfolio ? [] : safeArr(state.xrayAnalysis?.findings)),
    ...(eff === 'xray' ? [] : safeArr(pa?.findings))
  ].filter(isValidFinding);
  if (findings.length > 0) {
    const order = { critical: 0, high: 1, medium: 2, info: 3 };
    const sorted = [...findings].sort((a, b) => (order[a.severity] ?? 9) - (order[b.severity] ?? 9));
    lines.push(`## Prioritized Engineering Issues & Fixes (${sorted.length})`);
    for (const f of sorted) {
      const proj = f.project
        ? `[${f.project}] `
        : state.xrayProjectName && eff !== 'portfolio' && state.xrayScopeKind !== 'portfolio_lens'
          ? `[${state.xrayProjectName}] `
          : '';
      lines.push(`- **[${String(f.severity || 'info').toUpperCase()}] ${proj}${f.title || ''}** — \`${f.file || ''}:${f.line ?? 1}\``);
      if (f.evidence) lines.push(`  - Evidence: ${f.evidence}`);
      if (f.impact) lines.push(`  - Impact: ${f.impact}`);
      if (f.fix) lines.push(`  - Fix Instruction: ${f.fix}`);
    }
    lines.push('');
  }

  const cleanHandoffChecklist = safeStrList(state.xrayAnalysis?.shipChecklist);
  if ((eff !== 'portfolio' || includeLensAuditInPortfolio) && cleanHandoffChecklist.length > 0) {
    lines.push('## Launch Checklist');
    for (const c of cleanHandoffChecklist) lines.push(`- [ ] ${c}`);
    lines.push('');
  }

  return lines.join('\n');
}

function exportAgentHandoffMarkdown({ scope = 'auto' } = {}) {
  const eff = resolveExportScope(scope);
  const stamp = new Date().toISOString().slice(0, 10);
  const prefix =
    eff === 'xray'
      ? `repoatlas-${sanitizeExportSlug(state.xrayProjectName)}-agent-handoff`
      : eff === 'portfolio'
        ? 'repoatlas-portfolio-agent-handoff'
        : 'repoatlas-agent-handoff';
  downloadBlobFile(`${prefix}-${stamp}.md`, buildAgentHandoffMarkdown({ scope: eff }), 'text/markdown;charset=utf-8');
}

function buildExportMarkdown({ scope = 'auto' } = {}) {
  const eff = resolveExportScope(scope);
  const stampNow = new Date().toISOString().slice(0, 19).replace('T', ' ');
  const lines = [
    eff === 'xray'
      ? `# RepoAtlas Deep X-Ray — ${state.xrayProjectName || 'Repository'} (${stampNow})`
      : `# RepoAtlas Report (${stampNow})`,
    ''
  ];
  const { telemetry: tm, timings: tim } = getScopedMetrics(eff);
  if (tm) {
    lines.push('## SubQ Savant 1.4 Telemetry');
    lines.push(`- **Model**: \`${tm.model}\``);
    lines.push(`- **Prompt Tokens**: ${tm.promptTokens} (Cached: ${tm.cachedTokens}) | **Output**: ${tm.completionTokens}`);
    lines.push(`- **Cost**: $${tm.costUsd} (${tm.savingsMultiplier}x cheaper than Sonnet-class ~$${tm.sonnetEquivalentUsd})`);
    if (tim) {
      lines.push(`- **Timings**: Clone ${(tim.cloneMs / 1000).toFixed(1)}s | Pack ${(tim.packMs / 1000).toFixed(1)}s | Savant ${(tim.savantMs / 1000).toFixed(1)}s | Total ${(tim.totalMs / 1000).toFixed(1)}s`);
    }
    lines.push('');
  }

  const pa = eff === 'xray' ? null : state.portfolioAnalysis;
  if (pa) {
    lines.push('## Portfolio Analysis');
    if (pa.portfolioScore !== undefined) lines.push(`- **Portfolio Score**: ${pa.portfolioScore}/100`);
    if (pa.summary) lines.push('', pa.summary);
    lines.push('');

    const cleanPaProjects = safeArr(pa.projects).filter((p) => isValidObj(p) && String(p.name || '').trim());
    if (cleanPaProjects.length > 0) {
      lines.push(`### Projects (${cleanPaProjects.length})`);
      for (const p of cleanPaProjects) {
        const plats = safeStrList(p.targetPlatforms);
        const svcs = safeStrList(p.onlineServices);
        const feats = safeStrList(p.realFeatures);
        const mocks = safeStrList(p.mockOrMissing);
        const blks = safeStrList(p.blockers);
        const nxts = safeStrList(p.nextSteps);
        const salv = safeStrList(p.salvageableAssets);
        lines.push(`#### ${p.name} — ${p.status} (${p.readinessPct ?? 0}%)`);
        if (p.projectType) lines.push(`- **Type**: ${p.projectType} | **Priority**: ${p.priorityBucket || '-'}`);
        if (plats.length) lines.push(`- **Platforms**: ${plats.join(', ')}`);
        if (svcs.length) lines.push(`- **Online Services**: ${svcs.join(', ')}`);
        if (p.concept) lines.push(`- **Concept**: ${p.concept}`);
        if (p.summary) lines.push(`- **Summary**: ${p.summary}`);
        if (feats.length) lines.push(`- **Real Features**: ${feats.join(' | ')}`);
        if (mocks.length) lines.push(`- **Mock / Missing**: ${mocks.join(' | ')}`);
        if (blks.length) lines.push(`- **Blockers**: ${blks.join(' | ')}`);
        if (nxts.length) lines.push(`- **Next Steps**: ${nxts.join(' | ')}`);
        if (salv.length) lines.push(`- **Salvageable Assets**: ${salv.join(' | ')}`);
        lines.push('');
      }
    }

    const cleanPatterns = safeArr(pa.crossRepoPatterns)
      .filter((c) => isValidObj(c) && (String(c.title || '').trim() || String(c.recommendation || '').trim() || String(c.detail || '').trim()));
    if (cleanPatterns.length > 0) {
      lines.push(`### Cross-Repo Insights (${cleanPatterns.length})`);
      for (const c of cleanPatterns) {
        const projs = safeStrList(c.involvedProjects).length ? safeStrList(c.involvedProjects) : safeStrList(c.projects);
        const refsArr = safeStrList(c.fileRefs);
        const refs = refsArr.length ? ` [${refsArr.join(', ')}]` : '';
        const detailText = c.detail || c.summary || '';
        lines.push(`- **[${String(c.severity || 'info').toUpperCase()}] ${c.title}** (${projs.join(', ')})${refs}: ${detailText}${c.recommendation ? ` -> ${c.recommendation}` : ''}`);
      }
      lines.push('');
    }

    const cleanSys = safeArr(pa.reusableSystems)
      .filter((r) => isValidObj(r) && String(r.name || '').trim());
    if (cleanSys.length > 0) {
      lines.push(`### Reusable Systems (${cleanSys.length})`);
      for (const r of cleanSys) {
        lines.push(`- **${r.name}** [${r.category || 'module'}] from \`${r.sourceProject || ''}\`: ${r.summary || ''}`);
      }
      lines.push('');
    }
  }

  const includeLensAuditMd = eff === 'portfolio' && state.xrayScopeKind === 'portfolio_lens';
  const xa = eff === 'portfolio' && !includeLensAuditMd ? null : state.xrayAnalysis;
  if (xa) {
    lines.push(`## Deep Audit — ${state.xrayProjectName || 'Analysis'}`);
    if (state.xrayScopeKind !== 'portfolio_lens' && state.xrayProjectPath) {
      lines.push(`- **Local Path**: \`${state.xrayProjectPath}\``);
    }
    if (xa.healthScore !== undefined) lines.push(`- **Health Score**: ${xa.healthScore}/100 (${xa.readinessVerdict || ''})`);
    if (xa.summary) lines.push('', xa.summary, '');
    const cleanFindings = safeArr(xa.findings).filter(isValidFinding);
    if (cleanFindings.length > 0) {
      lines.push(`### Findings (${cleanFindings.length})`);
      for (const f of cleanFindings) {
        const projPrefix = f.project ? `[${f.project}] ` : '';
        lines.push(`- **[${String(f.severity || 'info').toUpperCase()}] ${projPrefix}${f.title}** (\`${f.file || ''}:${f.line ?? 1}\`, ${f.category || ''})`);
        if (f.impact) lines.push(`  - Impact: ${f.impact}`);
        if (f.fix) lines.push(`  - Fix: ${f.fix}`);
      }
      lines.push('');
    }
    const cleanMdChecklist = safeStrList(xa.shipChecklist);
    if (cleanMdChecklist.length > 0) {
      lines.push('### Ship Checklist');
      for (const item of cleanMdChecklist) lines.push(`- [ ] ${item}`);
      lines.push('');
    }
  }
  return lines.join('\n');
}

function downloadBlobFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportReportMarkdown({ scope = 'auto' } = {}) {
  const eff = resolveExportScope(scope);
  const stamp = new Date().toISOString().slice(0, 10);
  const prefix =
    eff === 'xray'
      ? `repoatlas-${sanitizeExportSlug(state.xrayProjectName)}-xray`
      : eff === 'portfolio'
        ? 'repoatlas-portfolio'
        : 'repoatlas-report';
  downloadBlobFile(`${prefix}-${stamp}.md`, buildExportMarkdown({ scope: eff }), 'text/markdown;charset=utf-8');
}

function exportReportJson({ scope = 'auto' } = {}) {
  const eff = resolveExportScope(scope);
  const stamp = new Date().toISOString().slice(0, 10);
  const prefix =
    eff === 'xray'
      ? `repoatlas-${sanitizeExportSlug(state.xrayProjectName)}-xray`
      : eff === 'portfolio'
        ? 'repoatlas-portfolio'
        : 'repoatlas-report';
  downloadBlobFile(`${prefix}-${stamp}.json`, JSON.stringify(buildExportJsonPayload({ scope: eff }), null, 2), 'application/json;charset=utf-8');
}

async function saveReportToDisk({ scope = 'auto' } = {}) {
  showError('');
  const eff = resolveExportScope(scope);
  const title =
    eff === 'xray'
      ? `repoatlas-${sanitizeExportSlug(state.xrayProjectName)}-xray`
      : eff === 'portfolio'
        ? 'repoatlas-portfolio'
        : 'repoatlas-report';
  const fb = $('exportFeedback');
  try {
    const res = await apiPost('/api/reports/save', {
      title,
      markdown: buildExportMarkdown({ scope: eff }),
      jsonData: buildExportJsonPayload({ scope: eff }),
      openFolder: true
    });
    const savedMsg = t('export.saved', { path: res.dir || 'reports/' });
    if (fb) {
      fb.textContent = savedMsg;
      fb.classList.remove('hidden');
    }
    for (const inlineFb of document.querySelectorAll('.inline-export-feedback')) {
      inlineFb.textContent = savedMsg;
      inlineFb.classList.remove('hidden');
    }
    checkLatestSavedReport();
  } catch (err) {
    showError(err.message);
  }
}

async function checkLatestSavedReport() {
  try {
    const res = await (await fetch('/api/reports/latest')).json();
    const btn = $('btnLoadLatestReport');
    if (btn) btn.classList.toggle('hidden', !(res?.hasPortfolio || res?.hasXray || res?.hasSnapGate));
  } catch {
    /* ignore */
  }
}

async function loadLatestSavedReport() {
  showError('');
  try {
    const res = await (await fetch('/api/reports/latest')).json();
    if (!res?.hasPortfolio && !res?.hasXray && !res?.hasSnapGate) return;
    const portSavedMs = res.portfolio?.savedAt ? Date.parse(res.portfolio.savedAt) || 0 : 0;
    const xraySavedMs = res.xray?.savedAt ? Date.parse(res.xray.savedAt) || 0 : 0;
    const preferXray = Boolean(res.xray && (!res.portfolio || xraySavedMs >= portSavedMs));

    if (res.portfolio) {
      const p = res.portfolio;
      const portActive = Boolean(res.portfolioSessionActive ?? (res.sessionActive && !preferXray));
      state.activeLens = p.lens || 'catalog';
      state.portfolioSessionId = portActive ? (p.sessionId || null) : null;
      state.sessionId = state.portfolioSessionId || state.sessionId;
      state.portfolioAnalysis = p.analysis || null;
      state.portfolioTelemetry = p.telemetry || null;
      state.portfolioTimings = p.timings || null;
      state.portfolioPackStats = p.packStats || null;
      state.lastTelemetry = p.telemetry || null;
      state.lastTimings = p.timings || null;
      state.lastPackStats = p.packStats || null;
      state.mapGraph = p.analysis?.graph || null;
      state.mapLabel = { key: 'map.portfolio', vars: {} };
      const nestedLensAnalysis =
        (p.lens === 'audit' || p.lens === 'launch')
          ? (isValidObj(p.analysis?.[p.lens])
              ? p.analysis[p.lens]
              : (p.analysis?.lens === p.lens ? p.analysis : null))
          : null;
      if (nestedLensAnalysis) {
        state.xrayAnalysis = nestedLensAnalysis;
        state.xrayScopeKind = 'portfolio_lens';
        state.xrayProjectName = t(`lens.${p.lens}`);
        state.xrayProjectPath = '';
        state.xraySessionId = state.portfolioSessionId;
        state.xrayTelemetry = p.telemetry || null;
        state.xrayTimings = p.timings || null;
        state.xrayPackStats = p.packStats || null;
      }
    }
    if (res.snapGate && Array.isArray(res.snapGate.results) && res.snapGate.results.length > 0) {
      state.snapGate = res.snapGate;
    }
    if (res.xrayHistory && isValidObj(res.xrayHistory)) {
      for (const rec of Object.values(res.xrayHistory)) rememberXrayResult(rec);
    }
    const portfolioHasNewerLensXray =
      (res.portfolio?.lens === 'audit' || res.portfolio?.lens === 'launch') && portSavedMs > xraySavedMs && Boolean(state.xrayAnalysis);
    if (res.xray && !portfolioHasNewerLensXray) {
      rememberXrayResult(res.xray);
      const x = res.xray;
      const xrayActive = Boolean(res.xraySessionActive ?? (res.sessionActive && preferXray));
      state.xrayAnalysis = x.analysis || null;
      state.xrayScopeKind = 'single';
      state.xrayProjectName = x.project?.name || 'Repository';
      state.xrayProjectPath = x.project?.path || '';
      state.xraySessionId = xrayActive ? (x.sessionId || null) : null;
      state.xrayTelemetry = x.telemetry || null;
      state.xrayTimings = x.timings || null;
      state.xrayPackStats = x.packStats || null;
      if (preferXray) {
        state.sessionId = state.xraySessionId;
        state.lastTelemetry = x.telemetry || null;
        state.lastTimings = x.timings || null;
        state.lastPackStats = x.packStats || null;
        state.mapGraph = x.analysis?.architecture || null;
        state.mapLabel = { key: 'map.repo', vars: { name: state.xrayProjectName } };
      }
    }
    if (Array.isArray(res.chat?.messages)) {
      state.chatHistory = res.chat.messages;
    }
    if (res.discovery && state.localProjects.length === 0 && state.githubRepos.length === 0) {
      applyDiscoveryCache(res.discovery);
    }
    state.selectedNodeId = null;
    if (state.selectedLocalPaths.size > 0 || state.selectedGithubRepos.size > 0) {
      state.previewPackStats = computeInstantPackStats();
      state.lastPackStats = state.previewPackStats;
    }
    persistTabResults();

    const targetPane =
      preferXray || ((res.portfolio?.lens === 'audit' || res.portfolio?.lens === 'launch') && state.xrayAnalysis && !state.portfolioAnalysis?.projects?.length)
        ? 'tab-findings'
        : res.portfolio?.lens === 'templates' && !state.portfolioAnalysis?.projects?.length
          ? 'tab-templates'
          : 'tab-board';
    renderAll();
    mainTabs.selectByPane(targetPane);
    focusResults();
  } catch (err) {
    showError(err.message);
  }
}

/* =========================================================================
   Actions
   ========================================================================= */
async function refreshHealth() {
  state.health = await (await fetch('/api/health')).json();
  renderSavantBadge();
  renderSuggestedRoots();
  renderDrivePicker();
}

async function discoverLocal(roots = []) {
  if (state.loading) return;
  showError('');
  const ac = new AbortController();
  try {
    setLoading(true, t('loading.discover'), ac);
    const data = await apiPost(
      '/api/discover/local',
      {
        roots,
        githubRepos: state.githubRepos
      },
      { signal: ac.signal }
    );
    state.localProjects = data.projects || [];
    state.possibleProjects = [];
    state.duplicateGroups = data.duplicateGroups || [];
    state.lastScanInfo = null;
    state.triageResult = null;
    state.triageTelemetry = null;
    state.restoredFromCache = false;
    renderScanProgress(null);
    renderTriageBanner();
    state.selectedLocalPaths = new Set(state.localProjects.map((p) => p.path));
    state.aiFilter = 'ALL';
    renderScanSummary();
    renderAiFilterChips();
    renderProjectChecklist();
    state.scannedAt = new Date().toISOString();
    clearActiveAnalysisView();
    persistDiscoveryState();
    await updatePackPreview();
    setLoading(false);
    const isDemo = Array.isArray(roots) && roots.some((r) => /demo-workspace/i.test(String(r || '')));
    if (!isDemo && state.health?.hasSubqKey && isAutoTriageEnabled() && state.localProjects.length >= 2) {
      await runAiTriage({ autoApply: true });
    }
  } catch (err) {
    if (err.name !== 'AbortError') showError(err.message);
  } finally {
    setLoading(false);
  }
}

function renderTriageBanner() {
  const banner = $('triageBanner');
  if (!banner) return;
  const tr = state.triageResult;
  if (!tr || state.sourceMode === 'github' || state.localProjects.length === 0) {
    banner.classList.add('hidden');
    banner.innerHTML = '';
    return;
  }
  const tel = state.triageTelemetry;
  const fitText = tr.fitsSingle4mWindow ? t('triage.fits4m') : '';
  const statsLine = t('triage.stats', {
    rec: fmt(tr.recommendedCount ?? tr.recommendedPaths?.length ?? 0),
    tokens: fmt(tr.recommendedTokens ?? 0),
    fit: fitText,
    exc: fmt(tr.excludedItems?.length || 0),
    cost: Number(tel?.costUsd || 0).toFixed(5)
  });

  banner.classList.remove('hidden');
  banner.innerHTML = `
    <div class="triage-head">
      <strong>${esc(t('triage.title'))}</strong>
      <div class="triage-actions">
        <button type="button" class="btn btn-primary btn-sm" id="btnApplyTriage">${esc(t('triage.applyBtn'))}</button>
        <button type="button" class="btn btn-outline btn-sm" id="btnDismissTriage">${esc(t('triage.dismissBtn'))}</button>
      </div>
    </div>
    <div class="triage-meta" role="status" aria-live="polite">${esc(statsLine)}</div>
    ${tr.summary ? `<div class="hint" style="margin:0">${esc(tr.summary)}</div>` : ''}
    ${
      tr.excludedItems?.length
        ? `<details class="triage-details"><summary>${esc(t('triage.detailsExcluded', { n: fmt(tr.excludedItems.length) }))}</summary><ul class="triage-list">${tr.excludedItems
            .map((it) => {
              const rKey = `triage.reason.${String(it.reason || 'noise')}`;
              const rLabel = t(rKey) !== rKey ? t(rKey) : String(it.reason || 'noise');
              return `<li><strong>${esc(it.name)}</strong> (${esc(rLabel)}): ${esc(it.detail || '')}</li>`;
            })
            .join('')}</ul></details>`
        : ''
    }
    ${
      tr.productGroups?.length
        ? `<details class="triage-details"><summary>${esc(t('triage.detailsGroups', { n: fmt(tr.productGroups.length) }))}</summary><ul class="triage-list">${tr.productGroups
            .map((g) => `<li><strong>${esc(g.name)}</strong>: ${esc((g.names || []).join(', '))}${g.reason ? ` — ${esc(g.reason)}` : ''}</li>`)
            .join('')}</ul></details>`
        : ''
    }`;

  banner.querySelector('#btnApplyTriage')?.addEventListener('click', async () => {
    const valid = new Set(state.localProjects.map((p) => p.path));
    const chosen = new Set();
    const pathsToPick = Array.isArray(tr.keptPaths) && tr.keptPaths.length ? tr.keptPaths : (tr.recommendedPaths || []);
    for (const pPath of pathsToPick) {
      const exact = state.localProjects.find((p) => sameLocalPath(p.path, pPath))?.path;
      if (exact && valid.has(exact)) chosen.add(exact);
    }
    state.selectedLocalPaths = chosen;
    state.batchPlan = null;
    renderProjectChecklist();
    renderPortfolioBoard();
    persistDiscoveryState();
    await updatePackPreview();
  });
  banner.querySelector('#btnDismissTriage')?.addEventListener('click', () => {
    state.triageResult = null;
    state.triageTelemetry = null;
    renderTriageBanner();
    renderProjectChecklist();
    persistDiscoveryState();
  });
}

async function runAiTriage({ autoApply = false } = {}) {
  if (state.loading) return;
  showError('');
  if (!ensureSubqKeyOrPrompt()) return;
  if (state.localProjects.length === 0) {
    showError(t('err.selectOne'));
    return;
  }
  const ac = new AbortController();
  try {
    setLoading(true, t('triage.running'), ac, { progressPct: 25 });
    const data = await apiPost(
      '/api/discover/triage',
      {
        projects: state.localProjects,
        budgetTokens: BATCH_BUDGET_TOKENS,
        language: currentLocale()
      },
      { signal: ac.signal }
    );
    state.triageResult = data.triage || null;
    state.triageTelemetry = data.telemetry || null;
    if (autoApply && state.triageResult) {
      const valid = new Set(state.localProjects.map((p) => p.path));
      const chosen = new Set();
      const pathsToPick =
        Array.isArray(state.triageResult.keptPaths) && state.triageResult.keptPaths.length
          ? state.triageResult.keptPaths
          : (state.triageResult.recommendedPaths || []);
      for (const pPath of pathsToPick) {
        const exact = state.localProjects.find((p) => sameLocalPath(p.path, pPath))?.path;
        if (exact && valid.has(exact)) chosen.add(exact);
      }
      state.selectedLocalPaths = chosen;
      state.batchPlan = null;
    }
    renderAiFilterChips();
    renderProjectChecklist();
    renderTriageBanner();
    renderPortfolioBoard();
    persistDiscoveryState();
    await updatePackPreview();
  } catch (err) {
    showError(err.name === 'AbortError' ? t('err.cancelled') : err.message);
  } finally {
    setLoading(false);
  }
}

async function browseNativeFolder() {
  showError('');
  const btn = $('btnBrowseFolder');
  if (btn.disabled) return;
  btn.disabled = true;
  try {
    const initialPath = $('customRootInput').value.trim();
    const res = await apiPost('/api/browse-folder', { initialPath });
    if (!res.cancelled && res.path) {
      $('customRootInput').value = res.path;
      await discoverLocal([res.path]);
    }
  } catch (err) {
    showError(err.message);
  } finally {
    btn.disabled = false;
  }
}

async function runFullPcScan() {
  if (state.loading) return;
  showError('');
  const drives = Array.from(state.selectedDrives);
  const ac = new AbortController();
  state.activeScanId = null;

  try {
    setLoading(true, t('loading.fullPc'), ac);
    renderScanProgress({
      phase: 'registries',
      drives: drives.map((d) => ({ drive: d, status: 'scanning', dirsVisited: 0, currentPath: d })),
      currentPath: t('scan.registries'),
      dirsVisitedTotal: 0,
      confirmedCount: 0,
      possibleCount: 0,
      elapsedMs: 0,
      maxDurationMs: 45_000
    });

    const res = await fetch('/api/discover/full-pc', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        stream: true,
        drives: drives.length > 0 ? drives : undefined,
        githubRepos: state.githubRepos
      }),
      signal: ac.signal
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || `HTTP ${res.status}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finalData = null;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        let msg;
        try {
          msg = JSON.parse(trimmed);
        } catch {
          continue;
        }
        if (msg.type === 'start') {
          state.activeScanId = msg.scanId;
        } else if (msg.type === 'progress') {
          renderScanProgress(msg);
        } else if (msg.type === 'error') {
          throw new Error(msg.error || 'Full PC scan failed.');
        } else if (msg.type === 'done') {
          finalData = msg;
        }
      }
    }

    if (buffer.trim()) {
      try {
        const msg = JSON.parse(buffer.trim());
        if (msg.type === 'error') throw new Error(msg.error || 'Full PC scan failed.');
        if (msg.type === 'done') finalData = msg;
      } catch (parseErr) {
        if (parseErr instanceof SyntaxError) {
          /* ignore trailing incomplete NDJSON line */
        } else {
          throw parseErr;
        }
      }
    }

    if (finalData) {
      renderScanProgress({
        phase: 'done',
        stoppedEarly: finalData.stoppedEarly || finalData.timedOut,
        drives: finalData.driveStates || [],
        currentPath: finalData.stoppedEarly ? t('scan.stopped') : '',
        dirsVisitedTotal: (finalData.driveStates || []).reduce((a, b) => a + b.dirsVisited, 0),
        confirmedCount: (finalData.confirmed || []).length,
        possibleCount: (finalData.possible || []).length,
        elapsedMs: finalData.durationMs || 0,
        maxDurationMs: 45_000
      });

      state.localProjects = finalData.confirmed || [];
      state.possibleProjects = finalData.possible || [];
      state.duplicateGroups = finalData.duplicateGroups || [];
      state.lastScanInfo = {
        drivesScanned: finalData.drivesScanned || [],
        durationMs: finalData.durationMs || 0,
        confirmedCount: state.localProjects.length,
        possibleCount: state.possibleProjects.length
      };
      state.selectedLocalPaths = new Set(state.localProjects.map((p) => p.path));
      state.aiFilter = 'ALL';
      state.triageResult = null;
      state.triageTelemetry = null;
      state.restoredFromCache = false;
      renderScanSummary();
      renderAiFilterChips();
      renderProjectChecklist();
      renderTriageBanner();
      state.scannedAt = new Date().toISOString();
      clearActiveAnalysisView();
      state.activeScanId = null;
      setLoading(false);
      persistDiscoveryState();
      await updatePackPreview();
      if (state.health?.hasSubqKey && isAutoTriageEnabled() && state.localProjects.length >= 2) {
        await runAiTriage({ autoApply: true });
      }
    } else {
      showError(t('err.scanIncomplete'));
    }
  } catch (err) {
    showError(err.name === 'AbortError' ? t('err.cancelled') : err.message);
  } finally {
    state.activeScanId = null;
    setLoading(false);
  }
}

async function stopFullPcScanKeepResults() {
  if (!state.activeScanId) {
    state.activeAbort?.abort();
    return;
  }
  try {
    await apiPost('/api/discover/full-pc/stop', { scanId: state.activeScanId });
  } catch {
    state.activeAbort?.abort();
  }
}

async function fetchGithubInventory({
  explicitUsername = null,
  useGhCli = true,
  fromSetup = false
} = {}) {
  showError('');
  const ac = new AbortController();
  const fb = $('ghSetupFeedback');
  try {
    const username = explicitUsername !== null ? String(explicitUsername).trim() : $('ghUsernameInput').value.trim();
    if (fromSetup && fb) {
      fb.classList.remove('hidden');
      fb.textContent = t('loading.github');
    } else {
      setLoading(true, t('loading.github'), ac);
    }
    const data = await apiPost(
      '/api/discover/github',
      {
        username,
        useGhCli,
        localProjects: state.localProjects
      },
      { signal: ac.signal }
    );
    state.githubRepos = data.githubRepos || [];
    state.githubSummary = data.summary || null;
    state.scannedAt = new Date().toISOString();
    state.duplicateGroups = [];
    const fetchedNames = new Set(state.githubRepos.map((r) => r.fullName));
    state.selectedGithubRepos = new Set(
      Array.from(state.selectedGithubRepos).filter((name) => fetchedNames.has(name))
    );
    state.batchPlan = null;
    if (fromSetup) {
      state.githubSetupDone = true;
      $('ghUsernameInput').value = username;
      fb?.classList.add('hidden');
      persistTabNavState();
      renderStage();
    }
    try {
      localStorage.setItem(NAV_GH_USER_KEY, username || '');
      sessionStorage.setItem(TAB_GH_USER_KEY, username || '');
    } catch {
      /* ignore */
    }
    state.restoredFromCache = false;
    renderGithubList();
    renderSelectedCount();
    renderPortfolioBoard();
    persistDiscoveryState();
    await updatePackPreview();
  } catch (err) {
    const msg = err.name === 'AbortError' ? t('err.cancelled') : localizeErrorMessage(err.message);
    if (fromSetup && fb) {
      fb.classList.remove('hidden');
      fb.textContent = msg;
    } else {
      showError(msg);
    }
  } finally {
    setLoading(false);
  }
}

function setGhSetupBusy(busy) {
  for (const id of ['btnGhFetchMyAccount', 'btnGhSaveTokenAndFetch', 'btnGhFetchPublicUser', 'btnGhFetchSingleRepo']) {
    const el = $(id);
    if (el) el.disabled = busy;
  }
}

async function runGhSetupMyAccount() {
  setGhSetupBusy(true);
  try {
    await fetchGithubInventory({ explicitUsername: '', useGhCli: true, fromSetup: true });
  } finally {
    setGhSetupBusy(false);
  }
}

async function runGhSetupSaveToken() {
  const token = $('ghSetupTokenInput').value.trim();
  const fb = $('ghSetupFeedback');
  fb.classList.remove('hidden');
  if (!token) {
    fb.textContent = t('ghSetup.needToken');
    $('ghSetupTokenInput').focus();
    return;
  }
  setGhSetupBusy(true);
  fb.textContent = t('loading.github');
  try {
    await apiPost('/api/settings', {
      githubToken: token,
      persistToEnv: $('ghSetupPersistEnv').checked
    });
    $('ghSetupTokenInput').value = '';
    await refreshHealth();
    await fetchGithubInventory({ explicitUsername: '', useGhCli: true, fromSetup: true });
  } catch (err) {
    fb.textContent = localizeErrorMessage(err.message);
  } finally {
    setGhSetupBusy(false);
  }
}

async function runGhSetupPublicUser() {
  const user = $('ghSetupUsername').value.trim();
  const fb = $('ghSetupFeedback');
  fb.classList.remove('hidden');
  if (!user) {
    fb.textContent = t('ghSetup.needUser');
    $('ghSetupUsername').focus();
    return;
  }
  setGhSetupBusy(true);
  try {
    await fetchGithubInventory({ explicitUsername: user, useGhCli: false, fromSetup: true });
  } finally {
    setGhSetupBusy(false);
  }
}

async function runGhSetupSingleRepo(rawInput, { fromSetup = true } = {}) {
  const repoUrl = String(rawInput || '').trim();
  const fb = $('ghSetupFeedback');
  if (!repoUrl) {
    if (fromSetup && fb) {
      fb.classList.remove('hidden');
      fb.textContent = t('ghSetup.needRepo');
      $('ghSetupRepoUrl').focus();
    } else {
      showError(t('ghSetup.needRepo'));
    }
    return;
  }
  if (fromSetup) {
    setGhSetupBusy(true);
    fb.classList.remove('hidden');
    fb.textContent = t('loading.github');
  } else {
    showError('');
  }
  try {
    const data = await apiPost('/api/discover/github-repo', {
      repoUrl,
      useGhCli: true,
      localProjects: state.localProjects
    });
    const repo = (data.githubRepos || [])[0];
    if (repo) {
      const rest = state.githubRepos.filter((r) => r.fullName !== repo.fullName);
      state.githubRepos = [repo, ...rest];
      state.selectedGithubRepos.add(repo.fullName);
      state.githubSummary = {
        totalGithub: state.githubRepos.length,
        publicCount: state.githubRepos.filter((r) => r.visibility === 'public').length,
        privateCount: state.githubRepos.filter((r) => r.visibility === 'private').length,
        archivedCount: state.githubRepos.filter((r) => r.archived).length,
        syncedCount: state.githubRepos.filter((r) => r.syncState === 'synced').length,
        dirtyLocalCount: state.githubRepos.filter((r) => r.syncState === 'dirty_local').length,
        githubOnlyCount: state.githubRepos.filter((r) => !r.syncState || r.syncState === 'github_only').length
      };
    }
    if (fromSetup) {
      $('ghSetupRepoUrl').value = '';
      state.githubSetupDone = true;
      fb.classList.add('hidden');
      persistTabNavState();
      renderStage();
    } else {
      $('ghQuickRepoUrl').value = '';
    }
    state.restoredFromCache = false;
    renderGithubList();
    renderSelectedCount();
    renderPortfolioBoard();
    persistDiscoveryState();
    await updatePackPreview();
  } catch (err) {
    const msg = localizeErrorMessage(err.message);
    if (fromSetup && fb) {
      fb.classList.remove('hidden');
      fb.textContent = msg;
    } else {
      showError(msg);
    }
  } finally {
    if (fromSetup) setGhSetupBusy(false);
  }
}

function applyLensAnalysisResult(lens, data) {
  if (data.sessionId) state.sessionId = data.sessionId;
  state.activeLens = lens;
  state.lastWarningAnalysis = data.analysis;
  state.lastTelemetry = data.telemetry;
  if (data.timings !== undefined) state.lastTimings = data.timings;
  if (data.packStats) state.lastPackStats = data.packStats;

  const analysis = data.analysis || {};
  if (lens === 'catalog') {
    state.portfolioSessionId = data.sessionId || state.portfolioSessionId;
    state.portfolioTelemetry = data.telemetry || null;
    state.portfolioTimings = data.timings ?? state.portfolioTimings;
    state.portfolioPackStats = data.packStats || state.portfolioPackStats;
    state.portfolioAnalysis = analysis;
    state.mapGraph = analysis.graph || null;
    state.mapLabel = { key: 'map.portfolio', vars: {} };
    state.selectedNodeId = null;
    state.statusFilter = 'all';
    mainTabs.selectByPane('tab-board');
  } else if (lens === 'templates') {
    state.portfolioSessionId = data.sessionId || state.portfolioSessionId;
    state.portfolioTelemetry = data.telemetry || null;
    state.portfolioTimings = data.timings ?? state.portfolioTimings;
    state.portfolioPackStats = data.packStats || state.portfolioPackStats;
    state.portfolioAnalysis = {
      ...(state.portfolioAnalysis || {}),
      ...analysis,
      projects: state.portfolioAnalysis?.projects || [],
      portfolioScore: state.portfolioAnalysis?.portfolioScore ?? analysis.portfolioScore
    };
    mainTabs.selectByPane('tab-templates');
  } else {
    state.xrayScopeKind = 'portfolio_lens';
    state.xrayProjectPath = '';
    state.xrayProjectName = t(`lens.${lens}`);
    state.xraySessionId = data.sessionId || state.portfolioSessionId || state.sessionId;
    state.xrayTelemetry = data.telemetry || null;
    state.xrayTimings = data.timings ?? null;
    state.xrayPackStats = data.packStats || state.portfolioPackStats || null;
    state.xrayAnalysis = analysis;
    if (safeArr(analysis.crossRepoPatterns).length || safeArr(analysis.duplicateGroups).length) {
      state.portfolioAnalysis = {
        ...(state.portfolioAnalysis || { lens, summary: analysis.summary || '', projects: [] }),
        crossRepoPatterns: safeArr(analysis.crossRepoPatterns).length
          ? analysis.crossRepoPatterns
          : safeArr(state.portfolioAnalysis?.crossRepoPatterns),
        duplicateGroups: safeArr(analysis.duplicateGroups).length
          ? analysis.duplicateGroups
          : safeArr(state.portfolioAnalysis?.duplicateGroups)
      };
    }
    state.severityFilter = 'all';
    mainTabs.selectByPane('tab-findings');
  }

  renderGauge();
  renderWarnings();
  renderTelemetry();
  renderExportBar();
  renderSnapGate();
  renderPortfolioBoard();
  renderCrossRepo();
  renderArchitectureMap();
  renderFindings();
  renderTemplatesTab();
  renderChatEmpty();
  persistTabResults();
  focusResults();
}

function mergeBatchResults(batchOutputs, lens, totalBatchedProjects = 0) {
  const valid = batchOutputs.filter(Boolean);
  if (valid.length === 1) return valid[0];
  const nodeMap = new Map();
  const edgeMap = new Map();
  for (const out of valid) {
    for (const node of out.graph?.nodes || []) {
      if (node?.id && !nodeMap.has(node.id)) nodeMap.set(node.id, node);
    }
    for (const edge of out.graph?.edges || []) {
      const ek = `${edge?.from || ''}|${edge?.to || ''}|${edge?.kind || edge?.type || ''}`;
      if (edge?.from && edge?.to && !edgeMap.has(ek)) edgeMap.set(ek, edge);
    }
  }
  const toScore = (v) => (v === null || v === undefined || v === '' ? NaN : Number(v));
  const portScores = valid.map((a) => toScore(a.portfolioScore ?? a.healthScore)).filter(Number.isFinite);
  const healthScores = valid.map((a) => toScore(a.healthScore ?? a.portfolioScore)).filter(Number.isFinite);
  const avgPortfolioScore = portScores.length
    ? Math.round(portScores.reduce((acc, s) => acc + s, 0) / portScores.length)
    : null;
  const avgHealthScore = healthScores.length
    ? Math.round(healthScores.reduce((acc, s) => acc + s, 0) / healthScores.length)
    : null;
  const countedProjects = valid.reduce((acc, a) => acc + (a.projects?.length || 0), 0) || totalBatchedProjects;

  const merged = {
    lens,
    summary: t('batch.mergedSummary', {
      batches: fmt(valid.length),
      projects: fmt(countedProjects)
    }),
    portfolioScore: avgPortfolioScore,
    healthScore: avgHealthScore,
    projects: valid.flatMap((a) => a.projects || []),
    reusableSystems: valid.flatMap((a) => a.reusableSystems || []),
    crossRepoPatterns: valid.flatMap((a) => a.crossRepoPatterns || []),
    duplicateGroups: valid.flatMap((a) => a.duplicateGroups || []),
    findings: valid.flatMap((a) => a.findings || []),
    shipChecklist: Array.from(new Set(valid.flatMap((a) => a.shipChecklist || []))),
    graph: {
      nodes: Array.from(nodeMap.values()),
      edges: Array.from(edgeMap.values())
    }
  };
  return merged;
}

function mergeBatchTelemetry(list) {
  const valid = (list || []).filter(Boolean);
  if (valid.length === 0) return null;
  if (valid.length === 1) return valid[0];
  const last = valid[valid.length - 1];
  const sumNum = (fn) => valid.reduce((acc, item) => acc + (Number(fn(item)) || 0), 0);
  const costUsd = Number(sumNum((x) => x.costUsd).toFixed(6));
  const sonnetEquivalentUsd = Number(sumNum((x) => x.sonnetEquivalentUsd).toFixed(6));
  return {
    model: last.model,
    promptTokens: sumNum((x) => x.promptTokens),
    cachedTokens: sumNum((x) => x.cachedTokens),
    completionTokens: sumNum((x) => x.completionTokens),
    durationMs: sumNum((x) => x.durationMs),
    costUsd,
    sonnetEquivalentUsd,
    savingsMultiplier: costUsd > 0 ? Number((sonnetEquivalentUsd / costUsd).toFixed(1)) : (last.savingsMultiplier || 0)
  };
}

function mergeBatchPackStats(list) {
  const valid = (list || []).filter(Boolean);
  if (valid.length === 0) return null;
  if (valid.length === 1) return valid[0];
  const sumNum = (fn) => valid.reduce((acc, item) => acc + (Number(fn(item)) || 0), 0);
  const estimatedTokens = sumNum((x) => x.estimatedTokens);
  return {
    totalFiles: sumNum((x) => x.totalFiles),
    totalChars: sumNum((x) => x.totalChars),
    estimatedTokens,
    maxContextTokens: SAVANT_MAX_TOKENS,
    pctOfWindow: Number(((estimatedTokens / SAVANT_MAX_TOKENS) * 100).toFixed(2)),
    perProjectStats: valid.flatMap((x) => x.perProjectStats || []),
    redactedFilesCount: sumNum((x) => x.redactedFilesCount),
    redactedPatternsCount: sumNum((x) => x.redactedPatternsCount),
    truncatedFilesCount: sumNum((x) => x.truncatedFilesCount),
    skippedLargeFilesCount: sumNum((x) => x.skippedLargeFilesCount),
    unclonedGithubCount: 0
  };
}

function mergeBatchTimings(list) {
  const valid = (list || []).filter(Boolean);
  if (valid.length === 0) return null;
  if (valid.length === 1) return valid[0];
  const sum = (k) => valid.reduce((acc, item) => acc + (Number(item[k]) || 0), 0);
  return {
    cloneMs: sum('cloneMs'),
    packMs: sum('packMs'),
    savantMs: sum('savantMs'),
    totalMs: sum('totalMs')
  };
}

function ensureSubqKeyOrPrompt() {
  if (state.health?.hasSubqKey) return true;
  showErrorKey('gate.demoModeHint', {}, { tone: 'info' });
  openSettings({ noticeKey: 'gate.demoModeHint' });
  return false;
}

async function runSnapLaunchGate() {
  if (state.loading) return;
  showError('');
  if (!ensureSubqKeyOrPrompt()) return;
  const isGithub = state.sourceMode === 'github';
  const projectPaths = isGithub ? [] : Array.from(state.selectedLocalPaths);
  const githubRepos = isGithub ? Array.from(state.selectedGithubRepos) : [];
  if (projectPaths.length === 0 && githubRepos.length === 0) {
    showError(t('err.selectOne'));
    return;
  }

  const ac = new AbortController();
  try {
    setLoading(true, t('snap.running'), ac, { progressPct: 35 });
    const data = await apiPost(
      '/api/snap-gate',
      { projectPaths, githubRepos },
      { signal: ac.signal }
    );
    state.snapGateCollapsed = false;
    try {
      localStorage.setItem(SNAP_COLLAPSED_KEY, '0');
    } catch {
      /* ignore storage error */
    }
    state.snapGate = {
      model: data.model || 'subq-snap-1.3',
      results: Array.isArray(data.results) ? data.results : [],
      summary: data.summary || {}
    };
    renderSnapGate();
    renderExportBar();
    persistTabResults();
    mainTabs.selectByPane('tab-board');
    focusResults();
  } catch (err) {
    showError(err.name === 'AbortError' ? t('err.cancelled') : err.message);
  } finally {
    setLoading(false);
  }
}

async function runPortfolioBrain({
  overrideProjectPaths = null,
  overrideGithubRepos = null,
  overrideLens = null,
  keepBatchPanel = false
} = {}) {
  if (state.loading) return;
  showError('');
  if (!ensureSubqKeyOrPrompt()) return;
  const isGithub = state.sourceMode === 'github';
  const projectPaths = isGithub ? [] : (overrideProjectPaths || Array.from(state.selectedLocalPaths));
  const githubRepos = isGithub ? (overrideGithubRepos ?? Array.from(state.selectedGithubRepos)) : [];
  const lens = overrideLens || $('lensSelect')?.value || 'catalog';
  if (projectPaths.length === 0 && githubRepos.length === 0) {
    showError(t('err.selectOne'));
    return;
  }

  // Zero-friction auto-split: compute live token total from currently selected projects
  const livePack = computeInstantPackStats();
  const selKey = getSelectionKey();
  const hasExactPreview = Boolean(
    state.previewPackStats && !state.previewPackStats._instant && state.previewPackStats._selectionKey === selKey
  );
  const estTokens = hasExactPreview
    ? state.previewPackStats.estimatedTokens
    : (livePack?.estimatedTokens || state.lastPackStats?.estimatedTokens || 0);
  const hasExplicitOverride = isGithub ? Boolean(overrideGithubRepos) : Boolean(overrideProjectPaths);
  const activeCount = isGithub ? githubRepos.length : projectPaths.length;
  if (!hasExplicitOverride && estTokens > BATCH_BUDGET_TOKENS && activeCount > 1) {
    autoSplitSelection();
    if ((state.batchPlan?.batches?.length || 0) > 1) {
      return runAllBatchesSequentially({ overrideLens: lens });
    }
  } else if (!keepBatchPanel) {
    state.batchPlan = null;
    renderBatchBannerAndPlan();
  }

  const ac = new AbortController();
  try {
    setLoading(true, t('loading.default'), ac, { progressPct: 10 });
    const data = await apiPostStream(
      '/api/analyze/portfolio',
      {
        projectPaths,
        githubRepos,
        maxTokens: BATCH_BUDGET_TOKENS,
        lens,
        language: currentLocale(),
        reasoningEffort: $('effortSelect').value
      },
      {
        signal: ac.signal,
        onStage: (evt) => applyStreamStageToUi(evt, ac)
      }
    );
    state.multiBatchCount = 0;
    state.chatHistory = [];
    applyLensAnalysisResult(data.lens || lens, data);
  } catch (err) {
    showError(err.name === 'AbortError' ? t('err.cancelled') : err.message);
  } finally {
    setLoading(false);
  }
}

async function runAllBatchesSequentially({ overrideLens = null } = {}) {
  if (state.loading) return;
  showError('');
  if (!ensureSubqKeyOrPrompt()) return;
  if (!state.batchPlan?.batches?.length) autoSplitSelection();
  const batches = state.batchPlan?.batches || [];
  if (batches.length === 0) return;

  const lens = overrideLens || $('lensSelect')?.value || 'catalog';
  const isGithub = state.sourceMode === 'github';
  const ac = new AbortController();
  const outputs = [];
  const telemetries = [];
  const timingsList = [];
  const packStatsList = [];
  const batchSessionIds = [];
  let completedProjects = 0;
  let lastData = null;
  let failedCount = 0;
  let wasCancelled = false;

  let currentBatch = 1;
  try {
    for (let i = 0; i < batches.length; i += 1) {
      currentBatch = i + 1;
      const batchLabel = t('batch.running', { current: fmt(currentBatch), total: fmt(batches.length) });
      setLoading(true, batchLabel, ac, { keepTimer: i > 0, progressPct: 10 });
      const data = await apiPostStream(
        '/api/analyze/portfolio',
        {
          projectPaths: isGithub ? [] : batches[i].projects.map((p) => p.path),
          githubRepos: isGithub ? batches[i].projects.map((p) => p.fullName || p.name) : [],
          maxTokens: BATCH_BUDGET_TOKENS,
          lens,
          language: currentLocale(),
          reasoningEffort: $('effortSelect').value
        },
        {
          signal: ac.signal,
          onStage: (evt) => applyStreamStageToUi(evt, ac, batchLabel)
        }
      );
      if (data.analysis) outputs.push(data.analysis);
      if (data.telemetry) telemetries.push(data.telemetry);
      if (data.timings) timingsList.push(data.timings);
      if (data.packStats) packStatsList.push(data.packStats);
      if (data.sessionId) batchSessionIds.push(data.sessionId);
      completedProjects += batches[i].projects.length;
      lastData = data;
    }
  } catch (err) {
    failedCount += 1;
    if (err.name === 'AbortError') {
      wasCancelled = true;
      if (outputs.length === 0) showError(t('err.cancelled'));
    } else {
      const localized = localizeErrorMessage(err.message);
      showError(batches.length > 1 ? `[${currentBatch}/${batches.length}] ${localized}` : localized);
    }
  }

  if (outputs.length > 0 && lastData) {
    let merged = mergeBatchResults(outputs, lens, completedProjects);
    if (outputs.length > 1 && failedCount === 0) {
      try {
        setLoading(true, t('loading.default'), ac, { keepTimer: true, progressPct: 92 });
        const batchDigests = outputs.map((out, idx) => ({
          batchIndex: idx + 1,
          summary: String(out.summary || '').slice(0, 800),
          portfolioScore: out.portfolioScore ?? out.healthScore ?? null,
          projects: (out.projects || []).map((p) => ({
            name: p.name,
            path: p.path,
            projectType: p.projectType,
            status: p.status,
            concept: String(p.concept || '').slice(0, 200),
            onlineServices: p.onlineServices || [],
            blockers: (p.blockers || []).slice(0, 4)
          })),
          findings: (out.findings || []).slice(0, 15).map((f) => ({
            severity: f.severity,
            project: f.project,
            title: f.title,
            file: f.file
          })),
          crossRepoPatterns: (out.crossRepoPatterns || []).slice(0, 10)
        }));
        const synthRes = await apiPost(
          '/api/analyze/synthesize-batches',
          {
            batchDigests,
            lens,
            language: currentLocale(),
            reasoningEffort: $('effortSelect').value
          },
          { signal: ac.signal }
        );
        const s = synthRes?.synthesis;
        if (s && !s.parseWarning) {
          if (s.summary) merged.summary = s.summary;
          if (Number.isFinite(Number(s.portfolioScore))) merged.portfolioScore = Math.round(Number(s.portfolioScore));
          if (Array.isArray(s.crossRepoPatterns) && s.crossRepoPatterns.length) {
            merged.crossRepoPatterns = [...s.crossRepoPatterns, ...(merged.crossRepoPatterns || [])];
          }
          if (Array.isArray(s.duplicateGroups) && s.duplicateGroups.length) {
            merged.duplicateGroups = [...s.duplicateGroups, ...(merged.duplicateGroups || [])];
          }
          if (Array.isArray(s.findings) && s.findings.length) {
            merged.findings = [...s.findings, ...(merged.findings || [])];
          }
        }
        if (synthRes?.telemetry) telemetries.push(synthRes.telemetry);
      } catch {
        /* keep deterministic merge fallback if synthesis pass fails */
      }
    }
    setLoading(false);
    if (wasCancelled) {
      showError('');
      merged.cancelledPartialWarning = true;
    } else if (failedCount > 0) {
      merged.partialBatchWarning = true;
    }
    const mergedTelemetry = mergeBatchTelemetry(telemetries);
    const mergedTimings = mergeBatchTimings(timingsList);
    const mergedPackStats = mergeBatchPackStats(packStatsList);
    state.multiBatchCount = outputs.length;
    state.batchSessionIds = batchSessionIds;
    state.chatHistory = [];
    applyLensAnalysisResult(lens, {
      sessionId: lastData.sessionId,
      lens,
      analysis: merged,
      telemetry: mergedTelemetry,
      timings: mergedTimings,
      packStats: mergedPackStats
    });
    if (failedCount === 0) {
      apiPost('/api/reports/save-merged-portfolio', {
        sessionId: lastData.sessionId,
        lens,
        multiBatch: true,
        analysis: merged,
        telemetry: mergedTelemetry,
        timings: mergedTimings,
        packStats: mergedPackStats
      }).catch(() => {});
    }
  } else {
    setLoading(false);
  }
}

async function runCachedLensAnalysis(lens) {
  if (state.loading) return;
  showError('');
  const targetSessionId = state.portfolioSessionId || state.sessionId;
  if (!targetSessionId) {
    showError(t('err.runFirst'));
    return;
  }
  const ac = new AbortController();
  try {
    setLoading(true, t('loading.chat'), ac);
    const data = await apiPost(
      '/api/analyze/lens',
      {
        sessionId: targetSessionId,
        lens,
        language: currentLocale(),
        reasoningEffort: $('effortSelect').value
      },
      { signal: ac.signal }
    );
    applyLensAnalysisResult(data.lens || lens, data);
  } catch (err) {
    showError(err.name === 'AbortError' ? t('err.cancelled') : err.message);
  } finally {
    setLoading(false);
  }
}

async function runSingleXray(explicitPath = '', explicitGithub = '', { includeSubdirs = null } = {}) {
  if (state.loading) return;
  showError('');
  if (!ensureSubqKeyOrPrompt()) return;
  const isGithub = state.sourceMode === 'github';
  const projectPath = explicitPath || (!isGithub && !explicitGithub ? Array.from(state.selectedLocalPaths)[0] || '' : '');
  const githubRepo = explicitGithub || (isGithub && !projectPath ? Array.from(state.selectedGithubRepos)[0] || '' : '');
  if (!projectPath && !githubRepo) {
    showError(t('err.selectRepo'));
    return;
  }
  const ac = new AbortController();
  try {
    setLoading(true, t('loading.xray'), ac, { progressPct: 10 });
    const data = await apiPostStream(
      '/api/analyze/repo',
      {
        projectPath,
        githubRepo,
        includeSubdirs: Array.isArray(includeSubdirs) && includeSubdirs.length > 0 ? includeSubdirs : undefined,
        language: currentLocale(),
        reasoningEffort: $('effortSelect').value
      },
      {
        signal: ac.signal,
        onStage: (evt) => applyStreamStageToUi(evt, ac)
      }
    );
    state.sessionId = data.sessionId;
    state.xraySessionId = data.sessionId;
    state.multiBatchCount = 0;
    state.xrayScopeKind = 'single';
    state.xrayAnalysis = data.analysis;
    state.lastWarningAnalysis = data.analysis;
    state.xrayProjectName = data.project?.name || githubRepo || 'Repository';
    state.xrayProjectPath = data.project?.path || projectPath || '';
    state.xrayTelemetry = data.telemetry;
    state.xrayTimings = data.timings || null;
    state.xrayPackStats = data.packStats;
    state.lastTelemetry = data.telemetry;
    state.lastTimings = data.timings || null;
    state.chatHistory = [];
    state.mapGraph = data.analysis.architecture;
    state.mapLabel = { key: 'map.repo', vars: { name: state.xrayProjectName } };
    state.selectedNodeId = null;
    state.severityFilter = 'all';
    rememberXrayResult({
      sessionId: data.sessionId || null,
      project: data.project || { name: state.xrayProjectName, path: state.xrayProjectPath },
      packStats: data.packStats || null,
      analysis: data.analysis,
      telemetry: data.telemetry || null,
      timings: data.timings || null,
      savedAt: data.savedAt || new Date().toISOString()
    });
    renderGauge();
    renderWarnings();
    renderTelemetry();
    renderExportBar();
    renderSnapGate();
    renderPortfolioBoard();
    renderFindings();
    renderArchitectureMap();
    renderChatEmpty();
    persistTabResults();
    mainTabs.selectByPane('tab-findings');
    focusResults();
  } catch (err) {
    showError(err.name === 'AbortError' ? t('err.cancelled') : err.message);
  } finally {
    setLoading(false);
  }
}

async function submitChat(e) {
  e.preventDefault();
  if (state.loading) return;
  showError('');
  if (!ensureSubqKeyOrPrompt()) return;
  const question = $('chatInput').value.trim();
  if (!question) return;
  if (!state.sessionId) {
    showError(t('err.runFirst'));
    return;
  }
  const box = $('chatMessages');
  const hadEmpty = state.chatHistory.length === 0;
  if (hadEmpty) box.innerHTML = '';
  const userBubble = document.createElement('div');
  userBubble.className = 'chat-bubble user';
  userBubble.textContent = question;
  box.appendChild(userBubble);
  $('chatInput').value = '';
  box.scrollTop = box.scrollHeight;

  const ac = new AbortController();
  try {
    setLoading(true, t('loading.chat'), ac);
    const data = await apiPost(
      '/api/chat',
      {
        sessionId: state.sessionId,
        question,
        history: state.chatHistory.map(({ role, content }) => ({ role, content })),
        language: currentLocale(),
        reasoningEffort: $('effortSelect').value
      },
      { signal: ac.signal }
    );
    state.chatHistory.push(
      { role: 'user', content: question },
      { role: 'assistant', content: data.answer, telemetry: data.telemetry || null }
    );
    const bot = document.createElement('div');
    bot.className = 'chat-bubble assistant';
    const body = document.createElement('div');
    body.textContent = data.answer;
    const pill = document.createElement('span');
    pill.className = 'cache-hit-pill';
    pill.textContent = t('chat.cacheHit', { n: fmt(data.telemetry?.cachedTokens ?? 0), cost: data.telemetry?.costUsd ?? 0 });
    bot.append(body, pill);
    box.appendChild(bot);
    box.scrollTop = box.scrollHeight;
    persistTabResults();
  } catch (err) {
    userBubble.remove();
    if (hadEmpty) renderChatEmpty();
    showError(err.name === 'AbortError' ? t('err.cancelled') : err.message);
  } finally {
    setLoading(false);
  }
}

function setBackgroundInert(on) {
  const shell = document.querySelector('.app-shell');
  if (!shell) return;
  shell.inert = Boolean(on);
  if (on) shell.setAttribute('aria-hidden', 'true');
  else shell.removeAttribute('aria-hidden');
}

function wireBackdropClose(modalEl, closeFn) {
  if (!modalEl) return;
  let downOnBackdrop = false;
  modalEl.addEventListener('mousedown', (e) => {
    downOnBackdrop = e.target === modalEl;
  });
  modalEl.addEventListener('click', (e) => {
    if (downOnBackdrop && e.target === modalEl) closeFn();
    downOnBackdrop = false;
  });
}

/* ---------- Folder breakdown / split dialog ---------- */
let breakdownState = null;

function closeBreakdownModal() {
  closeHelpPopover();
  $('breakdownModal').hidden = true;
  setBackgroundInert(false);
  lastFocus?.focus?.();
}

/* ---------- Patch Preview & Read-Only Dry-Run Modal ---------- */
let patchState = null;

function renderDiffViewer(patchText) {
  const viewer = $('patchDiffView');
  if (!viewer) return;
  viewer.innerHTML = '';
  const lines = String(patchText || '').replace(/\r\n/g, '\n').split('\n');
  for (const line of lines) {
    const div = document.createElement('div');
    div.className = 'diff-line';
    if (line.startsWith('diff --git ') || line.startsWith('--- ') || line.startsWith('+++ ') || line.startsWith('index ')) {
      div.classList.add('diff-meta');
    } else if (line.startsWith('@@')) {
      div.classList.add('diff-hunk');
    } else if (line.startsWith('+')) {
      div.classList.add('diff-add');
    } else if (line.startsWith('-')) {
      div.classList.add('diff-del');
    }
    div.textContent = line || ' ';
    viewer.appendChild(div);
  }
}

function closePatchModal() {
  closeHelpPopover();
  $('patchModal').hidden = true;
  setBackgroundInert(false);
  lastFocus?.focus?.();
}

function openPatchModal(data) {
  lastFocus = document.activeElement;
  patchState = {
    mode: data.mode || 'fix',
    title: data.title || 'Patch',
    summary: data.summary || '',
    targetProject: data.targetProject || '',
    targetLocalPath: data.targetLocalPath || '',
    filename: data.filename || 'repoatlas.patch',
    filesAffected: Array.isArray(data.filesAffected) ? data.filesAffected : [],
    notes: Array.isArray(data.notes) ? data.notes : [],
    patch: data.patch || '',
    patchValid: Boolean(data.patchValid),
    patchErrors: Array.isArray(data.patchErrors) ? data.patchErrors : [],
    applyCommand: data.applyCommand || `git apply ${data.filename || 'repoatlas.patch'}`,
    canDryRun: Boolean(data.canDryRun && data.targetLocalPath && data.patch),
    telemetry: data.telemetry || null
  };

  $('patchModalTitle').textContent =
    patchState.mode === 'transplant'
      ? t('patch.modalTitleTransplant', { name: data.sourceProject || 'module', target: patchState.targetProject || 'repo' })
      : t('patch.modalTitleFix', { title: patchState.title });

  const tel = $('patchTelemetryBar');
  if (patchState.telemetry) {
    const tm = patchState.telemetry;
    tel.classList.remove('hidden');
    tel.textContent = t('patch.telemetry', {
      model: tm.model || 'subq-savant-1.4',
      cached: fmt(tm.cachedTokens ?? 0),
      prompt: fmt(tm.promptTokens ?? 0),
      output: fmt(tm.completionTokens ?? 0),
      cost: tm.costUsd ?? 0,
      x: fmt(tm.savingsMultiplier ?? 0)
    });
  } else {
    tel.classList.add('hidden');
  }

  $('patchSummaryText').textContent = patchState.summary || '';
  const filesRow = $('patchFilesRow');
  filesRow.innerHTML = '';
  for (const fp of patchState.filesAffected) {
    const sp = document.createElement('span');
    sp.className = 'badge badge-mono';
    sp.setAttribute('dir', 'ltr');
    sp.textContent = fp;
    filesRow.appendChild(sp);
  }

  renderDiffViewer(patchState.patch);

  const notesList = $('patchNotesList');
  if (patchState.notes.length > 0) {
    notesList.classList.remove('hidden');
    notesList.innerHTML = patchState.notes.map((n) => `<li>${esc(n)}</li>`).join('');
  } else {
    notesList.classList.add('hidden');
    notesList.innerHTML = '';
  }

  const drBox = $('patchDryRunStatus');
  drBox.className = 'modal-feedback';
  if (!patchState.patchValid && patchState.patchErrors.length > 0) {
    drBox.classList.add('dryrun-fail');
    drBox.textContent = t('patch.invalidDiff', { err: patchState.patchErrors.join('; ') });
  } else {
    drBox.classList.add('hidden');
    drBox.textContent = '';
  }

  $('btnDryRunPatch').classList.toggle('hidden', !patchState.canDryRun);
  $('btnDryRunPatch').disabled = !patchState.canDryRun;
  $('btnDownloadPatch').disabled = !patchState.patch;
  $('btnCopyGitApply').disabled = !patchState.patch;

  $('patchModal').hidden = false;
  setBackgroundInert(true);
  ($('patchDiffView') || $('btnClosePatch'))?.focus();
}

function downloadCurrentPatch() {
  if (!patchState?.patch) return;
  const blob = new Blob([patchState.patch], { type: 'text/x-diff;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = patchState.filename || 'repoatlas.patch';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function copyCurrentGitApply() {
  if (!patchState?.applyCommand) return;
  const btn = $('btnCopyGitApply');
  try {
    await navigator.clipboard.writeText(patchState.applyCommand);
    const prev = btn.textContent;
    btn.textContent = t('patch.copiedApply');
    setTimeout(() => {
      btn.textContent = prev;
    }, 1800);
  } catch {
    showErrorKey('err.clipboardFailed');
  }
}

async function runPatchDryRunCheck() {
  if (!patchState?.patch || !patchState.targetLocalPath) return;
  const btn = $('btnDryRunPatch');
  const box = $('patchDryRunStatus');
  btn.disabled = true;
  box.className = 'modal-feedback';
  box.textContent = t('patch.dryRunRunning');
  try {
    const res = await apiPost('/api/patch/check', {
      targetPath: patchState.targetLocalPath,
      patch: patchState.patch,
      filename: patchState.filename
    });
    if (res.clean) {
      patchState.applyCommand = res.applyCommand || patchState.applyCommand;
      box.className = 'modal-feedback dryrun-pass';
      box.textContent = res.usedRecount
        ? t('patch.dryRunPassRecount', { n: fmt(res.filesChecked?.length || 1) })
        : t('patch.dryRunPass', { n: fmt(res.filesChecked?.length || 1) });
    } else {
      box.className = 'modal-feedback dryrun-fail';
      box.textContent = t('patch.dryRunFail', { err: res.stderr || 'Unknown conflict' });
    }
  } catch (err) {
    box.className = 'modal-feedback dryrun-fail';
    box.textContent = t('patch.dryRunFail', { err: err.message });
  } finally {
    btn.disabled = false;
  }
}

async function generatePatchAction({
  mode = 'fix',
  finding = null,
  system = null,
  sourceProject = '',
  targetProject = '',
  targetPath = ''
} = {}) {
  if (state.loading) return;
  showError('');
  if (!ensureSubqKeyOrPrompt()) return;
  const targetSessionId =
    mode === 'fix' && state.xrayScopeKind === 'single'
      ? (state.xraySessionId || state.sessionId)
      : (state.portfolioSessionId || state.sessionId || state.xraySessionId);
  if (!targetSessionId) {
    showError(t('err.runFirst'));
    return;
  }
  const ac = new AbortController();
  try {
    setLoading(true, t('patch.generating'), ac);
    const data = await apiPost(
      '/api/generate-patch',
      {
        sessionId: targetSessionId,
        mode,
        finding,
        system,
        sourceProject,
        targetProject,
        targetPath,
        language: currentLocale(),
        reasoningEffort: $('effortSelect').value
      },
      { signal: ac.signal }
    );
    openPatchModal({ ...data, sourceProject: sourceProject || system?.sourceProject || '' });
  } catch (err) {
    showError(err.name === 'AbortError' ? t('err.cancelled') : localizeErrorMessage(err.message));
  } finally {
    setLoading(false);
  }
}

function updateBreakdownRunLabel() {
  if (!breakdownState) return;
  let tok = 0;
  for (const f of breakdownState.folders) {
    if (breakdownState.selected.has(f.name)) tok += f.tokens;
  }
  const btn = $('btnRunBreakdownSlice');
  btn.disabled = breakdownState.selected.size === 0 || state.loading;
  btn.textContent = t('split.runSelected', { tokens: fmt(tok) });
}

function renderBreakdownModal() {
  if (!breakdownState) return;
  $('breakdownTitle').textContent = t('split.title', { name: breakdownState.name });
  const list = $('breakdownList');
  list.innerHTML = '';
  for (const f of breakdownState.folders) {
    const row = document.createElement('label');
    row.className = 'breakdown-row';
    row.innerHTML = `
      <span class="breakdown-row-left">
        <input type="checkbox" ${breakdownState.selected.has(f.name) ? 'checked' : ''} />
        <span dir="ltr">${esc(f.name)}</span>
      </span>
      <span class="badge badge-mono">${fmt(f.tokens)} (${fmt(f.pct)}%)</span>`;
    const cb = row.querySelector('input');
    cb.addEventListener('change', () => {
      if (cb.checked) breakdownState.selected.add(f.name);
      else breakdownState.selected.delete(f.name);
      updateBreakdownRunLabel();
    });
    list.appendChild(row);
  }

  const slicesWrap = $('breakdownSlicesWrap');
  const slicesList = $('breakdownSlicesList');
  if (breakdownState.slices?.length > 1) {
    slicesWrap.classList.remove('hidden');
    slicesList.innerHTML = '';
    for (const sl of breakdownState.slices) {
      const sRow = document.createElement('div');
      sRow.className = 'batch-item';
      sRow.innerHTML = `
        <div class="batch-item-info">
          <strong>${esc(t('split.sliceLabel', { i: fmt(sl.index), tokens: fmt(sl.totalTokens), pct: fmt(sl.pct) }))}</strong>
          <span class="hint" style="margin:0" dir="ltr">${esc(sl.folders.join(', '))}</span>
        </div>
        <button type="button" class="btn btn-secondary btn-sm">${esc(t('split.runSlice'))}</button>`;
      sRow.querySelector('button').addEventListener('click', () => {
        const targetPath = breakdownState.path;
        closeBreakdownModal();
        runSingleXray(targetPath, '', { includeSubdirs: sl.folders });
      });
      slicesList.appendChild(sRow);
    }
  } else {
    slicesWrap.classList.add('hidden');
    slicesList.innerHTML = '';
  }

  updateBreakdownRunLabel();
}

async function openBreakdownModal(projectPath) {
  showError('');
  lastFocus = document.activeElement;
  try {
    const data = await apiPost('/api/project/breakdown', { path: projectPath });
    breakdownState = {
      ...data,
      selected: new Set((data.folders || []).map((f) => f.name))
    };
    renderBreakdownModal();
    $('breakdownModal').hidden = false;
    setBackgroundInert(true);
    $('btnCloseBreakdown').focus();
  } catch (err) {
    showError(err.message);
  }
}

/* ---------- Settings dialog ---------- */
let lastFocus = null;
let activeHelpTrigger = null;

function renderQuickStartBanner() {
  const banner = $('quickStartBanner');
  if (!banner) return;
  let dismissed = false;
  try {
    dismissed = localStorage.getItem(GUIDE_DISMISSED_KEY) === '1';
  } catch {
    dismissed = false;
  }
  banner.classList.toggle('hidden', dismissed);
}

function positionHelpPopover(trigger) {
  const pop = $('helpPopover');
  if (!pop || !trigger) return;
  const r = trigger.getBoundingClientRect();
  const vw = window.innerWidth || document.documentElement.clientWidth || 1024;
  const vh = window.innerHeight || document.documentElement.clientHeight || 768;
  const margin = 12;
  const gap = 8;
  const pw = pop.offsetWidth || 300;
  const ph = pop.offsetHeight || 120;

  let left = document.documentElement.dir === 'rtl' ? r.left : r.right - pw;
  if (left + pw > vw - margin) left = vw - pw - margin;
  if (left < margin) left = margin;

  let top = r.bottom + gap;
  if (top + ph > vh - margin && r.top - ph - gap >= margin) {
    top = r.top - ph - gap;
  } else if (top + ph > vh - margin) {
    top = Math.max(margin, vh - ph - margin);
  }

  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
}

function renderHelpPopoverContent(helpId) {
  const titleEl = $('helpPopoverTitle');
  const bodyEl = $('helpPopoverBody');
  if (!titleEl || !bodyEl || !helpId) return;
  titleEl.textContent = t(`help.${helpId}.title`);
  bodyEl.textContent = t(`help.${helpId}.body`);
}

function closeHelpPopover({ restoreFocus = false } = {}) {
  const pop = $('helpPopover');
  const prevTrigger = activeHelpTrigger;
  if (prevTrigger) prevTrigger.setAttribute('aria-expanded', 'false');
  activeHelpTrigger = null;
  if (pop) pop.hidden = true;
  if (restoreFocus && prevTrigger && prevTrigger.isConnected && !prevTrigger.closest('[hidden]')) {
    prevTrigger.focus();
  }
}

function openHelpPopover(trigger) {
  const pop = $('helpPopover');
  const helpId = trigger?.getAttribute('data-help') || '';
  if (!pop || !helpId) return;
  if (activeHelpTrigger === trigger && !pop.hidden) {
    closeHelpPopover();
    return;
  }
  closeHelpPopover();
  activeHelpTrigger = trigger;
  trigger.setAttribute('aria-expanded', 'true');
  renderHelpPopoverContent(helpId);
  pop.hidden = false;
  positionHelpPopover(trigger);
  $('btnCloseHelpPopover')?.focus();
}

function openHelpGuide() {
  closeHelpPopover();
  lastFocus = document.activeElement;
  $('helpGuideModal').hidden = false;
  setBackgroundInert(true);
  $('btnCloseHelpGuide')?.focus();
}

function closeHelpGuide() {
  closeHelpPopover();
  $('helpGuideModal').hidden = true;
  setBackgroundInert(false);
  lastFocus?.focus?.();
}

function openSettings({ noticeKey = null } = {}) {
  lastFocus = document.activeElement;
  renderSavantBadge();
  $('settingsModal').hidden = false;
  setBackgroundInert(true);
  const fb = $('modalFeedback');
  if (noticeKey) {
    fb.textContent = t(noticeKey);
    fb.classList.remove('hidden');
  } else {
    fb.classList.add('hidden');
  }
  $('modalSubqKey').focus();
}

function closeSettings() {
  closeHelpPopover();
  $('settingsModal').hidden = true;
  setBackgroundInert(false);
  lastFocus?.focus?.();
}

function trapFocus(e) {
  const pop = $('helpPopover');
  if (pop && !pop.hidden) {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeHelpPopover({ restoreFocus: true });
      return;
    }
    if (e.key === 'Tab' && pop.contains(document.activeElement)) {
      e.preventDefault();
      $('btnCloseHelpPopover')?.focus();
      return;
    }
  }
  const activeModal = !$('breakdownModal').hidden
    ? $('breakdownModal')
    : !$('patchModal').hidden
    ? $('patchModal')
    : !$('helpGuideModal').hidden
    ? $('helpGuideModal')
    : !$('settingsModal').hidden
    ? $('settingsModal')
    : null;
  if (!activeModal) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    if (activeModal === $('breakdownModal')) closeBreakdownModal();
    else if (activeModal === $('patchModal')) closePatchModal();
    else if (activeModal === $('helpGuideModal')) closeHelpGuide();
    else closeSettings();
    return;
  }
  if (e.key !== 'Tab') return;
  const focusable = Array.from(
    activeModal.querySelectorAll('button, input, select, a[href], [tabindex]:not([tabindex="-1"])')
  ).filter((n) => !n.disabled && n.offsetParent !== null);
  if (focusable.length === 0) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (!activeModal.contains(document.activeElement)) {
    e.preventDefault();
    (e.shiftKey ? last : first).focus();
    return;
  }
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}

async function testKeyOnly(subqApiKey) {
  const fb = $('modalFeedback');
  fb.classList.remove('hidden');
  try {
    const res = await apiPost('/api/test-savant', { subqApiKey });
    fb.textContent = t('settings.connected', { model: res.model, ms: fmt(res.latencyMs) });
    return true;
  } catch (err) {
    const msg = localizeErrorMessage(err.message);
    fb.textContent = msg;
    showError(msg);
    return false;
  }
}

async function saveKeys({ subqApiKey, githubToken, persistToEnv, clearAll = false }) {
  const fb = $('modalFeedback');
  fb.classList.remove('hidden');
  const hasExisting = Boolean(state.health?.hasSubqKey || state.health?.hasGithubToken);
  if (!clearAll && subqApiKey === undefined && githubToken === undefined && !hasExisting) {
    fb.textContent = t('gate.needKey');
    return false;
  }
  try {
    const payload = { persistToEnv };
    if (clearAll) {
      payload.clearSubqKey = true;
      payload.clearGithubToken = true;
    } else {
      if (subqApiKey !== undefined) payload.subqApiKey = subqApiKey;
      if (githubToken !== undefined) payload.githubToken = githubToken;
    }
    await apiPost('/api/settings', payload);
    if (!clearAll) {
      $('modalSubqKey').value = '';
      $('modalGithubToken').value = '';
    }
    fb.textContent = clearAll ? t('settings.cleared') : t('settings.saved');
    await refreshHealth();
    closeSettings();
    return true;
  } catch (err) {
    const msg = localizeErrorMessage(err.message);
    fb.textContent = msg;
    showError(msg);
    return false;
  }
}

async function connectFromGate(e) {
  e.preventDefault();
  const key = $('gateSubqKey').value.trim();
  const fb = $('gateFeedback');
  fb.classList.remove('hidden');
  if (!key) {
    fb.textContent = t('gate.needKey');
    $('gateSubqKey').focus();
    return;
  }
  const btn = $('btnGateConnect');
  btn.disabled = true;
  fb.textContent = t('gate.testing');
  try {
    await apiPost('/api/test-savant', { subqApiKey: key });
    await apiPost('/api/settings', {
      subqApiKey: key,
      persistToEnv: $('gatePersistEnv').checked
    });
    $('gateSubqKey').value = '';
    fb.classList.add('hidden');
    await refreshHealth();
  } catch (err) {
    fb.textContent = localizeErrorMessage(err.message);
  } finally {
    btn.disabled = false;
  }
}

/* =========================================================================
   Wiring
   ========================================================================= */
function wireEvents() {
  $('langSelect').innerHTML = LOCALES.map((l) => `<option value="${l.code}" lang="${l.code}">${esc(l.native)}</option>`).join('');
  $('langSelect').addEventListener('change', (e) => setLocale(e.target.value));
  $('themeSelect').addEventListener('change', (e) => {
    try {
      localStorage.setItem(THEME_KEY, e.target.value);
    } catch {
      /* ignore */
    }
    applyTheme(e.target.value);
  });
  darkQuery.addEventListener?.('change', () => themeMode() === 'auto' && applyTheme('auto'));

  mainTabs = setupTablist($('mainTabs'), (paneId) => {
    try {
      if (paneId) localStorage.setItem(NAV_ACTIVE_TAB_KEY, paneId);
    } catch {
      /* ignore */
    }
    renderTelemetry();
    renderExportBar();
  });
  $('btnDemoAddKey')?.addEventListener('click', () => openSettings());
  window.addEventListener('beforeunload', (e) => {
    if (!isWorkInProgress()) return;
    e.preventDefault();
    e.returnValue = '';
    return '';
  });
  $('gateKeyForm').addEventListener('submit', connectFromGate);
  $('btnGateExploreDemo')?.addEventListener('click', async () => {
    state.exploreDemoMode = true;
    state.sourceMode = 'local';
    persistTabNavState();
    renderStage();
    const demo = (state.health?.suggestedRoots || []).find((r) => r.tag === 'demo');
    await discoverLocal(demo ? [demo.path] : []);
  });
  $('btnChooseLocal').addEventListener('click', () => selectSourceMode('local'));
  $('btnChooseGithub').addEventListener('click', () => selectSourceMode('github'));
  $('btnBackToSourcePicker').addEventListener('click', () => selectSourceMode(null));
  $('btnReopenGhSetup').addEventListener('click', () => {
    state.githubSetupDone = false;
    persistTabNavState();
    renderStage();
  });
  $('btnSwitchSource').addEventListener('click', () => selectSourceMode(null));
  $('btnLoadLatestReport')?.addEventListener('click', loadLatestSavedReport);

  $('btnGhFetchMyAccount').addEventListener('click', runGhSetupMyAccount);
  $('btnGhSaveTokenAndFetch').addEventListener('click', runGhSetupSaveToken);
  $('ghSetupTokenInput').addEventListener('keydown', (e) => e.key === 'Enter' && runGhSetupSaveToken());
  $('btnGhFetchPublicUser').addEventListener('click', runGhSetupPublicUser);
  $('ghSetupUsername').addEventListener('keydown', (e) => e.key === 'Enter' && runGhSetupPublicUser());
  $('btnGhFetchSingleRepo').addEventListener('click', () => runGhSetupSingleRepo($('ghSetupRepoUrl').value, { fromSetup: true }));
  $('ghSetupRepoUrl').addEventListener('keydown', (e) => e.key === 'Enter' && runGhSetupSingleRepo($('ghSetupRepoUrl').value, { fromSetup: true }));
  $('btnAddSingleRepo').addEventListener('click', () => runGhSetupSingleRepo($('ghQuickRepoUrl').value, { fromSetup: false }));
  $('ghQuickRepoUrl').addEventListener('keydown', (e) => e.key === 'Enter' && runGhSetupSingleRepo($('ghQuickRepoUrl').value, { fromSetup: false }));

  $('btnLoadDemo').addEventListener('click', () => {
    const demo = (state.health?.suggestedRoots || []).find((r) => r.tag === 'demo');
    discoverLocal(demo ? [demo.path] : []);
  });
  $('btnAutoDetect').addEventListener('click', () => discoverLocal([]));
  $('btnFullPcScan').addEventListener('click', runFullPcScan);
  $('btnStopFullScan').addEventListener('click', stopFullPcScanKeepResults);
  $('btnBrowseFolder').addEventListener('click', browseNativeFolder);
  $('btnAuditDuplicates').addEventListener('click', async () => {
    const dupPaths = activeLocalProjects()
      .filter((p) => Boolean(p.duplicateInfo))
      .map((p) => p.path);
    if (dupPaths.length === 0) return;
    state.selectedLocalPaths = new Set(dupPaths);
    state.aiFilter = 'DUPLICATES';
    renderAiFilterChips();
    renderProjectChecklist();
    persistDiscoveryState();
    await updatePackPreview();
    await runPortfolioBrain({ overrideLens: 'templates' });
  });
  $('btnScanCustom').addEventListener('click', () => {
    const v = $('customRootInput').value.trim();
    if (v) discoverLocal([v]);
    else {
      showErrorKey('err.enterPath');
      $('customRootInput')?.focus();
    }
  });
  $('customRootInput').addEventListener('change', () => persistDiscoveryState());
  $('customRootInput').addEventListener('keydown', (e) => e.key === 'Enter' && $('btnScanCustom').click());
  $('btnFetchGithub').addEventListener('click', () => fetchGithubInventory());
  $('ghUsernameInput').addEventListener('keydown', (e) => e.key === 'Enter' && fetchGithubInventory());

  $('btnSelectAll').addEventListener('click', async () => {
    state.batchPlan = null;
    if (state.sourceMode === 'github') {
      for (const r of state.githubRepos) state.selectedGithubRepos.add(r.fullName);
      renderGithubList();
      renderSelectedCount();
    } else {
      for (const p of filteredLocalProjects()) state.selectedLocalPaths.add(p.path);
      renderProjectChecklist();
    }
    renderPortfolioBoard();
    persistDiscoveryState();
    await updatePackPreview();
  });
  $('btnSelectNone').addEventListener('click', async () => {
    state.batchPlan = null;
    if (state.sourceMode === 'github') {
      state.selectedGithubRepos.clear();
      renderGithubList();
    } else {
      state.selectedLocalPaths.clear();
      renderProjectChecklist();
    }
    renderSelectedCount();
    renderPortfolioBoard();
    persistDiscoveryState();
    await updatePackPreview();
  });
  $('btnClearRescan')?.addEventListener('click', clearDiscoveryAndRescan);
  $('localSearchInput')?.addEventListener('input', (e) => {
    state.localSearch = e.target.value || '';
    renderProjectChecklist();
  });
  $('btnAiTriage')?.addEventListener('click', () => runAiTriage());
  const chkAuto = $('chkAutoTriage');
  if (chkAuto) {
    chkAuto.checked = isAutoTriageEnabled();
    chkAuto.addEventListener('change', () => {
      try {
        localStorage.setItem(AUTO_TRIAGE_KEY, chkAuto.checked ? '1' : '0');
      } catch {
        /* ignore storage error */
      }
    });
  }

  $('btnCancelRequest').addEventListener('click', () => {
    state.activeAbort?.abort();
  });

  $('btnSelectNewestOnly').addEventListener('click', selectNewestCopiesOnly);
  $('btnBatchNewestOnly').addEventListener('click', selectNewestCopiesOnly);
  $('btnAutoSplit').addEventListener('click', autoSplitSelection);
  $('btnRunAllBatches').addEventListener('click', () => runAllBatchesSequentially());

  $('btnRunPortfolio').addEventListener('click', () => runPortfolioBrain());
  $('btnRunSnapGate')?.addEventListener('click', runSnapLaunchGate);
  $('btnRunSingleXray').addEventListener('click', () => runSingleXray());
  $('btnTabRunXray')?.addEventListener('click', () => {
    const val = $('xrayProjectSelect')?.value || '';
    if (!val) return;
    runSingleXray(state.sourceMode === 'github' ? '' : val, state.sourceMode === 'github' ? val : '');
  });
  $('btnExportAgentHandoff')?.addEventListener('click', () => exportAgentHandoffMarkdown({ scope: 'auto' }));
  $('btnExportMd')?.addEventListener('click', () => exportReportMarkdown({ scope: 'auto' }));
  $('btnExportJson')?.addEventListener('click', () => exportReportJson({ scope: 'auto' }));
  $('btnSaveReportDisk')?.addEventListener('click', () => saveReportToDisk({ scope: 'auto' }));
  $('chatForm').addEventListener('submit', submitChat);

  const zoom = (delta) => {
    state.mapZoom = delta === 0 ? 1 : Math.min(2.2, Math.max(0.6, Number((state.mapZoom + delta).toFixed(1))));
    renderArchitectureMap();
  };
  $('btnZoomIn').addEventListener('click', () => zoom(0.2));
  $('btnZoomOut').addEventListener('click', () => zoom(-0.2));
  $('btnZoomReset').addEventListener('click', () => zoom(0));

  $('btnOpenHelpGuide')?.addEventListener('click', () => openHelpGuide());
  $('btnCloseHelpGuide')?.addEventListener('click', closeHelpGuide);
  $('btnCloseHelpGuideFooter')?.addEventListener('click', closeHelpGuide);
  wireBackdropClose($('helpGuideModal'), closeHelpGuide);
  $('btnQuickStartFullGuide')?.addEventListener('click', () => openHelpGuide());
  $('btnDismissQuickStart')?.addEventListener('click', () => {
    try {
      localStorage.setItem(GUIDE_DISMISSED_KEY, '1');
    } catch {
      /* ignore */
    }
    renderQuickStartBanner();
  });
  $('btnRestoreQuickStart')?.addEventListener('click', () => {
    try {
      localStorage.removeItem(GUIDE_DISMISSED_KEY);
    } catch {
      /* ignore */
    }
    renderQuickStartBanner();
    closeHelpGuide();
  });
  $('btnCloseHelpPopover')?.addEventListener('click', () => closeHelpPopover({ restoreFocus: true }));
  document.addEventListener('click', (e) => {
    const trigger = e.target.closest?.('.help-tip[data-help]');
    if (trigger) {
      e.preventDefault();
      e.stopPropagation();
      openHelpPopover(trigger);
      return;
    }
    const pop = $('helpPopover');
    if (pop && !pop.hidden && !pop.contains(e.target)) {
      closeHelpPopover();
    }
  });
  window.addEventListener('resize', () => {
    if (!$('helpPopover')?.hidden) closeHelpPopover();
  });
  window.addEventListener(
    'scroll',
    (e) => {
      const pop = $('helpPopover');
      if (!pop || pop.hidden) return;
      if (e.target && e.target !== document && pop.contains(e.target)) return;
      closeHelpPopover();
    },
    true
  );

  $('btnOpenSettings').addEventListener('click', () => openSettings());
  $('btnCloseSettings').addEventListener('click', closeSettings);
  wireBackdropClose($('settingsModal'), closeSettings);
  $('btnCloseBreakdown').addEventListener('click', closeBreakdownModal);
  $('btnCancelBreakdown').addEventListener('click', closeBreakdownModal);
  wireBackdropClose($('breakdownModal'), closeBreakdownModal);
  $('btnClosePatch')?.addEventListener('click', closePatchModal);
  $('btnCancelPatch')?.addEventListener('click', closePatchModal);
  wireBackdropClose($('patchModal'), closePatchModal);
  $('btnDownloadPatch')?.addEventListener('click', downloadCurrentPatch);
  $('btnCopyGitApply')?.addEventListener('click', copyCurrentGitApply);
  $('btnDryRunPatch')?.addEventListener('click', runPatchDryRunCheck);
  $('btnRunBreakdownSlice').addEventListener('click', () => {
    if (!breakdownState || breakdownState.selected.size === 0) return;
    const targetPath = breakdownState.path;
    const dirs = Array.from(breakdownState.selected);
    closeBreakdownModal();
    runSingleXray(targetPath, '', { includeSubdirs: dirs });
  });
  document.addEventListener('keydown', trapFocus);

  $('btnSaveSettings').addEventListener('click', () =>
    saveKeys({
      subqApiKey: $('modalSubqKey').value.trim() || undefined,
      githubToken: $('modalGithubToken').value.trim() || undefined,
      persistToEnv: $('modalPersistEnv').checked
    })
  );

  // Test button never writes to .env without explicit Save
  $('btnTestSavant').addEventListener('click', () =>
    testKeyOnly($('modalSubqKey').value.trim() || undefined)
  );

  $('btnClearSettings').addEventListener('click', async () => {
    $('modalSubqKey').value = '';
    $('modalGithubToken').value = '';
    await saveKeys({
      persistToEnv: $('modalPersistEnv').checked,
      clearAll: true
    });
  });
}

(async function init() {
  applyTheme(themeMode());
  try {
    state.snapGateCollapsed = localStorage.getItem(SNAP_COLLAPSED_KEY) === '1';
    const savedView = localStorage.getItem(BOARD_VIEW_KEY);
    state.boardViewMode = savedView === 'detailed' ? 'detailed' : 'compact';
  } catch {
    /* ignore storage error */
  }
  wireEvents();
  onLocaleChange((code) => {
    $('langSelect').value = code;
    if (state.health) renderStage();
    renderAll();
    renderTriageBanner();
    if (activeHelpTrigger && !$('helpPopover')?.hidden) {
      renderHelpPopoverContent(activeHelpTrigger.getAttribute('data-help'));
      positionHelpPopover(activeHelpTrigger);
    }
  });
  await setLocale(initialLocale());
  renderQuickStartBanner();

  const savedMode =
    localStorage.getItem(NAV_SOURCE_KEY) || sessionStorage.getItem(TAB_SOURCE_KEY) || '';
  const savedGhDone =
    (localStorage.getItem(NAV_GH_DONE_KEY) || sessionStorage.getItem(TAB_GH_DONE_KEY)) === '1';
  const restoreGhUser =
    localStorage.getItem(NAV_GH_USER_KEY) || sessionStorage.getItem(TAB_GH_USER_KEY) || '';
  const savedTab = localStorage.getItem(NAV_ACTIVE_TAB_KEY) || '';

  await refreshHealth().catch(() => {});

  // 1. Restore discovery cache (localStorage + server reports/latest-discovery.json freshness check)
  let discoveryCache = readJsonStorage(localStorage, DISCOVERY_CACHE_KEY);
  let hasDiscovery = applyDiscoveryCache(discoveryCache);
  try {
    const srv = await (await fetch('/api/discovery/cache')).json();
    if (srv?.hasCache && srv.cache) {
      const localMs = discoveryCache?.savedAt ? Date.parse(discoveryCache.savedAt) || 0 : 0;
      const srvMs = srv.cache.savedAt ? Date.parse(srv.cache.savedAt) || 0 : 0;
      if (!hasDiscovery || srvMs > localMs) {
        discoveryCache = srv.cache;
        hasDiscovery = applyDiscoveryCache(srv.cache);
        if (hasDiscovery) persistDiscoveryState({ syncServer: false });
      }
    }
  } catch {
    /* ignore */
  }

  // 2. Restore completed navigation mode (works both with SubQ API key and demo explore mode)
  const effectiveMode =
    savedMode === 'local' || savedMode === 'github'
      ? savedMode
      : discoveryCache?.sourceMode || (hasDiscovery ? 'local' : '');
  if (effectiveMode === 'local' || effectiveMode === 'github') {
    if (state.health?.hasSubqKey) {
      state.sourceMode = effectiveMode;
      state.githubSetupDone =
        effectiveMode === 'github' ? savedGhDone || Boolean(state.health?.hasGithubToken) : false;
    } else if (effectiveMode === 'local' && hasDiscovery) {
      state.exploreDemoMode = true;
      state.sourceMode = 'local';
    }
    if (state.sourceMode === 'github' && restoreGhUser) {
      $('ghUsernameInput').value = restoreGhUser;
    }
  }

  // 3. Restore completed analyses + Cached Chat history (localStorage first, server reports/latest fallback)
  const savedResults =
    readJsonStorage(localStorage, RESULTS_CACHE_KEY) ||
    readJsonStorage(sessionStorage, TAB_RESULTS_KEY);
  if (
    savedResults &&
    (!state.sourceMode || !savedResults.sourceMode || savedResults.sourceMode === state.sourceMode)
  ) {
    state.activeLens = savedResults.activeLens || 'catalog';
    state.sessionId = savedResults.sessionId || null;
    state.portfolioSessionId = savedResults.portfolioSessionId || null;
    state.xraySessionId = savedResults.xraySessionId || null;
    state.portfolioAnalysis = savedResults.portfolioAnalysis || null;
    state.snapGate = savedResults.snapGate || null;
    state.xrayAnalysis = savedResults.xrayAnalysis || null;
    state.xrayScopeKind = savedResults.xrayScopeKind || (savedResults.xrayAnalysis ? (savedResults.xrayProjectPath ? 'single' : null) : null);
    state.xrayProjectName = savedResults.xrayProjectName || '';
    state.xrayProjectPath = savedResults.xrayProjectPath || '';
    if (savedResults.xrayHistory && isValidObj(savedResults.xrayHistory)) {
      for (const rec of Object.values(savedResults.xrayHistory)) rememberXrayResult(rec);
    }
    state.multiBatchCount = Number(savedResults.multiBatchCount) || 0;
    state.lastTelemetry = savedResults.lastTelemetry || null;
    state.lastTimings = savedResults.lastTimings || null;
    state.lastPackStats = savedResults.lastPackStats || null;
    state.portfolioTelemetry = savedResults.portfolioTelemetry || null;
    state.portfolioTimings = savedResults.portfolioTimings || null;
    state.portfolioPackStats = savedResults.portfolioPackStats || null;
    state.xrayTelemetry = savedResults.xrayTelemetry || null;
    state.xrayTimings = savedResults.xrayTimings || null;
    state.xrayPackStats = savedResults.xrayPackStats || null;
    state.mapGraph = savedResults.mapGraph || null;
    state.mapLabel = savedResults.mapLabel || { key: 'map.portfolio', vars: {} };
    state.chatHistory = Array.isArray(savedResults.chatHistory) ? savedResults.chatHistory : [];
  }

  // Reconcile against server latest reports (hydrates if localStorage was cleared or tab reopened)
  try {
    const latest = await (await fetch('/api/reports/latest')).json();
    const portActive = Boolean(latest?.portfolioSessionActive ?? latest?.sessionActive);
    const xrayActive = Boolean(latest?.xraySessionActive ?? latest?.sessionActive);
    if (!portActive) state.portfolioSessionId = null;
    if (!xrayActive) state.xraySessionId = null;
    if (!latest?.sessionActive) {
      state.sessionId = null;
    }
    const btn = $('btnLoadLatestReport');
    if (btn) btn.classList.toggle('hidden', !(latest?.hasPortfolio || latest?.hasXray || latest?.hasSnapGate));
    const discScanMs = discoveryCache?.scannedAt ? Date.parse(discoveryCache.scannedAt) || 0 : 0;
    const localResultsSavedMs = savedResults?.savedAt ? Date.parse(savedResults.savedAt) || 0 : 0;
    const portSavedMs = latest?.portfolio?.savedAt ? Date.parse(latest.portfolio.savedAt) || 0 : 0;
    const xraySavedMs = latest?.xray?.savedAt ? Date.parse(latest.xray.savedAt) || 0 : 0;
    const snapSavedMs = latest?.snapGate?.savedAt ? Date.parse(latest.snapGate.savedAt) || 0 : 0;
    const portfolioIsFreshForScan = !discScanMs || !portSavedMs || portSavedMs >= discScanMs;
    const snapIsFreshForScan = !discScanMs || !snapSavedMs || snapSavedMs >= discScanMs;
    const xrayMatchesCurrentWorkspace = Boolean(
      latest?.xray?.project?.path &&
        state.localProjects.some((p) => sameLocalPath(p.path, latest.xray.project.path))
    );
    const xrayIsFreshForScan =
      !discScanMs || !xraySavedMs || xraySavedMs >= discScanMs || xrayMatchesCurrentWorkspace;
    const serverPortfolioOverridesLocal =
      !state.portfolioAnalysis ||
      Boolean(state.portfolioAnalysis?.parseWarning) ||
      (portSavedMs > localResultsSavedMs);
    const serverXrayOverridesLocal =
      !state.xrayAnalysis ||
      Boolean(state.xrayAnalysis?.parseWarning) ||
      (xraySavedMs > localResultsSavedMs);

    if (latest?.hasPortfolio && serverPortfolioOverridesLocal && portfolioIsFreshForScan) {
      const p = latest.portfolio;
      state.activeLens = p.lens || state.activeLens;
      state.portfolioSessionId = portActive ? (p.sessionId || state.portfolioSessionId) : null;
      state.sessionId = state.portfolioSessionId || state.sessionId;
      state.portfolioAnalysis = p.analysis || null;
      state.portfolioTelemetry = p.telemetry || state.portfolioTelemetry;
      state.portfolioTimings = p.timings || state.portfolioTimings;
      state.portfolioPackStats = p.packStats || state.portfolioPackStats;
      state.lastTelemetry = p.telemetry || state.lastTelemetry;
      state.lastTimings = p.timings || state.lastTimings;
      state.lastPackStats = p.packStats || state.lastPackStats;
      state.mapGraph = p.analysis?.graph || state.mapGraph;
      state.mapLabel = { key: 'map.portfolio', vars: {} };
      const nestedLensAnalysis =
        (p.lens === 'audit' || p.lens === 'launch')
          ? (isValidObj(p.analysis?.[p.lens])
              ? p.analysis[p.lens]
              : (p.analysis?.lens === p.lens ? p.analysis : null))
          : null;
      if (nestedLensAnalysis) {
        state.xrayAnalysis = nestedLensAnalysis;
        state.xrayScopeKind = 'portfolio_lens';
        state.xrayProjectName = t(`lens.${p.lens}`);
        state.xrayProjectPath = '';
        state.xraySessionId = state.portfolioSessionId;
        state.xrayTelemetry = p.telemetry || state.xrayTelemetry;
        state.xrayTimings = p.timings || state.xrayTimings;
        state.xrayPackStats = p.packStats || state.xrayPackStats;
      }
    }
    if (latest?.xrayHistory && isValidObj(latest.xrayHistory)) {
      for (const rec of Object.values(latest.xrayHistory)) rememberXrayResult(rec);
    }
    if (latest?.hasXray && latest.xray) {
      rememberXrayResult(latest.xray);
    }
    const portfolioHasNewerLensXray =
      (latest?.portfolio?.lens === 'audit' || latest?.portfolio?.lens === 'launch') &&
      portSavedMs > xraySavedMs &&
      Boolean(state.xrayAnalysis);
    if (latest?.hasXray && serverXrayOverridesLocal && xrayIsFreshForScan && !portfolioHasNewerLensXray) {
      const x = latest.xray;
      state.xrayAnalysis = x.analysis || null;
      state.xrayScopeKind = 'single';
      state.xrayProjectName = x.project?.name || state.xrayProjectName || 'Repository';
      state.xrayProjectPath = x.project?.path || '';
      state.xraySessionId = xrayActive ? (x.sessionId || state.xraySessionId) : null;
      state.xrayTelemetry = x.telemetry || state.xrayTelemetry;
      state.xrayTimings = x.timings || state.xrayTimings;
      state.xrayPackStats = x.packStats || state.xrayPackStats;
      if (!state.portfolioAnalysis || xraySavedMs >= portSavedMs) {
        state.sessionId = state.xraySessionId || state.sessionId;
        state.lastTelemetry = x.telemetry || state.lastTelemetry;
        state.lastTimings = x.timings || state.lastTimings;
        state.lastPackStats = x.packStats || state.lastPackStats;
        state.mapGraph = x.analysis?.architecture || state.mapGraph;
        state.mapLabel = { key: 'map.repo', vars: { name: state.xrayProjectName } };
      }
    }
    if (latest?.hasSnapGate && (!state.snapGate || snapSavedMs > localResultsSavedMs) && snapIsFreshForScan) {
      state.snapGate = latest.snapGate;
    }
    if (latest?.hasChat && Array.isArray(latest.chat?.messages) && state.chatHistory.length === 0) {
      state.chatHistory = latest.chat.messages;
    }
    if (state.portfolioAnalysis || state.xrayAnalysis || state.snapGate || Object.keys(state.xrayHistory || {}).length > 0 || state.chatHistory.length > 0) {
      persistTabResults();
    }
  } catch {
    /* ignore */
  }

  if (hasDiscovery && (state.selectedLocalPaths.size > 0 || state.selectedGithubRepos.size > 0)) {
    state.previewPackStats = computeInstantPackStats();
    state.lastPackStats = state.previewPackStats;
  }

  renderAll();
  renderTriageBanner();
  $('langSelect').value = currentLocale();
  if (savedTab) {
    const tabExists = mainTabs.tabs().some((el) => el.dataset.pane === savedTab);
    if (tabExists) mainTabs.selectByPane(savedTab);
  }
  if (hasDiscovery) {
    updatePackPreview();
  }

  if (
    state.health?.hasSubqKey &&
    state.sourceMode === 'github' &&
    state.githubSetupDone &&
    state.githubRepos.length === 0 &&
    (state.health?.hasGithubToken || state.health?.ghCliAvailable || restoreGhUser)
  ) {
    fetchGithubInventory({
      explicitUsername: restoreGhUser,
      useGhCli: !restoreGhUser,
      fromSetup: false
    });
  }
})();
