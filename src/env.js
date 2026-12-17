import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');
export const ENV_PATH = path.join(ROOT_DIR, '.env');

/**
 * Parse a .env file contents into key-value pairs without external dependencies.
 */
export function parseEnvText(raw) {
  const result = {};
  if (!raw) return result;
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    let val = trimmed.slice(eqIndex + 1).trim();
    if (val.startsWith('"') && val.endsWith('"') && val.length >= 2) {
      val = val.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    } else if (val.startsWith("'") && val.endsWith("'") && val.length >= 2) {
      val = val.slice(1, -1);
    }
    result[key] = val;
  }
  return result;
}

/**
 * Mask a secret key for safe UI/API status responses.
 */
export function maskKey(key) {
  if (!key || typeof key !== 'string') return '';
  const clean = key.trim();
  if (!clean) return '';
  if (clean.length <= 8) return '****';
  return `${clean.slice(0, 4)}...${clean.slice(-4)}`;
}

function formatEnvValue(val) {
  const sanitized = String(val).replace(/[\r\n]/g, '').trim();
  if (/[\s#"']/.test(sanitized)) {
    const escaped = sanitized.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    return `"${escaped}"`;
  }
  return sanitized;
}

/**
 * Read current configuration merging .env file and process.env.
 */
export async function getConfig() {
  let fileEnv = {};
  try {
    const raw = await fs.readFile(ENV_PATH, 'utf8');
    fileEnv = parseEnvText(raw);
  } catch {
    // .env may not exist yet
  }

  const subqApiKey = (process.env.SUBQ_API_KEY || fileEnv.SUBQ_API_KEY || '').trim();
  const githubToken = (process.env.GITHUB_TOKEN || fileEnv.GITHUB_TOKEN || '').trim();
  const portRaw = process.env.PORT || fileEnv.PORT || '4173';
  const parsedPort = Number.parseInt(portRaw, 10);
  const port = Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535 ? parsedPort : 4173;

  return {
    subqApiKey,
    githubToken,
    port,
    hasSubqKey: Boolean(subqApiKey),
    hasGithubToken: Boolean(githubToken),
    subqKeyMasked: maskKey(subqApiKey),
    githubTokenMasked: maskKey(githubToken)
  };
}

let envWriteQueue = Promise.resolve();

/**
 * Persist updated keys into .env atomically and mirror into process.env in memory.
 * Passing empty string "" deletes the key from both .env and process.env.
 */
export function saveEnvValues(updates = {}) {
  const run = async () => {
    let existing = {};
    try {
      const raw = await fs.readFile(ENV_PATH, 'utf8');
      existing = parseEnvText(raw);
    } catch {
      // create fresh .env
    }

    const next = { ...existing };
    for (const [k, v] of Object.entries(updates)) {
      if (v === undefined || v === null) continue;
      const clean = String(v).replace(/[\r\n]/g, '').trim();
      if (clean === '') {
        delete next[k];
        delete process.env[k];
      } else {
        next[k] = clean;
        process.env[k] = clean;
      }
    }

    if (!next.PORT) next.PORT = '4173';

    const lines = [
      '# RepoAtlas local configuration (never commit this file)',
      ...Object.entries(next).map(([k, v]) => `${k}=${formatEnvValue(v)}`)
    ];
    const tmpPath = `${ENV_PATH}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
    await fs.writeFile(tmpPath, `${lines.join('\n')}\n`, { encoding: 'utf8', mode: 0o600 });
    if (process.platform !== 'win32') {
      await fs.chmod(tmpPath, 0o600).catch(() => {});
    }
    await fs.rename(tmpPath, ENV_PATH);
    return getConfig();
  };
  const nextPromise = envWriteQueue.then(run, run);
  envWriteQueue = nextPromise.catch(() => {});
  return nextPromise;
}
