// The guided first battle teaches with exact numbers ("3:2, risky", "6:1, every roll wins"). These tests walk
// its scripted path through the real rules, so a rules change that breaks a coach line fails here first.
// The engine reads the scenario's own fields: bridgesBlown at the start, the scripted French turn (script.ai, played
// by runAiTurn) and the fixed die rolls (script.rolls).
import { describe, expect, it } from 'vitest';
import rulesJson from '../src/data/rules.json';
import mapJson from '../src/data/france-1940-map.json';
import scenarioJson from '../src/data/first-battle-1940.json';
import { runAiTurn } from '../src/engine/ai';
import { previewCombat } from '../src/engine/combat';
import { advanceAfterCombat, attack, moveUnit, newGame, nextPhase, playInitiative, reachableHexes, score, visibleEnemies } from '../src/engine/game';
import type { Hex } from '../src/engine/hex';
import type { GameState, MapData, Rules, Scenario, Unit } from '../src/engine/types';
import { makeWorld, unbridgedRiver } from '../src/engine/world';

const scn = scenarioJson as unknown as Scenario & { bridgesBlown: string[]; guide: { id: string }[] };
const world = makeWorld(rulesJson as unknown as Rules, scn, mapJson as unknown as MapData);
const U = (g: GameState, id: string): Unit => g.units.find((u) => u.id === id)!;
const SEDAN: Hex = [23, 35];
const odds = (g: GameState, ids: string[], target: string) => {
  const p = previewCombat(world, ids.map((id) => U(g, id)), U(g, target), g, { viewer: g.side });
  return { column: p.columnLabel, faces: p.faces };
};

function start(seed = 1940): GameState {
  return newGame(world, seed, { side: 'allied', difficulty: 'easy' }, { german: 't1' });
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
    expect(g.bridgesBlown).toEqual(scn.bridgesBlown);
    turnOneMoves(g);
    expect(odds(g, ['g-t-1pz'], 'a-t-55di').column).toBe('3:2');
    const both = odds(g, ['g-t-1pz', 'g-t-gd'], 'a-t-55di');
    expect(both.column).toBe('6:1');
    expect(both.faces.every((f) => f === 'DLR' || f === 'DB')).toBe(true);
    const out = attack(world, g, ['g-t-1pz', 'g-t-gd'], 'a-t-55di');
    expect(out?.roll).toBe(6); // script.rolls
    expect(out?.result).toBe('DB');
    expect(g.scriptRolls).toEqual([0]);
    expect(advanceAfterCombat(world, g, 'g-t-1pz', SEDAN)).toBe(true);
    nextPhase(world, g);
    expect(U(g, 'g-t-1pz').movesLeft).toBeGreaterThan(0); // the Hold beat: tanks may move again
    expect(U(g, 'g-t-gd').inSupply && U(g, 'g-t-1pz').inSupply).toBe(true);
  });

  // The German turn 1 as the coach walks it, then the French turn as the script plays it.
  function toTurnTwo(seed = 1940) {
    const g = start(seed);
    turnOneMoves(g);
    attack(world, g, ['g-t-1pz', 'g-t-gd'], 'a-t-55di');
    advanceAfterCombat(world, g, 'g-t-1pz', SEDAN);
    nextPhase(world, g);
    nextPhase(world, g); // end turn
    expect(g.side).toBe('allied');
    const report = runAiTurn(world, g, 'easy');
    return { g, report };
  }

  it('enemy turn 1, as scripted: air strike, then Lafontaine reaches Bulson and is beaten off at 1:3', () => {
    const { g, report } = toTurnTwo();
    const turn = g.log.slice(report.logFrom).filter((l) => l.side === 'allied').map((l) => l.text);
    expect(turn[0]).toMatch(/^Order: .* on 1st Panzer Division: disrupted\.$/); // noLoss: no step lost
    expect(U(g, 'g-t-1pz').steps).toBe(3);
    expect(report.moves.map(({ at: _at, n: _n, ...m }) => m)).toEqual([{ unitId: 'a-t-laf', from: [23, 39], to: [23, 36] }]);
    expect(report.attacks.map(({ at: _at, n: _n, ...a }) => a)).toEqual([{ defender: 'g-t-1pz', attackers: ['a-t-laf'], style: 'hasty', inFocus: false, rushed: true }]);
    expect([report.moves[0].n, report.attacks[0].n]).toEqual([0, 1]); // the move, then the attack
    expect(turn.some((t) => /Roll: 2/.test(t))).toBe(true);
    expect(U(g, 'a-t-laf').steps).toBe(2); // thrown back: AL
    expect(g.scriptRolls).toEqual([0, 1]);
    expect(g.ordersUsed?.raf).toBe(1);
    expect(g.turn).toBe(2);
    expect(g.side).toBe('german');
  });

  it('the scripted turn is the same story whatever the seed', () => {
    for (const seed of [1, 2, 3, 77]) {
      const { g } = toTurnTwo(seed);
      expect(U(g, 'a-t-laf').steps).toBe(2);
      expect(U(g, 'a-t-laf').hex).toEqual([23, 36]);
      expect(U(g, 'g-t-1pz').steps).toBe(3);
    }
  });

  it('turn 2: 3:1 to finish Lafontaine, 4:1 after a Stuka strike; holding Sedan wins (+6)', () => {
    const { g } = toTurnTwo();
    // Turn 2's optional attack: 3:1 (one face fails), 4:1 after a Stuka strike (none fail).
    nextPhase(world, g);
    nextPhase(world, g);
    expect(odds(g, ['g-t-1pz', 'g-t-gd'], 'a-t-laf').column).toBe('3:1');
    g.effects.push({ kind: 'disrupt', owner: 'german', name: 'Stuka strike', unitId: 'a-t-laf' });
    expect(odds(g, ['g-t-1pz', 'g-t-gd'], 'a-t-laf').column).toBe('4:1');
    g.effects.pop();
    // Hold Sedan without attacking: a German victory (+6), short of decisive (+8). The French last half-turn is
    // scripted too: Lafontaine pulls back to the woods.
    nextPhase(world, g);
    nextPhase(world, g);
    expect(g.side).toBe('allied');
    const last = runAiTurn(world, g, 'easy');
    expect(last.moves.map((m) => m.unitId)).toEqual(['a-t-laf']);
    expect(g.gameOver).toBe(true);
    expect(score(world, g).total).toBe(6);
  });
});
