#!/usr/bin/env node
import fsSync from 'node:fs';
import path from 'node:path';
import { getConfig } from './src/env.js';
import {
  getSuggestedRoots,
  discoverLocalProjects,
  discoverFromAppRegistries,
  detectProjectDuplicates,
  inspectLocalProject
} from './src/discovery.js';
import { fetchGithubRepos, reconcileWithLocal } from './src/github.js';
import { packProjects, planContextBatches } from './src/packer.js';
import { analyzePortfolio, inspectSingleRepo } from './src/savant.js';
import { startServer } from './server.js';

const PKG_VERSION = (() => {
  try {
    return JSON.parse(fsSync.readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version || '1.1.0';
  } catch {
    return '1.1.0';
  }
})();

const NODE_MAJOR = Number.parseInt(String(process.versions.node || '').split('.')[0], 10);
if (Number.isFinite(NODE_MAJOR) && NODE_MAJOR < 20) {
  console.error(`RepoAtlas requires Node.js >= 20.0.0 (detected v${process.versions.node}). Download Node.js LTS from https://nodejs.org`);
  process.exit(1);
}

function parseFlags(argv) {
  const positional = [];
  const flags = {
    lang: 'en',
    effort: null,
    json: false,
    port: null,
    open: true,
    appMode: false,
    help: false,
    version: false
  };
  const takeValue = (idx, flagName) => {
    const val = argv[idx + 1];
    if (!val || val.startsWith('-')) {
      throw new Error(`Missing value for ${flagName}`);
    }
    return val;
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') flags.help = true;
    else if (arg === '-v' || arg === '--version') flags.version = true;
    else if (arg === '--json') flags.json = true;
    else if (arg === '--no-open') flags.open = false;
    else if (arg === '--open') flags.open = true;
    else if (arg === '--app') {
      flags.appMode = true;
      flags.open = true;
    } else if (arg === '--port') {
      const val = takeValue(i, '--port');
      const p = Number.parseInt(val, 10);
      if (!Number.isInteger(p) || String(p) !== String(val).trim() || p < 1 || p > 65535) {
        throw new Error(`Invalid --port value: ${val} (expected integer 1-65535)`);
      }
      flags.port = p;
      i += 1;
    } else if (arg === '--lang') {
      const val = takeValue(i, '--lang');
      if (!['en', 'ar', 'fr', 'es'].includes(val)) {
        throw new Error(`Invalid --lang value: ${val} (expected en|ar|fr|es)`);
      }
      flags.lang = val;
      i += 1;
    } else if (arg === '--effort') {
      const val = takeValue(i, '--effort');
      if (!['low', 'high'].includes(val)) {
        throw new Error(`Invalid --effort value: ${val} (expected low|high)`);
      }
      flags.effort = val;
      i += 1;
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}. Run "repo-atlas --help" for usage.`);
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

function printHelp() {
  console.log(`
RepoAtlas CLI v${PKG_VERSION} — Zero-RAG Multi-Repo & AI-Tool Portfolio Brain (SubQ Savant 1.4)

Usage:
  repo-atlas [start|ui] [--port 4173] [--app] [--no-open]
  repo-atlas discover [dirPath] [--json]
  repo-atlas github [username] [--json]
  repo-atlas portfolio [dirPath] [--lang en|ar|fr|es] [--effort low|high] [--json]
  repo-atlas inspect <repoPath> [--lang en|ar|fr|es] [--effort low|high] [--json]
  repo-atlas [--version|-v] [--help|-h]

Quick launch (without installing):
  npx github:bmubook/repo-atlas
`);
}

async function main() {
  const args = process.argv.slice(2);
  const first = args[0];
  if (first === 'help') {
    printHelp();
    return;
  }

  const hasSubcommand = first && !first.startsWith('-');
  const command = hasSubcommand ? first : 'start';
  const restArgs = hasSubcommand ? args.slice(1) : args;
  const { positional, flags } = parseFlags(restArgs);
  if (flags.help) {
    printHelp();
    return;
  }
  if (flags.version) {
    console.log(`repo-atlas v${PKG_VERSION}`);
    return;
  }

  if (command === 'start' || command === 'ui') {
    await startServer({
      port: flags.port,
      open: flags.open,
      appMode: flags.appMode
    });
    return;
  }

  const cfg = await getConfig();

  if (command === 'discover') {
    const projects = positional[0]
      ? await discoverLocalProjects([path.resolve(positional[0])])
      : await discoverFromAppRegistries();
    if (flags.json) {
      console.log(JSON.stringify(projects, null, 2));
      return;
    }
    console.log(`\nDiscovered ${projects.length} local project(s):\n`);
    for (const p of projects) {
      console.log(
        `• ${p.name} (${p.fileCount} files, ~${p.estimatedTokens.toLocaleString()} tokens)` +
          ` | AI: ${p.aiTools.join(', ') || 'none'}` +
          ` | Stack: ${p.techStack.join(', ') || 'unknown'}` +
          ` | Git: ${p.branch || 'none'}${p.dirtyCount ? ` (${p.dirtyCount} dirty)` : ''}`
      );
    }
    return;
  }

  if (command === 'github') {
    const gh = await fetchGithubRepos({
      token: cfg.githubToken,
      username: positional[0] || '',
      useGhCli: true
    });
    const localProjects = await discoverFromAppRegistries();
    const matrix = reconcileWithLocal(gh.repos, localProjects);
    if (flags.json) {
      console.log(JSON.stringify(matrix, null, 2));
      return;
    }
    console.log(`\nGitHub Inventory (${matrix.summary.totalGithub} repos, auth: ${gh.authSource}):\n`);
    for (const r of matrix.githubRepos) {
      console.log(`• ${r.fullName} [${r.visibility}] [${r.syncState}] — ${r.language}`);
    }
    return;
  }

  if (command === 'portfolio') {
    const roots = positional[0]
      ? [path.resolve(positional[0])]
      : (await getSuggestedRoots()).filter((r) => r.tag === 'demo').map((r) => r.path);
    const projects = await discoverLocalProjects(roots);
    detectProjectDuplicates(projects);
    const plan = planContextBatches(projects, { budgetTokens: 3_500_000 });
    const batches = plan.batches.length > 0 ? plan.batches : [{ projects }];

    const batchResults = [];
    for (const batch of batches) {
      let budget = 3_500_000;
      let packed = null;
      let res = null;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        packed = await packProjects(batch.projects, {
          mode: 'portfolio',
          maxTokens: budget,
          includeLineNumbers: 'auto'
        });
        const sessionId = `cli-portfolio-${packed.contextHash}`;
        try {
          res = await analyzePortfolio({
            context: packed.context,
            projectsMeta: batch.projects,
            language: flags.lang,
            reasoningEffort: flags.effort || 'low',
            includeLineNumbers: Boolean(packed.includedLineNumbers),
            sessionId,
            apiKey: cfg.subqApiKey
          });
          break;
        } catch (err) {
          const isOverflowOrTimeout = /context window|exceed.*4194304|maximum context length|timed out|stalled|ceiling/i.test(
            String(err?.message || '')
          );
          if (isOverflowOrTimeout && attempt < 2) {
            budget = Math.max(250_000, Math.floor(budget * 0.55));
            continue;
          }
          throw err;
        }
      }
      batchResults.push({ packed, res });
    }

    const combined =
      batchResults.length === 1
        ? (() => {
            const { packed, res } = batchResults[0];
            const { baseMessages: _omit, ...cleanRes } = res;
            return { packStats: { ...packed, context: undefined }, ...cleanRes };
          })()
        : (() => {
            const analyses = batchResults.map((b) => b.res.analysis).filter(Boolean);
            const scores = analyses
              .map((a) => Number(a.portfolioScore))
              .filter(Number.isFinite);
            const totalCost = batchResults.reduce((acc, b) => acc + (Number(b.res.telemetry?.costUsd) || 0), 0);
            const totalTokens = batchResults.reduce((acc, b) => acc + (Number(b.packed.estimatedTokens) || 0), 0);
            return {
              packStats: {
                estimatedTokens: totalTokens,
                pctOfWindow: Number(((totalTokens / 4_194_304) * 100).toFixed(2)),
                batches: batchResults.length
              },
              analysis: {
                summary: `Merged report across ${batchResults.length} batches (${projects.length} projects).`,
                portfolioScore: scores.length ? Math.round(scores.reduce((a, s) => a + s, 0) / scores.length) : null,
                projects: analyses.flatMap((a) => a.projects || []),
                crossRepoPatterns: analyses.flatMap((a) => a.crossRepoPatterns || []),
                reusableSystems: analyses.flatMap((a) => a.reusableSystems || []),
                duplicateGroups: analyses.flatMap((a) => a.duplicateGroups || []),
                findings: analyses.flatMap((a) => a.findings || [])
              },
              telemetry: {
                model: batchResults[batchResults.length - 1].res.telemetry?.model || 'subq-savant-1.4',
                costUsd: Number(totalCost.toFixed(6))
              }
            };
          })();

    if (flags.json) {
      console.log(JSON.stringify(combined, null, 2));
      return;
    }
    console.log(
      `\n=== RepoAtlas Portfolio Brain (${combined.packStats.estimatedTokens.toLocaleString()} tokens, ${combined.packStats.pctOfWindow}% of 4M) ===`
    );
    console.log(combined.analysis.summary);
    console.log(`\nScore: ${combined.analysis.portfolioScore ?? '—'}/100 | Cost: $${combined.telemetry.costUsd}`);
    for (const p of combined.analysis.projects || []) {
      console.log(`\n[${String(p.status).toUpperCase()}] ${p.name} (${p.readinessPct ?? '—'}%) — ${p.summary}`);
    }
    return;
  }

  if (command === 'inspect') {
    if (!positional[0]) {
      throw new Error('Provide a repository path: repo-atlas inspect <repoPath>');
    }
    const proj = await inspectLocalProject(positional[0]);
    const packed = await packProjects([proj], { mode: 'single' });
    const sessionId = `cli-xray-${packed.contextHash}`;
    const res = await inspectSingleRepo({
      context: packed.context,
      projectMeta: proj,
      language: flags.lang,
      reasoningEffort: flags.effort || 'high',
      sessionId,
      apiKey: cfg.subqApiKey
    });
    if (flags.json) {
      const { baseMessages: _omit, ...cleanRes } = res;
      console.log(JSON.stringify({ packStats: { ...packed, context: undefined }, ...cleanRes }, null, 2));
      return;
    }
    console.log(`\n=== RepoAtlas Deep X-Ray: ${proj.name} (Health: ${res.analysis.healthScore}/100) ===`);
    console.log(res.analysis.summary);
    console.log(`\nFindings (${(res.analysis.findings || []).length}):`);
    for (const f of res.analysis.findings || []) {
      console.log(`- [${f.severity}] ${f.title} (${f.file}:${f.line})`);
    }
    return;
  }

  throw new Error(`Unknown command: ${command}`);
}

main().catch((err) => {
  console.error(`Error: ${err.message}`);
  process.exit(1);
});
