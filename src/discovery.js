import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { ROOT_DIR } from './env.js';

const execFileAsync = promisify(execFile);

export const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  'out',
  'coverage',
  '__pycache__',
  '.venv',
  'venv',
  'target',
  '.dart_tool',
  'vendor',
  '.vs',
  '.repoatlas-cache',
  'chrome-profile',
  '.cache',
  '.turbo',
  '.parcel-cache',
  'worktrees',
  '.agents',
  'site-packages',
  '.expo',
  '.vercel',
  '.netlify',
  '.svelte-kit',
  '.nuxt',
  '.output',
  '.astro',
  '.gradle',
  'pods',
  '.pub-cache',
  '.symlinks',
  'ephemeral',
  'storybook-static',
  'playwright-report',
  'test-results',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  'htmlcov',
  'bower_components',
  'installers',
  'temp_backup_env',
  'backup_env',
  'tmp',
  '.tmp',
  '.react-router',
  '_old',
  '_old_scratch',
  'backup',
  'backups',
  '_backup',
  '_archive',
  '.wrangler',
  '.open-next',
  '.supabase',
  '.nx',
  '.angular',
  '.vite',
  '.swc',
  '.idea',
  '.terraform',
  '.serverless',
  'cdk.out',
  'bin',
  'obj',
  'testresults',
  'exported-templates',
  '.nyc_output',
  'lcov-report'
]);

const FULL_SCAN_SKIP_DIRS = new Set([
  ...IGNORED_DIRS,
  'windows',
  'program files',
  'program files (x86)',
  'programdata',
  '$recycle.bin',
  'system volume information',
  'appdata',
  'recovery',
  'perflogs',
  'msocache',
  'intel',
  'amd',
  'nvidia',
  'onedrivetemp',
  'all users',
  'default',
  'public',
  'site-packages',
  'anaconda3',
  'miniconda3',
  '.nuget',
  '.cargo',
  '.rustup',
  '.gradle',
  '.m2',
  '.npm',
  '.yarn',
  '.pnpm-store',
  'windowsapps',
  'temp',
  'tmp',
  'cache',
  'caches',
  'library',
  'applications',
  'movies',
  'music',
  'pictures',
  'videos',
  'snap',
  'flatpak',
  'proc',
  'sys',
  'dev',
  'run',
  'usr',
  'var',
  'etc',
  'bin',
  'sbin',
  'lib',
  'lib64',
  'boot',
  'system',
  'private',
  'cores',
  'network'
]);

const PROJECT_MANIFESTS = new Set([
  'package.json',
  'pyproject.toml',
  'requirements.txt',
  'pubspec.yaml',
  'go.mod',
  'cargo.toml',
  'pom.xml',
  'build.gradle',
  'composer.json',
  'cmakelists.txt',
  'docker-compose.yml',
  'docker-compose.yaml'
]);

const NON_PROJECT_DIR_NAMES = new Set([
  'chrome-profile',
  'node_modules',
  '.git',
  '.repoatlas-cache',
  'tmp',
  'temp'
]);

const SOURCE_CODE_EXTS = new Set([
  '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx',
  '.py', '.dart', '.cs', '.go', '.rs', '.java', '.kt', '.php', '.rb', '.html', '.svelte', '.vue'
]);

const CODE_SIGNATURE_EXTS = new Set([
  '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx',
  '.py', '.dart', '.cs', '.go', '.rs', '.java', '.kt', '.swift', '.php', '.rb', '.vue', '.svelte', '.sql'
]);

const CONFIG_CODE_RE = /(?:^|\/)(?:(?:vite|vitest|jest|eslint|prettier|tailwind|postcss|babel|webpack|rollup|next|nuxt|svelte|astro|metro|playwright|cypress|drizzle|prisma|knex|tsup|esbuild)\.config\.[a-z]+|(?:vite-env|next-env|env)\.d\.ts)$/i;

const GENERIC_CODE_RELPATHS = new Set([
  'index.js', 'index.ts', 'main.js', 'main.ts', 'main.py', 'app.js', 'app.ts', 'app.py', 'server.js', 'server.ts',
  'src/index.js', 'src/index.ts', 'src/index.jsx', 'src/index.tsx',
  'src/main.js', 'src/main.ts', 'src/main.jsx', 'src/main.tsx',
  'src/app.js', 'src/app.ts', 'src/app.jsx', 'src/app.tsx',
  'src/i18n.js', 'src/i18n.ts', 'src/utils.js', 'src/utils.ts', 'src/lib/utils.ts', 'src/lib/utils.js',
  'app/layout.js', 'app/layout.ts', 'app/layout.jsx', 'app/layout.tsx',
  'app/page.js', 'app/page.ts', 'app/page.jsx', 'app/page.tsx',
  'app/_layout.tsx', 'app/_layout.js', 'app/index.tsx', 'app/index.js',
  'lib/main.dart', 'manage.py', 'wsgi.py', 'asgi.py', 'conftest.py'
]);

export function isSignatureCodeFile(relPath) {
  if (!relPath || typeof relPath !== 'string') return false;
  const rel = relPath.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
  if (!rel) return false;
  const segments = rel.split('/');
  if (segments.some((s) => s.startsWith('.'))) return false;
  if (segments.length > 1 && ['skills', 'rules', 'hooks'].includes(segments[0])) return false;
  const base = path.posix.basename(rel);
  if (!base || base.startsWith('.')) return false;
  const ext = path.posix.extname(base);
  if (!CODE_SIGNATURE_EXTS.has(ext)) return false;
  if (CONFIG_CODE_RE.test(rel)) return false;
  if (GENERIC_CODE_RELPATHS.has(rel)) return false;
  return true;
}

const TEXT_EXTENSIONS = new Set([
  ...SOURCE_CODE_EXTS,
  '.css', '.scss',
  '.json', '.yaml', '.yml', '.toml', '.xml', '.md', '.txt',
  '.sql', '.sh', '.ps1', '.bat', '.cmd', '.cursorrules', '.windsurfrules'
]);

const SKIP_TOKEN_LOCK_FILES = new Set([
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lock',
  'bun.lockb',
  'poetry.lock',
  'cargo.lock',
  'pubspec.lock',
  'composer.lock',
  'uv.lock',
  'go.sum',
  'gemfile.lock',
  'pipfile.lock',
  'podfile.lock',
  'deno.lock',
  'flake.lock',
  'packages.lock.json',
  'npm-shrinkwrap.json'
]);

function isExcludedEnvForTokens(lowerName) {
  if (lowerName === '.env.example' || lowerName === '.env.sample' || lowerName === '.env.template') return false;
  return lowerName === '.env' || lowerName.startsWith('.env.');
}

async function readSmallText(filePath, maxBytes = 32_768) {
  try {
    const st = await fs.stat(filePath);
    if (!st.isFile() || st.size === 0) return '';
    const fh = await fs.open(filePath, 'r');
    try {
      const len = Math.min(st.size, maxBytes);
      const buf = Buffer.allocUnsafe(len);
      const { bytesRead } = await fh.read(buf, 0, len, 0);
      return buf.toString('utf8', 0, bytesRead);
    } finally {
      await fh.close();
    }
  } catch {
    return '';
  }
}

function cleanShortDescription(raw) {
  if (!raw || typeof raw !== 'string') return '';
  const cleaned = raw
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/^[#>*`-\s]+/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || cleaned.length < 4) return '';
  return cleaned.length > 160 ? `${cleaned.slice(0, 157).trimEnd()}…` : cleaned;
}

function extractReadmeSummary(readmeText) {
  if (!readmeText) return '';
  const lines = readmeText.split(/\r?\n/);
  for (const line of lines) {
    const t = line.trim();
    if (!t || t.startsWith('#') || t.startsWith('![') || t.startsWith('[![') || t.startsWith('<') || t.startsWith('```') || /^[-=*_]{3,}$/.test(t)) {
      continue;
    }
    const clean = cleanShortDescription(t);
    if (clean && clean.length >= 12) return clean;
  }
  return '';
}

async function detectProjectProfile(projectDir, topNames, topLower, foundExtensions, hasSlnOrCsproj, hasMcpConfig) {
  const pkgRaw = topLower.has('package.json') ? await readSmallText(path.join(projectDir, 'package.json')) : '';
  const pubRaw = topLower.has('pubspec.yaml') ? await readSmallText(path.join(projectDir, 'pubspec.yaml')) : '';
  const pyRaw = topLower.has('pyproject.toml') ? await readSmallText(path.join(projectDir, 'pyproject.toml')) : '';
  const reqRaw = topLower.has('requirements.txt') ? await readSmallText(path.join(projectDir, 'requirements.txt')) : '';
  const metaRaw = topLower.has('metadata.json') ? await readSmallText(path.join(projectDir, 'metadata.json'), 16_384) : '';
  const extManifestRaw = topLower.has('manifest.json') ? await readSmallText(path.join(projectDir, 'manifest.json'), 16_384) : '';
  const envExRaw = topLower.has('.env.example') ? await readSmallText(path.join(projectDir, '.env.example'), 16_384) : '';

  const readmeName = Array.from(topNames).find((n) => /^readme(?:\.(?:md|txt))?$/i.test(n));
  const readmeRaw = readmeName ? await readSmallText(path.join(projectDir, readmeName), 4096) : '';

  let pkgJson = null;
  if (pkgRaw) {
    try { pkgJson = JSON.parse(pkgRaw); } catch { /* ignore */ }
  }
  let metaJson = null;
  if (metaRaw) {
    try { metaJson = JSON.parse(metaRaw); } catch { /* ignore */ }
  }
  let extManifest = null;
  if (extManifestRaw) {
    try { extManifest = JSON.parse(extManifestRaw); } catch { /* ignore */ }
  }

  const deps = { ...(pkgJson?.dependencies || {}), ...(pkgJson?.devDependencies || {}) };
  const hasDep = (name) => Boolean(deps[name]);
  const combinedSignals = [pkgRaw, pubRaw, pyRaw, reqRaw, envExRaw, metaRaw].join('\n');
  const combinedLower = combinedSignals.toLowerCase();

  const hasAndroidIos = topLower.has('android') && topLower.has('ios');
  const hasSupabaseFunctions = await pathExists(path.join(projectDir, 'supabase', 'functions'));
  const hasGhWorkflows = await pathExists(path.join(projectDir, '.github', 'workflows'));

  const platforms = new Set();
  const isReactNative = hasDep('react-native') || hasDep('expo');
  const isExpo = hasDep('expo');
  const isFlutter = Boolean(pubRaw && /\bflutter\s*:/i.test(pubRaw));
  const isCapacitor = hasDep('@capacitor/core') || hasDep('@ionic/react') || hasDep('@ionic/angular');

  if (isReactNative) platforms.add('React Native');
  if (isExpo) platforms.add('Expo');
  if (isFlutter) platforms.add('Flutter');
  if (topLower.has('android') || isReactNative || isFlutter || isCapacitor) platforms.add('Android');
  if (topLower.has('ios') || isReactNative || isFlutter || isCapacitor) platforms.add('iOS');

  const isDesktop =
    hasDep('electron') ||
    hasDep('@tauri-apps/api') ||
    hasDep('@tauri-apps/cli') ||
    topLower.has('src-tauri') ||
    /\b(pyqt5|pyqt6|pyside6|tkinter|customtkinter)\b/i.test(combinedLower);

  const isExtension = Boolean(extManifest && extManifest.manifest_version !== undefined);
  const isAiAgent =
    hasDep('@modelcontextprotocol/sdk') ||
    hasMcpConfig ||
    /\b(mcp-server|fastmcp|langchain|crewai|autogen)\b/i.test(combinedLower);

  const isWeb =
    !isReactNative &&
    (hasDep('next') ||
      hasDep('vite') ||
      hasDep('react') ||
      hasDep('react-dom') ||
      hasDep('vue') ||
      hasDep('svelte') ||
      hasDep('astro') ||
      hasDep('nuxt') ||
      hasDep('@angular/core') ||
      topLower.has('index.html') ||
      topLower.has('next.config.js') ||
      topLower.has('next.config.mjs'));

  const isBackend =
    hasDep('express') ||
    hasDep('fastify') ||
    hasDep('hono') ||
    hasDep('@nestjs/core') ||
    /\b(fastapi|django|flask)\b/i.test(combinedLower) ||
    topLower.has('go.mod') ||
    topLower.has('wrangler.toml') ||
    topLower.has('wrangler.json') ||
    topLower.has('wrangler.jsonc') ||
    hasSupabaseFunctions;

  const isCli = Boolean(pkgJson?.bin || /\b(commander|yargs|cac)\b/.test(pkgRaw));

  if (isWeb) platforms.add('Web');
  if (isDesktop || (hasSlnOrCsproj && !isWeb && !isBackend)) platforms.add('Desktop');
  if (isBackend) platforms.add('API / Backend');
  if (topLower.has('wrangler.toml') || topLower.has('wrangler.json') || topLower.has('wrangler.jsonc')) {
    platforms.add('Cloudflare Worker');
  }
  if (isExtension) platforms.add('Browser Extension');
  if (isAiAgent) platforms.add('MCP / AI Agent');
  if (isCli) platforms.add('CLI');

  let projectType = 'library';
  if (isReactNative || isExpo || isFlutter || isCapacitor || hasAndroidIos) projectType = 'mobile';
  else if (isDesktop) projectType = 'desktop';
  else if (isExtension) projectType = 'extension';
  else if (isAiAgent && !isWeb) projectType = 'ai_agent';
  else if (isWeb) projectType = 'web';
  else if (isBackend) projectType = 'backend';
  else if (isCli) projectType = 'cli';
  else if (isAiAgent) projectType = 'ai_agent';
  else if (hasSlnOrCsproj) projectType = 'desktop';

  const online = new Set();
  if (topLower.has('wrangler.toml') || topLower.has('wrangler.json') || topLower.has('wrangler.jsonc') || combinedLower.includes('@cloudflare/')) {
    online.add('Cloudflare');
  }
  if (topLower.has('vercel.json') || topNames.has('.vercel') || combinedLower.includes('@vercel/')) online.add('Vercel');
  if (topLower.has('netlify.toml') || topNames.has('.netlify')) online.add('Netlify');
  if (topLower.has('firebase.json') || topLower.has('.firebaserc') || hasDep('firebase') || hasDep('firebase-admin') || /\bfirebase/i.test(combinedLower)) {
    online.add('Firebase');
  }
  if (topLower.has('cloudbuild.yaml') || topLower.has('app.yaml') || topLower.has('.gcloudignore') || combinedLower.includes('@google-cloud/')) {
    online.add('Google Cloud');
  }
  if (topLower.has('serverless.yml') || topLower.has('amplify.yml') || combinedLower.includes('@aws-sdk/') || hasDep('aws-sdk')) {
    online.add('AWS');
  }
  if (topLower.has('railway.json') || topLower.has('railway.toml')) online.add('Railway');
  if (topLower.has('render.yaml')) online.add('Render');
  if (topLower.has('fly.toml')) online.add('Fly.io');
  if (topLower.has('dockerfile') || topLower.has('docker-compose.yml') || topLower.has('docker-compose.yaml')) {
    online.add('Docker');
  }
  if (hasGhWorkflows) online.add('GitHub Actions');

  if (topNames.has('supabase') || combinedLower.includes('@supabase/') || combinedLower.includes('supabase_url')) {
    online.add('Supabase');
  }
  if (combinedLower.includes('@neondatabase/') || combinedLower.includes('neon_')) online.add('Neon');
  if (hasDep('prisma') || hasDep('@prisma/client') || topLower.has('prisma')) online.add('Prisma');
  if (hasDep('drizzle-orm') || topLower.has('drizzle.config.ts') || topLower.has('drizzle.config.js')) online.add('Drizzle');
  if (hasDep('mongodb') || hasDep('mongoose') || combinedLower.includes('mongodb_uri')) online.add('MongoDB');
  if (hasDep('redis') || hasDep('ioredis') || combinedLower.includes('upstash')) online.add('Redis');

  if (
    hasDep('@google/generative-ai') ||
    hasDep('@google/genai') ||
    combinedLower.includes('gemini_api_key') ||
    Array.isArray(metaJson?.requestFramePermissions)
  ) {
    online.add('Google AI Studio / Gemini');
  }
  if (hasDep('openai') || combinedLower.includes('openai_api_key')) online.add('OpenAI');
  if (hasDep('@anthropic-ai/sdk') || combinedLower.includes('anthropic_api_key')) online.add('Anthropic');
  if (combinedLower.includes('subq_api_key') || combinedLower.includes('subq-savant')) online.add('SubQ Savant');
  if (combinedLower.includes('nabrah.ai.studio') || combinedLower.includes('nabra_')) online.add('Nabra');
  if (hasDep('elevenlabs') || hasDep('@elevenlabs/elevenlabs-js') || combinedLower.includes('elevenlabs')) online.add('ElevenLabs');
  if (hasDep('@deepgram/sdk') || combinedLower.includes('deepgram')) online.add('Deepgram');
  if (hasDep('livekit-client') || hasDep('livekit-server-sdk') || combinedLower.includes('livekit')) online.add('LiveKit');
  if (topNames.has('__create') || combinedLower.includes('@create-xyz')) online.add('Create.xyz');
  if (topLower.has('.replit')) online.add('Replit');
  if (hasDep('lovable-tagger') || combinedLower.includes('lovable')) online.add('Lovable');
  if (hasDep('stripe') || hasDep('@stripe/stripe-js') || combinedLower.includes('stripe_secret')) online.add('Stripe');
  if (combinedLower.includes('moyasar')) online.add('Moyasar');
  if (combinedLower.includes('tap-payments') || combinedLower.includes('tap_secret')) online.add('Tap');
  if (combinedLower.includes('@clerk/') || combinedLower.includes('clerk_secret')) online.add('Clerk');
  if (hasDep('resend') || combinedLower.includes('resend_api_key')) online.add('Resend');

  const pyDescMatch = pyRaw.match(/^\s*description\s*=\s*['"]([^'"]+)['"]/m);
  const pubDescMatch = pubRaw.match(/^\s*description\s*:\s*['"]?(.+?)['"]?\s*$/m);
  const localDescription =
    cleanShortDescription(pkgJson?.description) ||
    cleanShortDescription(metaJson?.description) ||
    cleanShortDescription(pyDescMatch?.[1]) ||
    cleanShortDescription(pubDescMatch?.[1]) ||
    extractReadmeSummary(readmeRaw) ||
    '';

  return {
    projectType,
    targetPlatforms: Array.from(platforms),
    onlineServices: Array.from(online),
    localDescription
  };
}

async function pathExists(target) {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

async function isDirectory(target) {
  try {
    const stat = await fs.stat(target);
    return stat.isDirectory();
  } catch {
    return false;
  }
}

export function normalizeLocalPath(dirPath) {
  if (!dirPath || typeof dirPath !== 'string') return '';
  const resolved = path.resolve(dirPath);
  if (process.platform === 'win32' && /^[a-z]:/.test(resolved)) {
    return `${resolved[0].toUpperCase()}${resolved.slice(1)}`;
  }
  return resolved;
}

export function localPathKey(dirPath) {
  const norm = normalizeLocalPath(dirPath);
  return process.platform === 'win32' ? norm.toLowerCase() : norm;
}

function normKey(dirPath) {
  return localPathKey(dirPath);
}

function safeChildEnv(extra = {}) {
  const env = { ...process.env, ...extra };
  delete env.SUBQ_API_KEY;
  delete env.GITHUB_TOKEN;
  delete env.GH_TOKEN;
  return env;
}

export function isUncPath(p) {
  if (typeof p !== 'string') return false;
  const trimmed = p.trim();
  return /^\\\\/.test(trimmed) || /^\/\//.test(trimmed);
}

async function isNonSymlinkDirectory(dirPath) {
  try {
    const lst = await fs.lstat(dirPath);
    return !lst.isSymbolicLink() && lst.isDirectory();
  } catch {
    return false;
  }
}

async function runGitAsync(cwd, args) {
  try {
    const parent = path.dirname(cwd);
    const ceiling = parent && parent !== cwd ? parent : undefined;
    const { stdout } = await execFileAsync(
      'git',
      ['-c', 'core.fsmonitor=false', '-c', 'core.pager=cat', ...args],
      {
        cwd,
        timeout: 3000,
        encoding: 'utf8',
        windowsHide: true,
        env: safeChildEnv(ceiling ? { GIT_CEILING_DIRECTORIES: ceiling } : {})
      }
    );
    return String(stdout || '').trim();
  } catch {
    return '';
  }
}

export function extractGithubSlug(remoteUrl) {
  if (!remoteUrl) return null;
  const cleaned = remoteUrl.trim().replace(/\/+$/, '').replace(/\.git$/i, '');
  const sshMatch = cleaned.match(/git@github\.com:([^/]+\/[^/]+)$/i);
  if (sshMatch) return sshMatch[1];
  const httpsMatch = cleaned.match(/github\.com(?:[:/]\d+)?\/([^/]+\/[^/]+)$/i);
  if (httpsMatch) return httpsMatch[1];
  return null;
}

function redactUrlCredentials(urlText) {
  if (!urlText) return null;
  return String(urlText).replace(/([a-z][a-z0-9+.-]*:\/\/)[^/@\s]+@/i, '$1');
}

async function detectGitInfo(projectDir) {
  const isGitInside = (await runGitAsync(projectDir, ['rev-parse', '--is-inside-work-tree'])) === 'true';
  if (!isGitInside) {
    return {
      isGit: false,
      isGithubLinked: false,
      branch: null,
      remoteUrl: null,
      githubSlug: null,
      dirtyCount: 0,
      lastCommitDate: null,
      lastCommitMsg: null,
      commitCount: 0
    };
  }

  const [branchRaw, rawRemoteUrl, statusOut, lastCommitDateRaw, lastCommitMsgRaw, commitCountRaw] =
    await Promise.all([
      runGitAsync(projectDir, ['rev-parse', '--abbrev-ref', 'HEAD']),
      runGitAsync(projectDir, ['config', '--get', 'remote.origin.url']),
      runGitAsync(projectDir, ['status', '--porcelain']),
      runGitAsync(projectDir, ['log', '-1', '--format=%cI']),
      runGitAsync(projectDir, ['log', '-1', '--format=%s']),
      runGitAsync(projectDir, ['rev-list', '--count', 'HEAD'])
    ]);

  const branch = branchRaw || null;
  const remoteUrl = redactUrlCredentials(rawRemoteUrl || null);
  const githubSlug = extractGithubSlug(remoteUrl);
  const dirtyCount = statusOut ? statusOut.split(/\r?\n/).filter(Boolean).length : 0;
  const lastCommitDate = lastCommitDateRaw || null;
  const lastCommitMsg = lastCommitMsgRaw || null;
  const commitCount = Number.parseInt(commitCountRaw, 10) || 0;

  return {
    isGit: true,
    isGithubLinked: Boolean(githubSlug),
    branch,
    remoteUrl,
    githubSlug,
    dirtyCount,
    lastCommitDate,
    lastCommitMsg,
    commitCount
  };
}

export function isIgnoredDirName(name) {
  const lower = String(name || '').toLowerCase();
  return (
    IGNORED_DIRS.has(name) ||
    IGNORED_DIRS.has(lower) ||
    lower.endsWith('.egg-info') ||
    /(?:^|[-_.])venv$/i.test(lower) ||
    /^_old(?:[-_].*)?$/i.test(lower) ||
    /^(?:.*[-_])?backup(?:s)?$/i.test(lower)
  );
}

export function hasIgnoredPathSegment(fullPath) {
  if (!fullPath || typeof fullPath !== 'string') return false;
  const parts = fullPath.replace(/\\/g, '/').split('/').filter(Boolean);
  for (const seg of parts) {
    const low = seg.toLowerCase();
    if (
      low === 'worktrees' ||
      low === 'node_modules' ||
      low === 'temp_backup_env' ||
      low === 'backup_env' ||
      low === '_old_scratch' ||
      low === '_old' ||
      isIgnoredDirName(seg)
    ) {
      return true;
    }
  }
  return false;
}

export async function isGitLinkedWorktree(dirPath) {
  try {
    const gitPath = path.join(dirPath, '.git');
    const st = await fs.lstat(gitPath);
    if (!st.isFile()) return false;
    const raw = await fs.readFile(gitPath, 'utf8');
    return /^gitdir:\s*.+?[/\\]\.git[/\\]worktrees[/\\]/i.test(raw.trim());
  } catch {
    return false;
  }
}

export function pruneNestedChildProjects(projects = []) {
  const valid = projects.filter((p) => p && p.path);
  if (valid.length <= 1) return valid;
  const depthOf = (p) => normalizeLocalPath(p.path).replace(/\\/g, '/').split('/').filter(Boolean).length;
  const sorted = [...valid].sort((a, b) => depthOf(a) - depthOf(b) || a.path.localeCompare(b.path));
  const kept = [];
  for (const cand of sorted) {
    const candPath = normalizeLocalPath(cand.path);
    const isNested = kept.some((parent) => {
      const parentPath = normalizeLocalPath(parent.path);
      if (localPathKey(parentPath) === localPathKey(candPath)) return true;
      const rel = path.relative(parentPath, candPath);
      return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
    });
    if (!isNested) kept.push(cand);
  }
  return kept.sort((a, b) => a.name.localeCompare(b.name));
}

export function isGeneratedNoiseFile(lowerName) {
  return (
    lowerName.endsWith('.min.js') ||
    lowerName.endsWith('.min.css') ||
    lowerName.endsWith('.bundle.js') ||
    lowerName.endsWith('.chunk.js') ||
    lowerName.endsWith('.map')
  );
}

async function detectPackageName(projectDir, topLower) {
  if (topLower.has('package.json')) {
    const raw = await fs.readFile(path.join(projectDir, 'package.json'), 'utf8').catch(() => '');
    try {
      const parsed = JSON.parse(raw);
      if (parsed?.name && typeof parsed.name === 'string') return parsed.name.trim();
    } catch {
      // ignore
    }
  }
  if (topLower.has('pubspec.yaml')) {
    const raw = await fs.readFile(path.join(projectDir, 'pubspec.yaml'), 'utf8').catch(() => '');
    const m = raw.match(/^\s*name\s*:\s*['"]?([A-Za-z0-9_.-]+)/m);
    if (m) return m[1].trim();
  }
  if (topLower.has('pyproject.toml')) {
    const raw = await fs.readFile(path.join(projectDir, 'pyproject.toml'), 'utf8').catch(() => '');
    const m = raw.match(/^\s*name\s*=\s*['"]([A-Za-z0-9_.-]+)['"]/m);
    if (m) return m[1].trim();
  }
  return '';
}

async function collectQuickSignals(projectDir, maxWalkFiles = 2500) {
  const topEntries = await fs.readdir(projectDir, { withFileTypes: true }).catch(() => []);
  const topNames = new Set(topEntries.map((e) => e.name));
  const topLower = new Set(topEntries.map((e) => e.name.toLowerCase()));

  let fileCount = 0;
  let totalChars = 0;
  let todoCount = 0;
  let todoScanned = 0;
  let hasTests = false;
  let hasReadme = false;
  let lastModifiedMs = 0;
  let hasSlnOrCsproj = false;
  let hasMcpConfig = false;
  const foundExtensions = new Set();
  const signatureSet = new Set();

  for (const entry of topEntries) {
    const lower = entry.name.toLowerCase();
    if (lower.startsWith('readme')) hasReadme = true;
    if (lower.endsWith('.sln') || lower.endsWith('.csproj')) hasSlnOrCsproj = true;
    if (lower === 'mcp.json' || lower === '.mcp.json' || lower === 'mcp_config.json') {
      hasMcpConfig = true;
    }
    if (lower === 'tests' || lower === 'test' || lower === '__tests__') hasTests = true;
  }

  const queue = [projectDir];
  let rawWalked = 0;
  const maxRawWalk = Math.max(maxWalkFiles * 4, 4000);
  while (queue.length > 0 && fileCount < maxWalkFiles && rawWalked < maxRawWalk) {
    const current = queue.shift();
    const entries = await fs.readdir(current, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (fileCount >= maxWalkFiles || rawWalked >= maxRawWalk) break;
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (isIgnoredDirName(entry.name)) continue;
        const lowerDir = entry.name.toLowerCase();
        if (lowerDir === 'test' || lowerDir === 'tests' || lowerDir === '__tests__') {
          hasTests = true;
        }
        queue.push(fullPath);
      } else if (entry.isFile()) {
        rawWalked += 1;
        const lowerName = entry.name.toLowerCase();
        const ext = path.extname(lowerName);
        if (lowerName.includes('.test.') || lowerName.includes('.spec.') || lowerName.startsWith('test_')) {
          hasTests = true;
        }
        if (ext) foundExtensions.add(ext);
        if (lowerName === 'mcp.json' || lowerName === '.mcp.json' || lowerName === 'mcp_config.json') {
          hasMcpConfig = true;
        }

        if (
          SKIP_TOKEN_LOCK_FILES.has(lowerName) ||
          isExcludedEnvForTokens(lowerName) ||
          isGeneratedNoiseFile(lowerName) ||
          !(TEXT_EXTENSIONS.has(ext) || lowerName === 'dockerfile' || lowerName === 'claude.md' || lowerName === 'agents.md')
        ) {
          continue;
        }

        const st = await fs.stat(fullPath).catch(() => null);
        if (!st) continue;
        if (st.size <= 350_000) {
          fileCount += 1;
          if (st.mtimeMs > lastModifiedMs) lastModifiedMs = st.mtimeMs;
          totalChars += st.size;
          if (signatureSet.size < 80) {
            const rel = path.relative(projectDir, fullPath).replace(/\\/g, '/').toLowerCase();
            if (rel.split('/').length <= 4 && isSignatureCodeFile(rel)) {
              signatureSet.add(rel);
            }
          }
          if (st.size <= 64_000 && todoScanned < 120) {
            todoScanned += 1;
            const sample = await fs.readFile(fullPath, 'utf8').catch(() => '');
            const matches = sample.match(/\b(TODO|FIXME|XXX|HACK)\b/g);
            if (matches) todoCount += matches.length;
          }
        }
      }
    }
  }

  // Detect AI Tools & IDEs (avoid false positive on demo-workspace sitting inside scratch)
  const aiTools = [];
  const agScratch = normalizeLocalPath(path.join(os.homedir(), '.gemini', 'antigravity', 'scratch'));
  const demoRoot = normalizeLocalPath(path.join(ROOT_DIR, 'demo-workspace'));
  const resolvedProj = normalizeLocalPath(projectDir);
  const inDemo =
    normKey(resolvedProj).startsWith(normKey(demoRoot) + path.sep) || normKey(resolvedProj) === normKey(demoRoot);
  const inAgScratch = !inDemo && normKey(resolvedProj).startsWith(normKey(agScratch) + path.sep);

  if (inAgScratch || topLower.has('.gemini') || topLower.has('.agent') || topLower.has('.agents')) {
    aiTools.push('Antigravity');
  }
  if (topLower.has('claude.md') || topLower.has('.claude')) {
    aiTools.push('Claude Code');
  }
  if (topLower.has('.cursor') || topLower.has('.cursorrules') || topLower.has('.cursorignore')) {
    aiTools.push('Cursor');
  }
  if (topLower.has('.opencode') || topLower.has('opencode.json') || topLower.has('agents.md')) {
    aiTools.push('OpenCode');
  }
  if (topLower.has('.vscode')) {
    aiTools.push('VS Code');
  }
  if (hasSlnOrCsproj || topLower.has('.vs')) {
    aiTools.push('Visual Studio');
  }
  if (await pathExists(path.join(projectDir, '.github', 'copilot-instructions.md'))) {
    aiTools.push('Copilot');
  }
  if (topLower.has('.windsurfrules') || topLower.has('.windsurf')) {
    aiTools.push('Windsurf');
  }
  if (hasMcpConfig) {
    aiTools.push('MCP');
  }

  // Detect Tech Stack
  const techStack = new Set();
  if (topLower.has('package.json')) {
    techStack.add('Node/JS');
    const pkgRaw = await fs.readFile(path.join(projectDir, 'package.json'), 'utf8').catch(() => '');
    if (pkgRaw.includes('"next"') || topLower.has('next.config.js') || topLower.has('next.config.mjs')) {
      techStack.add('Next.js');
    }
    if (pkgRaw.includes('"react"')) techStack.add('React');
    if (pkgRaw.includes('"typescript"') || foundExtensions.has('.ts') || foundExtensions.has('.tsx')) {
      techStack.add('TypeScript');
    }
    if (pkgRaw.includes('supabase')) techStack.add('Supabase');
    if (pkgRaw.includes('firebase')) techStack.add('Firebase');
  }
  if (topLower.has('pyproject.toml') || topLower.has('requirements.txt') || foundExtensions.has('.py')) {
    techStack.add('Python');
  }
  if (topLower.has('pubspec.yaml') || foundExtensions.has('.dart')) {
    techStack.add('Flutter/Dart');
  }
  if (topLower.has('go.mod') || foundExtensions.has('.go')) techStack.add('Go');
  if (topLower.has('cargo.toml') || foundExtensions.has('.rs')) techStack.add('Rust');
  if (topLower.has('dockerfile') || topLower.has('docker-compose.yml') || topLower.has('docker-compose.yaml')) {
    techStack.add('Docker');
  }
  if (hasSlnOrCsproj || foundExtensions.has('.cs')) techStack.add('.NET');
  if (topLower.has('firebase.json')) techStack.add('Firebase');
  if (topNames.has('supabase')) techStack.add('Supabase');

  const [packageName, profile] = await Promise.all([
    detectPackageName(projectDir, topLower),
    detectProjectProfile(projectDir, topNames, topLower, foundExtensions, hasSlnOrCsproj, hasMcpConfig)
  ]);

  return {
    aiTools,
    techStack: Array.from(techStack),
    fileCount,
    estimatedTokens: Math.max(1, Math.round(totalChars / 2.7)),
    hasReadme,
    hasTests,
    todoCount,
    lastModified: lastModifiedMs ? new Date(lastModifiedMs).toISOString() : null,
    packageName,
    topEntries: topEntries.slice(0, 14).map((e) => (e.isDirectory() ? `${e.name}/` : e.name)),
    signatureFiles: Array.from(signatureSet),
    ...profile
  };
}

async function inspectDirClassification(dirPath) {
  const entries = await fs.readdir(dirPath, { withFileTypes: true }).catch(() => []);
  let hasGit = false;
  let hasManifest = false;
  let hasAiRule = false;
  let hasReadme = false;
  let codeFileCount = 0;
  let hasIndexHtml = false;

  for (const e of entries) {
    const lower = e.name.toLowerCase();
    if (lower === '.git') hasGit = true;
    else if (
      PROJECT_MANIFESTS.has(lower) ||
      lower.endsWith('.sln') ||
      lower.endsWith('.csproj')
    ) {
      hasManifest = true;
    } else if (
      lower === 'claude.md' ||
      lower === 'agents.md' ||
      lower === '.cursorrules' ||
      lower === '.windsurfrules' ||
      lower === '.opencode' ||
      lower === '.gemini'
    ) {
      hasAiRule = true;
    } else if (lower === 'readme.md' || lower === '.vscode') {
      hasReadme = true;
    } else if (lower === 'index.html') {
      hasIndexHtml = true;
    }

    if (e.isFile()) {
      const ext = path.extname(lower);
      if (SOURCE_CODE_EXTS.has(ext)) codeFileCount += 1;
    }
  }

  if (hasGit || hasManifest || hasIndexHtml || (hasAiRule && codeFileCount >= 1) || (hasReadme && codeFileCount >= 2)) {
    return { kind: 'confirmed', stopDescend: hasGit || hasManifest || hasIndexHtml };
  }
  if (codeFileCount >= 2) return { kind: 'possible', stopDescend: false };
  return { kind: null, stopDescend: false };
}

async function classifyDirEntries(dirPath) {
  return (await inspectDirClassification(dirPath)).kind;
}

async function looksLikeProjectDir(dirPath) {
  const kind = await classifyDirEntries(dirPath);
  return kind === 'confirmed';
}

function newestIsoDate(a, b) {
  const ta = a ? Date.parse(a) : 0;
  const tb = b ? Date.parse(b) : 0;
  if (!ta && !tb) return null;
  return new Date(Math.max(ta || 0, tb || 0)).toISOString();
}

export async function inspectLocalProject(
  projectDir,
  sourceLabel = 'local',
  { extraAiTools = [], confidence = 'confirmed', maxWalkFiles = 2500, skipGit = false } = {}
) {
  if (isUncPath(projectDir)) {
    throw new Error('Network UNC paths are not supported for local inspection.');
  }
  const resolved = normalizeLocalPath(projectDir);
  if (!(await isNonSymlinkDirectory(resolved))) {
    throw new Error('Target project path must be an existing non-symlink directory.');
  }
  const defaultGit = {
    isGit: false,
    isGithubLinked: false,
    branch: null,
    remoteUrl: null,
    githubSlug: null,
    dirtyCount: 0,
    lastCommitDate: null,
    lastCommitMsg: null,
    commitCount: 0
  };
  const [gitInfo, signals] = await Promise.all([
    skipGit ? Promise.resolve(defaultGit) : detectGitInfo(resolved),
    collectQuickSignals(resolved, maxWalkFiles)
  ]);

  const mergedTools = Array.from(new Set([...(signals.aiTools || []), ...extraAiTools]));
  const latestActivityDate = newestIsoDate(gitInfo.lastCommitDate, signals.lastModified);
  const bindingMode =
    (signals.onlineServices || []).length > 0
      ? 'cloud_linked'
      : gitInfo.isGithubLinked
      ? 'github_only'
      : 'local_only';

  return {
    id: `local:${resolved}`,
    name: path.basename(resolved),
    path: resolved,
    drive: path.parse(resolved).root || '',
    source: sourceLabel,
    confidence,
    latestActivityDate,
    bindingMode,
    ...gitInfo,
    ...signals,
    aiTools: mergedTools
  };
}

async function inspectPossibleFolderFast(dirPath) {
  const resolved = path.resolve(dirPath);
  const entries = await fs.readdir(resolved, { withFileTypes: true }).catch(() => []);
  let fileCount = 0;
  let totalChars = 0;
  let lastModifiedMs = 0;
  const signatureFiles = [];

  for (const e of entries) {
    if (!e.isFile()) continue;
    const ext = path.extname(e.name).toLowerCase();
    if (!TEXT_EXTENSIONS.has(ext)) continue;
    const st = await fs.stat(path.join(resolved, e.name)).catch(() => null);
    if (!st) continue;
    fileCount += 1;
    totalChars += Math.min(st.size, 350_000);
    if (st.mtimeMs > lastModifiedMs) lastModifiedMs = st.mtimeMs;
    if (signatureFiles.length < 40 && isSignatureCodeFile(e.name.toLowerCase())) {
      signatureFiles.push(e.name.toLowerCase());
    }
  }

  const lastModified = lastModifiedMs ? new Date(lastModifiedMs).toISOString() : null;
  return {
    id: `local:${resolved}`,
    name: path.basename(resolved),
    path: resolved,
    drive: path.parse(resolved).root || '',
    source: 'pc-scan',
    confidence: 'possible',
    latestActivityDate: lastModified,
    bindingMode: 'local_only',
    projectType: 'library',
    targetPlatforms: [],
    onlineServices: [],
    localDescription: '',
    isGit: false,
    isGithubLinked: false,
    branch: null,
    remoteUrl: null,
    githubSlug: null,
    dirtyCount: 0,
    lastCommitDate: null,
    lastCommitMsg: null,
    commitCount: 0,
    aiTools: [],
    techStack: [],
    fileCount,
    estimatedTokens: Math.max(1, Math.round(totalChars / 4)),
    hasReadme: false,
    hasTests: false,
    todoCount: 0,
    lastModified,
    packageName: '',
    signatureFiles
  };
}

function spawnDetachedSafe(cmd, args) {
  return new Promise((resolve, reject) => {
    try {
      const child = spawn(cmd, args, {
        detached: true,
        stdio: 'ignore',
        env: safeChildEnv(),
        windowsHide: true
      });
      let settled = false;
      child.once('error', (err) => {
        if (!settled) {
          settled = true;
          reject(err);
        }
      });
      child.once('spawn', () => {
        if (!settled) {
          settled = true;
          child.unref();
          resolve(true);
        }
      });
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * Open a project folder directly in the native OS file manager.
 */
export async function openFolderInExplorer(dirPath) {
  if (!dirPath || typeof dirPath !== 'string') {
    throw new Error('Folder path is required.');
  }
  if (isUncPath(dirPath)) {
    throw new Error('Network UNC paths cannot be opened in Explorer.');
  }
  const resolved = path.resolve(dirPath);
  if (!(await isDirectory(resolved))) {
    throw new Error(`Folder does not exist: ${resolved}`);
  }

  if (process.platform === 'win32') {
    await spawnDetachedSafe('explorer.exe', [resolved]);
  } else if (process.platform === 'darwin') {
    await spawnDetachedSafe('open', [resolved]);
  } else {
    const candidates = [
      ['xdg-open', [resolved]],
      ['gio', ['open', resolved]],
      ['wslview', [resolved]]
    ];
    let opened = false;
    let lastErr = null;
    for (const [cmd, args] of candidates) {
      try {
        await spawnDetachedSafe(cmd, args);
        opened = true;
        break;
      } catch (err) {
        lastErr = err;
      }
    }
    if (!opened) {
      throw lastErr || new Error('No graphical file manager found on this system.');
    }
  }
  return { ok: true, path: resolved };
}

/* =========================================================================
   Layer A: Instant Structural & Name Duplicate / Similarity Detector
   ========================================================================= */
const GENERIC_PACKAGE_NAMES = new Set([
  'app', 'web', 'api', 'server', 'client', 'frontend', 'backend', 'mobile', 'desktop',
  'project', 'my-project', 'my-app', 'my-first-app', 'temp-app', 'temp_app',
  'vite-project', 'vite-react', 'react-app', 'next-app', 'nextjs-app',
  'starter', 'template', 'boilerplate', 'demo', 'test', 'tests', 'example', 'sample', 'sandbox',
  'untitled', 'workspace', 'root', 'monorepo', 'admin', 'dashboard', 'docs', 'src', 'lib', 'pkg', 'packages', 'code', 'new-folder'
]);

function isGenericProjectName(name) {
  if (!name || typeof name !== 'string') return true;
  const raw = name.trim().toLowerCase();
  if (!raw || GENERIC_PACKAGE_NAMES.has(raw)) return true;
  const norm = normalizeBaseName(raw);
  return !norm || GENERIC_PACKAGE_NAMES.has(norm);
}

export function normalizeBaseName(name) {
  if (!name || typeof name !== 'string') return '';
  let s = name.toLowerCase().trim();
  let prev;
  do {
    prev = s;
    s = s.replace(/(?:[-_ ]+(?:old|backup|bak|copy|new|final|archive|archived|temp|tmp|v?\d+(?:\.\d+)*|\(\d+\)))$/i, '');
  } while (s !== prev);
  return s.replace(/[^a-z0-9\u0600-\u06ff]+/g, '-').replace(/^-+|-+$/g, '');
}

function jaccardSimilarity(listA = [], listB = []) {
  if (!listA.length || !listB.length) return { score: 0, shared: 0 };
  const setA = new Set(listA);
  const setB = new Set(listB);
  let shared = 0;
  for (const item of setA) {
    if (setB.has(item)) shared += 1;
  }
  const union = setA.size + setB.size - shared;
  return { score: union > 0 ? shared / union : 0, shared };
}

function rankCopyScore(p) {
  const ts = p.latestActivityDate ? Date.parse(p.latestActivityDate) : 0;
  return [
    ts || 0,
    p.commitCount || 0,
    p.fileCount || 0,
    p.isGithubLinked ? 1 : 0
  ];
}

function compareProjectFreshness(a, b) {
  const ra = rankCopyScore(a);
  const rb = rankCopyScore(b);
  for (let i = 0; i < ra.length; i += 1) {
    if (rb[i] !== ra[i]) return rb[i] - ra[i];
  }
  return a.path.localeCompare(b.path);
}

/**
 * Group duplicate or similar local projects and cross-match against GitHub repositories.
 */
export function detectProjectDuplicates(projects = [], githubRepos = []) {
  const n = projects.length;
  const parent = Array.from({ length: n }, (_, i) => i);
  const compSlug = projects.map((p) => (p.githubSlug ? String(p.githubSlug).trim().toLowerCase() : null));
  const compMembers = Array.from({ length: n }, (_, i) => [i]);
  const compReasons = Array.from({ length: n }, () => new Set());

  const find = (x) => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };

  const canMerge = (i, j) => {
    const ri = find(i);
    const rj = find(j);
    if (ri === rj) return false;
    const sA = compSlug[ri];
    const sB = compSlug[rj];
    if (sA && sB && sA !== sB) return false;
    return true;
  };

  const tryMerge = (i, j, reason) => {
    let ri = find(i);
    let rj = find(j);
    if (ri === rj) return false;
    const sA = compSlug[ri];
    const sB = compSlug[rj];
    if (sA && sB && sA !== sB) return false;
    if (compMembers[ri].length < compMembers[rj].length) {
      const tmp = ri;
      ri = rj;
      rj = tmp;
    }
    parent[rj] = ri;
    compSlug[ri] = compSlug[ri] || compSlug[rj];
    compMembers[ri].push(...compMembers[rj]);
    compMembers[rj] = [];
    for (const r of compReasons[rj]) compReasons[ri].add(r);
    compReasons[rj].clear();
    compReasons[ri].add(reason);
    return true;
  };

  // Phase 1: Same GitHub repository remote
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const slugA = projects[i].githubSlug ? String(projects[i].githubSlug).trim().toLowerCase() : '';
      const slugB = projects[j].githubSlug ? String(projects[j].githubSlug).trim().toLowerCase() : '';
      if (slugA && slugB && slugA === slugB) {
        tryMerge(i, j, 'same_github_remote');
      }
    }
  }

  // Phase 2: Same non-generic package name or normalized folder name
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      if (!canMerge(i, j)) continue;
      const a = projects[i];
      const b = projects[j];

      const pkgA = (a.packageName || '').trim().toLowerCase();
      const pkgB = (b.packageName || '').trim().toLowerCase();
      if (pkgA && pkgB && pkgA === pkgB && !isGenericProjectName(pkgA)) {
        tryMerge(i, j, 'same_package_name');
        continue;
      }

      const baseA = normalizeBaseName(a.name);
      const baseB = normalizeBaseName(b.name);
      if (
        baseA.length >= 3 &&
        baseA === baseB &&
        !isGenericProjectName(baseA) &&
        !isGenericProjectName(a.name) &&
        !isGenericProjectName(b.name)
      ) {
        tryMerge(i, j, 'same_name');
      }
    }
  }

  // Phase 3: Source-code structure similarity with identity-based IDF & anchor guard
  const rawSigs = projects.map((p) =>
    Array.from(
      new Set(
        (p.signatureFiles || [])
          .map((f) => String(f).replace(/\\/g, '/').toLowerCase())
          .filter(isSignatureCodeFile)
      )
    )
  );

  const identityKeys = projects.map((p) => {
    if (p.githubSlug) return `gh:${String(p.githubSlug).trim().toLowerCase()}`;
    if (p.packageName && !isGenericProjectName(p.packageName)) {
      return `pkg:${String(p.packageName).trim().toLowerCase()}`;
    }
    const bn = normalizeBaseName(p.name);
    if (bn.length >= 3 && !isGenericProjectName(bn) && !isGenericProjectName(p.name)) {
      return `name:${bn}`;
    }
    return `path:${String(p.path || '').toLowerCase()}`;
  });
  const distinctIdentities = new Set(identityKeys).size;
  const sigIdentityMap = new Map();
  for (let i = 0; i < n; i += 1) {
    const idKey = identityKeys[i];
    for (const f of rawSigs[i]) {
      if (!sigIdentityMap.has(f)) sigIdentityMap.set(f, new Set());
      sigIdentityMap.get(f).add(idKey);
    }
  }
  const idfThreshold = Math.max(3, Math.ceil(distinctIdentities * 0.25));
  const filteredSigs = rawSigs.map((sigs) =>
    distinctIdentities >= 5
      ? sigs.filter((f) => (sigIdentityMap.get(f)?.size || 0) < idfThreshold)
      : sigs
  );

  const candidates = [];
  for (let i = 0; i < n; i += 1) {
    if (filteredSigs[i].length < 5) continue;
    for (let j = i + 1; j < n; j += 1) {
      if (filteredSigs[j].length < 5) continue;
      if (!canMerge(i, j)) continue;
      const { score, shared } = jaccardSimilarity(filteredSigs[i], filteredSigs[j]);
      if (shared >= 5 && score >= 0.65) {
        candidates.push({ i, j, score, shared });
      }
    }
  }
  candidates.sort((a, b) => (b.score !== a.score ? b.score - a.score : b.shared - a.shared));

  const pickAnchorIdx = (root) => {
    const members = compMembers[root];
    if (members.length === 1) return members[0];
    return [...members].sort((ia, ib) => compareProjectFreshness(projects[ia], projects[ib]))[0];
  };

  for (const cand of candidates) {
    const ri = find(cand.i);
    const rj = find(cand.j);
    if (ri === rj || !canMerge(ri, rj)) continue;
    const anchorA = pickAnchorIdx(ri);
    const anchorB = pickAnchorIdx(rj);
    const anchorSim = jaccardSimilarity(filteredSigs[anchorA], filteredSigs[anchorB]);
    if (anchorSim.shared < 4 || anchorSim.score < 0.5) continue;
    tryMerge(cand.i, cand.j, 'similar_structure');
  }

  // Clear previous annotations
  for (const p of projects) {
    delete p.duplicateInfo;
    delete p.similarGithubRepo;
  }

  const duplicateGroups = [];

  for (let i = 0; i < n; i += 1) {
    if (find(i) !== i || compMembers[i].length < 2) continue;
    const compIdx = compMembers[i];
    const reasons = compReasons[i];
    const members = compIdx.map((idx) => projects[idx]).sort(compareProjectFreshness);
    const newest = members[0];
    const newestMs = newest.latestActivityDate ? Date.parse(newest.latestActivityDate) : 0;
    const groupId = `dup-${duplicateGroups.length + 1}`;
    const ghMember = members.find((m) => m.githubSlug);

    let groupReason = 'similar_structure';
    if (reasons.has('same_github_remote')) groupReason = 'same_github_remote';
    else if (reasons.has('same_package_name')) groupReason = 'same_package_name';
    else if (reasons.has('same_name')) groupReason = 'same_name';

    for (let mIdx = 0; mIdx < members.length; mIdx += 1) {
      const member = members[mIdx];
      const memberMs = member.latestActivityDate ? Date.parse(member.latestActivityDate) : 0;
      const daysBehind =
        newestMs && memberMs && newestMs > memberMs
          ? Math.round((newestMs - memberMs) / 86_400_000)
          : 0;

      member.duplicateInfo = {
        groupId,
        role: mIdx === 0 ? 'newest' : 'older_duplicate',
        peerCount: members.length,
        newestName: newest.name,
        newestPath: newest.path,
        matchedGithubRepo: ghMember?.githubSlug || null,
        reason: groupReason,
        daysBehind
      };
    }

    duplicateGroups.push({
      groupId,
      baseName: normalizeBaseName(newest.name) || newest.name,
      reason: groupReason,
      newestPath: newest.path,
      newestName: newest.name,
      matchedGithubRepo: ghMember?.githubSlug || null,
      members: members.map((m) => ({
        name: m.name,
        path: m.path,
        drive: m.drive,
        isGithubLinked: Boolean(m.isGithubLinked),
        githubSlug: m.githubSlug || null,
        latestActivityDate: m.latestActivityDate,
        fileCount: m.fileCount,
        role: m.duplicateInfo.role
      }))
    });
  }

  // Also cross-match local-only projects against fetched GitHub repositories
  if (Array.isArray(githubRepos) && githubRepos.length > 0) {
    const ghByBase = new Map();
    for (const r of githubRepos) {
      const b = normalizeBaseName(r.name);
      if (b && !ghByBase.has(b)) ghByBase.set(b, r);
    }

    for (const p of projects) {
      if (p.githubSlug) continue;
      const baseP = normalizeBaseName(p.name);
      const pkgBase = normalizeBaseName(p.packageName);
      const ghMatch =
        (baseP.length >= 3 && !isGenericProjectName(baseP) && !isGenericProjectName(p.name) && ghByBase.get(baseP)) ||
        (pkgBase.length >= 3 && !isGenericProjectName(pkgBase) && !isGenericProjectName(p.packageName) && ghByBase.get(pkgBase));
      if (ghMatch) {
        const localMs = p.latestActivityDate ? Date.parse(p.latestActivityDate) : 0;
        const ghMs = ghMatch.pushedAt ? Date.parse(ghMatch.pushedAt) : 0;
        p.similarGithubRepo = {
          fullName: ghMatch.fullName,
          pushedAt: ghMatch.pushedAt,
          htmlUrl: ghMatch.htmlUrl,
          isLocalNewer: localMs > ghMs
        };
      }
    }
  }

  return { projects, duplicateGroups };
}

/**
 * Return existing suggested workspace roots on the user's machine.
 */
export async function getSuggestedRoots() {
  const home = os.homedir();
  const candidates = [
    { label: 'Demo Workspace (5 Projects)', path: path.join(ROOT_DIR, 'demo-workspace'), tag: 'demo' },
    { label: 'Antigravity Scratch', path: path.join(home, '.gemini', 'antigravity', 'scratch'), tag: 'antigravity' },
    { label: 'Projects Folder', path: path.join(home, 'Projects'), tag: 'local' },
    { label: 'Developer Folder', path: path.join(home, 'Developer'), tag: 'local' },
    { label: 'Code Folder', path: path.join(home, 'Code'), tag: 'local' },
    { label: 'Workspace Folder', path: path.join(home, 'workspace'), tag: 'local' },
    { label: 'Documents / GitHub', path: path.join(home, 'Documents', 'GitHub'), tag: 'github' },
    ...(process.platform === 'win32'
      ? [{ label: 'Visual Studio Repos', path: path.join(home, 'source', 'repos'), tag: 'local' }]
      : []),
    { label: 'Desktop', path: path.join(home, 'Desktop'), tag: 'desktop' }
  ];

  const existing = [];
  for (const c of candidates) {
    if (!(await isDirectory(c.path))) continue;
    const entries = await fs.readdir(c.path, { withFileTypes: true }).catch(() => []);
    const projectDirs = entries.filter(
      (e) => e.isDirectory() && !NON_PROJECT_DIR_NAMES.has(e.name) && !e.name.startsWith('.')
    );
    existing.push({
      ...c,
      candidateCount: projectDirs.length
    });
  }
  return existing;
}

/**
 * Discover local projects across an array of explicit root directories.
 */
export async function discoverLocalProjects(roots = []) {
  const safeRoots = (roots || []).filter((r) => typeof r === 'string' && r.trim() && !isUncPath(r));
  const uniqueRoots = Array.from(new Set(safeRoots.map((r) => path.resolve(r))));
  const discovered = new Map();

  for (const root of uniqueRoots) {
    if (!(await isNonSymlinkDirectory(root))) continue;

    const entries = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
    const subdirs = entries.filter(
      (e) => e.isDirectory() && !NON_PROJECT_DIR_NAMES.has(e.name) && !e.name.startsWith('.')
    );

    const isContainer =
      isSystemOrHomeContainer(root) ||
      localPathKey(root) === localPathKey(path.join(ROOT_DIR, 'demo-workspace'));
    const topLower = new Set(entries.map((e) => e.name.toLowerCase()));
    const hasGit =
      (await pathExists(path.join(root, '.git'))) && !(await isGitLinkedWorktree(root));
    const hasRootManifest = Array.from(topLower).some(
      (n) => PROJECT_MANIFESTS.has(n) || n.endsWith('.sln') || n.endsWith('.csproj')
    );

    let rootIsDirectProject = false;
    if (!isContainer) {
      if (hasGit || hasRootManifest) {
        rootIsDirectProject = true;
      } else if (await looksLikeProjectDir(root)) {
        let hasChildProject = false;
        for (const sub of subdirs) {
          const subPath = path.join(root, sub.name);
          const subEntries = await fs.readdir(subPath, { withFileTypes: true }).catch(() => []);
          const subHasProjSignal = subEntries.some((se) => {
            const sl = se.name.toLowerCase();
            return sl === '.git' || PROJECT_MANIFESTS.has(sl) || sl.endsWith('.sln') || sl.endsWith('.csproj');
          });
          if (subHasProjSignal) {
            hasChildProject = true;
            break;
          }
        }
        if (subdirs.length === 0 || !hasChildProject) {
          rootIsDirectProject = true;
        }
      }
    }

    if (rootIsDirectProject) {
      try {
        const proj = await inspectLocalProject(root, root.includes('demo-workspace') ? 'demo' : 'local');
        discovered.set(normKey(proj.path), proj);
      } catch {
        /* skip unreadable/symlink/UNC entry */
      }
      continue;
    }

    for (const sub of subdirs) {
      const subPath = path.join(root, sub.name);
      if (await isGitLinkedWorktree(subPath)) continue;
      if (await looksLikeProjectDir(subPath)) {
        try {
          const proj = await inspectLocalProject(
            subPath,
            root.includes('demo-workspace') ? 'demo' : 'local'
          );
          discovered.set(normKey(proj.path), proj);
        } catch {
          /* skip unreadable/symlink/UNC entry */
        }
      }
    }
  }

  return pruneNestedChildProjects(Array.from(discovered.values()));
}

/* =========================================================================
   Feature 1: Native OS Folder Picker Dialog
   ========================================================================= */
export async function openNativeFolderDialog(initialPath = '') {
  if (process.platform === 'win32') {
    let validInitial = '';
    if (initialPath && typeof initialPath === 'string' && initialPath.trim()) {
      const resolvedInit = path.resolve(initialPath.trim());
      if (await isDirectory(resolvedInit)) validInitial = resolvedInit;
    }

    const psScript = [
      '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
      'Add-Type -AssemblyName System.Windows.Forms',
      'Add-Type -AssemblyName System.Drawing',
      '[System.Windows.Forms.Application]::EnableVisualStyles()',
      '$form = New-Object System.Windows.Forms.Form',
      '$form.Opacity = 0',
      '$form.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::None',
      '$form.ShowInTaskbar = $false',
      '$form.Size = New-Object System.Drawing.Size(1, 1)',
      '$form.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen',
      '$form.TopMost = $true',
      '$dlg = New-Object System.Windows.Forms.FolderBrowserDialog',
      '$dlg.Description = "Select a project or workspace folder"',
      '$dlg.ShowNewFolderButton = $false',
      'if ($env:REPOATLAS_BROWSE_INITIAL -and (Test-Path -LiteralPath $env:REPOATLAS_BROWSE_INITIAL)) { $dlg.SelectedPath = $env:REPOATLAS_BROWSE_INITIAL }',
      'try {',
      '  $form.Show()',
      '  $form.Activate()',
      '  $form.BringToFront()',
      '  $form.TopMost = $true',
      '  [System.Windows.Forms.Application]::DoEvents()',
      '  $res = $dlg.ShowDialog($form)',
      '  if ($res -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($dlg.SelectedPath) }',
      '} finally {',
      '  $dlg.Dispose()',
      '  $form.Close()',
      '  $form.Dispose()',
      '}'
    ].join('; ');

    const { stdout } = await execFileAsync(
      'powershell',
      ['-NoProfile', '-WindowStyle', 'Hidden', '-STA', '-Command', psScript],
      {
        timeout: 120_000,
        encoding: 'utf8',
        windowsHide: true,
        env: safeChildEnv({ REPOATLAS_BROWSE_INITIAL: validInitial })
      }
    );
    const chosen = (stdout || '').trim();
    return chosen ? { cancelled: false, path: chosen } : { cancelled: true, path: '' };
  }

  if (process.platform === 'darwin') {
    try {
      const { stdout } = await execFileAsync(
        'osascript',
        ['-e', 'tell application "System Events" to activate', '-e', 'POSIX path of (choose folder with prompt "Select a project or workspace folder")'],
        { timeout: 120_000, encoding: 'utf8', env: safeChildEnv() }
      );
      const raw = (stdout || '').trim();
      const chosen = raw === '/' ? '/' : raw.replace(/\/+$/, '');
      return chosen ? { cancelled: false, path: chosen } : { cancelled: true, path: '' };
    } catch (err) {
      const msg = String(err?.message || '');
      if (msg.includes('-128') || /User canceled/i.test(msg)) {
        return { cancelled: true, path: '' };
      }
      throw new Error('Native folder dialog failed on macOS. Paste the folder path instead.');
    }
  }

  try {
    const { stdout } = await execFileAsync(
      'zenity',
      ['--file-selection', '--directory', '--title=Select a project or workspace folder'],
      { timeout: 120_000, encoding: 'utf8', env: safeChildEnv() }
    );
    const chosen = (stdout || '').trim();
    return chosen ? { cancelled: false, path: chosen } : { cancelled: true, path: '' };
  } catch (err) {
    if (err?.code === 1) {
      return { cancelled: true, path: '' };
    }
    if (err?.code === 'ENOENT') {
      try {
        const { stdout } = await execFileAsync(
          'kdialog',
          ['--getexistingdirectory', initialPath || os.homedir()],
          { timeout: 120_000, encoding: 'utf8', env: safeChildEnv() }
        );
        const chosen = (stdout || '').trim();
        return chosen ? { cancelled: false, path: chosen } : { cancelled: true, path: '' };
      } catch (kErr) {
        if (kErr?.code === 1) return { cancelled: true, path: '' };
      }
    }
    throw new Error('Native folder dialog is unavailable on this OS. Paste the folder path instead.');
  }
}

/* =========================================================================
   Feature 2: Smart App-Registry Auto-Detect across IDEs & AI Tools
   ========================================================================= */
function decodeFolderUri(uriOrPath) {
  if (!uriOrPath || typeof uriOrPath !== 'string') return '';
  const trimmed = uriOrPath.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('file://')) {
    try {
      return normalizeLocalPath(fileURLToPath(trimmed));
    } catch {
      return '';
    }
  }
  if (/^[a-zA-Z]:[\\/]/.test(trimmed) || trimmed.startsWith('/')) {
    return normalizeLocalPath(trimmed);
  }
  return '';
}

export function isSystemOrHomeContainer(dirPath) {
  if (!dirPath || typeof dirPath !== 'string') return false;
  const trimmed = dirPath.trim();
  if (!trimmed) return false;
  if (/^(?:[a-zA-Z]:[\\/]*|\/+)$/.test(trimmed)) return true;

  const rawNorm = trimmed.replace(/[\\/]+$/, '');
  if (/^(?:[a-zA-Z]:[\\/]users|\/Users|\/home)$/i.test(rawNorm)) return true;
  if (/^[a-zA-Z]:[\\/]users[\\/][^\\/]+$/i.test(rawNorm)) return true;
  if (/^\/(?:Users|home)\/[^/]+$/.test(rawNorm)) return true;

  const standardContainers = [
    'desktop',
    'documents',
    'downloads',
    'onedrive',
    'appdata',
    'projects',
    'developer',
    'code',
    'dev',
    'workspace',
    'source',
    'repos',
    'github',
    'source/repos',
    'documents/github',
    'onedrive/desktop',
    'onedrive/documents',
    'onedrive/سطح المكتب',
    'سطح المكتب',
    'المستندات'
  ];
  const standardSet = new Set(standardContainers);

  const winSubMatch = rawNorm.match(/^[a-zA-Z]:[\\/]users[\\/][^\\/]+[\\/](.+)$/i);
  if (winSubMatch && standardSet.has(winSubMatch[1].replace(/\\/g, '/').toLowerCase())) {
    return true;
  }
  const posixSubMatch = rawNorm.match(/^\/(?:Users|home)\/[^/]+\/(.+)$/);
  if (posixSubMatch && standardSet.has(posixSubMatch[1].toLowerCase())) {
    return true;
  }

  const resolved = normalizeLocalPath(trimmed);
  const lower = resolved.toLowerCase();
  const root = path.parse(resolved).root.toLowerCase();
  if (lower === root) return true;

  const home = normalizeLocalPath(os.homedir());
  const homeLower = home.toLowerCase();
  if (lower === homeLower) return true;

  for (const sub of standardContainers) {
    if (lower === path.join(homeLower, ...sub.split('/')).toLowerCase()) return true;
  }
  return false;
}

function isUsableWorkspaceCandidate(dirPath) {
  if (!dirPath) return false;
  const resolved = normalizeLocalPath(dirPath);
  const lower = resolved.toLowerCase();

  if (isSystemOrHomeContainer(resolved)) return false;
  if (lower.includes(`${path.sep}appdata${path.sep}`)) return false;
  if (hasIgnoredPathSegment(resolved) || lower.includes('chrome-profile')) return false;
  if (lower === normalizeLocalPath(path.join(os.homedir(), '.gemini', 'antigravity')).toLowerCase()) return false;
  if (lower === normalizeLocalPath(path.join(os.homedir(), '.gemini')).toLowerCase()) return false;
  if (lower === normalizeLocalPath(path.join(ROOT_DIR, 'demo-workspace')).toLowerCase()) return false;
  if (lower.startsWith(normalizeLocalPath(path.join(ROOT_DIR, 'demo-workspace')).toLowerCase() + path.sep)) return false;

  return true;
}

function getAppConfigBase(appName) {
  if (process.platform === 'win32') {
    return path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), appName, 'User');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', appName, 'User');
  }
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), appName, 'User');
}

async function collectVsCodeStyleWorkspaces(userDir, toolLabel, registryMap) {
  if (!(await isDirectory(userDir))) return;

  const addCandidate = (rawUri, tool) => {
    const decoded = decodeFolderUri(rawUri);
    if (!isUsableWorkspaceCandidate(decoded)) return;
    const key = normKey(decoded);
    if (!registryMap.has(key)) {
      registryMap.set(key, { path: path.resolve(decoded), tools: new Set() });
    }
    registryMap.get(key).tools.add(tool);
  };

  const wsStorage = path.join(userDir, 'workspaceStorage');
  const dirs = await fs.readdir(wsStorage, { withFileTypes: true }).catch(() => []);
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    const wsFile = path.join(wsStorage, d.name, 'workspace.json');
    const raw = await fs.readFile(wsFile, 'utf8').catch(() => '');
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw);
      if (parsed.folder) addCandidate(parsed.folder, toolLabel);
      if (parsed.workspace) addCandidate(parsed.workspace, toolLabel);
    } catch {
      // ignore malformed workspace.json
    }
  }

  const storageFile = path.join(userDir, 'globalStorage', 'storage.json');
  const storageRaw = await fs.readFile(storageFile, 'utf8').catch(() => '');
  if (storageRaw) {
    try {
      const s = JSON.parse(storageRaw);
      const entries = s?.openedPathsList?.entries || [];
      for (const e of entries) {
        if (e?.folderUri) addCandidate(e.folderUri, toolLabel);
      }
      const folders = s?.backupWorkspaces?.folders || [];
      for (const f of folders) {
        if (typeof f === 'string') addCandidate(f, toolLabel);
        else if (f?.folderUri) addCandidate(f.folderUri, toolLabel);
      }
    } catch {
      // ignore malformed storage.json
    }
  }
}

async function collectClaudeProjects(registryMap) {
  const home = os.homedir();
  const addClaude = (p) => {
    if (!p || typeof p !== 'string') return;
    const resolved = normalizeLocalPath(p);
    if (!isUsableWorkspaceCandidate(resolved)) return;
    const key = normKey(resolved);
    if (!registryMap.has(key)) {
      registryMap.set(key, { path: resolved, tools: new Set() });
    }
    registryMap.get(key).tools.add('Claude Code');
  };

  const claudeJsonRaw = await fs.readFile(path.join(home, '.claude.json'), 'utf8').catch(() => '');
  if (claudeJsonRaw) {
    try {
      const parsed = JSON.parse(claudeJsonRaw);
      if (parsed?.projects && typeof parsed.projects === 'object') {
        for (const p of Object.keys(parsed.projects)) {
          addClaude(p);
        }
      }
    } catch {
      for (const m of claudeJsonRaw.matchAll(/"([a-zA-Z]:[\\/][^"\r\n]+|\/[^"\r\n]+)"\s*:\s*\{/g)) {
        addClaude(m[1].replace(/\\\\/g, '\\'));
      }
    }
  }

  const claudeProjDir = path.join(home, '.claude', 'projects');
  const dirs = await fs.readdir(claudeProjDir, { withFileTypes: true }).catch(() => []);
  for (const d of dirs.slice(0, 60)) {
    if (!d.isDirectory()) continue;
    const subPath = path.join(claudeProjDir, d.name);
    const files = await fs.readdir(subPath, { withFileTypes: true }).catch(() => []);
    const jsonl = files.find((f) => f.isFile() && f.name.endsWith('.jsonl'));
    if (!jsonl) continue;
    try {
      const fh = await fs.open(path.join(subPath, jsonl.name), 'r');
      const buf = Buffer.alloc(2048);
      const { bytesRead } = await fh.read(buf, 0, 2048, 0);
      await fh.close();
      const head = buf.subarray(0, bytesRead).toString('utf8');
      const cwdMatch = head.match(/"cwd"\s*:\s*"([^"]+)"/);
      if (cwdMatch) addClaude(cwdMatch[1].replace(/\\\\/g, '\\'));
    } catch {
      // ignore
    }
  }
}

async function collectGitSafeDirs(registryMap) {
  const gitConfigPath = path.join(os.homedir(), '.gitconfig');
  const raw = await fs.readFile(gitConfigPath, 'utf8').catch(() => '');
  if (!raw) return;
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^\s*directory\s*=\s*(.+)$/i);
    if (!m) continue;
    const val = m[1].trim().replace(/^["']|["']$/g, '');
    if (!val || val === '*') continue;
    const resolved = normalizeLocalPath(val);
    if (!isUsableWorkspaceCandidate(resolved)) continue;
    const key = normKey(resolved);
    if (!registryMap.has(key)) {
      registryMap.set(key, { path: resolved, tools: new Set() });
    }
  }
}

/**
 * Smart App-Registry Auto-Detect across Antigravity, Cursor, VS Code, Windsurf,
 * Claude Code, OpenCode/Codex, Git, and standard folders.
 */
export async function discoverFromAppRegistries() {
  const registryMap = new Map();
  const home = os.homedir();

  await Promise.all([
    collectVsCodeStyleWorkspaces(getAppConfigBase('Antigravity'), 'Antigravity', registryMap),
    collectVsCodeStyleWorkspaces(getAppConfigBase('Cursor'), 'Cursor', registryMap),
    collectVsCodeStyleWorkspaces(getAppConfigBase('Code'), 'VS Code', registryMap),
    collectVsCodeStyleWorkspaces(getAppConfigBase('Code - Insiders'), 'VS Code', registryMap),
    collectVsCodeStyleWorkspaces(getAppConfigBase('Windsurf'), 'Windsurf', registryMap),
    collectClaudeProjects(registryMap),
    collectGitSafeDirs(registryMap)
  ]);

  const standardFolders = [
    { dir: path.join(home, '.gemini', 'antigravity', 'scratch'), tool: 'Antigravity' },
    { dir: path.join(home, 'Projects'), tool: null },
    { dir: path.join(home, 'Developer'), tool: null },
    { dir: path.join(home, 'Code'), tool: null },
    { dir: path.join(home, 'dev'), tool: null },
    { dir: path.join(home, 'projects'), tool: null },
    { dir: path.join(home, 'workspace'), tool: null },
    { dir: path.join(home, 'Documents', 'GitHub'), tool: null },
    { dir: path.join(home, 'source', 'repos'), tool: 'Visual Studio' },
    { dir: path.join(home, 'Desktop'), tool: null },
    { dir: path.join(home, 'OneDrive', 'Desktop'), tool: null },
    { dir: path.join(home, 'OneDrive', 'سطح المكتب'), tool: null }
  ];

  for (const { dir, tool } of standardFolders) {
    if (!(await isDirectory(dir))) continue;
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (!e.isDirectory() || NON_PROJECT_DIR_NAMES.has(e.name.toLowerCase()) || e.name.startsWith('.')) continue;
      const subPath = path.join(dir, e.name);
      if (!isUsableWorkspaceCandidate(subPath)) continue;
      if (await looksLikeProjectDir(subPath)) {
        const key = normKey(subPath);
        if (!registryMap.has(key)) {
          registryMap.set(key, { path: normalizeLocalPath(subPath), tools: new Set() });
        }
        if (tool) registryMap.get(key).tools.add(tool);
      } else if (tool === 'Antigravity') {
        // Check 1 level deeper inside Antigravity scratch containers (e.g., scratch/imported_project/*)
        const nested = await fs.readdir(subPath, { withFileTypes: true }).catch(() => []);
        for (const ne of nested) {
          if (!ne.isDirectory() || NON_PROJECT_DIR_NAMES.has(ne.name.toLowerCase()) || ne.name.startsWith('.')) continue;
          const nestedPath = path.join(subPath, ne.name);
          if (!isUsableWorkspaceCandidate(nestedPath)) continue;
          if (await looksLikeProjectDir(nestedPath)) {
            const nKey = normKey(nestedPath);
            if (!registryMap.has(nKey)) {
              registryMap.set(nKey, { path: normalizeLocalPath(nestedPath), tools: new Set() });
            }
            registryMap.get(nKey).tools.add('Antigravity');
          }
        }
      }
    }
  }

  // Expand shared workspace parent containers (e.g. D:\Projects or ~/work) that hold >= 2 discovered projects
  // so sibling projects inside the user's code folder are discovered cleanly during Smart Auto-Detect.
  const parentCounts = new Map();
  for (const entry of registryMap.values()) {
    const parent = normalizeLocalPath(path.dirname(entry.path));
    if (!parent || isSystemOrHomeContainer(parent) || hasIgnoredPathSegment(parent)) continue;
    const pKey = normKey(parent);
    const rec = parentCounts.get(pKey) || { path: parent, count: 0 };
    rec.count += 1;
    parentCounts.set(pKey, rec);
  }
  for (const { path: containerDir, count } of parentCounts.values()) {
    if (count < 2) continue;
    if (!(await isDirectory(containerDir))) continue;
    if (await looksLikeProjectDir(containerDir)) continue;
    const entries = await fs.readdir(containerDir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (!e.isDirectory() || NON_PROJECT_DIR_NAMES.has(e.name.toLowerCase()) || e.name.startsWith('.')) continue;
      const subPath = path.join(containerDir, e.name);
      if (!isUsableWorkspaceCandidate(subPath)) continue;
      if (await looksLikeProjectDir(subPath)) {
        const key = normKey(subPath);
        if (!registryMap.has(key)) {
          registryMap.set(key, { path: normalizeLocalPath(subPath), tools: new Set() });
        }
      }
    }
  }

  const results = [];
  for (const entry of registryMap.values()) {
    if (isUncPath(entry.path)) continue;
    if (hasIgnoredPathSegment(entry.path)) continue;
    if (await isGitLinkedWorktree(entry.path)) continue;
    if (!(await isNonSymlinkDirectory(entry.path))) continue;
    if (!(await looksLikeProjectDir(entry.path))) continue;
    try {
      const proj = await inspectLocalProject(entry.path, 'app-registry', {
        extraAiTools: Array.from(entry.tools),
        confidence: 'confirmed',
        maxWalkFiles: 2500
      });
      results.push(proj);
    } catch {
      /* skip symlink/UNC/unreadable entries cleanly */
    }
  }

  return pruneNestedChildProjects(results);
}

/* =========================================================================
   Feature 3: 1-Click Full PC Round-Robin All-Drives Scan + Live Progress
   ========================================================================= */
export async function getAvailableDrives() {
  if (process.platform !== 'win32') {
    const roots = [os.homedir()];
    const mountRoots = process.platform === 'darwin' ? ['/Volumes'] : ['/mnt', '/media', `/media/${os.userInfo().username}`];
    for (const mr of mountRoots) {
      const entries = await fs.readdir(mr, { withFileTypes: true }).catch(() => []);
      for (const e of entries) {
        if (!e.isDirectory() || e.name.startsWith('.')) continue;
        const p = path.join(mr, e.name);
        if (!roots.includes(p)) roots.push(p);
      }
    }
    return roots;
  }

  try {
    const { stdout } = await execFileAsync(
      'powershell',
      ['-NoProfile', '-Command', '[System.IO.DriveInfo]::GetDrives() | Where-Object { $_.IsReady -and $_.DriveType -eq "Fixed" } | ForEach-Object { $_.Name }'],
      { timeout: 5000, encoding: 'utf8', windowsHide: true, env: safeChildEnv() }
    );
    const list = (stdout || '')
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (list.length > 0) return list;
  } catch {
    // fallback probe
  }

  const found = [];
  for (let code = 67; code <= 90; code += 1) {
    const root = `${String.fromCharCode(code)}:\\`;
    if (await isDirectory(root)) found.push(root);
  }
  return found;
}

export async function scanAllDrives({
  drives = null,
  maxDepth = 5,
  maxDurationMs = 45_000,
  signal = null,
  onProgress = null,
  githubRepos = []
} = {}) {
  const startedAt = Date.now();
  let targetDrives = [];
  if (Array.isArray(drives) && drives.length > 0) {
    for (const d of drives) {
      if (typeof d !== 'string' || !d.trim() || isUncPath(d)) continue;
      const resolvedD = path.resolve(d.trim());
      if (await isNonSymlinkDirectory(resolvedD)) targetDrives.push(resolvedD);
    }
  } else {
    targetDrives = await getAvailableDrives();
  }

  const driveStates = targetDrives.map((d) => ({
    drive: d,
    status: 'scanning',
    dirsVisited: 0,
    currentPath: d,
    foundConfirmed: 0,
    foundPossible: 0
  }));

  const emitProgress = (phase, currentDrive, currentPath) => {
    if (!onProgress) return;
    onProgress({
      phase,
      drives: driveStates.map((s) => ({ ...s })),
      currentDrive,
      currentPath,
      dirsVisitedTotal: driveStates.reduce((acc, s) => acc + s.dirsVisited, 0),
      confirmedCount: confirmedMap.size,
      possibleCount: possibleMap.size,
      elapsedMs: Date.now() - startedAt,
      maxDurationMs
    });
  };

  const confirmedMap = new Map();
  const possibleMap = new Map();

  emitProgress('registries', targetDrives[0] || '', 'Reading AI app & IDE workspaces...');

  const targetNorms = targetDrives.map((d) => normKey(d));
  const isUnderTargetDrives = (candidatePath) => {
    const k = normKey(candidatePath);
    return targetNorms.some((t) => k === t || k.startsWith(t.endsWith(path.sep) ? t : `${t}${path.sep}`));
  };
  const shouldScanRegistries = targetDrives.some((d) => {
    const rk = normKey(path.parse(path.resolve(d)).root);
    const dk = normKey(d);
    return dk === rk || dk === normKey(os.homedir());
  });

  if (shouldScanRegistries && !signal?.aborted) {
    // Phase A: App-registry confirmed projects first (only when scanning full drive roots / home)
    const registryProjects = await discoverFromAppRegistries();
    for (const p of registryProjects) {
      if (isUnderTargetDrives(p.path)) {
        confirmedMap.set(normKey(p.path), p);
      }
    }
  }

  const rootRepoAtlasLower = normKey(ROOT_DIR);

  // Phase B: Round-robin BFS queues per drive so all drives progress simultaneously
  const queues = targetDrives.map((driveRoot, idx) => ({
    idx,
    driveRoot,
    items: [{ dir: driveRoot, depth: 0 }]
  }));

  let lastEmitAt = 0;
  let stoppedEarly = false;
  let timedOut = false;

  while (true) {
    if (signal?.aborted) {
      stoppedEarly = true;
      break;
    }
    if (Date.now() - startedAt > maxDurationMs) {
      timedOut = true;
      break;
    }

    let anyActive = false;
    for (const q of queues) {
      if (signal?.aborted) {
        stoppedEarly = true;
        break;
      }
      if (Date.now() - startedAt > maxDurationMs) {
        timedOut = true;
        break;
      }
      if (q.items.length === 0) {
        if (driveStates[q.idx].status === 'scanning') {
          driveStates[q.idx].status = 'done';
          emitProgress('drives', driveStates[q.idx].drive, driveStates[q.idx].currentPath);
          lastEmitAt = Date.now();
        }
        continue;
      }

      anyActive = true;
      const { dir, depth } = q.items.shift();
      const st = driveStates[q.idx];
      st.dirsVisited += 1;
      st.currentPath = dir;

      const key = normKey(dir);
      let descend = true;

      if (depth > 0) {
        if (key === rootRepoAtlasLower) {
          descend = false;
        } else if (isSystemOrHomeContainer(dir)) {
          descend = true;
        } else if (confirmedMap.has(key)) {
          descend = false;
        } else if (await isGitLinkedWorktree(dir)) {
          descend = false;
        } else {
          const cls = await inspectDirClassification(dir);
          if (cls.kind === 'confirmed') {
            try {
              const proj = await inspectLocalProject(dir, 'pc-scan', {
                confidence: 'confirmed',
                maxWalkFiles: 1500
              });
              if (confirmedMap.size < 250) {
                confirmedMap.set(key, proj);
                st.foundConfirmed += 1;
              }
            } catch {
              /* skip symlink/unreadable project */
            }
            descend = !cls.stopDescend;
          } else if (cls.kind === 'possible' && !possibleMap.has(key) && possibleMap.size < 120) {
            try {
              const proj = await inspectPossibleFolderFast(dir);
              possibleMap.set(key, proj);
              st.foundPossible += 1;
            } catch {
              /* skip unreadable folder */
            }
          }
        }
      }

      if (descend && depth < maxDepth && st.dirsVisited < 5000 && q.items.length < 8000) {
        const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
        for (const e of entries) {
          if (!e.isDirectory()) continue;
          const lower = e.name.toLowerCase();
          if (e.name.startsWith('.') || e.name.startsWith('$')) continue;
          if (FULL_SCAN_SKIP_DIRS.has(lower)) continue;
          if (q.items.length >= 8000) break;
          q.items.push({ dir: path.join(dir, e.name), depth: depth + 1 });
        }
      }

      if (q.items.length === 0) {
        st.status = 'done';
      }

      const now = Date.now();
      if (now - lastEmitAt >= 180 || st.status === 'done') {
        emitProgress('drives', st.drive, st.currentPath);
        lastEmitAt = now;
      }
    }

    if (stoppedEarly || timedOut || !anyActive) break;
  }

  for (const st of driveStates) {
    if (st.status === 'scanning') {
      st.status = stoppedEarly || timedOut ? 'stopped' : 'done';
    }
  }

  const confirmed = pruneNestedChildProjects(Array.from(confirmedMap.values()));
  const possible = Array.from(possibleMap.values())
    .filter((p) => !confirmedMap.has(normKey(p.path)))
    .sort((a, b) => a.name.localeCompare(b.name));

  const { duplicateGroups } = detectProjectDuplicates([...confirmed, ...possible], githubRepos);

  return {
    drivesScanned: targetDrives,
    driveStates,
    durationMs: Date.now() - startedAt,
    timedOut,
    stoppedEarly,
    confirmed,
    possible,
    duplicateGroups
  };
}

/**
 * Inspect per-top-folder token usage inside a large project and split into <= 3.5M slices.
 */
export async function inspectProjectBreakdown(
  projectDir,
  { budgetTokens = 3_500_000, maxFiles = 6000 } = {}
) {
  if (!projectDir || typeof projectDir !== 'string') {
    throw new Error('Project path is required.');
  }
  if (isUncPath(projectDir)) {
    throw new Error('Network UNC paths are not supported.');
  }
  const resolved = path.resolve(projectDir);
  if (!(await isNonSymlinkDirectory(resolved))) {
    throw new Error(`Project directory not found or symlink rejected: ${resolved}`);
  }

  const folderMap = new Map();
  let totalFiles = 0;
  let totalChars = 0;
  const queue = [resolved];

  while (queue.length > 0 && totalFiles < maxFiles) {
    const current = queue.shift();
    const entries = await fs.readdir(current, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (totalFiles >= maxFiles) break;
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (isIgnoredDirName(entry.name)) continue;
        queue.push(fullPath);
        continue;
      }
      if (!entry.isFile()) continue;

      const lowerName = entry.name.toLowerCase();
      if (SKIP_TOKEN_LOCK_FILES.has(lowerName) || isExcludedEnvForTokens(lowerName) || isGeneratedNoiseFile(lowerName)) {
        continue;
      }
      const ext = path.extname(lowerName);
      if (!(TEXT_EXTENSIONS.has(ext) || lowerName === 'dockerfile' || lowerName === 'claude.md' || lowerName === 'agents.md')) {
        continue;
      }
      const st = await fs.stat(fullPath).catch(() => null);
      if (!st || st.size > 350_000) continue;

      totalFiles += 1;
      totalChars += st.size;

      const rel = path.relative(resolved, fullPath).replace(/\\/g, '/');
      const folderName = rel.includes('/') ? rel.split('/')[0] : '(root)';
      const cur = folderMap.get(folderName) || { name: folderName, files: 0, chars: 0 };
      cur.files += 1;
      cur.chars += st.size;
      folderMap.set(folderName, cur);
    }
  }

  const totalTokens = Math.max(0, Math.round(totalChars / 2.7));
  const folders = Array.from(folderMap.values())
    .map((f) => {
      const tokens = Math.max(1, Math.round(f.chars / 2.7));
      return {
        name: f.name,
        files: f.files,
        tokens,
        pct: totalTokens > 0 ? Number(((tokens / totalTokens) * 100).toFixed(1)) : 0
      };
    })
    .sort((a, b) => b.tokens - a.tokens);

  const safeBudget = Math.max(10_000, Number(budgetTokens) || 3_500_000);
  const sortedForBins = [...folders].sort((a, b) => b.tokens - a.tokens);
  const bins = [];
  for (const f of sortedForBins) {
    let placed = false;
    for (const b of bins) {
      if (b.totalTokens + f.tokens <= safeBudget) {
        b.folders.push(f.name);
        b.totalTokens += f.tokens;
        b.files += f.files;
        placed = true;
        break;
      }
    }
    if (!placed) {
      bins.push({ folders: [f.name], totalTokens: f.tokens, files: f.files });
    }
  }

  const maxWindow = 4_194_304;
  const slices = bins.map((b, i) => ({
    index: i + 1,
    folders: b.folders,
    totalTokens: b.totalTokens,
    files: b.files,
    pct: Number(((b.totalTokens / maxWindow) * 100).toFixed(1))
  }));

  return {
    path: resolved,
    name: path.basename(resolved),
    totalTokens,
    totalFiles,
    needsSliceSplit: totalTokens > safeBudget && folders.length > 1,
    folders,
    slices
  };
}
