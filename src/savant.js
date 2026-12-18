import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { redactSecrets, isSensitiveFilename } from './packer.js';

export const SUBQ_CHAT_URL = 'https://api.subq.ai/v1/chat/completions';
export const SAVANT_MODEL = 'subq-savant-1.4';

function createAbortError() {
  const err = new Error('Request cancelled.');
  err.name = 'AbortError';
  return err;
}

/**
 * Build a SubQ Savant 1.4 request payload.
 * Strictly omits `temperature` (SubQ rejects any non-1 value with 400 unsupported_value).
 */
export function buildSavantPayload({
  messages,
  sessionId = '',
  reasoningEffort = 'low',
  maxTokens = 16384,
  stream = false,
  responseFormat = null
}) {
  const payload = {
    model: SAVANT_MODEL,
    messages,
    reasoning_effort: reasoningEffort
  };
  if (maxTokens !== null && maxTokens !== undefined && Number.isFinite(Number(maxTokens)) && Number(maxTokens) > 0) {
    payload.max_tokens = Number(maxTokens);
  }
  if (sessionId) {
    payload.prompt_cache_key = sessionId;
  }
  if (stream) {
    payload.stream = true;
    payload.stream_options = { include_usage: true };
  }
  if (responseFormat && typeof responseFormat === 'object') {
    payload.response_format = responseFormat;
  }
  return payload;
}

/**
 * Compute SubQ Savant cost & savings telemetry vs standard frontier pricing.
 * Savant pricing: $0.10 / 1M uncached input, $0.01 / 1M cached input, $0.50 / 1M output.
 * Comparison baseline (Sonnet-class): $3.00 / 1M input, $15.00 / 1M output.
 */
export function computeTelemetry(usage = {}, durationMs = 0) {
  const promptTokens = usage.prompt_tokens ?? 0;
  const cachedTokens = usage.prompt_tokens_details?.cached_tokens ?? 0;
  const uncachedPromptTokens = Math.max(0, promptTokens - cachedTokens);
  const completionTokens = usage.completion_tokens ?? 0;

  const costUsd =
    (uncachedPromptTokens / 1_000_000) * 0.1 +
    (cachedTokens / 1_000_000) * 0.01 +
    (completionTokens / 1_000_000) * 0.5;

  const sonnetEquivalentUsd =
    (promptTokens / 1_000_000) * 3.0 + (completionTokens / 1_000_000) * 15.0;

  const savingsMultiplier = costUsd > 0 ? Number((sonnetEquivalentUsd / costUsd).toFixed(1)) : 0;

  return {
    model: SAVANT_MODEL,
    promptTokens,
    cachedTokens,
    uncachedPromptTokens,
    completionTokens,
    totalTokens: usage.total_tokens ?? promptTokens + completionTokens,
    durationMs,
    costUsd: Number(costUsd.toFixed(6)),
    sonnetEquivalentUsd: Number(sonnetEquivalentUsd.toFixed(4)),
    savingsMultiplier
  };
}

/**
 * Call SubQ Savant 1.4 Chat Completions API with SSE streaming (prevents gateway/socket
 * timeouts on long multi-million-token reasoning passes), prompt caching headers, and cancellation support.
 */
export async function callSavant({
  apiKey,
  messages,
  sessionId = '',
  reasoningEffort = 'low',
  maxTokens = 16384,
  timeoutMs = 360_000,
  stream = true,
  responseFormat = null,
  onChunk = null,
  signal = null,
  endpointUrl = SUBQ_CHAT_URL
}) {
  if (!apiKey || !apiKey.trim()) {
    throw new Error('SUBQ_API_KEY is missing. Add your SubQ API key in Settings.');
  }

  const payload = buildSavantPayload({ messages, sessionId, reasoningEffort, maxTokens, stream, responseFormat });
  const bodyStr = JSON.stringify(payload);
  const headers = {
    Authorization: `Bearer ${apiKey.trim()}`,
    'Content-Type': 'application/json',
    'Content-Length': String(Buffer.byteLength(bodyStr, 'utf8')),
    Accept: 'text/event-stream, application/json'
  };
  if (sessionId) {
    headers['x-session-id'] = sessionId;
  }

  const controller = new AbortController();
  let abortReason = null;
  let abortDurationMs = 0;
  const maxCeilingMs = timeoutMs > 0
    ? (timeoutMs <= 180_000 ? timeoutMs : Math.max(timeoutMs, 900_000))
    : 0;
  const stallTimeoutMs = 180_000;
  let timer = null;
  let ceilingTimer = null;

  const armIdleTimer = (ms, reason = 'initial') => {
    if (timer) clearTimeout(timer);
    if (ms > 0) {
      timer = setTimeout(() => {
        abortReason = reason;
        abortDurationMs = ms;
        controller.abort();
      }, ms);
    }
  };
  armIdleTimer(timeoutMs, 'initial');
  if (maxCeilingMs > 0) {
    ceilingTimer = setTimeout(() => {
      abortReason = 'ceiling';
      abortDurationMs = maxCeilingMs;
      controller.abort();
    }, maxCeilingMs);
  }

  const onExternalAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      if (timer) clearTimeout(timer);
      if (ceilingTimer) clearTimeout(ceilingTimer);
      throw createAbortError();
    }
    signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const startedAt = Date.now();
  try {
    // Use native node:https instead of Node's undici-backed fetch(), which enforces a hidden
    // 300s headersTimeout/bodyTimeout that aborts multi-million-token Savant prefill passes.
    const endpoint = new URL(endpointUrl);
    const requester = endpoint.protocol === 'http:' ? http.request : https.request;
    const res = await new Promise((resolve, reject) => {
      const req = requester(
        {
          hostname: endpoint.hostname,
          port: endpoint.port || (endpoint.protocol === 'http:' ? 80 : 443),
          path: `${endpoint.pathname}${endpoint.search}`,
          method: 'POST',
          headers,
          signal: controller.signal,
          timeout: 0
        },
        resolve
      );
      req.on('socket', (sock) => {
        sock.setKeepAlive(true, 15_000);
        sock.setTimeout(0);
      });
      req.on('error', reject);
      req.write(bodyStr);
      req.end();
    });

    const statusCode = res.statusCode || 0;
    const ctype = String(res.headers['content-type'] || '').toLowerCase();

    if (statusCode < 200 || statusCode >= 300) {
      const errChunks = [];
      for await (const chunk of res) errChunks.push(chunk);
      const rawErr = Buffer.concat(errChunks).toString('utf8');
      let errMsg = rawErr.slice(0, 400);
      try {
        const parsed = JSON.parse(rawErr);
        errMsg = parsed.error?.message || parsed.message || errMsg;
      } catch {
        // keep raw text snippet
      }
      throw new Error(`SubQ Savant API error (${statusCode}): ${errMsg}`);
    }

    if (ctype.includes('text/event-stream')) {
      const decoder = new TextDecoder();
      let buf = '';
      let content = '';
      let reasoningChars = 0;
      let usage = {};
      let finishReason = null;
      let sawDone = false;
      let ttftMs = 0;
      let lastReportAt = 0;

      const processLine = (line) => {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith(':')) return;
        if (!trimmed.startsWith('data:')) return;
        const rawData = trimmed.slice(5).trim();
        if (!rawData) return;
        if (rawData === '[DONE]') {
          sawDone = true;
          return;
        }

        let chunk;
        try {
          chunk = JSON.parse(rawData);
        } catch {
          return;
        }
        if (chunk.error) {
          throw new Error(`SubQ Savant API error: ${chunk.error.message || JSON.stringify(chunk.error)}`);
        }
        if (chunk.usage) {
          usage = chunk.usage;
        }
        const c0 = chunk.choices?.[0];
        if (c0?.finish_reason) {
          finishReason = c0.finish_reason;
        }
        const delta = c0?.delta;
        if (delta) {
          if (typeof delta.content === 'string' && delta.content.length > 0) {
            if (!ttftMs) ttftMs = Date.now() - startedAt;
            content += delta.content;
            armIdleTimer(stallTimeoutMs, 'stall');
          }
          const rDelta = delta.reasoning_content || delta.reasoning;
          if (typeof rDelta === 'string' && rDelta.length > 0) {
            if (!ttftMs) ttftMs = Date.now() - startedAt;
            reasoningChars += rDelta.length;
            armIdleTimer(stallTimeoutMs, 'stall');
          }
          const now = Date.now();
          if (onChunk && ttftMs > 0 && (now - lastReportAt >= 400 || lastReportAt === 0)) {
            lastReportAt = now;
            onChunk({ contentChars: content.length, reasoningChars, ttftMs });
          }
        }
      };

      for await (const chunk of res) {
        if (chunk && chunk.length > 0) {
          armIdleTimer(stallTimeoutMs, 'stall');
        }
        buf += decoder.decode(chunk, { stream: true });
        let nlIdx;
        while ((nlIdx = buf.indexOf('\n')) !== -1) {
          const line = buf.slice(0, nlIdx);
          buf = buf.slice(nlIdx + 1);
          processLine(line);
        }
      }
      buf += decoder.decode();
      if (buf.trim()) processLine(buf);

      if (!sawDone && !finishReason) {
        throw new Error('SubQ Savant SSE stream ended prematurely before completion.');
      }

      const durationMs = Date.now() - startedAt;
      if (onChunk && ttftMs > 0) {
        onChunk({ contentChars: content.length, reasoningChars, ttftMs });
      }
      const telemetry = computeTelemetry(usage, durationMs);
      return { content, usage, telemetry, finishReason };
    }

    const bodyChunks = [];
    for await (const chunk of res) bodyChunks.push(chunk);
    const durationMs = Date.now() - startedAt;
    const rawBody = Buffer.concat(bodyChunks).toString('utf8');
    if (!rawBody.trim()) {
      throw new Error('SubQ Savant API returned an empty response body.');
    }
    const data = JSON.parse(rawBody);
    const content = data.choices?.[0]?.message?.content ?? '';
    const finishReason = data.choices?.[0]?.finish_reason ?? null;
    const usage = data.usage ?? {};
    const telemetry = computeTelemetry(usage, durationMs);

    return { content, usage, telemetry, finishReason };
  } catch (err) {
    if (abortReason) {
      const secs = Math.round((abortDurationMs || timeoutMs) / 1000);
      const label =
        abortReason === 'stall'
          ? 'stalled without stream chunks'
          : abortReason === 'ceiling'
            ? 'hit max request ceiling'
            : 'timed out waiting for response';
      throw new Error(`SubQ Savant API ${label} after ${secs}s.`);
    }
    if (err?.name === 'AbortError' || err?.code === 'ABORT_ERR' || signal?.aborted) {
      throw createAbortError();
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
    if (ceilingTimer) clearTimeout(ceilingTimer);
    if (signal) signal.removeEventListener('abort', onExternalAbort);
  }
}

/**
 * Quick live ping against SubQ Savant 1.4 to validate an API key.
 * Uses maxTokens=512 so reasoning tokens never starve the short OK reply.
 */
export async function testSavantConnection(apiKey, { signal = null } = {}) {
  const result = await callSavant({
    apiKey,
    messages: [{ role: 'user', content: 'Reply with the single word: OK' }],
    reasoningEffort: 'low',
    maxTokens: 512,
    timeoutMs: 30_000,
    stream: false,
    signal
  });
  return {
    ok: true,
    model: SAVANT_MODEL,
    latencyMs: result.telemetry.durationMs,
    reply: result.content.trim() || 'OK'
  };
}

/**
 * Extract structured JSON from model output safely, handling fenced blocks or stray prose.
 */
export function extractJson(text) {
  if (!text || typeof text !== 'string') return null;
  const trimmed = text.trim();

  try {
    return JSON.parse(trimmed);
  } catch {
    // continue
  }

  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    const fenced = fenceMatch[1].trim();
    try {
      return JSON.parse(fenced);
    } catch {
      const repairedFence = repairAndParseJson(fenced);
      if (repairedFence) return repairedFence;
    }
  }

  const firstObj = trimmed.indexOf('{');
  const lastObj = trimmed.lastIndexOf('}');
  if (firstObj !== -1 && lastObj > firstObj) {
    const slice = trimmed.slice(firstObj, lastObj + 1);
    try {
      return JSON.parse(slice);
    } catch {
      const repaired = repairAndParseJson(slice);
      if (repaired) return repaired;
    }
  }

  return null;
}

function repairAndParseJson(raw) {
  // Replace unquoted JS-style equality ternaries emitted occasionally inside JSON values,
  // e.g. `"severity":"low"=="info"?"info":"info"`
  let candidate = raw.replace(
    /:\s*"([^"\\]*)"\s*===?\s*"([^"\\]*)"\s*\?\s*"([^"\\]*)"\s*:\s*"([^"\\]*)"/g,
    (_, a, b, t, f) => `:${JSON.stringify(a === b ? t : f)}`
  );

  try {
    return JSON.parse(candidate);
  } catch {
    // continue with structural repair
  }

  // String-aware pass: drop trailing commas before }/] and omit premature root `}` before `,"key"`
  let out = '';
  const stack = [];
  let inString = false;
  let escaped = false;
  let droppedBraces = 0;

  for (let i = 0; i < candidate.length; i += 1) {
    const ch = candidate[i];
    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }

    if (ch === '{' || ch === '[') {
      stack.push(ch);
      out += ch;
      continue;
    }

    if (ch === ',') {
      let j = i + 1;
      while (j < candidate.length && /\s/.test(candidate[j])) j += 1;
      if (candidate[j] === '}' || candidate[j] === ']') {
        continue; // strip trailing comma
      }
      out += ch;
      continue;
    }

    if (ch === '}' || ch === ']') {
      const top = stack[stack.length - 1];
      if (ch === '}' && stack.length === 1 && top === '{' && droppedBraces < 5) {
        let j = i + 1;
        while (j < candidate.length && /\s/.test(candidate[j])) j += 1;
        if (candidate[j] === ',') {
          let k = j + 1;
          while (k < candidate.length && /\s/.test(candidate[k])) k += 1;
          if (candidate[k] === '"') {
            droppedBraces += 1;
            continue; // premature root closing brace before sibling property
          }
        }
      }
      if ((ch === '}' && top === '{') || (ch === ']' && top === '[')) {
        stack.pop();
        out += ch;
      } else if (droppedBraces < 5) {
        droppedBraces += 1;
      }
      continue;
    }

    out += ch;
  }

  try {
    return JSON.parse(out);
  } catch {
    return null;
  }
}

/** Name of any BCP-47 language code (en, ar, fr, es, tr, …) in English, for prompting. */
function languageName(language) {
  const code = String(language || 'en').trim() || 'en';
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) || 'English';
  } catch {
    return 'English';
  }
}

function languageInstruction(language) {
  const name = languageName(language);
  if (name === 'English') {
    return 'Write all descriptive human-readable string values in clear, concise English.';
  }
  return `Write all descriptive human-readable string values in clear, natural ${name} (language code: ${language}). Keep all JSON keys and enum literals strictly in English.`;
}

const VALID_LENSES = new Set(['catalog', 'templates', 'audit', 'launch']);

function normalizeLens(lens) {
  return VALID_LENSES.has(lens) ? lens : 'catalog';
}

function buildPortfolioMetaSummary(projectsMeta = []) {
  return projectsMeta
    .map((p) => {
      const dupHint = p.duplicateInfo
        ? `, dup_hint: ${p.duplicateInfo.role} of ${p.duplicateInfo.newestName} (${p.duplicateInfo.reason})`
        : '';
      const platforms = (p.targetPlatforms || []).join(', ') || 'unknown';
      const services = (p.onlineServices || []).join(', ') || 'none';
      const safeName = redactSecrets(String(p.name || '')).cleaned;
      const safeSlug = redactSecrets(String(p.githubSlug || 'local_only')).cleaned;
      const desc = p.localDescription
        ? `, desc: "${redactSecrets(String(p.localDescription)).cleaned}"`
        : '';
      return `- ${safeName} (path: ${p.path || ''}, github: ${safeSlug}, type: ${p.projectType || 'library'}, platforms: [${platforms}], online: [${services}], updated: ${p.latestActivityDate || 'unknown'}, AI tools: ${(p.aiTools || []).join(', ') || 'none'}, branch: ${p.branch || 'none'}, dirty: ${p.dirtyCount ?? 0}, todos: ${p.todoCount ?? 0}${dupHint}${desc})`;
    })
    .join('\n');
}

function buildLensTaskPrompt(lens, language) {
  const langLine = languageInstruction(language);
  const schemas = {
    catalog: JSON.stringify({
      lens: 'catalog',
      summary: 'string',
      portfolioScore: 0,
      projects: [
        {
          name: 'string',
          path: 'string',
          projectType: 'web | mobile | desktop | backend | ai_agent | extension | cli | library',
          targetPlatforms: ['string'],
          onlineServices: ['string'],
          concept: 'string (what the product is and actually does)',
          realFeatures: ['string'],
          mockOrMissing: ['string'],
          priorityBucket: 'quick_win | worth_finishing | code_mine | safe_to_archive',
          status: 'ready | almost_ready | incomplete | dead | archived',
          readinessPct: 0,
          aiTools: ['string'],
          summary: 'string',
          blockers: ['string'],
          nextSteps: ['string'],
          salvageableAssets: ['string']
        }
      ],
      reusableSystems: [
        {
          id: 'string',
          name: 'string',
          category: 'auth | payments | ui | ai | storage | notifications | analytics | infra',
          sourceProject: 'string',
          sourcePath: 'string',
          summary: 'string',
          files: ['relative/path/to/file'],
          dependencies: ['string'],
          envVars: ['ENV_VAR_NAME_ONLY'],
          integrationNotes: 'string'
        }
      ],
      crossRepoPatterns: [
        {
          type: 'duplication | shared_vulnerability | rescue_match | integration_opportunity',
          title: 'string',
          severity: 'critical | high | medium | info',
          involvedProjects: ['string'],
          fileRefs: ['string'],
          recommendation: 'string'
        }
      ],
      duplicateGroups: [
        {
          groupTitle: 'string',
          canonicalProject: 'string',
          canonicalReason: 'string',
          copies: [
            {
              name: 'string',
              path: 'string',
              isGithubLinked: false,
              verdict: 'keep_primary | merge_then_archive | safe_to_delete',
              comparisonNote: 'string',
              uniqueCodeToRescue: ['string']
            }
          ]
        }
      ],
      graph: {
        nodes: [{ id: 'string', label: 'string', kind: 'project | ai_tool | shared_asset', status: 'ready | incomplete | dead | archived | tool', detail: 'string' }],
        edges: [{ from: 'string', to: 'string', label: 'string', kind: 'depends | mismatch | shares_code | uses_tool | rescue' }]
      }
    }),
    templates: JSON.stringify({
      lens: 'templates',
      summary: 'string',
      reusableSystems: [
        {
          id: 'string',
          name: 'string',
          category: 'auth | payments | ui | ai | storage | notifications | analytics | infra',
          sourceProject: 'string',
          sourcePath: 'string',
          summary: 'string',
          files: ['relative/path/to/file'],
          dependencies: ['string'],
          envVars: ['ENV_VAR_NAME_ONLY'],
          integrationNotes: 'string'
        }
      ],
      duplicateGroups: [
        {
          groupTitle: 'string',
          canonicalProject: 'string',
          canonicalReason: 'string',
          copies: [
            {
              name: 'string',
              path: 'string',
              isGithubLinked: false,
              verdict: 'keep_primary | merge_then_archive | safe_to_delete',
              comparisonNote: 'string',
              uniqueCodeToRescue: ['string']
            }
          ]
        }
      ],
      crossRepoPatterns: [
        {
          type: 'duplication | rescue_match | integration_opportunity',
          title: 'string',
          severity: 'info | medium',
          involvedProjects: ['string'],
          fileRefs: ['string'],
          recommendation: 'string'
        }
      ]
    }),
    audit: JSON.stringify({
      lens: 'audit',
      summary: 'string',
      healthScore: 0,
      findings: [
        {
          severity: 'critical | high | medium | info',
          category: 'security | bug | doc_drift | broken_link | dead_code | test_gap',
          title: 'string',
          project: 'string',
          file: 'string',
          line: 1,
          evidence: 'string',
          impact: 'string',
          fix: 'string'
        }
      ],
      crossRepoPatterns: [
        {
          type: 'shared_vulnerability | duplication',
          title: 'string',
          severity: 'critical | high | medium | info',
          involvedProjects: ['string'],
          fileRefs: ['string'],
          recommendation: 'string'
        }
      ]
    }),
    launch: JSON.stringify({
      lens: 'launch',
      summary: 'string',
      healthScore: 0,
      readinessVerdict: 'string',
      findings: [
        {
          severity: 'critical | high | medium | info',
          category: 'ux | mobile | seo | error_handling | deployment | test_gap',
          title: 'string',
          project: 'string',
          file: 'string',
          line: 1,
          evidence: 'string',
          impact: 'string',
          fix: 'string'
        }
      ],
      shipChecklist: ['string'],
      projects: [
        {
          name: 'string',
          path: 'string',
          priorityBucket: 'quick_win | worth_finishing | code_mine | safe_to_archive',
          status: 'ready | almost_ready | incomplete | dead | archived',
          readinessPct: 0,
          blockers: ['string'],
          nextSteps: ['string']
        }
      ]
    })
  };

  const instructions = {
    catalog:
      'LENS = catalog (Product & Portfolio Intelligence, NOT deep security bug hunting). Focus on WHAT each project actually is, its core concept, working features vs mocked/missing parts, platforms (Web, React Native, Flutter, Desktop, API, etc.), real online service bindings (Cloudflare, Supabase, Firebase, Google Cloud, Vercel, AI Studio, ElevenLabs, Deepgram, Nabra, Stripe, etc.), priorityBucket (quick_win vs worth_finishing vs code_mine vs safe_to_archive), reusableSystems ready to pull into new projects, duplicateGroups comparison, and integration opportunities.',
    templates:
      'LENS = templates (Reusable Systems Extraction & Copy Comparison). Deeply extract every production-grade reusable system (auth, billing, i18n, theme, AI client, TTS/video pipeline, Supabase wrappers, etc.) with exact relative file paths in files[], npm/pip dependencies[], ENV_VAR names only, and clear integrationNotes for Claude Sonnet. Also deeply compare similar/duplicate projects side-by-side to fill duplicateGroups[].',
    audit:
      'LENS = audit (Dedicated Security, Bugs, Dead Code & Architecture Audit). Inspect the cached repositories thoroughly for security flaws, exposed secrets/auth gaps, logic bugs, broken links, doc-vs-code drift, dead code, and test gaps with exact file paths and line numbers.',
    launch:
      'LENS = launch (Production & Launch Readiness Review). Evaluate UX polish, mobile responsiveness, RTL/LTR & i18n, error handling, env/deploy configs, SEO, and return concrete blockers, shipChecklist items, and release readiness.'
  };

  const readinessCalibration = [
    'Readiness & Status Calibration (judge accurately from real code & deployment evidence; NEVER assign a flat default 50%):',
    '- ready (85-100%): Live/complete product with real routes/UI, working logic, and deployment/production configs (e.g. wrangler, vercel, firebase, Dockerfile, Supabase/Cloudflare) with no critical blockers.',
    '- almost_ready (70-84%): Strong working app with 1-3 small polish/config items left before launch.',
    '- incomplete (25-69%): Active prototype with unfinished core flows or TODO stubs.',
    '- dead | archived (0-24%): Stale/abandoned experiments or older duplicate copies better suited for salvaging reusable code and archiving.'
  ].join('\n');

  const duplicateRules = [
    'Duplicate Groups Rule (strict — zero false positives):',
    '- duplicateGroups[] is STRICTLY for 2 or more DISTINCT project root folders/repositories that are copies, backups, forks, or older versions of the SAME product/business domain.',
    '- NEVER place two unrelated products (different domain/purpose) in duplicateGroups[] just because they share AI agent tooling, skills, rules, hooks, shared governance/template kits, custom hook/plugin configs (.claude/, .cursor/, .opencode/, .agents/, AGENTS.md, CLAUDE.md), boilerplate, or the same tech stack — put shared reusable modules/configs in reusableSystems[] or crossRepoPatterns[] instead.',
    '- NEVER place intra-repo duplicate files (two files inside ONE repository such as ad/[id].tsx vs ad/[id].web.tsx or two MainActivity.kt files) in duplicateGroups[] — put intra-repo duplication in findings[] or crossRepoPatterns[].'
  ].join('\n');

  return [
    `<lens_request lens="${lens}">`,
    instructions[lens],
    ...(lens === 'catalog' || lens === 'templates' ? [duplicateRules] : []),
    readinessCalibration,
    langLine,
    'Respond ONLY with valid JSON matching this exact schema:',
    schemas[lens],
    '</lens_request>'
  ].join('\n\n');
}

function localizedFallbackStrings(language = 'en') {
  const lang = String(language || 'en').slice(0, 2).toLowerCase();
  if (lang === 'ar') {
    return {
      verdict: 'يتطلب إعادة فحص — لم يكتمل رد JSON',
      portfolioSummary: 'تعذّر استلام رد JSON مكتمل من Savant 1.4. أعد تشغيل الفحص بعمق «سريع».',
      projectSummary: 'لم يكتمل الرد الهيكلي لهذا المشروع.',
      xraySummary: 'اكتمل الاستدعاء دون إخراج JSON مهيكل كامل؛ أعد المحاولة من الكاش أو بعمق «سريع».'
    };
  }
  if (lang === 'fr') {
    return {
      verdict: 'Révision requise — réponse JSON incomplète',
      portfolioSummary: 'Savant 1.4 n’a pas renvoyé un JSON structuré complet. Relancez en mode Rapide.',
      projectSummary: 'Résumé indisponible (sortie JSON incomplète).',
      xraySummary: 'Inspection terminée sans JSON structuré complet ; réessayez depuis le cache.'
    };
  }
  if (lang === 'es') {
    return {
      verdict: 'Requiere revisión — respuesta JSON incompleta',
      portfolioSummary: 'Savant 1.4 no devolvió un JSON estructurado completo. Reintenta en modo Rápido.',
      projectSummary: 'Resumen no disponible (salida JSON incompleta).',
      xraySummary: 'Inspección completada sin JSON estructurado completo; reintenta desde caché.'
    };
  }
  return {
    verdict: 'Needs review — incomplete JSON output',
    portfolioSummary: 'Savant 1.4 did not emit a complete structured JSON response. Re-run with Fast effort.',
    projectSummary: 'Structured summary unavailable (incomplete JSON output).',
    xraySummary: 'Inspection completed without complete structured JSON; retry from Prompt Cache or Fast mode.'
  };
}

async function callSavantForJson({
  apiKey,
  messages,
  sessionId = '',
  reasoningEffort = 'low',
  maxTokens = null,
  timeoutMs = 360_000,
  onChunk = null,
  signal = null,
  endpointUrl = SUBQ_CHAT_URL
}) {
  let { content, telemetry } = await callSavant({
    apiKey,
    messages,
    sessionId,
    reasoningEffort,
    responseFormat: { type: 'json_object' },
    maxTokens,
    timeoutMs,
    onChunk,
    signal,
    endpointUrl
  });

  let parsed = extractJson(content);
  if (!parsed && !signal?.aborted) {
    const retryMessages = [
      ...messages,
      ...(content ? [{ role: 'assistant', content }] : []),
      {
        role: 'user',
        content:
          'Emit ONLY a concise, complete valid JSON object matching the schema now (max 10 architecture nodes and max 10 highest-impact findings). Keep internal reasoning brief.'
      }
    ];
    try {
      const retryRes = await callSavant({
        apiKey,
        messages: retryMessages,
        sessionId,
        reasoningEffort: 'low',
        responseFormat: { type: 'json_object' },
        maxTokens: null,
        timeoutMs,
        onChunk,
        signal,
        endpointUrl
      });
      telemetry = mergePatchTelemetry(telemetry, retryRes.telemetry);
      const retryParsed = extractJson(retryRes.content);
      if (retryParsed) {
        parsed = retryParsed;
        content = retryRes.content;
      } else if (retryRes.content && !content) {
        content = retryRes.content;
      }
    } catch (retryErr) {
      if (retryErr?.name === 'AbortError' || signal?.aborted) throw retryErr;
    }
  }

  return { content, parsed, telemetry };
}

/**
 * Analyze an entire multi-repo portfolio in ONE Savant 1.4 4M-token context call.
 * Uses a stable prefix (system + context + metadata) so subsequent lenses hit Prompt Cache.
 */
export function sanitizeAnalysisArrays(analysis) {
  if (!analysis || typeof analysis !== 'object') return analysis;
  const isObj = (x) => Boolean(x && typeof x === 'object' && !Array.isArray(x));
  const cleanStrArr = (v) =>
    Array.isArray(v)
      ? v.map((x) => (typeof x === 'string' ? x.trim() : '')).filter(Boolean)
      : [];
  const sanitizeStrFields = (obj, keys) => {
    const copy = { ...obj };
    for (const k of keys) {
      if (Object.hasOwn(copy, k) && copy[k] !== undefined) {
        copy[k] = cleanStrArr(copy[k]);
      }
    }
    return copy;
  };

  for (const topArrKey of [
    'findings',
    'projects',
    'crossRepoPatterns',
    'reusableSystems',
    'duplicateGroups',
    'shipChecklist'
  ]) {
    if (Object.hasOwn(analysis, topArrKey) && analysis[topArrKey] !== undefined && !Array.isArray(analysis[topArrKey])) {
      analysis[topArrKey] = [];
    }
  }

  if (Array.isArray(analysis.findings)) {
    analysis.findings = analysis.findings.filter(
      (f) => isObj(f) && (String(f.title || '').trim() || String(f.impact || '').trim())
    );
  }
  if (Array.isArray(analysis.projects)) {
    analysis.projects = analysis.projects
      .filter((p) => isObj(p) && String(p.name || '').trim())
      .map((p) =>
        sanitizeStrFields(p, [
          'aiTools',
          'targetPlatforms',
          'onlineServices',
          'realFeatures',
          'mockOrMissing',
          'blockers',
          'nextSteps',
          'salvageableAssets'
        ])
      );
  }
  if (Array.isArray(analysis.crossRepoPatterns)) {
    analysis.crossRepoPatterns = analysis.crossRepoPatterns
      .filter(
        (c) => isObj(c) && (String(c.title || '').trim() || String(c.recommendation || '').trim() || String(c.detail || '').trim())
      )
      .map((c) => sanitizeStrFields(c, ['involvedProjects', 'projects', 'fileRefs']));
  }
  if (Array.isArray(analysis.reusableSystems)) {
    analysis.reusableSystems = analysis.reusableSystems
      .filter((r) => isObj(r) && String(r.name || '').trim())
      .map((r) => sanitizeStrFields(r, ['files', 'dependencies', 'envVars', 'onlineServices']));
  }
  if (Array.isArray(analysis.duplicateGroups)) {
    const isRealDuplicateCopyPath = (rawPath) => {
      const p = String(rawPath || '').trim();
      if (!p) return true;
      const isAbs = /^[a-zA-Z]:[\\/]/.test(p) || p.startsWith('/');
      if (!isAbs) return false;
      if (/(^|[\\/])\.(claude|cursor|opencode|agents|agent|antigravity|github|vscode|aistudio)([\\/]|$)/i.test(p)) {
        return false;
      }
      if (/\.(tsx?|jsx?|mjs|cjs|py|kt|java|dart|go|rs|md|json|ya?ml)$/i.test(p)) {
        return false;
      }
      return true;
    };
    const normCopyPath = (p) => String(p || '').trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
    analysis.duplicateGroups = analysis.duplicateGroups
      .filter((g) => isObj(g) && Array.isArray(g.copies))
      .map((g) => {
        const cleanCopies = g.copies
          .filter((c) => isObj(c) && String(c.name || '').trim() && isRealDuplicateCopyPath(c.path))
          .map((c) => sanitizeStrFields(c, ['uniqueCodeToRescue']));
        const absRoots = cleanCopies.map((c) => normCopyPath(c.path)).filter(Boolean);
        const seenKeys = new Set();
        const deduped = [];
        for (const c of cleanCopies) {
          const cp = normCopyPath(c.path);
          if (cp && absRoots.some((other) => other && other !== cp && cp.startsWith(other + '/'))) {
            continue;
          }
          const key = cp || `name:${String(c.name).trim().toLowerCase()}`;
          if (seenKeys.has(key)) continue;
          seenKeys.add(key);
          deduped.push(c);
        }
        return { ...g, copies: deduped };
      })
      .filter((g) => g.copies.length >= 2);
  }
  if (Array.isArray(analysis.shipChecklist)) {
    analysis.shipChecklist = cleanStrArr(analysis.shipChecklist);
  }
  for (const key of ['graph', 'architecture']) {
    if (isObj(analysis[key])) {
      if (Object.hasOwn(analysis[key], 'nodes') && analysis[key].nodes !== undefined && !Array.isArray(analysis[key].nodes)) {
        analysis[key].nodes = [];
      }
      if (Object.hasOwn(analysis[key], 'edges') && analysis[key].edges !== undefined && !Array.isArray(analysis[key].edges)) {
        analysis[key].edges = [];
      }
      if (Array.isArray(analysis[key].nodes)) {
        analysis[key].nodes = analysis[key].nodes.filter(
          (n) => isObj(n) && (String(n.id || '').trim() || String(n.label || '').trim())
        );
      }
      if (Array.isArray(analysis[key].edges)) {
        analysis[key].edges = analysis[key].edges.filter(
          (e) => isObj(e) && String(e.from || '').trim() && String(e.to || '').trim()
        );
      }
    }
  }
  return analysis;
}

export async function analyzePortfolio({
  context,
  projectsMeta = [],
  lens = 'catalog',
  language = 'en',
  reasoningEffort = 'low',
  includeLineNumbers = true,
  sessionId,
  apiKey,
  onChunk = null,
  signal = null
}) {
  const activeLens = normalizeLens(lens);

  const lineCitationRule = includeLineNumbers
    ? 'Follow the specific <lens_request> at the end of the user prompt strictly, cite exact relative file paths and line numbers visible in the XML, never invent keys/secrets, and respond ONLY with valid JSON.'
    : 'Follow the specific <lens_request> at the end of the user prompt strictly, cite exact relative file paths and symbol names visible in the XML (do not guess line numbers when line prefixes are omitted), never invent keys/secrets, and respond ONLY with valid JSON.';

  // Constant prefix across all lenses so prompt_cache_key achieves full context cache hits
  const systemPrompt = [
    'You are RepoAtlas Portfolio Brain powered by SubQ Savant 1.4 (4M-token context).',
    'You inspect ALL provided projects simultaneously in one context window — without RAG or chunking.',
    lineCitationRule,
    'Keep internal reasoning concise so complete valid JSON is always emitted cleanly.'
  ].join('\n\n');

  const metaSummary = buildPortfolioMetaSummary(projectsMeta);
  const stablePrefix = `${context}\n\n<detected_metadata>\n${metaSummary}\n</detected_metadata>`;
  const lensBlock = buildLensTaskPrompt(activeLens, language);
  const userPrompt = `${stablePrefix}\n\n${lensBlock}`;

  const messages = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userPrompt }
  ];

  const { content, parsed, telemetry } = await callSavantForJson({
    apiKey,
    messages,
    sessionId,
    reasoningEffort,
    maxTokens: null,
    onChunk,
    signal
  });

  const fb = localizedFallbackStrings(language);
  const analysis = parsed
    ? { lens: activeLens, ...parsed }
    : {
        lens: activeLens,
        parseWarning: true,
        summary: content.slice(0, 1200) || fb.portfolioSummary,
        portfolioScore: null,
        healthScore: null,
        readinessVerdict: fb.verdict,
        projects: projectsMeta.map((p) => ({
          name: p.name,
          path: p.source === 'github' ? (p.fullName || p.githubSlug || '') : (p.path || ''),
          projectType: p.projectType || 'library',
          targetPlatforms: p.targetPlatforms || [],
          onlineServices: p.onlineServices || [],
          concept: p.localDescription || '',
          realFeatures: [],
          mockOrMissing: [],
          priorityBucket: 'worth_finishing',
          status: 'incomplete',
          readinessPct: null,
          aiTools: p.aiTools || [],
          summary: fb.projectSummary,
          blockers: [],
          nextSteps: [],
          salvageableAssets: []
        })),
        reusableSystems: [],
        crossRepoPatterns: [],
        duplicateGroups: [],
        findings: [],
        shipChecklist: [],
        graph: { nodes: [], edges: [] },
        rawFallback: content
      };
  sanitizeAnalysisArrays(analysis);

  return {
    lens: activeLens,
    analysis,
    telemetry,
    baseMessages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
      { role: 'assistant', content }
    ]
  };
}

/**
 * Re-query the exact same cached context prefix under another analysis lens
 * (templates, audit, launch, catalog) for instant prompt cache hits.
 */
export async function runCachedLens({
  context,
  projectsMeta = [],
  lens = 'templates',
  language = 'en',
  reasoningEffort = 'low',
  includeLineNumbers = true,
  sessionId,
  apiKey,
  onChunk = null,
  signal = null
}) {
  return analyzePortfolio({
    context,
    projectsMeta,
    lens,
    language,
    reasoningEffort,
    includeLineNumbers,
    sessionId,
    apiKey,
    onChunk,
    signal
  });
}

export async function synthesizeBatches({
  batchDigests = [],
  lens = 'catalog',
  language = 'en',
  reasoningEffort = 'low',
  apiKey,
  signal = null,
  endpointUrl = SUBQ_CHAT_URL
}) {
  if (!Array.isArray(batchDigests) || batchDigests.length < 2) {
    throw new Error('At least two batch digests are required for cross-batch synthesis.');
  }

  const systemPrompt = [
    'You are RepoAtlas Cross-Batch Synthesis Engine powered by SubQ Savant 1.4.',
    'You receive compact structured digests from multiple portfolio batches (each <= 3.5M tokens) and must uncover cross-batch API/schema mismatches, cross-batch duplicate repositories, shared reusable systems, and a unified portfolio summary & score.',
    languageInstruction(language),
    'Respond ONLY with valid JSON matching this schema:',
    JSON.stringify({
      summary: 'string (unified executive portfolio summary covering all batches)',
      portfolioScore: 0,
      crossRepoPatterns: [
        {
          type: 'duplication | shared_vulnerability | rescue_match | integration_opportunity',
          title: 'string',
          severity: 'critical | high | medium | info',
          involvedProjects: ['string'],
          fileRefs: ['string'],
          recommendation: 'string'
        }
      ],
      duplicateGroups: [
        {
          groupTitle: 'string',
          canonicalProject: 'string',
          canonicalReason: 'string',
          copies: [
            {
              name: 'string',
              path: 'string',
              isGithubLinked: false,
              verdict: 'keep_primary | merge_then_archive | safe_to_delete',
              comparisonNote: 'string',
              uniqueCodeToRescue: ['string']
            }
          ]
        }
      ],
      findings: [
        {
          severity: 'critical | high | medium | info',
          category: 'security | bug | contract_mismatch | config | dead_code | test_gap',
          project: 'string',
          title: 'string',
          file: 'string',
          line: 1,
          evidence: 'string',
          fix: 'string'
        }
      ]
    })
  ].join('\n\n');

  const compactJson = redactSecrets(JSON.stringify(batchDigests, null, 2)).cleaned;
  const { content, parsed, telemetry } = await callSavantForJson({
    apiKey,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: `Lens: ${normalizeLens(lens)}\n\n<batch_digests count="${batchDigests.length}">\n${compactJson}\n</batch_digests>` }
    ],
    reasoningEffort,
    maxTokens: null,
    timeoutMs: 180_000,
    signal,
    endpointUrl
  });

  const synthesis = parsed || {
    parseWarning: true,
    summary: content.slice(0, 1000) || '',
    portfolioScore: null,
    crossRepoPatterns: [],
    duplicateGroups: [],
    findings: []
  };
  sanitizeAnalysisArrays(synthesis);

  return { synthesis, telemetry };
}

/**
 * Deep X-Ray & Architecture Map of a single repository in ONE Savant 1.4 call.
 */
export async function inspectSingleRepo({
  context,
  projectMeta = {},
  language = 'en',
  reasoningEffort = 'low',
  sessionId,
  apiKey,
  onChunk = null,
  signal = null
}) {
  const scopeCapRule =
    'SCOPE CAP (critical for large repositories): Focus on entrypoints, auth, API/functions, state, and core business logic — skip static data/constants tables. Return at most 20 key architectural nodes, the top 25 highest-impact findings (prioritizing critical/high security & functional bugs), and 5-10 shipChecklist items so complete valid JSON is always emitted concisely.';

  const systemPrompt = [
    'You are RepoAtlas Deep Repo X-Ray powered by SubQ Savant 1.4 (4M-token context).',
    'You receive the ENTIRE repository in a single context window so you can map every architectural layer, trace module boundaries, and catch silent bugs, security flaws, broken links, doc-vs-code drift, dead code, and test gaps with exact file paths and line numbers.',
    scopeCapRule,
    'Keep internal reasoning concise so complete valid JSON is always emitted cleanly.',
    languageInstruction(language),
    'Respond ONLY with valid JSON matching this exact schema:',
    JSON.stringify({
      summary: 'string',
      healthScore: 0,
      readinessVerdict: 'string',
      architecture: {
        layers: ['string'],
        nodes: [
          {
            id: 'string',
            label: 'string',
            layer: 'string',
            file: 'string',
            role: 'string'
          }
        ],
        edges: [
          {
            from: 'string',
            to: 'string',
            label: 'string',
            kind: 'calls | imports | exposes | persists | config'
          }
        ]
      },
      findings: [
        {
          severity: 'critical | high | medium | info',
          category: 'security | bug | doc_drift | broken_link | dead_code | test_gap',
          title: 'string',
          file: 'string',
          line: 1,
          evidence: 'string',
          impact: 'string',
          fix: 'string'
        }
      ],
      shipChecklist: ['string']
    })
  ].join('\n\n');

  const userPrompt = `${context}\n\n<xray_request>\nProject: ${projectMeta.name || 'repository'}\nAI tools detected: ${(projectMeta.aiTools || []).join(', ') || 'none'}\nTech stack: ${(projectMeta.techStack || []).join(', ') || 'unknown'}\n\n${scopeCapRule}\nPerform a concise, high-impact architecture map and security/bug audit of this repository. Return strictly valid JSON.\n</xray_request>`;

  const messages = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userPrompt }
  ];

  const { content, parsed, telemetry } = await callSavantForJson({
    apiKey,
    messages,
    sessionId,
    reasoningEffort,
    maxTokens: null,
    timeoutMs: 240_000,
    onChunk,
    signal
  });

  const fb = localizedFallbackStrings(language);
  const analysis = parsed || {
    parseWarning: true,
    summary: content.slice(0, 1200) || fb.xraySummary,
    healthScore: null,
    readinessVerdict: fb.verdict,
    architecture: { layers: [], nodes: [], edges: [] },
    findings: [],
    shipChecklist: [],
    rawFallback: content
  };
  sanitizeAnalysisArrays(analysis);

  return {
    analysis,
    telemetry,
    baseMessages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
      { role: 'assistant', content }
    ]
  };
}

/**
 * Follow-up Q&A reusing the exact packed context prefix + sessionId so Savant
 * serves the multi-million-token prefix from its prompt cache ($0.01/1M cached tokens).
 */
export async function chatWithContext({
  baseMessages,
  context,
  sessionId,
  history = [],
  question,
  language = 'en',
  reasoningEffort = 'low',
  apiKey,
  signal = null
}) {
  if (!question || !question.trim()) {
    throw new Error('Question is required.');
  }

  const prefixMessages = Array.isArray(baseMessages) && baseMessages.length > 0
    ? baseMessages
    : [
        {
          role: 'system',
          content: `You are RepoAtlas Assistant powered by SubQ Savant 1.4. Answer using exact file paths and line numbers from the loaded context. ${languageInstruction(language)}`
        },
        {
          role: 'user',
          content: context
        },
        {
          role: 'assistant',
          content: 'Context loaded. Ask me anything across these projects.'
        }
      ];

  const langHint =
    languageName(language) === 'English'
      ? ''
      : ` (Answer in ${languageName(language)}; cite exact file paths and line numbers.)`;
  const cleanHistory = Array.isArray(history)
    ? history
        .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
        .slice(-12)
    : [];

  const messages = [
    ...prefixMessages,
    ...cleanHistory,
    { role: 'user', content: `${question.trim()}${langHint}` }
  ];

  const { content, telemetry } = await callSavant({
    apiKey,
    messages,
    sessionId,
    reasoningEffort,
    maxTokens: null,
    signal
  });

  return {
    answer: content,
    telemetry
  };
}

function normalizeDiffPath(raw) {
  let s = String(raw || '').trim();
  if (!s || s === '/dev/null') return null;
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    s = s.slice(1, -1);
  }
  s = s.replace(/\\/g, '/');
  if (s.startsWith('a/') || s.startsWith('b/')) {
    s = s.slice(2);
  }
  return s;
}

function unescapePartialJsonString(raw) {
  let out = '';
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    const next = raw[i + 1];
    if (next === undefined) break;
    i += 1;
    if (next === 'n') out += '\n';
    else if (next === 'r') out += '\r';
    else if (next === 't') out += '\t';
    else if (next === '"') out += '"';
    else if (next === '\\') out += '\\';
    else if (next === '/') out += '/';
    else if (next === 'u' && /^[0-9a-fA-F]{4}/.test(raw.slice(i + 1, i + 5))) {
      out += String.fromCharCode(parseInt(raw.slice(i + 1, i + 5), 16));
      i += 4;
    } else {
      out += next;
    }
  }
  return out;
}

function normalizeUnifiedDiffHunks(diffText) {
  if (!diffText || typeof diffText !== 'string') return '';
  const lines = diffText.replace(/\r\n/g, '\n').split('\n');
  const out = [];
  const hunkRe = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/;
  let i = 0;

  while (i < lines.length) {
    const m = lines[i].match(hunkRe);
    if (!m) {
      out.push(lines[i]);
      i += 1;
      continue;
    }

    const oldStart = Number(m[1]);
    const newStart = Number(m[2]);
    const suffix = m[3] || '';

    let j = i + 1;
    while (j < lines.length) {
      const nxt = lines[j];
      if (nxt.startsWith('diff --git ')) break;
      if (nxt.startsWith('--- ') && (lines[j + 1] || '').startsWith('+++ ')) break;
      if (hunkRe.test(nxt)) break;
      j += 1;
    }

    const hunkLines = lines.slice(i + 1, j);
    while (
      hunkLines.length > 0 &&
      hunkLines[hunkLines.length - 1] === '' &&
      (j === lines.length || lines[j].startsWith('diff --git ') || lines[j].startsWith('--- '))
    ) {
      hunkLines.pop();
    }

    let oldCount = 0;
    let newCount = 0;
    const normalizedHunk = hunkLines.map((hl) => {
      if (hl === '') {
        oldCount += 1;
        newCount += 1;
        return ' ';
      }
      if (hl.startsWith('\\')) {
        return hl;
      }
      if (hl.startsWith(' ')) {
        oldCount += 1;
        newCount += 1;
      } else if (hl.startsWith('-')) {
        oldCount += 1;
      } else if (hl.startsWith('+')) {
        newCount += 1;
      } else {
        // LLM occasionally omits leading space on unchanged context lines
        oldCount += 1;
        newCount += 1;
        return ` ${hl}`;
      }
      return hl;
    });

    const oldPart = oldStart === 0 && oldCount === 0 ? '-0,0' : `-${oldStart},${oldCount}`;
    const newPart = newStart === 0 && newCount === 0 ? '+0,0' : `+${newStart},${newCount}`;
    out.push(`@@ ${oldPart} ${newPart} @@${suffix}`, ...normalizedHunk);
    i = j;
  }

  return out.join('\n').replace(/^\n+|\n+$/g, '');
}

/**
 * Extract a clean unified git diff string from model text, fenced diff/patch blocks,
 * or partial/escaped JSON `"patch": "..."` fields.
 */
export function extractPatchDiff(text) {
  if (!text || typeof text !== 'string') return '';
  let body = text.replace(/\r\n/g, '\n').trim();

  // Handle partial/truncated JSON containing an escaped `"patch": "diff --git ..."` string
  const jsonFieldMatch = body.match(/"patch"\s*:\s*"((?:[^"\\]|\\.)*)(?:"|$)/s);
  if (jsonFieldMatch && jsonFieldMatch[1]) {
    const candidate = unescapePartialJsonString(jsonFieldMatch[1]).replace(/\r\n/g, '\n').trim();
    if (candidate.includes('diff --git ') || (candidate.includes('--- ') && candidate.includes('+++ '))) {
      body = candidate;
    }
  }

  const fenceMatch = body.match(/```(?:diff|patch)?\s*\n([\s\S]*?)```/i);
  if (fenceMatch) {
    body = fenceMatch[1].trim();
  }
  const diffIdx = body.indexOf('diff --git ');
  if (diffIdx > 0) {
    body = body.slice(diffIdx).trim();
  } else if (diffIdx === -1) {
    const minusIdx = body.indexOf('--- ');
    if (minusIdx > 0) body = body.slice(minusIdx).trim();
  }

  // If raw escaped `\n--- ` leaked outside JSON parsing, unescape as a last resort
  if (!body.includes('\n') && /\\n(?:--- |@@ |\+\+\+ )/.test(body)) {
    body = unescapePartialJsonString(body).replace(/\r\n/g, '\n').trim();
  }
  if (!body) return '';
  body = normalizeUnifiedDiffHunks(body);
  return body ? `${body}\n` : '';
}

export function mergePatchTelemetry(first = {}, second = {}) {
  const totalCost = Number(((first.costUsd || 0) + (second.costUsd || 0)).toFixed(6));
  const totalSonnet = Number(((first.sonnetEquivalentUsd || 0) + (second.sonnetEquivalentUsd || 0)).toFixed(4));
  return {
    ...second,
    model: second.model || first.model || SAVANT_MODEL,
    promptTokens: (first.promptTokens || 0) + (second.promptTokens || 0),
    cachedTokens: (first.cachedTokens || 0) + (second.cachedTokens || 0),
    uncachedPromptTokens: (first.uncachedPromptTokens || 0) + (second.uncachedPromptTokens || 0),
    completionTokens: (first.completionTokens || 0) + (second.completionTokens || 0),
    totalTokens: (first.totalTokens || 0) + (second.totalTokens || 0),
    durationMs: (first.durationMs || 0) + (second.durationMs || 0),
    costUsd: totalCost,
    sonnetEquivalentUsd: totalSonnet,
    savingsMultiplier: totalCost > 0 ? Number((totalSonnet / totalCost).toFixed(1)) : 0
  };
}

/**
 * Validate unified git diff structure and enforce strict path safety
 * (no path traversal, no absolute/UNC paths, no .git/, no sensitive files).
 */
export function validateUnifiedPatch(patchText) {
  const errors = [];
  if (!patchText || typeof patchText !== 'string') {
    return { valid: false, files: [], errors: ['Empty patch content.'] };
  }
  if (patchText.length > 1_000_000) {
    return { valid: false, files: [], errors: ['Patch exceeds 1MB safety limit.'] };
  }

  const normalized = patchText.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const hasHeaders = lines.some((l) => l.startsWith('--- ')) && lines.some((l) => l.startsWith('+++ '));
  const hasHunk = lines.some((l) => /^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/.test(l));

  if (!hasHeaders || !hasHunk) {
    errors.push('Patch must be a valid unified diff containing --- / +++ headers and @@ hunk lines.');
  }

  const files = new Set();
  const checkRawPath = (rawPath) => {
    const rawTrimmed = String(rawPath || '').trim();
    if (!rawTrimmed || rawTrimmed === '/dev/null') return;
    if (rawTrimmed.includes('\0')) {
      errors.push('Patch path contains null byte.');
      return;
    }
    const clean = normalizeDiffPath(rawTrimmed);
    if (!clean) return;
    if (
      clean.startsWith('/') ||
      clean.startsWith('\\') ||
      /^[A-Za-z]:/.test(clean)
    ) {
      errors.push(`Absolute path not allowed in patch: ${clean}`);
      return;
    }
    const parts = clean.split('/').filter(Boolean);
    if (parts.length === 0 || parts.includes('..') || parts.includes('.')) {
      errors.push(`Unsafe relative path traversal in patch: ${clean}`);
      return;
    }
    if (parts.some((seg) => seg.toLowerCase() === '.git')) {
      errors.push(`Modifying .git metadata is forbidden: ${clean}`);
      return;
    }
    const base = path.posix.basename(clean);
    if (isSensitiveFilename(clean, base)) {
      errors.push(`Modifying sensitive file is forbidden: ${clean}`);
      return;
    }
    files.add(clean);
  };

  for (const line of lines) {
    if (line.startsWith('diff --git ')) {
      const m = line.match(/^diff --git\s+(?:"([^"]+)"|(\S+))\s+(?:"([^"]+)"|(\S+))/);
      if (m) {
        checkRawPath(m[1] || m[2]);
        checkRawPath(m[3] || m[4]);
      } else {
        errors.push(`Malformed diff --git header: ${line}`);
      }
    } else if (line.startsWith('--- ')) {
      const rest = line.slice(4).split('\t')[0].trim();
      checkRawPath(rest);
    } else if (line.startsWith('+++ ')) {
      const rest = line.slice(4).split('\t')[0].trim();
      checkRawPath(rest);
    }
  }

  if (files.size === 0 && errors.length === 0) {
    errors.push('Patch does not reference any target file.');
  }

  return {
    valid: errors.length === 0,
    files: Array.from(files),
    errors
  };
}

function sanitizePatchFilename(raw, fallback = 'repoatlas-change.patch') {
  const cleaned = String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  if (!cleaned) return fallback;
  return cleaned.endsWith('.patch') ? cleaned : `${cleaned.replace(/\.diff$/i, '')}.patch`;
}

/**
 * Generate an actionable unified git diff patch using the active SubQ Savant 1.4
 * Prompt Cache session (`prompt_cache_key` + `x-session-id`) for either:
 *   - mode: 'fix' (Deep Audit finding fix)
 *   - mode: 'transplant' (reusable module transplant into target project)
 */
export async function generatePatch({
  baseMessages,
  context,
  sessionId,
  mode = 'fix',
  finding = null,
  system = null,
  sourceProject = '',
  targetProject = '',
  language = 'en',
  reasoningEffort = 'low',
  repairFeedback = '',
  apiKey,
  signal = null,
  endpointUrl = SUBQ_CHAT_URL
}) {
  const safeMode = mode === 'transplant' ? 'transplant' : 'fix';
  const langLine = languageInstruction(language);

  const prefixMessages = Array.isArray(baseMessages) && baseMessages.length > 0
    ? baseMessages
    : [
        {
          role: 'system',
          content: `You are RepoAtlas Patch Engineer powered by SubQ Savant 1.4. ${langLine}`
        },
        {
          role: 'user',
          content: context || ''
        },
        {
          role: 'assistant',
          content: 'Context loaded. Ready to generate verified unified patches.'
        }
      ];

  let specBlock = '';
  if (safeMode === 'fix') {
    const f = finding && typeof finding === 'object' ? finding : {};
    specBlock = [
      'MODE: FIX_FINDING',
      `Target project: ${targetProject || f.project || 'target repository'}`,
      `Finding title: ${f.title || 'Security / Bug Fix'}`,
      `Severity / Category: ${f.severity || 'high'} / ${f.category || 'bug'}`,
      `Affected file & line: ${f.file || 'unknown'}:${f.line || 1}`,
      f.evidence ? `Evidence: ${f.evidence}` : '',
      f.impact ? `Impact: ${f.impact}` : '',
      f.fix ? `Recommended fix direction: ${f.fix}` : '',
      'Generate the minimal, production-safe unified git diff that resolves this finding cleanly inside the target project.'
    ]
      .filter(Boolean)
      .join('\n');
  } else {
    const s = system && typeof system === 'object' ? system : {};
    specBlock = [
      'MODE: TRANSPLANT_MODULE',
      `Source project: ${sourceProject || s.sourceProject || 'source repository'}`,
      `Target project: ${targetProject || 'target repository'}`,
      `Reusable system: ${s.name || 'Reusable Module'} (${s.category || 'infra'})`,
      s.summary ? `Summary: ${s.summary}` : '',
      Array.isArray(s.files) && s.files.length ? `Source files: ${s.files.join(', ')}` : '',
      Array.isArray(s.dependencies) && s.dependencies.length ? `Dependencies: ${s.dependencies.join(', ')}` : '',
      Array.isArray(s.envVars) && s.envVars.length ? `Env vars: ${s.envVars.join(', ')}` : '',
      s.integrationNotes ? `Integration notes: ${s.integrationNotes}` : '',
      'Transplant this reusable system into the target project by creating clean target module file(s) (--- /dev/null -> +++ b/...) and wiring imports/usage into the target project entrypoints without breaking existing behavior or leaking secrets.'
    ]
      .filter(Boolean)
      .join('\n');
  }

  const schema = JSON.stringify({
    title: 'string',
    summary: 'string',
    targetProject: 'string',
    filename: 'fix-or-transplant-slug.patch',
    filesAffected: ['relative/path/in/target/repo'],
    patch: 'diff --git a/src/example.js b/src/example.js\n--- a/src/example.js\n+++ b/src/example.js\n@@ -1,3 +1,3 @@\n ...',
    notes: ['string']
  });

  const specParts = [specBlock];
  if (repairFeedback && String(repairFeedback).trim()) {
    specParts.push(
      '',
      'PREVIOUS DRY-RUN ERROR (git apply --check):',
      String(repairFeedback).trim(),
      'Fix the context lines, blank context spaces (` `), and line numbers so `git apply --check` succeeds cleanly against the exact target file bytes on disk without any line-number prefixes.',
      'Keep reasoning brief and emit the minimal corrected unified diff only.'
    );
  }

  const taskPrompt = [
    '<patch_request>',
    specParts.join('\n'),
    '',
    'STRICT UNIFIED DIFF RULES:',
    '1. Every file path in `patch` MUST be strictly relative to the TARGET project root (`a/<relpath>`, `b/<relpath>`). Never include the project folder name prefix, never use `..`, absolute paths, `.git/`, or `.env`.',
    '2. Context lines in the loaded `<file>` tags may show `12: code` (or `12 | code`). Strip any line-number prefix completely so context lines and hunk counts match the exact real file bytes on disk.',
    '3. For brand-new files added to the target project, use `diff --git a/<rel> b/<rel>`, `--- /dev/null`, `+++ b/<rel>`, and `@@ -0,0 +1,<lines> @@`.',
    '4. Never embed real API keys, tokens, or hardcoded fallback secrets — read secrets from `process.env` and fail closed if required.',
    `5. ${langLine}`,
    `6. Respond ONLY with valid JSON matching this schema:\n${schema}`,
    '</patch_request>'
  ].join('\n');

  const buildPatchOutcome = (rawContent) => {
    const parsed = extractJson(rawContent);
    const rawPatch = parsed?.patch ? extractPatchDiff(String(parsed.patch)) : extractPatchDiff(rawContent);
    const redacted = redactSecrets(rawPatch);
    const cleanPatch = extractPatchDiff(redacted.cleaned);
    const validation = validateUnifiedPatch(cleanPatch);
    return { parsed, redacted, cleanPatch, validation };
  };

  let { content, telemetry } = await callSavant({
    apiKey,
    messages: [...prefixMessages, { role: 'user', content: taskPrompt }],
    sessionId,
    reasoningEffort,
    maxTokens: null,
    signal,
    endpointUrl
  });

  let outcome = buildPatchOutcome(content);

  // Single automatic retry reusing the same Prompt Cache session if the first reply
  // produced no valid diff (e.g. truncated JSON or reasoning-only empty content).
  if (!outcome.cleanPatch || !outcome.validation.valid) {
    const fallbackPrompt = [
      specParts.join('\n'),
      '',
      'Previous output did not yield a complete valid unified diff.',
      'Output ONLY a single fenced ```diff block containing a valid `git diff` with exact `diff --git a/<rel> b/<rel>`, `---`, `+++`, and `@@` hunk lines.',
      'No prose before or after, no JSON wrapper, no line-number prefixes, and never touch `.git/` or `.env`.'
    ].join('\n');

    const retryRes = await callSavant({
      apiKey,
      messages: [...prefixMessages, { role: 'user', content: fallbackPrompt }],
      sessionId,
      reasoningEffort,
      maxTokens: null,
      signal,
      endpointUrl
    });

    const retryOutcome = buildPatchOutcome(retryRes.content);
    telemetry = mergePatchTelemetry(telemetry, retryRes.telemetry);
    if (retryOutcome.cleanPatch && (retryOutcome.validation.valid || !outcome.cleanPatch)) {
      outcome = {
        ...retryOutcome,
        parsed: retryOutcome.parsed || outcome.parsed
      };
    }
  }

  const { parsed, redacted, cleanPatch, validation } = outcome;

  const fallbackName = `${safeMode}-${targetProject || 'repo'}.patch`;
  const filename = sanitizePatchFilename(parsed?.filename, sanitizePatchFilename(fallbackName));
  const filesAffected = validation.files.length > 0
    ? validation.files
    : Array.isArray(parsed?.filesAffected)
      ? parsed.filesAffected.map((x) => normalizeDiffPath(x)).filter(Boolean)
      : [];

  return {
    mode: safeMode,
    title: String(parsed?.title || (safeMode === 'fix' ? finding?.title : system?.name) || 'Generated Patch'),
    summary: String(parsed?.summary || ''),
    targetProject: String(parsed?.targetProject || targetProject || ''),
    filename,
    filesAffected,
    notes: Array.isArray(parsed?.notes) ? parsed.notes.map(String).slice(0, 8) : [],
    patch: cleanPatch,
    patchValid: validation.valid,
    patchErrors: validation.errors,
    redactedSecretsCount: redacted.count || 0,
    applyCommand: `git apply ${filename}`,
    telemetry
  };
}

const VALID_TRIAGE_REASONS = new Set([
  'sdk_or_tool',
  'duplicate',
  'backup',
  'scratch',
  'empty',
  'noise',
  'too_large'
]);

function cleanTriageCell(val, maxLen = 80) {
  return String(val ?? '')
    .replace(/[|\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function buildTriageSummaryText(language, { totalReviewed, keptCount, excludedCount, sdkCount, dupCount }) {
  const lang = String(language || 'en').slice(0, 2).toLowerCase();
  if (lang === 'ar') {
    return `راجع Savant ${totalReviewed} مشروعاً: الإبقاء على ${keptCount} مشروعاً نشطاً واستبعاد ${excludedCount} (${sdkCount} حزم SDK/أدوات، ${dupCount} مكررات قديمة).`;
  }
  if (lang === 'fr') {
    return `Savant a analysé ${totalReviewed} projets : ${keptCount} conservés, ${excludedCount} exclus (${sdkCount} SDK/outils, ${dupCount} doublons anciens).`;
  }
  if (lang === 'es') {
    return `Savant revisó ${totalReviewed} proyectos: ${keptCount} activos conservados y ${excludedCount} excluidos (${sdkCount} SDK/herramientas, ${dupCount} duplicados antiguos).`;
  }
  return `Savant reviewed ${totalReviewed} projects: kept ${keptCount} active repos and excluded ${excludedCount} (${sdkCount} SDK/tools, ${dupCount} older duplicates).`;
}

/**
 * Lightweight, secret-free SubQ Savant 1.4 Smart AI Triage across discovered project metadata.
 * Splits metadata into compact parallel chunks so Savant classifies SDKs/duplicates/noise reliably and fast,
 * while JS deterministically computes the 3.5M-token (4M window) recommendation set.
 */
export async function triageLocalPortfolio({
  projects = [],
  budgetTokens = 3_500_000,
  language = 'en',
  apiKey,
  signal = null
}) {
  if (!Array.isArray(projects) || projects.length === 0) {
    throw new Error('At least one discovered project is required for AI Triage.');
  }

  const wallStartedAt = Date.now();
  const capped = projects.slice(0, 150);
  const safeBudget = Math.max(100_000, Number(budgetTokens) || 3_500_000);
  const CHUNK_SIZE = 15;
  const MAX_CONCURRENCY = 5;

  const chunks = [];
  for (let i = 0; i < capped.length; i += CHUNK_SIZE) {
    chunks.push({ start: i, items: capped.slice(i, i + CHUNK_SIZE) });
  }

  const targetLangName =
    String(language || 'en').slice(0, 2).toLowerCase() === 'ar'
      ? 'Arabic'
      : String(language || 'en').slice(0, 2).toLowerCase() === 'fr'
      ? 'French'
      : String(language || 'en').slice(0, 2).toLowerCase() === 'es'
      ? 'Spanish'
      : 'English';

  const runChunk = async (chunk) => {
    const lines = chunk.items.map((p, k) => {
      const idx = chunk.start + k;
      const parent = cleanTriageCell(
        String(p?.path || '')
          .replace(/\\/g, '/')
          .split('/')
          .slice(-2, -1)[0] || '',
        48
      ) || '-';
      const name = redactSecrets(cleanTriageCell(p?.name, 64)).cleaned || `dir_${idx}`;
      const slug = redactSecrets(cleanTriageCell(p?.githubSlug, 80)).cleaned || '-';
      const tok = Math.max(0, Number(p?.estimatedTokens) || 0);
      const files = Math.max(0, Number(p?.fileCount) || 0);
      const dt = p?.latestActivityDate ? String(p.latestActivityDate).slice(0, 10) : '-';
      const stack = Array.isArray(p?.techStack)
        ? p.techStack.slice(0, 3).map((s) => cleanTriageCell(s, 24)).filter(Boolean).join(',') || '-'
        : '-';
      const top = Array.isArray(p?.topEntries)
        ? p.topEntries.slice(0, 6).map((e) => cleanTriageCell(e, 28)).filter(Boolean).join(',') || '-'
        : '-';
      const dup = p?.duplicateInfo
        ? `${cleanTriageCell(p.duplicateInfo.role, 16)}:${cleanTriageCell(p.duplicateInfo.groupId, 24)}`
        : '-';
      return `${idx}|${name}|${parent}|${slug}|${tok}|${files}|${dt}|${stack}|${dup}|${top}`;
    });

    const prompt = [
      `Classify local directories (idx|name|parent|githubSlug|tokens|files|date|stack|dupRole|topEntries). Write "detail" in ${targetLangName} (<=6 words).`,
      'Output ONLY valid JSON listing directories to EXCLUDE from the developer portfolio:',
      '{"excludedItems":[{"idx":0,"reason":"sdk_or_tool|duplicate|backup|scratch|empty|noise","detail":"short reason"}]}',
      'Rules:',
      '- sdk_or_tool: third-party SDKs, compilers, language runtimes, server bundles, or installed tools (e.g., Flutter SDK, Android SDK, phpMyAdmin, XAMPP/Laragon, toolchains, vendor installs).',
      '- duplicate: older/stale duplicate copies. ANY entry whose dupRole starts with "older_duplicate:" MUST be excluded with reason "duplicate" (the newest copy already exists in the portfolio or another chunk).',
      '- backup: backup/archive/old snapshot copies.',
      '- scratch: tiny throwaway/test/demo folders (<=5 files or obvious quick tests). Note: Antigravity IDE stores real user projects inside a folder named "scratch" (~/.gemini/antigravity/scratch); NEVER exclude a substantial project (>5 files) solely because its parent folder is named "scratch".',
      '- empty: <=2 files or no meaningful source code.',
      '- noise: non-project system/config/cache folders.',
      '- Do NOT sum tokens or list kept projects. Keep internal reasoning extremely brief.',
      '',
      ...lines
    ].join('\n');

    const { content, usage } = await callSavant({
      apiKey,
      messages: [{ role: 'user', content: prompt }],
      reasoningEffort: 'low',
      responseFormat: { type: 'json_object' },
      maxTokens: null,
      timeoutMs: 180_000,
      stream: true,
      signal
    });

    const parsed = extractJson(content);
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.excludedItems)) {
      throw new Error('Malformed JSON from Savant triage chunk');
    }
    return { excludedItems: parsed.excludedItems, usage: usage || {} };
  };

  // Run chunks with bounded concurrency (MAX_CONCURRENCY = 5)
  const chunkResults = new Array(chunks.length);
  let nextIdx = 0;
  let validChunks = 0;
  let lastChunkErr = null;

  const worker = async () => {
    while (true) {
      if (signal?.aborted) throw createAbortError();
      const myIdx = nextIdx++;
      if (myIdx >= chunks.length) break;
      try {
        chunkResults[myIdx] = await runChunk(chunks[myIdx]);
        validChunks += 1;
      } catch (err) {
        if (signal?.aborted || err?.name === 'AbortError' || err?.message === 'Request cancelled.') {
          throw createAbortError();
        }
        lastChunkErr = err;
        chunkResults[myIdx] = null;
      }
    }
  };

  const workers = Array.from({ length: Math.min(MAX_CONCURRENCY, chunks.length) }, () => worker());
  await Promise.all(workers);

  if (validChunks === 0) {
    throw lastChunkErr?.message?.includes('API')
      ? lastChunkErr
      : new Error('SubQ Savant AI Triage failed to return valid JSON. Please retry.');
  }

  const mergedUsage = {
    prompt_tokens: 0,
    completion_tokens: 0,
    total_tokens: 0,
    prompt_tokens_details: { cached_tokens: 0 }
  };

  const excludedItems = [];
  const seenEx = new Set();

  for (const res of chunkResults) {
    if (!res) continue;
    mergedUsage.prompt_tokens += Number(res.usage?.prompt_tokens || 0);
    mergedUsage.completion_tokens += Number(res.usage?.completion_tokens || 0);
    mergedUsage.total_tokens += Number(res.usage?.total_tokens || 0);
    mergedUsage.prompt_tokens_details.cached_tokens += Number(
      res.usage?.prompt_tokens_details?.cached_tokens || 0
    );

    for (const item of res.excludedItems) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const idx = Number.parseInt(String(item.idx), 10);
      if (!Number.isInteger(idx) || idx < 0 || idx >= capped.length || seenEx.has(idx)) continue;
      seenEx.add(idx);
      const rawReason = String(item?.reason || 'noise').trim();
      const reason = VALID_TRIAGE_REASONS.has(rawReason) ? rawReason : 'noise';
      excludedItems.push({
        idx,
        name: capped[idx].name,
        path: capped[idx].path,
        estimatedTokens: capped[idx].estimatedTokens || 0,
        reason,
        detail: String(item?.detail || '')
      });
    }
  }

  // Deterministic kept & recommended sets (all real active user repos remain available; Auto-Split handles 4M batches)
  const keptIndices = [];
  for (let i = 0; i < capped.length; i += 1) {
    if (!seenEx.has(i)) keptIndices.push(i);
  }

  const keptTotalTokens = keptIndices.reduce(
    (sum, idx) => sum + Math.max(0, Number(capped[idx]?.estimatedTokens) || 0),
    0
  );
  const keptPaths = keptIndices.map((idx) => capped[idx].path);
  const keptCount = keptPaths.length;
  const keptTokens = keptTotalTokens;

  const recommendedIndices = keptIndices;
  const recommendedPaths = keptPaths;
  const recommendedTokens = keptTotalTokens;

  // Detect obvious multi-repo product groups deterministically via shared githubSlug/package/name clusters
  const groupBuckets = new Map();
  for (const idx of keptIndices) {
    const p = capped[idx];
    const baseKey = String(p?.name || '')
      .toLowerCase()
      .replace(/[-_](?:web|api|server|client|frontend|backend|app|mobile|admin|ui|core)$/i, '')
      .trim();
    if (!baseKey || baseKey.length < 3) continue;
    const arr = groupBuckets.get(baseKey) || [];
    arr.push(idx);
    groupBuckets.set(baseKey, arr);
  }
  const lang2 = String(language || 'en').slice(0, 2).toLowerCase();
  const familyReason =
    lang2 === 'ar'
      ? 'تشابه التسمية والبنية'
      : lang2 === 'fr'
      ? 'Famille de dépôts liés'
      : lang2 === 'es'
      ? 'Familia de repositorios relacionados'
      : 'Related repo family';
  const productGroups = [];
  for (const [key, idxs] of groupBuckets) {
    if (idxs.length >= 2) {
      productGroups.push({
        name: key,
        reason: familyReason,
        paths: idxs.map((idx) => capped[idx].path),
        names: idxs.map((idx) => capped[idx].name)
      });
    }
  }

  const sdkCount = excludedItems.filter((x) => x.reason === 'sdk_or_tool').length;
  const dupCount = excludedItems.filter((x) => x.reason === 'duplicate').length;
  const summary = buildTriageSummaryText(language, {
    totalReviewed: capped.length,
    keptCount: keptIndices.length,
    excludedCount: excludedItems.length,
    sdkCount,
    dupCount
  });

  const telemetry = computeTelemetry(mergedUsage, Date.now() - wallStartedAt);

  return {
    triage: {
      summary,
      totalReviewed: capped.length,
      keptPaths,
      keptCount,
      keptTokens,
      recommendedPaths,
      recommendedCount: recommendedPaths.length,
      recommendedTokens,
      budgetTokens: safeBudget,
      fitsSingle4mWindow: recommendedTokens > 0 && recommendedTokens <= safeBudget,
      truncatedProjectsCount: Math.max(0, projects.length - capped.length),
      failedChunks: chunks.length - validChunks,
      excludedItems,
      productGroups
    },
    telemetry
  };
}
