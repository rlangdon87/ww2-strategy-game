// Commander play groundwork (history lane): every campaign corps belongs to an army, every army to an army group,
// each general has one short trait, the "your call" deck names whose call it was, and each plan has a plain name,
// three goals in battle order and its operations. Text and structure only; no play change.
import { describe, expect, it } from 'vitest';
import campaignJson from '../src/data/france-1940.json';

interface Formation { id: string; side: string; level: string; name: string; plainName: string; commander: string; trait: string; parent?: string; request?: { text: string; date: string | null } }
interface Scn {
  turns: number;
  places: { name: string }[];
  units: { id: string; side: string; army?: string }[];
  cards: { id: string }[];
  plans: Record<string, { id: string; plainName?: string; codename?: string | null; goals?: { text: string; place: string | null }[]; operations?: { name: string; job: string; place: string; army: string }[] }[]>;
  formations: Formation[];
  callDeck: { id: string; side: string; who: string; date: string; turn: number; options: { label: string; historical: boolean }[]; card?: string }[];
}
const s = campaignJson as unknown as Scn;
const byId = new Map(s.formations.map((f) => [f.id, f]));

describe('commander play: formations, calls and plan names', () => {
  it('every unit has an army on its own side, and every parent exists', () => {
    for (const u of s.units) {
      const f = byId.get(u.army ?? '');
      expect(f, u.id).toBeDefined();
      expect(f!.side, u.id).toBe(u.side);
    }
    for (const f of s.formations) if (f.parent) expect(byId.get(f.parent)?.side, f.id).toBe(f.side);
  });

  it('each general has one trait of 2 to 4 words and a plain name', () => {
    for (const f of s.formations) {
      const words = f.trait.split(' ').length;
      expect(words, f.id).toBeGreaterThanOrEqual(2);
      expect(words, f.id).toBeLessThanOrEqual(4);
      expect(f.plainName.length, f.id).toBeGreaterThan(0);
      expect(f.commander.length, f.id).toBeGreaterThan(0);
    }
  });

  it('every call says whose it was, with two options and one historical', () => {
    const cards = new Set(s.cards.map((c) => c.id));
    for (const c of s.callDeck) {
      expect(c.who.length, c.id).toBeGreaterThan(0);
      expect(c.options).toHaveLength(2);
      expect(c.options.filter((o) => o.historical)).toHaveLength(1);
      expect(c.turn).toBeGreaterThanOrEqual(1);
      expect(c.turn).toBeLessThanOrEqual(s.turns);
      if (c.card) expect(cards.has(c.card), c.id).toBe(true);
    }
    expect(s.callDeck.some((c) => /Leopold|surrender/i.test(c.who + c.id))).toBe(false);
  });

  it('each plan has a plain name, three goals and operations on real places', () => {
    const places = new Set(s.places.map((p) => p.name));
    for (const side of ['german', 'allied']) {
      for (const p of s.plans[side]) {
        expect(p.plainName, p.id).toBeTruthy();
        expect(p.goals, p.id).toHaveLength(3);
        for (const g of p.goals!) if (g.place) expect(places.has(g.place), g.place).toBe(true);
        for (const o of p.operations!) {
          expect(places.has(o.place), o.name).toBe(true);
          expect(byId.get(o.army)?.side, o.name).toBe(side);
        }
      }
    }
  });
});

describe('commander play: one interruption stream', () => {
  it('a request that is also a call links both ways, and every request has a voice', () => {
    const calls = new Map(s.callDeck.map((c) => [c.id, c as typeof c & { request?: string }]));
    for (const f of s.formations) {
      const r = f.request as (Formation['request'] & { voice?: string; call?: string }) | undefined;
      if (!r) continue;
      expect(r.voice, f.id).toBeTruthy();
      if (r.call) {
        expect(calls.get(r.call)?.request, f.id).toBe(f.id);
        expect(calls.get(r.call)?.date, f.id).toBe(r.date);
      }
    }
  });
});
