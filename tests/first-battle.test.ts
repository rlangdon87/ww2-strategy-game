// The guided first battle teaches with exact numbers ("3:2, risky", "6:1, every roll wins"). These tests walk
// its scripted path through the real rules, so a rules change that breaks a coach line fails here first.
// Until the engine reads the new scenario fields, the test applies them by hand: bridgesBlown at the start,
// the scripted French turn, and the fixed die rolls.
import { describe, expect, it } from 'vitest';
import rulesJson from '../src/data/rules.json';
import mapJson from '../src/data/france-1940-map.json';
import scenarioJson from '../src/data/first-battle-1940.json';
import { previewCombat } from '../src/engine/combat';
import { advanceAfterCombat, attack, moveUnit, newGame, nextPhase, playInitiative, reachableHexes, score, visibleEnemies } from '../src/engine/game';
import { nextRandom } from '../src/engine/rng';
import type { Hex } from '../src/engine/hex';
import type { GameState, MapData, Rules, Scenario, Unit } from '../src/engine/types';
import { makeWorld, unbridgedRiver } from '../src/engine/world';

const scn = scenarioJson as unknown as Scenario & { bridgesBlown: string[]; guide: { id: string }[] };
const world = makeWorld(rulesJson as unknown as Rules, scn, mapJson as unknown as MapData);
const U = (g: GameState, id: string): Unit => g.units.find((u) => u.id === id)!;
const SEDAN: Hex = [23, 35];
// Sets the seed so the next combat roll is `roll` (stands in for the scenario's script.rolls).
const nextRoll = (g: GameState, roll: number) => {
  for (let s = 1; s < 1e5; s++) if (Math.floor(nextRandom(s).value * 6) + 1 === roll) { g.rngSeed = s; return; }
};
const odds = (g: GameState, ids: string[], target: string) => {
  const p = previewCombat(world, ids.map((id) => U(g, id)), U(g, target), g, { viewer: g.side });
  return { column: p.columnLabel, faces: p.faces };
};

function start(): GameState {
  const g = newGame(world, 1940, { side: 'allied', difficulty: 'easy' }, { german: 't1' });
  g.bridgesBlown = [...scn.bridgesBlown];
  return g;
}

// Turn 1 as the coach walks it: Pontoon bridge, Grossdeutschland onto the heights, 1st Panzer beside Sedan.
function turnOneMoves(g: GameState) {
  expect(playInitiative(world, g, 'pontoon', U(g, 'g-t-1pz').hex).ok).toBe(true);
  nextPhase(world, g);
  expect(moveUnit(world, g, 'g-t-gd', [24, 36])).toBe(true);
  expect(moveUnit(world, g, 'g-t-1pz', [24, 35])).toBe(true);
  nextPhase(world, g);
}

describe('guided first battle', () => {
  it('starts small: two German units, the 55e DI in Sedan, French tanks hidden in the woods', () => {
    const g = start();
    expect(g.side).toBe('german');
    expect(g.units.filter((u) => u.onMap)).toHaveLength(4);
    expect([...visibleEnemies(world, g, 'german')]).toEqual(['a-t-55di']);
    expect(g.objectives?.map((o) => o.label)).toEqual(['Take and hold Sedan']);
    expect(scn.guide.length).toBeGreaterThan(10);
  });

  it('needs the bridge: the Sedan bridges start blown, and Pontoon bridge lays one', () => {
    const g = start();
    expect(unbridgedRiver(world, g, [24, 35], SEDAN)).toBe(true);
    playInitiative(world, g, 'pontoon', U(g, 'g-t-1pz').hex);
    expect(unbridgedRiver(world, g, [24, 35], SEDAN)).toBe(false);
  });

  it('turn 1: alone is 3:2, together is 6:1 and every roll empties Sedan', () => {
    const g = start();
    turnOneMoves(g);
    expect(odds(g, ['g-t-1pz'], 'a-t-55di').column).toBe('3:2');
    const both = odds(g, ['g-t-1pz', 'g-t-gd'], 'a-t-55di');
    expect(both.column).toBe('6:1');
    expect(both.faces.every((f) => f === 'DLR' || f === 'DB')).toBe(true);
    nextRoll(g, 6);
    expect(attack(world, g, ['g-t-1pz', 'g-t-gd'], 'a-t-55di')?.result).toBe('DB');
    expect(advanceAfterCombat(world, g, 'g-t-1pz', SEDAN)).toBe(true);
    nextPhase(world, g);
    expect(U(g, 'g-t-1pz').movesLeft).toBeGreaterThan(0); // the Hold beat: tanks may move again
    expect(U(g, 'g-t-gd').inSupply && U(g, 'g-t-1pz').inSupply).toBe(true);
  });

  it('enemy turn 1: air strike, then Lafontaine reaches Bulson and is beaten off at 1:3', () => {
    const g = start();
    turnOneMoves(g);
    nextRoll(g, 6);
    attack(world, g, ['g-t-1pz', 'g-t-gd'], 'a-t-55di');
    advanceAfterCombat(world, g, 'g-t-1pz', SEDAN);
    nextPhase(world, g);
    nextPhase(world, g); // end turn
    expect(g.side).toBe('allied');
    g.effects.push({ kind: 'disrupt', owner: 'allied', name: 'Air strike', unitId: 'g-t-1pz' });
    nextPhase(world, g);
    expect(reachableHexes(world, g, U(g, 'a-t-laf')).has('23,36')).toBe(true);
    expect(moveUnit(world, g, 'a-t-laf', [23, 36])).toBe(true);
    nextPhase(world, g);
    expect(odds(g, ['a-t-laf'], 'g-t-1pz').column).toBe('1:3');
    nextRoll(g, 2);
    expect(attack(world, g, ['a-t-laf'], 'g-t-1pz')?.result).toBe('AL');
    nextPhase(world, g);
    nextPhase(world, g);
    expect(g.turn).toBe(2);
    expect(g.side).toBe('german');
    // Turn 2's optional attack: 3:1 (one face fails), 4:1 after a Stuka strike (none fail).
    nextPhase(world, g);
    nextPhase(world, g);
    expect(odds(g, ['g-t-1pz', 'g-t-gd'], 'a-t-laf').column).toBe('3:1');
    g.effects.push({ kind: 'disrupt', owner: 'german', name: 'Stuka strike', unitId: 'a-t-laf' });
    expect(odds(g, ['g-t-1pz', 'g-t-gd'], 'a-t-laf').column).toBe('4:1');
    g.effects.pop();
    // Hold Sedan without attacking: a German victory (+6), short of decisive (+8).
    for (let i = 0; i < 8 && !g.gameOver; i++) nextPhase(world, g);
    expect(g.gameOver).toBe(true);
    expect(score(world, g).total).toBe(6);
  });
});
