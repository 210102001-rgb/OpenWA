import { KnowledgeEntry } from './entities/knowledge-entry.entity';
import { CHUNK_MAX_WORDS, chunkEntry, rankChunks, retrieveChunks, tokenize } from './knowledge-retrieval';

function entry(id: string, title: string, content: string): KnowledgeEntry {
  const e = new KnowledgeEntry();
  e.id = id;
  e.ownerId = 'owner-1';
  e.title = title;
  e.content = content;
  e.tags = [];
  return e;
}

describe('knowledge retrieval', () => {
  it('tokenizes lowercase, dropping stopwords and punctuation', () => {
    expect(tokenize('Berapa harga Tiket-nya, ya?')).toEqual(['berapa', 'harga', 'tiket', 'nya']);
    expect(tokenize('the price of a ticket')).toEqual(['price', 'ticket']);
  });

  it('chunks at paragraph boundaries, merging small paragraphs', () => {
    const e = entry('e1', 'Info', 'Para satu singkat.\n\nPara dua juga singkat.\n\nPara tiga.');
    const chunks = chunkEntry(e);
    expect(chunks).toHaveLength(1);
    expect(chunks[0].text).toContain('Para satu');
    expect(chunks[0].text).toContain('Para tiga');
    expect(chunks[0].entryId).toBe('e1');
    expect(chunks[0].title).toBe('Info');
  });

  it('hard-splits a paragraph beyond the word cap', () => {
    const big = Array.from({ length: CHUNK_MAX_WORDS + 300 }, (_, i) => `kata${i}`).join(' ');
    const chunks = chunkEntry(entry('e1', 'Big', big));
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.text.split(/\s+/).length).toBeLessThanOrEqual(CHUNK_MAX_WORDS);
    }
  });

  it('ranks the relevant chunk first and drops zero-score chunks', () => {
    const entries = [
      entry('harga', 'Harga tiket', 'Harga tiket masuk reguler adalah lima puluh ribu rupiah per orang.'),
      entry('jam', 'Jam buka', 'Kami buka setiap hari mulai pukul delapan pagi sampai lima sore.'),
      entry('parkir', 'Parkir', 'Area parkir motor berada di sisi timur gedung utama.'),
    ];
    const ranked = retrieveChunks('berapa harga tiket masuk?', entries, 4);
    expect(ranked.length).toBeGreaterThan(0);
    expect(ranked[0].entryId).toBe('harga');
    expect(ranked[0].score).toBeGreaterThan(0.5);
    expect(ranked.every(chunk => chunk.score > 0)).toBe(true);
  });

  it('scores an unrelated query near zero (below any sane threshold)', () => {
    const entries = [entry('harga', 'Harga', 'Harga tiket masuk lima puluh ribu rupiah.')];
    const ranked = retrieveChunks('apakah ada layanan antar jemput bandara?', entries, 4);
    expect(ranked).toHaveLength(0);
  });

  it('respects topK and is deterministic on ties', () => {
    const entries = [
      entry('b-entry', 'B', 'tiket tiket tiket tersedia di loket'),
      entry('a-entry', 'A', 'tiket tiket tiket tersedia di loket'),
    ];
    const ranked = retrieveChunks('tiket loket', entries, 1);
    expect(ranked).toHaveLength(1);
    expect(ranked[0].entryId).toBe('a-entry');
  });

  it('returns nothing for an empty or stopword-only query', () => {
    expect(rankChunks('yang dan di', chunkEntry(entry('e', 'T', 'tiket masuk')), 4)).toEqual([]);
    expect(retrieveChunks('tiket', [], 4)).toEqual([]);
  });
});
