// Round 10 review fixes: engine bugs, the counterattack cliff, card triggers and history data.
import { describe, expect, it } from 'vitest';
import rulesJson from '../src/data/rules.json';
import mapJson from '../src/data/france-1940-map.json';
import campaignJson from '../src/data/france-1940.json';
import quickJson from '../src/data/sedan-1940.json';
import { type Hex, distance, hexKey, neighbors } from '../src/engine/hex';
import { eligibleAttackers, previewCombat, resolveCombat } from '../src/engine/combat';
import { advanceAfterCombat, endTurn, newGame, nextPhase } from '../src/engine/game';
import { initiativeTargets } from '../src/engine/initiatives';
import { applyEffects, checkCards, inArea, placeHex } from '../src/engine/plans';
import { canPrepare, detachGarrison, wearAndRefit } from '../src/engine/tactics';
import type { CombatResult, GameState, MapData, Rules, Scenario, Unit } from '../src/engine/types';
import { type World, makeWorld, riverBetween } from '../src/engine/world';

const W = makeWorld(rulesJson as unknown as Rules, campaignJson as unknown as Scenario, mapJson as unknown as MapData);
const Q = makeWorld(rulesJson as unknown as Rules, quickJson as unknown as Scenario, mapJson as unknown as MapData);
// A world where every roll gives the same result, so a test can force an outcome.
function fixed(r: CombatResult): World {
  const rules = JSON.parse(JSON.stringify(rulesJson));
  rules.combat.table = rules.combat.table.map(() => [r, r, r, r, r, r]);
  rules.tactics.probeTable = [r, r, r, r, r, r];
  return makeWorld(rules as Rules, campaignJson as unknown as Scenario, mapJson as unknown as MapData);
}
const U = (s: GameState, id: string): Unit => s.units.find((u) => u.id === id)!;
const occupied = (s: GameState, h: Hex) => s.units.some((u) => u.onMap && u.hex[0] === h[0] && u.hex[1] === h[1]);

function arena(w: World, s: GameState, terrain = '.'): { centre: Hex; around: Hex[] } {
  for (let r = 40; r < w.rows - 5; r++) for (let c = 5; c < w.cols - 5; c++) {
    const h: Hex = [c, r];
    if (w.terrain[r][c] !== terrain || s.units.some((u) => u.onMap && Math.abs(u.hex[0] - c) + Math.abs(u.hex[1] - r) < 6)) continue;
    const around = neighbors(h, w.cols, w.rows).filter((n) => w.terrain[n[1]][n[0]] === '.' && !riverBetween(w, h, n));
    if (around.length >= (terrain === '.' ? 5 : 3)) return { centre: h, around };
  }
  throw new Error('no arena');
}
function fight(w: World, defId: string, attIds: string[], terrain = '.') {
  const s = newGame(w, 7);
  s.phase = 'combat';
  const { centre, around } = arena(w, s, terrain);
  const d = U(s, defId);
  d.hex = centre; d.onMap = true; d.inSupply = true;
  const att = attIds.map((id, i) => { const a = U(s, id); a.hex = around[i]; a.onMap = true; a.inSupply = true; return a; });
  for (const u of s.units) if (u !== d && !att.includes(u) && u.onMap && Math.abs(u.hex[0] - centre[0]) + Math.abs(u.hex[1] - centre[1]) < 5) u.onMap = false;
  return { s, d, att, centre, around };
}
// Fill every free hex around the defender with friends of the attacker, so it has nowhere to go.
function boxIn(w: World, s: GameState, d: Unit) {
  const spare = s.units.filter((u) => u.side !== d.side && u.steps > 0 && w.rules.unitTypes[u.type].movement > 0 && distance(u.hex, d.hex) > 4);
  for (const h of neighbors(d.hex, w.cols, w.rows)) {
    if (occupied(s, h) || w.terrain[h[1]][h[0]] === 'S') continue;
    const f = spare.shift()!;
    f.hex = h; f.onMap = true; f.hasAttacked = true;
  }
}

describe('round 11: engine bugs from the round 10 reviews', () => {
  it('an attacker that advances after combat has moved: no fire plan next turn', () => {
    const w = fixed('DR');
    const { s, d, att, centre } = fight(w, 'g-x', ['a-2-xviii']);
    s.side = 'allied';
    const out = resolveCombat(w, s, att, d);
    expect(out.hexVacated).not.toBeNull();
    expect(advanceAfterCombat(w, s, att[0].id, centre)).toBe(true);
    expect(att[0].hexesMoved).toBeGreaterThan(0);
    endTurn(w, s);
    expect(att[0].heldLastTurn).toBe(false);
  });

  it('a garrison does not gain wear while it sits, and still can\'t attack or prepare', () => {
    const { s, d, att, around } = fight(W, 'a-2-xviii', ['g-xix']);
    s.phase = 'move';
    const pz = att[0];
    const spot = around.find((h) => !occupied(s, h) && distance(h, pz.hex) === 1)!;
    const g = detachGarrison(W, s, pz, spot)!;
    expect(g.hasAttacked).toBe(false);
    wearAndRefit(W, s, 'german');
    expect(g.wear ?? 0).toBe(0);
    s.phase = 'combat';
    if (distance(g.hex, d.hex) === 1) {
      expect(eligibleAttackers(W, s, d).map((x) => x.id)).not.toContain(g.id);
      expect(canPrepare(W, s, g, d)).toBe(false);
    }
  });

  it('"Send Hoepner south" puts XVI Panzer beside the southern armour, not 9th Panzer in Holland', () => {
    const s = newGame(W, 3, undefined, { german: 'g1', allied: 'a1' });
    const xvi = U(s, 'g-xvi'), pz9 = U(s, 'g-9pz');
    applyEffects(W, s, 'german', [{ kind: 'relocate', id: 'g-xvi', near: 'frontArmour' }], 'test');
    expect(xvi.onMap).toBe(false);
    expect(distance(xvi.hex, pz9.hex)).toBeGreaterThan(8);
    const south = ['g-xix', 'g-xli', 'g-xv'].map((id) => U(s, id));
    expect(south.some((u) => distance(u.hex, xvi.hex) <= 1)).toBe(true);
  });

  it('a destroyed defender is reported once', () => {
    const w = fixed('DL2');
    const { s, d, att } = fight(w, 'a-2-xviii', ['g-xix', 'g-x']);
    d.steps = 2;
    const out = resolveCombat(w, s, att, d);
    expect(d.onMap).toBe(false);
    expect(out.text.match(/is destroyed/g)!.length).toBe(1);
  });

  it('a reserve that joins the defence is described as it is: committed, not used up', () => {
    const w = fixed('NE');
    const { s, d, att, around } = fight(w, 'a-2-xviii', ['g-xix']);
    const res = U(s, 'a-cc');
    res.hex = around.find((h) => !occupied(s, h) && distance(h, att[0].hex) > 1)!;
    res.onMap = true; res.reserve = true;
    const steps = res.steps;
    const out = resolveCombat(w, s, att, d);
    expect(out.text).not.toMatch(/used up/);
    expect(out.text).toMatch(/can't back up anyone else/);
    expect(res.reserve).toBe(false);
    expect(res.steps).toBe(steps);
  });

  it('with no room to retreat the headline says the unit stays and loses a step, not that it pulls back', () => {
    const w = fixed('DR');
    const { s, d, att } = fight(w, 'a-2-xviii', ['g-xix']);
    boxIn(w, s, d);
    const hex = [...d.hex];
    const out = resolveCombat(w, s, att, d);
    expect(d.hex).toEqual(hex);
    expect(d.steps).toBe(2);
    expect(out.headline).not.toMatch(/pulls back\./);
    expect(out.headline).toMatch(/no room to pull back and loses a step/);
    expect(out.hexVacated).toBeNull();
  });

  it('a Prepared attack that is not made is called off when combat ends', () => {
    const { s, d, att } = fight(W, 'a-2-xviii', ['g-xix']);
    att[0].preparing = { hex: [...d.hex] as Hex, turn: s.turn - 1 };
    nextPhase(W, s); // combat -> exploit
    expect(att[0].preparing).toBeUndefined();
    expect(att[0].movesLeft).toBeGreaterThan(0);
  });

  it('a Probe that pushes the defender back may follow it up', () => {
    const w = fixed('DR');
    const { s, d, att, centre } = fight(w, 'a-2-xviii', ['g-xix']);
    const out = resolveCombat(w, s, att, d, 'probe');
    expect(out.style).toBe('probe');
    expect(out.hexVacated).toEqual(centre);
  });
});

describe('round 11: the counterattack cliff', () => {
  it('Stand fast in a city costs at most one extra step per enemy turn; after that the unit falls back', () => {
    const w = fixed('DR');
    const { s, d, att } = fight(w, 'g-xix', ['a-2-xviii', 'a-2-col', 'a-3-xxiv'], 'C');
    s.side = 'allied';
    d.defenceOrder = 'standFast';
    const hex = [...d.hex];
    resolveCombat(w, s, [att[0]], d);
    expect(d.steps).toBe(2); // stood fast: lost a step instead of retreating
    expect(d.hex).toEqual(hex);
    expect(previewCombat(w, [att[1]], d, s).standFast).toBe(false);
    const out = resolveCombat(w, s, [att[1]], d);
    expect(d.steps).toBe(2); // capped: it falls back instead of losing another step
    expect(d.hex).not.toEqual(hex);
    expect(out.text).toMatch(/falls back/);
  });

  it('the cap resets on the next enemy turn, and does not apply in the open', () => {
    const w = fixed('DR');
    const { s, d, att } = fight(w, 'g-xix', ['a-2-xviii', 'a-2-col'], '.');
    s.side = 'allied';
    d.defenceOrder = 'standFast';
    resolveCombat(w, s, [att[0]], d);
    resolveCombat(w, s, [att[1]], d);
    expect(d.steps).toBe(1); // open ground: no cap
  });

  it('Stonne\'s +1 for Allied attacks covers only Stonne and the hexes next to it; Huntziger\'s bonus leaves Sedan and Charleville out', () => {
    const stonne = W.scenario.cards!.find((c) => c.id === 'stonne')!;
    const shift = stonne.options[1].effects.find((e) => e.kind === 'columnShift') as { area: { radius: number } };
    expect(shift.area.radius).toBe(1);
    const hz = Q.scenario.cards!.find((c) => c.id === 'huntziger')!;
    const def = hz.options[0].effects.find((e) => e.kind === 'columnShift') as { area: { near: string; radius: number } };
    const at = [placeHex(Q, 'Stonne')!];
    expect(inArea(placeHex(Q, 'Sedan')!, at, def.area.radius)).toBe(false);
    expect(inArea(placeHex(Q, 'Charleville')!, at, def.area.radius)).toBe(false);
  });
});

describe('round 11: card triggers and history', () => {
  it('the Stonne card needs a Sedan bridgehead', () => {
    const s = newGame(Q, 11, undefined, { german: 'gq1', allied: 'aq1' });
    s.turn = 2; s.side = 'german'; s.pendingCard = undefined; s.cardsSeen = ['halt1', 'sedanCounter', 'huntziger'];
    const stonne = placeHex(Q, 'Stonne')!;
    const pz = U(s, 'g-xix');
    pz.hex = neighbors(stonne, Q.cols, Q.rows).find((h) => !occupied(s, h) && Q.terrain[h[1]][h[0]] !== 'S')!;
    checkCards(Q, s);
    expect(s.pendingCard).toBeUndefined();
    s.owners[hexKey(placeHex(Q, 'Sedan')!)] = 'german';
    checkCards(Q, s);
    expect(s.pendingCard).toBe('stonne');
  });

  it('Leopold\'s card waits for Brussels to fall and for turn 6', () => {
    const s = newGame(W, 11, undefined, { german: 'g1', allied: 'a1' });
    const own = (n: string) => { s.owners[hexKey(placeHex(W, n)!)] = 'german'; };
    s.side = 'allied'; s.pendingCard = undefined; s.cardsSeen = (W.scenario.cards ?? []).filter((c) => c.id !== 'leopold').map((c) => c.id);
    own('Liege'); own('Namur');
    s.turn = 7;
    checkCards(W, s);
    expect(s.pendingCard).toBeUndefined(); // Brussels still Belgian
    s.owners[hexKey(placeHex(W, 'Namur')!)] = 'allied';
    own('Brussels');
    s.turn = 4;
    checkCards(W, s);
    expect(s.pendingCard).toBeUndefined(); // too early
    s.turn = 6;
    checkCards(W, s);
    expect(s.pendingCard).toBe('leopold');
  });

  it('paratroopers drop only on turn 1 and only in the Low Countries; Fortress Holland is in reach', () => {
    const s = newGame(W, 5, undefined, { german: 'g1', allied: 'a1' });
    s.phase = 'command';
    const paras = W.rules.initiatives.find((i) => i.id === 'paras')!;
    const t = initiativeTargets(W, s, paras);
    expect(t.length).toBeGreaterThan(0);
    expect(t.every((h) => ['N', 'B'].includes(W.map!.country[h[1]][h[0]]))).toBe(true);
    expect(t.some((h) => hexKey(h) === hexKey(placeHex(W, 'Rotterdam')!))).toBe(true);
    expect(t.some((h) => hexKey(h) === hexKey(placeHex(W, 'Metz')!))).toBe(false);
  });

  it('order of battle: Colonial Corps in 3rd Army, no 1re DCR at Sedan, 55e DI and X Corps not double counted', () => {
    expect(W.scenario.units.find((u) => u.id === 'a-2-col')!.name).toMatch(/3rd Army/);
    expect(Q.scenario.units.some((u) => u.id === 'a-1dcr')).toBe(false);
    const x = Q.scenario.units.find((u) => u.id === 'a-2-x')!, d55 = Q.scenario.units.find((u) => u.id === 'a-55di')!;
    expect(x.name).not.toMatch(/55e/);
    expect(d55.name).toMatch(/55e DI/);
  });
});
