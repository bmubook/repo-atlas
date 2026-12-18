import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { IGNORED_DIRS, isIgnoredDirName, isGeneratedNoiseFile, isUncPath } from './discovery.js';

export { isUncPath };
export const SAVANT_MAX_CONTEXT_TOKENS = 4_194_304;

const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.svg', '.bmp',
  '.woff', '.woff2', '.ttf', '.eot', '.otf',
  '.pdf', '.zip', '.tar', '.gz', '.7z', '.rar',
  '.mp3', '.mp4', '.wav', '.avi', '.mov', '.webm',
  '.exe', '.dll', '.so', '.dylib', '.bin', '.wasm', '.pyc', '.class', '.jar',
  '.sqlite', '.db'
]);

const SKIP_LOCK_FILES = new Set([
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

const SECRET_REGEXES = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/g,
  /AKIA[0-9A-Z]{16}/g,
  /(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{16,}/g,
  /whsec_[A-Za-z0-9]{16,}/g,
  /github_pat_[A-Za-z0-9_]{20,}/g,
  /xox[baprs]-[A-Za-z0-9-]{10,}/g,
  /(?<![A-Za-z0-9_-])sk-[A-Za-z0-9_-]{16,}/g,
  /gh[pousr]_[A-Za-z0-9]{20,}/g,
  /AIza[0-9A-Za-z_-]{20,}/g,
  /subq_[A-Za-z0-9_-]{16,}/g,
  /sbp_[A-Za-z0-9]{20,}/g,
  /SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g,
  /(?<![A-Za-z0-9_])(?:(?:hf|gsk|re)_|npm_(?!package_|config_))[A-Za-z0-9_-]{16,}/g,
  /pypi-[A-Za-z0-9_-]{20,}/g,
  /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  /\bBearer\s+[A-Za-z0-9._-]{24,}/gi,
  /\bBasic\s+[A-Za-z0-9+/]{16,}={0,2}\b/gi,
  /(?<=\bAWS_SECRET_ACCESS_KEY\s*[:=]\s*['"]?)[A-Za-z0-9/+=]{40}/g,
  /https:\/\/(?:hooks\.slack\.com\/services\/[A-Za-z0-9/_-]+|discord(?:app)?\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+)/gi,
  /\b\d{8,10}:[A-Za-z0-9_-]{35}\b/g,
  /((?:https?|postgres|postgresql|mysql|mongodb(?:\+srv)?|rediss?|amqps?|smtps?|s?ftp|mssql):\/\/)[^:\s'"`/@]*:[^@\s'"`/]+@/gi
];

export function isSensitiveFilename(relPath, baseName) {
  const lower = baseName.toLowerCase();
  const relLower = String(relPath || '').replace(/\\/g, '/').toLowerCase();
  if (lower === '.env.example' || lower === '.env.sample' || lower === '.env.template') {
    return false;
  }
  if (lower === '.env' || lower.startsWith('.env.') || lower === '.envrc') return true;
  if (lower === '.dev.vars' || lower.startsWith('.dev.vars.')) return true;
  if (lower === '.npmrc' || lower === '.pypirc' || lower === '.netrc' || lower === '.git-credentials' || lower === '.pgpass') {
    return true;
  }
  if (
    lower.endsWith('.pem') ||
    lower.endsWith('.key') ||
    lower.endsWith('.p12') ||
    lower.endsWith('.p8') ||
    lower.endsWith('.pfx') ||
    lower.endsWith('.jks') ||
    lower.endsWith('.keystore') ||
    lower.endsWith('.ppk') ||
    lower.endsWith('.snk') ||
    lower.endsWith('.kdbx') ||
    lower.endsWith('.tfvars') ||
    lower === 'terraform.tfstate' ||
    lower === 'terraform.tfstate.backup'
  ) {
    return true;
  }
  if (
    lower.startsWith('id_rsa') ||
    lower.startsWith('id_ed25519') ||
    lower.startsWith('id_ecdsa') ||
    lower.startsWith('id_dsa')
  ) {
    return true;
  }
  if (lower === 'key.properties' || lower === 'keystore.properties' || lower === 'google-services.json' || lower === 'googleservice-info.plist') {
    return true;
  }
  if (lower === 'kubeconfig' || lower === 'token.json') return true;
  if (relLower === '.kube/config' || relLower.endsWith('/.kube/config')) return true;
  if (relLower === '.docker/config.json' || relLower.endsWith('/.docker/config.json')) return true;
  if (lower.startsWith('firebase-adminsdk-') && lower.endsWith('.json')) return true;
  if (
    (lower.startsWith('service-account') || lower.startsWith('service_account') || lower.startsWith('serviceaccount')) &&
    lower.endsWith('.json')
  ) {
    return true;
  }
  if (/(^|\.)secrets?\.(json|ya?ml|toml|ini|txt)$/i.test(lower)) return true;
  if (lower.includes('secret') && (lower.endsWith('.json') || lower.endsWith('.yaml') || lower.endsWith('.yml') || lower.endsWith('.toml') || lower.endsWith('.ini') || lower.endsWith('.txt'))) {
    return true;
  }
  if (lower === 'credentials' || (lower.includes('credentials') && /\.(json|ya?ml|toml|ini|txt)$/i.test(lower))) return true;
  if (/(?:^|\/)(?:secrets?|keys|certs|private|\.ssh|\.aws)\//.test(relLower)) return true;
  return false;
}

export function filePriority(relPath) {
  const lower = String(relPath || '').replace(/\\/g, '/').toLowerCase();
  const base = path.posix.basename(lower);
  const isRoot = !lower.includes('/');
  const isTest =
    lower.includes('.test.') ||
    lower.includes('.spec.') ||
    lower.startsWith('test/') ||
    lower.startsWith('tests/') ||
    lower.includes('/tests/') ||
    lower.includes('/__tests__/');

  if (isRoot && base.startsWith('readme')) return 1;
  if (
    isRoot &&
    (base === 'package.json' ||
      base === 'pyproject.toml' ||
      base === 'requirements.txt' ||
      base === 'pubspec.yaml' ||
      base === 'go.mod' ||
      base === 'cargo.toml' ||
      base === 'dockerfile' ||
      base.startsWith('docker-compose') ||
      base === 'wrangler.toml' ||
      base === 'wrangler.jsonc' ||
      base.endsWith('.csproj'))
  ) {
    return 2;
  }
  if (
    !isTest &&
    (/^(?:src|app|lib|server|api|backend|frontend|functions|workers|contexts|middleware|supabase|components|pages|routes|services|controllers|models|utils|hooks|cmd|internal|pkg)\//.test(lower) ||
      (isRoot && /\.(?:js|mjs|cjs|ts|tsx|jsx|py|go|rs|dart|cs|java|kt|rb|php|html|svelte|vue)$/.test(base)))
  ) {
    return 3;
  }
  if (
    base === 'claude.md' ||
    base === 'agents.md' ||
    base === '.cursorrules' ||
    base === '.windsurfrules' ||
    lower.includes('copilot-instructions')
  ) {
    return 4;
  }
  if (isTest) return 6;
  if (
    /^(?:docs|migrations|data|db|assets|public|reports|backup|backups|dumps|fixtures|logs)\//.test(lower) ||
    /\.(?:md|txt|sql|csv|json)$/.test(base)
  ) {
    return 7;
  }
  return 5;
}

export function redactSecrets(text) {
  let count = 0;
  let cleaned = text;
  for (const re of SECRET_REGEXES) {
    cleaned = cleaned.replace(re, (match, group1) => {
      count += 1;
      if (group1) {
        return `${group1}[REDACTED_SECRET]@`;
      }
      if (/^bearer\s+/i.test(match)) return 'Bearer [REDACTED_SECRET]';
      if (/^basic\s+/i.test(match)) return 'Basic [REDACTED_SECRET]';
      return '[REDACTED_SECRET]';
    });
  }
  return { cleaned, count };
}

function addLineNumbers(text) {
  const lines = text.split(/\r?\n/);
  return lines.map((line, idx) => `${idx + 1}: ${line}`).join('\n');
}

function escapeAttr(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function collectProjectFiles(projectDir, { includeSubdirs = null, excludeSubdirs = null } = {}) {
  if (!projectDir || typeof projectDir !== 'string' || isUncPath(projectDir)) {
    throw new Error('Network UNC paths and invalid directories are forbidden.');
  }
  const resolvedRoot = path.resolve(projectDir);
  const rootStat = await fs.lstat(resolvedRoot).catch(() => null);
  if (!rootStat || rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    throw new Error(`Project root must be an existing non-symlink directory: ${resolvedRoot}`);
  }
  const files = [];
  let redactedFilesCount = 0;
  let skippedLargeFilesCount = 0;
  const includeSet = Array.isArray(includeSubdirs) && includeSubdirs.length > 0
    ? new Set(includeSubdirs.map((s) => String(s || '').toLowerCase()))
    : null;
  const excludeSet = Array.isArray(excludeSubdirs) && excludeSubdirs.length > 0
    ? new Set(excludeSubdirs.map((s) => String(s || '').toLowerCase()))
    : null;

  async function walk(currentDir) {
    const entries = await fs.readdir(currentDir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      const relPath = path.relative(projectDir, fullPath).replace(/\\/g, '/');

      if (entry.isDirectory()) {
        if (isIgnoredDirName(entry.name)) continue;
        if (currentDir === projectDir) {
          const entryLow = entry.name.toLowerCase();
          if (includeSet && !includeSet.has(entryLow)) continue;
          if (excludeSet && excludeSet.has(entryLow)) continue;
        }
        await walk(fullPath);
      } else if (entry.isFile()) {
        const topBucket = (relPath.includes('/') ? relPath.split('/')[0] : '(root)').toLowerCase();
        if (includeSet && !includeSet.has(topBucket)) continue;
        if (excludeSet && excludeSet.has(topBucket)) continue;
        const lower = entry.name.toLowerCase();
        const ext = path.extname(lower);
        if (SKIP_LOCK_FILES.has(lower)) continue;
        if (isGeneratedNoiseFile(lower)) continue;
        if (BINARY_EXTENSIONS.has(ext)) continue;
        if (isSensitiveFilename(relPath, entry.name)) {
          redactedFilesCount += 1;
          continue;
        }
        const st = await fs.stat(fullPath).catch(() => null);
        if (!st) continue;
        if (st.size > 400_000) {
          skippedLargeFilesCount += 1;
          continue;
        }
        files.push({
          fullPath,
          relPath,
          size: st.size,
          priority: filePriority(relPath)
        });
      }
    }
  }

  await walk(projectDir);
  files.sort((a, b) => a.priority - b.priority || a.relPath.localeCompare(b.relPath));
  return { files, redactedFilesCount, skippedLargeFilesCount };
}

export function estimateBpeTokens(text) {
  if (!text) return 0;
  let nonAscii = 0;
  let punct = 0;
  const len = text.length;
  for (let i = 0; i < len; i += 1) {
    const c = text.charCodeAt(i);
    if (c > 127) {
      nonAscii += 1;
    } else if (
      (c >= 33 && c <= 47) ||
      (c >= 58 && c <= 64) ||
      (c >= 91 && c <= 96) ||
      (c >= 123 && c <= 126)
    ) {
      punct += 1;
    }
  }
  const plainAscii = len - nonAscii - punct;
  // Conservative BPE estimate: plain ASCII ~3.5 chars/tok, code punctuation ~1.4 chars/tok, Arabic/non-ASCII ~1.3 chars/tok
  return Math.ceil(plainAscii / 3.5 + punct / 1.4 + nonAscii / 1.3);
}

/**
 * Pack one or more projects into a unified, secret-redacted XML context payload
 * with fair per-project token-budget allocation across SubQ Savant 1.4's 4M-token context window.
 */
export async function packProjects(
  projects = [],
  { maxTokens = 3_500_000, includeLineNumbers = null, mode = 'auto', includeSubdirs = null, excludeSubdirs = null } = {}
) {
  if (!Array.isArray(projects) || projects.length === 0) {
    throw new Error('No projects selected to pack.');
  }

  const isSingle = mode === 'single' || (mode === 'auto' && projects.length === 1);
  const safeMaxTokens = Math.max(5_000, Math.min(3_600_000, Number(maxTokens) || 3_500_000));
  const rawTotalTokens = projects.reduce((acc, p) => acc + Math.max(0, Number(p?.estimatedTokens) || 0), 0);
  const shouldIncludeLineNumbers =
    includeLineNumbers === 'auto'
      ? (isSingle || rawTotalTokens <= 2_200_000)
      : includeLineNumbers === null
        ? isSingle
        : Boolean(includeLineNumbers);
  const rootTag = isSingle ? 'repository' : 'portfolio';

  let totalFiles = 0;
  let redactedFilesCount = 0;
  let redactedPatternsCount = 0;
  let skippedLargeFilesCount = 0;

  // 1. Pre-collect files & prepare chunks per project measuring realistic BPE tokens
  const prepared = [];
  for (const proj of projects) {
    const {
      files,
      redactedFilesCount: projRedactedFiles,
      skippedLargeFilesCount: projLarge
    } = await collectProjectFiles(proj.path, { includeSubdirs, excludeSubdirs });

    redactedFilesCount += projRedactedFiles;
    skippedLargeFilesCount += projLarge;

    const MAX_TREE_PATHS = 600;
    const treePaths = files.slice(0, MAX_TREE_PATHS).map((f) => f.relPath);
    if (files.length > MAX_TREE_PATHS) {
      treePaths.push(`... (+${files.length - MAX_TREE_PATHS} more files)`);
    }
    const treeBlock = `<file_tree count="${files.length}">\n${treePaths.join('\n')}\n</file_tree>`;
    const treeTokens = estimateBpeTokens(treeBlock);

    const attrs = [
      `name="${escapeAttr(proj.name)}"`,
      `location="${escapeAttr(proj.source === 'github' ? (proj.fullName || proj.githubSlug || proj.name) : (proj.path || ''))}"`,
      `source="${escapeAttr(proj.source || 'local')}"`,
      `ai_tools="${escapeAttr((proj.aiTools || []).join(','))}"`,
      `tech_stack="${escapeAttr((proj.techStack || []).join(','))}"`,
      `git_branch="${escapeAttr(proj.branch || 'none')}"`,
      `github_slug="${escapeAttr(proj.githubSlug || '')}"`,
      `dirty_files="${escapeAttr(proj.dirtyCount ?? 0)}"`,
      `last_commit="${escapeAttr(proj.lastCommitDate || '')}"`,
      `has_tests="${escapeAttr(Boolean(proj.hasTests))}"`,
      `todo_count="${escapeAttr(proj.todoCount ?? 0)}"`
    ].join(' ');
    const wrapperTokens = estimateBpeTokens(`<project ${attrs}>\n\n</project>`);

    const chunks = [];
    let totalChunkTokens = treeTokens + wrapperTokens;
    for (const fileInfo of files) {
      const raw = await fs.readFile(fileInfo.fullPath, 'utf8').catch(() => null);
      if (raw === null || raw.includes('\u0000')) continue;
      const { cleaned, count } = redactSecrets(raw);
      redactedPatternsCount += count;
      const body = shouldIncludeLineNumbers ? addLineNumbers(cleaned) : cleaned;
      const safeBody = body.replace(/<\/(file|project|portfolio|repository|file_tree)>/gi, '<\\/$1>');
      const text = `<file path="${escapeAttr(fileInfo.relPath)}">\n${safeBody}\n</file>`;
      const tokens = estimateBpeTokens(text);
      chunks.push({ text, tokens });
      totalChunkTokens += tokens;
    }

    prepared.push({
      proj,
      files,
      attrs,
      treeBlock,
      treeTokens,
      wrapperTokens,
      chunks,
      totalChunkTokens
    });
  }

  // 2. Fair water-filling token budget per project (unused budget from smaller projects redistributes to larger ones)
  const rootWrapperTokens = estimateBpeTokens(`<${rootTag} project_count="${projects.length}">\n\n</${rootTag}>`);
  let remainingBudget = Math.max(0, safeMaxTokens - rootWrapperTokens);
  const allocated = new Array(prepared.length).fill(0);
  const remainingIndexes = prepared.map((_, i) => i);

  while (remainingIndexes.length > 0 && remainingBudget > 0) {
    const share = Math.floor(remainingBudget / remainingIndexes.length);
    if (share <= 0) break;
    let madeProgress = false;
    for (let k = remainingIndexes.length - 1; k >= 0; k -= 1) {
      const idx = remainingIndexes[k];
      const need = prepared[idx].totalChunkTokens - allocated[idx];
      if (need <= share) {
        allocated[idx] += need;
        remainingBudget -= need;
        remainingIndexes.splice(k, 1);
        madeProgress = true;
      }
    }
    if (!madeProgress) {
      for (const idx of remainingIndexes) {
        const give = Math.min(share, remainingBudget);
        allocated[idx] += give;
        remainingBudget -= give;
      }
      break;
    }
  }

  // 3. Assemble final XML honoring each project's fair token allocation
  let truncatedFilesCount = 0;
  const perProjectStats = [];
  const projectBlocks = [];

  for (let i = 0; i < prepared.length; i += 1) {
    const { proj, files, attrs, treeBlock, treeTokens, wrapperTokens, chunks } = prepared[i];
    const budget = allocated[i];
    let usedTokensInProj = treeTokens + wrapperTokens;
    const packedChunks = [];

    for (const chunk of chunks) {
      if (usedTokensInProj + chunk.tokens > budget) {
        truncatedFilesCount += 1;
        continue;
      }
      usedTokensInProj += chunk.tokens;
      packedChunks.push(chunk.text);
      totalFiles += 1;
    }

    const projectXml = [
      `<project ${attrs}>`,
      treeBlock,
      ...packedChunks,
      '</project>'
    ].join('\n');

    projectBlocks.push(projectXml);
    perProjectStats.push({
      id: proj.id,
      name: proj.name,
      filesDiscovered: files.length,
      filesPacked: packedChunks.length,
      estimatedTokens: Math.max(1, usedTokensInProj),
      aiTools: proj.aiTools || []
    });
  }

  const context = `<${rootTag} project_count="${projects.length}">\n${projectBlocks.join('\n')}\n</${rootTag}>`;
  const totalChars = context.length;
  const estimatedTokens = Math.max(1, estimateBpeTokens(context));
  const pctOfWindow = Number(((estimatedTokens / SAVANT_MAX_CONTEXT_TOKENS) * 100).toFixed(2));
  const contextHash = crypto.createHash('sha256').update(context).digest('hex').slice(0, 16);

  return {
    context,
    contextHash,
    totalFiles,
    totalChars,
    estimatedTokens,
    maxContextTokens: SAVANT_MAX_CONTEXT_TOKENS,
    pctOfWindow,
    perProjectStats,
    redactedFilesCount,
    redactedPatternsCount,
    truncatedFilesCount,
    skippedLargeFilesCount,
    includedLineNumbers: shouldIncludeLineNumbers
  };
}

/**
 * Plan automatic context batches (<= 3.5M tokens per Savant 4M window),
 * keeping duplicate clusters together when possible.
 */
export function planContextBatches(projects = [], { budgetTokens = 3_500_000 } = {}) {
  const safeBudget = Math.max(10_000, Number(budgetTokens) || 3_500_000);
  const valid = (projects || []).filter(Boolean);
  const totalTokens = valid.reduce((acc, p) => acc + Math.max(1, Number(p.estimatedTokens) || 1), 0);

  if (valid.length === 0) {
    return {
      totalTokens: 0,
      budgetTokens: safeBudget,
      maxContextTokens: SAVANT_MAX_CONTEXT_TOKENS,
      needsSplit: false,
      batchCount: 0,
      batches: []
    };
  }

  // Group duplicate peers into clusters first so Savant compares copies side-by-side
  const dupBuckets = new Map();
  const singles = [];
  for (const p of valid) {
    const gid = p.duplicateInfo?.groupId;
    if (gid) {
      if (!dupBuckets.has(gid)) dupBuckets.set(gid, []);
      dupBuckets.get(gid).push(p);
    } else {
      singles.push(p);
    }
  }

  const clusters = [];
  for (const group of dupBuckets.values()) {
    const sorted = [...group].sort((a, b) => {
      if (a.duplicateInfo?.role === 'newest' && b.duplicateInfo?.role !== 'newest') return -1;
      if (b.duplicateInfo?.role === 'newest' && a.duplicateInfo?.role !== 'newest') return 1;
      return (Date.parse(b.latestActivityDate || '') || 0) - (Date.parse(a.latestActivityDate || '') || 0);
    });
    const sum = sorted.reduce((acc, p) => acc + Math.max(1, Number(p.estimatedTokens) || 1), 0);
    if (sum <= safeBudget) {
      clusters.push({
        tokens: sum,
        primaryType: sorted[0]?.projectType || 'library',
        projects: sorted
      });
    } else {
      let cur = [];
      let curTok = 0;
      for (const p of sorted) {
        const pt = Math.max(1, Number(p.estimatedTokens) || 1);
        if (cur.length > 0 && curTok + pt > safeBudget) {
          clusters.push({ tokens: curTok, primaryType: cur[0]?.projectType || 'library', projects: cur });
          cur = [];
          curTok = 0;
        }
        cur.push(p);
        curTok += pt;
      }
      if (cur.length > 0) {
        clusters.push({ tokens: curTok, primaryType: cur[0]?.projectType || 'library', projects: cur });
      }
    }
  }

  const prefixOf = (p) => {
    const base = String(p?.name || '').toLowerCase().split(/[-_]/)[0];
    return base.length >= 3 ? base : '';
  };
  const ownerOf = (p) => {
    const slug = String(p?.githubSlug || p?.fullName || '').toLowerCase();
    return slug.includes('/') ? slug.split('/')[0] : '';
  };

  // Group cross-layer family singles (e.g. pulse-web + pulse-api) if they fit together in one batch
  const familyBuckets = new Map();
  const remainingSingles = [];
  for (const p of singles) {
    const px = prefixOf(p);
    if (px) {
      if (!familyBuckets.has(px)) familyBuckets.set(px, []);
      familyBuckets.get(px).push(p);
    } else {
      remainingSingles.push(p);
    }
  }
  for (const fam of familyBuckets.values()) {
    const famTokens = fam.reduce((acc, p) => acc + Math.max(1, Number(p.estimatedTokens) || 1), 0);
    const famTypes = new Set(fam.map((p) => p.projectType || 'library'));
    if (fam.length >= 2 && famTypes.size >= 2 && famTokens <= safeBudget) {
      clusters.push({
        tokens: famTokens,
        primaryType: fam[0]?.projectType || 'library',
        projects: fam
      });
    } else {
      for (const p of fam) remainingSingles.push(p);
    }
  }
  for (const p of remainingSingles) {
    clusters.push({
      tokens: Math.max(1, Number(p.estimatedTokens) || 1),
      primaryType: p.projectType || 'library',
      projects: [p]
    });
  }

  // First-Fit Decreasing with cross-layer / shared-prefix affinity (keeps web+api pairs together)
  clusters.sort((a, b) => b.tokens - a.tokens);

  const bins = [];
  for (const cl of clusters) {
    const clPrefixes = new Set(cl.projects.map(prefixOf).filter(Boolean));
    const clOwners = new Set(cl.projects.map(ownerOf).filter(Boolean));
    if (cl.tokens > safeBudget && cl.projects.length === 1) {
      bins.push({
        totalTokens: cl.tokens,
        trimmedNotice: true,
        types: new Set([cl.primaryType]),
        prefixes: clPrefixes,
        owners: clOwners,
        projects: [...cl.projects]
      });
      continue;
    }

    let bestIdx = -1;
    let bestScore = -Infinity;
    for (let i = 0; i < bins.length; i += 1) {
      const bin = bins[i];
      if (bin.trimmedNotice) continue;
      if (bin.totalTokens + cl.tokens <= safeBudget) {
        let affinity = 0;
        for (const px of clPrefixes) {
          if (bin.prefixes.has(px)) affinity += 2_000_000;
        }
        for (const ow of clOwners) {
          if (bin.owners.has(ow)) affinity += 500_000;
        }
        // Prefer complementary cross-layer pairs (e.g. web/mobile + backend) so contract mismatches are caught
        const isClient = cl.primaryType === 'web' || cl.primaryType === 'mobile' || cl.primaryType === 'desktop';
        const isServer = cl.primaryType === 'backend' || cl.primaryType === 'ai_agent';
        const binHasServer = bin.types.has('backend') || bin.types.has('ai_agent');
        const binHasClient = bin.types.has('web') || bin.types.has('mobile') || bin.types.has('desktop');
        if ((isClient && binHasServer) || (isServer && binHasClient)) {
          affinity += 300_000;
        }
        const score = affinity - i;
        if (score > bestScore) {
          bestScore = score;
          bestIdx = i;
        }
      }
    }

    if (bestIdx === -1) {
      bins.push({
        totalTokens: cl.tokens,
        trimmedNotice: false,
        types: new Set([cl.primaryType]),
        prefixes: clPrefixes,
        owners: clOwners,
        projects: [...cl.projects]
      });
    } else {
      const bin = bins[bestIdx];
      bin.totalTokens += cl.tokens;
      bin.types.add(cl.primaryType);
      for (const px of clPrefixes) bin.prefixes.add(px);
      for (const ow of clOwners) bin.owners.add(ow);
      bin.projects.push(...cl.projects);
    }
  }

  const batches = bins.map((b, idx) => ({
    index: idx + 1,
    totalTokens: b.totalTokens,
    pctOfWindow: Number(((b.totalTokens / SAVANT_MAX_CONTEXT_TOKENS) * 100).toFixed(2)),
    projectCount: b.projects.length,
    trimmedNotice: b.trimmedNotice,
    projects: b.projects
  }));

  return {
    totalTokens,
    budgetTokens: safeBudget,
    maxContextTokens: SAVANT_MAX_CONTEXT_TOKENS,
    needsSplit: totalTokens > safeBudget && valid.length > 1,
    batchCount: batches.length,
    batches
  };
}
