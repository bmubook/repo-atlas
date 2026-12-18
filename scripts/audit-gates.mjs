import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function runAuditGates() {
  // 1. JS syntax check across all backend, CLI, and frontend ES modules
  const srcFiles = (await fs.readdir(path.join(ROOT_DIR, 'src')))
    .filter((f) => f.endsWith('.js'))
    .map((f) => path.join(ROOT_DIR, 'src', f));
  const localeFiles = (await fs.readdir(path.join(ROOT_DIR, 'public', 'i18n', 'locales')))
    .filter((f) => f.endsWith('.js'))
    .map((f) => path.join(ROOT_DIR, 'public', 'i18n', 'locales', f));
  const benchDir = path.join(ROOT_DIR, 'benchmarks');
  const benchFiles = (await fs.readdir(benchDir).catch(() => []))
    .filter((f) => f.endsWith('.mjs'))
    .map((f) => path.join(benchDir, f));
  const jsTargets = [
    path.join(ROOT_DIR, 'server.js'),
    path.join(ROOT_DIR, 'cli.js'),
    path.join(ROOT_DIR, 'public', 'app.js'),
    path.join(ROOT_DIR, 'public', 'i18n', 'index.js'),
    path.join(ROOT_DIR, 'docs', 'app.js'),
    path.join(ROOT_DIR, 'docs', 'demo-bundle.js'),
    ...srcFiles,
    ...localeFiles,
    ...benchFiles
  ];
  for (const fp of jsTargets) {
    execFileSync(process.execPath, ['--check', fp], { stdio: 'pipe' });
  }
  console.log(`✓ Gate 1: Syntax verified across ${jsTargets.length} JS modules`);

  // 2. Locale key parity + static t('...') & data-i18n coverage
  const locales = ['en', 'ar', 'fr', 'es'];
  const keySets = {};
  for (const code of locales) {
    const raw = await fs.readFile(path.join(ROOT_DIR, 'public', 'i18n', 'locales', `${code}.js`), 'utf8');
    const keys = [...raw.matchAll(/^\s*'([a-zA-Z0-9_.-]+)'\s*:/gm)].map((m) => m[1]);
    const seen = new Set();
    for (const k of keys) {
      assert.equal(seen.has(k), false, `Duplicate i18n key in ${code}.js: ${k}`);
      seen.add(k);
    }
    keySets[code] = seen;
  }
  const enKeys = keySets.en;
  for (const code of ['ar', 'fr', 'es']) {
    for (const k of enKeys) assert.ok(keySets[code].has(k), `${code}.js missing key: ${k}`);
    for (const k of keySets[code]) assert.ok(enKeys.has(k), `${code}.js has extra key: ${k}`);
  }

  const [htmlRaw, appRaw, cssRaw, pkgRaw, gitignoreRaw] = await Promise.all([
    fs.readFile(path.join(ROOT_DIR, 'public', 'index.html'), 'utf8'),
    fs.readFile(path.join(ROOT_DIR, 'public', 'app.js'), 'utf8'),
    fs.readFile(path.join(ROOT_DIR, 'public', 'styles.css'), 'utf8'),
    fs.readFile(path.join(ROOT_DIR, 'package.json'), 'utf8'),
    fs.readFile(path.join(ROOT_DIR, '.gitignore'), 'utf8')
  ]);

  const htmlI18nMatches = [...htmlRaw.matchAll(/\bdata-i18n(?:-[a-z-]+)?="([^"]+)"/g)].map((m) => m[1]);
  for (const k of htmlI18nMatches) {
    assert.ok(enKeys.has(k), `public/index.html references missing i18n key: ${k}`);
  }
  const appI18nMatches = [...appRaw.matchAll(/\b(?:t|showErrorKey)\(\s*'([a-zA-Z0-9_.-]+)'/g)].map((m) => m[1]);
  for (const k of appI18nMatches) {
    if (k.endsWith('.')) {
      assert.ok(
        [...enKeys].some((ek) => ek.startsWith(k)),
        `public/app.js references missing i18n prefix: ${k}`
      );
      continue;
    }
    assert.ok(enKeys.has(k), `public/app.js references missing i18n key: ${k}`);
  }
  const helpIds = [...htmlRaw.matchAll(/\bdata-help="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(helpIds.length >= 15, `Expected at least 15 contextual help triggers (found ${helpIds.length})`);
  for (const id of helpIds) {
    assert.ok(enKeys.has(`help.${id}.title`), `Missing help title i18n key: help.${id}.title`);
    assert.ok(enKeys.has(`help.${id}.body`), `Missing help body i18n key: help.${id}.body`);
  }
  console.log(`✓ Gate 2: i18n parity verified (${enKeys.size} keys across 4 locales + ${helpIds.length} help triggers)`);

  // 3. Static $('id') DOM wiring verification
  const htmlIds = new Set([...htmlRaw.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  const dynamicAppIds = new Set([
    ...[...appRaw.matchAll(/\bid=["'`]([a-zA-Z0-9_-]+)["'`]/g)].map((m) => m[1]),
    ...[...appRaw.matchAll(/\.id\s*=\s*['"]([a-zA-Z0-9_-]+)['"]/g)].map((m) => m[1])
  ]);
  const dollarIds = [...appRaw.matchAll(/\$\(\s*'([a-zA-Z0-9_-]+)'\s*\)/g)].map((m) => m[1]);
  for (const id of new Set(dollarIds)) {
    assert.ok(htmlIds.has(id) || dynamicAppIds.has(id), `public/app.js calls $('${id}') missing from index.html/dynamic IDs`);
  }
  console.log(`✓ Gate 3: DOM ID integrity verified (${new Set(dollarIds).size} static $('id') lookups)`);

  // 4. CSS & Accessibility regression guards
  assert.ok(/\.main-tabs\s*\{[^}]*flex-wrap:\s*wrap/i.test(cssRaw), '.main-tabs must wrap on desktop without clipping tabs');
  assert.ok(/\.snap-cards-grid\s*\{[^}]*minmax\(min\(100%,\s*270px\),\s*1fr\)/i.test(cssRaw), '.snap-cards-grid must clamp min column width');
  const modalWideCount = (cssRaw.match(/\.modal-wide\s*\{/g) || []).length;
  assert.equal(modalWideCount, 1, `.modal-wide must be defined exactly once (found ${modalWideCount})`);
  assert.ok(!/id="triageBanner"[^>]*aria-live/i.test(htmlRaw), '#triageBanner must not carry container-wide aria-live');
  assert.ok(!/id="snapGateSection"[^>]*aria-live/i.test(htmlRaw), '#snapGateSection must not carry container-wide aria-live');
  assert.ok(/\.help-popover\s*\{[^}]*max-width:\s*min\(/i.test(cssRaw), '.help-popover must clamp width with min() for mobile safety');
  assert.ok(!/<button\b[^>]*>(?:(?!<\/button>)[\s\S])*<button\b[^>]*class="help-tip"/i.test(htmlRaw), 'No .help-tip button may be nested inside another <button>');
  console.log('✓ Gate 4: Responsive CSS & ARIA container guards verified');

  // 5. Zero external dependencies & repository hygiene
  const pkg = JSON.parse(pkgRaw);
  assert.equal(Object.keys(pkg.dependencies || {}).length, 0, 'dependencies must remain empty (zero external deps)');
  assert.equal(Object.keys(pkg.devDependencies || {}).length, 0, 'devDependencies must remain empty');
  for (const ignored of ['.env', 'reports/', '.repoatlas-cache/']) {
    assert.ok(gitignoreRaw.includes(ignored), `.gitignore must exclude ${ignored}`);
  }
  try {
    const tracked = execFileSync('git', ['ls-files'], { cwd: ROOT_DIR, encoding: 'utf8' })
      .split(/\r?\n/)
      .filter(Boolean);
    for (const f of tracked) {
      assert.ok(!/^(?:\.env(?:\..+)?|reports\/|\.repoatlas-cache\/|node_modules\/)/i.test(f) || f === '.env.example', `Sensitive/runtime path must not be tracked in git: ${f}`);
    }
  } catch {
    /* allow running outside git checkout */
  }
  console.log('✓ Gate 5: Zero-dependency & repository hygiene verified');
  console.log('\nAll RepoAtlas audit gates passed!');
}

runAuditGates().catch((err) => {
  console.error('Audit gate failed:', err);
  process.exit(1);
});
