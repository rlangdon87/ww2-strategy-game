// Turning-point cards added by the history pass (tools/build_scenarios.py): each fires on its trigger, and each
// option does what its card text says.
import { describe, expect, it } from 'vitest';
import rulesJson from '../src/data/rules.json';
import mapJson from '../src/data/france-1940-map.json';
import campaignJson from '../src/data/france-1940.json';
import { type Hex, distance, hexKey, neighbors } from '../src/engine/hex';
import { endTurn, newGame, score } from '../src/engine/game';
import { orderCost } from '../src/engine/initiatives';
import { checkCards, moveMod, placeHex, resolveCard, columnMods } from '../src/engine/plans';
import type { GameState, MapData, Rules, Scenario, Unit } from '../src/engine/types';
import { makeWorld } from '../src/engine/world';

const W = makeWorld(rulesJson as unknown as Rules, campaignJson as unknown as Scenario, mapJson as unknown as MapData);
const U = (s: GameState, id: string): Unit => s.units.find((u) => u.id === id)!;
const free = (s: GameState, h: Hex) => !s.units.some((u) => u.onMap && u.steps > 0 && hexKey(u.hex) === hexKey(h)) && W.terrain[h[1]][h[0]] !== 'S';
const ini = (id: string) => W.rules.initiatives.find((i) => i.id === id)!;
// The card data comes in the history thread's own change: until then these tests skip.
const missing = (id: string) => !(W.scenario.cards ?? []).some((c) => c.id === id);
// A fresh campaign at the start of one side's orders, with every other card already seen.
function at(turn: number, side: 'german' | 'allied', card: string): GameState {
  const s = newGame(W, 7, undefined, { german: 'g1', allied: 'a1' });
  s.turn = turn; s.side = side; s.pendingCard = undefined;
  s.cardsSeen = (W.scenario.cards ?? []).filter((c) => c.id !== card).map((c) => c.id);
  return s;
}
// Put a unit on a free hex within r of a place (r >= 1).
function near(s: GameState, u: Unit, place: string, r = 1) {
  const p = placeHex(W, place)!;
  let ring = [p];
  for (let i = 0; i < r; i++) ring = ring.flatMap((h) => neighbors(h, W.cols, W.rows));
  u.hex = ring.find((h) => distance(h, p) <= r && free(s, h))!;
  u.onMap = true;
}

describe('history pass cards', () => {
  it.skipIf(missing('rotterdam'))('Rotterdam: fires when German troops reach the city, and the ultimatum ends the Dutch war', () => {
    const s = at(2, 'german', 'rotterdam');
    checkCards(W, s);
    expect(s.pendingCard).toBeUndefined();
    near(s, U(s, 'g-9pz'), 'Rotterdam', 2);
    checkCards(W, s);
    expect(s.pendingCard).toBe('rotterdam');
    const before = score(W, s).total;
    resolveCard(W, s, 0);
    endTurn(W, s);
    expect(s.surrendered).toContain('nl');
    expect(score(W, s).total).toBeGreaterThan(before);
    s.side = 'allied';
    expect(orderCost(s, ini('raf'))).toBe(ini('raf').cost - 1);
  });

  it.skipIf(missing('rotterdam'))('Rotterdam: no card once the Netherlands has surrendered', () => {
    const s = at(2, 'german', 'rotterdam');
    near(s, U(s, 'g-9pz'), 'Rotterdam', 2);
    s.surrendered = ['nl'];
    checkCards(W, s);
    expect(s.pendingCard).toBeUndefined();
  });

  it.skipIf(missing('dowding'))("Dowding's fighters: keeping them home makes evacuation cheaper from turn 6", () => {
    const s = at(3, 'allied', 'dowding');
    checkCards(W, s);
    expect(s.pendingCard).toBe('dowding');
    resolveCard(W, s, 0);
    expect(orderCost(s, ini('evacuate'))).toBe(ini('evacuate').cost);
    s.turn = 6;
    expect(orderCost(s, ini('evacuate'))).toBe(ini('evacuate').cost - 1);
  });

  it.skipIf(missing('dowding'))("Dowding's fighters: sending them makes air strikes cheaper now and evacuation dearer later", () => {
    const s = at(3, 'allied', 'dowding');
    checkCards(W, s);
    resolveCard(W, s, 1);
    expect(orderCost(s, ini('raf'))).toBe(ini('raf').cost - 1);
    s.turn = 6;
    expect(orderCost(s, ini('raf'))).toBe(ini('raf').cost);
    expect(orderCost(s, ini('evacuate'))).toBe(ini('evacuate').cost + 1);
  });

  it.skipIf(missing('calais'))('Calais: fires when panzers reach an Allied Calais; holding freezes them next turn', () => {
    const s = at(6, 'allied', 'calais');
    const pz = U(s, 'g-xix');
    near(s, pz, 'Calais', 2);
    const bef = U(s, 'a-bef1');
    near(s, bef, 'Calais', 1);
    checkCards(W, s);
    expect(s.pendingCard).toBe('calais');
    resolveCard(W, s, 0);
    expect(s.effects.some((e) => e.kind === 'digIn' && e.unitId === 'a-bef1')).toBe(true);
    expect(moveMod(W, s, pz).frozen).toBeUndefined(); // not this turn
    s.turn = 7;
    expect(moveMod(W, s, pz).frozen).toBeDefined();
  });

  it.skipIf(missing('calais'))('Calais: evacuating makes Evacuate by sea free there', () => {
    const s = at(6, 'allied', 'calais');
    near(s, U(s, 'g-xix'), 'Calais', 2);
    const bef = U(s, 'a-bef1');
    near(s, bef, 'Calais', 1);
    checkCards(W, s);
    resolveCard(W, s, 1);
    expect(orderCost(s, ini('evacuate'), bef.hex)).toBe(0);
  });

  it.skipIf(missing('paris'))('Paris: an open city is worth 5 less and easy to take; a fortress city is worth 5 more', () => {
    for (const [option, delta] of [[0, -5], [1, 5]] as const) {
      const s = at(11, 'allied', 'paris');
      checkCards(W, s);
      expect(s.pendingCard).toBeUndefined();
      near(s, U(s, 'g-xix'), 'Paris', 3);
      const def = U(s, 'a-6a');
      def.hex = placeHex(W, 'Paris')!; def.onMap = true;
      checkCards(W, s);
      expect(s.pendingCard).toBe('paris');
      const base = score(W, s);
      s.owners[hexKey(placeHex(W, 'Paris')!)] = 'german';
      const taken = score(W, s).total - base.total;
      s.owners[hexKey(placeHex(W, 'Paris')!)] = 'allied';
      resolveCard(W, s, option);
      s.owners[hexKey(placeHex(W, 'Paris')!)] = 'german';
      expect(score(W, s).total - base.total).toBe(taken + delta);
      s.owners[hexKey(placeHex(W, 'Paris')!)] = 'allied';
      const shift = columnMods(W, s, [U(s, 'g-xix')], def).reduce((t, m) => t + m.shift, 0);
      if (option === 0) expect(shift).toBe(2);
      else expect(s.effects.some((e) => e.kind === 'digIn' && e.unitId === 'a-6a')).toBe(true);
    }
  });
});
