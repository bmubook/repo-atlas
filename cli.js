#!/usr/bin/env node
import path from 'node:path';
import { getConfig } from './src/env.js';
import {
  getSuggestedRoots,
  discoverLocalProjects,
  discoverFromAppRegistries,
  inspectLocalProject
} from './src/discovery.js';
import { fetchGithubRepos, reconcileWithLocal } from './src/github.js';
import { packProjects } from './src/packer.js';
import { analyzePortfolio, inspectSingleRepo } from './src/savant.js';
import { startServer } from './server.js';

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
    appMode: false
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') flags.json = true;
    else if (arg === '--no-open') flags.open = false;
    else if (arg === '--open') flags.open = true;
    else if (arg === '--app') {
      flags.appMode = true;
      flags.open = true;
    } else if (arg === '--port' && argv[i + 1]) {
      const p = Number.parseInt(argv[i + 1], 10);
      if (Number.isInteger(p) && p >= 1 && p <= 65535) flags.port = p;
      i += 1;
    } else if (arg === '--lang' && argv[i + 1]) {
      flags.lang = argv[i + 1];
      i += 1;
    } else if (arg === '--effort' && argv[i + 1]) {
      flags.effort = argv[i + 1];
      i += 1;
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

function printHelp() {
  console.log(`
RepoAtlas CLI — Zero-RAG Multi-Repo & AI-Tool Portfolio Brain (SubQ Savant 1.4)

Usage:
  repo-atlas [start|ui] [--port 4173] [--app] [--no-open]
  repo-atlas discover [dirPath] [--json]
  repo-atlas github [username] [--json]
  repo-atlas portfolio [dirPath] [--lang en|ar|fr|es] [--effort low|high] [--json]
  repo-atlas inspect <repoPath> [--lang en|ar|fr|es] [--effort low|high] [--json]

Quick launch (without installing):
  npx github:bmubook/repo-atlas
`);
}

async function main() {
  const args = process.argv.slice(2);
  const first = args[0];
  if (first === '-h' || first === '--help' || first === 'help') {
    printHelp();
    return;
  }

  const hasSubcommand = first && !first.startsWith('-');
  const command = hasSubcommand ? first : 'start';
  const restArgs = hasSubcommand ? args.slice(1) : args;
  const { positional, flags } = parseFlags(restArgs);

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
    const packed = await packProjects(projects, { mode: 'portfolio' });
    const sessionId = `cli-portfolio-${packed.contextHash}`;
    const res = await analyzePortfolio({
      context: packed.context,
      projectsMeta: projects,
      language: flags.lang,
      reasoningEffort: flags.effort || 'low',
      sessionId,
      apiKey: cfg.subqApiKey
    });
    if (flags.json) {
      const { baseMessages: _omit, ...cleanRes } = res;
      console.log(JSON.stringify({ packStats: { ...packed, context: undefined }, ...cleanRes }, null, 2));
      return;
    }
    console.log(`\n=== RepoAtlas Portfolio Brain (${packed.estimatedTokens.toLocaleString()} tokens, ${packed.pctOfWindow}% of 4M) ===`);
    console.log(res.analysis.summary);
    console.log(`\nScore: ${res.analysis.portfolioScore}/100 | Cost: $${res.telemetry.costUsd}`);
    for (const p of res.analysis.projects || []) {
      console.log(`\n[${String(p.status).toUpperCase()}] ${p.name} (${p.readinessPct}%) — ${p.summary}`);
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
