// Divisions inside each corps (history lane, path to 10 Stage 3): hover and plate text from the 10 May 1940 orders of
// battle. These checks keep the lists clean: no empty names, no division in two corps, and no division listed inside a
// corps when the same division has its own counter in that scenario.
import { describe, expect, it } from 'vitest';
import campaignJson from '../src/data/france-1940.json';
import quickJson from '../src/data/sedan-1940.json';

interface Row { id: string; name: string; nation?: string; divisions?: string[] }
const scenarios: [string, Row[]][] = [
  ['campaign', (campaignJson as unknown as { units: Row[] }).units],
  ['quick', (quickJson as unknown as { units: Row[] }).units],
];
const short = (d: string) => d.split(' (')[0];

describe('divisions inside each corps', () => {
  for (const [label, units] of scenarios) {
    it(`${label}: lists are clean and never double-count a division`, () => {
      const seen = new Map<string, string>();
      for (const u of units) {
        if (!u.divisions) continue;
        expect(u.divisions.length, u.id).toBeGreaterThan(0);
        for (const d of u.divisions) {
          expect(d.trim().length, u.id).toBeGreaterThan(2);
          const key = `${u.nation}:${d}`; // a Belgian and a German "3rd Infantry Division" are different divisions
          expect(seen.get(key), `${d} in ${u.id} and ${seen.get(key)}`).toBeUndefined();
          seen.set(key, u.id);
          // A division with its own counter (e.g. 55e DI at Sedan in the quick battle) is not also inside a corps.
          const own = units.find((o) => o.id !== u.id && short(o.name) === short(d));
          expect(own?.id, `${d} listed in ${u.id} but has its own counter`).toBeUndefined();
        }
      }
    });
  }

  it('Guderian\'s corps is the one the briefs name', () => {
    const xix = scenarios[0][1].find((u) => u.id === 'g-xix')!;
    expect(xix.divisions).toEqual(['1st Panzer Division', '2nd Panzer Division', '10th Panzer Division', 'Grossdeutschland Infantry Regiment']);
  });

  it('quick battle: X Corps without the 55e DI, Libaud\'s 61e DI without a list', () => {
    const q = scenarios[1][1];
    expect(q.find((u) => u.id === 'a-2-x')!.divisions).toEqual(['71e DI', '3e DINA']);
    expect(q.find((u) => u.id === 'a-9-xli')!.divisions).toBeUndefined();
  });
});
