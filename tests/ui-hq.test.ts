// Headquarters on the map (round 10.5c part 2): supply edge now and if moved, the best spot, the threat haze.
import { describe, expect, it } from 'vitest';
import { SCENARIOS } from '../src/ui/scenarios';
import { newGame, nextPhase, reachableHexes, visibleEnemies } from '../src/engine/game';
import { distance, hexKey } from '../src/engine/hex';
import { suppliedHexes } from '../src/engine/supply';
import { liveUnits } from '../src/engine/world';
import { threatsTo } from '../src/ui/clarity';
import { edgeOf, hqBest, hqHaze, hqIfMoved } from '../src/ui/hq';

const world = SCENARIOS.find((s) => s.id === 'sedan-1940')!.make();

function germanMove() {
  const s = newGame(world, 3324921, { side: 'allied', difficulty: 'normal' }, { german: 'gq1', allied: 'aq1' });
  while (s.side !== 'german') nextPhase(world, s);
  while (s.phase !== 'move') nextPhase(world, s);
  return s;
}
const hqOf = (s: ReturnType<typeof germanMove>) => liveUnits(s, 'german').find((u) => world.rules.unitTypes[u.type].hq && u.onMap)!;

describe('HQ supply lines', () => {
  it('draws the supply edge near the HQ', () => {
    const s = germanMove();
    const hq = hqOf(s);
    const e = edgeOf(world, suppliedHexes(world, s, 'german'), hq.hex, world.rules.supply.rangeHexes);
    expect(e.d.length).toBeGreaterThan(20);
    expect(e.label).toBeTruthy();
  });
  it('previews a move without changing the game', () => {
    const s = germanMove();
    const hq = hqOf(s);
    const before = JSON.stringify(s.units);
    const to = [...reachableHexes(world, s, hq).keys()][0].split(',').map(Number) as [number, number];
    const m = hqIfMoved(world, s, hq, to, visibleEnemies(world, s, 'german'));
    expect(JSON.stringify(s.units)).toBe(before);
    expect(m.set.size).toBeGreaterThan(0);
  });
  it('picks a best spot in supply, out of enemy reach, that the HQ can reach', () => {
    const s = germanMove();
    const hq = hqOf(s);
    const seen = visibleEnemies(world, s, 'german');
    const best = hqBest(world, s, hq, seen)!;
    const reach = reachableHexes(world, s, hq);
    const haze = hqHaze(world, s, hq, seen);
    const tanks = liveUnits(s, 'german').filter((u) => world.rules.unitTypes[u.type].exploits && !world.rules.unitTypes[u.type].hq);
    console.log('hq', hq.hex, 'best', best, 'reach', reach.size, 'haze', haze.length, 'tank dist', Math.min(...tanks.map((t) => distance(t.hex, best))), 'seen', seen.size);
    expect(best).toBeTruthy();
    expect(reach.has(hexKey(best)) || hexKey(best) === hexKey(hq.hex)).toBe(true);
    expect(suppliedHexes(world, s, 'german').has(hexKey(best))).toBe(true);
    expect(threatsTo(world, s, best, 'german', seen).length).toBe(0);
  });
});

describe('HQ threat haze', () => {
  it('marks hexes an enemy can strike next turn and keeps the best spot out of them', () => {
    const s = germanMove();
    const hq = hqOf(s);
    const foe = liveUnits(s, 'allied').find((u) => world.rules.unitTypes[u.type].attackPerStep > 0 && world.rules.unitTypes[u.type].movement > 0 && !u.garrison)!;
    // Put an enemy unit three hexes from the HQ, where it can reach some of the HQ's moves.
    const spot = [...reachableHexes(world, s, hq).keys()].map((k) => k.split(',').map(Number) as [number, number])
      .find((h) => distance(h, hq.hex) === 3 && !s.units.some((u) => u.onMap && u.hex[0] === h[0] && u.hex[1] === h[1]))!;
    foe.hex = spot;
    const seen = new Set([...visibleEnemies(world, s, 'german'), foe.id]);
    const haze = hqHaze(world, s, hq, seen);
    expect(haze.length).toBeGreaterThan(0);
    const best = hqBest(world, s, hq, seen);
    if (best) expect(haze.some((h) => hexKey(h) === hexKey(best))).toBe(false);
  });
});
