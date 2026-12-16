import http from 'node:http';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { ROOT_DIR, getConfig, saveEnvValues, maskKey } from './src/env.js';

const NODE_MAJOR = Number.parseInt(String(process.versions.node || '').split('.')[0], 10);
if (Number.isFinite(NODE_MAJOR) && NODE_MAJOR < 20) {
  console.error(`RepoAtlas requires Node.js >= 20.0.0 (detected v${process.versions.node}). Download Node.js LTS from https://nodejs.org`);
  process.exit(1);
}
import {
  getSuggestedRoots,
  discoverLocalProjects,
  discoverFromAppRegistries,
  openNativeFolderDialog,
  openFolderInExplorer,
  detectProjectDuplicates,
  getAvailableDrives,
  scanAllDrives,
  inspectLocalProject,
  inspectProjectBreakdown
} from './src/discovery.js';
import {
  CLONE_CACHE_DIR,
  getGhCliToken,
  isValidGithubFullName,
  fetchGithubRepos,
  fetchSingleGithubRepo,
  reconcileWithLocal,
  cloneGithubRepos
} from './src/github.js';
import { packProjects } from './src/packer.js';
import {
  SAVANT_MODEL,
  testSavantConnection,
  analyzePortfolio,
  runCachedLens,
  inspectSingleRepo,
  chatWithContext
} from './src/savant.js';
import { exportReusableTemplate } from './src/templates.js';

function isContextWindowError(err) {
  return /context window|exceed.*4194304|maximum context length|shorten the messages/i.test(String(err?.message || ''));
}

const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const REPORTS_DIR = path.join(ROOT_DIR, 'reports');
const DEFAULT_EXPORTS_DIR = path.join(ROOT_DIR, 'exported-templates');

async function persistLatestReport(reportsDir, filename, payload) {
  try {
    await fs.mkdir(reportsDir, { recursive: true });
    await fs.writeFile(path.join(reportsDir, filename), JSON.stringify(payload, null, 2), 'utf8');
  } catch {
    /* non-blocking */
  }
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ico': 'image/x-icon'
};

const BASE_SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "frame-ancestors 'none'"
};

function sendJson(res, status, data) {
  if (res.writableEnded || res.destroyed) return;
  if (res.headersSent) {
    res.end();
    return;
  }
  const body = JSON.stringify(data);
  res.writeHead(status, {
    ...BASE_SECURITY_HEADERS,
    'Cache-Control': 'no-store',
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

async function readJsonBody(req, maxBytes = 4_000_000) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) {
      const err = new Error('Request payload too large');
      err.statusCode = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    const err = new Error('Invalid JSON request body.');
    err.statusCode = 400;
    throw err;
  }
}

function isAllowedLocalHost(req) {
  const host = String(req.headers.host || '').trim();
  return /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host);
}

function isAllowedLocalOrigin(req) {
  if (!isAllowedLocalHost(req)) return false;
  const fetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  if (fetchSite === 'cross-site') return false;
  const origin = req.headers.origin;
  if (!origin) return true;
  if (!/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(origin)) {
    return false;
  }
  const host = String(req.headers.host || '').trim().toLowerCase();
  try {
    const u = new URL(origin);
    return u.host.toLowerCase() === host;
  } catch {
    return false;
  }
}

function writeNdjson(res, obj) {
  if (!res.writableEnded && !res.destroyed) {
    res.write(`${JSON.stringify(obj)}\n`);
  }
}

async function resolveSelectedProjects({
  projectPaths = [],
  githubRepos = [],
  githubToken = '',
  onProgress = null,
  signal = null
}) {
  const resolved = [];
  const seen = new Set();

  for (const p of projectPaths) {
    if (signal?.aborted) {
      const err = new Error('Request cancelled.');
      err.name = 'AbortError';
      throw err;
    }
    if (!p || typeof p !== 'string') continue;
    const abs = path.resolve(p);
    if (seen.has(abs)) continue;
    seen.add(abs);
    const inspected = await inspectLocalProject(
      abs,
      abs.includes('demo-workspace') ? 'demo' : 'local'
    );
    resolved.push(inspected);
  }

  if (Array.isArray(githubRepos) && githubRepos.length > 0) {
    const cloned = await cloneGithubRepos(githubRepos, {
      token: githubToken,
      onProgress,
      signal,
      concurrency: 4
    });
    for (const c of cloned) {
      if (seen.has(c.path)) continue;
      seen.add(c.path);
      resolved.push(c);
    }
  }

  return resolved;
}

function attachAbortOnClose(req, res) {
  const controller = new AbortController();
  req.on('aborted', () => controller.abort());
  res.on('close', () => {
    if (!res.writableFinished) {
      controller.abort();
    }
  });
  return controller;
}

export function createServer({
  reportsDir = REPORTS_DIR,
  exportsDir = DEFAULT_EXPORTS_DIR
} = {}) {
  const sessions = new Map(); // LRU up to 5 sessions
  const activeScans = new Map(); // scanId -> AbortController
  const runtimeKeys = {
    subqApiKey: '',
    githubToken: '',
    clearedSubq: false,
    clearedGithub: false
  };

  function rememberSession(sessionId, value) {
    if (sessions.has(sessionId)) {
      sessions.delete(sessionId);
    }
    sessions.set(sessionId, value);
    if (sessions.size > 5) {
      const oldestKey = sessions.keys().next().value;
      sessions.delete(oldestKey);
    }
  }

  async function resolveEffectiveKeys() {
    const cfg = await getConfig();
    const subqApiKey = runtimeKeys.clearedSubq ? '' : (runtimeKeys.subqApiKey || cfg.subqApiKey);
    const githubToken = runtimeKeys.clearedGithub ? '' : (runtimeKeys.githubToken || cfg.githubToken);
    return {
      ...cfg,
      subqApiKey,
      githubToken,
      hasSubqKey: Boolean(subqApiKey),
      hasGithubToken: Boolean(githubToken),
      subqKeyMasked: maskKey(subqApiKey),
      githubTokenMasked: maskKey(githubToken)
    };
  }

  const server = http.createServer(async (req, res) => {
    const reqAbort = attachAbortOnClose(req, res);
    try {
      const url = new URL(req.url, 'http://localhost');
      const pathname = url.pathname;

      // Local Host (DNS-rebinding) & CSRF/Origin guard on API routes
      if (pathname.startsWith('/api/')) {
        if (!isAllowedLocalHost(req)) {
          return sendJson(res, 403, { error: 'Forbidden host header.' });
        }
        if (req.method === 'POST' && !isAllowedLocalOrigin(req)) {
          return sendJson(res, 403, { error: 'Forbidden origin or host.' });
        }
      }

      if (req.method === 'GET' && pathname === '/api/health') {
        const cfg = await resolveEffectiveKeys();
        const ghToken = getGhCliToken();
        const [suggestedRoots, drives] = await Promise.all([
          getSuggestedRoots(),
          getAvailableDrives()
        ]);
        return sendJson(res, 200, {
          ok: true,
          model: SAVANT_MODEL,
          hasSubqKey: cfg.hasSubqKey,
          subqKeyMasked: cfg.subqKeyMasked,
          hasGithubToken: cfg.hasGithubToken,
          githubTokenMasked: cfg.githubTokenMasked,
          ghCliAvailable: Boolean(ghToken),
          suggestedRoots,
          drives
        });
      }

      if (req.method === 'POST' && pathname === '/api/settings') {
        const body = await readJsonBody(req);
        const persistToEnv = body.persistToEnv !== false;

        if (persistToEnv) {
          const updates = {};
          if (body.clearSubqKey) {
            updates.SUBQ_API_KEY = '';
            runtimeKeys.subqApiKey = '';
            runtimeKeys.clearedSubq = false;
          } else if (body.subqApiKey !== undefined) {
            updates.SUBQ_API_KEY = body.subqApiKey;
            runtimeKeys.subqApiKey = '';
            runtimeKeys.clearedSubq = String(body.subqApiKey || '').trim() === '';
          }

          if (body.clearGithubToken) {
            updates.GITHUB_TOKEN = '';
            runtimeKeys.githubToken = '';
            runtimeKeys.clearedGithub = false;
          } else if (body.githubToken !== undefined) {
            updates.GITHUB_TOKEN = body.githubToken;
            runtimeKeys.githubToken = '';
            runtimeKeys.clearedGithub = String(body.githubToken || '').trim() === '';
          }

          await saveEnvValues(updates);
        } else {
          if (body.clearSubqKey) {
            runtimeKeys.subqApiKey = '';
            runtimeKeys.clearedSubq = true;
          } else if (body.subqApiKey !== undefined) {
            const clean = String(body.subqApiKey || '').trim();
            runtimeKeys.subqApiKey = clean;
            runtimeKeys.clearedSubq = clean === '';
          }

          if (body.clearGithubToken) {
            runtimeKeys.githubToken = '';
            runtimeKeys.clearedGithub = true;
          } else if (body.githubToken !== undefined) {
            const clean = String(body.githubToken || '').trim();
            runtimeKeys.githubToken = clean;
            runtimeKeys.clearedGithub = clean === '';
          }
        }

        const cfg = await resolveEffectiveKeys();
        return sendJson(res, 200, {
          ok: true,
          persisted: persistToEnv,
          hasSubqKey: cfg.hasSubqKey,
          subqKeyMasked: cfg.subqKeyMasked,
          hasGithubToken: cfg.hasGithubToken,
          githubTokenMasked: cfg.githubTokenMasked
        });
      }

      if (req.method === 'POST' && pathname === '/api/test-savant') {
        const body = await readJsonBody(req);
        const cfg = await resolveEffectiveKeys();
        const keyToTest = (body.subqApiKey && String(body.subqApiKey).trim()) || cfg.subqApiKey;
        const result = await testSavantConnection(keyToTest, { signal: reqAbort.signal });
        return sendJson(res, 200, result);
      }

      if (req.method === 'POST' && pathname === '/api/browse-folder') {
        const body = await readJsonBody(req);
        const picked = await openNativeFolderDialog(body.initialPath || '');
        return sendJson(res, 200, picked);
      }

      if (req.method === 'POST' && pathname === '/api/open-folder') {
        const body = await readJsonBody(req);
        const result = await openFolderInExplorer(body.path);
        return sendJson(res, 200, result);
      }

      if (req.method === 'POST' && pathname === '/api/discover/local') {
        const body = await readJsonBody(req);
        const suggestedRoots = await getSuggestedRoots();
        const hasExplicitRoots = Array.isArray(body.roots) && body.roots.length > 0;
        const projects = hasExplicitRoots
          ? await discoverLocalProjects(body.roots)
          : await discoverFromAppRegistries();

        const { duplicateGroups } = detectProjectDuplicates(projects, body.githubRepos || []);

        return sendJson(res, 200, {
          projects,
          duplicateGroups,
          suggestedRoots,
          mode: hasExplicitRoots ? 'roots' : 'app-registries'
        });
      }

      if (req.method === 'POST' && pathname === '/api/discover/full-pc/stop') {
        const body = await readJsonBody(req);
        const controller = body.scanId ? activeScans.get(body.scanId) : null;
        if (controller) {
          controller.abort();
          return sendJson(res, 200, { ok: true, stopped: true, scanId: body.scanId });
        }
        return sendJson(res, 200, { ok: true, stopped: false });
      }

      if (req.method === 'POST' && pathname === '/api/discover/full-pc') {
        const body = await readJsonBody(req);
        const wantStream = body.stream === true || url.searchParams.get('stream') === '1';
        const drives = Array.isArray(body.drives) && body.drives.length > 0
          ? body.drives
          : await getAvailableDrives();
        const maxDepth = Math.min(Math.max(1, Number(body.maxDepth) || 4), 8);
        const maxDurationMs = Math.min(Math.max(1_000, Number(body.maxDurationMs) || 45_000), 120_000);
        const githubRepos = Array.isArray(body.githubRepos) ? body.githubRepos : [];

        const scanId = `scan-${crypto.randomUUID().slice(0, 8)}`;
        const scanController = new AbortController();
        activeScans.set(scanId, scanController);

        const onReqAbort = () => scanController.abort();
        reqAbort.signal.addEventListener('abort', onReqAbort, { once: true });

        try {
          if (wantStream) {
            res.writeHead(200, {
              ...BASE_SECURITY_HEADERS,
              'Content-Type': 'application/x-ndjson; charset=utf-8',
              'Cache-Control': 'no-store'
            });
            res.flushHeaders?.();
            writeNdjson(res, { type: 'start', scanId, drives, maxDurationMs });

            try {
              const result = await scanAllDrives({
                drives,
                maxDepth,
                maxDurationMs,
                signal: scanController.signal,
                githubRepos,
                onProgress: (prog) => writeNdjson(res, { type: 'progress', scanId, ...prog })
              });

              if (!res.writableEnded && !res.destroyed) {
                writeNdjson(res, { type: 'done', scanId, ...result });
                res.end();
              }
            } catch (err) {
              writeNdjson(res, { type: 'error', error: err.message || 'Scan failed.' });
              if (!res.writableEnded && !res.destroyed) res.end();
            }
            return;
          }

          const result = await scanAllDrives({
            drives,
            maxDepth,
            maxDurationMs,
            signal: scanController.signal,
            githubRepos
          });
          return sendJson(res, 200, { scanId, ...result });
        } finally {
          activeScans.delete(scanId);
          reqAbort.signal.removeEventListener('abort', onReqAbort);
        }
      }

      if (req.method === 'POST' && pathname === '/api/discover/github') {
        const body = await readJsonBody(req);
        const cfg = await resolveEffectiveKeys();
        const token = (body.token && String(body.token).trim()) || cfg.githubToken;
        const ghResult = await fetchGithubRepos({
          token,
          username: body.username || '',
          useGhCli: body.useGhCli !== false
        });
        const localProjects = Array.isArray(body.localProjects) ? body.localProjects : [];
        const reconciled = reconcileWithLocal(ghResult.repos, localProjects);
        const { duplicateGroups } = detectProjectDuplicates(localProjects, ghResult.repos);
        return sendJson(res, 200, {
          authSource: ghResult.authSource,
          ...reconciled,
          updatedLocalProjects: localProjects,
          duplicateGroups
        });
      }

      if (req.method === 'POST' && pathname === '/api/discover/github-repo') {
        const body = await readJsonBody(req);
        const cfg = await resolveEffectiveKeys();
        const token = (body.token && String(body.token).trim()) || cfg.githubToken;
        const ghRes = await fetchSingleGithubRepo({
          repoInput: body.repoUrl || body.repo || '',
          token,
          useGhCli: body.useGhCli !== false
        });
        const localProjects = Array.isArray(body.localProjects) ? body.localProjects : [];
        const reconciled = reconcileWithLocal([ghRes.repo], localProjects);
        return sendJson(res, 200, {
          authSource: ghRes.authSource,
          ...reconciled
        });
      }

      if (req.method === 'POST' && pathname === '/api/pack/preview') {
        const body = await readJsonBody(req);
        const projectPaths = Array.isArray(body.projectPaths) ? body.projectPaths : [];
        const githubRepos = Array.isArray(body.githubRepos) ? body.githubRepos : [];

        // Fast estimate mode when > 15 projects are selected so checkbox clicks stay <100ms
        if (projectPaths.length > 15) {
          let estTokens = 0;
          let totalFiles = 0;
          for (const p of projectPaths) {
            if (!p || typeof p !== 'string') continue;
            const proj = await inspectLocalProject(p, 'local', { maxWalkFiles: 200, skipGit: true }).catch(() => null);
            if (!proj) continue;
            estTokens += proj.estimatedTokens || 0;
            totalFiles += proj.fileCount || 0;
          }
          const maxContextTokens = 4_194_304;
          return sendJson(res, 200, {
            totalFiles,
            totalChars: estTokens * 4,
            estimatedTokens: estTokens,
            maxContextTokens,
            pctOfWindow: Number(((estTokens / maxContextTokens) * 100).toFixed(2)),
            perProjectStats: [],
            redactedFilesCount: 0,
            redactedPatternsCount: 0,
            truncatedFilesCount: 0,
            skippedLargeFilesCount: 0,
            unclonedGithubCount: githubRepos.length
          });
        }

        const projects = await resolveSelectedProjects({ projectPaths });

        let unclonedGithubCount = 0;
        for (const repo of githubRepos) {
          const fullName = String(typeof repo === 'string' ? repo : repo?.fullName || '').trim();
          if (!isValidGithubFullName(fullName)) continue;
          const cloneDir = path.join(CLONE_CACHE_DIR, fullName.replace('/', '__'));
          const hasClone = await fs
            .stat(path.join(cloneDir, '.git'))
            .then((s) => s.isDirectory())
            .catch(() => false);
          if (hasClone) {
            const ghProj = await inspectLocalProject(cloneDir, 'github');
            ghProj.githubSlug = fullName;
            projects.push(ghProj);
          } else {
            unclonedGithubCount += 1;
          }
        }

        if (projects.length === 0) {
          return sendJson(res, 200, {
            totalFiles: 0,
            totalChars: 0,
            estimatedTokens: 0,
            maxContextTokens: 4_194_304,
            pctOfWindow: 0,
            perProjectStats: [],
            redactedFilesCount: 0,
            redactedPatternsCount: 0,
            truncatedFilesCount: 0,
            skippedLargeFilesCount: 0,
            unclonedGithubCount
          });
        }

        const packed = await packProjects(projects, {
          maxTokens: body.maxTokens || 3_500_000,
          mode: body.mode || 'auto'
        });
        const { context: _omit, ...stats } = packed;
        return sendJson(res, 200, { ...stats, unclonedGithubCount });
      }

      if (req.method === 'POST' && pathname === '/api/analyze/portfolio') {
        const body = await readJsonBody(req);
        const wantStream = body.stream === true;
        const cfg = await resolveEffectiveKeys();
        const apiKey = (body.subqApiKey && String(body.subqApiKey).trim()) || cfg.subqApiKey;

        if (wantStream) {
          res.writeHead(200, {
            ...BASE_SECURITY_HEADERS,
            'Content-Type': 'application/x-ndjson; charset=utf-8',
            'Cache-Control': 'no-store'
          });
          res.flushHeaders?.();
        }

        const t0 = Date.now();
        try {
          const tCloneStart = Date.now();
          const projects = await resolveSelectedProjects({
            projectPaths: body.projectPaths || [],
            githubRepos: body.githubRepos || [],
            githubToken: cfg.githubToken,
            signal: reqAbort.signal,
            onProgress: wantStream
              ? (p) => writeNdjson(res, { type: 'stage', stage: 'cloning', ...p })
              : null
          });
          if (projects.length === 0) {
            if (wantStream) {
              writeNdjson(res, { type: 'error', error: 'Select at least one local project or GitHub repository.' });
              return res.end();
            }
            return sendJson(res, 400, { error: 'Select at least one local project or GitHub repository.' });
          }
          const cloneMs = (Array.isArray(body.githubRepos) && body.githubRepos.length > 0)
            ? Date.now() - tCloneStart
            : 0;

          detectProjectDuplicates(projects, []);

          let budget = Math.min(Number(body.maxTokens) || 3_000_000, 3_200_000);
          let packed;
          let sessionId;
          let result;
          let packMs = 0;
          let savantMs = 0;
          for (let attempt = 0; attempt < 3; attempt += 1) {
            if (wantStream) {
              writeNdjson(res, {
                type: 'stage',
                stage: 'packing',
                projectsCount: projects.length,
                cloneMs
              });
            }
            const tPackStart = Date.now();
            packed = await packProjects(projects, {
              maxTokens: budget,
              mode: 'portfolio',
              includeLineNumbers: false
            });
            packMs += Date.now() - tPackStart;
            sessionId = `repoatlas-portfolio-${packed.contextHash}`;
            if (wantStream) {
              writeNdjson(res, {
                type: 'stage',
                stage: 'savant',
                model: SAVANT_MODEL,
                estimatedTokens: packed.estimatedTokens,
                totalFiles: packed.totalFiles,
                attempt: attempt + 1,
                maxAttempts: 3,
                cloneMs,
                packMs,
                timeoutSec: 360
              });
            }
            const tSavantStart = Date.now();
            try {
              result = await analyzePortfolio({
                context: packed.context,
                projectsMeta: projects,
                lens: body.lens || 'catalog',
                language: body.language || 'en',
                reasoningEffort: body.reasoningEffort || 'low',
                sessionId,
                apiKey,
                onChunk: wantStream
                  ? (info) => writeNdjson(res, { type: 'stage', stage: 'streaming', ...info })
                  : null,
                signal: reqAbort.signal
              });
              savantMs = result.telemetry?.durationMs || (Date.now() - tSavantStart);
              break;
            } catch (err) {
              if (isContextWindowError(err) && attempt < 2) {
                budget = Math.max(250_000, Math.floor(budget * 0.6));
                if (wantStream) {
                  writeNdjson(res, {
                    type: 'stage',
                    stage: 'retrying',
                    attempt: attempt + 2,
                    nextBudget: budget
                  });
                }
                continue;
              }
              throw err;
            }
          }

          const { context: packedContext, ...packStats } = packed;
          rememberSession(sessionId, {
            sessionId,
            mode: 'portfolio',
            context: packedContext,
            projectsMeta: projects,
            baseMessages: result.baseMessages,
            packStats
          });

          const totalMs = Date.now() - t0;
          const payload = {
            sessionId,
            lens: result.lens,
            packStats,
            analysis: result.analysis,
            telemetry: result.telemetry,
            timings: { cloneMs, packMs, savantMs, totalMs }
          };

          await persistLatestReport(reportsDir, 'latest-portfolio.json', payload);
          await persistLatestReport(reportsDir, 'latest-chat.json', {
            sessionId: payload.sessionId,
            updatedAt: new Date().toISOString(),
            messages: []
          });

          if (wantStream) {
            writeNdjson(res, { type: 'done', data: payload });
            return res.end();
          }
          return sendJson(res, 200, payload);
        } catch (err) {
          if (wantStream) {
            writeNdjson(res, { type: 'error', error: err.message });
            return res.end();
          }
          throw err;
        }
      }

      if (req.method === 'POST' && pathname === '/api/analyze/lens') {
        const body = await readJsonBody(req);
        const cfg = await resolveEffectiveKeys();
        const apiKey = (body.subqApiKey && String(body.subqApiKey).trim()) || cfg.subqApiKey;
        const session = sessions.get(body.sessionId);
        if (!session) {
          return sendJson(res, 404, {
            error: 'Analysis session expired or not found. Run Portfolio Brain first.'
          });
        }

        const result = await runCachedLens({
          context: session.context,
          projectsMeta: session.projectsMeta || [],
          lens: body.lens || 'templates',
          language: body.language || 'en',
          reasoningEffort: body.reasoningEffort || 'low',
          sessionId: session.sessionId,
          apiKey,
          signal: reqAbort.signal
        });

        const lensPayload = {
          sessionId: session.sessionId,
          lens: result.lens,
          analysis: result.analysis,
          telemetry: result.telemetry
        };
        if (result.lens === 'catalog') {
          await persistLatestReport(reportsDir, 'latest-portfolio.json', lensPayload);
        } else {
          try {
            const existing = JSON.parse(await fs.readFile(path.join(reportsDir, 'latest-portfolio.json'), 'utf8'));
            const merged = {
              ...existing,
              sessionId: session.sessionId,
              lens: result.lens,
              telemetry: result.telemetry
            };
            if (result.lens === 'templates' && result.analysis) {
              merged.analysis = {
                ...(existing?.analysis || {}),
                ...result.analysis,
                projects: existing?.analysis?.projects || []
              };
            }
            await persistLatestReport(reportsDir, 'latest-portfolio.json', merged);
          } catch {
            /* ignore if no base portfolio report yet */
          }
        }

        return sendJson(res, 200, lensPayload);
      }

      if (req.method === 'POST' && pathname === '/api/templates/export') {
        const body = await readJsonBody(req);
        const result = await exportReusableTemplate({ ...body, outputBaseDir: exportsDir });
        if (body.openFolder !== false) {
          await openFolderInExplorer(result.exportDir).catch(() => {});
        }
        return sendJson(res, 200, result);
      }

      if (req.method === 'POST' && pathname === '/api/reports/save') {
        const body = await readJsonBody(req);
        const baseDir = reportsDir;
        await fs.mkdir(baseDir, { recursive: true });
        const rawTitle = String(body.title || 'repoatlas-report')
          .toLowerCase()
          .replace(/[^a-z0-9_-]+/g, '-')
          .replace(/^-+|-+$/g, '') || 'repoatlas-report';
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        let mdPath = null;
        let jsonPath = null;
        if (typeof body.markdown === 'string' && body.markdown.trim()) {
          mdPath = path.join(baseDir, `${rawTitle}-${stamp}.md`);
          await fs.writeFile(mdPath, body.markdown, 'utf8');
          await fs.writeFile(path.join(baseDir, 'latest-report.md'), body.markdown, 'utf8');
        }
        if (body.jsonData !== undefined) {
          jsonPath = path.join(baseDir, `${rawTitle}-${stamp}.json`);
          const jsonText = typeof body.jsonData === 'string' ? body.jsonData : JSON.stringify(body.jsonData, null, 2);
          await fs.writeFile(jsonPath, jsonText, 'utf8');
          await fs.writeFile(path.join(baseDir, 'latest-report.json'), jsonText, 'utf8');
        }
        if (body.openFolder !== false) {
          await openFolderInExplorer(baseDir).catch(() => {});
        }
        return sendJson(res, 200, { ok: true, dir: baseDir, mdPath, jsonPath });
      }

      if ((req.method === 'GET' || req.method === 'POST' || req.method === 'DELETE') && pathname === '/api/discovery/cache') {
        const cachePath = path.join(reportsDir, 'latest-discovery.json');
        if (req.method === 'GET') {
          try {
            const cache = JSON.parse(await fs.readFile(cachePath, 'utf8'));
            return sendJson(res, 200, { ok: true, hasCache: Boolean(cache), cache });
          } catch {
            return sendJson(res, 200, { ok: true, hasCache: false, cache: null });
          }
        }
        const body = req.method === 'POST' ? await readJsonBody(req) : {};
        if (req.method === 'DELETE' || body?.clear === true) {
          await fs.unlink(cachePath).catch(() => {});
          return sendJson(res, 200, { ok: true, cleared: true });
        }
        const payload = {
          sourceMode: body?.sourceMode === 'github' ? 'github' : body?.sourceMode === 'local' ? 'local' : null,
          localProjects: Array.isArray(body?.localProjects) ? body.localProjects : [],
          possibleProjects: Array.isArray(body?.possibleProjects) ? body.possibleProjects : [],
          duplicateGroups: Array.isArray(body?.duplicateGroups) ? body.duplicateGroups : [],
          githubRepos: Array.isArray(body?.githubRepos) ? body.githubRepos : [],
          githubSummary: body?.githubSummary && typeof body.githubSummary === 'object' ? body.githubSummary : null,
          selectedLocalPaths: Array.isArray(body?.selectedLocalPaths) ? body.selectedLocalPaths.map(String) : [],
          selectedGithubRepos: Array.isArray(body?.selectedGithubRepos) ? body.selectedGithubRepos.map(String) : [],
          selectedDrives: Array.isArray(body?.selectedDrives) ? body.selectedDrives.map(String) : [],
          aiFilter: typeof body?.aiFilter === 'string' ? body.aiFilter : 'ALL',
          statusFilter: typeof body?.statusFilter === 'string' ? body.statusFilter : 'all',
          severityFilter: typeof body?.severityFilter === 'string' ? body.severityFilter : 'all',
          customRoot: typeof body?.customRoot === 'string' ? body.customRoot : '',
          lastScanInfo: body?.lastScanInfo && typeof body.lastScanInfo === 'object' ? body.lastScanInfo : null,
          scanType: typeof body?.scanType === 'string' ? body.scanType : null,
          savedAt: typeof body?.savedAt === 'string' ? body.savedAt : new Date().toISOString()
        };
        await persistLatestReport(reportsDir, 'latest-discovery.json', payload);
        return sendJson(res, 200, { ok: true, savedAt: payload.savedAt });
      }

      if (req.method === 'GET' && pathname === '/api/reports/latest') {
        const readOpt = async (name) => {
          try {
            return JSON.parse(await fs.readFile(path.join(reportsDir, name), 'utf8'));
          } catch {
            return null;
          }
        };
        const [portfolio, xray, chat, discovery] = await Promise.all([
          readOpt('latest-portfolio.json'),
          readOpt('latest-xray.json'),
          readOpt('latest-chat.json'),
          readOpt('latest-discovery.json')
        ]);
        const sessionActive = Boolean(
          (portfolio?.sessionId && sessions.has(portfolio.sessionId)) ||
          (xray?.sessionId && sessions.has(xray.sessionId))
        );
        return sendJson(res, 200, {
          ok: true,
          hasPortfolio: Boolean(portfolio),
          hasXray: Boolean(xray),
          hasChat: Boolean(chat?.messages?.length),
          hasDiscovery: Boolean(discovery),
          sessionActive,
          portfolio,
          xray,
          chat,
          discovery
        });
      }

      if (req.method === 'POST' && pathname === '/api/project/breakdown') {
        const body = await readJsonBody(req);
        const result = await inspectProjectBreakdown(body.path, {
          budgetTokens: body.budgetTokens || 3_500_000
        });
        return sendJson(res, 200, result);
      }

      if (req.method === 'POST' && pathname === '/api/analyze/repo') {
        const body = await readJsonBody(req);
        const wantStream = body.stream === true;
        const cfg = await resolveEffectiveKeys();
        const apiKey = (body.subqApiKey && String(body.subqApiKey).trim()) || cfg.subqApiKey;

        if (wantStream) {
          res.writeHead(200, {
            ...BASE_SECURITY_HEADERS,
            'Content-Type': 'application/x-ndjson; charset=utf-8',
            'Cache-Control': 'no-store'
          });
          res.flushHeaders?.();
        }

        const t0 = Date.now();
        try {
          const tCloneStart = Date.now();
          const projects = await resolveSelectedProjects({
            projectPaths: body.projectPath ? [body.projectPath] : [],
            githubRepos: body.githubRepo ? [body.githubRepo] : [],
            githubToken: cfg.githubToken,
            signal: reqAbort.signal,
            onProgress: wantStream
              ? (p) => writeNdjson(res, { type: 'stage', stage: 'cloning', ...p })
              : null
          });
          if (projects.length === 0) {
            if (wantStream) {
              writeNdjson(res, { type: 'error', error: 'Select a repository to inspect.' });
              return res.end();
            }
            return sendJson(res, 400, { error: 'Select a repository to inspect.' });
          }
          const cloneMs = body.githubRepo ? Date.now() - tCloneStart : 0;

          const targetProject = projects[0];
          let budget = Math.min(Number(body.maxTokens) || 3_000_000, 3_200_000);
          let packed;
          let sessionId;
          let result;
          let packMs = 0;
          let savantMs = 0;
          for (let attempt = 0; attempt < 3; attempt += 1) {
            if (wantStream) {
              writeNdjson(res, {
                type: 'stage',
                stage: 'packing',
                projectsCount: 1,
                cloneMs
              });
            }
            const tPackStart = Date.now();
            packed = await packProjects([targetProject], {
              maxTokens: budget,
              mode: 'single',
              includeLineNumbers: attempt === 0,
              includeSubdirs: Array.isArray(body.includeSubdirs) ? body.includeSubdirs : null,
              excludeSubdirs: Array.isArray(body.excludeSubdirs) ? body.excludeSubdirs : null
            });
            packMs += Date.now() - tPackStart;
            sessionId = `repoatlas-xray-${packed.contextHash}`;
            if (wantStream) {
              writeNdjson(res, {
                type: 'stage',
                stage: 'savant',
                model: SAVANT_MODEL,
                estimatedTokens: packed.estimatedTokens,
                totalFiles: packed.totalFiles,
                attempt: attempt + 1,
                maxAttempts: 3,
                cloneMs,
                packMs,
                timeoutSec: 360
              });
            }
            const tSavantStart = Date.now();
            try {
              result = await inspectSingleRepo({
                context: packed.context,
                projectMeta: targetProject,
                language: body.language || 'en',
                reasoningEffort: body.reasoningEffort || 'high',
                sessionId,
                apiKey,
                onChunk: wantStream
                  ? (info) => writeNdjson(res, { type: 'stage', stage: 'streaming', ...info })
                  : null,
                signal: reqAbort.signal
              });
              savantMs = result.telemetry?.durationMs || (Date.now() - tSavantStart);
              break;
            } catch (err) {
              if (isContextWindowError(err) && attempt < 2) {
                budget = Math.max(250_000, Math.floor(budget * 0.6));
                if (wantStream) {
                  writeNdjson(res, {
                    type: 'stage',
                    stage: 'retrying',
                    attempt: attempt + 2,
                    nextBudget: budget
                  });
                }
                continue;
              }
              throw err;
            }
          }

          const { context: packedContext, ...packStats } = packed;
          rememberSession(sessionId, {
            sessionId,
            mode: 'single',
            context: packedContext,
            baseMessages: result.baseMessages,
            packStats
          });

          const totalMs = Date.now() - t0;
          const payload = {
            sessionId,
            project: targetProject,
            packStats,
            analysis: result.analysis,
            telemetry: result.telemetry,
            timings: { cloneMs, packMs, savantMs, totalMs }
          };

          await persistLatestReport(reportsDir, 'latest-xray.json', payload);
          await persistLatestReport(reportsDir, 'latest-chat.json', {
            sessionId: payload.sessionId,
            updatedAt: new Date().toISOString(),
            messages: []
          });

          if (wantStream) {
            writeNdjson(res, { type: 'done', data: payload });
            return res.end();
          }
          return sendJson(res, 200, payload);
        } catch (err) {
          if (wantStream) {
            writeNdjson(res, { type: 'error', error: err.message });
            return res.end();
          }
          throw err;
        }
      }

      if (req.method === 'POST' && pathname === '/api/chat') {
        const body = await readJsonBody(req);
        const cfg = await resolveEffectiveKeys();
        const apiKey = (body.subqApiKey && String(body.subqApiKey).trim()) || cfg.subqApiKey;
        const session = sessions.get(body.sessionId);
        if (!session) {
          return sendJson(res, 404, {
            error: 'Analysis session expired or not found. Run Portfolio Brain or Deep X-Ray first.'
          });
        }

        const reply = await chatWithContext({
          baseMessages: session.baseMessages,
          context: session.context,
          sessionId: session.sessionId,
          history: body.history || [],
          question: body.question,
          language: body.language || 'en',
          reasoningEffort: body.reasoningEffort || 'low',
          apiKey,
          signal: reqAbort.signal
        });

        const baseHistory = Array.isArray(body.history)
          ? body.history.map((m) => ({
              role: m?.role === 'assistant' ? 'assistant' : 'user',
              content: String(m?.content || '')
            }))
          : [];
        await persistLatestReport(reportsDir, 'latest-chat.json', {
          sessionId: session.sessionId,
          updatedAt: new Date().toISOString(),
          messages: [
            ...baseHistory,
            { role: 'user', content: String(body.question || '') },
            { role: 'assistant', content: String(reply.answer || ''), telemetry: reply.telemetry || null }
          ]
        });

        return sendJson(res, 200, reply);
      }

      // Serve static files from public/ with strict path traversal & symlink protection
      if (req.method === 'GET' || req.method === 'HEAD') {
        const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
        const safePath = path.resolve(PUBLIC_DIR, rel);
        const relCheck = path.relative(PUBLIC_DIR, safePath);
        if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
          return sendJson(res, 403, { error: 'Forbidden' });
        }
        try {
          const [realPublic, realFile] = await Promise.all([
            fs.realpath(PUBLIC_DIR),
            fs.realpath(safePath)
          ]);
          const realRel = path.relative(realPublic, realFile);
          if (realRel.startsWith('..') || path.isAbsolute(realRel)) {
            return sendJson(res, 403, { error: 'Forbidden' });
          }
          const stat = await fs.stat(realFile);
          if (!stat.isFile()) return sendJson(res, 404, { error: 'Not found' });
          const ext = path.extname(realFile).toLowerCase();
          const mime = MIME_TYPES[ext] || 'application/octet-stream';
          const rangeHeader = req.headers.range;
          if (rangeHeader && /^bytes=\d*-\d*$/i.test(rangeHeader)) {
            const [sStr, eStr] = rangeHeader.replace(/bytes=/i, '').split('-');
            let start;
            let end;
            if (!sStr && eStr) {
              const suffix = Math.min(stat.size, Number.parseInt(eStr, 10));
              start = Math.max(0, stat.size - suffix);
              end = stat.size - 1;
            } else {
              start = sStr ? Number.parseInt(sStr, 10) : 0;
              end = eStr ? Math.min(stat.size - 1, Number.parseInt(eStr, 10)) : stat.size - 1;
            }
            if (start > end || start >= stat.size) {
              res.writeHead(416, { ...BASE_SECURITY_HEADERS, 'Content-Range': `bytes */${stat.size}` });
              return res.end();
            }
            res.writeHead(206, {
              ...BASE_SECURITY_HEADERS,
              'Content-Range': `bytes ${start}-${end}/${stat.size}`,
              'Accept-Ranges': 'bytes',
              'Content-Length': end - start + 1,
              'Content-Type': mime
            });
            if (req.method === 'HEAD') return res.end();
            const stream = fsSync.createReadStream(realFile, { start, end });
            stream.on('error', () => {
              if (!res.destroyed) res.destroy();
            });
            res.on('close', () => stream.destroy());
            return stream.pipe(res);
          }
          res.writeHead(200, {
            ...BASE_SECURITY_HEADERS,
            'Accept-Ranges': 'bytes',
            'Content-Length': stat.size,
            'Content-Type': mime
          });
          if (req.method === 'HEAD') return res.end();
          const stream = fsSync.createReadStream(realFile);
          stream.on('error', () => {
            if (!res.destroyed) res.destroy();
          });
          res.on('close', () => stream.destroy());
          return stream.pipe(res);
        } catch {
          return sendJson(res, 404, { error: 'Not found' });
        }
      }

      return sendJson(res, 404, { error: 'Route not found' });
    } catch (err) {
      return sendJson(res, err?.statusCode || 500, { error: err.message || 'Internal server error' });
    }
  });
  server.requestTimeout = 0;
  return server;
}

export async function openDashboardInBrowser(url, { appMode = false } = {}) {
  const spawnSafe = (cmd, args) =>
    new Promise((resolve) => {
      try {
        const c = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true });
        c.once('error', () => resolve(false));
        c.once('spawn', () => {
          c.unref();
          resolve(true);
        });
      } catch {
        resolve(false);
      }
    });

  if (process.platform === 'win32') {
    if (appMode) {
      const edgeCandidates = [
        path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe')
      ];
      for (const exe of edgeCandidates) {
        if (fsSync.existsSync(exe) && (await spawnSafe(exe, [`--app=${url}`]))) return true;
      }
    }
    return spawnSafe('cmd', ['/c', 'start', '', url]);
  }
  if (process.platform === 'darwin') {
    if (appMode) {
      const chromeApp = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
      if (fsSync.existsSync(chromeApp) && (await spawnSafe(chromeApp, [`--app=${url}`]))) return true;
    }
    return spawnSafe('open', [url]);
  }
  if (appMode) {
    for (const bin of ['google-chrome', 'chromium', 'chromium-browser', 'microsoft-edge']) {
      if (await spawnSafe(bin, [`--app=${url}`])) return true;
    }
  }
  return spawnSafe('xdg-open', [url]);
}

export async function startServer({ port = null, open = false, appMode = false } = {}) {
  const config = await getConfig();
  const initialPort = Number.isInteger(port) && port >= 1 && port <= 65535 ? port : config.port;
  const server = createServer();

  let boundPort = initialPort;
  for (let offset = 0; offset < 10; offset += 1) {
    const candidate = initialPort + offset;
    try {
      await new Promise((resolve, reject) => {
        const onError = (err) => {
          server.removeListener('listening', onListen);
          reject(err);
        };
        const onListen = () => {
          server.removeListener('error', onError);
          resolve();
        };
        server.once('error', onError);
        server.once('listening', onListen);
        server.listen(candidate, '127.0.0.1');
      });
      boundPort = candidate;
      break;
    } catch (err) {
      if (err?.code === 'EADDRINUSE' && offset < 9) {
        if (offset === 0) {
          console.log(`Port ${candidate} is already in use; trying next available port...`);
        }
        continue;
      }
      if (err?.code === 'EACCES') {
        throw new Error(`Permission denied binding to 127.0.0.1:${candidate}. Try PORT=4180.`);
      }
      throw err;
    }
  }

  const url = `http://localhost:${boundPort}`;
  console.log(`RepoAtlas running at ${url} (Model: ${SAVANT_MODEL})`);
  if (open || appMode) {
    await openDashboardInBrowser(url, { appMode });
  }

  const shutdown = () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  return { server, port: boundPort, url };
}

let isDirectRun = false;
if (process.argv[1]) {
  try {
    isDirectRun = import.meta.url === pathToFileURL(fsSync.realpathSync(process.argv[1])).href;
  } catch {
    isDirectRun = import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
  }
}

if (isDirectRun) {
  startServer().catch((err) => {
    console.error(`Failed to start RepoAtlas: ${err.message}`);
    process.exit(1);
  });
}
