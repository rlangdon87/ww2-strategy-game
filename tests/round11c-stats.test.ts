// Unit service records (beyond-the-nine S4): attacks, wins, steps dealt and lost, places taken, rivers crossed.
import { describe, expect, it } from 'vitest';
import rulesJson from '../src/data/rules.json';
import mapJson from '../src/data/france-1940-map.json';
import scenarioJson from '../src/data/first-battle-1940.json';
import { advanceAfterCombat, attack, moveUnit, newGame, nextPhase, playInitiative, upgradeState } from '../src/engine/game';
import type { GameState, MapData, Rules, Scenario, Unit } from '../src/engine/types';
import { makeWorld } from '../src/engine/world';

const world = makeWorld(rulesJson as unknown as Rules, scenarioJson as unknown as Scenario, mapJson as unknown as MapData);
const U = (g: GameState, id: string): Unit => g.units.find((u) => u.id === id)!;

describe('unit service records', () => {
  it('start empty, and count the attack, the steps, the city taken and the river crossed', () => {
    const g = newGame(world, 1940, { side: 'allied', difficulty: 'easy' }, { german: 't1' });
    expect(g.unitStats).toEqual({});
    playInitiative(world, g, 'pontoon', U(g, 'g-t-1pz').hex);
    nextPhase(world, g);
    moveUnit(world, g, 'g-t-gd', [24, 36]);
    expect(g.unitStats!['g-t-gd'].crossings).toBe(1); // across the Bar onto the heights, by boat
    moveUnit(world, g, 'g-t-1pz', [24, 35]);
    nextPhase(world, g);
    const before = U(g, 'a-t-55di').steps;
    const out = attack(world, g, ['g-t-1pz', 'g-t-gd'], 'a-t-55di')!;
    expect(out.result).toBe('DB');
    const dealt = before - (U(g, 'a-t-55di').onMap ? U(g, 'a-t-55di').steps : 0);
    expect(dealt).toBeGreaterThan(0);
    for (const id of ['g-t-1pz', 'g-t-gd']) expect(g.unitStats![id]).toMatchObject({ attacks: 1, wins: 1, stepsDealt: dealt, stepsLost: 0 });
    expect(g.unitStats!['a-t-55di'].stepsLost).toBe(dealt);
    expect(advanceAfterCombat(world, g, 'g-t-1pz', [23, 35])).toBe(true);
    expect(g.unitStats!['g-t-1pz']).toMatchObject({ cities: ['Sedan'], crossings: 1 });
  });

  it('old saves get an empty record', () => {
    const g = newGame(world, 1);
    delete g.unitStats; delete g.ordersUsed; delete g.options;
    upgradeState(g);
    expect(g.unitStats).toEqual({});
    expect(g.ordersUsed).toEqual({});
    expect(g.options).toEqual({});
  });
});
