import https from 'node:https';
import { packProjects, redactSecrets, estimateBpeTokens } from './packer.js';

export const SNAP_API_URL = 'https://api.subq.ai/v1/systemone';
export const SNAP_MODEL = 'subq-snap-1.3';
export const SNAP_MAX_TOKENS = 384_000;
export const SNAP_INPUT_PRICE_PER_M = 0.04;

const snapAgent = new https.Agent({ keepAlive: true, maxSockets: 8 });

export const LAUNCH_GATE_QUESTIONS = {
  production_ready: {
    type: 'noul',
    instructions: 'Is this repository ready to deploy to production right now?',
    criteria: {
      true: 'Complete implementation, clean error handling, no critical blockers or stubbed routes',
      false: 'Missing routes, TODO stubs, security issues, broken config, or deprecated/incomplete code'
    }
  },
  needs_deep_security_xray: {
    type: 'noul',
    instructions: 'Does this repository require a deep security X-ray audit before release?',
    criteria: {
      true: 'Handles auth, webhooks, billing, user input, crypto, or shows potential security risks',
      false: 'Static/simple utility with minimal attack surface and clean implementation'
    }
  },
  recommended_action: {
    type: 'choice',
    instructions: 'What is the single best immediate engineering action for this repository?',
    criteria: {
      ship_now: 'Ready for production deployment as-is',
      fix_blockers: 'Active project with specific bugs, missing endpoints, or security gaps to fix before launch',
      salvage_and_archive: 'Deprecated or dead repo containing reusable utilities worth extracting before archiving',
      refactor_first: 'Working prototype needing major architectural cleanup or testing before scaling'
    }
  },
  security_risk: {
    type: 'score',
    instructions: 'How severe is the security risk in this repository?',
    criteria: [
      'Low risk: no sensitive attack surface or properly hardened',
      'Moderate risk: missing some validations, rate limiting, or edge-case hardening',
      'High risk: auth/webhook/payment/injection vulnerabilities or unsafe secret handling'
    ]
  },
  code_maturity: {
    type: 'score',
    instructions: 'How mature and complete is the codebase?',
    criteria: [
      'Early scaffold or deprecated stub',
      'Functional prototype with gaps or TODOs',
      'Production-grade architecture with clear structure and reliability'
    ]
  }
};

/**
 * Build a secret-redacted payload for SubQ Snap 1.3 System One Decisions API.
 * Enforces an upper character bound well within Snap's 384K-token context window.
 */
export function buildSnapPayload({
  stateText,
  questions = LAUNCH_GATE_QUESTIONS,
  maxChars = 750_000
}) {
  const cleaned = redactSecrets(String(stateText || '')).cleaned;
  let bounded =
    cleaned.length > maxChars
      ? `${cleaned.slice(0, maxChars)}\n\n[TRUNCATED_FOR_SNAP_384K_WINDOW]`
      : cleaned;
  const estTokens = estimateBpeTokens(bounded);
  if (estTokens > 340_000 && bounded.length > 0) {
    const safeLen = Math.max(1000, Math.floor(bounded.length * (330_000 / estTokens)));
    bounded = `${bounded.slice(0, safeLen)}\n\n[TRUNCATED_FOR_SNAP_384K_WINDOW]`;
  }
  return {
    model: SNAP_MODEL,
    state: bounded,
    questions
  };
}

/**
 * Compute SubQ Snap 1.3 cost telemetry ($0.04 / 1M input tokens, $0 output tokens).
 */
export function computeSnapTelemetry(usage = {}, durationMs = 0) {
  const inputTokens = Math.max(0, Number(usage?.input_tokens ?? usage?.prompt_tokens ?? 0));
  const outputTokens = Math.max(0, Number(usage?.output_tokens ?? 0));
  const costUsd = Number(((inputTokens / 1_000_000) * SNAP_INPUT_PRICE_PER_M).toFixed(7));
  return {
    model: SNAP_MODEL,
    inputTokens,
    outputTokens,
    durationMs: Math.max(0, Math.round(Number(durationMs) || 0)),
    costUsd
  };
}

/**
 * Normalize SubQ System One answers (noul / choice / score) into clean UI-ready metrics.
 */
export function parseSnapAnswers(answers = {}, questions = LAUNCH_GATE_QUESTIONS) {
  const out = {};
  for (const [key, qDef] of Object.entries(questions)) {
    const raw = answers?.[key];
    const type = raw?.type || qDef?.type;
    if (type === 'noul') {
      const prob = Math.max(0, Math.min(1, Number(raw?.noul ?? 0)));
      const conf =
        typeof raw?.confidence === 'number'
          ? Math.max(0, Math.min(1, raw.confidence))
          : Math.abs(prob - 0.5) * 2;
      out[key] = {
        type: 'noul',
        value: prob >= 0.5,
        probability: Number(prob.toFixed(4)),
        probabilityPct: Math.round(prob * 100),
        confidencePct: Math.round(conf * 100)
      };
    } else if (type === 'choice') {
      const probs = raw?.probabilities && typeof raw.probabilities === 'object' ? raw.probabilities : {};
      let choice = raw?.choice || '';
      if (!choice) {
        let best = -1;
        for (const [k, v] of Object.entries(probs)) {
          if (Number(v) > best) {
            best = Number(v);
            choice = k;
          }
        }
      }
      const choiceProb = Math.max(0, Math.min(1, Number(probs[choice] ?? 0)));
      const conf = Math.max(0, Math.min(1, Number(raw?.confidence ?? choiceProb)));
      out[key] = {
        type: 'choice',
        choice,
        probabilities: probs,
        choiceProbabilityPct: Math.round(choiceProb * 100),
        confidencePct: Math.round(conf * 100)
      };
    } else if (type === 'score') {
      const criteriaLen = Array.isArray(qDef?.criteria) ? qDef.criteria.length : 3;
      const maxScore = Math.max(1, criteriaLen - 1);
      const score = Math.max(0, Math.min(maxScore, Number(raw?.score ?? 0)));
      const normalizedPct = Math.round((score / maxScore) * 100);
      const conf = Math.max(0, Math.min(1, Number(raw?.confidence ?? 0)));
      out[key] = {
        type: 'score',
        score: Number(score.toFixed(2)),
        maxScore,
        normalizedPct,
        legend: raw?.legend && typeof raw.legend === 'object' ? raw.legend : {},
        probabilities: raw?.probabilities && typeof raw.probabilities === 'object' ? raw.probabilities : {},
        confidencePct: Math.round(conf * 100)
      };
    }
  }
  return out;
}

/**
 * Call SubQ Snap 1.3 System One API using native node:https with persistent keep-alive.
 */
export async function callSnap({
  apiKey,
  stateText,
  questions = LAUNCH_GATE_QUESTIONS,
  timeoutMs = 30_000,
  signal = null
}) {
  if (!apiKey || !String(apiKey).trim()) {
    throw new Error('SUBQ_API_KEY is missing. Add your SubQ API key in Settings.');
  }

  const payload = buildSnapPayload({ stateText, questions });
  const bodyStr = JSON.stringify(payload);
  const endpoint = new URL(SNAP_API_URL);

  const controller = new AbortController();
  let timedOut = false;
  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : null;

  const onExternalAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      if (timer) clearTimeout(timer);
      const err = new Error('Request cancelled.');
      err.name = 'AbortError';
      throw err;
    }
    signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const startedAt = Date.now();
  try {
    const res = await new Promise((resolve, reject) => {
      const req = https.request(
        {
          hostname: endpoint.hostname,
          port: endpoint.port || 443,
          path: `${endpoint.pathname}${endpoint.search}`,
          method: 'POST',
          agent: snapAgent,
          signal: controller.signal,
          headers: {
            Authorization: `Bearer ${String(apiKey).trim()}`,
            'Content-Type': 'application/json',
            'Content-Length': String(Buffer.byteLength(bodyStr, 'utf8')),
            Accept: 'application/json'
          }
        },
        resolve
      );
      req.on('error', reject);
      req.write(bodyStr);
      req.end();
    });

    const chunks = [];
    for await (const chunk of res) chunks.push(chunk);
    const durationMs = Date.now() - startedAt;
    const rawBody = Buffer.concat(chunks).toString('utf8');

    if ((res.statusCode || 0) < 200 || (res.statusCode || 0) >= 300) {
      let msg = rawBody.slice(0, 350);
      try {
        const parsedErr = JSON.parse(rawBody);
        msg = parsedErr.error?.message || parsedErr.message || msg;
      } catch {
        // keep snippet
      }
      throw new Error(`SubQ Snap API error (${res.statusCode}): ${msg}`);
    }

    const data = JSON.parse(rawBody || '{}');
    const rawAnswers = data.answers || {};
    const decisions = parseSnapAnswers(rawAnswers, questions);
    const usage = data.usage || {};
    const telemetry = computeSnapTelemetry(usage, durationMs);

    return {
      model: data.model || SNAP_MODEL,
      rawAnswers,
      decisions,
      usage,
      telemetry
    };
  } catch (err) {
    if (err?.name === 'AbortError' || err?.code === 'ABORT_ERR') {
      if (timedOut) {
        throw new Error(`SubQ Snap API timed out after ${Math.round(timeoutMs / 1000)}s.`);
      }
      const abortErr = new Error('Request cancelled.');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onExternalAbort);
  }
}

/**
 * Evaluate a list of repositories in parallel batches using SubQ Snap 1.3 Launch Gate.
 */
export async function evaluateProjectsWithSnap({
  projects = [],
  apiKey,
  maxProjects = 30,
  concurrency = 5,
  signal = null
}) {
  if (!Array.isArray(projects) || projects.length === 0) {
    throw new Error('Select at least one project to run Snap 1.3 Launch Gate.');
  }
  if (!apiKey || !String(apiKey).trim()) {
    throw new Error('SUBQ_API_KEY is missing. Add your SubQ API key in Settings.');
  }

  const wallStart = Date.now();
  const target = projects.slice(0, Math.max(1, maxProjects));
  const results = new Array(target.length);
  let nextIdx = 0;
  let okCount = 0;
  let lastErr = null;

  const evaluateOne = async (proj) => {
    const packed = await packProjects([proj], {
      maxTokens: 240_000,
      includeLineNumbers: false,
      mode: 'single'
    });
    const isGithubProj = proj.source === 'github' || String(proj.id || '').startsWith('gh:');
    const ghFullName = proj.fullName || (isGithubProj ? proj.githubSlug || '' : '');
    const localOnlyPath = isGithubProj ? '' : (proj.path || '');
    const header = [
      `Repository: ${proj.name || ghFullName || 'repo'}`,
      `Type: ${proj.projectType || 'unknown'}`,
      `TechStack: ${(proj.techStack || []).join(', ') || 'unknown'}`,
      `Files: ${proj.fileCount ?? packed.totalFiles ?? 0}`,
      `HasReadme: ${Boolean(proj.hasReadme)}`,
      `HasTests: ${Boolean(proj.hasTests)}`,
      `TODOs: ${proj.todoCount ?? 0}`,
      `LastActivity: ${proj.latestActivityDate ? String(proj.latestActivityDate).slice(0, 10) : 'unknown'}`
    ].join('\n');

    const stateText = `${header}\n\n${packed.context || ''}`;
    const snapRes = await callSnap({ apiKey, stateText, signal });
    return {
      ok: true,
      id: proj.id || localOnlyPath || ghFullName || proj.name,
      name: proj.name || ghFullName || 'repo',
      path: localOnlyPath,
      fullName: ghFullName,
      estimatedTokens: packed.estimatedTokens || 0,
      redactedCount: packed.redactedPatternsCount || 0,
      decisions: snapRes.decisions,
      telemetry: snapRes.telemetry
    };
  };

  const worker = async () => {
    while (true) {
      if (signal?.aborted) {
        const err = new Error('Request cancelled.');
        err.name = 'AbortError';
        throw err;
      }
      const idx = nextIdx++;
      if (idx >= target.length) break;
      const proj = target[idx];
      try {
        results[idx] = await evaluateOne(proj);
        okCount += 1;
      } catch (err) {
        if (err?.name === 'AbortError' || signal?.aborted) throw err;
        lastErr = err;
        const isGithubProj = proj.source === 'github' || String(proj.id || '').startsWith('gh:');
        const ghFullName = proj.fullName || (isGithubProj ? proj.githubSlug || '' : '');
        const localOnlyPath = isGithubProj ? '' : (proj.path || '');
        results[idx] = {
          ok: false,
          id: proj.id || localOnlyPath || ghFullName || proj.name,
          name: proj.name || ghFullName || 'repo',
          path: localOnlyPath,
          fullName: ghFullName,
          error: err?.message || 'Snap evaluation failed'
        };
      }
    }
  };

  const workerCount = Math.min(Math.max(1, concurrency), target.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  if (okCount === 0) {
    throw lastErr || new Error('SubQ Snap 1.3 Launch Gate failed for all selected repositories.');
  }

  const wallMs = Date.now() - wallStart;
  const okItems = results.filter((r) => r && r.ok);
  const totalInputTokens = okItems.reduce((s, r) => s + (r.telemetry?.inputTokens || 0), 0);
  const sumDurationMs = okItems.reduce((s, r) => s + (r.telemetry?.durationMs || 0), 0);
  const avgSnapMs = okItems.length > 0 ? Math.round(sumDurationMs / okItems.length) : 0;
  const totalCostUsd = Number(((totalInputTokens / 1_000_000) * SNAP_INPUT_PRICE_PER_M).toFixed(7));

  const counts = {
    ship_now: 0,
    fix_blockers: 0,
    salvage_and_archive: 0,
    refactor_first: 0,
    productionReadyCount: 0,
    needsXrayCount: 0
  };
  for (const r of okItems) {
    const act = r.decisions?.recommended_action?.choice;
    if (act && Object.hasOwn(counts, act)) counts[act] += 1;
    if (r.decisions?.production_ready?.value) counts.productionReadyCount += 1;
    if (r.decisions?.needs_deep_security_xray?.value) counts.needsXrayCount += 1;
  }

  return {
    results,
    summary: {
      model: SNAP_MODEL,
      totalEvaluated: okItems.length,
      failedCount: results.length - okItems.length,
      wallMs,
      avgSnapMs,
      totalInputTokens,
      totalOutputTokens: 0,
      totalCostUsd,
      counts
    }
  };
}
