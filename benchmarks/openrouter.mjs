import https from 'node:https';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnvText } from '../src/env.js';
import { extractJson } from '../src/savant.js';
import { scoreFindings } from './scorer.mjs';

const BENCH_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(BENCH_DIR, '..');
const OPENROUTER_CHAT_URL = 'https://openrouter.ai/api/v1/chat/completions';
const OPENROUTER_MODELS_URL = 'https://openrouter.ai/api/v1/models';

export async function getOpenRouterApiKey() {
  const fromEnv = (process.env.OPENROUTER_API_KEY || '').trim();
  if (fromEnv) return fromEnv;
  try {
    const raw = await fs.readFile(path.join(ROOT_DIR, '.env'), 'utf8');
    const parsed = parseEnvText(raw);
    return (parsed.OPENROUTER_API_KEY || '').trim();
  } catch {
    return '';
  }
}

export async function fetchOpenRouterCatalog(competitors = []) {
  const want = new Set(competitors.map((c) => c.id));
  const map = new Map();
  try {
    const res = await fetch(OPENROUTER_MODELS_URL, {
      signal: AbortSignal.timeout(15_000),
      headers: { Accept: 'application/json' }
    });
    if (!res.ok) return map;
    const data = await res.json();
    for (const m of data?.data || []) {
      if (want.has(m.id)) {
        map.set(m.id, {
          id: m.id,
          name: m.name || m.id,
          contextLength: Number(m.context_length) || 0,
          promptPricePerToken: Number(m.pricing?.prompt || 0),
          completionPricePerToken: Number(m.pricing?.completion || 0)
        });
      }
    }
  } catch {
    // non-fatal; fall back to publishedContext
  }
  return map;
}

function postOpenRouterJson({ apiKey, payload, timeoutMs = 120_000 }) {
  return new Promise((resolve, reject) => {
    const endpoint = new URL(OPENROUTER_CHAT_URL);
    const bodyStr = JSON.stringify(payload);
    const req = https.request(
      {
        hostname: endpoint.hostname,
        port: endpoint.port || 443,
        path: `${endpoint.pathname}${endpoint.search}`,
        method: 'POST',
        timeout: timeoutMs,
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'Content-Length': String(Buffer.byteLength(bodyStr, 'utf8')),
          'HTTP-Referer': 'https://github.com/bmubook/repo-atlas',
          'X-Title': 'RepoAtlas Benchmark'
        }
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          let parsed = null;
          try {
            parsed = JSON.parse(raw);
          } catch {
            // keep raw
          }
          resolve({
            status: res.statusCode || 0,
            raw,
            data: parsed
          });
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error(`OpenRouter request timed out after ${Math.round(timeoutMs / 1000)}s`));
    });
    req.on('error', reject);
    req.write(bodyStr);
    req.end();
  });
}

export async function probeFullContextOverflow({ apiKey, modelId, systemPrompt, userPrompt, estimatedTokens }) {
  try {
    const res = await postOpenRouterJson({
      apiKey,
      timeoutMs: 60_000,
      payload: {
        model: modelId,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ],
        max_tokens: 16
      }
    });
    const ok = res.status >= 200 && res.status < 300 && !res.data?.error;
    const errMsg = res.data?.error?.message || res.data?.message || (ok ? '' : res.raw.slice(0, 260));
    return {
      attemptedTokens: estimatedTokens,
      httpStatus: res.status,
      rejected: !ok,
      errorMessage: String(errMsg || '').slice(0, 260)
    };
  } catch (err) {
    return {
      attemptedTokens: estimatedTokens,
      httpStatus: 0,
      rejected: true,
      errorMessage: String(err?.message || 'Request failed').slice(0, 260)
    };
  }
}

export async function runOpenRouterCompetitor({
  apiKey,
  competitor,
  catalogEntry = null,
  fullSystemPrompt,
  fullUserPrompt,
  fullEstimatedTokens,
  themePrompts,
  faults,
  controls,
  repoPathMap
}) {
  const overflowProbe = await probeFullContextOverflow({
    apiKey,
    modelId: competitor.id,
    systemPrompt: fullSystemPrompt,
    userPrompt: fullUserPrompt,
    estimatedTokens: fullEstimatedTokens
  });

  const ragFindings = [];
  const ragControls = [];
  let promptTokens = 0;
  let completionTokens = 0;
  let durationMs = 0;
  let totalCostUsd = 0;
  let apiErrors = [];

  const inPrice = catalogEntry?.promptPricePerToken ?? 0;
  const outPrice = catalogEntry?.completionPricePerToken ?? 0;

  for (const tp of themePrompts) {
    const startedAt = Date.now();
    try {
      const res = await postOpenRouterJson({
        apiKey,
        timeoutMs: 180_000,
        payload: {
          model: competitor.id,
          messages: tp.messages
        }
      });
      durationMs += Date.now() - startedAt;
      if (res.status < 200 || res.status >= 300 || res.data?.error) {
        apiErrors.push(`${tp.themeName}: HTTP ${res.status} ${res.data?.error?.message || ''}`.trim());
        continue;
      }
      const usage = res.data?.usage || {};
      const pt = Number(usage.prompt_tokens || 0);
      const ct = Number(usage.completion_tokens || 0);
      promptTokens += pt;
      completionTokens += ct;
      if (typeof usage.cost === 'number') {
        totalCostUsd += usage.cost;
      } else {
        totalCostUsd += pt * inPrice + ct * outPrice;
      }

      const content = res.data?.choices?.[0]?.message?.content || '';
      const parsed = extractJson(content);
      if (Array.isArray(parsed?.findings)) ragFindings.push(...parsed.findings);
      if (Array.isArray(parsed?.controlVerdicts)) ragControls.push(...parsed.controlVerdicts);
    } catch (err) {
      durationMs += Date.now() - startedAt;
      apiErrors.push(`${tp.themeName}: ${err?.message || 'Error'}`);
    }
  }

  const score = await scoreFindings({
    findings: ragFindings,
    controlVerdicts: ragControls,
    faults,
    controls,
    repoPathMap
  });

  return {
    id: competitor.id,
    label: competitor.label,
    vendor: competitor.vendor,
    contextLimit: catalogEntry?.contextLength || competitor.publishedContext,
    pricingPer1M: {
      inputUsd: Number((inPrice * 1_000_000).toFixed(4)),
      outputUsd: Number((outPrice * 1_000_000).toFixed(4))
    },
    overflowProbe,
    bm25Rag: {
      calls: themePrompts.length,
      errors: apiErrors,
      telemetry: {
        promptTokens,
        completionTokens,
        durationMs,
        costUsd: Number(totalCostUsd.toFixed(6))
      },
      score
    }
  };
}
