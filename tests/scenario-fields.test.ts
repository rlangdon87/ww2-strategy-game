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

describe('Huntziger holds the Stonne heights (quick battle)', () => {
  it('3e DCR and XXI Corps may not move on turns 1-2 but may still attack, and are free from turn 3', async () => {
    const { unitMaxMoves } = await import('../src/engine/movement');
    const Q = makeWorld(rulesJson as unknown as Rules, quickJson as unknown as Scenario, mapJson as unknown as MapData);
    const s = newGame(Q, 5);
    const ids = ['a-3dcr', 'a-xxi'];
    const mods = (s.mods ?? []).filter((m) => m.kind === 'freeze' && (m as { filter?: { ids?: string[] } }).filter?.ids?.includes('a-3dcr'));
    expect(mods).toHaveLength(1);
    expect((mods[0] as { mayAttack?: boolean }).mayAttack).toBe(true);
    for (const id of ids) {
      const u = s.units.find((x) => x.id === id)!;
      s.phase = 'move';
      s.turn = 2;
      expect(unitMaxMoves(Q, u, s)).toBe(0);
      s.turn = 3;
      expect(unitMaxMoves(Q, u, s)).toBeGreaterThan(0);
    }
  });
});

describe('French counterattacks stay on the south bank (quick battle, turns 1-2)', () => {
  it('no Allied unit may enter or attack across the Meuse or the Chiers near Sedan before turn 3', async () => {
    const { reachableHexes } = await import('../src/engine/movement');
    const { eligibleAttackers } = await import('../src/engine/combat');
    const { hexKey } = await import('../src/engine/hex');
    const Q = makeWorld(rulesJson as unknown as Rules, quickJson as unknown as Scenario, mapJson as unknown as MapData);
    const s = newGame(Q, 5);
    const m = (s.mods ?? []).find((x) => x.kind === 'keepOut')!;
    const north = new Set(m.hexes);
    // Sedan and Stonne stay open; the German start hexes are all on the north bank.
    expect(north.has('23,35')).toBe(false);
    for (const u of s.units.filter((x) => x.onMap && x.side === 'german' && x.type !== 'hq')) expect(north.has(hexKey(u.hex))).toBe(true);
    for (const u of s.units.filter((x) => x.onMap && x.side === 'allied')) expect(north.has(hexKey(u.hex))).toBe(false);
    // 55e DI in Sedan, next to XIX Panzer Corps across the river: no entry and no attack on turn 2, both on turn 3.
    const d = s.units.find((x) => x.id === 'a-55di')!;
    const g = s.units.find((x) => x.id === 'g-xix')!;
    g.hex = [23, 34];
    expect(north.has('23,34')).toBe(true);
    s.side = 'allied'; s.phase = 'move'; d.movesLeft = 9;
    s.turn = 2;
    expect([...reachableHexes(Q, s, d).keys()].some((k) => north.has(k))).toBe(false);
    expect(eligibleAttackers(Q, s, g).map((u) => u.id)).not.toContain('a-55di');
    s.turn = 3;
    expect([...reachableHexes(Q, s, d).keys()].some((k) => north.has(k))).toBe(true);
    expect(eligibleAttackers(Q, s, g).map((u) => u.id)).toContain('a-55di');
  });
});
