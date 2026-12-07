// Round 11b: the pace and balance package from the balance report (supply cost through enemy ground, livelier card
// triggers, Leopold, the Dutch surrender, plan goals that count places, the computer's orders, worn panzers
// pulling back, and the step refit).
import { describe, expect, it } from 'vitest';
import rulesJson from '../src/data/rules.json';
import mapJson from '../src/data/france-1940-map.json';
import campaignJson from '../src/data/france-1940.json';
import quickJson from '../src/data/sedan-1940.json';
import { type AiReport, runAiTurn, withdrawWorn } from '../src/engine/ai';
import { type Hex, distance, hexKey, neighbors } from '../src/engine/hex';
import { endTurn, newGame } from '../src/engine/game';
import { aiCardChoice, checkCards, checkObjectives, coastHex, objectiveMet, placeHex } from '../src/engine/plans';
import { enemyGroundCost, suppliedHexes, updateSupply } from '../src/engine/supply';
import { wearAndRefit } from '../src/engine/tactics';
import type { GameState, MapData, Rules, Scenario, Unit } from '../src/engine/types';
import { type World, makeWorld } from '../src/engine/world';

function world(edit?: (r: Rules) => void, scn: unknown = campaignJson): World {
  const rules = JSON.parse(JSON.stringify(rulesJson)) as Rules;
  edit?.(rules);
  return makeWorld(rules, scn as Scenario, mapJson as unknown as MapData);
}
const W = world();
const U = (s: GameState, id: string): Unit => s.units.find((u) => u.id === id)!;
const free = (w: World, s: GameState, h: Hex) => w.terrain[h[1]][h[0]] !== 'S' && !s.units.some((u) => u.onMap && hexKey(u.hex) === hexKey(h));
function place(w: World, s: GameState, u: Unit, name: string, r: number): void {
  const p = placeHex(w, name)!;
  for (let row = 0; row < w.rows; row++) for (let col = 0; col < w.cols; col++) {
    const h: Hex = [col, row];
    if (distance(h, p) === r && free(w, s, h)) { u.hex = h; u.onMap = true; return; }
  }
  throw new Error(`no hex ${r} from ${name}`);
}
// A fresh campaign at the start of one side's orders, with every other card already seen.
function cardAt(turn: number, side: 'german' | 'allied', card: string): GameState {
  const s = newGame(W, 7, undefined, { german: 'g1', allied: 'a1' });
  s.turn = turn; s.side = side; s.pendingCard = undefined;
  s.cardsSeen = (W.scenario.cards ?? []).filter((c) => c.id !== card).map((c) => c.id);
  return s;
}

describe('round 11b: supply through enemy-held ground', () => {
  // Every unit off the map and every hex Allied-held: supply runs in from the German (east) edge, one cost per hex.
  function empty(w: World): { s: GameState; row: number } {
    const s = newGame(w, 1);
    for (const u of s.units) u.onMap = false;
    s.control = s.control!.split('').map((c) => (c === '-' ? c : 'a')).join('');
    for (let row = 10; row < w.rows; row++) {
      const ok = Array.from({ length: 12 }, (_, i) => w.cols - 1 - i).every((c) => w.terrain[row][c] === '.');
      if (ok) return { s, row };
    }
    throw new Error('no open row');
  }
  it('costs 1 per hex now (the rules number), so supply reaches as far as on friendly ground', () => {
    expect(enemyGroundCost(W)).toBe(1);
    const { s, row } = empty(W);
    const reach = W.rules.supply.rangeHexes;
    const far: Hex = [W.cols - 1 - Math.min(reach, 11), row];
    expect(suppliedHexes(W, s, 'german').has(hexKey(far))).toBe(true);
  });
  it('a cost of 2 (the old rule) halves the reach', () => {
    const w2 = world((r) => { r.supply.enemyGroundCost = 2; });
    const w0 = world((r) => { delete (r.supply as { enemyGroundCost?: number }).enemyGroundCost; });
    expect(enemyGroundCost(w0)).toBe(2);
    const { s, row } = empty(w2);
    const reach = w2.rules.supply.rangeHexes;
    const far: Hex = [w2.cols - 1 - Math.min(reach, 11), row];
    expect(suppliedHexes(w2, s, 'german').has(hexKey(far))).toBe(false);
  });
});

describe('round 11b: rules numbers', () => {
  it('panzers defend at 3 per step and exploit at full movement', () => {
    expect(W.rules.unitTypes.armor.defensePerStep).toBe(3);
    expect(W.rules.movement.exploitMovementMultiplier).toBe(1);
  });
});

describe('round 11b: card triggers and choices', () => {
  it('the halt order fires when German armour reaches any coast hex, while the Allies hold Dunkirk', () => {
    const s = cardAt(6, 'german', 'haltorder');
    checkCards(W, s);
    expect(s.pendingCard).toBeUndefined();
    const pz = U(s, 'g-xix');
    const abb = placeHex(W, 'Abbeville')!;
    let shore: Hex | undefined;
    for (let r = 0; r < W.rows; r++) for (let c = 0; c < W.cols; c++) {
      const h: Hex = [c, r];
      if (coastHex(W, h) && free(W, s, h) && distance(h, placeHex(W, 'Dunkirk')!) > 6 && (!shore || distance(h, abb) < distance(shore, abb))) shore = h;
    }
    expect(shore).toBeDefined();
    pz.hex = shore!;
    checkCards(W, s);
    expect(s.pendingCard).toBe('haltorder');
  });
  it('the halt order also fires with armour within 3 of Abbeville, Boulogne or Calais', () => {
    const s = cardAt(6, 'german', 'haltorder');
    place(W, s, U(s, 'g-xix'), 'Abbeville', 3);
    checkCards(W, s);
    expect(s.pendingCard).toBe('haltorder');
  });
  it('the halt order also fires with armour within 6 of Dunkirk', () => {
    const s = cardAt(6, 'german', 'haltorder');
    place(W, s, U(s, 'g-xix'), 'Dunkirk', 6);
    checkCards(W, s);
    expect(s.pendingCard).toBe('haltorder');
  });
  it('Arras fires with German armour within 4 of Arras and any British unit in France', () => {
    const s = cardAt(5, 'allied', 'arras');
    place(W, s, U(s, 'g-xix'), 'Arras', 5);
    checkCards(W, s);
    expect(s.pendingCard).toBeUndefined();
    place(W, s, U(s, 'g-xix'), 'Arras', 4);
    checkCards(W, s);
    expect(s.pendingCard).toBe('arras');
    const t = cardAt(5, 'allied', 'arras');
    place(W, t, U(t, 'g-xix'), 'Arras', 4);
    for (const u of t.units) if (u.nation === 'uk') u.onMap = false;
    checkCards(W, t);
    expect(t.pendingCard).toBeUndefined();
  });
  it("the Allied computer always fights on at Leopold's decision", () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const s = newGame(W, seed);
      s.turn = 6 + seed; s.side = 'allied'; s.pendingCard = 'leopold';
      expect(aiCardChoice(W, s)).toBe(1);
    }
  });
  it('Capitulate has an upside: the Germans in Belgium are held for a turn and evacuation is free', () => {
    const card = W.scenario.cards!.find((c) => c.id === 'leopold')!;
    const kinds = card.options[0].effects.map((e) => e.kind);
    expect(kinds).toEqual(expect.arrayContaining(['surrenderNow', 'freeze', 'moveBonus', 'freeOrder']));
  });
});

describe('round 11b: surrenders and plan goals', () => {
  it('the Netherlands give up when one of their cities falls', () => {
    const s = newGame(W, 3);
    s.owners[hexKey(placeHex(W, 'Rotterdam')!)] = 'german';
    endTurn(W, s);
    expect(s.surrendered).toContain('nl');
  });
  it('Escaut no longer makes Belgium give up a city early', () => {
    const esc = W.scenario.plans!.allied.find((p) => p.id === 'a3')!;
    expect((esc.effects ?? []).some((e) => e.kind === 'surrenderNeed')).toBe(false);
  });
  it('plan goals have moved: Reach the sea by turn 8, Knock out Belgium by turn 7', () => {
    const g = W.scenario.plans!.german;
    expect(g.find((p) => p.id === 'g1')!.objective.atEndOfTurn).toBe(8);
    expect(g.find((p) => p.id === 'g2')!.objective.atEndOfTurn).toBe(7);
  });
  it('Reach the sea is won the first turn Germany holds a Channel port, up to its deadline', () => {
    const s = newGame(W, 3, undefined, { german: 'g1', allied: 'a1' });
    const o = s.objectives!.find((x) => x.label === 'Reach the sea')!;
    expect(o.reach).toBe(true);
    s.turn = 5;
    checkObjectives(W, s, false);
    expect(o.done).toBeUndefined();
    s.owners[hexKey(placeHex(W, 'Abbeville')!)] = 'german';
    checkObjectives(W, s, false);
    expect(o.done).toBe('won');
    expect(s.bonus?.some((b) => b.label === 'Reach the sea')).toBe(true);
    // An ordinary hold goal still waits for its own turn.
    const kb = { ...W.scenario.plans!.german.find((p) => p.id === 'g2')!.objective };
    expect(kb.reach).toBeUndefined();
  });
  it('a goal with a count is met by holding that many of its places (Defence in depth: 3 of 4)', () => {
    const Q = world(undefined, quickJson);
    const s = newGame(Q, 2, undefined, { german: 'gq1', allied: 'aq2' });
    const o = { ...Q.scenario.plans!.allied.find((p) => p.id === 'aq2')!.objective, side: 'allied' as const };
    expect(o.count).toBe(3);
    for (const u of s.units) if (u.side === 'allied') u.onMap = false;
    const ids = s.units.filter((u) => u.side === 'allied' && Q.rules.unitTypes[u.type].movement > 0 && !Q.rules.unitTypes[u.type].hq).map((u) => u.id);
    o.hold.slice(0, 2).forEach((n, i) => { const u = U(s, ids[i]); u.hex = placeHex(Q, n)!; u.onMap = true; u.inSupply = true; });
    expect(objectiveMet(Q, s, o)).toBe(false);
    const u = U(s, ids[2]); u.hex = placeHex(Q, o.hold[2])!; u.onMap = true; u.inSupply = true;
    expect(objectiveMet(Q, s, o)).toBe(true);
  });
});

describe('round 11b: the computer', () => {
  it('drops paratroopers beside Rotterdam on turn 1 (the city holds out, so the Dutch fight on)', () => {
    for (const seed of [1, 2, 3]) {
      const s = newGame(W, seed, undefined, { german: 'g1', allied: 'a1' });
      runAiTurn(W, s, 'normal');
      const para = s.units.find((u) => u.id.startsWith('german-paras'));
      expect(para).toBeDefined();
      expect(distance(para!.hex, placeHex(W, 'Rotterdam')!)).toBe(1);
      expect(s.surrendered ?? []).not.toContain('nl');
    }
  });
  it('pulls a worn panzer next to two enemy units back to a supplied hex out of contact', () => {
    const s = newGame(W, 5);
    s.phase = 'move';
    const pz = U(s, 'g-xix');
    pz.steps = 1;
    // Two Allied corps beside it, on open ground in Belgium.
    const foes = ['a-1-iii', 'a-1-v'].map((id) => U(s, id));
    const at = s.units.filter((u) => u.side === 'german' && u.onMap)[0].hex;
    pz.hex = at; // reuse a hex we know is on land; nudge the owner aside
    s.units.filter((u) => u.id !== pz.id && hexKey(u.hex) === hexKey(at)).forEach((u) => { u.onMap = false; });
    const spots = neighbors(at, W.cols, W.rows).filter((h) => free(W, s, h));
    foes.forEach((f, i) => { f.hex = spots[i]; f.onMap = true; });
    pz.movesLeft = 7;
    updateSupply(W, s, 'german');
    expect(pz.inSupply).toBe(true);
    const report: AiReport = { moves: [], logFrom: 0, attacks: [] };
    const out = withdrawWorn(W, s, report);
    expect(out).toContain(pz.id);
    expect(foes.every((f) => distance(f.hex, pz.hex) > 1)).toBe(true);
    expect(suppliedHexes(W, s, 'german').has(hexKey(pz.hex))).toBe(true);
    expect(report.moves.some((m) => m.unitId === pz.id)).toBe(true);
  });
  it('leaves a worn panzer alone when it is in supply with only one enemy beside it', () => {
    const s = newGame(W, 5);
    s.phase = 'move';
    for (const u of s.units) if (u.side === 'german' && W.rules.unitTypes[u.type].armour) u.steps = 1;
    const out = withdrawWorn(W, s, { moves: [], logFrom: 0, attacks: [] });
    expect(out).toEqual([]);
  });
});

describe('round 11b: refit', () => {
  it('with refitToSteps set, a resting tank unit in supply and out of contact regains a step (once a turn)', () => {
    const w = world((r) => { (r.tactics as Record<string, unknown>).refitToSteps = 2; });
    const s = newGame(w, 4);
    const pz = U(s, 'g-xix');
    pz.steps = 1; pz.hexesMoved = 0; pz.hasAttacked = false; pz.inSupply = true;
    const lost = s.stepsLost.german;
    expect(wearAndRefit(w, s, 'german').some((t) => t.includes(pz.name))).toBe(true);
    expect(pz.steps).toBe(2);
    wearAndRefit(w, s, 'german');
    expect(pz.steps).toBe(2); // only up to refitToSteps
    expect(s.stepsLost.german).toBe(lost); // regained steps don't change the score
  });
  it('a unit that moved does not regain a step', () => {
    const w = world((r) => { (r.tactics as Record<string, unknown>).refitToSteps = 3; });
    const s = newGame(w, 4);
    const pz = U(s, 'g-xix');
    pz.steps = 1; pz.hexesMoved = 2; pz.inSupply = true;
    wearAndRefit(w, s, 'german');
    expect(pz.steps).toBe(1);
  });
});
