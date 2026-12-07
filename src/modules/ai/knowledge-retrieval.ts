import { KnowledgeEntry } from './entities/knowledge-entry.entity';

/**
 * Knowledge chunking + retrieval for the AI reply pipeline. Deliberately dependency-free:
 * entries are split into ~500-word chunks at paragraph boundaries, and chunks are scored
 * with an idf-weighted query-coverage score in [0, 1] — the share of the question's
 * idf mass the chunk covers, with per-term tf saturation (BM25-lite). A 0–1 score keeps
 * the owner's `minScore` threshold interpretable across corpora, unlike a raw BM25 sum.
 */

/** Target chunk size in words; paragraphs merge until the next would overflow. */
export const CHUNK_TARGET_WORDS = 500;
/** Hard cap so one giant paragraph cannot produce an unbounded chunk. */
export const CHUNK_MAX_WORDS = 800;

export interface KnowledgeChunk {
  entryId: string;
  title: string;
  text: string;
  /** Position of the chunk inside its entry (stable tiebreak). */
  index: number;
}

export interface ScoredChunk extends KnowledgeChunk {
  score: number;
}

const STOPWORDS = new Set([
  // Indonesian function words
  'yang',
  'dan',
  'di',
  'ke',
  'dari',
  'untuk',
  'dengan',
  'adalah',
  'ini',
  'itu',
  'pada',
  'tidak',
  'ada',
  'akan',
  'juga',
  'saya',
  'anda',
  'kami',
  'kita',
  'bisa',
  'atau',
  'jika',
  'maka',
  'dalam',
  'oleh',
  'sebagai',
  'telah',
  'sudah',
  'belum',
  'apa',
  'bagaimana',
  'kenapa',
  'kapan',
  'dimana',
  'siapa',
  'tolong',
  'mohon',
  'ya',
  'halo',
  'hai',
  'terima',
  'kasih',
  // English function words
  'the',
  'a',
  'an',
  'and',
  'or',
  'of',
  'to',
  'in',
  'is',
  'are',
  'was',
  'were',
  'for',
  'with',
  'on',
  'at',
  'by',
  'it',
  'this',
  'that',
  'i',
  'you',
  'we',
  'they',
  'can',
  'could',
  'please',
  'what',
  'how',
  'when',
  'where',
  'who',
  'why',
]);

/** Lowercase alphanumeric tokens (Unicode letters/digits), stopwords and 1-char tokens dropped. */
export function tokenize(text: string): string[] {
  const tokens = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return tokens.filter(token => token.length > 1 && !STOPWORDS.has(token));
}

function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

/** Split one entry's content into chunks at paragraph boundaries (~500 words each). */
export function chunkEntry(entry: KnowledgeEntry): KnowledgeChunk[] {
  const paragraphs = entry.content
    .split(/\n\s*\n/)
    .map(paragraph => paragraph.trim())
    .filter(Boolean);
  const chunks: KnowledgeChunk[] = [];
  let current = '';
  const flush = (): void => {
    if (current.trim()) {
      chunks.push({ entryId: entry.id, title: entry.title, text: current.trim(), index: chunks.length });
    }
    current = '';
  };
  for (const paragraph of paragraphs) {
    const words = wordCount(paragraph);
    if (words > CHUNK_MAX_WORDS) {
      // One oversized paragraph: hard-split on word boundaries.
      flush();
      const pieces = paragraph.split(/\s+/);
      for (let i = 0; i < pieces.length; i += CHUNK_TARGET_WORDS) {
        chunks.push({
          entryId: entry.id,
          title: entry.title,
          text: pieces.slice(i, i + CHUNK_TARGET_WORDS).join(' '),
          index: chunks.length,
        });
      }
      continue;
    }
    if (current && wordCount(current) + words > CHUNK_TARGET_WORDS) flush();
    current = current ? `${current}\n\n${paragraph}` : paragraph;
  }
  flush();
  return chunks;
}

/**
 * Rank chunks against a query. Raw score = Σ idf(t)·tf/(tf+1) over query terms present
 * in the chunk, divided by Σ idf(t) over all query terms — idf computed over the chunk
 * corpus (ln(1 + N/df)). The reported score doubles the raw value (clamped to 1) so a
 * chunk containing every query term once scores 1.0: tf/(tf+1) is 0.5 at tf=1, and a
 * threshold like 0.2 then reads as "covers at least ~20% of the question's idf mass".
 * Chunks scoring 0 are dropped; ties break by entry/chunk order so ranking is stable.
 */
export function rankChunks(query: string, chunks: KnowledgeChunk[], topK: number): ScoredChunk[] {
  const queryTerms = [...new Set(tokenize(query))];
  if (queryTerms.length === 0 || chunks.length === 0) return [];

  const chunkTokens = chunks.map(chunk => tokenize(chunk.text));
  const documentFrequency = new Map<string, number>();
  for (const tokens of chunkTokens) {
    for (const term of new Set(tokens)) {
      documentFrequency.set(term, (documentFrequency.get(term) ?? 0) + 1);
    }
  }
  const idf = (term: string): number => Math.log(1 + chunks.length / (documentFrequency.get(term) ?? 0.5));
  const totalIdf = queryTerms.reduce((sum, term) => sum + idf(term), 0);
  if (totalIdf === 0) return [];

  const scored: ScoredChunk[] = [];
  chunks.forEach((chunk, i) => {
    const frequencies = new Map<string, number>();
    for (const token of chunkTokens[i]) {
      frequencies.set(token, (frequencies.get(token) ?? 0) + 1);
    }
    let covered = 0;
    for (const term of queryTerms) {
      const tf = frequencies.get(term) ?? 0;
      if (tf > 0) covered += idf(term) * (tf / (tf + 1));
    }
    const score = Math.min(1, (covered / totalIdf) * 2);
    if (score > 0) scored.push({ ...chunk, score });
  });
  scored.sort((a, b) => b.score - a.score || a.entryId.localeCompare(b.entryId) || a.index - b.index);
  return scored.slice(0, Math.max(1, topK));
}

/** Chunk every entry and rank against the query in one pass. */
export function retrieveChunks(query: string, entries: KnowledgeEntry[], topK: number): ScoredChunk[] {
  const chunks = entries.flatMap(entry => chunkEntry(entry));
  return rankChunks(query, chunks, topK);
}
