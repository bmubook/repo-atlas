import { packProjects, estimateBpeTokens } from '../src/packer.js';

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'are', 'was',
  'not', 'null', 'true', 'false', 'const', 'let', 'var', 'return', 'import',
  'export', 'function', 'async', 'await', 'new', 'try', 'catch', 'throw'
]);

/**
 * Code-aware tokenizer: splits identifiers on slashes, dots, underscores, hyphens,
 * and camelCase boundaries so BM25 gets realistic code-retrieval performance.
 */
export function tokenizeCode(text) {
  if (!text) return [];
  const expanded = String(text)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .toLowerCase();
  const rawTokens = expanded.split(/\s+/);
  const out = [];
  for (const tok of rawTokens) {
    if (tok.length < 2 || STOP_WORDS.has(tok)) continue;
    out.push(tok);
  }
  return out;
}

function unescapeXmlAttr(s) {
  return String(s || '')
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&');
}

/**
 * Build an Okapi BM25 chunk index over the exact same secret-redacted source files
 * that RepoAtlas packs into Savant 1.4.
 */
export async function buildBm25Index(projects = [], { chunkLines = 80, strideLines = 60 } = {}) {
  const chunks = [];
  const docFreq = new Map();
  let totalChunkLen = 0;

  for (const proj of projects) {
    const packed = await packProjects([proj], {
      maxTokens: 3_500_000,
      includeLineNumbers: false,
      mode: 'single'
    });
    const fileRegex = /<file path="([^"]+)">\n([\s\S]*?)\n<\/file>/g;
    let match;
    while ((match = fileRegex.exec(packed.context)) !== null) {
      const relPath = unescapeXmlAttr(match[1]);
      const cleaned = match[2].replace(/<\\\/(file|project|portfolio|repository|file_tree)>/gi, '</$1>');
      const lines = cleaned.split(/\r?\n/);

      for (let start = 0; start < lines.length; start += strideLines) {
        const end = Math.min(lines.length, start + chunkLines);
        const slice = lines.slice(start, end);
        const numbered = slice.map((ln, idx) => `${start + idx + 1}: ${ln}`).join('\n');
        const text = `[${proj.name}/${relPath}:${start + 1}-${end}]\n${numbered}`;
        const terms = tokenizeCode(`${proj.name} ${relPath} ${slice.join('\n')}`);
        const tf = new Map();
        for (const term of terms) {
          tf.set(term, (tf.get(term) || 0) + 1);
        }
        for (const term of tf.keys()) {
          docFreq.set(term, (docFreq.get(term) || 0) + 1);
        }
        chunks.push({
          id: chunks.length,
          repo: proj.name,
          file: relPath,
          startLine: start + 1,
          endLine: end,
          text,
          tokens: estimateBpeTokens(text),
          len: terms.length || 1,
          tf
        });
        totalChunkLen += terms.length || 1;
        if (end >= lines.length) break;
      }
    }
  }

  const avgDocLen = chunks.length > 0 ? totalChunkLen / chunks.length : 1;
  return {
    chunks,
    docFreq,
    totalDocs: chunks.length,
    avgDocLen
  };
}

export function queryBm25(index, queryText, { topK = 12, k1 = 1.5, b = 0.75 } = {}) {
  const qTerms = [...new Set(tokenizeCode(queryText))];
  if (!qTerms.length || !index?.chunks?.length) {
    return { hits: [], totalTokens: 0 };
  }

  const N = index.totalDocs;
  const avgDl = index.avgDocLen || 1;
  const scored = [];

  for (const chunk of index.chunks) {
    let score = 0;
    for (const term of qTerms) {
      const freq = chunk.tf.get(term) || 0;
      if (freq === 0) continue;
      const df = index.docFreq.get(term) || 0;
      const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
      const denom = freq + k1 * (1 - b + b * (chunk.len / avgDl));
      score += idf * ((freq * (k1 + 1)) / denom);
    }
    if (score > 0) {
      scored.push({ chunk, score });
    }
  }

  scored.sort((a, bHit) => bHit.score - a.score);
  const hits = scored.slice(0, topK).map((s) => ({
    repo: s.chunk.repo,
    file: s.chunk.file,
    startLine: s.chunk.startLine,
    endLine: s.chunk.endLine,
    score: Number(s.score.toFixed(4)),
    tokens: s.chunk.tokens,
    text: s.chunk.text
  }));
  const totalTokens = hits.reduce((sum, h) => sum + h.tokens, 0);
  return { hits, totalTokens };
}

/**
 * Measure offline retrieval coverage: for each cross-repo fault, can BM25 Top-K
 * (using the theme-level audit queries passed to the RAG arm) place BOTH sides
 * of the defect in the retrieved window?
 */
export function evaluateBm25RetrievalCoverage(index, faults = [], { topK = 12, themeQueries = null } = {}) {
  const perFault = [];
  let bothSidesFound = 0;
  let singleSideFound = 0;

  const themeHitsCache = new Map();
  if (themeQueries && typeof themeQueries === 'object') {
    for (const [cat, q] of Object.entries(themeQueries)) {
      themeHitsCache.set(cat, queryBm25(index, q, { topK }));
    }
  }

  for (const fault of faults) {
    const res = themeHitsCache.get(fault.category) || queryBm25(index, fault.bm25Query, { topK });
    const { hits, totalTokens } = res;
    const hitKeys = new Set(hits.map((h) => `${h.repo}::${h.file.replace(/\\/g, '/')}`));
    const matchedSides = (fault.evidenceFiles || []).filter((ev) =>
      hitKeys.has(`${ev.repo}::${ev.file.replace(/\\/g, '/')}`)
    ).length;

    const totalSides = (fault.evidenceFiles || []).length;
    if (matchedSides >= totalSides) bothSidesFound += 1;
    else if (matchedSides >= 1) singleSideFound += 1;

    perFault.push({
      id: fault.id,
      matchedSides,
      totalSides,
      bothSidesInTopK: matchedSides >= totalSides,
      retrievedTokens: totalTokens,
      topHits: hits.slice(0, 5).map((h) => `${h.repo}/${h.file}:${h.startLine}-${h.endLine}`)
    });
  }

  return {
    topK,
    totalChunks: index.totalDocs,
    bothSidesFound,
    singleSideFound,
    totalFaults: faults.length,
    bothSidesCoveragePct: faults.length ? Number(((bothSidesFound / faults.length) * 100).toFixed(1)) : 0,
    perFault
  };
}
