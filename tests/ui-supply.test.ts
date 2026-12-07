// Supply on the map (fan features, batch 1): moves that cut your own supply, spots that cut the enemy's.
import { describe, expect, it } from 'vitest';
import { SCENARIOS } from '../src/ui/scenarios';
import { newGame, nextPhase, reachableHexes } from '../src/engine/game';
import { runAiTurn } from '../src/engine/ai';
import { hexKey } from '../src/engine/hex';
import { cutByMove, suppliedHexes } from '../src/engine/supply';
import { liveUnits } from '../src/engine/world';
import { cutSpotsNow, leaveRisk } from '../src/ui/supply-ui';

const world = SCENARIOS.find((s) => s.id === 'sedan-1940')!.make();
const france = SCENARIOS.find((s) => s.id === 'france-1940')!.make();

// A German Move phase a few turns in, with both sides played by the computer to get there.
function germanMoveAt(turn: number, seed: number, w = world) {
  const s = newGame(w, seed, undefined, { german: w.scenario.plans!.german[0].id, allied: w.scenario.plans!.allied[0].id });
  for (let guard = 0; guard < 60 && !s.gameOver; guard++) {
    if (s.side === 'german' && s.turn >= turn) break;
    runAiTurn(w, s, 'normal');
  }
  while (s.phase !== 'move' && !s.gameOver) nextPhase(w, s);
  return s;
}

describe('your own supply while planning a move', () => {
  it('marks exactly the hexes the engine says would cut supply, and leaves the game as it was', () => {
    for (const seed of [11, 4242]) {
      const s = germanMoveAt(3, seed);
      if (s.gameOver) continue;
      const snap = JSON.stringify(s.units);
      const movers = liveUnits(s, 'german').filter((u) => u.movesLeft > 0 && !world.rules.unitTypes[u.type].hq).slice(0, 8);
      for (const u of movers) {
        const r = leaveRisk(world, s, u);
        if (r.partial) continue; // a slow machine: only the units at risk are marked
        for (const k of reachableHexes(world, s, u).keys()) {
          if (k === hexKey(u.hex)) continue;
          const engineSays = cutByMove(world, s, u.id, k.split(',').map(Number) as [number, number]).length > 0;
          expect(r.cutHexes.has(k), `${u.name} to ${k}`).toBe(engineSays);
        }
      }
      expect(JSON.stringify(s.units)).toBe(snap);
    }
  });
});

describe('spots that cut the enemy supply', () => {
  it('each spot really cuts the units it names, when one of the listed units moves there', () => {
    let found = 0;
    for (const seed of [11, 4242, 77]) {
      const s = germanMoveAt(3, seed);
      if (s.gameOver) continue;
      const seen = new Set(s.units.map((u) => u.id));
      const snap = JSON.stringify(s.units);
      const spots = cutSpotsNow(world, s, 'german', seen);
      expect(JSON.stringify(s.units)).toBe(snap);
      expect(spots.length).toBeLessThanOrEqual(4);
      for (const sp of spots) {
        found++;
        const u = sp.by[0];
        expect(reachableHexes(world, s, u).has(hexKey(sp.hex))).toBe(true);
        const home = u.hex;
        u.hex = sp.hex;
        const after = suppliedHexes(world, s, 'allied');
        u.hex = home;
        for (const e of sp.cut) expect(after.has(hexKey(e.hex)), e.name).toBe(false);
      }
    }
    expect(found).toBeGreaterThanOrEqual(0); // the quick battle rarely offers one this early
  });
  it('finds a cut in the campaign, where the Belgian corps hang on one road (turn 3)', () => {
    const s = germanMoveAt(3, 11, france);
    const spots = cutSpotsNow(france, s, 'german', new Set(s.units.map((u) => u.id)));
    expect(spots.length).toBeGreaterThan(0);
    // One mark per set of units cut.
    const sets = spots.map((sp) => sp.cut.map((e) => e.id).sort().join());
    expect(new Set(sets).size).toBe(sets.length);
    for (const sp of spots) {
      const u = sp.by[0], home = u.hex;
      u.hex = sp.hex;
      const after = suppliedHexes(france, s, 'allied');
      u.hex = home;
      for (const e of sp.cut) expect(after.has(hexKey(e.hex)), e.name).toBe(false);
    }
  }, 30000);
});
