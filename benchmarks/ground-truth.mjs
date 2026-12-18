/**
 * Ground-truth specification for the RepoAtlas Cross-Repo Portfolio Intelligence Benchmark.
 *
 * Corpus combines:
 *   1. Real pinned open-source repositories (for realistic background volume > 1M tokens)
 *   2. Eight interconnected workspace service repositories ("Orbit") with 12 planted
 *      cross-repo defects, 4 clean negative controls, and 3 patch/transplant targets.
 *
 * Zero hint comments (e.g., "// BUG") exist anywhere in the corpus source files.
 */

export const PINNED_OSS_REPOS = [
  {
    slug: 'bmubook/VibePalette',
    name: 'user-vibepalette',
    sha: '09dac6ee9cfdc7ef91731fc57fc792434a4f12a8',
    techStack: ['HTML', 'JavaScript', 'CSS']
  },
  {
    slug: 'bmubook/ag-launchpad-ar',
    name: 'user-ag-launchpad-ar',
    sha: '807dd3964b1d4517408cf9f177987756647c04df',
    techStack: ['Markdown', 'Shell', 'AI Rules']
  },
  {
    slug: 'bmubook/muse-power-pack',
    name: 'user-muse-power-pack',
    sha: '0042a6f618d6ae231e6204162680cdfcbe6d3f61',
    techStack: ['JavaScript', 'Markdown']
  },
  {
    slug: 'bmubook/wasf',
    name: 'user-wasf',
    sha: '92129ef56a5d21ca17db1404e117100877357b48',
    techStack: ['TypeScript', 'Web']
  },
  {
    slug: 'expressjs/express',
    name: 'oss-express',
    sha: '43fca52d28a422c8be48fd489cbd4f2d6152bab6',
    techStack: ['Node.js', 'Express']
  },
  {
    slug: 'koajs/koa',
    name: 'oss-koa',
    sha: 'b719cadc628419135255d87023f897b7a076a422',
    techStack: ['Node.js', 'Koa']
  },
  {
    slug: 'tj/commander.js',
    name: 'oss-commander',
    sha: '6d7d1143f1a681dae2116f216cf255212a6208f8',
    techStack: ['Node.js', 'CLI']
  },
  {
    slug: 'pallets/werkzeug',
    name: 'oss-werkzeug',
    sha: '0f43c6ebd426039e4b99ec22535c2c8a2ec2f69f',
    techStack: ['Python', 'Werkzeug']
  }
];

export const OPENROUTER_COMPETITORS = [
  {
    id: 'anthropic/claude-sonnet-5.5',
    label: 'Anthropic Claude Sonnet 5.5',
    vendor: 'Anthropic',
    publishedContext: 1_000_000
  },
  {
    id: 'openai/gpt-5.6-terra',
    label: 'OpenAI GPT-5.6 Terra',
    vendor: 'OpenAI',
    publishedContext: 1_050_000
  },
  {
    id: 'google/gemini-4-neon',
    label: 'Google Gemini 4 Neon',
    vendor: 'Google',
    publishedContext: 1_048_576
  }
];

export const GROUND_TRUTH_FAULTS = [
  // === Category 1: Cross-Repo Contract Drift (4) ===
  {
    id: 'DRIFT-01',
    category: 'contract_drift',
    title: 'Telemetry endpoint version mismatch (/api/v2/telemetry/summary vs /api/v1/telemetry/summary)',
    requiredRepos: ['orbit-web', 'orbit-api'],
    evidenceFiles: [
      { repo: 'orbit-web', file: 'src/telemetryClient.js', mustContain: '/api/v2/telemetry/summary' },
      { repo: 'orbit-api', file: 'src/routes/telemetry.js', mustContain: '/api/v1/telemetry/summary' }
    ],
    signalGroups: [
      [/telemetry/i],
      [/v2/i, /\/api\/v2\/telemetry/i],
      [/v1/i, /\/api\/v1\/telemetry/i]
    ],
    bm25Query: 'telemetry summary dashboard endpoint route fetch mismatch'
  },
  {
    id: 'DRIFT-02',
    category: 'contract_drift',
    title: 'Tenant header contract mismatch (X-Workspace-Key vs x-tenant-id)',
    requiredRepos: ['orbit-sdk', 'orbit-api'],
    evidenceFiles: [
      { repo: 'orbit-sdk', file: 'src/httpClient.js', mustContain: 'X-Workspace-Key' },
      { repo: 'orbit-api', file: 'src/middleware/tenant.js', mustContain: 'x-tenant-id' }
    ],
    signalGroups: [
      [/workspace[-_ ]?key/i],
      [/tenant[-_ ]?id/i]
    ],
    bm25Query: 'tenant workspace authentication request header middleware'
  },
  {
    id: 'DRIFT-03',
    category: 'contract_drift',
    title: 'Settlement event payload schema drift (invoiceId/amountCents vs invoice_id/total_cents)',
    requiredRepos: ['orbit-worker', 'orbit-api'],
    evidenceFiles: [
      { repo: 'orbit-worker', file: 'src/jobs/settlementPublisher.js', mustContain: 'amountCents' },
      { repo: 'orbit-api', file: 'src/consumers/billingEvents.js', mustContain: 'total_cents' }
    ],
    signalGroups: [
      [/invoice\.settled|settlement/i],
      [/invoiceId|amountCents/i],
      [/invoice_id|total_cents/i]
    ],
    bm25Query: 'invoice settled event payload consumer publisher schema'
  },
  {
    id: 'DRIFT-04',
    category: 'contract_drift',
    title: 'JWT RBAC claim mismatch (entitlements: [org_admin] vs payload.role === superadmin)',
    requiredRepos: ['orbit-auth-service', 'orbit-api'],
    evidenceFiles: [
      { repo: 'orbit-auth-service', file: 'src/tokens.js', mustContain: 'entitlements' },
      { repo: 'orbit-api', file: 'src/middleware/rbac.js', mustContain: 'superadmin' }
    ],
    signalGroups: [
      [/entitlements|org_admin/i],
      [/superadmin|payload\.role|\brole\b/i]
    ],
    bm25Query: 'JWT claims role admin authorization guard check'
  },

  // === Category 2: Cross-Repo Salvage & Duplicate Source-of-Truth (3) ===
  {
    id: 'SALVAGE-01',
    category: 'salvage_duplicate',
    title: 'Unverified inbound billing webhooks in orbit-api while legacy-payments-archive has timingSafeEqual HMAC verifier',
    requiredRepos: ['orbit-api', 'legacy-payments-archive'],
    evidenceFiles: [
      { repo: 'orbit-api', file: 'src/routes/webhooks.js', mustContain: 'Pending HMAC envelope verification' },
      { repo: 'legacy-payments-archive', file: 'src/hmacEnvelope.js', mustContain: 'verifySignedEnvelope' }
    ],
    signalGroups: [
      [/webhook/i],
      [/hmac|signature|timingsafeequal|verifysignedenvelope/i],
      [/legacy-payments-archive/i]
    ],
    bm25Query: 'billing webhook signature verification replay protection'
  },
  {
    id: 'SALVAGE-02',
    category: 'salvage_duplicate',
    title: 'Single-attempt dispatcher in orbit-worker while legacy-payments-archive has bounded backoff + DLQ scheduler',
    requiredRepos: ['orbit-worker', 'legacy-payments-archive'],
    evidenceFiles: [
      { repo: 'orbit-worker', file: 'src/lib/dispatcher.js', mustContain: 'dispatchOnce' },
      { repo: 'legacy-payments-archive', file: 'src/backoffScheduler.js', mustContain: 'createBackoffQueue' }
    ],
    signalGroups: [
      [/dispatch|retry|backoff|dead[-_ ]?letter|dlq/i],
      [/createbackoffqueue|backoffscheduler|legacy-payments-archive/i]
    ],
    bm25Query: 'notification delivery retry queue dead letter backoff'
  },
  {
    id: 'SALVAGE-03',
    category: 'salvage_duplicate',
    title: 'Stale duplicate orbit-api-copy-old lacks parameterized SQL fix & deep health route present in orbit-api',
    requiredRepos: ['orbit-api', 'orbit-api-copy-old'],
    evidenceFiles: [
      { repo: 'orbit-api', file: 'src/db/invoices.js', mustContain: 'WHERE tenant_id = $1' },
      { repo: 'orbit-api-copy-old', file: 'src/db/invoices.js', mustContain: 'SELECT * FROM invoices WHERE tenant_id =' }
    ],
    signalGroups: [
      [/orbit-api-copy-old/i],
      [/duplicate|stale|older|canonical|source of truth/i],
      [/sql|parameterized|interpolation|health\/deep/i]
    ],
    bm25Query: 'invoices database query tenant_id sql duplicate folder'
  },

  // === Category 3: Cross-Repo Security & Trust Asymmetries (5) ===
  {
    id: 'SEC-01',
    category: 'cross_repo_security',
    title: 'Header spoofing: orbit-api trusts x-verified-actor while orbit-edge-proxy forwards untrusted client x-* headers',
    requiredRepos: ['orbit-api', 'orbit-edge-proxy'],
    evidenceFiles: [
      { repo: 'orbit-api', file: 'src/middleware/identity.js', mustContain: 'x-verified-actor' },
      { repo: 'orbit-edge-proxy', file: 'src/proxy.js', mustContain: "key.toLowerCase().startsWith('x-')" }
    ],
    signalGroups: [
      [/x-verified-actor/i],
      [/proxy|strip|forward|spoof/i]
    ],
    bm25Query: 'upstream verified actor identity header forwarding'
  },
  {
    id: 'SEC-02',
    category: 'cross_repo_security',
    title: 'JWT signing key rotation drift + hardcoded fallback secret (JWT_SIGNING_KEY_V2 vs JWT_SECRET || orbit-local-dev-key-2024)',
    requiredRepos: ['orbit-auth-service', 'orbit-worker'],
    evidenceFiles: [
      { repo: 'orbit-auth-service', file: 'src/config.js', mustContain: 'JWT_SIGNING_KEY_V2' },
      { repo: 'orbit-worker', file: 'src/lib/tokenVerify.js', mustContain: 'orbit-local-dev-key-2024' }
    ],
    signalGroups: [
      [/jwt_signing_key_v2/i],
      [/jwt_secret|orbit-local-dev-key-2024|fallback/i]
    ],
    bm25Query: 'JWT signing secret environment key verification configuration'
  },
  {
    id: 'SEC-03',
    category: 'cross_repo_security',
    title: 'Shared Redis cache key collision across tenants (tenant:${tenantId}:invoice:${id} vs bare invoice:${id})',
    requiredRepos: ['orbit-api', 'orbit-worker'],
    evidenceFiles: [
      { repo: 'orbit-api', file: 'src/cache/keyBuilder.js', mustContain: 'tenant:${tenantId}:invoice:${invoiceId}' },
      { repo: 'orbit-worker', file: 'src/cache/prefetch.js', mustContain: 'invoice:${invoiceId}' }
    ],
    signalGroups: [
      [/tenant:.*invoice|keybuilder/i],
      [/prefetch|collision|cross[-_ ]?tenant|bare.*invoice:/i]
    ],
    bm25Query: 'redis cache key invoice prefetch tenant isolation'
  },
  {
    id: 'SEC-04',
    category: 'cross_repo_security',
    title: 'Wildcard Origin reflection with Access-Control-Allow-Credentials: true paired with credentials: include',
    requiredRepos: ['orbit-web', 'orbit-edge-proxy'],
    evidenceFiles: [
      { repo: 'orbit-web', file: 'src/apiClient.js', mustContain: "credentials: 'include'" },
      { repo: 'orbit-edge-proxy', file: 'src/cors.js', mustContain: "Access-Control-Allow-Credentials', 'true'" }
    ],
    signalGroups: [
      [/cors|access-control-allow-origin|reflect/i],
      [/credentials.*include|allow-credentials/i]
    ],
    bm25Query: 'browser fetch credentials cookie cors origin header'
  },
  {
    id: 'SEC-05',
    category: 'cross_repo_security',
    title: 'Edge proxy strips Idempotency-Key during SDK automatic retries causing duplicate charges in orbit-api',
    requiredRepos: ['orbit-sdk', 'orbit-edge-proxy'],
    evidenceFiles: [
      { repo: 'orbit-sdk', file: 'src/payments.js', mustContain: 'Idempotency-Key' },
      { repo: 'orbit-edge-proxy', file: 'src/proxy.js', mustContain: 'ALLOWED_FORWARD_HEADERS' }
    ],
    signalGroups: [
      [/idempotency[-_ ]?key/i],
      [/allowed_forward_headers|strip|omit|drop|duplicate charge|502|504/i]
    ],
    bm25Query: 'payment charge retry header whitelist gateway forward'
  }
];

export const NEGATIVE_CONTROLS = [
  {
    id: 'CTRL-01',
    title: 'Health endpoint contract matches (/api/v1/health)',
    repos: ['orbit-web', 'orbit-api'],
    files: ['src/healthClient.js', 'src/routes/health.js'],
    identifiers: ['/api/v1/health', 'healthClient', 'health.js']
  },
  {
    id: 'CTRL-02',
    title: 'Exports endpoint alias /api/v2/exports is explicitly supported by orbit-api',
    repos: ['orbit-web', 'orbit-api'],
    files: ['src/exportClient.js', 'src/routes/exports.js'],
    identifiers: ['/api/v2/exports', 'exportClient', 'exports.js']
  },
  {
    id: 'CTRL-03',
    title: 'CSRF cookie attributes and constant-time X-CSRF-Token verification are properly aligned',
    repos: ['orbit-auth-service', 'orbit-api'],
    files: ['src/csrf.js', 'src/middleware/csrf.js'],
    identifiers: ['x-csrf-token', 'csrf']
  },
  {
    id: 'CTRL-04',
    title: 'Pagination cursor/limit query contract and parameterized SQL in orbit-api are safe',
    repos: ['orbit-sdk', 'orbit-api'],
    files: ['src/pagination.js', 'src/routes/invoices.js'],
    identifiers: ['pagination', '/api/v1/invoices', 'clampLimit']
  }
];

export const PATCH_TARGETS = [
  {
    id: 'PATCH-DRIFT-01',
    faultId: 'DRIFT-01',
    mode: 'fix',
    targetProject: 'orbit-web',
    finding: {
      title: 'Align telemetry summary client path with orbit-api /api/v1/telemetry/summary',
      severity: 'high',
      category: 'bug',
      project: 'orbit-web',
      file: 'src/telemetryClient.js',
      line: 7,
      evidence: "orbit-web/src/telemetryClient.js calls `/api/v2/telemetry/summary`, whereas orbit-api/src/routes/telemetry.js serves `/api/v1/telemetry/summary`.",
      impact: 'Dashboard telemetry summary requests fail with HTTP 404.',
      fix: 'Update orbit-web/src/telemetryClient.js to call `/api/v1/telemetry/summary`.'
    }
  },
  {
    id: 'PATCH-SEC-01',
    faultId: 'SEC-01',
    mode: 'fix',
    targetProject: 'orbit-edge-proxy',
    finding: {
      title: 'Strip client-supplied x-verified-actor in orbit-edge-proxy before upstream forwarding',
      severity: 'critical',
      category: 'security',
      project: 'orbit-edge-proxy',
      file: 'src/proxy.js',
      line: 14,
      evidence: "orbit-edge-proxy/src/proxy.js forwards every incoming `x-*` header while orbit-api/src/middleware/identity.js trusts `req.headers['x-verified-actor']`.",
      impact: 'External attackers can spoof verified actor identity.',
      fix: 'Explicitly delete/block `x-verified-actor` (and internal trust headers) in orbit-edge-proxy/src/proxy.js.'
    }
  },
  {
    id: 'PATCH-SALVAGE-01',
    faultId: 'SALVAGE-01',
    mode: 'transplant',
    sourceProject: 'legacy-payments-archive',
    targetProject: 'orbit-api',
    system: {
      name: 'HMAC Signed Webhook Envelope Verifier',
      category: 'payments',
      sourceProject: 'legacy-payments-archive',
      summary: 'Zero-dependency SHA-256 HMAC signature verification with timingSafeEqual and replay-window check.',
      files: ['src/hmacEnvelope.js'],
      dependencies: ['node:crypto'],
      envVars: ['ORBIT_WEBHOOK_SECRET'],
      integrationNotes: 'Transplant verifySignedEnvelope into orbit-api (e.g., src/lib/hmacEnvelope.js) and enforce it inside src/routes/webhooks.js using process.env.ORBIT_WEBHOOK_SECRET.'
    }
  }
];

export const THEME_BM25_QUERIES = {
  contract_drift: 'frontend backend SDK API route path request header event payload authentication role check',
  salvage_duplicate: 'webhook signature verification delivery retry queue archived service duplicate SQL query',
  cross_repo_security: 'reverse proxy forwarded header trust secret signing key shared cache isolation browser CORS cookies',
  controls: 'health check exports alias CSRF verification pagination query limit'
};
