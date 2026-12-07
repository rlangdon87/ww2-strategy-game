// 1940 routes (history lane, path to 10 Stage 3): baseline targets for a history-mode AI. routes[unitId] is a sparse
// list of [turn, place]: the game place nearest to where the corps stood at the end of that turn in 1940.
// fate[unitId] is when the formation was gone. These checks keep the data usable by the engine.
import { describe, expect, it } from 'vitest';
import campaignJson from '../src/data/france-1940.json';
import quickJson from '../src/data/sedan-1940.json';

interface Scn {
  turns: number;
  units: { id: string; arrivesTurn?: number }[];
  places: { name: string }[];
  history: { routes: Record<string, [number, string][]>; fate: Record<string, [number, string]>; taken: Record<string, number> };
}
const scenarios: [string, Scn][] = [['campaign', campaignJson as unknown as Scn], ['quick', quickJson as unknown as Scn]];

describe('1940 routes', () => {
  for (const [label, s] of scenarios) {
    it(`${label}: every waypoint is a real unit, place and turn`, () => {
      const places = new Set(s.places.map((p) => p.name));
      expect(Object.keys(s.history.routes).length).toBeGreaterThan(8);
      for (const [id, route] of Object.entries(s.history.routes)) {
        const u = s.units.find((x) => x.id === id);
        expect(u, id).toBeDefined();
        let last = 0;
        for (const [turn, place] of route) {
          expect(turn, id).toBeGreaterThan(last);
          expect(turn, id).toBeLessThanOrEqual(s.turns);
          expect(turn, `${id} before it arrives`).toBeGreaterThanOrEqual(u!.arrivesTurn ?? 1);
          expect(places.has(place), `${id}: ${place}`).toBe(true);
          last = turn;
        }
        const fate = s.history.fate[id];
        if (fate) expect(last, `${id} has a waypoint after it was ${fate[1]}`).toBeLessThanOrEqual(fate[0]);
      }
    });

    it(`${label}: the panzers lead, and the place they reach falls by then`, () => {
      const xix = s.history.routes['g-xix'];
      expect(xix[0]).toEqual([1, 'Sedan']);
      // Guderian is never at a place the Germans took more than two turns later (the halt order kept him in front of
      // Dunkirk from 24 May; it fell on 4 June).
      for (const [turn, place] of xix) {
        const taken = s.history.taken[place];
        if (taken !== undefined) expect(taken, `${place} T${turn}`).toBeLessThanOrEqual(turn + 2);
      }
    });
  }

  it('campaign: Guderian reaches the sea on turn 4 (Abbeville, 20 May)', () => {
    const c = scenarios[0][1];
    expect(c.history.routes['g-xix']).toContainEqual([4, 'Abbeville']);
    expect(c.history.taken.Abbeville).toBe(4);
  });
});
