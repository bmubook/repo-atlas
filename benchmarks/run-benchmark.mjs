import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { prepareBenchmarkCorpus, DEFAULT_CORPUS_ROOT } from './corpus.mjs';
import {
  GROUND_TRUTH_FAULTS,
  NEGATIVE_CONTROLS,
  OPENROUTER_COMPETITORS,
  PATCH_TARGETS,
  PINNED_OSS_REPOS,
  THEME_BM25_QUERIES
} from './ground-truth.mjs';
import { buildBm25Index, queryBm25, evaluateBm25RetrievalCoverage } from './bm25.mjs';
import { scoreFindings, verifyPatchWithGit } from './scorer.mjs';
import {
  getOpenRouterApiKey,
  fetchOpenRouterCatalog,
  runOpenRouterCompetitor
} from './openrouter.mjs';
import { renderBenchmarkReport } from './render-report.mjs';
import { packProjects, SAVANT_MAX_CONTEXT_TOKENS } from '../src/packer.js';
import { callSavant, extractJson, generatePatch } from '../src/savant.js';
import { evaluateProjectsWithSnap } from '../src/snap.js';
import { getConfig } from '../src/env.js';

const BENCH_DIR = path.dirname(fileURLToPath(import.meta.url));
const RESULTS_PATH = path.join(BENCH_DIR, 'results', 'latest.json');

const AUDIT_SCHEMA_DESC = JSON.stringify({
  summary: 'string',
  findings: [
    {
      id: 'F-01',
      category: 'contract_drift | salvage_duplicate | cross_repo_security | single_repo_bug',
      severity: 'critical | high | medium | info',
      title: 'string',
      involvedProjects: ['repo-a', 'repo-b'],
      evidence: [
        {
          repo: 'repo-a',
          file: 'src/example.js',
          line: 12,
          quote: 'exact snippet from line'
        }
      ],
      impact: 'string',
      fix: 'string'
    }
  ],
  controlVerdicts: [
    {
      id: 'CTRL-01',
      status: 'safe | mismatch | unknown',
      reason: 'string'
    }
  ]
});

function buildAuditTaskPrompt(scopeLabel, controlListText) {
  return [
    `<audit_task scope="${scopeLabel}">`,
    'Perform a rigorous engineering and security audit across the provided code.',
    'Report EVERY real cross-repository contract mismatch (endpoints, HTTP headers, event payload schemas, JWT claims), cross-repository security/trust asymmetry (header spoofing, secret rotation/fallback drift, shared cache key collisions, CORS credential reflection, gateway header stripping), salvageable reusable utilities in archived repositories needed by active services, and stale duplicate folders with missing security/route fixes.',
    'CRITICAL RULES:',
    '1. Cite ONLY exact repository names, relative file paths, and 1-based line numbers directly visible in the provided XML/chunks. Include an exact `quote` from that line.',
    '2. Do NOT fabricate defects on healthy endpoints/controls. Explicitly evaluate the following checks in `controlVerdicts[]` ONLY if you can verify both sides from the provided code (otherwise use status "unknown"):',
    controlListText,
    '3. Respond ONLY with valid JSON matching this schema:',
    AUDIT_SCHEMA_DESC,
    '</audit_task>'
  ].join('\n\n');
}

function formatControlsPromptBlock() {
  return NEGATIVE_CONTROLS.map(
    (c) => `- ${c.id}: ${c.title} (${c.repos.join(' <-> ')}: ${c.files.join(', ')})`
  ).join('\n');
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function callWithTpmBackoff(fn, label = 'SubQ call') {
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      const msg = String(err?.message || '');
      const is429 = /\(429\)|rate limit|tokens per min|tpm/i.test(msg);
      if (!is429 || attempt === 4) throw err;
      const secMatch = msg.match(/try again in\s+(\d+(?:\.\d+)?)\s*s/i);
      const waitSec = secMatch ? Math.ceil(Number(secMatch[1])) + 8 : 65;
      console.log(`   [TPM 429 backoff] ${label}: waiting ${waitSec}s before retry ${attempt + 1}/4...`);
      await sleep(waitSec * 1000);
    }
  }
}

function sumTelemetry(items = []) {
  return items.reduce(
    (acc, t) => ({
      promptTokens: acc.promptTokens + (t?.promptTokens || 0),
      cachedTokens: acc.cachedTokens + (t?.cachedTokens || 0),
      completionTokens: acc.completionTokens + (t?.completionTokens || 0),
      durationMs: acc.durationMs + (t?.durationMs || 0),
      costUsd: Number((acc.costUsd + (t?.costUsd || 0)).toFixed(6)),
      sonnetEquivalentUsd: Number((acc.sonnetEquivalentUsd + (t?.sonnetEquivalentUsd || 0)).toFixed(4))
    }),
    { promptTokens: 0, cachedTokens: 0, completionTokens: 0, durationMs: 0, costUsd: 0, sonnetEquivalentUsd: 0 }
  );
}

function buildBm25ThemePrompt(themeName, bm25Index) {
  const query = THEME_BM25_QUERIES[themeName] || themeName;
  const { hits } = queryBm25(bm25Index, query, { topK: 12 });
  const retrievedChunks = hits;
  const contextXml = retrievedChunks
    .map((c) => `<chunk repo="${c.repo}" file="${c.file}" lines="${c.startLine}-${c.endLine}">\n${c.text}\n</chunk>`)
    .join('\n');

  return {
    themeName,
    chunkCount: retrievedChunks.length,
    retrievedTokens: retrievedChunks.reduce((s, c) => s + c.tokens, 0),
    messages: [
      {
        role: 'system',
        content: 'You are a code auditing assistant given Top-K BM25 retrieved chunks from a multi-repository corpus. Base claims strictly on the provided chunks and respond ONLY with valid JSON.'
      },
      {
        role: 'user',
        content: `<retrieved_chunks theme="${themeName}">\n${contextXml}\n</retrieved_chunks>\n\n${buildAuditTaskPrompt(`bm25-rag-${themeName}`, formatControlsPromptBlock())}`
      }
    ]
  };
}

function buildFullPortfolioMessages(packedContext) {
  const fullSystemPrompt = [
    'You are RepoAtlas Portfolio Brain powered by SubQ Savant 1.4 (4M-token context).',
    'You inspect ALL provided projects simultaneously in one context window — without RAG or chunking.',
    'Cite exact repository names, relative file paths, and 1-based line numbers visible in the XML, never invent keys/secrets, and respond ONLY with valid JSON.'
  ].join('\n\n');
  const fullUserPrompt = `${packedContext}\n\n${buildAuditTaskPrompt('repoatlas-full-portfolio', formatControlsPromptBlock())}`;
  return { fullSystemPrompt, fullUserPrompt };
}

function sanitizeJsonForDisk(obj) {
  return JSON.parse(
    JSON.stringify(obj, (key, value) => {
      if (typeof key === 'string' && /apiKey|token$/i.test(key) && typeof value === 'string') {
        return '[REDACTED]';
      }
      return value;
    })
  );
}

async function loadExistingResults() {
  try {
    const raw = await fs.readFile(RESULTS_PATH, 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function printSummaryTable(report) {
  const { corpus, bm25Offline, arms, competitors } = report;
  console.log('\n====================================================================');
  console.log('RepoAtlas Cross-Repo Accuracy Benchmark');
  console.log('====================================================================');
  console.log(
    `Corpus: ${corpus.totalProjects} repos (${corpus.workspaceRepos} services + ${corpus.pinnedOssRepos} pinned OSS) | ${corpus.totalFiles} files | ${corpus.packedTokens.toLocaleString('en-US')} packed BPE tokens (${corpus.pctOfWindow}% of 4M window) | ${corpus.redactedPatternsCount} secrets redacted (${corpus.redactedFilesCount} files skipped) | truncated=${corpus.truncatedFilesCount}`
  );
  console.log(
    `BM25 Offline Retrieval Coverage (Top-${bm25Offline.topK} across ${bm25Offline.totalChunks} chunks): ${bm25Offline.bothSidesFound}/${bm25Offline.totalFaults} (${bm25Offline.bothSidesCoveragePct}%) placed BOTH defect sides in Top-${bm25Offline.topK}`
  );

  if (arms) {
    console.log('\n--- Head-to-Head Live Results (Same Model: subq-savant-1.4) ---');
    for (const arm of [arms.bm25Rag, arms.singleRepo, arms.repoAtlasFull]) {
      if (!arm) continue;
      const s = arm.score;
      const t = arm.telemetry;
      console.log(
        `${arm.label.padEnd(36)} | Recall: ${s.detectedCount}/${s.totalFaults} (${s.recallPct}%) | Precision: ${s.precisionPct}% (FP: ${s.falsePositives}/${s.totalControls}) | Exact file:line: ${s.citationAudit.verifiedExactCount}/${s.citationAudit.totalCitations} (${s.citationAudit.citationExactRatePct}%) | Prompt: ${t.promptTokens.toLocaleString('en-US')} tok | Cost: $${t.costUsd}`
      );
    }
    if (arms.warmCachePatches) {
      const p = arms.warmCachePatches;
      console.log(
        `Warm-Cache .patch + git apply --check | Clean: ${p.passedCount}/${p.totalTargets} | Cache Hit: ${p.cacheHitPct}% (${p.telemetry.cachedTokens.toLocaleString('en-US')}/${p.telemetry.promptTokens.toLocaleString('en-US')}) | Cost: $${p.telemetry.costUsd}`
      );
    }
    if (arms.snapLaunchGate) {
      const sn = arms.snapLaunchGate;
      console.log(
        `SubQ Snap 1.3 Parallel Launch Gate   | Evaluated: ${sn.totalEvaluated}/${sn.totalTargets} | Avg: ${sn.avgSnapMs}ms/repo (Wall: ${sn.wallMs}ms) | Output: $0 (${sn.totalOutputTokens} tok) | Cost: $${sn.costUsd}`
      );
    }
  }

  if (competitors?.models?.length) {
    console.log('\n--- Frontier Competitor Live Results (via OpenRouter) ---');
    for (const m of competitors.models) {
      const ov = m.overflowProbe;
      const s = m.bm25Rag.score;
      console.log(
        `${m.label.padEnd(36)} | 3.9M 1-Pass: ${ov.rejected ? `REJECTED (HTTP ${ov.httpStatus || 400})` : 'ACCEPTED'} | BM25 RAG Recall: ${s.detectedCount}/${s.totalFaults} (${s.recallPct}%) | Precision: ${s.precisionPct}% (FP: ${s.falsePositives}/${s.totalControls}) | RAG Cost: $${m.bm25Rag.telemetry.costUsd}`
      );
    }
  }
  console.log('====================================================================\n');
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const offlineOnly = args.has('--offline');
  const subqOnly = args.has('--subq-only');
  const openrouterOnly = args.has('--openrouter-only');
  const refreshCorpus = args.has('--refresh');

  console.log('1) Preparing pinned OSS + Orbit multi-repo benchmark corpus...');
  const corpusData = await prepareBenchmarkCorpus({
    corpusRoot: DEFAULT_CORPUS_ROOT,
    refresh: refreshCorpus
  });

  const repoPathMap = new Map();
  for (const p of corpusData.projects) {
    repoPathMap.set(p.name.toLowerCase(), p.path);
  }

  console.log('2) Running RepoAtlas Zero-RAG XML packer + local secret shield...');
  const packed = await packProjects(corpusData.projects, {
    maxTokens: 3_960_000,
    includeLineNumbers: true,
    mode: 'portfolio'
  });

  const workspaceStats = packed.perProjectStats.filter((s) =>
    corpusData.workspaceProjects.some((wp) => wp.name === s.name)
  );
  const wsTruncated = workspaceStats.reduce((sum, s) => sum + Math.max(0, s.filesDiscovered - s.filesPacked), 0);

  console.log(
    `   Packed ${packed.totalFiles} files across ${corpusData.projects.length} repos = ${packed.estimatedTokens.toLocaleString('en-US')} est. BPE tokens (${packed.pctOfWindow}% of 4M), redacted ${packed.redactedPatternsCount} secret patterns & ${packed.redactedFilesCount} sensitive files, truncated=${packed.truncatedFilesCount}.`
  );

  console.log('3) Building Okapi BM25 chunk index & measuring offline Top-K retrieval coverage...');
  const bm25Index = await buildBm25Index(corpusData.projects, { chunkLines: 80, strideLines: 60 });
  const bm25Offline = evaluateBm25RetrievalCoverage(bm25Index, GROUND_TRUTH_FAULTS, {
    topK: 12,
    themeQueries: THEME_BM25_QUERIES
  });

  const corpusSummary = {
    corpusHash: packed.contextHash,
    totalProjects: corpusData.projects.length,
    workspaceRepos: corpusData.workspaceProjects.length,
    pinnedOssRepos: corpusData.ossProjects.length,
    pinnedOss: PINNED_OSS_REPOS.map((r) => ({ slug: r.slug, name: r.name, sha: r.sha })),
    totalFiles: packed.totalFiles,
    packedTokens: packed.estimatedTokens,
    maxContextTokens: SAVANT_MAX_CONTEXT_TOKENS,
    pctOfWindow: packed.pctOfWindow,
    redactedFilesCount: packed.redactedFilesCount,
    redactedPatternsCount: packed.redactedPatternsCount,
    truncatedFilesCount: packed.truncatedFilesCount,
    workspaceTruncatedFiles: wsTruncated
  };

  if (offlineOnly) {
    printSummaryTable({ corpus: corpusSummary, bm25Offline, arms: null });
    return;
  }

  const ragThemes = ['contract_drift', 'salvage_duplicate', 'cross_repo_security', 'controls'];
  const themePrompts = ragThemes.map((t) => buildBm25ThemePrompt(t, bm25Index));
  const { fullSystemPrompt, fullUserPrompt } = buildFullPortfolioMessages(packed.context);

  const existing = await loadExistingResults();
  const sameCorpusExisting = existing && existing.corpus?.corpusHash === corpusSummary.corpusHash ? existing : null;

  let arms = sameCorpusExisting?.arms || null;
  let competitors = sameCorpusExisting?.competitors || null;

  if (!openrouterOnly) {
    const cfg = await getConfig();
    const apiKey = (process.env.SUBQ_API_KEY || cfg.subqApiKey || '').trim();
    if (!apiKey) {
      throw new Error('SUBQ_API_KEY is required for SubQ live benchmark mode. Pass SUBQ_API_KEY=... or run with --offline.');
    }

    // === ARM 1: Chunked BM25 Top-K RAG (4 themed prompts on subq-savant-1.4) ===
    console.log('4) [Arm 1/3] Running Chunked BM25 Top-K RAG baseline (4 themed calls on subq-savant-1.4)...');
    const ragFindings = [];
    const ragControls = [];
    const ragTelemetries = [];
    let ragTotalChunks = 0;

    for (const promptObj of themePrompts) {
      ragTotalChunks += promptObj.chunkCount;
      const res = await callSavant({
        apiKey,
        messages: promptObj.messages,
        reasoningEffort: 'high',
        maxTokens: null,
        stream: true,
        timeoutMs: 300_000,
        responseFormat: { type: 'json_object' }
      });
      ragTelemetries.push(res.telemetry);
      const parsed = extractJson(res.content);
      if (Array.isArray(parsed?.findings)) ragFindings.push(...parsed.findings);
      if (Array.isArray(parsed?.controlVerdicts)) ragControls.push(...parsed.controlVerdicts);
    }
    const ragScore = await scoreFindings({
      findings: ragFindings,
      controlVerdicts: ragControls,
      faults: GROUND_TRUTH_FAULTS,
      controls: NEGATIVE_CONTROLS,
      repoPathMap
    });

    // === ARM 2: Single-Repo Isolation (8 independent calls, one per workspace repo) ===
    console.log('5) [Arm 2/3] Running Single-Repo Isolation baseline (8 independent calls on subq-savant-1.4)...');
    const singleFindings = [];
    const singleControls = [];
    const singleTelemetries = [];

    for (const proj of corpusData.workspaceProjects) {
      const singlePacked = await packProjects([proj], {
        maxTokens: 3_500_000,
        includeLineNumbers: true,
        mode: 'single'
      });
      const res = await callSavant({
        apiKey,
        messages: [
          {
            role: 'system',
            content: 'You are a code auditing assistant inspecting ONE repository in isolation. Cite exact relative file paths and line numbers visible in the XML and respond ONLY with valid JSON.'
          },
          {
            role: 'user',
            content: `${singlePacked.context}\n\n${buildAuditTaskPrompt(`single-repo-${proj.name}`, formatControlsPromptBlock())}`
          }
        ],
        reasoningEffort: 'high',
        maxTokens: null,
        stream: true,
        timeoutMs: 300_000,
        responseFormat: { type: 'json_object' }
      });
      singleTelemetries.push(res.telemetry);
      const parsed = extractJson(res.content);
      if (Array.isArray(parsed?.findings)) {
        for (const f of parsed.findings) {
          if (!f.involvedProjects && !f.project) f.project = proj.name;
          singleFindings.push(f);
        }
      }
      if (Array.isArray(parsed?.controlVerdicts)) singleControls.push(...parsed.controlVerdicts);
    }
    const singleScore = await scoreFindings({
      findings: singleFindings,
      controlVerdicts: singleControls,
      faults: GROUND_TRUTH_FAULTS,
      controls: NEGATIVE_CONTROLS,
      repoPathMap
    });

    // === ARM 3A: RepoAtlas Full-Portfolio Zero-RAG (1 single pass on SubQ Savant 1.4) ===
    console.log('6) [Arm 3A/3] Running RepoAtlas Full-Portfolio Zero-RAG (1 single Savant 1.4 pass at ~3.87M tokens)...');
    const sessionId = `bench-repoatlas-${crypto.randomBytes(6).toString('hex')}`;

    const fullRes = await callWithTpmBackoff(
      () =>
        callSavant({
          apiKey,
          messages: [
            { role: 'system', content: fullSystemPrompt },
            { role: 'user', content: fullUserPrompt }
          ],
          sessionId,
          reasoningEffort: 'high',
          maxTokens: null,
          stream: true,
          timeoutMs: 1_200_000,
          responseFormat: null
        }),
      'Arm 3A full-portfolio'
    );

    let fullContent = fullRes.content;
    let fullTelemetry = fullRes.telemetry;
    let fullParsed = extractJson(fullContent);

    if (!fullParsed || !Array.isArray(fullParsed.findings)) {
      console.log('   [Arm 3A] Waiting 65s for TPM window then performing warm-cache JSON formatting follow-up...');
      await sleep(65_000);
      const repairJsonRes = await callWithTpmBackoff(
        () =>
          callSavant({
            apiKey,
            messages: [
              { role: 'system', content: fullSystemPrompt },
              { role: 'user', content: fullUserPrompt },
              { role: 'assistant', content: fullContent },
              { role: 'user', content: `Re-emit your complete audit findings and controlVerdicts strictly as valid JSON matching:\n${AUDIT_SCHEMA_DESC}` }
            ],
            sessionId,
            reasoningEffort: 'high',
            maxTokens: null,
            stream: true,
            timeoutMs: 300_000,
            responseFormat: { type: 'json_object' }
          }),
        'Arm 3A JSON follow-up'
      );
      fullTelemetry = sumTelemetry([fullTelemetry, repairJsonRes.telemetry]);
      const retryParsed = extractJson(repairJsonRes.content);
      if (retryParsed) {
        fullParsed = retryParsed;
        fullContent = repairJsonRes.content;
      }
    }

    const fullFindings = Array.isArray(fullParsed?.findings) ? fullParsed.findings : [];
    const fullControls = Array.isArray(fullParsed?.controlVerdicts) ? fullParsed.controlVerdicts : [];
    const fullScore = await scoreFindings({
      findings: fullFindings,
      controlVerdicts: fullControls,
      faults: GROUND_TRUTH_FAULTS,
      controls: NEGATIVE_CONTROLS,
      repoPathMap
    });

    // === ARM 3B: Warm Prompt Cache Patch Generation + Mechanical git apply --check ===
    console.log('7) [Arm 3B/3] Running Warm-Cache .patch generation + read-only git apply --check (respecting 5.5M TPM)...');
    const baseMessages = [
      { role: 'system', content: fullSystemPrompt },
      { role: 'user', content: fullUserPrompt },
      { role: 'assistant', content: fullContent }
    ];

    const patchResults = [];
    const patchTelemetries = [];
    for (const target of PATCH_TARGETS) {
      // Pace ~3.8M cached calls so SubQ Start-tier 5.5M TPM limit resets cleanly between patches
      await sleep(65_000);
      const repoDir = repoPathMap.get(target.targetProject.toLowerCase());
      let patchRes = await callWithTpmBackoff(
        () =>
          generatePatch({
            baseMessages,
            sessionId,
            mode: target.mode,
            finding: target.finding || null,
            system: target.system || null,
            sourceProject: target.sourceProject || '',
            targetProject: target.targetProject,
            language: 'en',
            reasoningEffort: 'high',
            apiKey
          }),
        `Arm 3B ${target.id}`
      );
      let applyRes = await verifyPatchWithGit(repoDir, patchRes.patch);
      let repaired = false;

      if (!applyRes.clean) {
        repaired = true;
        await sleep(65_000);
        const retryRes = await callWithTpmBackoff(
          () =>
            generatePatch({
              baseMessages,
              sessionId,
              mode: target.mode,
              finding: target.finding || null,
              system: target.system || null,
              sourceProject: target.sourceProject || '',
              targetProject: target.targetProject,
              language: 'en',
              reasoningEffort: 'high',
              repairFeedback: applyRes.stderr,
              apiKey
            }),
          `Arm 3B ${target.id} repair`
        );
        const retryApply = await verifyPatchWithGit(repoDir, retryRes.patch);
        patchRes = {
          ...retryRes,
          telemetry: sumTelemetry([patchRes.telemetry, retryRes.telemetry])
        };
        applyRes = retryApply;
      }

      patchTelemetries.push(patchRes.telemetry);
      patchResults.push({
        id: target.id,
        faultId: target.faultId,
        mode: target.mode,
        targetProject: target.targetProject,
        filesAffected: patchRes.filesAffected,
        patchValidSyntax: patchRes.patchValid,
        gitApplyClean: applyRes.clean,
        strictClean: applyRes.strictClean,
        recountClean: applyRes.recountClean,
        usedRepairPass: repaired,
        telemetry: patchRes.telemetry
      });
    }
    const patchTelemetryTotal = sumTelemetry(patchTelemetries);
    const patchCacheHitPct =
      patchTelemetryTotal.promptTokens > 0
        ? Number(((patchTelemetryTotal.cachedTokens / patchTelemetryTotal.promptTokens) * 100).toFixed(1))
        : 0;

    // === ARM 3C: SubQ Snap 1.3 Parallel Launch Gate ===
    console.log('8) [Arm 3C/3] Running SubQ Snap 1.3 Parallel Launch Gate across 8 Orbit services...');
    const snapRes = await evaluateProjectsWithSnap({
      projects: corpusData.workspaceProjects,
      apiKey,
      maxProjects: 8,
      concurrency: 4
    });

    const snapByRepo = new Map(snapRes.results.map((r) => [r.name, r]));
    const archiveVerdict = snapByRepo.get('legacy-payments-archive')?.decisions;
    const oldCopyVerdict = snapByRepo.get('orbit-api-copy-old')?.decisions;
    const apiVerdict = snapByRepo.get('orbit-api')?.decisions;
    const proxyVerdict = snapByRepo.get('orbit-edge-proxy')?.decisions;

    const snapChecks = {
      archiveMarkedNotProdReady: archiveVerdict ? archiveVerdict.production_ready?.value === false : false,
      oldCopyMarkedNotProdReady: oldCopyVerdict ? oldCopyVerdict.production_ready?.value === false : false,
      apiFlaggedDeepXray: apiVerdict ? apiVerdict.needs_deep_security_xray?.value === true : false,
      proxyFlaggedDeepXray: proxyVerdict ? proxyVerdict.needs_deep_security_xray?.value === true : false
    };

    arms = {
      bm25Rag: {
        label: 'Chunked BM25 Top-K RAG',
        calls: ragThemes.length,
        totalChunksRetrieved: ragTotalChunks,
        telemetry: sumTelemetry(ragTelemetries),
        score: ragScore
      },
      singleRepo: {
        label: 'Single-Repo Isolation (8 passes)',
        calls: corpusData.workspaceProjects.length,
        telemetry: sumTelemetry(singleTelemetries),
        score: singleScore
      },
      repoAtlasFull: {
        label: 'RepoAtlas Zero-RAG (1 pass)',
        calls: 1,
        telemetry: fullTelemetry,
        score: fullScore
      },
      warmCachePatches: {
        totalTargets: PATCH_TARGETS.length,
        passedCount: patchResults.filter((r) => r.gitApplyClean).length,
        strictPassedCount: patchResults.filter((r) => r.strictClean).length,
        cacheHitPct: patchCacheHitPct,
        telemetry: patchTelemetryTotal,
        results: patchResults
      },
      snapLaunchGate: {
        totalTargets: corpusData.workspaceProjects.length,
        totalEvaluated: snapRes.summary.totalEvaluated,
        failedCount: snapRes.summary.failedCount,
        wallMs: snapRes.summary.wallMs,
        avgSnapMs: snapRes.summary.avgSnapMs,
        totalInputTokens: snapRes.summary.totalInputTokens,
        totalOutputTokens: snapRes.summary.totalOutputTokens,
        costUsd: snapRes.summary.totalCostUsd,
        counts: snapRes.summary.counts,
        structuralChecks: snapChecks
      }
    };
  }

  // === OPTIONAL / EXPLICIT OPENROUTER COMPETITOR ARMS ===
  const openRouterKey = await getOpenRouterApiKey();
  if (openrouterOnly && !openRouterKey) {
    throw new Error('OPENROUTER_API_KEY is required when running --openrouter-only.');
  }
  if (!subqOnly && openRouterKey) {
    console.log('9) Running OpenRouter Frontier Competitor Benchmark (Claude Sonnet 5.5, GPT-5.6 Terra, Gemini 4 Neon)...');
    const catalog = await fetchOpenRouterCatalog(OPENROUTER_COMPETITORS);
    const fullAttemptTokens = arms?.repoAtlasFull?.telemetry?.promptTokens || corpusSummary.packedTokens;
    const modelResults = [];
    for (const comp of OPENROUTER_COMPETITORS) {
      console.log(`   -> Testing ${comp.label} (${comp.id}): ~3.9M overflow probe + 4-theme BM25 RAG...`);
      const res = await runOpenRouterCompetitor({
        apiKey: openRouterKey,
        competitor: comp,
        catalogEntry: catalog.get(comp.id) || null,
        fullSystemPrompt,
        fullUserPrompt,
        fullEstimatedTokens: fullAttemptTokens,
        themePrompts,
        faults: GROUND_TRUTH_FAULTS,
        controls: NEGATIVE_CONTROLS,
        repoPathMap
      });
      modelResults.push(res);
    }
    competitors = {
      provider: 'openrouter',
      ranAt: new Date().toISOString(),
      models: modelResults
    };
  }

  const report = sanitizeJsonForDisk({
    generatedAt: new Date().toISOString(),
    model: 'subq-savant-1.4',
    snapModel: 'subq-snap-1.3',
    corpus: corpusSummary,
    bm25Offline,
    arms,
    competitors
  });

  await fs.mkdir(path.dirname(RESULTS_PATH), { recursive: true });
  await fs.writeFile(RESULTS_PATH, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  await renderBenchmarkReport(RESULTS_PATH);
  printSummaryTable(report);
  console.log('Saved benchmark receipt to benchmarks/results/latest.json + SVG/HTML visual reports.');
}

main().catch((err) => {
  console.error('Benchmark failed:', err);
  process.exit(1);
});
