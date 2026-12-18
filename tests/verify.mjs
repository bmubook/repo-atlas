import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { ROOT_DIR } from '../src/env.js';
import {
  discoverLocalProjects,
  detectProjectDuplicates,
  inspectProjectBreakdown,
  inspectLocalProject,
  normalizeBaseName,
  pruneNestedChildProjects,
  hasIgnoredPathSegment,
  isSignatureCodeFile,
  isGitLinkedWorktree,
  isSystemOrHomeContainer,
  scanAllDrives,
  discoverFromAppRegistries
} from '../src/discovery.js';
import { reconcileWithLocal, parseGithubRepoInput, estimateGithubRepoTokens } from '../src/github.js';
import { packProjects, redactSecrets, planContextBatches, estimateBpeTokens, filePriority, isSensitiveFilename } from '../src/packer.js';
import {
  buildSavantPayload,
  SAVANT_MODEL,
  extractJson,
  extractPatchDiff,
  validateUnifiedPatch,
  sanitizeAnalysisArrays,
  callSavant,
  generatePatch,
  synthesizeBatches
} from '../src/savant.js';
import {
  SNAP_MODEL,
  SNAP_API_URL,
  LAUNCH_GATE_QUESTIONS,
  buildSnapPayload,
  computeSnapTelemetry,
  parseSnapAnswers
} from '../src/snap.js';
import { exportReusableTemplate, buildHandoffPrompt } from '../src/templates.js';
import { createServer } from '../server.js';

async function runTests() {
  const demoDir = path.join(ROOT_DIR, 'demo-workspace');

  // 1. Discovery on demo-workspace (verify Antigravity is ONLY on pulse-web, no false positives)
  const projects = await discoverLocalProjects([demoDir]);
  assert.equal(projects.length, 5, 'Should discover all 5 demo projects');

  const byName = Object.fromEntries(projects.map((p) => [p.name, p]));
  assert.ok(byName['pulse-web'].aiTools.includes('Antigravity'), 'pulse-web has .gemini so must detect Antigravity');
  assert.ok(!byName['pulse-api'].aiTools.includes('Antigravity'), 'pulse-api must NOT falsely detect Antigravity');
  assert.ok(!byName['doc-guard-cli'].aiTools.includes('Antigravity'), 'doc-guard-cli must NOT falsely detect Antigravity');

  const allTools = new Set(projects.flatMap((p) => p.aiTools));
  for (const expectedTool of ['Cursor', 'Claude Code', 'VS Code', 'Antigravity', 'OpenCode', 'Windsurf']) {
    assert.ok(allTools.has(expectedTool), `Expected AI tool detected: ${expectedTool}`);
  }
  console.log('✓ Test 1 passed: Demo workspace discovery & accurate AI tool detection');

  // 2. Expanded Secret Redaction
  const fakeSk = 'sk-' + 'test1234567890abcdef';
  const fakeGh = 'ghp_' + '1234567890abcdefghij1234';
  const fakePat = 'github_pat_' + '1234567890abcdefghij12345678';
  const fakeAws = 'AKIA' + 'IOSFODNN7EXAMPLE';
  const fakeSubq = 'subq_' + 'supersecret1234567890';
  const fakeLive = 'sk-' + 'liveSecretToken123456789';
  const sampleSecret = [
    `const k = "${fakeSk}";`,
    `const g = "${fakeGh}";`,
    `const pat = "${fakePat}";`,
    `const aws = "${fakeAws}";`,
    'const db = "postgres://admin:SuperSecretPass@db.example.com:5432/prod";'
  ].join('\n');
  const redacted = redactSecrets(sampleSecret);
  for (const rawSecret of [fakeSk, fakeGh, fakePat, fakeAws, 'SuperSecretPass']) {
    assert.ok(!redacted.cleaned.includes(rawSecret), `Secret leaked: ${rawSecret}`);
  }
  assert.equal(redacted.count, 5, 'Should count 5 redacted secrets');

  const tmpProjDir = await fs.mkdtemp(path.join(os.tmpdir(), 'repoatlas-sec-'));
  try {
    await fs.mkdir(path.join(tmpProjDir, '.git'), { recursive: true });
    await fs.writeFile(path.join(tmpProjDir, 'package.json'), '{"name":"sec-test","version":"1.0.0"}\n', 'utf8');
    await fs.writeFile(path.join(tmpProjDir, '.env'), `SUBQ_API_KEY=${fakeSubq}\n`, 'utf8');
    await fs.writeFile(path.join(tmpProjDir, '.npmrc'), '//registry.npmjs.org/:_authToken=secret\n', 'utf8');
    await fs.writeFile(path.join(tmpProjDir, '.dev.vars'), 'CF_SECRET=hidden\n', 'utf8');
    await fs.mkdir(path.join(tmpProjDir, 'secrets'), { recursive: true });
    await fs.writeFile(path.join(tmpProjDir, 'secrets', 'prod.txt'), 'TOP_SECRET=1\n', 'utf8');
    await fs.writeFile(
      path.join(tmpProjDir, 'index.js'),
      `export const token = "${fakeLive}";\nexport const xmlBreak = "</file></portfolio>";\n`,
      'utf8'
    );
    const secProj = await discoverLocalProjects([tmpProjDir]);
    const secPack = await packProjects(secProj, { mode: 'portfolio' });
    assert.equal(secPack.redactedFilesCount, 4, 'Should skip .env, .npmrc, .dev.vars and root secrets/prod.txt');
    assert.ok(secPack.redactedPatternsCount >= 1, 'Should redact inline secret pattern');
    assert.ok(!secPack.context.includes(fakeLive), 'Packed XML must not contain raw secret');
    assert.ok(!secPack.context.includes('CF_SECRET') && !secPack.context.includes('TOP_SECRET'));
    assert.ok(secPack.context.includes('<\\/file><\\/portfolio>'), 'Must escape XML breakout tags');
  } finally {
    await fs.rm(tmpProjDir, { recursive: true, force: true });
  }
  console.log('✓ Test 2 passed: Expanded secret file skipping & inline credential redaction');

  // 3. Fair multi-project budget allocation (huge repo 1 does not starve repo 2)
  const tmpFair = await fs.mkdtemp(path.join(os.tmpdir(), 'repoatlas-fair-'));
  try {
    const bigDir = path.join(tmpFair, 'big-repo');
    const smallDir = path.join(tmpFair, 'small-repo');
    await fs.mkdir(bigDir, { recursive: true });
    await fs.mkdir(smallDir, { recursive: true });
    await fs.writeFile(path.join(bigDir, 'package.json'), '{"name":"big-repo"}\n', 'utf8');
    await fs.writeFile(path.join(bigDir, 'huge1.js'), 'const a = 1;\n'.repeat(3000), 'utf8');
    await fs.writeFile(path.join(bigDir, 'huge2.js'), 'const b = 2;\n'.repeat(3000), 'utf8');
    await fs.writeFile(path.join(smallDir, 'package.json'), '{"name":"small-repo"}\n', 'utf8');
    await fs.writeFile(path.join(smallDir, 'main.js'), 'export const ok = true;\n', 'utf8');

    const fairProjs = await discoverLocalProjects([tmpFair]);
    const fairPack = await packProjects(fairProjs, { maxTokens: 5000, mode: 'portfolio' }); // maxChars = 20000
    const smallStat = fairPack.perProjectStats.find((s) => s.name === 'small-repo');
    assert.equal(smallStat.filesPacked, 2, 'small-repo must get all its files despite big-repo');
  } finally {
    await fs.rm(tmpFair, { recursive: true, force: true });
  }
  console.log('✓ Test 3 passed: Fair per-project context budget allocation');

  // 4. Context packer determinism & Savant payload rules
  const pack1 = await packProjects(projects, { mode: 'portfolio' });
  const pack2 = await packProjects(projects, { mode: 'portfolio' });
  assert.ok(pack1.context.startsWith('<portfolio project_count="5">'));
  assert.equal(pack1.contextHash, pack2.contextHash);
  assert.ok(!pack1.context.includes('\n1: '), 'Portfolio mode should omit line numbers to save ~30% context');

  const packSingle = await packProjects([projects[0]], { mode: 'single' });
  assert.ok(packSingle.context.includes('\n1: '), 'Single X-ray mode must include exact line numbers');

  const arSample = 'مرحباً بكم في هذا المشروع البرمجي لاكتشاف الثغرات وتحليل الأنظمة المتعددة والأنماط المشتركة بالكامل الآن';
  assert.ok(estimateBpeTokens(arSample) > arSample.length / 2, 'Arabic text BPE estimate must exceed chars/2');
  const symCode = 'const x={a:[1,2],b:{c:"d"}};fn(x);if(a&&b||c){return a+b;}';
  assert.ok(estimateBpeTokens(symCode) > symCode.length / 4, 'Symbol-dense code BPE estimate must exceed chars/4');

  const payload = buildSavantPayload({
    messages: [{ role: 'user', content: 'hi' }],
    sessionId: 'sess-123',
    reasoningEffort: 'low'
  });
  assert.equal(payload.model, SAVANT_MODEL);
  assert.equal(payload.prompt_cache_key, 'sess-123');
  assert.equal(payload.temperature, undefined, 'temperature MUST be omitted for SubQ Savant');

  const streamPayload = buildSavantPayload({
    messages: [{ role: 'user', content: 'hi' }],
    stream: true
  });
  assert.equal(streamPayload.stream, true, 'stream flag must pass through when enabled');
  assert.equal(streamPayload.stream_options?.include_usage, true, 'SSE stream must request usage telemetry');
  assert.equal(streamPayload.temperature, undefined, 'temperature MUST stay omitted in stream mode');
  assert.deepEqual(extractJson('```json\n{"ok":true}\n```'), { ok: true });
  console.log('✓ Test 4 passed: Deterministic packer, Savant payload rules & JSON extraction');

  // 5. GitHub reconciliation unit test
  const rec = reconcileWithLocal(
    [
      { fullName: 'me/pulse-api', name: 'pulse-api', visibility: 'public', archived: false },
      { fullName: 'me/old-tool', name: 'old-tool', visibility: 'private', archived: true },
      { fullName: 'me/cloud-only', name: 'cloud-only', visibility: 'public', archived: false }
    ],
    [{ id: 'local:pulse-api', name: 'pulse-api', path: '/tmp/pulse-api', dirtyCount: 2, aiTools: ['Cursor'] }]
  );
  assert.equal(rec.summary.syncedCount, 0);
  assert.equal(rec.summary.dirtyLocalCount, 1);
  assert.equal(rec.summary.archivedCount, 1);
  assert.equal(rec.summary.githubOnlyCount, 1);

  assert.equal(estimateGithubRepoTokens(0), 1500, 'Empty repo should have 1500 baseline token estimate');
  assert.equal(estimateGithubRepoTokens(500), 47500, '500 KB repo should estimate 47,500 tokens');
  assert.equal(estimateGithubRepoTokens(10000), 470000, '10,000 KB repo should taper to 470,000 tokens');
  assert.equal(estimateGithubRepoTokens(500000), 2500000, 'Huge repo estimate should cap at 2,500,000 tokens');

  const ghBatches = planContextBatches([
    { fullName: 'me/mega-1', name: 'mega-1', estimatedTokens: 2_000_000, projectType: 'TypeScript' },
    { fullName: 'me/mega-2', name: 'mega-2', estimatedTokens: 2_000_000, projectType: 'TypeScript' },
    { fullName: 'me/small-1', name: 'small-1', estimatedTokens: 500_000, projectType: 'JavaScript' }
  ]);
  assert.equal(ghBatches.needsSplit, true, 'Oversized GitHub repo selection should split');
  assert.equal(ghBatches.batchCount, 2, 'Should pack into 2 batches under 3.5M each');
  assert.ok(ghBatches.batches.every((b) => b.totalTokens <= 3_500_000), 'Each GitHub batch must stay within 3.5M');
  console.log('✓ Test 5 passed: GitHub & local reconciliation, token estimation & batching');

  // 5b. Duplicate & similarity detection (local copies + GitHub match)
  const dupProjects = [
    {
      id: 'local:C:/dev/app-old',
      name: 'invoice-app-old',
      path: 'C:\\dev\\app-old',
      drive: 'C:\\',
      packageName: 'invoice-app',
      latestActivityDate: '2026-01-05T10:00:00.000Z',
      commitCount: 5,
      fileCount: 12,
      isGithubLinked: false,
      signatureFiles: ['package.json', 'src/index.js', 'src/pdf.js', 'src/tax.js']
    },
    {
      id: 'local:D:/work/invoice-app',
      name: 'invoice-app',
      path: 'D:\\work\\invoice-app',
      drive: 'D:\\',
      packageName: 'invoice-app',
      latestActivityDate: '2026-12-10T10:00:00.000Z',
      commitCount: 22,
      fileCount: 25,
      isGithubLinked: true,
      githubSlug: 'me/invoice-app',
      signatureFiles: ['package.json', 'src/index.js', 'src/pdf.js', 'src/tax.js']
    },
    {
      id: 'local:E:/temp/my-tool-copy',
      name: 'my-tool-copy',
      path: 'E:\\temp\\my-tool-copy',
      drive: 'E:\\',
      packageName: '',
      latestActivityDate: '2026-12-12T10:00:00.000Z',
      commitCount: 0,
      fileCount: 4,
      isGithubLinked: false,
      signatureFiles: ['main.py']
    }
  ];
  const { duplicateGroups } = detectProjectDuplicates(dupProjects, [
    { fullName: 'me/my-tool', name: 'my-tool', pushedAt: '2026-11-01T00:00:00.000Z', htmlUrl: 'https://github.com/me/my-tool' }
  ]);
  assert.equal(duplicateGroups.length, 1, 'Should group invoice-app and invoice-app-old');
  assert.equal(dupProjects[1].duplicateInfo.role, 'newest');
  assert.equal(dupProjects[0].duplicateInfo.role, 'older_duplicate');
  assert.equal(dupProjects[2].similarGithubRepo.fullName, 'me/my-tool');
  assert.equal(dupProjects[2].similarGithubRepo.isLocalNewer, true);

  // Regression tests: shared markdown/boilerplate/generic names or distinct GitHub slugs must NOT merge
  const sharedTemplateMd = [
    'master_rules.md', 'rules_code_quality.md', 'rules_security.md', 'rules_ui.md',
    'rules_workflow.md', 'bugs_log.md', 'changelog.md', 'decisions_log.md', 'project_map.md', 'agents.md',
    'vite.config.js', 'src/app.jsx'
  ];
  const regProjects = [
    {
      id: 'local:D:/fixtures/alpha-old',
      name: 'alpha-old',
      path: 'D:\\fixtures\\alpha-old',
      drive: 'D:\\',
      packageName: 'temp_app',
      latestActivityDate: '2026-06-11T13:54:53.000Z',
      commitCount: 3,
      fileCount: 58,
      isGithubLinked: true,
      githubSlug: 'acme/alpha-app',
      signatureFiles: [...sharedTemplateMd, 'src/alphaEngine.jsx', 'src/alphaMap.jsx']
    },
    {
      id: 'local:D:/fixtures/alpha-app',
      name: 'alpha-app',
      path: 'D:\\fixtures\\alpha-app',
      drive: 'D:\\',
      packageName: 'temp_app',
      latestActivityDate: '2026-06-15T10:00:00.000Z',
      commitCount: 4,
      fileCount: 60,
      isGithubLinked: true,
      githubSlug: 'acme/alpha-app',
      signatureFiles: [...sharedTemplateMd, 'src/alphaEngine.jsx', 'src/alphaMap.jsx']
    },
    {
      id: 'local:D:/fixtures/media-studio',
      name: 'media-studio',
      path: 'D:\\fixtures\\media-studio',
      drive: 'D:\\',
      packageName: 'temp_app',
      latestActivityDate: '2026-12-13T23:31:45.455Z',
      commitCount: 12,
      fileCount: 2500,
      isGithubLinked: true,
      githubSlug: 'acme/media-studio',
      signatureFiles: [...sharedTemplateMd, 'src/videoRender.ts', 'src/captions.ts']
    },
    {
      id: 'local:D:/fixtures/web',
      name: 'web',
      path: 'D:\\fixtures\\web',
      drive: 'D:\\',
      packageName: 'temp_app',
      latestActivityDate: '2026-10-01T10:00:00.000Z',
      commitCount: 0,
      fileCount: 20,
      isGithubLinked: false,
      signatureFiles: [...sharedTemplateMd]
    },
    {
      id: 'local:E:/backup/web',
      name: 'web',
      path: 'E:\\backup\\web',
      drive: 'E:\\',
      packageName: 'temp_app',
      latestActivityDate: '2026-09-01T10:00:00.000Z',
      commitCount: 0,
      fileCount: 20,
      isGithubLinked: false,
      signatureFiles: [...sharedTemplateMd]
    },
    {
      id: 'local:D:/code/clipper-a',
      name: 'clipper-alpha',
      path: 'D:\\code\\clipper-a',
      drive: 'D:\\',
      packageName: '',
      latestActivityDate: '2026-12-01T10:00:00.000Z',
      commitCount: 2,
      fileCount: 12,
      isGithubLinked: false,
      signatureFiles: ['src/audioEngine.js', 'src/mixer.js', 'src/timeline.js', 'src/exportMp4.js', 'src/ffmpegBridge.js']
    },
    {
      id: 'local:E:/code/clipper-b',
      name: 'studio-beta',
      path: 'E:\\code\\clipper-b',
      drive: 'E:\\',
      packageName: '',
      latestActivityDate: '2026-11-20T10:00:00.000Z',
      commitCount: 1,
      fileCount: 12,
      isGithubLinked: false,
      signatureFiles: ['src/audioEngine.js', 'src/mixer.js', 'src/timeline.js', 'src/exportMp4.js', 'src/ffmpegBridge.js']
    }
  ];
  const { duplicateGroups: regGroups } = detectProjectDuplicates(regProjects, [
    { fullName: 'me/web', name: 'web', pushedAt: '2026-08-01T00:00:00.000Z', htmlUrl: 'https://github.com/me/web' }
  ]);
  assert.equal(regProjects[0].duplicateInfo?.groupId, regProjects[1].duplicateInfo?.groupId, 'alpha-old and alpha-app on same repo must group');
  assert.equal(regProjects[0].duplicateInfo?.reason, 'same_github_remote');
  assert.notEqual(regProjects[0].duplicateInfo?.groupId, regProjects[2].duplicateInfo?.groupId || 'none', 'alpha-app and media-studio must never group');
  assert.equal(regProjects[2].duplicateInfo, undefined, 'media-studio must not group via shared md rules');
  assert.equal(regProjects[3].duplicateInfo, undefined, 'Generic web folders with only .md overlap must not group');
  assert.equal(regProjects[3].similarGithubRepo, undefined, 'Generic folder/package name must not falsely match GitHub web');
  assert.equal(regProjects[5].duplicateInfo?.reason, 'similar_structure', 'Distinctive 5+ source files must still group');
  assert.equal(regProjects[5].duplicateInfo?.groupId, regProjects[6].duplicateInfo?.groupId);
  assert.equal(regGroups.length, 2, 'Only alpha-app pair and clipper/studio code clone pair should group');
  console.log('✓ Test 5b passed: Duplicate clustering & local-vs-GitHub similarity matching');

  // 6. Frontend JS syntax checks
  execFileSync(process.execPath, ['--check', path.join(ROOT_DIR, 'public', 'app.js')]);
  execFileSync(process.execPath, ['--check', path.join(ROOT_DIR, 'public', 'i18n', 'index.js')]);
  console.log('✓ Test 6 passed: Frontend JS syntax checks');

  // 7. Live HTTP server security & API smoke tests on ephemeral port 0
  const srvSandbox = await fs.mkdtemp(path.join(os.tmpdir(), 'repoatlas-srv-'));
  const repOut = path.join(srvSandbox, 'reports');
  const exportOut = path.join(srvSandbox, 'exports');
  const server = createServer({ reportsDir: repOut, exportsDir: exportOut });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('x-frame-options'), 'DENY');
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    assert.equal(health.model, 'subq-savant-1.4');
    assert.ok(Array.isArray(health.drives) && health.drives.length >= 1, 'Should report available drives');

    // Cross-port localhost POST and DNS-rebinding Host headers must be rejected
    const crossPortRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost:3000'
      },
      body: JSON.stringify({ subqApiKey: 'test', persistToEnv: false })
    });
    assert.equal(crossPortRes.status, 403, 'Cross-port localhost POST must return 403');

    // Cross-origin POST must be blocked (403)
    const csrfRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://evil.example.com'
      },
      body: JSON.stringify({ subqApiKey: 'test', persistToEnv: false })
    });
    assert.equal(csrfRes.status, 403, 'Cross-origin POST must return 403');

    // Memory-only settings save + clear cycle
    const saveRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subqApiKey: 'subq_test_key_123456', persistToEnv: false })
    });
    assert.equal(saveRes.status, 200);
    const saveData = await saveRes.json();
    assert.equal(saveData.hasSubqKey, true);

    const clearRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clearSubqKey: true, persistToEnv: false })
    });
    assert.equal(clearRes.status, 200);
    const clearData = await clearRes.json();
    assert.equal(clearData.hasSubqKey, false);

    // Path traversal check
    const travRes = await fetch(`${baseUrl}/..%2fpackage.json`);
    assert.ok(travRes.status === 403 || travRes.status === 404, 'Path traversal must be blocked');

    const discRes = await fetch(`${baseUrl}/api/discover/local`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roots: [demoDir] })
    });
    assert.equal(discRes.status, 200);
    const disc = await discRes.json();
    assert.equal(disc.projects.length, 5);

    const previewRes = await fetch(`${baseUrl}/api/pack/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectPaths: disc.projects.map((p) => p.path), githubRepos: ['org/uncloned-demo'] })
    });
    assert.equal(previewRes.status, 200);
    const preview = await previewRes.json();
    assert.ok(preview.estimatedTokens > 0);
    assert.equal(preview.unclonedGithubCount, 1);

    // /api/open-folder rejects invalid/missing path and cross-origin
    const openBadRes = await fetch(`${baseUrl}/api/open-folder`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: path.join(ROOT_DIR, '__non_existent_dir_xyz__') })
    });
    assert.equal(openBadRes.status, 500);

    // Streaming NDJSON full-pc scan on bounded folder drive
    const streamRes = await fetch(`${baseUrl}/api/discover/full-pc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stream: true, drives: [demoDir], maxDepth: 2, maxDurationMs: 5000 })
    });
    assert.equal(streamRes.status, 200);
    const ndjsonText = await streamRes.text();
    const events = ndjsonText.trim().split('\n').map((l) => JSON.parse(l));
    assert.ok(events.some((e) => e.type === 'start'), 'Stream must emit start');
    assert.ok(events.some((e) => e.type === 'progress'), 'Stream must emit progress');
    const doneEv = events.find((e) => e.type === 'done');
    assert.ok(doneEv && doneEv.confirmed.length >= 5, 'Stream must emit done with discovered projects');

    // Lens endpoint 404 on unknown session + CSRF check
    const lensMissing = await fetch(`${baseUrl}/api/analyze/lens`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: 'non-existent-session', lens: 'templates' })
    });
    assert.equal(lensMissing.status, 404);

    const lensCsrf = await fetch(`${baseUrl}/api/analyze/lens`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example.com' },
      body: JSON.stringify({ sessionId: 'x', lens: 'audit' })
    });
    assert.equal(lensCsrf.status, 403);

    // GitHub single-repo URL parser & endpoint guard
    assert.equal(parseGithubRepoInput('https://github.com/octocat/Hello-World'), 'octocat/Hello-World');
    assert.equal(parseGithubRepoInput('https://github.com/octocat/Hello-World.git'), 'octocat/Hello-World');
    assert.equal(parseGithubRepoInput('https://github.com/octocat/Hello-World/tree/main/src'), 'octocat/Hello-World');
    assert.equal(parseGithubRepoInput('git@github.com:octocat/Hello-World.git'), 'octocat/Hello-World');
    assert.equal(parseGithubRepoInput('octocat/Hello-World'), 'octocat/Hello-World');
    assert.throws(() => parseGithubRepoInput('not-a-valid-repo'), /Invalid GitHub repository format/);

    const ghSingleBad = await fetch(`${baseUrl}/api/discover/github-repo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ repoUrl: 'bad' })
    });
    assert.equal(ghSingleBad.status, 500);

    const ghSingleCsrf = await fetch(`${baseUrl}/api/discover/github-repo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example.com' },
      body: JSON.stringify({ repoUrl: 'octocat/Hello-World' })
    });
    assert.equal(ghSingleCsrf.status, 403);

    // 8. Profile detection (lockfile skip), smart 4M batching (17M -> 5 batches), and reusable template export
    const tempBase = await fs.mkdtemp(path.join(os.tmpdir(), 'repoatlas-v2-'));
    try {
      const sampleProj = path.join(tempBase, 'sample-rn-app');
      await fs.mkdir(path.join(sampleProj, 'src'), { recursive: true });
      await fs.writeFile(
        path.join(sampleProj, 'package.json'),
        JSON.stringify({
          name: 'sample-rn',
          description: 'Arabic voice utility app for Android & iOS',
          dependencies: { 'react-native': '0.76.0', '@supabase/supabase-js': '^2.0.0', '@google/genai': '^1.0.0' }
        }),
        'utf8'
      );
      await fs.writeFile(path.join(sampleProj, 'wrangler.toml'), 'name = "edge-api"', 'utf8');
      await fs.writeFile(path.join(sampleProj, 'package-lock.json'), 'x'.repeat(200_000), 'utf8');
      await fs.writeFile(path.join(sampleProj, '.env'), 'SECRET=sk-test1234567890abcdef\n', 'utf8');
      await fs.writeFile(
        path.join(sampleProj, 'src', 'voice.js'),
        'export const cfg = "sk-test1234567890abcdef";\n',
        'utf8'
      );

      const profiled = await discoverLocalProjects([tempBase]);
      assert.equal(profiled.length, 1);
      assert.equal(profiled[0].projectType, 'mobile');
      assert.ok(profiled[0].targetPlatforms.includes('React Native'));
      assert.ok(profiled[0].onlineServices.includes('Cloudflare'));
      assert.ok(profiled[0].onlineServices.includes('Supabase'));
      assert.ok(profiled[0].onlineServices.includes('Google AI Studio / Gemini'));
      assert.ok(profiled[0].localDescription.includes('Arabic voice utility'));
      assert.ok(profiled[0].estimatedTokens < 5000, 'Lockfile & .env must NOT inflate estimatedTokens');

      // Plan 17M tokens across batches <= 3.5M keeping dup twins together
      const bigPortfolio = [
        { name: 'dup-new', path: 'D:/a1', estimatedTokens: 1_200_000, projectType: 'web', duplicateInfo: { groupId: 'g1', role: 'newest' } },
        { name: 'dup-old', path: 'D:/a2', estimatedTokens: 1_100_000, projectType: 'web', duplicateInfo: { groupId: 'g1', role: 'older_duplicate' } },
        ...Array.from({ length: 13 }, (_, idx) => ({
          name: `svc-${idx}`,
          path: `D:/p${idx}`,
          estimatedTokens: 1_150_000,
          projectType: idx % 2 === 0 ? 'web' : 'backend'
        }))
      ];
      const plan = planContextBatches(bigPortfolio, { budgetTokens: 3_500_000 });
      assert.equal(plan.needsSplit, true);
      assert.equal(plan.batchCount, 5, '17.25M tokens across clusters must split into 5 batches <= 3.5M');
      for (const b of plan.batches) {
        assert.ok(b.totalTokens <= 3_500_000, `Batch ${b.index} must stay <= 3.5M (${b.totalTokens})`);
      }
      const twinBatch = plan.batches.find((b) => b.projects.some((x) => x.name === 'dup-new'));
      assert.ok(twinBatch.projects.some((x) => x.name === 'dup-old'), 'Duplicate twins must stay in same batch');

    // Export reusable template via API & directly, rejecting path traversal and redacting secrets
      const expRes = await fetch(`${baseUrl}/api/templates/export`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Voice Engine Template',
          category: 'ai',
          sourceProject: 'sample-rn-app',
          sourcePath: sampleProj,
          files: ['.env', 'src/voice.js', 'package.json'],
          outputBaseDir: path.join(tempBase, 'ignored-override'),
          openFolder: false
        })
      });
      assert.equal(expRes.status, 200);
      const exp = await expRes.json();
      assert.ok(path.resolve(exp.exportDir).startsWith(path.resolve(exportOut)), 'Server must ignore untrusted HTTP outputBaseDir');
      assert.equal(exp.filesCopied, 2);
      assert.equal(exp.skippedSensitive, 1);
      assert.ok(exp.redactedCount >= 1);
      const copiedVoice = await fs.readFile(path.join(exp.exportDir, 'files', 'src', 'voice.js'), 'utf8');
      assert.ok(copiedVoice.includes('[REDACTED_SECRET]') && !copiedVoice.includes('sk-test1234567890abcdef'));
      const promptDoc = await fs.readFile(path.join(exp.exportDir, 'SONNET_HANDOFF_PROMPT.md'), 'utf8');
      assert.ok(promptDoc.includes('Voice Engine Template'));
      assert.ok(buildHandoffPrompt({ name: 'X' }).includes('# Reusable Template Handoff: X'));

      await assert.rejects(
        () =>
          exportReusableTemplate({
            name: 'bad',
            sourcePath: sampleProj,
            files: ['../escape.txt'],
            outputBaseDir: exportOut
          }),
        /Invalid relative file path/
      );

      // Save report API writes Markdown + JSON strictly into server reportsDir
      const repRes = await fetch(`${baseUrl}/api/reports/save`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Smoke Test Report',
          markdown: '# Smoke Test\n\nAll good.',
          jsonData: { ok: true, count: 15 },
          outputDir: path.join(tempBase, 'ignored-override'),
          openFolder: false
        })
      });
      assert.equal(repRes.status, 200);
      const repData = await repRes.json();
      assert.equal(repData.ok, true);
      assert.equal(path.resolve(repData.dir), path.resolve(repOut), 'Server must ignore untrusted HTTP outputDir');
      const latestMd = await fs.readFile(path.join(repOut, 'latest-report.md'), 'utf8');
      assert.ok(latestMd.includes('# Smoke Test'));

      // 9. Noise directory skipping (worktrees, .agents, *-venv, *.min.js) & project breakdown / slice packing
      const noisyProj = path.join(tempBase, 'huge-hybrid-proj');
      await fs.mkdir(path.join(noisyProj, 'src'), { recursive: true });
      await fs.mkdir(path.join(noisyProj, 'archive_old'), { recursive: true });
      await fs.mkdir(path.join(noisyProj, '.agents', 'tools', 'atopile-venv'), { recursive: true });
      await fs.mkdir(path.join(noisyProj, '.claude', 'worktrees', 'wt1'), { recursive: true });
      await fs.mkdir(path.join(noisyProj, 'custom-venv', 'lib'), { recursive: true });
      await fs.mkdir(path.join(noisyProj, 'tmp'), { recursive: true });
      await fs.mkdir(path.join(noisyProj, '.react-router'), { recursive: true });
      await fs.writeFile(path.join(noisyProj, 'package.json'), '{"name":"hybrid"}', 'utf8');
      await fs.writeFile(path.join(noisyProj, 'src', 'core.js'), 'export const core = 1;\n', 'utf8');
      await fs.writeFile(path.join(noisyProj, 'archive_old', 'legacy.js'), 'export const old = 2;\n', 'utf8');
      await fs.writeFile(path.join(noisyProj, 'src', 'app.bundle.min.js'), 'x'.repeat(120_000), 'utf8');
      await fs.writeFile(path.join(noisyProj, '.agents', 'tools', 'atopile-venv', 'big.py'), 'y'.repeat(120_000), 'utf8');
      await fs.writeFile(path.join(noisyProj, '.claude', 'worktrees', 'wt1', 'wt.js'), 'z'.repeat(120_000), 'utf8');
      await fs.writeFile(path.join(noisyProj, 'custom-venv', 'lib', 'dep.py'), 'w'.repeat(120_000), 'utf8');
      await fs.writeFile(path.join(noisyProj, 'tmp', 'junk.js'), 't'.repeat(120_000), 'utf8');
      await fs.writeFile(path.join(noisyProj, '.react-router', 'types.ts'), 'r'.repeat(120_000), 'utf8');

      const [noisyFound] = await discoverLocalProjects([tempBase]).then((list) => list.filter((p) => p.name === 'huge-hybrid-proj'));
      assert.ok(noisyFound, 'Must discover huge-hybrid-proj');
      assert.ok(noisyFound.estimatedTokens < 2000, `Noise dirs/files must be skipped in discovery (${noisyFound.estimatedTokens})`);

      const bdRes = await fetch(`${baseUrl}/api/project/breakdown`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: noisyProj, budgetTokens: 10 })
      });
      assert.equal(bdRes.status, 200);
      const bd = await bdRes.json();
      assert.ok(bd.folders.some((f) => f.name === 'src') && bd.folders.some((f) => f.name === 'archive_old'));
      assert.ok(!bd.folders.some((f) => f.name === '.agents' || f.name === '.claude' || f.name === 'custom-venv' || f.name === 'tmp' || f.name === '.react-router'));

      const sliced = await packProjects([noisyFound], { mode: 'single', includeSubdirs: ['src'] });
      assert.ok(sliced.context.includes('src/core.js') && !sliced.context.includes('archive_old/legacy.js') && !sliced.context.includes('app.bundle.min.js'));

      const excluded = await packProjects([noisyFound], { mode: 'single', excludeSubdirs: ['archive_old'] });
      assert.ok(excluded.context.includes('src/core.js') && !excluded.context.includes('archive_old/legacy.js'));

      console.log('✓ Test 9 passed: Noise dir skipping & project folder breakdown / slice filtering');

      // 10. Discovery, analysis & chat persistence cache + beforeunload guard
      const cachePostRes = await fetch(`${baseUrl}/api/discovery/cache`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceMode: 'local',
          localProjects: [
            { name: 'proj-a', path: 'C:\\demo\\proj-a', estimatedTokens: 120 },
            { name: 'proj-b', path: 'C:\\demo\\proj-b', estimatedTokens: 240 }
          ],
          selectedLocalPaths: ['C:\\demo\\proj-a'],
          aiFilter: 'Claude Code',
          statusFilter: 'incomplete',
          customRoot: 'C:\\demo',
          triageResult: {
            totalReviewed: 2,
            keptCount: 1,
            excludedItems: [{ idx: 1, name: 'proj-b', path: 'C:\\demo\\proj-b', reason: 'scratch', detail: 'tiny' }]
          },
          triageTelemetry: { model: 'subq-savant-1.4', costUsd: 0.0012 }
        })
      });
      assert.equal(cachePostRes.status, 200);
      const cachePostData = await cachePostRes.json();
      assert.equal(cachePostData.ok, true);

      const cacheGetRes = await fetch(`${baseUrl}/api/discovery/cache`);
      assert.equal(cacheGetRes.status, 200);
      const cacheGetData = await cacheGetRes.json();
      assert.equal(cacheGetData.hasCache, true);
      assert.equal(cacheGetData.cache.localProjects.length, 2);
      assert.deepEqual(cacheGetData.cache.selectedLocalPaths, ['C:\\demo\\proj-a']);
      assert.equal(cacheGetData.cache.aiFilter, 'Claude Code');
      assert.equal(cacheGetData.cache.statusFilter, 'incomplete');
      assert.equal(cacheGetData.cache.triageResult?.keptCount, 1);
      assert.equal(cacheGetData.cache.triageTelemetry?.costUsd, 0.0012);

      await fs.mkdir(repOut, { recursive: true });
      await fs.writeFile(
        path.join(repOut, 'latest-portfolio.json'),
        JSON.stringify({ sessionId: 'sess-persist-1', lens: 'catalog', analysis: { portfolioScore: 88, projects: [] } }),
        'utf8'
      );
      await fs.writeFile(
        path.join(repOut, 'latest-chat.json'),
        JSON.stringify({
          sessionId: 'sess-persist-1',
          messages: [
            { role: 'user', content: 'Which repo is ready?' },
            { role: 'assistant', content: 'proj-a is ready.', telemetry: { cachedTokens: 500, costUsd: 0.001 } }
          ]
        }),
        'utf8'
      );

      const latestRes = await fetch(`${baseUrl}/api/reports/latest`);
      assert.equal(latestRes.status, 200);
      const latestData = await latestRes.json();
      assert.equal(latestData.hasDiscovery, true);
      assert.equal(latestData.hasPortfolio, true);
      assert.equal(latestData.hasChat, true);
      assert.equal(latestData.chat.messages.length, 2);
      assert.equal(latestData.chat.messages[1].content, 'proj-a is ready.');

      const deleteCsrfRes = await fetch(`${baseUrl}/api/discovery/cache`, {
        method: 'DELETE',
        headers: { Origin: 'http://evil.example' }
      });
      assert.equal(deleteCsrfRes.status, 403, 'Cross-origin DELETE must be blocked');

      const cacheClearRes = await fetch(`${baseUrl}/api/discovery/cache`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clear: true })
      });
      assert.equal(cacheClearRes.status, 200);
      assert.equal((await cacheClearRes.json()).cleared, true);

      const cacheAfterClear = await (await fetch(`${baseUrl}/api/discovery/cache`)).json();
      assert.equal(cacheAfterClear.hasCache, false);
      assert.equal(cacheAfterClear.cache, null);

      const [appJsSrc, indexHtmlSrc] = await Promise.all([
        fs.readFile(path.join(ROOT_DIR, 'public', 'app.js'), 'utf8'),
        fs.readFile(path.join(ROOT_DIR, 'public', 'index.html'), 'utf8')
      ]);
      for (const token of [
        "'beforeunload'",
        'isWorkInProgress',
        'DISCOVERY_CACHE_KEY',
        'RESULTS_CACHE_KEY',
        'persistDiscoveryState',
        'renderChatMessages',
        'clearDiscoveryAndRescan',
        'localStorage.setItem'
      ]) {
        assert.ok(appJsSrc.includes(token), `public/app.js must include ${token}`);
      }
      assert.ok(indexHtmlSrc.includes('id="btnClearRescan"'), 'public/index.html must include btnClearRescan');

      console.log('✓ Test 10 passed: Discovery, analysis & chat persistence cache + beforeunload guard');

      // 11. v1.1 Cross-Repo & Fix Patch validation, read-only git apply --check dry-run, security & UI
      const rawFencedDiff = [
        'Here is your diff:',
        '```diff',
        'diff --git a/src/hello.js b/src/hello.js',
        '--- a/src/hello.js',
        '+++ b/src/hello.js',
        '@@ -1,2 +1,2 @@',
        ' const a = 1;',
        '-const b = 2;',
        '+const b = 3;',
        '```'
      ].join('\n');
      const extractedDiff = extractPatchDiff(rawFencedDiff);
      assert.ok(extractedDiff.startsWith('diff --git a/src/hello.js b/src/hello.js'));
      assert.equal(validateUnifiedPatch(extractedDiff).valid, true);

      const truncatedJsonPatch = '{"title":"Fix","patch":"diff --git a/src/hello.js b/src/hello.js\\n--- a/src/hello.js\\n+++ b/src/hello.js\\n@@ -1,2 +1,2 @@\\n const a = 1;\\n-const b = 2;\\n+const b = 3;\\n';
      const extractedTruncated = extractPatchDiff(truncatedJsonPatch);
      assert.ok(extractedTruncated.includes('\n--- a/src/hello.js\n'));
      assert.equal(validateUnifiedPatch(extractedTruncated).valid, true, 'Must extract valid diff from truncated JSON patch field');

      const secRedacted = redactSecrets(extractedDiff.replace('const b = 3;', 'const b = "sk-proj-1234567890abcdefghij123456";'));
      assert.ok(secRedacted.count >= 1, 'redactSecrets must report redacted count');
      assert.equal(typeof secRedacted.cleaned, 'string');
      assert.ok(!secRedacted.cleaned.includes('sk-proj-'));
      assert.equal(validateUnifiedPatch(extractPatchDiff(secRedacted.cleaned)).valid, true);

      const glitchedBraceJson = extractJson('{"a":1,"findings":[{"title":"t"}]},"shipChecklist":["ok"]}');
      assert.ok(glitchedBraceJson && glitchedBraceJson.findings?.[0]?.title === 't' && glitchedBraceJson.shipChecklist?.[0] === 'ok');
      const glitchedTernaryJson = extractJson('{"findings":[{"severity":"low"=="info"?"info":"info","title":"t"}],"shipChecklist":["ok"]}');
      assert.ok(glitchedTernaryJson && glitchedTernaryJson.findings?.[0]?.severity === 'info');

      for (const badPath of ['../escape.js', '.env', '.git/config', 'C:/Windows/win.ini', '/etc/passwd']) {
        const badDiff = `diff --git a/${badPath} b/${badPath}\n--- a/${badPath}\n+++ b/${badPath}\n@@ -1,1 +1,1 @@\n-old\n+new\n`;
        assert.equal(validateUnifiedPatch(badDiff).valid, false, `Must reject unsafe patch path: ${badPath}`);
      }

      const patchRepoDir = path.join(tempBase, 'patch-target');
      await fs.mkdir(path.join(patchRepoDir, 'src'), { recursive: true });
      const origContent = 'const a = 1;\nconst b = 2;\n';
      await fs.writeFile(path.join(patchRepoDir, 'src', 'hello.js'), origContent, 'utf8');

      const blankLineFile = path.join(patchRepoDir, 'src', 'with-blank.js');
      await fs.writeFile(blankLineFile, 'const top = 1;\n\nconst bottom = 2;\n', 'utf8');
      const unnormalizedBlankDiff = [
        'diff --git a/src/with-blank.js b/src/with-blank.js',
        '--- a/src/with-blank.js',
        '+++ b/src/with-blank.js',
        '@@ -1,99 +1,99 @@',
        ' const top = 1;',
        '',
        '-const bottom = 2;',
        '+const bottom = 99;'
      ].join('\n');
      const normalizedBlankDiff = extractPatchDiff(unnormalizedBlankDiff);
      assert.ok(normalizedBlankDiff.includes('@@ -1,3 +1,3 @@'), 'Must recalculate hunk line counts');
      assert.ok(normalizedBlankDiff.includes(' const top = 1;\n \n-const bottom = 2;'), 'Must preserve blank context line leading space');
      const dryBlankRes = await fetch(`${baseUrl}/api/patch/check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetPath: patchRepoDir, patch: normalizedBlankDiff, filename: 'blank.patch' })
      });
      assert.equal(dryBlankRes.status, 200);
      assert.equal((await dryBlankRes.json()).clean, true, 'Normalized blank-line patch must apply cleanly via git apply --check');

      const unprefixedContextDiff = [
        'diff --git a/src/with-blank.js b/src/with-blank.js',
        '--- a/src/with-blank.js',
        '+++ b/src/with-blank.js',
        '@@ -1,9 +1,9 @@',
        'const top = 1;',
        '',
        '-const bottom = 2;',
        '+const bottom = 100;'
      ].join('\n');
      const normalizedUnprefixed = extractPatchDiff(unprefixedContextDiff);
      assert.ok(normalizedUnprefixed.includes('@@ -1,3 +1,3 @@'), 'Must recalculate hunk counts for unprefixed context lines');
      assert.ok(normalizedUnprefixed.includes('\n const top = 1;\n '), 'Must prefix bare context lines with leading space');
      const dryUnprefixedRes = await fetch(`${baseUrl}/api/patch/check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetPath: patchRepoDir, patch: normalizedUnprefixed, filename: 'unprefixed.patch' })
      });
      assert.equal(dryUnprefixedRes.status, 200);
      assert.equal((await dryUnprefixedRes.json()).clean, true, 'Normalized unprefixed-context patch must apply cleanly');

      const dryRunOk = await fetch(`${baseUrl}/api/patch/check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetPath: patchRepoDir, patch: extractedDiff, filename: 'hello.patch' })
      });
      assert.equal(dryRunOk.status, 200);
      const dryOkData = await dryRunOk.json();
      assert.equal(dryOkData.clean, true);
      assert.equal(dryOkData.readOnly, true);
      assert.equal(await fs.readFile(path.join(patchRepoDir, 'src', 'hello.js'), 'utf8'), origContent, 'Dry-run must NEVER modify disk files');

      const badLineDiff = 'diff --git a/src/hello.js b/src/hello.js\n--- a/src/hello.js\n+++ b/src/hello.js\n@@ -1,2 +1,2 @@\n const a = 1;\n-const b = 999;\n+const b = 3;\n';
      const dryRunFail = await fetch(`${baseUrl}/api/patch/check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetPath: patchRepoDir, patch: badLineDiff, filename: 'hello-bad.patch' })
      });
      assert.equal(dryRunFail.status, 200);
      assert.equal((await dryRunFail.json()).clean, false);

      const envDiff = 'diff --git a/.env b/.env\n--- a/.env\n+++ b/.env\n@@ -1,1 +1,1 @@\n-A=1\n+A=2\n';
      const dryRunUnsafe = await fetch(`${baseUrl}/api/patch/check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetPath: patchRepoDir, patch: envDiff, filename: 'bad.patch' })
      });
      assert.equal(dryRunUnsafe.status, 400);

      const missingSessPatch = await fetch(`${baseUrl}/api/generate-patch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: 'missing-session', mode: 'fix' })
      });
      assert.equal(missingSessPatch.status, 404);

      const csrfPatch = await fetch(`${baseUrl}/api/generate-patch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'http://evil.example' },
        body: JSON.stringify({ sessionId: 'missing-session', mode: 'fix' })
      });
      assert.equal(csrfPatch.status, 403);

      for (const token of ['patchModal', 'btnDownloadPatch', 'btnCopyGitApply', 'btnDryRunPatch']) {
        assert.ok(indexHtmlSrc.includes(token), `public/index.html must include ${token}`);
      }
      for (const token of ['generatePatchAction', 'patch.genFixBtn', 'patch.genTransplantBtn', 'renderDiffViewer', 'runPatchDryRunCheck']) {
        assert.ok(appJsSrc.includes(token), `public/app.js must include ${token}`);
      }
      assert.equal(server.requestTimeout, 0, 'HTTP server must disable default 5-min requestTimeout for long Savant streams');
      assert.ok(appJsSrc.includes('const BATCH_BUDGET_TOKENS = 3_500_000;'), 'app.js must preserve full 3.5M (4M-window) batch budget');
      assert.ok(appJsSrc.includes('const livePack = computeInstantPackStats();'), 'runPortfolioBrain must compute live token budget before auto-splitting');
      assert.ok(appJsSrc.includes("board.nonCatalogTitle"), 'renderPortfolioBoard must handle non-catalog lens cleanly');
      const savantSrc = await fs.readFile(path.join(ROOT_DIR, 'src', 'savant.js'), 'utf8');
      assert.ok(savantSrc.includes("from 'node:https'") && savantSrc.includes('setKeepAlive'), 'savant.js must use native node:https with TCP keep-alive for long streams');
      for (const loc of ['en.js', 'ar.js', 'fr.js', 'es.js']) {
        const locSrc = await fs.readFile(path.join(ROOT_DIR, 'public', 'i18n', 'locales', loc), 'utf8');
        assert.ok(
          locSrc.includes("'patch.genFixBtn'") &&
            locSrc.includes("'patch.genTransplantBtn'") &&
            locSrc.includes("'patch.dryRunBtn'") &&
            locSrc.includes("'board.nonCatalogTitle'") &&
            locSrc.includes("'triage.btn'") &&
            locSrc.includes("'triage.autoToggle'") &&
            locSrc.includes("'triage.excludedSection'") &&
            locSrc.includes("'triage.reason.sdk_or_tool'") &&
            locSrc.includes("'src.advancedOptions'") &&
            locSrc.includes("'disc.countWithExcluded'") &&
            locSrc.includes("'disc.searchPlaceholder'"),
          `Locale ${loc} missing v1.1/board/triage keys`
        );
      }

      for (const token of ['chkAutoTriage', 'aiExcludedDetails', 'aiExcludedChecklist', 'advancedScanDetails']) {
        assert.ok(indexHtmlSrc.includes(token), `public/index.html must include ${token}`);
      }
      for (const token of ['AUTO_TRIAGE_KEY', 'getAiExcludedInfoMap', 'renderAiExcludedChecklist', 'activeLocalProjects', 'clearActiveAnalysisView', 'portfolioIsFreshForScan']) {
        assert.ok(appJsSrc.includes(token), `public/app.js must include ${token}`);
      }
      for (const token of ['sdk_or_tool', 'githubSlug', 'topEntries', 'responseFormat', 'CHUNK_SIZE', 'keptPaths']) {
        assert.ok(savantSrc.includes(token), `src/savant.js must pass/handle ${token}`);
      }
      assert.deepEqual(
        buildSavantPayload({ messages: [], responseFormat: { type: 'json_object' } }).response_format,
        { type: 'json_object' },
        'buildSavantPayload must forward responseFormat as response_format when provided'
      );

      console.log('✓ Test 11 passed: Patch validation, read-only git apply --check dry-run, security & v1.1 UI');

      // 12. Real-world local discovery/packing integrity + Smart AI Triage endpoint + TDZ guard
      const safeCodeSample = [
        'const svc = "task-management-service";',
        'const fn = before_delete_notification_handler(feature_flag_evaluation_context, store_configuration_manager);',
        'const cdn = "https://unpkg.com:443/@tanstack/react-query";',
        'const api = "http://localhost:3000/api/@me/profile";'
      ].join('\n');
      const safeRed = redactSecrets(safeCodeSample);
      assert.equal(safeRed.count, 0, 'redactSecrets must NEVER mangle ordinary identifiers or @scoped URLs');
      assert.equal(safeRed.cleaned, safeCodeSample);

      const trueSecSample = [
        'const a = "sk-' + 'liveTokenAbcdef12345678";',
        'const b = "re_' + '1234567890abcdef1234";',
        'const c = "https://alice:topsecret@example.com/repo.git";',
        'const d = "-----BEGIN PGP PRIVATE KEY BLOCK-----\\nABC\\n-----END PGP PRIVATE KEY BLOCK-----";'
      ].join('\n');
      const trueRed = redactSecrets(trueSecSample);
      assert.equal(trueRed.count, 4, 'redactSecrets must catch prefixed secrets, HTTPS creds, and PGP blocks');
      assert.ok(trueRed.cleaned.includes('https://[REDACTED_SECRET]@example.com/repo.git'));

      assert.ok(filePriority('src/index.js') < filePriority('data/big.json'), 'src/ must outrank data/');
      assert.ok(filePriority('app/page.tsx') < filePriority('backups/old.js'), 'app/ must outrank backups/');

      assert.equal(normalizeBaseName('scaffold'), 'scaffold');
      assert.equal(normalizeBaseName('threshold'), 'threshold');
      assert.equal(normalizeBaseName('photocopy'), 'photocopy');
      assert.equal(normalizeBaseName('my-app-backup-v2'), 'my-app');

      assert.equal(hasIgnoredPathSegment('C:\\proj\\.claude\\worktrees\\wt-1'), true);
      assert.equal(hasIgnoredPathSegment('C:\\proj\\src\\main.js'), false);

      const pruned = pruneNestedChildProjects([
        { name: 'mono', path: path.join(tempBase, 'mono') },
        { name: 'web', path: path.join(tempBase, 'mono', 'apps', 'web') },
        { name: 'sib', path: path.join(tempBase, 'sib') }
      ]);
      assert.deepEqual(pruned.map((p) => p.name).sort(), ['mono', 'sib'], 'Nested child project must be pruned while keeping siblings');

      const hasDiscDeclIdx = appJsSrc.indexOf('let hasDiscovery =');
      const hasDiscMatches = Array.from(appJsSrc.matchAll(/\bhasDiscovery\b/g));
      assert.ok(
        hasDiscDeclIdx > appJsSrc.indexOf('(async function init()') &&
          hasDiscMatches.length > 0 &&
          hasDiscMatches.every((m) => m.index >= hasDiscDeclIdx),
        'hasDiscovery must only appear inside init() at or after its declaration (no TDZ/ReferenceError)'
      );

      const emptyTriageRes = await fetch(`${baseUrl}/api/discover/triage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projects: [] })
      });
      assert.equal(emptyTriageRes.status, 400);

      const csrfTriageRes = await fetch(`${baseUrl}/api/discover/triage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'http://evil.example' },
        body: JSON.stringify({ projects: [{ name: 'x', path: patchRepoDir }] })
      });
      assert.equal(csrfTriageRes.status, 403);

      // System/Home container & SDK installation guards (cross-platform Windows / macOS / Linux)
      assert.equal(isSystemOrHomeContainer(os.homedir()), true, 'OS home dir must never be treated as a user project');
      for (const containerPath of [
        'C:\\Users\\developer',
        '/Users/developer',
        '/home/developer',
        'C:\\Users\\developer\\dev',
        'C:\\Users\\developer\\Documents\\GitHub',
        '/Users/developer/Documents/GitHub',
        '/home/developer/dev'
      ]) {
        assert.equal(isSystemOrHomeContainer(containerPath), true, `Container path must be excluded: ${containerPath}`);
      }
      assert.equal(isSystemOrHomeContainer(patchRepoDir), false);

      // Direct custom-folder discovery for non-Git project with subdirs + SaaS/global service detection
      const unzippedProj = path.join(tempBase, 'unzipped-web-app');
      await fs.mkdir(path.join(unzippedProj, 'src'), { recursive: true });
      await fs.mkdir(path.join(unzippedProj, 'public'), { recursive: true });
      await fs.writeFile(
        path.join(unzippedProj, 'package.json'),
        '{"name":"unzipped-web-app","dependencies":{"elevenlabs":"^1.0.0","@deepgram/sdk":"^3.0.0","livekit-client":"^2.0.0"}}',
        'utf8'
      );
      await fs.writeFile(path.join(unzippedProj, '.env.example'), 'NABRA_API_KEY=\n', 'utf8');
      await fs.writeFile(path.join(unzippedProj, 'src', 'main.js'), 'export const ok = true;\n', 'utf8');
      await fs.writeFile(path.join(unzippedProj, 'public', 'index.html'), '<!doctype html><h1>App</h1>', 'utf8');
      const directUnzipped = await discoverLocalProjects([unzippedProj]);
      assert.equal(directUnzipped.length, 1, 'Direct custom scan on non-Git project folder with subdirs must find root project');
      assert.equal(directUnzipped[0].name, 'unzipped-web-app');
      for (const svc of ['ElevenLabs', 'Deepgram', 'LiveKit', 'Nabra']) {
        assert.ok(directUnzipped[0].onlineServices.includes(svc), `Online service detection must recognize ${svc}`);
      }

      const sdkSandbox = path.join(tempBase, 'sdk-guard-root');
      const fakeFlutter = path.join(sdkSandbox, 'flutter');
      await fs.mkdir(path.join(fakeFlutter, 'bin'), { recursive: true });
      await fs.mkdir(path.join(fakeFlutter, 'packages', 'flutter'), { recursive: true });
      await fs.writeFile(path.join(fakeFlutter, 'bin', 'flutter.bat'), '@echo off\r\n', 'utf8');
      await fs.writeFile(path.join(fakeFlutter, 'README.md'), '# Flutter SDK\n', 'utf8');

      const realAppInSdkRoot = path.join(sdkSandbox, 'my-real-app');
      await fs.mkdir(path.join(realAppInSdkRoot, '.agents'), { recursive: true });
      await fs.writeFile(path.join(realAppInSdkRoot, 'package.json'), '{"name":"my-real-app"}', 'utf8');
      await fs.writeFile(path.join(realAppInSdkRoot, '.cursorignore'), 'dist/\n', 'utf8');
      await fs.writeFile(path.join(realAppInSdkRoot, 'index.js'), 'export const ok = 1;\n', 'utf8');

      const inspectedMarkers = await inspectLocalProject(realAppInSdkRoot, 'local', { skipGit: true });
      assert.ok(inspectedMarkers.aiTools.includes('Cursor'), '.cursorignore must detect Cursor remnants');
      assert.ok(inspectedMarkers.aiTools.includes('Antigravity'), '.agents must detect Antigravity');
      assert.ok(
        Array.isArray(inspectedMarkers.topEntries) && inspectedMarkers.topEntries.includes('package.json'),
        'collectQuickSignals must populate topEntries for Savant AI Triage'
      );

      const sdkScanRes = await scanAllDrives({ drives: [sdkSandbox], maxDepth: 3 });
      assert.ok(sdkScanRes.confirmed.some((p) => p.name === 'my-real-app'), 'scanAllDrives must find real user project');
      const flutterDiscovered = sdkScanRes.confirmed.find((p) => p.name === 'flutter');
      if (flutterDiscovered) {
        assert.ok(
          Array.isArray(flutterDiscovered.topEntries) && flutterDiscovered.topEntries.includes('packages/'),
          'SDK directory metadata must expose topEntries so Savant can exclude sdk_or_tool cleanly'
        );
      }

      const wtMain = path.join(sdkSandbox, 'wt-main');
      const wtBranch = path.join(sdkSandbox, 'wt-branch');
      await fs.mkdir(path.join(wtMain, '.git', 'worktrees', 'wt-branch'), { recursive: true });
      await fs.writeFile(path.join(wtMain, 'package.json'), '{"name":"wt-main"}', 'utf8');
      await fs.mkdir(wtBranch, { recursive: true });
      await fs.writeFile(path.join(wtBranch, '.git'), `gitdir: ${wtMain}/.git/worktrees/wt-branch\n`, 'utf8');
      await fs.writeFile(path.join(wtBranch, 'package.json'), '{"name":"wt-main"}', 'utf8');
      assert.equal(await isGitLinkedWorktree(wtMain), false, 'Main git repo with .git dir must not be treated as linked worktree');
      assert.equal(await isGitLinkedWorktree(wtBranch), true, 'Sibling folder with .git file pointing to .git/worktrees/ must be detected as linked worktree');
      const wtDiscovered = await discoverLocalProjects([sdkSandbox]);
      assert.ok(wtDiscovered.some((p) => p.name === 'wt-main'), 'discoverLocalProjects must keep main git repo');
      assert.ok(!wtDiscovered.some((p) => p.name === 'wt-branch'), 'discoverLocalProjects must skip linked git worktree');

      // False-duplicate guard: ignore AI tooling/skills folders & bogus LLM duplicateGroups
      assert.equal(isSignatureCodeFile('.claude/hooks/guard-secrets.mjs'), false);
      assert.equal(isSignatureCodeFile('.opencode/plugins/launchpad-guard.js'), false);
      assert.equal(isSignatureCodeFile('skills/my-skill/index.js'), false);
      assert.equal(isSignatureCodeFile('src/data/animals.js'), true);

      const sanitized = sanitizeAnalysisArrays({
        duplicateGroups: [
          {
            groupTitle: 'Fake shared tooling kit',
            canonicalProject: 'club-portal',
            copies: [{ name: 'livestock-calc', path: '.claude/templates/' }]
          },
          {
            groupTitle: 'Intra-repo files',
            canonicalProject: 'marketplace-mobile',
            copies: [
              { name: 'native', path: 'app/ad/[id].tsx' },
              { name: 'web', path: 'app/ad/[id].web.tsx' }
            ]
          },
          {
            groupTitle: 'Nested subfolder inside same Windows repo',
            canonicalProject: 'media-editor',
            copies: [
              { name: 'media-editor', path: 'C:\\Projects\\media-editor' },
              { name: 'sub', path: 'C:\\Projects\\media-editor\\data\\projects\\shot1' }
            ]
          },
          {
            groupTitle: 'Nested subfolder inside same POSIX repo',
            canonicalProject: 'media-studio',
            copies: [
              { name: 'media-studio', path: '/workspace/media-studio' },
              { name: 'sub', path: '/workspace/media-studio/data/projects/shot1' }
            ]
          },
          {
            groupTitle: 'Genuine 2-folder duplicate',
            canonicalProject: 'billing-app',
            copies: [
              { name: 'billing-app', path: 'C:\\Projects\\billing-app' },
              { name: 'billing-app-old', path: 'D:\\Backup\\billing-app-old' }
            ]
          }
        ]
      });
      assert.equal(sanitized.duplicateGroups.length, 1, 'Must drop tooling, single-copy, intra-repo file, and nested false duplicateGroups');
      assert.equal(sanitized.duplicateGroups[0].groupTitle, 'Genuine 2-folder duplicate');

      console.log('✓ Test 12 passed: Secret boundary safety, src priority, nested pruning, TDZ guard & AI Triage endpoint');
    } finally {
      await fs.rm(tempBase, { recursive: true, force: true }).catch(() => {});
    }

    console.log('✓ Test 7 passed: Server security, settings, open-folder, streaming full-pc scan & preview API');
    console.log('✓ Test 8 passed: Profile detection, 4M batch splitting & safe template export');

    // 13. SubQ Snap 1.3 System One Decisions integration + /api/snap-gate security + zero dependencies
    assert.equal(SNAP_MODEL, 'subq-snap-1.3');
    assert.equal(SNAP_API_URL, 'https://api.subq.ai/v1/systemone');
    assert.equal(LAUNCH_GATE_QUESTIONS.production_ready.type, 'noul');
    assert.equal(LAUNCH_GATE_QUESTIONS.recommended_action.type, 'choice');
    assert.equal(LAUNCH_GATE_QUESTIONS.security_risk.type, 'score');

    const snapPayload = buildSnapPayload({
      stateText: 'const key = "sk-' + 'liveSecretAbcdef12345678";'
    });
    assert.equal(snapPayload.model, 'subq-snap-1.3');
    assert.ok(!snapPayload.state.includes('liveSecretAbcdef12345678'), 'Snap state must redact secrets before leaving device');

    const hugeArabicText = 'مرحباً بكم في منصة التحليل البرمجي الذكي لاكتشاف الأخطاء. '.repeat(25_000);
    const boundedSnap = buildSnapPayload({ stateText: hugeArabicText });
    assert.ok(estimateBpeTokens(boundedSnap.state) < 384_000, 'Snap payload must enforce safe margin below 384K BPE tokens');

    const snapTel = computeSnapTelemetry({ input_tokens: 1_000_000, output_tokens: 0 }, 136);
    assert.equal(snapTel.costUsd, 0.04, 'Snap 1.3 pricing must compute $0.04 per 1M input tokens');
    assert.equal(snapTel.outputTokens, 0);
    assert.equal(snapTel.durationMs, 136);

    const parsedSnap = parseSnapAnswers({
      production_ready: { type: 'noul', noul: 0.05 },
      needs_deep_security_xray: { type: 'noul', noul: 0.94 },
      recommended_action: {
        type: 'choice',
        choice: 'fix_blockers',
        probabilities: { ship_now: 0.02, fix_blockers: 0.95, salvage_and_archive: 0.02, refactor_first: 0.01 },
        confidence: 0.93
      },
      security_risk: { type: 'score', score: 1.88, legend: {}, probabilities: {}, confidence: 0.91 },
      code_maturity: { type: 'score', score: 1.12, legend: {}, probabilities: {}, confidence: 0.78 }
    });
    assert.equal(parsedSnap.production_ready.value, false);
    assert.equal(parsedSnap.production_ready.probabilityPct, 5);
    assert.equal(parsedSnap.needs_deep_security_xray.value, true);
    assert.equal(parsedSnap.recommended_action.choice, 'fix_blockers');
    assert.equal(parsedSnap.recommended_action.confidencePct, 93);
    assert.equal(parsedSnap.security_risk.normalizedPct, 94);

    const csrfSnapRes = await fetch(`${baseUrl}/api/snap-gate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://evil.example' },
      body: JSON.stringify({ projectPaths: [demoDir] })
    });
    assert.equal(csrfSnapRes.status, 403, '/api/snap-gate must block cross-origin CSRF');

    const emptySnapRes = await fetch(`${baseUrl}/api/snap-gate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectPaths: [], subqApiKey: 'dummy-test-key' })
    });
    assert.equal(emptySnapRes.status, 400, '/api/snap-gate must reject empty project selection');

    const snapHtmlRes = await fetch(`${baseUrl}/`);
    assert.equal(snapHtmlRes.headers.get('cache-control'), 'no-cache', 'Static HTML must disable aggressive browser caching');
    const snapAppJsRes = await fetch(`${baseUrl}/app.js`);
    assert.equal(snapAppJsRes.headers.get('cache-control'), 'no-cache', 'Static JS must disable aggressive browser caching');

    const snapHtmlSrc = await fs.readFile(path.join(ROOT_DIR, 'public', 'index.html'), 'utf8');
    const snapAppSrc = await fs.readFile(path.join(ROOT_DIR, 'public', 'app.js'), 'utf8');
    const snapSavantSrc = await fs.readFile(path.join(ROOT_DIR, 'src', 'savant.js'), 'utf8');
    const snapServerSrc = await fs.readFile(path.join(ROOT_DIR, 'server.js'), 'utf8');
    const snapCssSrc = await fs.readFile(path.join(ROOT_DIR, 'public', 'styles.css'), 'utf8');
    for (const token of ['btnRunSnapGate', 'snapGateSection', 'snap.runBtn', 'kpiAlmostReady', 'btnExportAgentHandoff']) {
      assert.ok(snapHtmlSrc.includes(token), `public/index.html must include ${token}`);
    }
    for (const token of [
      'runSnapLaunchGate',
      'renderSnapGate',
      'snap-gate',
      'normalizeProjectStatus',
      'buildAgentHandoffMarkdown',
      'createInlineExportActions',
      'scannedAt',
      'xrayMatchesCurrentWorkspace',
      'resolveExportScope',
      'isValidFinding',
      'sanitizeExportSlug',
      "createInlineExportActions(isSingleXrayScope ? 'xray' : 'portfolio')",
      "createInlineExportActions('portfolio')",
      '() => runAllBatchesSequentially()',
      'preferXray',
      'getProjectCardTone',
      'getSnapCardTone',
      'findXrayForProject',
      'openSavedXrayRecord',
      'btn-card-xray-view',
      'SNAP_COLLAPSED_KEY',
      'BOARD_VIEW_KEY',
      'btnToggleSnapGate',
      'card-extra-details',
      'btn-card-open-folder',
      'btn-snap-open-folder',
      'btn-xray-open-folder',
      'getProjectDuplicateInfo',
      'isValidProjectDuplicateGroup',
      'dup-edge-ribbon',
      'orderWithDuplicatesAdjacent',
      'dup-inline-note'
    ]) {
      assert.ok(snapAppSrc.includes(token), `public/app.js must include ${token}`);
    }
    assert.ok(snapSavantSrc.includes('sanitizeAnalysisArrays'), 'src/savant.js must sanitize LLM arrays across analyses');
    assert.ok(snapServerSrc.includes("'no-cache'"), "server.js must set 'no-cache' on mutable static assets");
    assert.ok(snapServerSrc.includes("'latest-snap.json'") && snapServerSrc.includes('hasSnapGate'), 'server.js must persist Snap 1.3 results');
    assert.ok(snapServerSrc.includes('latest-xray-history.json') && snapServerSrc.includes('upsertXrayHistory'), 'server.js must persist per-project X-ray history');
    assert.ok(snapCssSrc.includes('grid-template-columns: repeat(6, minmax(0, 1fr))'), 'styles.css kpi-grid must match 6 KPI cards');
    for (const cls of [
      '.card-tone-ready',
      '.card-tone-amber',
      '.card-tone-danger',
      '.snap-card.card-tone-ready',
      'backdrop-filter: blur(12px)',
      '.cards-grid.compact-view',
      '.snap-gate-section.is-collapsed',
      '.dup-edge-ribbon',
      '.dup-edge-ribbon.is-primary',
      '.dup-inline-note',
      '.has-dup-ribbon',
      '.progress-fill.tone-ready'
    ]) {
      assert.ok(snapCssSrc.includes(cls), `styles.css must include ${cls}`);
    }
    for (const token of ['callSavantForJson', 'almost_ready', 'localizedFallbackStrings', 'SCOPE CAP', 'finishReason']) {
      assert.ok(snapSavantSrc.includes(token), `src/savant.js must include ${token}`);
    }
    assert.equal(
      buildSavantPayload({ messages: [], maxTokens: null }).max_tokens,
      undefined,
      'buildSavantPayload must omit max_tokens when maxTokens is null (per SubQ Savant docs)'
    );
    assert.ok(filePriority('functions/mcp.js') < filePriority('docs/readme.md'), 'functions/ must outrank docs/');
    assert.equal(filePriority('contexts/authcontext.tsx'), 3, 'contexts/ must carry core code priority 3');
    assert.ok(
      snapServerSrc.includes("reasoningEffort: body.reasoningEffort || 'low'"),
      'server.js /api/analyze/repo must default reasoningEffort to low to prevent empty thinking exhaustion'
    );
    assert.ok(
      snapServerSrc.includes("repoatlas-portfolio-${packed.contextHash.slice(0, 12)}-${crypto.randomBytes(4).toString('hex')}") &&
        snapServerSrc.includes("repoatlas-xray-${packed.contextHash.slice(0, 12)}-${crypto.randomBytes(4).toString('hex')}"),
      'server.js must generate a unique sessionId suffix per fresh scan to avoid stale SubQ cache-node hangs'
    );
    for (const loc of ['en.js', 'ar.js', 'fr.js', 'es.js']) {
      const locSrc = await fs.readFile(path.join(ROOT_DIR, 'public', 'i18n', 'locales', loc), 'utf8');
      assert.ok(
        locSrc.includes("'snap.runBtn'") &&
          locSrc.includes("'snap.action.ship_now'") &&
          locSrc.includes("'snap.action.salvage_and_archive'") &&
          locSrc.includes("'kpi.almostReady'") &&
          locSrc.includes("'status.almost_ready'") &&
          locSrc.includes("'export.agentHandoff'") &&
          locSrc.includes("'export.labelProject'") &&
          locSrc.includes("'export.labelPortfolio'") &&
          locSrc.includes("'err.title'") &&
          locSrc.includes("'err.server'") &&
          locSrc.includes("'card.rescanXray'") &&
          locSrc.includes("'card.viewXrayResult'") &&
          locSrc.includes("'card.viewXrayResultNoScore'") &&
          locSrc.includes("'snap.collapse'") &&
          locSrc.includes("'snap.expand'") &&
          locSrc.includes("'board.viewCompact'") &&
          locSrc.includes("'board.viewDetailed'") &&
          locSrc.includes("'card.dupRibbon'") &&
          locSrc.includes("'card.dupPrimaryRibbon'") &&
          locSrc.includes("'card.dupCopyRibbon'") &&
          locSrc.includes("'card.dupPrimaryNote'") &&
          locSrc.includes("'warn.parseFallback'"),
        `Locale ${loc} missing Snap 1.3 or 4-tier calibration/handoff keys`
      );
    }
    const pkgJson = JSON.parse(await fs.readFile(path.join(ROOT_DIR, 'package.json'), 'utf8'));
    assert.equal(Object.keys(pkgJson.dependencies || {}).length, 0, 'RepoAtlas must maintain zero external npm dependencies');

    // Static hygiene: zero undefined CSS custom properties & zero personal workspace references
    const definedCssVars = new Set([...snapCssSrc.matchAll(/(--[a-zA-Z0-9_-]+)\s*:/g)].map((m) => m[1]));
    const undefinedCssVars = [...snapCssSrc.matchAll(/var\(\s*(--[a-zA-Z0-9_-]+)/g)]
      .map((m) => m[1])
      .filter((v) => !definedCssVars.has(v));
    assert.deepEqual(undefinedCssVars, [], 'styles.css must not reference undefined CSS custom properties');

    const personalCheckFiles = [
      path.join(ROOT_DIR, 'src', 'discovery.js'),
      path.join(ROOT_DIR, 'src', 'savant.js'),
      path.join(ROOT_DIR, 'src', 'snap.js'),
      path.join(ROOT_DIR, 'src', 'packer.js'),
      path.join(ROOT_DIR, 'src', 'github.js'),
      path.join(ROOT_DIR, 'server.js'),
      path.join(ROOT_DIR, 'public', 'app.js'),
      path.join(ROOT_DIR, 'tests', 'verify.mjs')
    ];
    const personalLeaksRe = new RegExp(
      `\\b(?:${[
        'My' + 'pro',
        'Users[\\\\/]+' + '8',
        'mar' + 'abt',
        'native_' + 'prime',
        'nabra-' + 'video',
        'Guard ' + 'Kit',
        'launch' + 'pad\\.json',
        '\\bSC' + 'C\\b'
      ].join('|')})\\b`,
      'i'
    );
    for (const fp of personalCheckFiles) {
      const src = await fs.readFile(fp, 'utf8');
      assert.equal(personalLeaksRe.test(src), false, `Must contain zero personal workspace references: ${path.basename(fp)}`);
    }

    console.log('✓ Test 13 passed: SubQ Snap 1.3 System One integration, /api/snap-gate security, UI/i18n & zero dependencies');

    // 14. EGM Hardening: UNC/Symlinks, Expanded Redaction, Host Rebinding, SSE Truncation, i18n Parity, Batch Affinity & CLI
    // 14a. UNC path rejection (both \\ and //) across discovery, breakdown, packer, templates, and patch check
    const discUnc = await discoverLocalProjects(['\\\\attacker\\share', '//attacker/share']);
    assert.equal(discUnc.length, 0, 'discoverLocalProjects must ignore UNC paths');
    await assert.rejects(() => inspectProjectBreakdown('\\\\attacker\\share'), /UNC/i);
    await assert.rejects(() => inspectProjectBreakdown('//attacker/share'), /UNC/i);
    await assert.rejects(() => exportReusableTemplate({ name: 'x', sourcePath: '//attacker/share' }), /UNC/i);
    await assert.rejects(() => packProjects([{ name: 'unc', path: '//attacker/share' }]), /UNC/i);
    const uncPatchRes = await fetch(`${baseUrl}/api/patch/check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetPath: '//attacker/share',
        patch: 'diff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -1,1 +1,1 @@\n-a\n+b\n'
      })
    });
    assert.equal(uncPatchRes.status, 400, '/api/patch/check must reject forward-slash UNC paths');

    // 14b. Expanded secret redaction (userless DSN, Basic auth, AWS secret key, webhooks, sensitive filenames)
    const fakeAwsSecret = ['wJalrXUtnFEMI', 'K7MDENG', 'bPxRfiCYEXAMPLEKEY'].join('/');
    const fakeSlackHook = ['https://hooks.slack.com', 'services', 'T00000000', 'B00000000', 'X'.repeat(24)].join('/');
    const expSecInput = [
      'REDIS_URL=redis://:myTopSecretPass@cache.internal:6379/0',
      'Authorization: Basic QWxhZGRpbjpvcGVuIHNlc2FtZQ==',
      `AWS_SECRET_ACCESS_KEY=${fakeAwsSecret}`,
      `WEBHOOK=${fakeSlackHook}`
    ].join('\n');
    const expRedacted = redactSecrets(expSecInput);
    assert.ok(!expRedacted.cleaned.includes('myTopSecretPass'), 'Userless DSN password must be redacted');
    assert.ok(!expRedacted.cleaned.includes('QWxhZGRpbjpvcGVuIHNlc2FtZQ=='), 'Basic auth token must be redacted');
    assert.ok(!expRedacted.cleaned.includes(fakeAwsSecret), 'AWS secret key must be redacted');
    assert.ok(!expRedacted.cleaned.includes('services/T00000000'), 'Slack webhook must be redacted');
    for (const sf of ['serviceAccount.json', 'service_account_prod.json', 'id_ecdsa', 'kubeconfig', '.kube/config', '.docker/config.json', 'certs/tls.txt']) {
      assert.equal(isSensitiveFilename(sf, path.posix.basename(sf)), true, `Must treat ${sf} as sensitive`);
    }

    // 14c. Real DNS-rebinding Host header rejection via raw http.request
    const evilHostStatus = await new Promise((resolve, reject) => {
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port: addr.port,
          path: '/api/health',
          method: 'GET',
          headers: { Host: 'evil.example:4173' }
        },
        (r) => {
          r.resume();
          resolve(r.statusCode);
        }
      );
      req.on('error', reject);
      req.end();
    });
    assert.equal(evilHostStatus, 403, 'Forged Host header must be rejected with 403');

    // 14d. SSE premature truncation guard in callSavant (local mock server)
    const mockSseServer = http.createServer((req, res) => {
      req.resume();
      if (req.url === '/truncate') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write('data: {"choices":[{"delta":{"content":"{\\"partial\\":"}}]}\n\n');
        res.end(); // closed without [DONE] or finish_reason
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write('data: {"choices":[{"delta":{"content":"{\\"ok\\":true}"},"finish_reason":"stop"}],"usage":{"prompt_tokens":100,"completion_tokens":10}}\n\n');
      res.write('data: [DONE]\n\n');
      res.end();
    });
    await new Promise((resolve) => mockSseServer.listen(0, '127.0.0.1', resolve));
    const mockPort = mockSseServer.address().port;
    try {
      await assert.rejects(
        () =>
          callSavant({
            apiKey: 'subq_mock_key_123456',
            messages: [{ role: 'user', content: 'hi' }],
            endpointUrl: `http://127.0.0.1:${mockPort}/truncate`
          }),
        /ended prematurely/i
      );
      const okSse = await callSavant({
        apiKey: 'subq_mock_key_123456',
        messages: [{ role: 'user', content: 'hi' }],
        endpointUrl: `http://127.0.0.1:${mockPort}/ok`
      });
      assert.equal(okSse.content, '{"ok":true}');
      assert.equal(okSse.finishReason, 'stop');
    } finally {
      await new Promise((resolve) => mockSseServer.close(resolve));
    }

    // 14e. Strict i18n key parity & zero duplicate keys across all 4 locales
    const localeNames = ['en', 'ar', 'fr', 'es'];
    const localeKeySets = {};
    for (const code of localeNames) {
      const fp = path.join(ROOT_DIR, 'public', 'i18n', 'locales', `${code}.js`);
      const raw = await fs.readFile(fp, 'utf8');
      const keyMatches = [...raw.matchAll(/^\s*'([a-zA-Z0-9_.-]+)'\s*:/gm)].map((m) => m[1]);
      const seen = new Set();
      for (const k of keyMatches) {
        assert.equal(seen.has(k), false, `Locale ${code}.js has duplicate key: ${k}`);
        seen.add(k);
      }
      localeKeySets[code] = seen;
    }
    const baseKeys = Array.from(localeKeySets.en);
    for (const code of ['ar', 'fr', 'es']) {
      for (const k of baseKeys) {
        assert.equal(localeKeySets[code].has(k), true, `Locale ${code}.js missing key: ${k}`);
      }
      for (const k of localeKeySets[code]) {
        assert.equal(localeKeySets.en.has(k), true, `Locale ${code}.js has extra key not in en.js: ${k}`);
      }
    }

    // 14f. Quoted paths with spaces in validateUnifiedPatch
    const spacedPatch = [
      'diff --git "a/my dir/hello world.js" "b/my dir/hello world.js"',
      '--- "a/my dir/hello world.js"',
      '+++ "b/my dir/hello world.js"',
      '@@ -1,1 +1,1 @@',
      '-const a = 1;',
      '+const a = 2;'
    ].join('\n');
    assert.equal(validateUnifiedPatch(spacedPatch).valid, true, 'Quoted diff paths with spaces must validate');

    // 14g. Cross-layer affinity batching keeps pulse-web and pulse-api in the same batch
    const affinityPlan = planContextBatches(
      [
        { name: 'pulse-api', estimatedTokens: 1_500_000, projectType: 'backend' },
        { name: 'other-api', estimatedTokens: 1_500_000, projectType: 'backend' },
        { name: 'pulse-web', estimatedTokens: 1_500_000, projectType: 'web' },
        { name: 'other-web', estimatedTokens: 1_500_000, projectType: 'web' }
      ],
      { budgetTokens: 3_500_000 }
    );
    assert.equal(affinityPlan.batchCount, 2);
    const pulseBatch = affinityPlan.batches.find((b) => b.projects.some((p) => p.name === 'pulse-api'));
    assert.ok(pulseBatch.projects.some((p) => p.name === 'pulse-web'), 'pulse-api and pulse-web must group in same batch');

    // 14h. CLI discover --json subprocess smoke test & UI defaults check
    const cliOut = execFileSync(process.execPath, [path.join(ROOT_DIR, 'cli.js'), 'discover', demoDir, '--json'], {
      encoding: 'utf8'
    });
    const cliJson = JSON.parse(cliOut);
    assert.equal(cliJson.length, 5, 'CLI discover on demo-workspace must return 5 projects');

    const [uiHtmlRaw, appJsRaw] = await Promise.all([
      fs.readFile(path.join(ROOT_DIR, 'public', 'index.html'), 'utf8'),
      fs.readFile(path.join(ROOT_DIR, 'public', 'app.js'), 'utf8')
    ]);
    assert.ok(!/<input[^>]*id="chkAutoTriage"[^>]*checked/i.test(uiHtmlRaw), 'chkAutoTriage must NOT be checked by default');
    assert.ok(appJsRaw.includes('localProjects: state.localProjects'), 'GitHub discovery must send state.localProjects');
    assert.ok(appJsRaw.includes('/api/analyze/synthesize-batches'), 'Multi-batch run must support cross-batch synthesis');

    // 14i. Server /api/pack/plan endpoint smoke test
    const planRes = await fetch(`${baseUrl}/api/pack/plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        budgetTokens: 3_500_000,
        projects: [
          { name: 'p1', estimatedTokens: 2_000_000, projectType: 'web' },
          { name: 'p2', estimatedTokens: 2_000_000, projectType: 'backend' }
        ]
      })
    });
    assert.equal(planRes.status, 200);
    const planJson = await planRes.json();
    assert.equal(planJson.batchCount, 2);

    console.log('✓ Test 14 passed: EGM hardening (UNC/redaction/Host/SSE/i18n parity/spaced diff/affinity/CLI/pack plan)');

    // 15. Re-Audit verification: generatePatch (initial + repairFeedback), synthesizeBatches schema, spaced git apply --check, symlinks & timeout error
    const mockApiServer = http.createServer(async (req, res) => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const bodyStr = Buffer.concat(chunks).toString('utf8');
      if (req.url === '/slow') {
        await new Promise((r) => setTimeout(r, 400));
        if (!res.writableEnded) res.end();
        return;
      }
      if (req.url === '/synth') {
        const synthObj = {
          summary: 'Cross-batch synthesis complete.',
          portfolioScore: 84,
          crossRepoPatterns: [
            {
              type: 'integration_opportunity',
              title: 'Metrics endpoint mismatch',
              severity: 'high',
              involvedProjects: ['pulse-web', 'pulse-api'],
              fileRefs: ['src/client.js'],
              recommendation: 'Align /api/v1/metrics'
            }
          ],
          duplicateGroups: [
            {
              groupTitle: 'Billing core',
              canonicalProject: 'legacy-billing',
              canonicalReason: 'Complete HMAC verifier',
              copies: [
                { name: 'legacy-billing', path: 'D:/a', isGithubLinked: false, verdict: 'keep_primary', comparisonNote: 'Canonical', uniqueCodeToRescue: [] },
                { name: 'billing-old', path: 'D:/b', isGithubLinked: false, verdict: 'safe_to_delete', comparisonNote: 'Stale', uniqueCodeToRescue: [] }
              ]
            }
          ],
          findings: []
        };
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: JSON.stringify(synthObj) }, finish_reason: 'stop' }], usage: { prompt_tokens: 200, completion_tokens: 50 } })}\n\n`);
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }
      const isRepair = bodyStr.includes('PREVIOUS DRY-RUN ERROR');
      const patchJson = {
        title: isRepair ? 'Repaired Fix' : 'Initial Fix',
        summary: 'Updates constant',
        targetProject: 'demo-repo',
        filename: 'fix.patch',
        filesAffected: ['src/hello.js'],
        patch: 'diff --git a/src/hello.js b/src/hello.js\n--- a/src/hello.js\n+++ b/src/hello.js\n@@ -1,2 +1,2 @@\n const a = 1;\n-const b = 2;\n+const b = 3;\n',
        notes: []
      };
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: JSON.stringify(patchJson) }, finish_reason: 'stop' }], usage: { prompt_tokens: 150, completion_tokens: 40 } })}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
    });
    await new Promise((resolve) => mockApiServer.listen(0, '127.0.0.1', resolve));
    const mockApiPort = mockApiServer.address().port;
    try {
      const gp1 = await generatePatch({
        context: '<repository></repository>',
        sessionId: 'sess-gp-1',
        mode: 'fix',
        finding: { project: 'demo-repo', title: 'Bug', file: 'src/hello.js', line: 2 },
        targetProject: 'demo-repo',
        apiKey: 'subq_mock_key_123456',
        endpointUrl: `http://127.0.0.1:${mockApiPort}/patch`
      });
      assert.equal(gp1.patchValid, true, 'generatePatch initial pass must succeed');
      assert.equal(gp1.title, 'Initial Fix');

      const gp2 = await generatePatch({
        context: '<repository></repository>',
        sessionId: 'sess-gp-1',
        mode: 'fix',
        finding: { project: 'demo-repo', title: 'Bug', file: 'src/hello.js', line: 2 },
        targetProject: 'demo-repo',
        repairFeedback: 'error: patch failed: src/hello.js:2',
        apiKey: 'subq_mock_key_123456',
        endpointUrl: `http://127.0.0.1:${mockApiPort}/patch`
      });
      assert.equal(gp2.patchValid, true, 'generatePatch with repairFeedback must succeed without ReferenceError');
      assert.equal(gp2.title, 'Repaired Fix');

      const synthOut = await synthesizeBatches({
        batchDigests: [{ batchIndex: 1, projects: [] }, { batchIndex: 2, projects: [] }],
        apiKey: 'subq_mock_key_123456',
        endpointUrl: `http://127.0.0.1:${mockApiPort}/synth`
      });
      assert.equal(synthOut.synthesis.crossRepoPatterns[0].type, 'integration_opportunity');
      assert.deepEqual(synthOut.synthesis.crossRepoPatterns[0].involvedProjects, ['pulse-web', 'pulse-api']);
      assert.equal(synthOut.synthesis.duplicateGroups[0].groupTitle, 'Billing core');
      assert.equal(synthOut.synthesis.duplicateGroups[0].copies[0].verdict, 'keep_primary');

      await assert.rejects(
        () =>
          callSavant({
            apiKey: 'subq_mock_key_123456',
            messages: [{ role: 'user', content: 'hi' }],
            timeoutMs: 120,
            endpointUrl: `http://127.0.0.1:${mockApiPort}/slow`
          }),
        /timed out waiting for response/i
      );
    } finally {
      await new Promise((resolve) => mockApiServer.close(resolve));
    }

    // 15b. Real git apply --check against file path containing spaces
    const spacedSandbox = await fs.mkdtemp(path.join(os.tmpdir(), 'repoatlas-spaced-'));
    try {
      const spacedDir = path.join(spacedSandbox, 'my dir');
      await fs.mkdir(spacedDir, { recursive: true });
      await fs.writeFile(path.join(spacedDir, 'hello world.js'), 'const a = 1;\n', 'utf8');
      const spacedPatchPayload = [
        'diff --git "a/my dir/hello world.js" "b/my dir/hello world.js"',
        '--- "a/my dir/hello world.js"',
        '+++ "b/my dir/hello world.js"',
        '@@ -1,1 +1,1 @@',
        '-const a = 1;',
        '+const a = 2;'
      ].join('\n');
      const spacedCheckRes = await fetch(`${baseUrl}/api/patch/check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetPath: spacedSandbox, patch: spacedPatchPayload, filename: 'spaced.patch' })
      });
      assert.equal(spacedCheckRes.status, 200);
      assert.equal((await spacedCheckRes.json()).clean, true, 'git apply --check must pass on quoted paths with spaces');

      // 15c. Symlink root rejection (when OS permits symlink creation) + discoverFromAppRegistries resilience
      const realTarget = path.join(spacedSandbox, 'real-proj');
      const linkTarget = path.join(spacedSandbox, 'sym-proj');
      await fs.mkdir(realTarget, { recursive: true });
      await fs.writeFile(path.join(realTarget, 'package.json'), '{"name":"real-proj"}\n', 'utf8');
      let symlinkCreated = false;
      try {
        await fs.symlink(realTarget, linkTarget, process.platform === 'win32' ? 'junction' : 'dir');
        symlinkCreated = true;
      } catch {
        /* OS user lacks symlink privilege; skip symlink assertion cleanly */
      }
      if (symlinkCreated) {
        await assert.rejects(() => inspectLocalProject(linkTarget), /symlink/i);
        await assert.rejects(() => packProjects([{ name: 'sym', path: linkTarget }]), /symlink/i);
        await assert.rejects(() => exportReusableTemplate({ name: 'sym', sourcePath: linkTarget }), /symlink/i);
      }
      const regRes = await discoverFromAppRegistries();
      assert.ok(Array.isArray(regRes), 'discoverFromAppRegistries must stay resilient');
    } finally {
      await fs.rm(spacedSandbox, { recursive: true, force: true }).catch(() => {});
    }

    console.log('✓ Test 15 passed: Re-Audit fixes (generatePatch+repairFeedback, synthesizeBatches schema, spaced dry-run, symlinks & timeout)');

    // 16. Logic & Usability Audit regressions (sanitization, AbortError, fenced repair, wrapper budget, session flags, CLI flags, UI guards)
    const malformed = sanitizeAnalysisArrays({
      projects: { invalid: true },
      findings: 'none',
      reusableSystems: [
        { name: 'auth-core', files: 'src/a.js', dependencies: null, envVars: ['AUTH_SECRET', 123, ' '] }
      ],
      crossRepoPatterns: [
        { title: 'Shared flaw', involvedProjects: 'bad-type', projects: ['a', null, 'b'], fileRefs: { x: 1 } }
      ],
      duplicateGroups: [
        {
          groupTitle: 'Dup',
          copies: [
            { name: 'proj-a', path: '/tmp/proj-a', uniqueCodeToRescue: 'not-an-array' },
            { name: 'proj-b', path: '/tmp/proj-b', uniqueCodeToRescue: ['keep me', null, 42] }
          ]
        }
      ],
      shipChecklist: 'not-array',
      graph: { nodes: 'bad', edges: 123 }
    });
    assert.deepEqual(malformed.projects, [], 'Non-array truthy projects must coerce to []');
    assert.deepEqual(malformed.findings, [], 'Non-array truthy findings must coerce to []');
    assert.deepEqual(malformed.shipChecklist, [], 'Non-array truthy shipChecklist must coerce to []');
    assert.deepEqual(malformed.reusableSystems[0].files, []);
    assert.deepEqual(malformed.reusableSystems[0].dependencies, []);
    assert.deepEqual(malformed.reusableSystems[0].envVars, ['AUTH_SECRET']);
    assert.deepEqual(malformed.crossRepoPatterns[0].involvedProjects, []);
    assert.deepEqual(malformed.crossRepoPatterns[0].projects, ['a', 'b']);
    assert.deepEqual(malformed.duplicateGroups[0].copies[0].uniqueCodeToRescue, []);
    assert.deepEqual(malformed.duplicateGroups[0].copies[1].uniqueCodeToRescue, ['keep me']);
    assert.deepEqual(malformed.graph, { nodes: [], edges: [] });

    const projMalformed = sanitizeAnalysisArrays({
      projects: [
        {
          name: 'app-1',
          blockers: 'stray-string',
          nextSteps: [' step 1 ', 99, null],
          realFeatures: {},
          mockOrMissing: false,
          salvageableAssets: ['util.js']
        }
      ]
    });
    assert.deepEqual(projMalformed.projects[0].blockers, []);
    assert.deepEqual(projMalformed.projects[0].nextSteps, ['step 1']);
    assert.deepEqual(projMalformed.projects[0].realFeatures, []);
    assert.deepEqual(projMalformed.projects[0].mockOrMissing, []);
    assert.deepEqual(projMalformed.projects[0].salvageableAssets, ['util.js']);

    const preAborted = new AbortController();
    preAborted.abort();
    await assert.rejects(
      () =>
        callSavant({
          apiKey: 'subq_mock_key_123456',
          messages: [{ role: 'user', content: 'hi' }],
          signal: preAborted.signal
        }),
      (err) => err?.name === 'AbortError'
    );

    const fencedRepaired = extractJson('```json\n{"findings":[{"severity":"low"=="info"?"info":"info","title":"t"}]}\n```');
    assert.equal(fencedRepaired?.findings?.[0]?.severity, 'info', 'extractJson must repair malformed fenced JSON blocks');

    const tightPack = await packProjects([projects[0]], { mode: 'single', maxTokens: 5000 });
    assert.ok(tightPack.estimatedTokens > 0 && tightPack.estimatedTokens <= 5500, 'Wrapper-aware packProjects budget stays bounded');

    const latestFlagsRes = await fetch(`${baseUrl}/api/reports/latest`);
    const latestFlags = await latestFlagsRes.json();
    assert.equal(typeof latestFlags.portfolioSessionActive, 'boolean');
    assert.equal(typeof latestFlags.xraySessionActive, 'boolean');

    // Settings runtime key preservation when toggling persistToEnv
    const memKeyRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subqApiKey: 'subq_mem_test_123456', persistToEnv: false })
    });
    assert.equal((await memKeyRes.json()).hasSubqKey, true);
    await fetch(`${baseUrl}/api/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clearSubqKey: true, persistToEnv: false })
    });

    // CLI flag validation checks
    const cliVer = execFileSync(process.execPath, [path.join(ROOT_DIR, 'cli.js'), '--version'], { encoding: 'utf8' });
    assert.match(cliVer.trim(), /^repo-atlas v\d+\.\d+\.\d+/);
    const cliHelp = execFileSync(process.execPath, [path.join(ROOT_DIR, 'cli.js'), 'discover', '--help'], { encoding: 'utf8' });
    assert.ok(cliHelp.includes('Usage:'), 'Subcommand --help must print usage cleanly');
    for (const badArgs of [['--bogus-flag'], ['--port'], ['discover', '--port', 'abc']]) {
      let exitOk = false;
      try {
        execFileSync(process.execPath, [path.join(ROOT_DIR, 'cli.js'), ...badArgs], { stdio: 'pipe' });
        exitOk = true;
      } catch {
        exitOk = false;
      }
      assert.equal(exitOk, false, `CLI must reject invalid args: ${badArgs.join(' ')}`);
    }

    const [finalCssRaw, finalHtmlRaw, finalAppRaw] = await Promise.all([
      fs.readFile(path.join(ROOT_DIR, 'public', 'styles.css'), 'utf8'),
      fs.readFile(path.join(ROOT_DIR, 'public', 'index.html'), 'utf8'),
      fs.readFile(path.join(ROOT_DIR, 'public', 'app.js'), 'utf8')
    ]);
    assert.ok(finalAppRaw.includes('setBackgroundInert'), 'app.js must isolate background via inert while modal open');
    assert.ok(finalAppRaw.includes('xrayScopeKind'), 'app.js must track xrayScopeKind separately from single-repo X-ray');
    assert.ok(finalAppRaw.includes('portfolioTelemetry'), 'app.js must keep portfolio and xray telemetry separate');
    assert.ok(/\.main-tabs\s*\{[^}]*flex-wrap:\s*wrap/i.test(finalCssRaw), '.main-tabs must wrap cleanly on desktop');
    assert.ok(/\.snap-cards-grid\s*\{[^}]*minmax\(min\(100%,\s*270px\)/i.test(finalCssRaw), '.snap-cards-grid must clamp min width');
    assert.equal((finalCssRaw.match(/\.modal-wide\s*\{/g) || []).length, 1, 'Duplicate .modal-wide rule must be removed');
    assert.ok(finalHtmlRaw.includes('id="demoModeBanner"'), 'index.html must include demoModeBanner');

    console.log('✓ Test 16 passed: Logic & Usability audit regressions verified');

    // Test 17: Contextual ? Help System + Quick-Start Guide parity & wiring
    assert.ok(finalHtmlRaw.includes('id="btnOpenHelpGuide"'), 'index.html must include header guide button');
    assert.ok(finalHtmlRaw.includes('id="helpGuideModal"'), 'index.html must include helpGuideModal');
    assert.ok(finalHtmlRaw.includes('id="quickStartBanner"'), 'index.html must include quickStartBanner');
    assert.ok(finalHtmlRaw.includes('id="helpPopover"'), 'index.html must include floating helpPopover');
    assert.ok(finalAppRaw.includes('openHelpPopover'), 'app.js must implement openHelpPopover');
    assert.ok(finalAppRaw.includes('openHelpGuide'), 'app.js must implement openHelpGuide');
    assert.ok(finalAppRaw.includes('GUIDE_DISMISSED_KEY'), 'app.js must persist quick-start dismissal');
    const [enRaw17, arRaw17] = await Promise.all([
      fs.readFile(path.join(ROOT_DIR, 'public', 'i18n', 'locales', 'en.js'), 'utf8'),
      fs.readFile(path.join(ROOT_DIR, 'public', 'i18n', 'locales', 'ar.js'), 'utf8')
    ]);
    const helpIds17 = [...finalHtmlRaw.matchAll(/\bdata-help="([^"]+)"/g)].map((m) => m[1]);
    assert.ok(helpIds17.length >= 20, `Expected at least 20 contextual ? help triggers, got ${helpIds17.length}`);
    for (const hid of helpIds17) {
      assert.ok(enRaw17.includes(`'help.${hid}.title'`), `en.js missing help.${hid}.title`);
      assert.ok(enRaw17.includes(`'help.${hid}.body'`), `en.js missing help.${hid}.body`);
      assert.ok(arRaw17.includes(`'help.${hid}.title'`), `ar.js missing help.${hid}.title`);
      assert.ok(arRaw17.includes(`'help.${hid}.body'`), `ar.js missing help.${hid}.body`);
    }
    assert.ok(
      !/<button\b[^>]*>(?:(?!<\/button>)[\s\S])*<button\b[^>]*class="help-tip"/i.test(finalHtmlRaw),
      'Contextual .help-tip triggers must never be nested inside another <button>'
    );
    assert.ok(
      finalHtmlRaw.includes('id="pickerStep1Pill"') && finalHtmlRaw.includes('id="ghSetupStep1Pill"'),
      'index.html must expose dynamic stepper pills without hardcoded done class in preview mode'
    );
    assert.ok(
      !/id="pickerStep1Pill"[^>]*class="stage-pill done"|class="stage-pill done"[^>]*id="pickerStep1Pill"/i.test(finalHtmlRaw),
      'pickerStep1Pill must not hardcode class="stage-pill done"'
    );
    assert.ok(
      finalAppRaw.includes('gate.step1Preview') && finalAppRaw.includes('mode.activeDemoGithub'),
      'app.js must distinguish preview mode from verified SubQ API key across Local and GitHub stages'
    );
    assert.equal(
      arRaw17.replace(/^.*err\.clipboardFailed.*$/gm, '').includes('الحافظة'),
      false,
      'ar.js must not confuse portfolio with clipboard (الحافظة)'
    );
    assert.equal(
      /help\.loadDemo\.body[\s\S]{0,200}redacted secrets/i.test(enRaw17),
      false,
      'help.loadDemo.body must not claim bundled demo-workspace contains redacted secrets'
    );

    console.log(`✓ Test 17 passed: Contextual ? help (${helpIds17.length} triggers) & quick-start guide verified`);

    // Test 18: Offline unit checks for benchmarks/bm25.mjs & benchmarks/scorer.mjs
    const { buildBm25Index, evaluateBm25RetrievalCoverage } = await import('../benchmarks/bm25.mjs');
    const { scoreFindings } = await import('../benchmarks/scorer.mjs');
    const { GROUND_TRUTH_FAULTS, NEGATIVE_CONTROLS } = await import('../benchmarks/ground-truth.mjs');

    const demoBenchProjects = [
      { name: 'pulse-api', path: path.join(ROOT_DIR, 'demo-workspace', 'pulse-api') },
      { name: 'pulse-web', path: path.join(ROOT_DIR, 'demo-workspace', 'pulse-web') }
    ];
    const demoIdx = await buildBm25Index(demoBenchProjects, { chunkLines: 40, strideLines: 30 });
    assert.ok(demoIdx.totalDocs >= 4, 'BM25 index must chunk demo-workspace files');

    const bm25SelfCheck = evaluateBm25RetrievalCoverage(demoIdx, GROUND_TRUTH_FAULTS.slice(0, 2), { topK: 5 });
    assert.equal(bm25SelfCheck.totalFaults, 2);

    const benchSandbox = await fs.mkdtemp(path.join(os.tmpdir(), 'repoatlas-bench-unit-'));
    try {
      const apiDir = path.join(benchSandbox, 'orbit-api', 'src', 'routes');
      const webDir = path.join(benchSandbox, 'orbit-web', 'src');
      await fs.mkdir(apiDir, { recursive: true });
      await fs.mkdir(webDir, { recursive: true });
      await fs.writeFile(path.join(apiDir, 'telemetry.js'), "export const R = '/api/v1/telemetry/summary';\n", 'utf8');
      await fs.writeFile(path.join(webDir, 'telemetryClient.js'), "export const U = '/api/v2/telemetry/summary';\n", 'utf8');

      const repoMap = new Map([
        ['orbit-api', path.join(benchSandbox, 'orbit-api')],
        ['orbit-web', path.join(benchSandbox, 'orbit-web')]
      ]);
      const scoreUnit = await scoreFindings({
        findings: [
          {
            id: 'U-1',
            title: 'Telemetry endpoint version mismatch (/api/v2/telemetry/summary vs /api/v1/telemetry/summary)',
            involvedProjects: ['orbit-web', 'orbit-api'],
            evidence: [
              { repo: 'orbit-web', file: 'src/telemetryClient.js', line: 1, quote: '/api/v2/telemetry/summary' },
              { repo: 'orbit-api', file: 'src/routes/telemetry.js', line: 1, quote: '/api/v1/telemetry/summary' }
            ]
          }
        ],
        controlVerdicts: [{ id: 'CTRL-01', status: 'safe', reason: 'matched' }],
        faults: [GROUND_TRUTH_FAULTS[0]],
        controls: NEGATIVE_CONTROLS,
        repoPathMap: repoMap
      });
      assert.equal(scoreUnit.detectedCount, 1);
      assert.equal(scoreUnit.falsePositives, 0);
      assert.equal(scoreUnit.citationAudit.verifiedExactCount, 2);
      assert.equal(scoreUnit.citationAudit.citationExactRatePct, 100);
    } finally {
      await fs.rm(benchSandbox, { recursive: true, force: true }).catch(() => {});
    }
    console.log('✓ Test 18 passed: Benchmark BM25 index & mechanical scorer verified offline');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(srvSandbox, { recursive: true, force: true }).catch(() => {});
  }

  console.log('\nAll RepoAtlas verification tests passed!');
}

runTests().catch((err) => {
  console.error('Verification failed:', err);
  process.exit(1);
});
