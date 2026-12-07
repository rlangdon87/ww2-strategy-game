// Round 11: breakout movement, pontoon reach, and the computer opponent's review fixes (refit, Prepare, Stand fast,
// Counterattack, dig-in).
import { beforeAll, describe, expect, it } from 'vitest';
import rulesJson from '../src/data/rules.json';
import mapJson from '../src/data/france-1940-map.json';
import campaignJson from '../src/data/france-1940.json';
import { type AiReport, DIFFICULTY, runAiTurn } from '../src/engine/ai';
import { type Hex, distance, hexKey, neighbors } from '../src/engine/hex';
import { newGame } from '../src/engine/game';
import { applyEffects } from '../src/engine/plans';
import { pontoonEdges, riverEdgesOf } from '../src/engine/initiatives';
import { reachableHexes } from '../src/engine/movement';
import type { GameState, MapData, Rules, Scenario, Unit } from '../src/engine/types';
import { type World, hasEffect, makeWorld, riverBetween } from '../src/engine/world';

function world(edit?: (r: Rules) => void): World {
  const rules = JSON.parse(JSON.stringify(rulesJson)) as Rules;
  edit?.(rules);
  return makeWorld(rules, campaignJson as unknown as Scenario, mapJson as unknown as MapData);
}
const W = world();
const U = (s: GameState, id: string): Unit => s.units.find((u) => u.id === id)!;
const WEAR = (W.rules.tactics as { wearLimit: number }).wearLimit;

// A corridor one hex wide along a row of clear ground, sea on both sides (A B C D E F from west to east), with every
// unit taken off the map nearby. Returns the corridor hexes; the sea is cut back where a test wants an enemy.
function corridor(w: World, s: GameState): Hex[] {
  for (let r = 30; r < w.rows - 4; r += 2) for (let c = 4; c < w.cols - 10; c++) {
    const row: Hex[] = [0, 1, 2, 3, 4, 5].map((i) => [c + i, r]);
    if (!row.every((h) => w.terrain[h[1]][h[0]] === '.')) continue;
    if (row.some((h, i) => i && riverBetween(w, row[i - 1], h))) continue;
    for (const u of s.units) if (u.onMap && Math.abs(u.hex[0] - c) < 10 && Math.abs(u.hex[1] - r) < 6) u.onMap = false;
    const t = w.terrain.map((x) => x.split(''));
    const key = new Set(row.map(hexKey));
    for (const h of row) for (const n of neighbors(h, w.cols, w.rows)) if (!key.has(hexKey(n))) t[n[1]][n[0]] = 'S';
    w.terrain = t.map((x) => x.join(''));
    return row;
  }
  throw new Error('no corridor');
}
const land = (w: World, h: Hex) => { const t = w.terrain.map((x) => x.split('')); t[h[1]][h[0]] = '.'; w.terrain = t.map((x) => x.join('')); };
// A hex off the corridor next to both b and c (the hex above or below the gap between them).
const between = (w: World, b: Hex, c: Hex, row: Hex[]) => neighbors(b, w.cols, w.rows).find((n) => distance(n, c) === 1 && !row.some((h) => hexKey(h) === hexKey(n)))!;

describe('round 11: breakout through a thin screen', () => {
  function setup(w: World, enemies: number) {
    const s = newGame(w, 3);
    const row = corridor(w, s);
    const tank = U(s, 'g-xix');
    tank.hex = row[0]; tank.onMap = true; tank.inSupply = true; tank.movesLeft = 6;
    const foes = ['a-9-xi', 'a-2-x'].slice(0, enemies).map((id) => U(s, id));
    // One enemy above the gap between B and C; a second one below it makes a real line.
    const spots = [between(w, row[1], row[2], row), neighbors(row[1], w.cols, w.rows).filter((n) => distance(n, row[2]) === 1 && !row.some((h) => hexKey(h) === hexKey(n)))[1]];
    foes.forEach((f, i) => { land(w, spots[i]); f.hex = spots[i]; f.onMap = true; });
    return { s, row, tank };
  }
  it('in the Exploit phase tanks pass a hex touched by one enemy unit, paying 1 extra', () => {
    const w = world();
    const { s, row, tank } = setup(w, 1);
    s.phase = 'exploit';
    const reach = reachableHexes(w, s, tank);
    expect(reach.get(hexKey(row[1]))?.cost).toBe(2);
    expect(reach.has(hexKey(row[3]))).toBe(true);
    // Infantry still stop at the first hex of the zone.
    const inf = U(s, 'g-vi');
    inf.hex = row[0]; tank.onMap = false; inf.onMap = true; inf.movesLeft = 6;
    const r2 = reachableHexes(w, s, inf);
    expect(r2.has(hexKey(row[1]))).toBe(true);
    expect(r2.has(hexKey(row[3]))).toBe(false);
  });
  it('a hex touched by two enemy units still stops them', () => {
    const w = world();
    const { s, row, tank } = setup(w, 2);
    s.phase = 'exploit';
    const reach = reachableHexes(w, s, tank);
    expect(reach.has(hexKey(row[1]))).toBe(true);
    expect(reach.has(hexKey(row[3]))).toBe(false);
  });
  it('in the Move phase the zone stops them unless moveZocBreakout is on, and then only for tanks free of command delay', () => {
    const off = world((r) => { r.movement.moveZocBreakout = false; });
    let x = setup(off, 1);
    x.s.phase = 'move';
    expect(reachableHexes(off, x.s, x.tank).has(hexKey(x.row[3]))).toBe(false);
    const on = world((r) => { r.movement.moveZocBreakout = true; });
    x = setup(on, 1);
    x.s.phase = 'move';
    expect(reachableHexes(on, x.s, x.tank).has(hexKey(x.row[3]))).toBe(true);
    // A French armoured division has no radio: command delay keeps it from breaking out in the Move phase.
    const dcr = U(x.s, 'a-3dcr');
    const foe = U(x.s, 'a-9-xi');
    foe.side = 'german'; foe.nation = 'de';
    x.tank.onMap = false;
    x.s.side = 'allied';
    dcr.hex = x.row[0]; dcr.onMap = true; dcr.inSupply = true; dcr.movesLeft = 6;
    expect(reachableHexes(on, x.s, dcr).has(hexKey(x.row[3]))).toBe(false);
  });
});

describe('round 11: Hoepner relocation stays on the map', () => {
  it('XVI Panzer, sent to the southern armour at the east edge, arrives on the map', () => {
    const s = newGame(W, 3, undefined, { german: 'g1', allied: 'a1' });
    const xvi = U(s, 'g-xvi'), xix = U(s, 'g-xix');
    for (const u of s.units) if (u.side === 'german' && u !== xvi && u !== xix && W.rules.unitTypes[u.type].exploits) u.onMap = false;
    xix.hex = [W.cols - 1, xvi.hex[1] + 5]; xix.inSupply = true;
    applyEffects(W, s, 'german', [{ kind: 'relocate', id: 'g-xvi', near: 'frontArmour' }], 'test');
    expect(xvi.hex[0]).toBeLessThan(W.cols);
    expect(distance(xvi.hex, xix.hex)).toBeLessThanOrEqual(1);
  });
});

describe('round 11: pontoon reach', () => {
  it('with pontoonReach 2 a pontoon also bridges the rivers of the empty hexes around the unit', () => {
    const s = newGame(W, 5);
    // A German unit one hex short of a river: an empty neighbour has an unbridged river edge, its own hex none.
    let found: { u: Unit; h: Hex } | undefined;
    const u = U(s, 'g-xix');
    for (let r = 2; r < W.rows - 2 && !found; r++) for (let c = 2; c < W.cols - 2 && !found; c++) {
      const h: Hex = [c, r];
      if (W.terrain[r][c] === 'S' || s.units.some((x) => x.onMap && x.hex[0] === c && x.hex[1] === r)) continue;
      u.hex = h;
      if (riverEdgesOf(W, s, h, 'unbridged').length) continue;
      if (neighbors(h, W.cols, W.rows).some((n) => !s.units.some((x) => x.onMap && x.hex[0] === n[0] && x.hex[1] === n[1]) && W.terrain[n[1]][n[0]] !== 'S' && riverEdgesOf(W, s, n, 'unbridged').length)) found = { u, h };
    }
    expect(found).toBeTruthy();
    expect(W.rules.river.pontoonReach).toBe(2);
    expect(pontoonEdges(W, s, found!.h).length).toBeGreaterThan(0);
    const near = world((r) => { r.river.pontoonReach = 1; });
    expect(pontoonEdges(near, s, found!.h).length).toBe(0);
  });
});

describe('round 11: computer opponent', () => {
  // Two campaign games, AI against AI on Hard for 9 turns, watched turn by turn. From turn 3, half the German panzer
  // and motorised corps are worn out at the start of each German turn, to see what the computer does with them.
  interface Obs { side: string; turn: number; rep: AiReport; logs: string[]; dugBefore: Set<string>; earlyStandFast: string[]; wornPrepares: number; prepares: number }
  const obs: Obs[] = [];
  beforeAll(() => {
    for (const [seed, plans] of [[11, { german: 'g1', allied: 'a1' }], [12, { german: 'g2', allied: 'a3' }]] as const) {
      const s = newGame(W, seed, undefined, plans);
      let guard = 0;
      while (!s.gameOver && s.turn <= 9 && guard++ < 100) {
        const side = s.side, turn = s.turn;
        if (side === 'german' && turn >= 3) s.units.filter((u) => u.onMap && u.side === 'german' && W.rules.unitTypes[u.type].exploits && !W.rules.unitTypes[u.type].hq).forEach((u, i) => { if (i % 2) u.wear = WEAR; });
        const dugBefore = new Set(s.units.filter((u) => u.side === side && hasEffect(s, 'digIn', u.id)).map((u) => u.id));
        const rep = runAiTurn(W, s, 'hard');
        const mine = s.units.filter((u) => u.side === side);
        obs.push({
          side, turn, rep, logs: s.log.slice(rep.logFrom).map((l) => l.text), dugBefore,
          earlyStandFast: side === 'german' && turn <= 8 ? mine.filter((u) => u.onMap && W.rules.unitTypes[u.type].exploits && u.defenceOrder === 'standFast').map((u) => u.name) : [],
          prepares: mine.filter((u) => u.preparing?.turn === turn).length,
          wornPrepares: mine.filter((u) => u.preparing?.turn === turn && (u.wear ?? 0) >= WEAR).length,
        });
        // Dig-in checks need the unit names of this side.
        (obs[obs.length - 1] as Obs & { names?: Map<string, string> }).names = new Map(mine.map((u) => [u.name, u.id]));
      }
    }
  }, 120_000);

  it('never puts Stand fast on German tanks or motorised units in turns 1 to 8', () => {
    expect(obs.flatMap((o) => o.earlyStandFast.map((n) => `${n} on turn ${o.turn}`))).toEqual([]);
  });

  it('never prepares an attack with a worn-out unit', () => {
    expect(obs.reduce((n, o) => n + o.prepares, 0)).toBeGreaterThan(0);
    expect(obs.reduce((n, o) => n + o.wornPrepares, 0)).toBe(0);
  });

  it('refits a worn-out panzer in supply behind the lines', () => {
    // After the opening drive of turns 1-8, when speed comes first.
    const s = newGame(W, 21, undefined, { german: 'g1', allied: 'a1' });
    s.turn = 9;
    const pz = U(s, 'g-xv');
    pz.wear = WEAR;
    const from = hexKey(pz.hex);
    runAiTurn(W, s, 'normal');
    expect(hexKey(pz.hex)).toBe(from);
    expect(pz.wear ?? 0).toBe(0);
  });

  it('buys a Counterattack or Schwerpunkt only for an attack it then makes', () => {
    const bought = obs.filter((o) => o.logs.some((l) => /^Order: (Counterattack|Schwerpunkt)/.test(l)));
    expect(bought.length).toBeGreaterThan(0);
    for (const o of bought) expect(o.rep.attacks.some((a) => a.inFocus)).toBe(true);
  });

  it('does not dig in a unit that is already dug in', () => {
    let orders = 0;
    for (const o of obs) for (const l of o.logs) {
      const m = /^Order: (.*) digs in\.$/.exec(l);
      if (!m) continue;
      orders++;
      const id = (o as Obs & { names: Map<string, string> }).names.get(m[1])!;
      expect(o.dugBefore.has(id)).toBe(false);
    }
    expect(orders).toBeGreaterThan(0);
  });

  it('Easy, Normal and Hard differ in what the computer may do', () => {
    expect(DIFFICULTY.easy.prepares).toBe(0);
    expect(DIFFICULTY.easy.probes).toBe(false);
    expect(DIFFICULTY.easy.rearMoves).toBeLessThan(DIFFICULTY.normal.rearMoves);
    expect(DIFFICULTY.hard.prepares).toBeGreaterThan(DIFFICULTY.normal.prepares);
    expect(DIFFICULTY.hard.noise).toBeLessThan(DIFFICULTY.normal.noise);
    expect(DIFFICULTY.normal.noise).toBeLessThan(DIFFICULTY.easy.noise);
  });
});
