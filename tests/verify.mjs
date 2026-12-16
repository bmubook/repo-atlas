import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { ROOT_DIR } from '../src/env.js';
import { discoverLocalProjects, detectProjectDuplicates, inspectProjectBreakdown } from '../src/discovery.js';
import { reconcileWithLocal, parseGithubRepoInput, estimateGithubRepoTokens } from '../src/github.js';
import { packProjects, redactSecrets, planContextBatches, estimateBpeTokens } from '../src/packer.js';
import { buildSavantPayload, SAVANT_MODEL, extractJson } from '../src/savant.js';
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
      await fs.writeFile(path.join(noisyProj, 'package.json'), '{"name":"hybrid"}', 'utf8');
      await fs.writeFile(path.join(noisyProj, 'src', 'core.js'), 'export const core = 1;\n', 'utf8');
      await fs.writeFile(path.join(noisyProj, 'archive_old', 'legacy.js'), 'export const old = 2;\n', 'utf8');
      await fs.writeFile(path.join(noisyProj, 'src', 'app.bundle.min.js'), 'x'.repeat(120_000), 'utf8');
      await fs.writeFile(path.join(noisyProj, '.agents', 'tools', 'atopile-venv', 'big.py'), 'y'.repeat(120_000), 'utf8');
      await fs.writeFile(path.join(noisyProj, '.claude', 'worktrees', 'wt1', 'wt.js'), 'z'.repeat(120_000), 'utf8');
      await fs.writeFile(path.join(noisyProj, 'custom-venv', 'lib', 'dep.py'), 'w'.repeat(120_000), 'utf8');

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
      assert.ok(!bd.folders.some((f) => f.name === '.agents' || f.name === '.claude' || f.name === 'custom-venv'));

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
          customRoot: 'C:\\demo'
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
    } finally {
      await fs.rm(tempBase, { recursive: true, force: true }).catch(() => {});
    }

    console.log('✓ Test 7 passed: Server security, settings, open-folder, streaming full-pc scan & preview API');
    console.log('✓ Test 8 passed: Profile detection, 4M batch splitting & safe template export');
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
