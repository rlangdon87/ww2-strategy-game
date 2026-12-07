// The "Further reading" page text (history lane, path to 10 Stage 3): every entry complete, filed under a known
// topic, and short enough for one card.
import { describe, expect, it } from 'vitest';
import bib from '../src/data/bibliography-1940.json';

describe('bibliography', () => {
  it('every entry is complete and filed under a topic', () => {
    const topics = new Set(bib.topics.map((t) => t.id));
    expect(bib.entries.length).toBeGreaterThanOrEqual(10);
    for (const e of bib.entries) {
      expect(e.author.length, e.title).toBeGreaterThan(3);
      expect(e.title.length).toBeGreaterThan(3);
      expect(e.publisher.length, e.title).toBeGreaterThan(2);
      expect(e.year, e.title).toBeGreaterThanOrEqual(1940);
      expect(e.year, e.title).toBeLessThanOrEqual(2026);
      expect(topics.has(e.topic), `${e.title}: topic ${e.topic}`).toBe(true);
      expect(e.note.length, e.title).toBeLessThan(260);
    }
    for (const t of bib.topics) expect(bib.entries.some((e) => e.topic === t.id), t.id).toBe(true);
  });
});
