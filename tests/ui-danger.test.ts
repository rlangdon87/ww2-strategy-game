// Danger layer (fan feature S1): hexes the seen enemy can attack next turn, by how many units, fog respected.
import { describe, expect, it } from 'vitest';
import { SCENARIOS } from '../src/ui/scenarios';
import { newGame } from '../src/engine/game';
import { type Hex, hexKey, neighbors } from '../src/engine/hex';
import { liveUnits, riverBetween, terrainAt, unitAt } from '../src/engine/world';
import { dangerMap, dangerText } from '../src/ui/danger';

const world = SCENARIOS.find((s) => s.id === 'sedan-1940')!.make();

describe('danger layer', () => {
  const s = newGame(world, 7, { side: 'allied', difficulty: 'normal' });
  const foes = liveUnits(s, 'allied').filter((u) => u.type === 'infantry' && !u.garrison);
  // An empty land hex with two French infantry units right beside it, no river between.
  let spot: { hex: Hex; pair: string[] } | null = null;
  for (let r = 0; r < world.rows && !spot; r++) for (let c = 0; c < world.cols && !spot; c++) {
    const h: Hex = [c, r];
    if (unitAt(s, h) || terrainAt(world, h).impassable) continue;
    const near = foes.filter((f) => neighbors(h, world.cols, world.rows).some((n) => n[0] === f.hex[0] && n[1] === f.hex[1]) && !riverBetween(world, h, f.hex));
    if (near.length >= 2) spot = { hex: h, pair: near.map((f) => f.id) };
  }
  it('finds a test spot', () => expect(spot).not.toBeNull());
  it('counts every seen enemy that can reach a hex: next to two foes is at least tier 2', () => {
    const seen = new Set(liveUnits(s, 'allied').map((u) => u.id));
    const d = dangerMap(world, s, 'german', seen).get(hexKey(spot!.hex))!;
    expect(d.n).toBeGreaterThanOrEqual(2);
    expect(d.att).toBeGreaterThan(0);
    expect(dangerText({ n: 2, att: 14 })).toBe('2 enemy units can attack here next turn (attack 14)');
  });
  it('ignores an enemy hidden by the fog', () => {
    const all = new Set(liveUnits(s, 'allied').map((u) => u.id));
    const full = dangerMap(world, s, 'german', all).get(hexKey(spot!.hex))!.n;
    const fogged = new Set([...all].filter((id) => id !== spot!.pair[0]));
    const less = dangerMap(world, s, 'german', fogged).get(hexKey(spot!.hex))?.n ?? 0;
    expect(less).toBe(full - 1);
  });
  it('shows nothing when no enemy is seen', () => {
    expect(dangerMap(world, s, 'german', new Set()).size).toBe(0);
  });
});
