// Scenario fields for guided battles: scenario.combat sets the mode when the options set none, and a unit's
// reserve: true starts it in reserve, ready on the first enemy turn.
import { describe, expect, it } from 'vitest';
import rulesJson from '../src/data/rules.json';
import mapJson from '../src/data/france-1940-map.json';
import scenarioJson from '../src/data/guided-gembloux-1940.json';
import quickJson from '../src/data/sedan-1940.json';
import { newGame } from '../src/engine/game';
import { reserveReady } from '../src/engine/reserves';
import type { MapData, Rules, Scenario } from '../src/engine/types';
import { makeWorld } from '../src/engine/world';

const W = makeWorld(rulesJson as unknown as Rules, scenarioJson as unknown as Scenario, mapJson as unknown as MapData);

describe('scenario combat and starting reserves', () => {
  it('uses the scenario combat setting when the options set none, and the options when they do', () => {
    expect(W.scenario.combat).toBe('known');
    expect(newGame(W, 1).options?.combat).toBe('known');
    expect(newGame(W, 1, undefined, undefined, { combat: 'dice' }).options?.combat).toBe('dice');
    const Q = makeWorld(rulesJson as unknown as Rules, quickJson as unknown as Scenario, mapJson as unknown as MapData);
    expect(newGame(Q, 1).options?.combat).toBeUndefined();
  });

  it('starts reserve units in reserve, ready on the first enemy turn', () => {
    const g = newGame(W, 1940, { side: 'german', difficulty: 'easy' }, { allied: 'l1' });
    const ids = (scenarioJson as unknown as Scenario).units.filter((u) => u.reserve).map((u) => u.id);
    expect(ids.length).toBeGreaterThan(0);
    for (const id of ids) {
      const u = g.units.find((x) => x.id === id)!;
      expect(u.reserveSet).toBeDefined();
      // On the enemy's first turn it is ready.
      const enemyTurn = { ...g, side: g.side === 'allied' ? 'german' : 'allied' } as typeof g;
      expect(reserveReady(W, g.side === u.side ? enemyTurn : g, u)).toBe(true);
    }
    // In a dice game there are no reserves.
    const d = newGame(W, 1940, undefined, undefined, { combat: 'dice' });
    for (const id of ids) expect(d.units.find((x) => x.id === id)!.reserveSet).toBeUndefined();
  });
});
