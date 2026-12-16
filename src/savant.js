export const SUBQ_CHAT_URL = 'https://api.subq.ai/v1/chat/completions';
export const SAVANT_MODEL = 'subq-savant-1.4';

/**
 * Build a SubQ Savant 1.4 request payload.
 * Strictly omits `temperature` (SubQ rejects any non-1 value with 400 unsupported_value).
 */
export function buildSavantPayload({
  messages,
  sessionId = '',
  reasoningEffort = 'low',
  maxTokens = 16384,
  stream = false
}) {
  const payload = {
    model: SAVANT_MODEL,
    messages,
    max_tokens: maxTokens,
    reasoning_effort: reasoningEffort
  };
  if (sessionId) {
    payload.prompt_cache_key = sessionId;
  }
  if (stream) {
    payload.stream = true;
    payload.stream_options = { include_usage: true };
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
  onChunk = null,
  signal = null
}) {
  if (!apiKey || !apiKey.trim()) {
    throw new Error('SUBQ_API_KEY is missing. Add your SubQ API key in Settings.');
  }

  const payload = buildSavantPayload({ messages, sessionId, reasoningEffort, maxTokens, stream });
  const headers = {
    Authorization: `Bearer ${apiKey.trim()}`,
    'Content-Type': 'application/json'
  };
  if (sessionId) {
    headers['x-session-id'] = sessionId;
  }

  const controller = new AbortController();
  let timedOut = false;
  const timer = timeoutMs > 0
    ? setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs)
    : null;

  const onExternalAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      if (timer) clearTimeout(timer);
      throw new Error('Request cancelled.');
    }
    signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const startedAt = Date.now();
  try {
    const res = await fetch(SUBQ_CHAT_URL, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal
    });

    const ctype = (res.headers.get('content-type') || '').toLowerCase();

    if (!res.ok) {
      const rawErr = await res.text();
      let errMsg = rawErr.slice(0, 400);
      try {
        const parsed = JSON.parse(rawErr);
        errMsg = parsed.error?.message || parsed.message || errMsg;
      } catch {
        // keep raw text snippet
      }
      throw new Error(`SubQ Savant API error (${res.status}): ${errMsg}`);
    }

    if (ctype.includes('text/event-stream') && res.body) {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      let content = '';
      let reasoningChars = 0;
      let usage = {};
      let ttftMs = 0;
      let lastReportAt = 0;

      const processLine = (line) => {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith(':')) return;
        if (!trimmed.startsWith('data:')) return;
        const rawData = trimmed.slice(5).trim();
        if (!rawData || rawData === '[DONE]') return;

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
        const delta = chunk.choices?.[0]?.delta;
        if (delta) {
          if (typeof delta.content === 'string' && delta.content.length > 0) {
            if (!ttftMs) ttftMs = Date.now() - startedAt;
            content += delta.content;
          }
          const rDelta = delta.reasoning_content || delta.reasoning;
          if (typeof rDelta === 'string' && rDelta.length > 0) {
            if (!ttftMs) ttftMs = Date.now() - startedAt;
            reasoningChars += rDelta.length;
          }
          const now = Date.now();
          if (onChunk && ttftMs > 0 && (now - lastReportAt >= 400 || lastReportAt === 0)) {
            lastReportAt = now;
            onChunk({ contentChars: content.length, reasoningChars, ttftMs });
          }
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
          processLine(line);
        }
      }
      if (buf.trim()) processLine(buf);

      const durationMs = Date.now() - startedAt;
      if (onChunk && ttftMs > 0) {
        onChunk({ contentChars: content.length, reasoningChars, ttftMs });
      }
      const telemetry = computeTelemetry(usage, durationMs);
      return { content, usage, telemetry };
    }

    const durationMs = Date.now() - startedAt;
    const rawBody = await res.text();
    const data = JSON.parse(rawBody);
    const content = data.choices?.[0]?.message?.content ?? '';
    const usage = data.usage ?? {};
    const telemetry = computeTelemetry(usage, durationMs);

    return { content, usage, telemetry };
  } catch (err) {
    if (err?.name === 'AbortError') {
      if (timedOut) {
        throw new Error(`SubQ Savant API timed out after ${Math.round(timeoutMs / 1000)}s.`);
      }
      throw new Error('Request cancelled.');
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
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
    try {
      return JSON.parse(fenceMatch[1].trim());
    } catch {
      // continue
    }
  }

  const firstObj = trimmed.indexOf('{');
  const lastObj = trimmed.lastIndexOf('}');
  if (firstObj !== -1 && lastObj > firstObj) {
    try {
      return JSON.parse(trimmed.slice(firstObj, lastObj + 1));
    } catch {
      // continue
    }
  }

  return null;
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
      const desc = p.localDescription ? `, desc: "${p.localDescription}"` : '';
      return `- ${p.name} (path: ${p.path || ''}, github: ${p.githubSlug || 'local_only'}, type: ${p.projectType || 'library'}, platforms: [${platforms}], online: [${services}], updated: ${p.latestActivityDate || 'unknown'}, AI tools: ${(p.aiTools || []).join(', ') || 'none'}, branch: ${p.branch || 'none'}, dirty: ${p.dirtyCount ?? 0}, todos: ${p.todoCount ?? 0}${dupHint}${desc})`;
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
          projectType: 'web | mobile | desktop | backend | ai_agent | extension | cli | library',
          targetPlatforms: ['string'],
          onlineServices: ['string'],
          concept: 'string (what the product is and actually does)',
          realFeatures: ['string'],
          mockOrMissing: ['string'],
          priorityBucket: 'quick_win | worth_finishing | code_mine | safe_to_archive',
          status: 'ready | incomplete | dead | archived',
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
          priorityBucket: 'quick_win | worth_finishing | code_mine | safe_to_archive',
          status: 'ready | incomplete | dead | archived',
          readinessPct: 0,
          blockers: ['string'],
          nextSteps: ['string']
        }
      ]
    })
  };

  const instructions = {
    catalog:
      'LENS = catalog (Product & Portfolio Intelligence, NOT deep security bug hunting). Focus on WHAT each project actually is, its core concept, working features vs mocked/missing parts, platforms (Web, React Native, Flutter, Desktop, API, etc.), real online service bindings (Cloudflare, Supabase, Firebase, Google Cloud, Vercel, AI Studio, Nabra, Stripe, etc.), priorityBucket (quick_win vs worth_finishing vs code_mine vs safe_to_archive), reusableSystems ready to pull into new projects, duplicateGroups comparison, and integration opportunities.',
    templates:
      'LENS = templates (Reusable Systems Extraction & Copy Comparison). Deeply extract every production-grade reusable system (auth, billing, i18n, theme, AI client, TTS/video pipeline, Supabase wrappers, etc.) with exact relative file paths in files[], npm/pip dependencies[], ENV_VAR names only, and clear integrationNotes for Claude Sonnet. Also deeply compare similar/duplicate projects side-by-side to fill duplicateGroups[].',
    audit:
      'LENS = audit (Dedicated Security, Bugs, Dead Code & Architecture Audit). Inspect the cached repositories thoroughly for security flaws, exposed secrets/auth gaps, logic bugs, broken links, doc-vs-code drift, dead code, and test gaps with exact file paths and line numbers.',
    launch:
      'LENS = launch (Production & Launch Readiness Review). Evaluate UX polish, mobile responsiveness, RTL/LTR & i18n, error handling, env/deploy configs, SEO, and return concrete blockers, shipChecklist items, and release readiness.'
  };

  return [
    `<lens_request lens="${lens}">`,
    instructions[lens],
    langLine,
    'Respond ONLY with valid JSON matching this exact schema:',
    schemas[lens],
    '</lens_request>'
  ].join('\n\n');
}

/**
 * Analyze an entire multi-repo portfolio in ONE Savant 1.4 4M-token context call.
 * Uses a stable prefix (system + context + metadata) so subsequent lenses hit Prompt Cache.
 */
export async function analyzePortfolio({
  context,
  projectsMeta = [],
  lens = 'catalog',
  language = 'en',
  reasoningEffort = 'low',
  sessionId,
  apiKey,
  onChunk = null,
  signal = null
}) {
  const activeLens = normalizeLens(lens);

  // Constant prefix across all lenses so prompt_cache_key achieves full context cache hits
  const systemPrompt = [
    'You are RepoAtlas Portfolio Brain powered by SubQ Savant 1.4 (4M-token context).',
    'You inspect ALL provided projects simultaneously in one context window — without RAG or chunking.',
    'Follow the specific <lens_request> at the end of the user prompt strictly, cite exact relative file paths and line numbers visible in the XML, never invent keys/secrets, and respond ONLY with valid JSON.'
  ].join('\n\n');

  const metaSummary = buildPortfolioMetaSummary(projectsMeta);
  const stablePrefix = `${context}\n\n<detected_metadata>\n${metaSummary}\n</detected_metadata>`;
  const lensBlock = buildLensTaskPrompt(activeLens, language);
  const userPrompt = `${stablePrefix}\n\n${lensBlock}`;

  const messages = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userPrompt }
  ];

  const { content, telemetry } = await callSavant({
    apiKey,
    messages,
    sessionId,
    reasoningEffort,
    maxTokens: 16384,
    onChunk,
    signal
  });

  const parsed = extractJson(content);
  const analysis = parsed
    ? { lens: activeLens, ...parsed }
    : {
        lens: activeLens,
        parseWarning: true,
        summary: content.slice(0, 1200) || 'Analysis completed (unstructured response).',
        portfolioScore: 50,
        healthScore: 50,
        readinessVerdict: '',
        projects: projectsMeta.map((p) => ({
          name: p.name,
          projectType: p.projectType || 'library',
          targetPlatforms: p.targetPlatforms || [],
          onlineServices: p.onlineServices || [],
          concept: p.localDescription || '',
          realFeatures: [],
          mockOrMissing: [],
          priorityBucket: 'worth_finishing',
          status: 'incomplete',
          readinessPct: 50,
          aiTools: p.aiTools || [],
          summary: 'Fallback summary — Savant returned unstructured output; inspect rawFallback.',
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
    sessionId,
    apiKey,
    onChunk,
    signal
  });
}

/**
 * Deep X-Ray & Architecture Map of a single repository in ONE Savant 1.4 call.
 */
export async function inspectSingleRepo({
  context,
  projectMeta = {},
  language = 'en',
  reasoningEffort = 'high',
  sessionId,
  apiKey,
  onChunk = null,
  signal = null
}) {
  const systemPrompt = [
    'You are RepoAtlas Deep Repo X-Ray powered by SubQ Savant 1.4 (4M-token context).',
    'You receive the ENTIRE repository in a single context window so you can map every architectural layer, trace module boundaries, and catch silent bugs, security flaws, broken links, doc-vs-code drift, dead code, and test gaps with exact file paths and line numbers.',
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

  const userPrompt = `${context}\n\n<xray_request>\nProject: ${projectMeta.name || 'repository'}\nAI tools detected: ${(projectMeta.aiTools || []).join(', ') || 'none'}\nTech stack: ${(projectMeta.techStack || []).join(', ') || 'unknown'}\n\nPerform a complete architecture map and deep audit of this repository. Return strictly valid JSON.\n</xray_request>`;

  const messages = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userPrompt }
  ];

  const { content, telemetry } = await callSavant({
    apiKey,
    messages,
    sessionId,
    reasoningEffort,
    maxTokens: 16384,
    onChunk,
    signal
  });

  const parsed = extractJson(content);
  const analysis = parsed || {
    parseWarning: true,
    summary: content.slice(0, 1200) || 'Inspection completed (unstructured response).',
    healthScore: 50,
    readinessVerdict: 'Needs review (unstructured response)',
    architecture: { layers: [], nodes: [], edges: [] },
    findings: [],
    shipChecklist: [],
    rawFallback: content
  };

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
    maxTokens: 8192,
    signal
  });

  return {
    answer: content,
    telemetry
  };
}
