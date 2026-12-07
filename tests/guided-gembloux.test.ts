// The guided Allied battle (Gembloux and the Dyle, 14-15 May 1940) teaches with exact known results: Blow bridges
// stops the attack over the Dyle, the hidden reserve turns the panzers back at Gembloux, and Counterattack plus tanks
// and infantry together push them back. These tests walk its scripted path through the real rules, so a rules change
// that breaks a coach line fails here first.
// The scenario asks the engine for two fields: "combat": "known" and a unit's "reserve": true (in reserve before the
// battle starts). Until the engine reads them, start() applies them the same way.
import { describe, expect, it } from 'vitest';
import rulesJson from '../src/data/rules.json';
import mapJson from '../src/data/france-1940-map.json';
import scenarioJson from '../src/data/guided-gembloux-1940.json';
import { runAiTurn } from '../src/engine/ai';
import { knownForecast } from '../src/engine/combat';
import { attack, availableInitiatives, newGame, nextPhase, playInitiative, score } from '../src/engine/game';
import type { Hex } from '../src/engine/hex';
import { reserveReady } from '../src/engine/reserves';
import type { GameState, MapData, Rules, Scenario, Unit } from '../src/engine/types';
import { makeWorld, unbridgedRiver } from '../src/engine/world';

type Beat = { id: string; spot: { ui?: string; id?: string; unit?: string; hex?: Hex; place?: string } };
const scn = scenarioJson as unknown as Scenario & { combat: string; guide: Beat[]; units: (Unit & { reserve?: boolean })[] };
const world = makeWorld(rulesJson as unknown as Rules, scn, mapJson as unknown as MapData);
const U = (g: GameState, id: string): Unit => g.units.find((u) => u.id === id)!;
const LEUVEN_BRIDGE = '20,19|21,19';

function start(withReserve = true, seed = 1940): GameState {
  const g = newGame(world, seed, { side: 'german', difficulty: 'easy' }, { allied: 'l1' }, { combat: scn.combat as 'known' });
  for (const u of scn.units) {
    const s = U(g, u.id);
    if (!withReserve) delete s.reserveSet;
    else if (u.reserve && s.reserveSet === undefined) s.reserveSet = 0;
  }
  return g;
}
function endTurn(g: GameState) {
  const side = g.side;
  while (g.side === side && !g.gameOver) nextPhase(world, g);
}
// Turn 1 as the coach walks it, then the scripted German turn.
function toTurnTwo(withReserve = true) {
  const g = start(withReserve);
  expect(playInitiative(world, g, 'blow', U(g, 'a-l-3div').hex).ok).toBe(true);
  endTurn(g);
  runAiTurn(world, g);
  return g;
}

describe('guided Allied battle: Gembloux', () => {
  it('starts small: the Allies move first with two orders, and the 3e DLM is a ready reserve', () => {
    const g = start();
    expect(scn.combat).toBe('known');
    expect(g.side).toBe('allied');
    expect(g.units.filter((u) => u.onMap)).toHaveLength(6);
    expect(g.objectives?.map((o) => o.label)).toEqual(['Hold Gembloux']);
    const ids = availableInitiatives(world, g).map((s) => s.initiative.id).sort();
    expect(ids).toEqual(['blow', 'counter']);
    g.side = 'german';
    expect(reserveReady(world, g, U(g, 'a-l-3dlm'))).toBe(true);
  });

  it('Blow bridges at Leuven takes down the Dyle bridge beside the British 3rd Division', () => {
    const g = start();
    expect(unbridgedRiver(world, g, [20, 19], [21, 19])).toBe(false);
    playInitiative(world, g, 'blow', U(g, 'a-l-3div').hex);
    expect(g.bridgesBlown).toContain(LEUVEN_BRIDGE);
    expect(unbridgedRiver(world, g, [20, 19], [21, 19])).toBe(true);
  });

  it('the German turn: the attack over the blown Dyle is thrown back, and the reserve turns the panzers back at Gembloux', () => {
    const g = toTurnTwo();
    expect(g.side).toBe('allied');
    expect(g.turn).toBe(2);
    expect(U(g, 'g-l-xi').hex).toEqual([21, 19]);
    expect(U(g, 'g-l-xi').steps).toBe(2);
    expect(U(g, 'a-l-3div').steps).toBe(3);
    expect(U(g, 'a-l-dm').hex).toEqual([22, 24]);
    expect(U(g, 'a-l-dm').steps).toBe(3);
    expect(U(g, 'g-l-4pz').hex).toEqual([23, 24]);
    const reserveLine = g.log.find((l) => l.tag === 'reserve');
    expect(reserveLine?.text).toContain('Hidden reserve revealed: 3e DLM');
    // Joining the defence frees the reserve: the coach says it can move and fight on turn 2.
    expect(U(g, 'a-l-3dlm').reserveSet).toBeUndefined();
  });

  it('without the reserve, the same German turn takes Gembloux (so the reserve is what saved it)', () => {
    const g = toTurnTwo(false);
    expect(U(g, 'a-l-dm').hex).not.toEqual([22, 24]);
  });

  it('turn 2: Counterattack, then tanks and Moroccans together push 4th Panzer back; the tanks alone do nothing', () => {
    const g = toTurnTwo();
    expect(playInitiative(world, g, 'counter', U(g, 'g-l-4pz').hex).ok).toBe(true);
    nextPhase(world, g);
    nextPhase(world, g);
    expect(g.phase).toBe('combat');
    const alone = knownForecast(world, [U(g, 'a-l-3dlm')], U(g, 'g-l-4pz'), g, { viewer: 'allied' })!;
    expect(alone.result).toBe('NE');
    const both = knownForecast(world, [U(g, 'a-l-3dlm'), U(g, 'a-l-dm')], U(g, 'g-l-4pz'), g, { viewer: 'allied' })!;
    expect(both.columnLabel).toBe('3:2');
    expect(both.result).toBe('DR');
    const out = attack(world, g, ['a-l-3dlm', 'a-l-dm'], 'g-l-4pz');
    expect(out?.result).toBe('DR');
    expect(U(g, 'g-l-4pz').hex).not.toEqual([23, 24]);
  });

  it('holding Gembloux to the end of 15 May is an Allied victory, with or without the counterattack', () => {
    for (const counter of [true, false]) {
      const g = toTurnTwo();
      if (counter) {
        playInitiative(world, g, 'counter', U(g, 'g-l-4pz').hex);
        nextPhase(world, g); nextPhase(world, g);
        attack(world, g, ['a-l-3dlm', 'a-l-dm'], 'g-l-4pz');
      }
      endTurn(g);
      if (!g.gameOver) runAiTurn(world, g);
      expect(g.gameOver).toBe(true);
      expect(score(world, g).grade).toBe('Allied victory');
    }
  });

  it('every beat points at something in this battle', () => {
    const units = new Set(scn.units.map((u) => u.id));
    const places = new Set([...scn.places.map((p) => p.name), 'Leuven']);
    expect(scn.guide.length).toBeGreaterThan(10);
    for (const b of scn.guide) {
      if (b.spot.unit) expect(units.has(b.spot.unit), b.id).toBe(true);
      if (b.spot.place) expect(places.has(b.spot.place), b.id).toBe(true);
      if (b.spot.ui === 'order') expect(['blow', 'counter']).toContain(b.spot.id);
    }
  });
});
