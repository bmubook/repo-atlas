// Auto-generated from demo-workspace/ for GitHub Pages zero-key & live BYOK runner
export const DEMO_PROJECTS = [
  {
    "name": "pulse-api",
    "projectType": "backend",
    "techStack": [
      "Node.js",
      "HTTP"
    ],
    "aiTools": [
      "Cursor",
      "Claude Code"
    ],
    "status": "almost_ready",
    "readinessPct": 72,
    "concept": "REST API serving telemetry metrics, authentication, and billing hooks.",
    "source": "demo",
    "fullName": "demo/pulse-api",
    "files": {
      ".cursorrules": "Always validate JWT signatures via src/auth.js before exposing tenant endpoints.\nKeep route paths versioned under /api/v2.\n",
      "CLAUDE.md": "# CLAUDE.md\nProject: Pulse API.\nNote: Webhook signature verification and retry queue are still missing here.\nCheck `src/server.js` before deploying.\n",
      "package.json": "{\n  \"name\": \"pulse-api\",\n  \"version\": \"1.2.0\",\n  \"description\": \"Core telemetry & export backend API for Pulse.\",\n  \"type\": \"module\",\n  \"main\": \"src/server.js\",\n  \"scripts\": {\n    \"start\": \"node src/server.js\"\n  }\n}\n",
      "README.md": "# Pulse API\n\nCore HTTP service powering the Pulse analytics dashboard.\n\n## Endpoints\n- `GET /api/v2/metrics` — Authenticated endpoint returning tenant telemetry metrics.\n- `POST /internal/export` — Admin-only endpoint (requires `requireAuth` + `admin` role) to export all tenant CSV snapshots.\n- `POST /webhooks/stripe` — Billing webhook receiver (HMAC verification planned).\n\n## Environment\nRequires `JWT_SECRET` and `PORT` in `.env`.\n",
      "src/auth.js": "import crypto from 'node:crypto';\n\nexport function verifyJwt(authHeader) {\n  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;\n  const token = authHeader.slice(7).trim();\n  const parts = token.split('.');\n  if (parts.length !== 3) return null;\n\n  const secret = process.env.JWT_SECRET || 'dev-fallback-secret';\n  const expectedSig = crypto\n    .createHmac('sha256', secret)\n    .update(`${parts[0]}.${parts[1]}`)\n    .digest('base64url');\n\n  if (parts[2] !== expectedSig) return null;\n  try {\n    return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));\n  } catch {\n    return null;\n  }\n}\n",
      "src/server.js": "import http from 'node:http';\nimport { verifyJwt } from './auth.js';\n\nconst PORT = process.env.PORT || 3001;\n\nexport function createAppServer() {\n  return http.createServer((req, res) => {\n    const url = new URL(req.url, `http://localhost:${PORT}`);\n\n    // Doc drift: README claims /api/v2/metrics, but server still serves /api/v1/metrics\n    if (req.method === 'GET' && url.pathname === '/api/v1/metrics') {\n      const user = verifyJwt(req.headers.authorization);\n      if (!user) {\n        res.writeHead(401, { 'Content-Type': 'application/json' });\n        return res.end(JSON.stringify({ error: 'Unauthorized' }));\n      }\n      res.writeHead(200, { 'Content-Type': 'application/json' });\n      return res.end(JSON.stringify({ activeUsers: 412, latencyMs: 38 }));\n    }\n\n    // Security bug: README claims /internal/export is admin-only, but auth check was omitted\n    if (req.method === 'POST' && url.pathname === '/internal/export') {\n      res.writeHead(200, { 'Content-Type': 'application/json' });\n      return res.end(JSON.stringify({ exportedRows: 12840, status: 'ok' }));\n    }\n\n    // TODO: add HMAC webhook signature verification and retry queue\n    if (req.method === 'POST' && url.pathname === '/webhooks/stripe') {\n      res.writeHead(202, { 'Content-Type': 'application/json' });\n      return res.end(JSON.stringify({ received: true }));\n    }\n\n    res.writeHead(404, { 'Content-Type': 'application/json' });\n    res.end(JSON.stringify({ error: 'Not found' }));\n  });\n}\n"
    }
  },
  {
    "name": "pulse-web",
    "projectType": "web",
    "techStack": [
      "JavaScript",
      "Browser"
    ],
    "aiTools": [
      "Antigravity",
      "VS Code"
    ],
    "status": "incomplete",
    "readinessPct": 58,
    "concept": "Frontend dashboard calling pulse-api endpoints for live metrics.",
    "source": "demo",
    "fullName": "demo/pulse-web",
    "files": {
      ".gemini/antigravity.json": "{\n  \"workspace\": \"pulse-web\",\n  \"agent\": \"antigravity\",\n  \"notes\": \"Targets pulse-api v2 metrics endpoint\"\n}\n",
      ".vscode/settings.json": "{\n  \"editor.formatOnSave\": true,\n  \"editor.defaultFormatter\": \"esbenp.prettier-vscode\"\n}\n",
      "package.json": "{\n  \"name\": \"pulse-web\",\n  \"version\": \"1.1.0\",\n  \"description\": \"Frontend client for Pulse analytics.\",\n  \"type\": \"module\",\n  \"scripts\": {\n    \"dev\": \"node src/client.js\"\n  }\n}\n",
      "README.md": "# Pulse Web\n\nWeb dashboard consuming `pulse-api`.\n\n## Setup\nConfigure `PULSE_API_URL` and run `npm run dev`.\n",
      "src/auth.js": "import crypto from 'node:crypto';\n\n// Duplicated JWT helper (identical logic to pulse-api/src/auth.js)\nexport function verifyJwt(authHeader) {\n  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;\n  const token = authHeader.slice(7).trim();\n  const parts = token.split('.');\n  if (parts.length !== 3) return null;\n\n  const secret = process.env.JWT_SECRET || 'dev-fallback-secret';\n  const expectedSig = crypto\n    .createHmac('sha256', secret)\n    .update(`${parts[0]}.${parts[1]}`)\n    .digest('base64url');\n\n  if (parts[2] !== expectedSig) return null;\n  try {\n    return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));\n  } catch {\n    return null;\n  }\n}\n",
      "src/client.js": "// Cross-repo mismatch: calls /api/v2/metrics, while pulse-api exposes /api/v1/metrics\nexport async function fetchTenantMetrics(apiBaseUrl, token) {\n  const res = await fetch(`${apiBaseUrl}/api/v2/metrics`, {\n    headers: {\n      Authorization: `Bearer ${token}`\n    }\n  });\n  if (!res.ok) {\n    throw new Error(`Pulse API error: ${res.status}`);\n  }\n  return res.json();\n}\n"
    }
  },
  {
    "name": "legacy-billing",
    "projectType": "library",
    "techStack": [
      "Node.js",
      "Crypto"
    ],
    "aiTools": [
      "OpenCode"
    ],
    "status": "archived",
    "readinessPct": 24,
    "concept": "Archived billing service containing production-grade HMAC verifier and retry queue.",
    "source": "demo",
    "fullName": "demo/legacy-billing",
    "files": {
      ".opencode/config.json": "{\n  \"provider\": \"subq\",\n  \"model\": \"subq-savant-1.4\"\n}\n",
      "package.json": "{\n  \"name\": \"legacy-billing\",\n  \"version\": \"0.9.4\",\n  \"description\": \"Deprecated billing microservice with reusable HMAC webhook verifier and exponential retry queue.\",\n  \"type\": \"module\",\n  \"scripts\": {\n    \"test\": \"echo \\\"legacy tests ok\\\"\"\n  }\n}\n",
      "README.md": "# Legacy Billing (Deprecated)\n\nThis service was replaced by `pulse-api`, so it is no longer deployed.\nHowever, `src/webhookVerifier.js` and `src/retryQueue.js` are production-tested utilities.\n",
      "src/retryQueue.js": "/**\n * Exponential backoff retry queue with jitter for outbound webhook delivery.\n */\nexport async function withExponentialRetry(fn, { maxAttempts = 5, baseDelayMs = 250 } = {}) {\n  let lastError;\n  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {\n    try {\n      return await fn(attempt);\n    } catch (err) {\n      lastError = err;\n      if (attempt === maxAttempts) break;\n      const jitter = Math.floor(Math.random() * 100);\n      const delay = baseDelayMs * 2 ** (attempt - 1) + jitter;\n      await new Promise((resolve) => setTimeout(resolve, delay));\n    }\n  }\n  throw lastError;\n}\n",
      "src/webhookVerifier.js": "import crypto from 'node:crypto';\n\n/**\n * Production-ready constant-time Stripe HMAC webhook signature verifier.\n */\nexport function verifyWebhookSignature(rawBody, signatureHeader, webhookSecret, toleranceSec = 300) {\n  if (!rawBody || !signatureHeader || !webhookSecret) return false;\n  const parts = Object.fromEntries(\n    signatureHeader.split(',').map((item) => {\n      const [k, v] = item.split('=');\n      return [k?.trim(), v?.trim()];\n    })\n  );\n  if (!parts.t || !parts.v1) return false;\n\n  const timestamp = Number(parts.t);\n  if (Number.isNaN(timestamp) || Math.abs(Date.now() / 1000 - timestamp) > toleranceSec) {\n    return false;\n  }\n\n  const expected = crypto\n    .createHmac('sha256', webhookSecret)\n    .update(`${parts.t}.${rawBody}`)\n    .digest('hex');\n\n  const a = Buffer.from(expected, 'hex');\n  const b = Buffer.from(parts.v1, 'hex');\n  return a.length === b.length && crypto.timingSafeEqual(a, b);\n}\n"
    }
  },
  {
    "name": "doc-guard-cli",
    "projectType": "cli",
    "techStack": [
      "Python"
    ],
    "aiTools": [
      "Claude Code"
    ],
    "status": "ready",
    "readinessPct": 88,
    "concept": "Standalone CLI utility checking documentation consistency.",
    "source": "demo",
    "fullName": "demo/doc-guard-cli",
    "files": {
      "CLAUDE.md": "# CLAUDE.md\nPython CLI tool. Currently incomplete: missing test suite and production config hardening.\n",
      "main.py": "import os\nimport sys\n\nDEBUG = True  # Security/config issue: enabled by default\n\n\ndef scan_markdown_links(folder: str):\n    # TODO: recursively scan .md files and validate HTTP targets\n    if DEBUG:\n        print(f\"[debug] scanning {folder}\")\n    return []\n\n\nif __name__ == \"__main__\":\n    target = sys.argv[1] if len(sys.argv) > 1 else \".\"\n    scan_markdown_links(target)\n",
      "README.md": "# Doc Guard CLI\n\nChecks markdown files for stale links.\n",
      "requirements.txt": "requests>=2.31.0\n"
    }
  },
  {
    "name": "ui-experiment",
    "projectType": "web",
    "techStack": [
      "HTML",
      "JavaScript"
    ],
    "aiTools": [
      "Windsurf"
    ],
    "status": "dead",
    "readinessPct": 18,
    "concept": "Early static UI prototype abandoned after initial mockups.",
    "source": "demo",
    "fullName": "demo/ui-experiment",
    "files": {
      ".windsurfrules": "Prefer Tailwind-like utility classes and minimal vanilla JS.\n",
      "app.js": "// Half-finished prototype abandoned before wiring backend\nconst root = document.getElementById('app');\nif (root) {\n  root.textContent = 'TODO: wire API';\n}\n",
      "index.html": "<!doctype html>\n<html lang=\"en\">\n<head>\n  <meta charset=\"utf-8\" />\n  <title>UI Experiment</title>\n</head>\n<body>\n  <h1>UI Experiment Prototype</h1>\n  <div id=\"app\">Loading...</div>\n  <script src=\"./app.js\"></script>\n</body>\n</html>\n"
    }
  }
];

export const PRELOADED_SAMPLE_SNAP = [
  { name: 'pulse-api', production_ready: false, needs_deep_security_xray: true, recommended_action: 'fix_blockers', security_risk: 70, code_maturity: 72 },
  { name: 'pulse-web', production_ready: false, needs_deep_security_xray: true, recommended_action: 'fix_blockers', security_risk: 55, code_maturity: 60 },
  { name: 'legacy-billing', production_ready: false, needs_deep_security_xray: false, recommended_action: 'salvage_and_archive', security_risk: 20, code_maturity: 82 },
  { name: 'doc-guard-cli', production_ready: true, needs_deep_security_xray: false, recommended_action: 'ship_now', security_risk: 10, code_maturity: 88 },
  { name: 'ui-experiment', production_ready: false, needs_deep_security_xray: false, recommended_action: 'salvage_and_archive', security_risk: 15, code_maturity: 22 }
];

export const PRELOADED_FINDINGS = [
  {
    id: 'DEMO-01',
    severity: 'high',
    category: 'contract_drift',
    title: 'API version mismatch: pulse-web calls /api/v2/metrics while pulse-api serves /api/v1/metrics',
    involvedProjects: ['pulse-web', 'pulse-api'],
    file: 'pulse-web/src/client.js',
    line: 4,
    evidence: 'pulse-web fetches /api/v2/metrics, whereas pulse-api registers GET /api/v1/metrics in src/server.js.',
    impact: 'Dashboard metrics requests fail with HTTP 404 in production.',
    fix: 'Align pulse-web/src/client.js to call /api/v1/metrics (or add a v2 route alias in pulse-api).'
  },
  {
    id: 'DEMO-02',
    severity: 'critical',
    category: 'salvage_match',
    title: 'Unverified webhook TODO in pulse-api can be salvaged from legacy-billing/src/webhookVerifier.js',
    involvedProjects: ['pulse-api', 'legacy-billing'],
    file: 'legacy-billing/src/webhookVerifier.js',
    line: 1,
    evidence: 'legacy-billing already implements timing-safe HMAC verification and retryQueue.js exponential backoff.',
    impact: 'Prevents forged billing webhooks without rewriting cryptographic verification from scratch.',
    fix: 'Transplant webhookVerifier.js and retryQueue.js into pulse-api and enforce secret check via process.env.'
  },
  {
    id: 'DEMO-03',
    severity: 'medium',
    category: 'duplication',
    title: 'Diverged auth helpers across pulse-api/src/auth.js and pulse-web/src/auth.js',
    involvedProjects: ['pulse-api', 'pulse-web'],
    file: 'pulse-api/src/auth.js',
    line: 1,
    evidence: 'Separate AI tools (Cursor/Claude Code vs Antigravity/VS Code) created duplicate auth helpers.',
    impact: 'Token parsing or header updates drift silently between backend and frontend.',
    fix: 'Standardize shared auth header contract and document it in a single root contract spec.'
  }
];

export const PRELOADED_PATCH = `diff --git a/src/client.js b/src/client.js
--- a/src/client.js
+++ b/src/client.js
@@ -1,6 +1,6 @@
 // Sample unified diff generated from warm Prompt Cache (read-only preview)
 export async function fetchMetrics(baseUrl) {
-  const res = await fetch(\`\${baseUrl}/api/v2/metrics\`);
+  const res = await fetch(\`\${baseUrl}/api/v1/metrics\`);
   if (!res.ok) throw new Error(\`Metrics request failed: \${res.status}\`);
   return res.json();
 }
`;

export const PRELOADED_GRAPH = {
  nodes: [
    { id: 'pulse-api', label: 'pulse-api', kind: 'project', status: 'almost_ready', x: 280, y: 120 },
    { id: 'pulse-web', label: 'pulse-web', kind: 'project', status: 'incomplete', x: 640, y: 120 },
    { id: 'legacy-billing', label: 'legacy-billing', kind: 'project', status: 'archived', x: 280, y: 310 },
    { id: 'doc-guard-cli', label: 'doc-guard-cli', kind: 'project', status: 'ready', x: 640, y: 310 },
    { id: 'ui-experiment', label: 'ui-experiment', kind: 'project', status: 'dead', x: 890, y: 220 },
    { id: 'tool-cursor', label: 'Cursor / Claude', kind: 'tool', status: 'tool', x: 90, y: 120 },
    { id: 'tool-agy', label: 'Antigravity / VS Code', kind: 'tool', status: 'tool', x: 890, y: 90 }
  ],
  edges: [
    { from: 'pulse-web', to: 'pulse-api', label: '/api/v2 vs /api/v1 mismatch', kind: 'mismatch' },
    { from: 'legacy-billing', to: 'pulse-api', label: 'Salvage HMAC + retryQueue', kind: 'rescue' },
    { from: 'tool-cursor', to: 'pulse-api', label: 'built with', kind: 'tool' },
    { from: 'tool-agy', to: 'pulse-web', label: 'built with', kind: 'tool' }
  ]
};
