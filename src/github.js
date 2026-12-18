import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { ROOT_DIR } from './env.js';
import { inspectLocalProject } from './discovery.js';

const execFileAsync = promisify(execFile);

export const CLONE_CACHE_DIR = path.join(ROOT_DIR, '.repoatlas-cache', 'clones');
const inFlightClones = new Map();

function awaitWithAbort(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) {
    const err = new Error('Request cancelled.');
    err.name = 'AbortError';
    return Promise.reject(err);
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      const err = new Error('Request cancelled.');
      err.name = 'AbortError';
      reject(err);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (val) => {
        signal.removeEventListener('abort', onAbort);
        resolve(val);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

/**
 * Safely check if GitHub CLI (gh) is authenticated and return an in-memory token.
 */
export function getGhCliToken() {
  try {
    const token = execFileSync('gh', ['auth', 'token'], {
      timeout: 3000,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim();
    return token || '';
  } catch {
    return '';
  }
}

export async function getGhCliTokenAsync() {
  try {
    const { stdout } = await execFileAsync('gh', ['auth', 'token'], {
      timeout: 3000,
      encoding: 'utf8',
      windowsHide: true
    });
    return String(stdout || '').trim();
  } catch {
    return '';
  }
}

export function estimateGithubRepoTokens(sizeKb) {
  const kb = Math.max(0, Number(sizeKb) || 0);
  if (kb <= 0) return 1500;
  let est;
  if (kb <= 2000) {
    est = Math.round(kb * 95);
  } else if (kb <= 20_000) {
    est = 190_000 + Math.round((kb - 2000) * 35);
  } else {
    est = 820_000 + Math.round((kb - 20_000) * 12);
  }
  return Math.max(500, Math.min(2_500_000, est));
}

function normalizeRepo(raw) {
  return {
    id: `gh:${raw.full_name}`,
    fullName: raw.full_name,
    name: raw.name,
    visibility: raw.private ? 'private' : 'public',
    archived: Boolean(raw.archived),
    fork: Boolean(raw.fork),
    language: raw.language || 'Unknown',
    description: raw.description || '',
    defaultBranch: raw.default_branch || 'main',
    pushedAt: raw.pushed_at,
    updatedAt: raw.updated_at,
    openIssues: raw.open_issues_count ?? 0,
    stars: raw.stargazers_count ?? 0,
    sizeKb: Math.max(0, Number(raw.size) || 0),
    estimatedTokens: estimateGithubRepoTokens(raw.size),
    htmlUrl: raw.html_url,
    cloneUrl: raw.clone_url
  };
}

export function isValidGithubFullName(fullName) {
  if (!fullName || typeof fullName !== 'string') return false;
  if (fullName.includes('\\') || fullName.includes('..')) return false;
  const parts = fullName.split('/');
  if (parts.length !== 2) return false;
  const [owner, repo] = parts;
  if (!owner || !repo || owner === '.' || owner === '..' || repo === '.' || repo === '..') return false;
  return /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(owner) && /^[A-Za-z0-9_.-]+$/.test(repo);
}

/**
 * Fetch GitHub repositories with pagination (up to 5 pages / 500 repos),
 * supporting authenticated accounts (owner + collaborator + org) or public usernames.
 */
export async function fetchGithubRepos({ token = '', username = '', useGhCli = true, signal = null } = {}) {
  let effectiveToken = token?.trim() || '';
  let authSource = effectiveToken ? 'token' : 'none';

  if (!effectiveToken && useGhCli && !username?.trim()) {
    effectiveToken = await getGhCliTokenAsync();
    if (effectiveToken) authSource = 'gh_cli';
  }

  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'RepoAtlas/1.0'
  };

  let baseUrl;
  if (effectiveToken && !username?.trim()) {
    baseUrl = 'https://api.github.com/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator,organization_member';
    headers.Authorization = `Bearer ${effectiveToken}`;
  } else if (username?.trim()) {
    const cleanUser = username.trim().replace(/^@/, '');
    baseUrl = `https://api.github.com/users/${encodeURIComponent(cleanUser)}/repos?per_page=100&sort=updated`;
    if (effectiveToken) {
      headers.Authorization = `Bearer ${effectiveToken}`;
    }
  } else {
    throw new Error('Provide a GitHub username or configure GITHUB_TOKEN / gh CLI.');
  }

  const allRaw = [];
  for (let page = 1; page <= 5; page += 1) {
    const fetchSignal = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(25_000)])
      : AbortSignal.timeout(25_000);
    const res = await fetch(`${baseUrl}&page=${page}`, { headers, signal: fetchSignal });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`GitHub API error (${res.status}): ${body.slice(0, 200)}`);
    }
    const items = await res.json();
    if (!Array.isArray(items) || items.length === 0) break;
    allRaw.push(...items);
    if (items.length < 100) break;
  }

  const repos = allRaw.map(normalizeRepo);

  return {
    repos,
    authSource,
    totalCount: repos.length
  };
}

/**
 * Extract owner/repo slug cleanly from any GitHub URL or shorthand.
 */
export function parseGithubRepoInput(input) {
  const raw = String(input || '').trim();
  if (!raw) throw new Error('Provide a GitHub repository URL or owner/repo.');

  let cleaned = raw;
  const sshMatch = cleaned.match(/^git@github\.com:([^/\s]+\/[^/\s?#]+)/i);
  if (sshMatch) {
    cleaned = sshMatch[1];
  } else {
    cleaned = cleaned.replace(/^https?:\/\/(?:www\.)?github\.com\//i, '');
    cleaned = cleaned.replace(/^(?:www\.)?github\.com\//i, '');
  }

  cleaned = cleaned.replace(/[?#].*$/, '').replace(/^\/+|\/+$/g, '');
  const parts = cleaned.split('/').filter(Boolean);
  if (parts.length < 2) {
    throw new Error('Invalid GitHub repository format. Use https://github.com/owner/repo or owner/repo.');
  }
  const owner = parts[0];
  const repo = parts[1].replace(/\.git$/i, '');
  const slug = `${owner}/${repo}`;
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(slug)) {
    throw new Error('Invalid GitHub repository owner or name.');
  }
  return slug;
}

/**
 * Fetch metadata for a single GitHub repository by URL or owner/repo.
 */
export async function fetchSingleGithubRepo({ repoInput, token = '', useGhCli = true, signal = null } = {}) {
  const slug = parseGithubRepoInput(repoInput);
  let effectiveToken = token?.trim() || '';
  let authSource = effectiveToken ? 'token' : 'public';

  if (!effectiveToken && useGhCli) {
    const cliTok = await getGhCliTokenAsync();
    if (cliTok) {
      effectiveToken = cliTok;
      authSource = 'gh_cli';
    }
  }

  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'RepoAtlas/1.0'
  };
  if (effectiveToken) {
    headers.Authorization = `Bearer ${effectiveToken}`;
  }

  const fetchSignal = signal
    ? AbortSignal.any([signal, AbortSignal.timeout(25_000)])
    : AbortSignal.timeout(25_000);
  const res = await fetch(`https://api.github.com/repos/${slug}`, { headers, signal: fetchSignal });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`GitHub API error (${res.status}): ${body.slice(0, 200)}`);
  }
  const raw = await res.json();
  return {
    repo: normalizeRepo(raw),
    authSource
  };
}

/**
 * Reconcile remote GitHub repos with discovered local projects.
 */
export function reconcileWithLocal(githubRepos = [], localProjects = []) {
  const bySlug = new Map();
  const byName = new Map();

  for (const lp of localProjects) {
    if (lp.githubSlug) bySlug.set(lp.githubSlug.toLowerCase(), lp);
    byName.set(lp.name.toLowerCase(), lp);
  }

  const matchedLocalIds = new Set();

  const annotatedGithub = githubRepos.map((repo) => {
    const localMatch =
      bySlug.get(repo.fullName.toLowerCase()) ||
      byName.get(repo.name.toLowerCase()) ||
      null;

    let syncState = 'github_only';
    if (repo.archived) {
      syncState = 'archived';
    } else if (localMatch) {
      matchedLocalIds.add(localMatch.id);
      syncState = localMatch.dirtyCount > 0 ? 'dirty_local' : 'synced';
    }

    return {
      ...repo,
      syncState,
      localPath: localMatch ? localMatch.path : null,
      aiTools: localMatch ? localMatch.aiTools : []
    };
  });

  const localOnly = localProjects
    .filter((lp) => !matchedLocalIds.has(lp.id))
    .map((lp) => ({
      ...lp,
      syncState: 'local_only'
    }));

  return {
    githubRepos: annotatedGithub,
    localOnly,
    summary: {
      totalGithub: annotatedGithub.length,
      publicCount: annotatedGithub.filter((r) => r.visibility === 'public').length,
      privateCount: annotatedGithub.filter((r) => r.visibility === 'private').length,
      archivedCount: annotatedGithub.filter((r) => r.archived).length,
      syncedCount: annotatedGithub.filter((r) => r.syncState === 'synced').length,
      dirtyLocalCount: annotatedGithub.filter((r) => r.syncState === 'dirty_local').length,
      githubOnlyCount: annotatedGithub.filter((r) => r.syncState === 'github_only').length,
      localOnlyCount: localOnly.length
    }
  };
}

function buildGitAuthEnv(token) {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
  delete env.SUBQ_API_KEY;
  delete env.GITHUB_TOKEN;
  delete env.GH_TOKEN;
  if (token) {
    const basic = Buffer.from(`x-access-token:${token}`, 'utf8').toString('base64');
    env.GIT_CONFIG_COUNT = '1';
    env.GIT_CONFIG_KEY_0 = 'http.https://github.com/.extraheader';
    env.GIT_CONFIG_VALUE_0 = `AUTHORIZATION: basic ${basic}`;
  }
  return env;
}

/**
 * Shallow-clone or refresh selected GitHub repositories into .repoatlas-cache/clones/<owner>__<repo>.
 * Credentials are passed via process environment variables scoped to github.com so they never leak.
 * Runs with bounded concurrency, supports AbortSignal cancellation, and reports per-repo progress.
 */
export async function cloneGithubRepos(
  repos = [],
  { token = '', cacheDir = CLONE_CACHE_DIR, onProgress = null, signal = null, concurrency = 4 } = {}
) {
  const resolvedCacheRoot = path.resolve(cacheDir);
  await fs.mkdir(resolvedCacheRoot, { recursive: true });
  const effectiveToken = token?.trim() || (await getGhCliTokenAsync());
  const gitEnv = buildGitAuthEnv(effectiveToken);

  const validRepos = [];
  for (const repo of repos) {
    const fullName = String(typeof repo === 'string' ? repo : repo?.fullName || '').trim();
    if (!isValidGithubFullName(fullName)) continue;
    // Always derive HTTPS clone URL from validated owner/repo to prevent argument/host injection
    validRepos.push({
      fullName,
      cloneUrl: `https://github.com/${fullName}.git`
    });
  }
  if (validRepos.length === 0) return [];

  const results = new Array(validRepos.length);
  let nextIdx = 0;
  let completedCount = 0;
  const workerCount = Math.min(Math.max(1, Number(concurrency) || 4), validRepos.length);

  async function worker() {
    while (true) {
      if (signal?.aborted) {
        const err = new Error('Request cancelled.');
        err.name = 'AbortError';
        throw err;
      }
      const idx = nextIdx;
      nextIdx += 1;
      if (idx >= validRepos.length) break;

      const { fullName, cloneUrl } = validRepos[idx];
      const safeDirName = fullName.replace('/', '__');
      const targetDir = path.resolve(resolvedCacheRoot, safeDirName);
      const relCheck = path.relative(resolvedCacheRoot, targetDir);
      if (!relCheck || relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
        throw new Error(`Unsafe clone cache target rejected for ${fullName}.`);
      }

      const syncSingleRepo = async () => {
        let exists = await fs
          .stat(path.join(targetDir, '.git'))
          .then((s) => s.isDirectory())
          .catch(() => false);

        if (exists) {
          const validTree = await execFileAsync(
            'git',
            ['-c', 'protocol.file.allow=never', '-c', 'core.hooksPath=', '-c', 'core.fsmonitor=false', 'rev-parse', '--is-inside-work-tree'],
            { cwd: targetDir, timeout: 5_000, env: gitEnv, windowsHide: true }
          )
            .then(({ stdout }) => String(stdout || '').trim() === 'true')
            .catch(() => false);
          if (!validTree) exists = false;
        }

        onProgress?.({
          current: completedCount + 1,
          total: validRepos.length,
          repo: fullName,
          action: exists ? 'refresh' : 'clone'
        });

        if (!exists) {
          await fs.rm(targetDir, { recursive: true, force: true }).catch(() => {});
          try {
            const cloneArgs = [
              'clone',
              '--depth',
              '1',
              '--single-branch',
              '--no-recurse-submodules',
              '-c',
              'protocol.file.allow=never',
              '-c',
              'core.hooksPath=',
              '-c',
              'core.fsmonitor=false'
            ];
            if (process.platform === 'win32') {
              cloneArgs.push('-c', 'core.longpaths=true');
            }
            cloneArgs.push('--', cloneUrl, targetDir);
            await execFileAsync('git', cloneArgs, {
              timeout: 180_000,
              env: gitEnv,
              windowsHide: true
            });
          } catch (err) {
            if (err?.code === 'ENOENT') {
              throw new Error('Git CLI is not installed or not in PATH.');
            }
            if (err?.killed || /timed out|ETIMEDOUT/i.test(String(err?.message || ''))) {
              throw new Error(`GitHub clone timed out for ${fullName}.`);
            }
            throw err;
          }
        } else {
          // Warm cache: skip git fetch if refreshed within the last 10 minutes
          const headStat = await fs
            .stat(path.join(targetDir, '.git', 'FETCH_HEAD'))
            .catch(() => fs.stat(path.join(targetDir, '.git', 'HEAD')).catch(() => null));
          const isWarm = Boolean(headStat && Date.now() - headStat.mtimeMs < 10 * 60 * 1000);
          if (!isWarm) {
            try {
              await execFileAsync(
                'git',
                ['-c', 'protocol.file.allow=never', '-c', 'core.hooksPath=', '-c', 'core.fsmonitor=false', 'fetch', '--depth', '1', 'origin'],
                {
                  cwd: targetDir,
                  timeout: 30_000,
                  env: gitEnv,
                  windowsHide: true
                }
              );
              await execFileAsync(
                'git',
                ['-c', 'protocol.file.allow=never', '-c', 'core.hooksPath=', '-c', 'core.fsmonitor=false', 'reset', '--hard', 'FETCH_HEAD'],
                {
                  cwd: targetDir,
                  timeout: 5_000,
                  env: gitEnv,
                  windowsHide: true
                }
              );
            } catch {
              // offline fallback to cached copy
            }
          }
        }
        return exists;
      };

      const lockKey = targetDir.toLowerCase();
      let p = inFlightClones.get(lockKey);
      if (!p) {
        p = syncSingleRepo().finally(() => {
          inFlightClones.delete(lockKey);
        });
        inFlightClones.set(lockKey, p);
      }
      const exists = await awaitWithAbort(p, signal);

      if (signal?.aborted) {
        const err = new Error('Request cancelled.');
        err.name = 'AbortError';
        throw err;
      }

      const inspected = await inspectLocalProject(targetDir, 'github');
      const repoShortName = fullName.split('/')[1] || inspected.name;
      inspected.name = repoShortName;
      inspected.fullName = fullName;
      inspected.githubSlug = fullName;
      inspected.id = `gh:${fullName}`;
      results[idx] = inspected;
      completedCount += 1;
      onProgress?.({
        current: completedCount,
        total: validRepos.length,
        repo: fullName,
        action: exists ? 'refresh' : 'clone'
      });
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results.filter(Boolean);
}
