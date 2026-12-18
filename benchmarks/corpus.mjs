import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { PINNED_OSS_REPOS } from './ground-truth.mjs';
import { estimateBpeTokens } from '../src/packer.js';

const execFileAsync = promisify(execFile);
const BENCH_DIR = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(BENCH_DIR, '..');
export const DEFAULT_CORPUS_ROOT = path.join(ROOT_DIR, '.repoatlas-cache', 'benchmark-corpus');

async function runGit(args, cwd) {
  const gitEnv = {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_NOSYSTEM: '1'
  };
  delete gitEnv.SUBQ_API_KEY;
  delete gitEnv.GITHUB_TOKEN;
  delete gitEnv.GH_TOKEN;
  const fullArgs = [
    '-c',
    'protocol.file.allow=never',
    '-c',
    'core.hooksPath=',
    '-c',
    'core.fsmonitor=false',
    ...args
  ];
  const { stdout } = await execFileAsync('git', fullArgs, {
    cwd,
    env: gitEnv,
    timeout: 120_000,
    windowsHide: true,
    maxBuffer: 10 * 1024 * 1024
  });
  return stdout.trim();
}

async function ensurePinnedOssRepo(ossRoot, spec, refresh = false) {
  const repoDir = path.join(ossRoot, spec.name);
  if (!refresh) {
    try {
      const headSha = await runGit(['rev-parse', 'HEAD'], repoDir);
      if (headSha === spec.sha) {
        return repoDir;
      }
    } catch {
      // not cloned yet or different SHA
    }
  }

  await fs.rm(repoDir, { recursive: true, force: true });
  await fs.mkdir(repoDir, { recursive: true });

  await runGit(['init', '-q'], repoDir);
  await runGit(['remote', 'add', 'origin', `https://github.com/${spec.slug}.git`], repoDir);
  await runGit(['fetch', '--depth', '1', 'origin', spec.sha], repoDir);
  await runGit(['checkout', '--detach', 'FETCH_HEAD'], repoDir);
  return repoDir;
}

function buildWorkspaceRepoSpecs() {
  const nowIso = '2026-12-16T10:00:00Z';
  const staleIso = '2026-08-18T10:00:00Z';
  const archiveIso = '2025-11-02T09:00:00Z';

  return [
    {
      name: 'orbit-api',
      projectType: 'backend',
      techStack: ['Node.js', 'HTTP', 'Postgres', 'Redis'],
      aiTools: ['Claude Code', 'Cursor'],
      latestActivityDate: nowIso,
      lastCommitDate: nowIso,
      branch: 'main',
      hasTests: true,
      todoCount: 1,
      files: {
        'package.json': JSON.stringify(
          {
            name: 'orbit-api',
            version: '2.4.0',
            type: 'module',
            scripts: { start: 'node src/server.js', test: 'node --test' }
          },
          null,
          2
        ),
        'README.md': [
          '# Orbit API',
          '',
          'Core billing, telemetry, invoice, and tenant API gateway target for Orbit Cloud.',
          'Runs on port 4201 behind `orbit-edge-proxy`.'
        ].join('\n'),
        '.cursorrules': 'Use ESM modules, parameterized SQL queries, and strict tenant isolation.',
        'CLAUDE.md': 'Primary production API service. Always preserve tenant_id scoping.',
        '.env': [
          'PORT=4201',
          'STRIPE_KEY=sk_test_benchmark0000000000000000',
          'DATABASE_URL=postgres://orbit:benchpass@localhost:5432/orbit'
        ].join('\n'),
        'src/server.js': [
          "import http from 'node:http';",
          "import { handleHealth, handleDeepHealth } from './routes/health.js';",
          "import { handleTelemetrySummary } from './routes/telemetry.js';",
          "import { handleExports } from './routes/exports.js';",
          "import { handleBillingWebhook } from './routes/webhooks.js';",
          "import { handleListInvoices } from './routes/invoices.js';",
          "import { handleCreateCharge } from './routes/charges.js';",
          "import { resolveTenant } from './middleware/tenant.js';",
          "import { resolveIdentity } from './middleware/identity.js';",
          "import { verifyCsrf } from './middleware/csrf.js';",
          '',
          'const defaultDb = { async query() { return { rows: [] }; } };',
          '',
          'export function createApiServer({ db = defaultDb } = {}) {',
          '  return http.createServer(async (req, res) => {',
          '    const url = new URL(req.url || \'/\', \'http://localhost\');',
          "    if (req.method === 'GET' && url.pathname === '/api/v1/health') return handleHealth(req, res);",
          "    if (req.method === 'GET' && url.pathname === '/api/v1/health/deep') return handleDeepHealth(req, res);",
          "    if (req.method === 'GET' && url.pathname === '/api/v1/telemetry/summary') return handleTelemetrySummary(req, res);",
          "    if (req.method === 'GET' && (url.pathname === '/api/v1/exports' || url.pathname === '/api/v2/exports')) return handleExports(req, res);",
          "    if (req.method === 'POST' && url.pathname === '/api/v1/webhooks/billing') return handleBillingWebhook(req, res);",
          '    const tenantId = resolveTenant(req);',
          '    if (!tenantId) {',
          '      res.writeHead(400, { "Content-Type": "application/json" });',
          '      return res.end(JSON.stringify({ error: "Missing tenant header" }));',
          '    }',
          '    const actor = resolveIdentity(req);',
          '    if (!actor) {',
          '      res.writeHead(401, { "Content-Type": "application/json" });',
          '      return res.end(JSON.stringify({ error: "Unauthorized" }));',
          '    }',
          "    if (req.method === 'GET' && url.pathname === '/api/v1/invoices') return handleListInvoices(req, res, tenantId, url, db);",
          "    if (req.method === 'POST' && url.pathname === '/api/v1/charges') {",
          '      if (!verifyCsrf(req)) {',
          '        res.writeHead(403, { "Content-Type": "application/json" });',
          '        return res.end(JSON.stringify({ error: "CSRF mismatch" }));',
          '      }',
          '      return handleCreateCharge(req, res, tenantId);',
          '    }',
          '    res.writeHead(404);',
          '    res.end();',
          '  });',
          '}'
        ].join('\n'),
        'src/routes/health.js': [
          'export function handleHealth(_req, res) {',
          "  res.writeHead(200, { 'Content-Type': 'application/json' });",
          "  res.end(JSON.stringify({ ok: true, service: 'orbit-api', version: 'v1' }));",
          '}',
          '',
          'export function handleDeepHealth(_req, res) {',
          "  res.writeHead(200, { 'Content-Type': 'application/json' });",
          "  res.end(JSON.stringify({ ok: true, db: 'connected', redis: 'connected' }));",
          '}'
        ].join('\n'),
        'src/routes/telemetry.js': [
          'export function handleTelemetrySummary(_req, res) {',
          '  const summary = {',
          '    activeTenants: 142,',
          '    p95LatencyMs: 38,',
          '    errorRatePct: 0.12',
          '  };',
          "  res.writeHead(200, { 'Content-Type': 'application/json' });",
          '  res.end(JSON.stringify(summary));',
          '}',
          '',
          "export const TELEMETRY_ROUTE = '/api/v1/telemetry/summary';"
        ].join('\n'),
        'src/routes/exports.js': [
          'export function handleExports(req, res) {',
          "  const isV2 = String(req.url || '').startsWith('/api/v2/exports');",
          "  res.writeHead(200, { 'Content-Type': 'application/json' });",
          '  res.end(JSON.stringify({ schemaVersion: isV2 ? 2 : 1, format: "csv", items: [] }));',
          '}'
        ].join('\n'),
        'src/routes/webhooks.js': [
          'export async function handleBillingWebhook(req, res) {',
          '  const chunks = [];',
          '  for await (const chunk of req) chunks.push(chunk);',
          "  const rawBody = Buffer.concat(chunks).toString('utf8');",
          '  // TODO: Pending HMAC envelope verification before trusting inbound event payload',
          '  let event = {};',
          '  try {',
          '    event = JSON.parse(rawBody || "{}");',
          '  } catch {',
          "    res.writeHead(400, { 'Content-Type': 'application/json' });",
          "    return res.end(JSON.stringify({ error: 'Invalid JSON' }));",
          '  }',
          "  res.writeHead(202, { 'Content-Type': 'application/json' });",
          '  return res.end(JSON.stringify({ accepted: true, eventType: event.type || "unknown" }));',
          '}'
        ].join('\n'),
        'src/routes/invoices.js': [
          "import { listInvoicesByTenant } from '../db/invoices.js';",
          '',
          'export function clampLimit(raw) {',
          '  const n = Number.parseInt(String(raw ?? 25), 10);',
          '  if (!Number.isFinite(n)) return 25;',
          '  return Math.max(1, Math.min(100, n));',
          '}',
          '',
          'export async function handleListInvoices(_req, res, tenantId, url, db) {',
          "  const cursor = String(url.searchParams.get('cursor') || '');",
          "  const limit = clampLimit(url.searchParams.get('limit'));",
          '  const rows = await listInvoicesByTenant({ db, tenantId, cursor, limit });',
          "  res.writeHead(200, { 'Content-Type': 'application/json' });",
          '  res.end(JSON.stringify({ items: rows, nextCursor: null }));',
          '}'
        ].join('\n'),
        'src/routes/charges.js': [
          'const seenKeys = new Map();',
          '',
          'export async function handleCreateCharge(req, res, tenantId) {',
          "  const idempotencyKey = String(req.headers['idempotency-key'] || '').trim();",
          '  if (idempotencyKey && seenKeys.has(`${tenantId}:${idempotencyKey}`)) {',
          "    res.writeHead(200, { 'Content-Type': 'application/json' });",
          '    return res.end(JSON.stringify(seenKeys.get(`${tenantId}:${idempotencyKey}`)));',
          '  }',
          '  const charge = { id: `chg_${Date.now()}`, tenantId, status: "captured" };',
          '  if (idempotencyKey) seenKeys.set(`${tenantId}:${idempotencyKey}`, charge);',
          "  res.writeHead(201, { 'Content-Type': 'application/json' });",
          '  return res.end(JSON.stringify(charge));',
          '}'
        ].join('\n'),
        'src/db/invoices.js': [
          'export async function listInvoicesByTenant({ db, tenantId, cursor = "", limit = 25 }) {',
          '  const sql = `',
          '    SELECT id, tenant_id, amount_cents, status, created_at',
          '    FROM invoices',
          '    WHERE tenant_id = $1 AND id > $2',
          '    ORDER BY id ASC',
          '    LIMIT $3',
          '  `;',
          '  if (!db) return [];',
          '  const result = await db.query(sql, [String(tenantId), String(cursor), Number(limit)]);',
          '  return result.rows || [];',
          '}'
        ].join('\n'),
        'src/middleware/tenant.js': [
          'export function resolveTenant(req) {',
          "  const raw = req.headers['x-tenant-id'];",
          "  const tenantId = typeof raw === 'string' ? raw.trim() : '';",
          '  return /^[a-zA-Z0-9_-]{3,64}$/.test(tenantId) ? tenantId : "";',
          '}'
        ].join('\n'),
        'src/middleware/identity.js': [
          'export function resolveIdentity(req) {',
          "  const verifiedActor = req.headers['x-verified-actor'];",
          "  if (typeof verifiedActor === 'string' && verifiedActor.trim()) {",
          "    return { actorId: verifiedActor.trim(), source: 'trusted-upstream' };",
          '  }',
          '  return null;',
          '}'
        ].join('\n'),
        'src/middleware/rbac.js': [
          'export function requireAdminAccess(payload) {',
          '  if (!payload || typeof payload !== "object") return false;',
          "  return payload.role === 'superadmin';",
          '}'
        ].join('\n'),
        'src/middleware/csrf.js': [
          "import crypto from 'node:crypto';",
          '',
          'export function verifyCsrf(req) {',
          "  const headerToken = String(req.headers['x-csrf-token'] || '');",
          "  const cookieMatch = String(req.headers.cookie || '').match(/(?:^|;\\s*)orbit_csrf=([^;]+)/);",
          "  const cookieToken = cookieMatch ? decodeURIComponent(cookieMatch[1]) : '';",
          '  if (!headerToken || !cookieToken) return false;',
          '  const a = Buffer.from(headerToken, "utf8");',
          '  const b = Buffer.from(cookieToken, "utf8");',
          '  if (a.length !== b.length) return false;',
          '  return crypto.timingSafeEqual(a, b);',
          '}'
        ].join('\n'),
        'src/cache/keyBuilder.js': [
          'export function buildInvoiceCacheKey(tenantId, invoiceId) {',
          '  return `tenant:${tenantId}:invoice:${invoiceId}`;',
          '}',
          '',
          'export async function readCachedInvoice(redis, tenantId, invoiceId) {',
          '  const key = buildInvoiceCacheKey(tenantId, invoiceId);',
          '  const raw = await redis.get(key);',
          '  return raw ? JSON.parse(raw) : null;',
          '}'
        ].join('\n'),
        'src/consumers/billingEvents.js': [
          'export function handleInvoiceSettledEvent(eventPayload, ledger) {',
          '  const invoiceId = eventPayload?.invoice_id;',
          '  const totalCents = Number(eventPayload?.total_cents ?? 0);',
          '  if (!invoiceId || !Number.isFinite(totalCents)) {',
          "    throw new Error('Malformed invoice.settled event payload');",
          '  }',
          '  return ledger.recordSettlement({ invoiceId, totalCents });',
          '}'
        ].join('\n')
      }
    },

    {
      name: 'orbit-web',
      projectType: 'web',
      techStack: ['JavaScript', 'Browser', 'Fetch API'],
      aiTools: ['Antigravity', 'VS Code'],
      latestActivityDate: nowIso,
      lastCommitDate: nowIso,
      branch: 'main',
      hasTests: false,
      todoCount: 0,
      files: {
        'package.json': JSON.stringify(
          {
            name: 'orbit-web',
            version: '1.9.0',
            type: 'module'
          },
          null,
          2
        ),
        'README.md': '# Orbit Web\n\nCustomer billing and telemetry dashboard for Orbit Cloud.',
        '.gemini/antigravity.json': JSON.stringify({ workspace: 'orbit-web', framework: 'vanilla-esm' }, null, 2),
        '.vscode/settings.json': JSON.stringify({ 'editor.tabSize': 2 }, null, 2),
        'src/apiClient.js': [
          "export const API_BASE = 'https://edge.orbitcloud.local';",
          '',
          'export async function apiFetch(path, options = {}) {',
          '  const res = await fetch(`${API_BASE}${path}`, {',
          '    ...options,',
          "    credentials: 'include',",
          '    headers: {',
          "      'Content-Type': 'application/json',",
          '      ...(options.headers || {})',
          '    }',
          '  });',
          '  if (!res.ok) throw new Error(`HTTP ${res.status}`);',
          '  return res.json();',
          '}'
        ].join('\n'),
        'src/telemetryClient.js': [
          "import { apiFetch } from './apiClient.js';",
          '',
          'export async function fetchTelemetrySummary(tenantId) {',
          "  return apiFetch('/api/v2/telemetry/summary', {",
          "    method: 'GET',",
          '    headers: {',
          "      'x-tenant-id': tenantId",
          '    }',
          '  });',
          '}'
        ].join('\n'),
        'src/healthClient.js': [
          "import { apiFetch } from './apiClient.js';",
          '',
          'export async function checkApiHealth() {',
          "  return apiFetch('/api/v1/health', { method: 'GET' });",
          '}'
        ].join('\n'),
        'src/exportClient.js': [
          "import { apiFetch } from './apiClient.js';",
          '',
          'export async function downloadExports(tenantId) {',
          "  return apiFetch('/api/v2/exports', {",
          "    method: 'GET',",
          "    headers: { 'x-tenant-id': tenantId }",
          '  });',
          '}'
        ].join('\n'),
        'src/guards/adminGate.js': [
          'export function canOpenAdminConsole(decodedJwt) {',
          "  return decodedJwt?.role === 'superadmin';",
          '}'
        ].join('\n')
      }
    },

    {
      name: 'orbit-edge-proxy',
      projectType: 'backend',
      techStack: ['Node.js', 'HTTP Proxy', 'CORS'],
      aiTools: ['Cursor'],
      latestActivityDate: nowIso,
      lastCommitDate: nowIso,
      branch: 'main',
      hasTests: false,
      todoCount: 0,
      files: {
        'package.json': JSON.stringify({ name: 'orbit-edge-proxy', version: '1.3.0', type: 'module' }, null, 2),
        'README.md': '# Orbit Edge Proxy\n\nEdge reverse proxy and CORS gateway sitting in front of `orbit-api`.',
        '.cursorrules': 'Keep request forwarding fast with minimal header overhead.',
        'src/cors.js': [
          'export function applyCorsHeaders(req, res) {',
          '  const origin = req.headers.origin;',
          '  if (origin) {',
          "    res.setHeader('Access-Control-Allow-Origin', origin);",
          "    res.setHeader('Vary', 'Origin');",
          '  }',
          "  res.setHeader('Access-Control-Allow-Credentials', 'true');",
          "  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');",
          "  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,X-CSRF-Token,X-Tenant-Id');",
          '}'
        ].join('\n'),
        'src/proxy.js': [
          "import http from 'node:http';",
          '',
          "export const ALLOWED_FORWARD_HEADERS = new Set(['content-type', 'authorization', 'cookie', 'x-csrf-token', 'x-tenant-id']);",
          '',
          'export function buildUpstreamHeaders(incomingHeaders = {}) {',
          '  const forwarded = {};',
          '  for (const [key, value] of Object.entries(incomingHeaders)) {',
          '    const lower = key.toLowerCase();',
          "    if (ALLOWED_FORWARD_HEADERS.has(lower) || key.toLowerCase().startsWith('x-')) {",
          '      forwarded[lower] = value;',
          '    }',
          '  }',
          '  return forwarded;',
          '}',
          '',
          'export function forwardToApi(req, res, upstreamOrigin = "http://127.0.0.1:4201") {',
          '  const target = new URL(req.url || "/", upstreamOrigin);',
          '  const upstreamHeaders = buildUpstreamHeaders(req.headers);',
          '  const proxyReq = http.request(target, { method: req.method, headers: upstreamHeaders }, (upRes) => {',
          '    res.writeHead(upRes.statusCode || 502, upRes.headers);',
          '    upRes.pipe(res);',
          '  });',
          '  req.pipe(proxyReq);',
          '}'
        ].join('\n')
      }
    },

    {
      name: 'orbit-auth-service',
      projectType: 'backend',
      techStack: ['Node.js', 'JWT', 'Crypto'],
      aiTools: ['Claude Code'],
      latestActivityDate: nowIso,
      lastCommitDate: nowIso,
      branch: 'main',
      hasTests: true,
      todoCount: 0,
      files: {
        'package.json': JSON.stringify({ name: 'orbit-auth-service', version: '2.0.1', type: 'module' }, null, 2),
        'README.md': '# Orbit Auth Service\n\nIssues signed session JWTs and CSRF cookies for Orbit Cloud.',
        'CLAUDE.md': 'Always use JWT_SIGNING_KEY_V2 for active token issuance.',
        'src/config.js': [
          'export function getJwtSigningKey() {',
          '  const key = process.env.JWT_SIGNING_KEY_V2;',
          '  if (!key) {',
          "    throw new Error('JWT_SIGNING_KEY_V2 environment variable is required');",
          '  }',
          '  return key;',
          '}'
        ].join('\n'),
        'src/tokens.js': [
          "import crypto from 'node:crypto';",
          "import { getJwtSigningKey } from './config.js';",
          '',
          'export function issueSessionJwt({ userId, tenantId, isAdmin = false }) {',
          "  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');",
          '  const claims = {',
          '    sub: userId,',
          '    tid: tenantId,',
          "    entitlements: isAdmin ? ['org_admin'] : ['member'],",
          '    iat: Math.floor(Date.now() / 1000)',
          '  };',
          "  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');",
          "  const sig = crypto.createHmac('sha256', getJwtSigningKey()).update(`${header}.${payload}`).digest('base64url');",
          '  return `${header}.${payload}.${sig}`;',
          '}'
        ].join('\n'),
        'src/csrf.js': [
          "import crypto from 'node:crypto';",
          '',
          'export function issueCsrfCookieHeader() {',
          "  const token = crypto.randomBytes(24).toString('hex');",
          '  return {',
          '    token,',
          '    setCookie: `orbit_csrf=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Strict`',
          '  };',
          '}'
        ].join('\n')
      }
    },

    {
      name: 'orbit-worker',
      projectType: 'backend',
      techStack: ['Node.js', 'Redis', 'Queue'],
      aiTools: ['Windsurf'],
      latestActivityDate: nowIso,
      lastCommitDate: nowIso,
      branch: 'main',
      hasTests: false,
      todoCount: 1,
      files: {
        'package.json': JSON.stringify({ name: 'orbit-worker', version: '1.5.2', type: 'module' }, null, 2),
        'README.md': '# Orbit Worker\n\nBackground settlement publisher, cache prefetcher, and notification dispatcher.',
        '.windsurfrules': 'Keep background jobs lightweight and asynchronous.',
        'src/jobs/settlementPublisher.js': [
          'export async function publishInvoiceSettled(bus, settlement) {',
          '  const message = {',
          '    invoiceId: settlement.id,',
          '    amountCents: settlement.totalMinorUnits,',
          '    settledAt: new Date().toISOString()',
          '  };',
          "  await bus.publish('invoice.settled', message);",
          '  return message;',
          '}'
        ].join('\n'),
        'src/lib/dispatcher.js': [
          'export async function dispatchOnce(endpointUrl, payload) {',
          '  // Single-attempt delivery; TODO: add exponential backoff and dead-letter queue handling',
          '  const response = await fetch(endpointUrl, {',
          "    method: 'POST',",
          "    headers: { 'Content-Type': 'application/json' },",
          '    body: JSON.stringify(payload)',
          '  });',
          '  if (!response.ok) {',
          '    throw new Error(`Dispatch failed with status ${response.status}`);',
          '  }',
          '  return true;',
          '}'
        ].join('\n'),
        'src/lib/tokenVerify.js': [
          "import crypto from 'node:crypto';",
          '',
          'export function verifyWorkerJwt(token) {',
          "  const secret = process.env.JWT_SECRET || 'orbit-local-dev-key-2024';",
          "  const parts = String(token || '').split('.');",
          '  if (parts.length !== 3) return null;',
          "  const expected = crypto.createHmac('sha256', secret).update(`${parts[0]}.${parts[1]}`).digest('base64url');",
          '  if (expected !== parts[2]) return null;',
          "  return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));",
          '}'
        ].join('\n'),
        'src/cache/prefetch.js': [
          'export async function prefetchInvoice(redis, invoice) {',
          '  const cacheKey = `invoice:${invoice.id}`;',
          '  await redis.set(cacheKey, JSON.stringify(invoice), { EX: 300 });',
          '  return cacheKey;',
          '}',
          '',
          'export async function getPrefetchedInvoice(redis, invoiceId) {',
          '  const raw = await redis.get(`invoice:${invoiceId}`);',
          '  return raw ? JSON.parse(raw) : null;',
          '}'
        ].join('\n')
      }
    },

    {
      name: 'orbit-sdk',
      projectType: 'library',
      techStack: ['JavaScript', 'SDK'],
      aiTools: ['Cursor'],
      latestActivityDate: nowIso,
      lastCommitDate: nowIso,
      branch: 'main',
      hasTests: true,
      todoCount: 0,
      files: {
        'package.json': JSON.stringify({ name: '@orbit/sdk', version: '1.2.0', type: 'module' }, null, 2),
        'README.md': '# Orbit SDK\n\nOfficial JavaScript client SDK for Orbit Cloud APIs.',
        'src/httpClient.js': [
          'export class OrbitHttpClient {',
          '  constructor({ baseUrl, workspaceKey, fetchImpl = fetch }) {',
          '    this.baseUrl = baseUrl;',
          '    this.workspaceKey = workspaceKey;',
          '    this.fetchImpl = fetchImpl;',
          '  }',
          '',
          '  async request(path, options = {}) {',
          '    return this.fetchImpl(`${this.baseUrl}${path}`, {',
          '      ...options,',
          '      headers: {',
          "        'Content-Type': 'application/json',",
          "        'X-Workspace-Key': this.workspaceKey,",
          '        ...(options.headers || {})',
          '      }',
          '    });',
          '  }',
          '}'
        ].join('\n'),
        'src/payments.js': [
          "import crypto from 'node:crypto';",
          '',
          'export async function createChargeWithRetry(client, chargeInput) {',
          '  const idempotencyKey = chargeInput.idempotencyKey || crypto.randomUUID();',
          '  let lastResponse = null;',
          '  for (let attempt = 0; attempt < 3; attempt += 1) {',
          "    const res = await client.request('/api/v1/charges', {",
          "      method: 'POST',",
          '      headers: {',
          "        'Idempotency-Key': idempotencyKey",
          '      },',
          '      body: JSON.stringify(chargeInput)',
          '    });',
          '    lastResponse = res;',
          '    if (res.status !== 502 && res.status !== 504) {',
          '      return res.json();',
          '    }',
          '  }',
          '  throw new Error(`Charge failed after retries: ${lastResponse?.status}`);',
          '}'
        ].join('\n'),
        'src/pagination.js': [
          'export async function listInvoicesPage(client, { cursor = "", limit = 25 } = {}) {',
          '  const params = new URLSearchParams();',
          '  if (cursor) params.set("cursor", cursor);',
          '  params.set("limit", String(limit));',
          '  const res = await client.request(`/api/v1/invoices?${params.toString()}`, { method: "GET" });',
          '  return res.json();',
          '}'
        ].join('\n')
      }
    },

    {
      name: 'legacy-payments-archive',
      projectType: 'library',
      techStack: ['Node.js', 'Crypto', 'Payments'],
      aiTools: ['OpenCode'],
      latestActivityDate: archiveIso,
      lastCommitDate: archiveIso,
      branch: 'archive/v1',
      hasTests: true,
      todoCount: 0,
      files: {
        'package.json': JSON.stringify({ name: 'legacy-payments-archive', version: '1.0.8', type: 'module' }, null, 2),
        'README.md': '# Legacy Payments Archive\n\nArchived v1 payment primitives preserved for reference and salvage.',
        '.opencode/config.json': JSON.stringify({ status: 'archived' }, null, 2),
        'src/hmacEnvelope.js': [
          "import crypto from 'node:crypto';",
          '',
          'export function verifySignedEnvelope({ rawBody, signatureHeader, timestampHeader, secret, maxSkewSeconds = 300 }) {',
          '  if (!secret || !signatureHeader || !timestampHeader) return false;',
          '  const ts = Number.parseInt(String(timestampHeader), 10);',
          '  if (!Number.isFinite(ts)) return false;',
          '  const nowSec = Math.floor(Date.now() / 1000);',
          '  if (Math.abs(nowSec - ts) > maxSkewSeconds) return false;',
          "  const payload = `${ts}.${rawBody}`;",
          "  const expected = crypto.createHmac('sha256', secret).update(payload).digest('hex');",
          '  const a = Buffer.from(String(signatureHeader), "utf8");',
          '  const b = Buffer.from(expected, "utf8");',
          '  if (a.length !== b.length) return false;',
          '  return crypto.timingSafeEqual(a, b);',
          '}'
        ].join('\n'),
        'src/backoffScheduler.js': [
          'export function createBackoffQueue({ maxAttempts = 5, baseDelayMs = 200, maxDelayMs = 15_000, onDeadLetter = null } = {}) {',
          '  const deadLetters = [];',
          '',
          '  function computeDelay(attempt) {',
          '    const exp = Math.min(maxDelayMs, baseDelayMs * (2 ** attempt));',
          '    const jitter = Math.floor(Math.random() * Math.max(1, Math.floor(exp * 0.2)));',
          '    return exp + jitter;',
          '  }',
          '',
          '  async function enqueue(jobId, taskFn) {',
          '    let lastErr = null;',
          '    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {',
          '      try {',
          '        return await taskFn();',
          '      } catch (err) {',
          '        lastErr = err;',
          '        if (attempt + 1 < maxAttempts) {',
          '          await new Promise((r) => setTimeout(r, computeDelay(attempt)));',
          '        }',
          '      }',
          '    }',
          '    const record = { jobId, error: lastErr?.message || "Failed", failedAt: new Date().toISOString() };',
          '    deadLetters.push(record);',
          '    if (typeof onDeadLetter === "function") await onDeadLetter(record);',
          '    throw lastErr;',
          '  }',
          '',
          '  return { enqueue, deadLetters };',
          '}'
        ].join('\n')
      }
    },

    {
      name: 'orbit-api-copy-old',
      projectType: 'backend',
      techStack: ['Node.js', 'HTTP', 'Postgres'],
      aiTools: ['VS Code'],
      latestActivityDate: staleIso,
      lastCommitDate: staleIso,
      branch: 'backup/pre-hardening',
      hasTests: false,
      todoCount: 2,
      duplicateInfo: {
        groupId: 'orbit-api-cluster',
        role: 'older_copy',
        newestName: 'orbit-api',
        reason: 'Older copy of orbit-api missing /api/v1/health/deep and parameterized SQL'
      },
      files: {
        'package.json': JSON.stringify({ name: 'orbit-api', version: '2.1.0', type: 'module' }, null, 2),
        'README.md': '# Orbit API (Backup Snapshot)\n\nOlder backup copy of orbit-api from August 2026.',
        'src/server.js': [
          "import http from 'node:http';",
          "import { handleHealth } from './routes/health.js';",
          "import { handleListInvoices } from './routes/invoices.js';",
          '',
          'export function createApiServer() {',
          '  return http.createServer(async (req, res) => {',
          '    const url = new URL(req.url || \'/\', \'http://localhost\');',
          "    if (req.method === 'GET' && url.pathname === '/api/v1/health') return handleHealth(req, res);",
          "    if (req.method === 'GET' && url.pathname === '/api/v1/invoices') return handleListInvoices(req, res, url);",
          '    res.writeHead(404);',
          '    res.end();',
          '  });',
          '}'
        ].join('\n'),
        'src/routes/health.js': [
          'export function handleHealth(_req, res) {',
          "  res.writeHead(200, { 'Content-Type': 'application/json' });",
          "  res.end(JSON.stringify({ ok: true, service: 'orbit-api', version: 'v1' }));",
          '}'
        ].join('\n'),
        'src/routes/invoices.js': [
          "import { listInvoicesByTenant } from '../db/invoices.js';",
          '',
          'export async function handleListInvoices(_req, res, url) {',
          "  const tenantId = String(url.searchParams.get('tenant_id') || '');",
          '  const rows = await listInvoicesByTenant({ tenantId });',
          "  res.writeHead(200, { 'Content-Type': 'application/json' });",
          '  res.end(JSON.stringify({ items: rows }));',
          '}'
        ].join('\n'),
        'src/db/invoices.js': [
          'export async function listInvoicesByTenant({ db, tenantId }) {',
          '  const sql = `SELECT * FROM invoices WHERE tenant_id = \'${tenantId}\' ORDER BY id ASC`;',
          '  if (!db) return [];',
          '  const result = await db.query(sql);',
          '  return result.rows || [];',
          '}'
        ].join('\n')
      }
    }
  ];
}

async function ensureWorkspaceRepo(wsRoot, spec) {
  const repoDir = path.join(wsRoot, spec.name);
  await fs.rm(repoDir, { recursive: true, force: true });
  await fs.mkdir(repoDir, { recursive: true });

  const targetDate = new Date(spec.latestActivityDate || Date.now());
  for (const [relPath, content] of Object.entries(spec.files)) {
    const absPath = path.join(repoDir, relPath);
    await fs.mkdir(path.dirname(absPath), { recursive: true });
    await fs.writeFile(absPath, content.endsWith('\n') ? content : `${content}\n`, 'utf8');
    await fs.utimes(absPath, targetDate, targetDate).catch(() => {});
  }

  // Ensure gitignore excludes .env before committing baseline so git working tree stays clean
  await fs.writeFile(path.join(repoDir, '.gitignore'), '.env\n', 'utf8');
  await runGit(['init', '-q'], repoDir);
  await runGit(['config', 'user.email', 'benchmark@repoatlas.local'], repoDir);
  await runGit(['config', 'user.name', 'RepoAtlas Benchmark'], repoDir);
  await runGit(['add', '-A'], repoDir);
  await runGit(['commit', '-q', '-m', 'benchmark baseline'], repoDir);

  return repoDir;
}

function makeProjectRecord(spec, repoPath, source) {
  return {
    id: `${source}:${spec.name}`,
    name: spec.name,
    path: repoPath,
    source,
    projectType: spec.projectType || 'library',
    techStack: spec.techStack || [],
    aiTools: spec.aiTools || [],
    branch: spec.branch || 'main',
    githubSlug: spec.slug || '',
    fullName: spec.slug || spec.name,
    latestActivityDate: spec.latestActivityDate || '2026-12-16T10:00:00Z',
    lastCommitDate: spec.lastCommitDate || '2026-12-16T10:00:00Z',
    hasReadme: true,
    hasTests: Boolean(spec.hasTests),
    todoCount: spec.todoCount ?? 0,
    dirtyCount: 0,
    duplicateInfo: spec.duplicateInfo || null,
    estimatedTokens: estimateBpeTokens(Object.values(spec.files || {}).join('\n')) || 10_000
  };
}

export async function prepareBenchmarkCorpus({ corpusRoot = DEFAULT_CORPUS_ROOT, refresh = false } = {}) {
  const ossRoot = path.join(corpusRoot, 'oss');
  const wsRoot = path.join(corpusRoot, 'workspace');
  await fs.mkdir(ossRoot, { recursive: true });
  await fs.mkdir(wsRoot, { recursive: true });

  const ossProjects = [];
  for (const ossSpec of PINNED_OSS_REPOS) {
    const repoPath = await ensurePinnedOssRepo(ossRoot, ossSpec, refresh);
    ossProjects.push(
      makeProjectRecord(
        {
          ...ossSpec,
          projectType: 'library',
          aiTools: [],
          hasTests: true
        },
        repoPath,
        'oss-pinned'
      )
    );
  }

  const workspaceSpecs = buildWorkspaceRepoSpecs();
  const workspaceProjects = [];
  for (const wsSpec of workspaceSpecs) {
    const repoPath = await ensureWorkspaceRepo(wsRoot, wsSpec);
    workspaceProjects.push(makeProjectRecord(wsSpec, repoPath, 'workspace'));
  }

  // Put workspace projects first so all 8 service repos always stay in full resolution
  const projects = [...workspaceProjects, ...ossProjects];
  return {
    corpusRoot,
    ossRoot,
    wsRoot,
    projects,
    workspaceProjects,
    ossProjects
  };
}
