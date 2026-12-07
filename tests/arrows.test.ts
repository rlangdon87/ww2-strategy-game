import { describe, expect, it } from 'vitest';
import rulesJson from '../src/data/rules.json';
import scenarioJson from '../src/data/test-scenario.json';
import { addArrow, cancelArrow, runArrowAttacks, runArrowMoves, tidyArrows } from '../src/engine/arrows';
import { newGame, nextPhase } from '../src/engine/game';
import { distance } from '../src/engine/hex';
import { unitMaxMoves } from '../src/engine/movement';
import type { Rules, Scenario } from '../src/engine/types';
import { makeWorld } from '../src/engine/world';

const world = makeWorld(rulesJson as unknown as Rules, scenarioJson as unknown as Scenario);
const inMove = () => { const s = newGame(world, 7); nextPhase(world, s); return s; };
const u = (s: ReturnType<typeof newGame>, id: string) => s.units.find((x) => x.id === id)!;

describe('arrow orders', () => {
  it('a Bold arrow gives tanks +1 movement, and cancelling takes it away', () => {
    const s = inMove();
    const base = unitMaxMoves(world, u(s, 'g-1pz'), s);
    const a = addArrow(world, s, 'german', ['g-1pz', 'g-inf1'], [1, 4], 'bold')!;
    expect(u(s, 'g-1pz').movesLeft).toBe(base + 1);
    expect(unitMaxMoves(world, u(s, 'g-inf1'), s)).toBe(4);
    cancelArrow(world, s, a.id);
    expect(u(s, 'g-1pz').movesLeft).toBe(base);
  });

  it('arrow units move toward the target', () => {
    const s = inMove();
    const target: [number, number] = [9, 9];
    const d0 = distance(u(s, 'g-inf3').hex, target);
    addArrow(world, s, 'german', ['g-inf3'], target, 'cautious');
    const moves = runArrowMoves(world, s);
    expect(moves.length).toBe(1);
    expect(distance(u(s, 'g-inf3').hex, target)).toBeLessThan(d0);
  });

  it('a unit moves to one arrow only, and finished arrows are tidied away', () => {
    const s = inMove();
    addArrow(world, s, 'german', ['g-1pz', 'g-2pz'], [1, 4], 'bold');
    addArrow(world, s, 'german', ['g-2pz'], [1, 1], 'cautious');
    expect(s.arrows!.find((a) => a.intent === 'bold')!.unitIds).toEqual(['g-1pz']);
    addArrow(world, s, 'german', ['g-mot'], u(s, 'g-mot').hex, 'bold');
    expect(tidyArrows(world, s).length).toBe(1);
  });

  it('Cautious units never end next to two enemies, and dig in when they hold still', () => {
    const s = inMove();
    addArrow(world, s, 'german', ['g-1pz'], [4, 5], 'cautious');
    runArrowMoves(world, s);
    const near = s.units.filter((e) => e.side === 'allied' && e.onMap && distance(e.hex, u(s, 'g-1pz').hex) <= 1).length;
    expect(near).toBeLessThan(2);
    addArrow(world, s, 'german', ['g-inf2'], [0, 0], 'cautious');
    u(s, 'g-inf2').movesLeft = 0;
    runArrowMoves(world, s);
    expect(s.effects.some((e) => e.kind === 'digIn' && e.unitId === 'g-inf2')).toBe(true);
  });

  it('arrow attacks only go in when the odds meet the intent', () => {
    const s = inMove();
    // Put a lone infantry corps next to the French: at 1:1 neither intent attacks.
    u(s, 'g-inf1').hex = [6, 5];
    addArrow(world, s, 'german', ['g-inf1'], [5, 5], 'bold');
    nextPhase(world, s);
    expect(runArrowAttacks(world, s).length).toBe(0);
  });
});

import mapJson from '../src/data/france-1940-map.json';
import campaignJson from '../src/data/france-1940.json';
import { tempoInReach } from '../src/engine/game';
import type { MapData } from '../src/engine/types';

describe('dated goals are reachable', () => {
  const campaign = makeWorld(rulesJson as unknown as Rules, campaignJson as unknown as Scenario, mapJson as unknown as MapData);
  it('the Sedan tempo hint shows for Sichelschnitt but not for Gelb I, whose panzers start far north', () => {
    expect(tempoInReach(campaign, newGame(campaign, 1, undefined, { german: 'g1', allied: 'a1' }), 'Sedan')).toBe(true);
    expect(tempoInReach(campaign, newGame(campaign, 1, undefined, { german: 'g2', allied: 'a1' }), 'Sedan')).toBe(false);
  });
  it('every tempo place is in reach of some German armour at the start, under the historical plan', () => {
    const s = newGame(campaign, 1, undefined, { german: 'g1', allied: 'a1' });
    // Later tempo places are judged from where the armour starts: at most 2 hexes short per turn of play allowed.
    for (const p of campaign.scenario.places.filter((x) => x.early)) {
      const ok = tempoInReach(campaign, s, p.name);
      if (!ok) expect(p.early!.by).toBeGreaterThan(2);
    }
  });
});

describe('arrows respect supply and keep together (round 13 staff officer)', () => {
  it('an arrow never drives past the supply line, and says it is held at the edge', async () => {
    const { HELD_AT_SUPPLY } = await import('../src/engine/arrows');
    const { suppliedHexes } = await import('../src/engine/supply');
    const w = makeWorld(rulesJson as unknown as Rules, scenarioJson as unknown as Scenario);
    w.rules.supply.rangeHexes = 2;
    const s = newGame(w, 7); nextPhase(w, s);
    for (const e of s.units) if (e.side === 'allied') e.onMap = false;
    const m = u(s, 'g-mot');
    addArrow(w, s, 'german', ['g-mot'], [0, 5], 'bold');
    for (let i = 0; i < 3; i++) { m.movesLeft = unitMaxMoves(w, m, s); m.moved = false; runArrowMoves(w, s); }
    expect(suppliedHexes(w, s, 'german').has(`${m.hex[0]},${m.hex[1]}`)).toBe(true);
    expect(s.arrows![0].stalled).toBe(HELD_AT_SUPPLY);
  });

  it('units under one arrow stay within 2 hexes of each other', () => {
    const s = inMove();
    for (const e of s.units) if (e.side === 'allied') e.onMap = false;
    addArrow(world, s, 'german', ['g-1pz', 'g-inf1'], [0, 5], 'bold');
    runArrowMoves(world, s);
    expect(distance(u(s, 'g-1pz').hex, u(s, 'g-inf1').hex)).toBeLessThanOrEqual(2);
  });
});
