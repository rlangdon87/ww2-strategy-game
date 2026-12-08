// "They'll strike back" (Round 11.26): a city you took this turn that the enemy can attack next turn gets one line.
import { describe, expect, it } from 'vitest';
import rulesJson from '../src/data/rules.json';
import mapJson from '../src/data/france-1940-map.json';
import quickJson from '../src/data/sedan-1940.json';
import { newGame } from '../src/engine/game';
import { distance, hexKey, neighbors } from '../src/engine/hex';
import type { MapData, Rules, Scenario } from '../src/engine/types';
import { makeWorld, terrainAt, unitAt } from '../src/engine/world';
import { strikeBack } from '../src/ui/strike-back';

const world = makeWorld(rulesJson as unknown as Rules, quickJson as unknown as Scenario, mapJson as unknown as MapData);

describe('strike back warning', () => {
  it('warns by a city taken this turn with nobody beside it, and goes once a second unit is there', () => {
    const g = newGame(world, 4, { side: 'allied', difficulty: 'easy' }, undefined, { combat: 'known' });
    g.phase = 'move';
    const start = { ...g.owners };
    const seen = new Set(g.units.map((u) => u.id));
    const fighting = (side: string) => g.units.filter((u) => u.onMap && u.side === side && !world.rules.unitTypes[u.type].hq && world.rules.unitTypes[u.type].attackPerStep > 0);
    // An Allied city with nobody in it, Allied units close by and no German unit near.
    const p = world.scenario.places.find((x) => x.hex && start[hexKey(x.hex)] === 'allied' && !unitAt(g, x.hex)
      && fighting('allied').some((a) => distance(a.hex, x.hex!) <= 2) && fighting('german').every((u) => distance(u.hex, x.hex!) > 2))!;
    expect(p).toBeTruthy();
    const [a, b] = fighting('german');
    a.hex = [...p.hex!] as [number, number];
    g.owners[hexKey(p.hex!)] = 'german';
    const w1 = strikeBack(world, g, 'german', start, seen);
    expect(w1.map((x) => x.name)).toContain(p.name);
    expect(w1.find((x) => x.name === p.name)!.lines.join(' ')).toMatch(/a unit beside it: 1 step harder to shift/);
    // Without the support rule the line says only what to do.
    const plain = makeWorld({ ...world.rules, combat: { ...world.rules.combat, supportShift: 0 } }, world.scenario, mapJson as unknown as MapData);
    expect(strikeBack(plain, g, 'german', start, seen).find((x) => x.name === p.name)!.lines.join(' ')).toMatch(/second unit beside it\.$/);
    // Not for a city you held when the turn began.
    expect(strikeBack(world, g, 'german', { ...start, [hexKey(p.hex!)]: 'german' }, seen).map((x) => x.name)).not.toContain(p.name);
    // A second fighting unit beside it: no warning.
    b.hex = neighbors(p.hex!, world.cols, world.rows).find((n) => !unitAt(g, n) && !terrainAt(world, n).impassable) as [number, number];
    b.inSupply = true;
    expect(strikeBack(world, g, 'german', start, seen).map((x) => x.name)).not.toContain(p.name);
    // Taken and left empty: keep a unit in it.
    a.hex = [0, 0]; b.hex = [1, 0];
    expect(strikeBack(world, g, 'german', start, seen).find((x) => x.name === p.name)?.lines.join(' ')).toMatch(/leave a unit in it/);
  });
});
