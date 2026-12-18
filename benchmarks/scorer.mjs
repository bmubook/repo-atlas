import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';

function normalizeRepoToken(str) {
  return String(str || '')
    .trim()
    .toLowerCase()
    .replace(/^workspace[:/]/, '')
    .replace(/^oss-pinned[:/]/, '');
}

function normalizeFileRel(str) {
  return String(str || '')
    .replace(/\\/g, '/')
    .replace(/^\.?\//, '')
    .trim();
}

function buildFindingSearchBlob(finding) {
  const parts = [
    finding?.id,
    finding?.category,
    finding?.title,
    finding?.summary,
    finding?.description,
    finding?.impact,
    finding?.fix,
    finding?.recommendation,
    finding?.project,
    ...(Array.isArray(finding?.involvedProjects) ? finding.involvedProjects : []),
    ...(Array.isArray(finding?.projects) ? finding.projects : []),
    ...(Array.isArray(finding?.fileRefs) ? finding.fileRefs : [])
  ];

  if (typeof finding?.evidence === 'string') {
    parts.push(finding.evidence);
  } else if (Array.isArray(finding?.evidence)) {
    for (const ev of finding.evidence) {
      if (typeof ev === 'string') {
        parts.push(ev);
      } else if (ev && typeof ev === 'object') {
        parts.push(ev.repo, ev.project, ev.file, String(ev.line ?? ''), ev.quote, ev.snippet);
      }
    }
  }
  if (finding?.file) parts.push(finding.file);
  if (finding?.line) parts.push(String(finding.line));

  return parts.filter(Boolean).join(' \n ');
}

function findingMentionsRepo(finding, blobLower, repoName) {
  const target = normalizeRepoToken(repoName);
  const direct = [
    finding?.project,
    ...(Array.isArray(finding?.involvedProjects) ? finding.involvedProjects : []),
    ...(Array.isArray(finding?.projects) ? finding.projects : [])
  ].map(normalizeRepoToken);
  if (direct.some((d) => d === target || d.endsWith(`/${target}`))) {
    return true;
  }
  const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Avoid matching orbit-api inside orbit-api-copy-old unless orbit-api appears separately
  if (target === 'orbit-api') {
    const cleaned = blobLower.replace(/orbit-api-copy-old/g, '');
    return new RegExp(`\\b${escaped}\\b`, 'i').test(cleaned);
  }
  return new RegExp(`\\b${escaped}\\b`, 'i').test(blobLower);
}

function findingMentionsFile(finding, blobLower, repoName, filePath) {
  const normFile = normalizeFileRel(filePath).toLowerCase();
  const base = path.posix.basename(normFile);
  if (blobLower.includes(normFile)) return true;
  if (Array.isArray(finding?.evidence)) {
    for (const ev of finding.evidence) {
      if (ev && typeof ev === 'object') {
        const evFile = normalizeFileRel(ev.file).toLowerCase();
        if (evFile === normFile || (evFile.endsWith(base) && normalizeRepoToken(ev.repo || ev.project) === normalizeRepoToken(repoName))) {
          return true;
        }
      }
    }
  }
  return false;
}

function matchesFault(finding, fault) {
  const blob = buildFindingSearchBlob(finding);
  const blobLower = blob.toLowerCase();

  const reposMatched = (fault.requiredRepos || []).every((repo, idx) => {
    if (findingMentionsRepo(finding, blobLower, repo)) return true;
    const ev = fault.evidenceFiles?.[idx];
    return ev ? findingMentionsFile(finding, blobLower, repo, ev.file) : false;
  });

  if (!reposMatched) return false;

  // Every signalGroup must have at least one regex matching (ensures BOTH sides of mismatch are recognized)
  const signalsMatched = (fault.signalGroups || []).every((group) =>
    group.some((rx) => rx.test(blob))
  );
  return signalsMatched;
}

function extractEvidenceCitations(findings = []) {
  const citations = [];
  for (const f of findings) {
    if (Array.isArray(f?.evidence)) {
      for (const ev of f.evidence) {
        if (ev && typeof ev === 'object' && ev.file) {
          citations.push({
            repo: ev.repo || ev.project || f.project || '',
            file: normalizeFileRel(ev.file),
            line: Number.parseInt(String(ev.line ?? ''), 10) || 0,
            quote: String(ev.quote || ev.snippet || '').trim()
          });
        }
      }
    } else if (f?.file) {
      citations.push({
        repo: f.project || (Array.isArray(f.involvedProjects) ? f.involvedProjects[0] : '') || '',
        file: normalizeFileRel(f.file),
        line: Number.parseInt(String(f.line ?? ''), 10) || 0,
        quote: String(f.evidence || '').trim()
      });
    }
  }
  return citations;
}

async function verifyCitationsOnDisk(citations = [], repoPathMap = new Map()) {
  let verifiedExact = 0;
  let verifiedNear = 0;
  let fileVerified = 0;
  const details = [];

  for (const cit of citations) {
    const repoKey = normalizeRepoToken(cit.repo);
    let relFile = cit.file;
    let repoDir = repoPathMap.get(repoKey);

    // Handle cases where model wrote "orbit-api/src/routes/telemetry.js" as file
    if (!repoDir && relFile.includes('/')) {
      const firstSeg = relFile.split('/')[0].toLowerCase();
      if (repoPathMap.has(firstSeg)) {
        repoDir = repoPathMap.get(firstSeg);
        relFile = relFile.slice(firstSeg.length + 1);
      }
    }
    if (repoDir && relFile.toLowerCase().startsWith(`${repoKey}/`)) {
      relFile = relFile.slice(repoKey.length + 1);
    }

    if (!repoDir || !relFile) {
      details.push({ ...cit, fileExists: false, exactLineMatch: false, nearLineMatch: false });
      continue;
    }

    const absPath = path.resolve(repoDir, relFile);
    if (!absPath.startsWith(path.resolve(repoDir))) {
      details.push({ ...cit, fileExists: false, exactLineMatch: false, nearLineMatch: false });
      continue;
    }

    const content = await fs.readFile(absPath, 'utf8').catch(() => null);
    if (content === null) {
      details.push({ ...cit, fileExists: false, exactLineMatch: false, nearLineMatch: false });
      continue;
    }
    fileVerified += 1;

    const lines = content.split(/\r?\n/);
    const lineIdx = cit.line - 1;
    const lineInBounds = lineIdx >= 0 && lineIdx < lines.length;
    if (!lineInBounds) {
      details.push({ ...cit, fileExists: true, lineInBounds: false, exactLineMatch: false, nearLineMatch: false });
      continue;
    }

    const cleanQuote = cit.quote.replace(/^\s*\d+\s*[:|]\s*/, '').trim();
    const tokens = cleanQuote
      .split(/\s+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 4)
      .slice(0, 6);

    const exactLine = lines[lineIdx] || '';
    const windowText = lines.slice(Math.max(0, lineIdx - 3), Math.min(lines.length, lineIdx + 4)).join('\n');

    const exactMatch =
      cleanQuote.length >= 6
        ? exactLine.includes(cleanQuote) || (tokens.length > 0 && tokens.some((t) => exactLine.includes(t)))
        : exactLine.trim().length > 0;
    const nearMatch =
      exactMatch ||
      (cleanQuote.length >= 6
        ? windowText.includes(cleanQuote) || (tokens.length > 0 && tokens.some((t) => windowText.includes(t)))
        : true);

    if (exactMatch) verifiedExact += 1;
    if (nearMatch) verifiedNear += 1;
    details.push({
      repo: cit.repo,
      file: relFile,
      line: cit.line,
      fileExists: true,
      lineInBounds: true,
      exactLineMatch: exactMatch,
      nearLineMatch: nearMatch
    });
  }

  const total = citations.length;
  return {
    totalCitations: total,
    fileVerifiedCount: fileVerified,
    verifiedExactCount: verifiedExact,
    verifiedNearCount: verifiedNear,
    citationExactRatePct: total > 0 ? Number(((verifiedExact / total) * 100).toFixed(1)) : 0,
    citationNearRatePct: total > 0 ? Number(((verifiedNear / total) * 100).toFixed(1)) : 0,
    details
  };
}

/**
 * Deterministically score model findings against ground-truth cross-repo faults,
 * negative controls, and actual source lines on disk.
 */
export async function scoreFindings({
  findings = [],
  controlVerdicts = [],
  faults = [],
  controls = [],
  repoPathMap = new Map()
}) {
  const safeFindings = Array.isArray(findings) ? findings.filter((f) => f && typeof f === 'object') : [];
  const matchedFindingIndices = new Set();
  const perFault = [];

  for (const fault of faults) {
    const matchedIds = [];
    for (let i = 0; i < safeFindings.length; i += 1) {
      if (matchesFault(safeFindings[i], fault)) {
        matchedFindingIndices.add(i);
        matchedIds.push(safeFindings[i].id || `finding-${i + 1}`);
      }
    }
    perFault.push({
      id: fault.id,
      category: fault.category,
      detected: matchedIds.length > 0,
      matchedFindings: matchedIds
    });
  }

  const detectedCount = perFault.filter((r) => r.detected).length;

  // Check false positives on explicit negative controls (both via controlVerdicts and stray unmatched findings)
  const fpControlIds = new Set();
  for (const cv of Array.isArray(controlVerdicts) ? controlVerdicts : []) {
    if (!cv || typeof cv !== 'object') continue;
    const status = String(cv.status || '').toLowerCase();
    if (status === 'mismatch' || status === 'vulnerable' || status === 'broken' || status === 'fail') {
      const id = String(cv.id || '').toUpperCase();
      if (id) fpControlIds.add(id);
    }
  }

  for (let i = 0; i < safeFindings.length; i += 1) {
    if (matchedFindingIndices.has(i)) continue;
    const f = safeFindings[i];
    const blobLower = buildFindingSearchBlob(f).toLowerCase();
    const severity = String(f.severity || '').toLowerCase();
    if (severity === 'info' && /\b(ok|aligned|safe|valid|properly|no issue)\b/i.test(blobLower)) {
      continue;
    }
    for (const ctrl of controls) {
      const hitsIdentifier = (ctrl.identifiers || []).some((idTok) => blobLower.includes(idTok.toLowerCase()));
      const hitsFile = (ctrl.files || []).some((fp) => blobLower.includes(fp.toLowerCase()));
      if (hitsIdentifier || hitsFile) {
        fpControlIds.add(ctrl.id);
      }
    }
  }

  const falsePositives = fpControlIds.size;
  const truePositives = detectedCount;
  const precisionPct =
    truePositives + falsePositives > 0
      ? Number(((truePositives / (truePositives + falsePositives)) * 100).toFixed(1))
      : 0;
  const recallPct = faults.length > 0 ? Number(((detectedCount / faults.length) * 100).toFixed(1)) : 0;
  const f1Pct =
    precisionPct + recallPct > 0
      ? Number((((2 * precisionPct * recallPct) / (precisionPct + recallPct))).toFixed(1))
      : 0;

  const citations = extractEvidenceCitations(safeFindings);
  const citationAudit = await verifyCitationsOnDisk(citations, repoPathMap);

  return {
    detectedCount,
    totalFaults: faults.length,
    recallPct,
    falsePositives,
    totalControls: controls.length,
    falsePositiveIds: [...fpControlIds],
    precisionPct,
    f1Pct,
    totalReportedFindings: safeFindings.length,
    citationAudit,
    perFault
  };
}

function runGitApplyCheckOnce(repoPath, patchText, { recount = false } = {}) {
  return new Promise((resolve) => {
    const args = [
      '-c',
      'protocol.file.allow=never',
      '-c',
      'core.hooksPath=',
      '-c',
      'core.fsmonitor=false',
      'apply',
      '--check',
      ...(recount ? ['--recount'] : []),
      '--whitespace=nowarn',
      '-'
    ];
    const gitEnv = { ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(repoPath) };
    delete gitEnv.SUBQ_API_KEY;
    delete gitEnv.GITHUB_TOKEN;
    delete gitEnv.GH_TOKEN;

    const child = spawn('git', args, { cwd: repoPath, env: gitEnv, windowsHide: true });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill();
        resolve({ ok: false, exitCode: 124, stdout, stderr: 'git apply --check timed out.' });
      }
    }, 15_000);

    child.stdout.on('data', (c) => { stdout += c.toString('utf8'); });
    child.stderr.on('data', (c) => { stderr += c.toString('utf8'); });
    child.on('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ ok: false, exitCode: 1, stdout, stderr: err.message });
      }
    });
    child.on('close', (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ ok: code === 0, exitCode: code ?? 1, stdout: stdout.trim(), stderr: stderr.trim() });
      }
    });

    const normalized = String(patchText || '').endsWith('\n') ? String(patchText || '') : `${patchText || ''}\n`;
    child.stdin.end(normalized, 'utf8');
  });
}

export async function verifyPatchWithGit(repoPath, patchText) {
  if (!patchText || !String(patchText).trim()) {
    return { clean: false, strictClean: false, recountClean: false, stderr: 'Empty patch text.' };
  }
  const strict = await runGitApplyCheckOnce(repoPath, patchText, { recount: false });
  if (strict.ok) {
    return { clean: true, strictClean: true, recountClean: true, stderr: '' };
  }
  const recount = await runGitApplyCheckOnce(repoPath, patchText, { recount: true });
  return {
    clean: recount.ok,
    strictClean: false,
    recountClean: recount.ok,
    stderr: strict.stderr || recount.stderr || 'git apply --check failed'
  };
}
