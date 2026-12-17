import fs from 'node:fs/promises';
import path from 'node:path';
import { ROOT_DIR } from './env.js';
import { redactSecrets, isSensitiveFilename, isUncPath } from './packer.js';
import { IGNORED_DIRS } from './discovery.js';

const SKIP_LOCK_FILES = new Set([
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'poetry.lock',
  'cargo.lock',
  'pubspec.lock',
  'composer.lock'
]);

const EXPORT_BINARY_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.bmp',
  '.woff', '.woff2', '.ttf', '.eot', '.otf',
  '.pdf', '.zip', '.tar', '.gz', '.7z', '.rar',
  '.mp3', '.mp4', '.wav', '.avi', '.mov', '.webm',
  '.exe', '.dll', '.so', '.dylib', '.bin', '.wasm', '.pyc', '.class', '.jar',
  '.sqlite', '.db'
]);

function safeSlug(input) {
  const cleaned = String(input || 'template')
    .toLowerCase()
    .replace(/[^a-z0-9\u0600-\u06ff_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned.slice(0, 64) || `template-${Date.now()}`;
}

function isInsideDir(baseDir, targetPath) {
  const rel = path.relative(baseDir, targetPath);
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
}

async function autoCollectTemplateFiles(sourceDir, maxFiles = 25) {
  const candidates = [];
  const queue = [{ dir: sourceDir, depth: 0 }];

  while (queue.length > 0 && candidates.length < maxFiles * 4) {
    const { dir, depth } = queue.shift();
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      const fullPath = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (IGNORED_DIRS.has(e.name) || e.name.startsWith('.git')) continue;
        if (depth < 4) queue.push({ dir: fullPath, depth: depth + 1 });
        continue;
      }
      if (!e.isFile()) continue;
      const lower = e.name.toLowerCase();
      if (SKIP_LOCK_FILES.has(lower)) continue;
      const ext = path.extname(lower);
      if (EXPORT_BINARY_EXTS.has(ext)) continue;

      const rel = path.relative(sourceDir, fullPath).replace(/\\/g, '/');
      if (isSensitiveFilename(rel, e.name)) {
        candidates.push({ rel, sensitive: true, prio: 99 });
        continue;
      }
      const st = await fs.stat(fullPath).catch(() => null);
      if (!st || st.size > 300_000) continue;

      let prio = 5;
      if (lower === 'package.json' || lower === 'pyproject.toml' || lower === 'pubspec.yaml' || lower === '.env.example') prio = 1;
      else if (lower.startsWith('readme')) prio = 2;
      else if (/\.(?:ts|tsx|js|jsx|mjs|py|dart|go|rs|cs|sql)$/.test(lower)) prio = 3;
      else if (lower.endsWith('.json') || lower.endsWith('.yml') || lower.endsWith('.yaml') || lower.endsWith('.toml')) prio = 4;

      candidates.push({ rel, sensitive: false, prio, size: st.size });
    }
  }

  candidates.sort((a, b) => a.prio - b.prio || (a.size || 0) - (b.size || 0));
  const picked = [];
  let sensitiveSkipped = 0;
  for (const item of candidates) {
    if (item.sensitive) {
      sensitiveSkipped += 1;
      continue;
    }
    if (picked.length < maxFiles) picked.push(item.rel);
  }
  return { files: picked, sensitiveSkipped };
}

/**
 * Build a concise, token-efficient handoff prompt (<800 tokens) ready for Claude Sonnet / Cursor / Antigravity.
 */
export function buildHandoffPrompt(spec = {}) {
  const name = spec.name || spec.sourceProject || 'Reusable System';
  const category = spec.category || spec.projectType || 'module';
  const summary = spec.summary || spec.concept || 'Modular reusable component extracted from an existing project.';
  const sourceProject = spec.sourceProject || name;
  const tech = Array.isArray(spec.techStack) ? spec.techStack : [];
  const services = Array.isArray(spec.onlineServices) ? spec.onlineServices : [];
  const deps = Array.isArray(spec.dependencies) ? spec.dependencies : [];
  const envVars = Array.isArray(spec.envVars) ? spec.envVars : [];
  const files = Array.isArray(spec.files) ? spec.files : [];
  const notes = spec.integrationNotes || '';

  const lines = [
    `# Reusable Template Handoff: ${name}`,
    '',
    `Use this extracted system from **${sourceProject}** cleanly in our new project without re-reading the full legacy repository.`,
    '',
    `- **Category:** ${category}`,
    `- **Purpose:** ${summary}`
  ];

  if (tech.length) lines.push(`- **Tech Stack:** ${tech.join(', ')}`);
  if (services.length) lines.push(`- **Online Services:** ${services.join(', ')}`);
  if (deps.length) lines.push(`- **Dependencies to install:** \`${deps.join('`, `')}\``);
  if (envVars.length) lines.push(`- **Required Env Var Names (values omitted for safety):** \`${envVars.join('`, `')}\``);

  if (files.length) {
    lines.push('', '## Included Template Files');
    for (const f of files.slice(0, 30)) lines.push(`- \`files/${f}\``);
  }

  lines.push(
    '',
    '## Integration Steps for Coding Agent (Claude Sonnet / Cursor / Antigravity)',
    '1. Review `TEMPLATE_BLUEPRINT.md` and the copied source files in `./files/`.',
    '2. Install the listed dependencies and wire any required env var names into `.env.example`.',
    '3. Adapt the entry imports and configuration to match the new project’s directory structure without duplicating boilerplate.',
    '4. Verify build/typecheck and run tests after integration.'
  );

  if (notes) {
    lines.push('', `## Integration Notes`, notes);
  }

  return lines.join('\n');
}

/**
 * Export a reusable system or project slice into a clean, redacted template folder.
 */
export async function exportReusableTemplate(spec = {}) {
  const rawSource = spec.sourcePath ? String(spec.sourcePath).trim() : '';
  if (!rawSource) {
    throw new Error('sourcePath is required to export a template.');
  }
  if (isUncPath(rawSource)) {
    throw new Error('Network UNC paths are forbidden for template export.');
  }
  const resolvedSource = path.resolve(rawSource);
  const lst = await fs.lstat(resolvedSource).catch(() => null);
  if (!lst || lst.isSymbolicLink() || !lst.isDirectory()) {
    throw new Error(`Source directory not found or symlink rejected: ${resolvedSource}`);
  }
  const realSource = await fs.realpath(resolvedSource);

  const baseOutput = spec.outputBaseDir
    ? path.resolve(spec.outputBaseDir)
    : path.join(ROOT_DIR, 'exported-templates');
  const slug = safeSlug(spec.name || path.basename(resolvedSource));
  const exportDir = path.join(baseOutput, slug);
  const filesOutRoot = path.join(exportDir, 'files');

  await fs.mkdir(filesOutRoot, { recursive: true });

  let requestedFiles = Array.isArray(spec.files)
    ? spec.files.map((f) => String(f || '').trim()).filter(Boolean)
    : [];

  let skippedSensitive = 0;
  if (requestedFiles.length === 0) {
    const collected = await autoCollectTemplateFiles(resolvedSource, 25);
    requestedFiles = collected.files;
    skippedSensitive += collected.sensitiveSkipped;
  }

  const copiedFiles = [];
  let redactedCount = 0;

  for (const relRaw of requestedFiles) {
    const cleanRel = relRaw.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!cleanRel || cleanRel.includes('..') || path.isAbsolute(cleanRel)) {
      throw new Error(`Invalid relative file path in template spec: ${relRaw}`);
    }

    const srcFile = path.resolve(resolvedSource, cleanRel);
    if (!isInsideDir(resolvedSource, srcFile)) {
      throw new Error(`Path traversal rejected: ${relRaw}`);
    }

    const lst = await fs.lstat(srcFile).catch(() => null);
    if (!lst || lst.isSymbolicLink() || !lst.isFile()) continue;
    const realFile = await fs.realpath(srcFile).catch(() => null);
    if (!realFile || !isInsideDir(realSource, realFile)) {
      throw new Error(`Symlink escape rejected: ${relRaw}`);
    }

    const baseName = path.basename(srcFile);
    if (isSensitiveFilename(cleanRel, baseName)) {
      skippedSensitive += 1;
      continue;
    }

    const ext = path.extname(baseName).toLowerCase();
    if (EXPORT_BINARY_EXTS.has(ext) || lst.size > 500_000) continue;

    const rawText = await fs.readFile(realFile, 'utf8').catch(() => null);
    if (rawText === null || rawText.includes('\u0000')) continue;

    const { cleaned: cleanText, count: redactions } = redactSecrets(rawText);
    redactedCount += redactions;

    const destFile = path.resolve(filesOutRoot, cleanRel);
    if (!isInsideDir(filesOutRoot, destFile)) {
      throw new Error(`Destination path traversal rejected: ${relRaw}`);
    }
    await fs.mkdir(path.dirname(destFile), { recursive: true });
    await fs.writeFile(destFile, cleanText, 'utf8');
    copiedFiles.push(cleanRel);
  }

  const handoffSpec = { ...spec, files: copiedFiles };
  const handoffPrompt = buildHandoffPrompt(handoffSpec);

  const sourceProjectLabel = spec.sourceProject || path.basename(resolvedSource);
  const blueprintLines = [
    `# Template Blueprint: ${spec.name || slug}`,
    '',
    `- **Source Project:** ${sourceProjectLabel}`,
    `- **Category:** ${spec.category || spec.projectType || 'module'}`,
    `- **Exported At:** ${new Date().toISOString()}`,
    `- **Files Exported:** ${copiedFiles.length}`,
    `- **Sensitive Files Skipped:** ${skippedSensitive}`,
    `- **Inline Secrets Redacted:** ${redactedCount}`,
    '',
    '## Summary',
    spec.summary || spec.concept || 'Extracted reusable system template.',
    '',
    '## Files Included',
    ...copiedFiles.map((f) => `- \`files/${f}\``)
  ];
  if (spec.integrationNotes) {
    blueprintLines.push('', '## Integration Notes', spec.integrationNotes);
  }

  const manifest = {
    name: spec.name || slug,
    slug,
    category: spec.category || spec.projectType || 'module',
    sourceProject: sourceProjectLabel,
    summary: spec.summary || spec.concept || '',
    dependencies: spec.dependencies || [],
    envVars: spec.envVars || [],
    onlineServices: spec.onlineServices || [],
    techStack: spec.techStack || [],
    files: copiedFiles,
    skippedSensitive,
    redactedCount,
    exportedAt: new Date().toISOString()
  };

  await Promise.all([
    fs.writeFile(path.join(exportDir, 'TEMPLATE_BLUEPRINT.md'), blueprintLines.join('\n'), 'utf8'),
    fs.writeFile(path.join(exportDir, 'SONNET_HANDOFF_PROMPT.md'), handoffPrompt, 'utf8'),
    fs.writeFile(path.join(exportDir, 'template.manifest.json'), JSON.stringify(manifest, null, 2), 'utf8')
  ]);

  return {
    ok: true,
    exportDir,
    slug,
    filesCopied: copiedFiles.length,
    files: copiedFiles,
    skippedSensitive,
    redactedCount,
    handoffPrompt
  };
}
