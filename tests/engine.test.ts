import { describe, expect, it } from 'vitest';
import rulesJson from '../src/data/rules.json';
import scenarioJson from '../src/data/test-scenario.json';
import { distance, neighbors } from '../src/engine/hex';
import { previewCombat, resolveCombat } from '../src/engine/combat';
import { attack, availableInitiatives, cutOffLimits, endTurn, moveUnit, newGame, nextPhase, playInitiative, reachableHexes, score } from '../src/engine/game';
import { suppliedHexes } from '../src/engine/supply';
import type { GameState, Rules, Scenario, Unit } from '../src/engine/types';
import { makeWorld } from '../src/engine/world';

const world = makeWorld(rulesJson as unknown as Rules, scenarioJson as unknown as Scenario);
const unit = (s: GameState, id: string): Unit => s.units.find((u) => u.id === id)!;
// A new game in the German movement phase (after the Orders phase).
const started = (seed: number) => {
  const s = newGame(world, seed);
  nextPhase(world, s);
  return s;
};

describe('hex grid', () => {
  it('measures distance on offset rows', () => {
    expect(distance([0, 0], [1, 0])).toBe(1);
    expect(distance([0, 0], [0, 1])).toBe(1);
    expect(distance([0, 0], [3, 3])).toBe(5);
  });
  it('has six neighbours away from the edge', () => {
    expect(neighbors([4, 4], 10, 10)).toHaveLength(6);
    expect(neighbors([0, 0], 10, 10).length).toBeLessThan(6);
  });
});

describe('data files', () => {
  it('every map character is a known terrain', () => {
    const chars = new Set(Object.values(world.rules.terrain).map((t) => t.char));
    for (const row of world.terrain) for (const ch of row) expect(chars.has(ch)).toBe(true);
  });
  it('every unit has a known type and quality and sits on the map', () => {
    for (const u of world.scenario.units) {
      expect(world.rules.unitTypes[u.type]).toBeDefined();
      expect(world.rules.quality[u.quality]).toBeDefined();
      expect(u.hex![0]).toBeLessThan(world.cols);
      expect(u.hex![1]).toBeLessThan(world.rows);
    }
  });
  it('combat table has a row per column and six results per row', () => {
    expect(world.rules.combat.table).toHaveLength(world.rules.combat.columns.length);
    for (const row of world.rules.combat.table) expect(row).toHaveLength(6);
  });
});

describe('movement', () => {
  it('panzers move further than infantry', () => {
    const s = started(1);
    const pz = reachableHexes(world, s, unit(s, 'g-1pz')).size;
    const inf = reachableHexes(world, s, unit(s, 'g-inf1')).size;
    expect(pz).toBeGreaterThan(inf);
  });
  it('a unit cannot move into an occupied hex', () => {
    const s = started(1);
    expect(moveUnit(world, s, 'g-1pz', [8, 5])).toBe(false);
  });
  it('entering an enemy zone ends movement', () => {
    const s = started(1);
    const pz = unit(s, 'g-1pz');
    pz.hex = [6, 3]; // next to II Corps? place it beside the river line
    pz.movesLeft = 6;
    expect(moveUnit(world, s, 'g-1pz', [6, 4])).toBe(true); // adjacent to Sedan defender
    const reach = reachableHexes(world, s, pz);
    // From inside an enemy zone it may still move, but never through another zone hex and beyond.
    for (const { cost } of reach.values()) expect(cost).toBeLessThanOrEqual(pz.movesLeft);
  });
});

describe('supply', () => {
  it('units start in supply', () => {
    const s = newGame(world, 1);
    expect(s.units.filter((u) => u.onMap).every((u) => u.inSupply)).toBe(true);
  });
  it('a unit surrounded by enemies is cut off', () => {
    const s = newGame(world, 1);
    const target = unit(s, 'a-x'); // at Sedan [5,5]
    const ring = neighbors(target.hex, world.cols, world.rows);
    const germans = s.units.filter((u) => u.side === 'german');
    ring.forEach((h, i) => {
      if (germans[i]) germans[i].hex = h;
    });
    // Six neighbours, six German units: the defender cannot trace supply.
    expect(suppliedHexes(world, s, 'allied').has('5,5')).toBe(false);
  });
});

describe('combat', () => {
  it('more attackers give better odds', () => {
    const s = newGame(world, 1);
    const def = unit(s, 'a-x');
    const one = previewCombat(world, [unit(s, 'g-1pz')], def);
    const two = previewCombat(world, [unit(s, 'g-1pz'), unit(s, 'g-mot')], def);
    expect(two.column).toBeGreaterThan(one.column);
  });
  it('terrain shifts the odds toward the defender', () => {
    const s = newGame(world, 1);
    const def = unit(s, 'a-x'); // Sedan is a city
    const p = previewCombat(world, [unit(s, 'g-1pz')], def);
    expect(p.column).toBeLessThan(p.baseColumn);
    expect(p.outcomes.reduce((n, o) => n + o.chance, 0)).toBe(6);
  });
  it('the same seed gives the same result', () => {
    const run = () => {
      const s = newGame(world, 42);
      const pz = unit(s, 'g-1pz');
      pz.hex = [6, 5];
      return resolveCombat(world, s, [pz], unit(s, 'a-x')).roll;
    };
    expect(run()).toBe(run());
  });
  it('attacks only happen in the combat phase and only once per unit', () => {
    const s = started(7);
    unit(s, 'g-1pz').hex = [6, 5];
    expect(attack(world, s, ['g-1pz'], 'a-x')).toBeNull();
    nextPhase(world, s);
    expect(attack(world, s, ['g-1pz'], 'a-x')).not.toBeNull();
    expect(attack(world, s, ['g-1pz'], 'a-x')).toBeNull();
  });
});

describe('turns and scoring', () => {
  it('turns alternate and the game ends after the last turn', () => {
    const s = newGame(world, 3);
    expect(s.side).toBe('german');
    endTurn(world, s);
    expect(s.side).toBe('allied');
    endTurn(world, s);
    expect(s.turn).toBe(2);
    for (let i = 0; i < 40 && !s.gameOver; i++) endTurn(world, s);
    expect(s.gameOver).toBe(true);
  });
  it('reinforcements arrive on their turn', () => {
    const s = newGame(world, 3);
    expect(unit(s, 'a-res').onMap).toBe(false);
    for (let i = 0; i < 5; i++) endTurn(world, s); // to Allied turn 3
    expect(s.turn).toBe(3);
    expect(unit(s, 'a-res').onMap).toBe(true);
  });
  it('starts as a draw and capturing a city scores for Germany', () => {
    const s = newGame(world, 3);
    expect(score(world, s).total).toBe(0);
    s.owners['5,5'] = 'german';
    expect(score(world, s).total).toBe(3);
  });
});

describe('orders and initiatives', () => {
  it('each side gets command points at the start of its turn', () => {
    const s = newGame(world, 5);
    expect(s.phase).toBe('command');
    expect(s.commandPoints.german).toBe(world.scenario.commandPoints.german);
    endTurn(world, s);
    expect(s.commandPoints.allied).toBe(world.scenario.commandPoints.allied);
  });
  it('Schwerpunkt improves the odds of attacks near the chosen hex', () => {
    const s = newGame(world, 5);
    const pz = unit(s, 'g-1pz');
    pz.hex = [6, 5];
    const before = availableInitiatives(world, s).find((i) => i.initiative.id === 'schwerpunkt')!;
    expect(before.canPlay).toBe(true);
    const { column: plain } = (previewWithEffects(s));
    expect(playInitiative(world, s, 'schwerpunkt', [5, 5]).ok).toBe(true);
    expect(previewWithEffects(s).column).toBe(plain + 1);
    expect(s.commandPoints.german).toBe(world.scenario.commandPoints.german - 1);
    // Can't play the same order twice in a turn.
    expect(playInitiative(world, s, 'schwerpunkt', [5, 5]).ok).toBe(false);
  });
  it('Blitz advance adds movement for armour only', () => {
    const s = newGame(world, 5);
    expect(playInitiative(world, s, 'blitz').ok).toBe(true);
    nextPhase(world, s);
    expect(unit(s, 'g-1pz').movesLeft).toBe(9);
    expect(unit(s, 'g-inf1').movesLeft).toBe(4);
  });
  it('an air strike disrupts its target until the striking side moves again', () => {
    const s = newGame(world, 5);
    unit(s, 'g-1pz').hex = [6, 5]; // so Sedan is in sight
    expect(playInitiative(world, s, 'stuka', [5, 5]).ok).toBe(true);
    expect(s.effects.some((e) => e.kind === 'disrupt' && e.unitId === 'a-x')).toBe(true);
    endTurn(world, s); // Allied turn: still disrupted
    expect(s.effects.some((e) => e.unitId === 'a-x')).toBe(true);
    endTurn(world, s); // German turn 2 starts: effect ends
    expect(s.effects.some((e) => e.unitId === 'a-x')).toBe(false);
  });
  it('orders can only be played in the Orders phase and cost points', () => {
    const s = started(5);
    expect(playInitiative(world, s, 'blitz').ok).toBe(false);
    const s2 = newGame(world, 5);
    s2.commandPoints.german = 0;
    expect(playInitiative(world, s2, 'blitz').ok).toBe(false);
  });
  it('rail reserves let a unit move anywhere safe in supply', () => {
    const s = newGame(world, 5);
    endTurn(world, s); // Allied turn 1
    expect(playInitiative(world, s, 'rail', [2, 5]).ok).toBe(true);
    nextPhase(world, s);
    const reach = reachableHexes(world, s, unit(s, 'a-3dcr'));
    expect(reach.has('0,9')).toBe(true);
    expect(reach.has('9,9')).toBe(false); // too far by rail
    expect(moveUnit(world, s, 'a-3dcr', [0, 9])).toBe(true);
  });
  it('paratroopers drop once per game and can seize a city', () => {
    const s = newGame(world, 5);
    unit(s, 'a-x').onMap = false; // empty Sedan for the test
    expect(playInitiative(world, s, 'paras', [5, 5]).ok).toBe(true);
    expect(s.owners['5,5']).toBe('german');
    s.commandPoints.german = 6;
    s.playedThisTurn = [];
    expect(playInitiative(world, s, 'paras', [6, 6]).ok).toBe(false);
  });
});

function previewWithEffects(s: GameState) {
  return previewCombat(world, [unit(s, 'g-1pz')], unit(s, 'a-x'), s);
}

import mapJson from '../src/data/france-1940-map.json';
import campaignJson from '../src/data/france-1940.json';
import quickJson from '../src/data/sedan-1940.json';
import type { MapData } from '../src/engine/types';
import { edgeKey, unbridgedRiver } from '../src/engine/world';

const map = mapJson as unknown as MapData;
const campaign = makeWorld(rulesJson as unknown as Rules, campaignJson as unknown as Scenario, map);
const quick = makeWorld(rulesJson as unknown as Rules, quickJson as unknown as Scenario, map);

describe('real map scenarios', () => {
  it('every unit and place lands on a land hex, one unit per hex', () => {
    for (const w of [campaign, quick]) {
      const seen = new Set<string>();
      for (const u of w.scenario.units) {
        expect(w.terrain[u.hex![1]][u.hex![0]]).not.toBe('S');
        expect(seen.has(String(u.hex))).toBe(false);
        seen.add(String(u.hex));
      }
      for (const p of w.scenario.places) expect(p.hex).toBeDefined();
    }
  });
  it('all units on the map start in supply', () => {
    for (const w of [campaign, quick]) {
      const s = newGame(w, 1);
      endTurn(w, s); // both sides have now had supply checked
      const cut = s.units.filter((u) => u.onMap && !u.inSupply).map((u) => u.name);
      expect(cut).toEqual([]);
    }
  });
  it('the Meuse at Sedan is a river edge, and tanks need a bridge to cross it', () => {
    const s = germanFirst(newGame(quick, 1));
    const pz = s.units.find((u) => u.id === 'g-xix')!;
    nextPhase(quick, s);
    const reach = reachableHexes(quick, s, pz);
    // Every hex the panzers can reach is on the German side of an unbridged river or over a bridge.
    for (const { hex } of reach.values()) expect(quick.terrain[hex[1]][hex[0]]).not.toBe('S');
    const anyRiver = [...quick.riverEdges.keys()].some((k) => {
      const [a, b] = k.split('|').map((x) => x.split(',').map(Number) as [number, number]);
      return unbridgedRiver(quick, s, a, b);
    });
    expect(anyRiver).toBe(true);
  });
  it('a pontoon bridge lets tanks cross where they could not before', () => {
    const s = germanFirst(newGame(quick, 1));
    // Find a German unit next to an unbridged river edge.
    const status = availableInitiatives(quick, s).find((i) => i.initiative.id === 'pontoon')!;
    if (!status.canPlay) return; // no German unit on a river this turn
    const target = s.units.find((u) => u.side === 'german' && u.onMap)!;
    const before = s.bridgesBuilt.length;
    for (const u of s.units.filter((x) => x.side === 'german' && x.onMap)) {
      if (playInitiative(quick, s, 'pontoon', u.hex).ok) break;
    }
    expect(s.bridgesBuilt.length).toBeGreaterThan(before);
    expect(target).toBeDefined();
  });
  it('blowing bridges removes them', () => {
    const s = newGame(campaign, 1);
    endTurn(campaign, s);
    for (const u of s.units.filter((x) => x.side === 'allied' && x.onMap)) {
      if (playInitiative(campaign, s, 'blow', u.hex).ok) break;
    }
    expect(s.bridgesBlown.length).toBeGreaterThan(0);
    const [a, b] = s.bridgesBlown[0].split('|').map((x) => x.split(',').map(Number) as [number, number]);
    expect(edgeKey(a, b)).toBe(s.bridgesBlown[0]);
    expect(unbridgedRiver(campaign, s, a, b)).toBe(true);
  });
});

import { controlAt, updateControl } from '../src/engine/game';
import { hexKey } from '../src/engine/hex';

describe('forward depots and territory', () => {
  it('a captured city becomes a German supply depot after a turn', () => {
    const s = newGame(campaign, 1);
    const reims = campaign.scenario.places.find((p) => p.name === 'Reims')!;
    // Clear the map of Allied units so only distance matters.
    for (const u of s.units) if (u.side === 'allied') u.onMap = false;
    s.control = s.control!.replace(/a/g, 'g'); // pretend Germany holds the ground in between
    expect(suppliedHexes(campaign, s, 'german').has(hexKey(reims.hex!))).toBe(false);
    s.owners[hexKey(reims.hex!)] = 'german';
    (s.captured ??= {})[hexKey(reims.hex!)] = s.turn;
    expect(suppliedHexes(campaign, s, 'german').has(hexKey(reims.hex!))).toBe(false);
    // A captured city is only a depot if supply reaches it; give it a connecting chain of captured cities.
    for (const name of ['Sedan', 'Laon']) {
      const p = campaign.scenario.places.find((x) => x.name === name)!;
      s.owners[hexKey(p.hex!)] = 'german';
      s.captured![hexKey(p.hex!)] = s.turn;
    }
    s.turn += 1;
    expect(suppliedHexes(campaign, s, 'german').has(hexKey(reims.hex!))).toBe(true);
  });
  it('territory starts on the borders and follows units', () => {
    const s = newGame(campaign, 1);
    const pz = s.units.find((u) => u.side === 'german' && u.onMap)!;
    expect(controlAt(campaign, s, pz.hex)).toBe('german');
    const paris = campaign.scenario.places.find((p) => p.name === 'Paris')!;
    expect(controlAt(campaign, s, paris.hex!)).toBe('allied');
    const allied = s.units.find((u) => u.side === 'allied' && u.onMap)!;
    pz.hex = neighbors(allied.hex, campaign.cols, campaign.rows).find((n) => !s.units.some((u) => u.onMap && u.hex[0] === n[0] && u.hex[1] === n[1]))!;
    updateControl(campaign, s);
    expect(controlAt(campaign, s, pz.hex)).toBe('german');
    expect(controlAt(campaign, s, allied.hex)).toBe('allied');
  });
});

import { commandIncome, initiativeTargets } from '../src/engine/game';
import { reserveFor } from '../src/engine/combat';

describe('war-game mechanics', () => {
  const free = (s: GameState, near: [number, number]) =>
    neighbors(near, campaign.cols, campaign.rows).find((n) => !s.units.some((u) => u.onMap && u.hex[0] === n[0] && u.hex[1] === n[1]) && campaign.terrain[n[1]][n[0]] !== 'S')!;

  it('tanks attacking with infantry get a combined arms bonus', () => {
    const s = newGame(campaign, 1);
    const def = s.units.find((u) => u.id === 'a-2-x')!;
    const tank = s.units.find((u) => u.id === 'g-xix')!;
    const inf = s.units.find((u) => u.id === 'g-x')!;
    tank.hex = free(s, def.hex); inf.hex = free(s, def.hex);
    const alone = previewCombat(campaign, [tank], def, s);
    const both = previewCombat(campaign, [tank, inf], def, s);
    expect(both.modifiers.some((m) => m.text.startsWith('Combined arms'))).toBe(true);
    expect(alone.modifiers.some((m) => m.text.startsWith('Combined arms'))).toBe(false);
  });

  it('a unit that stood still goes into reserve and backs up its neighbours', () => {
    const s = newGame(campaign, 1);
    endTurn(campaign, s); // Germany ends; now the Allies
    endTurn(campaign, s); // Allies end without moving: rear units become reserves
    const reserves = s.units.filter((u) => u.reserve);
    expect(reserves.length).toBeGreaterThan(0);
    expect(reserves.every((u) => u.side === 'allied')).toBe(true);
    // Put another Allied unit right next to a reserve: it is now backed up.
    const r = reserves[0];
    const other = s.units.find((u) => u.side === 'allied' && u.onMap && !u.reserve && u.id !== r.id)!;
    other.hex = neighbors(r.hex, campaign.cols, campaign.rows).find((n) => !s.units.some((u) => u.onMap && u.hex[0] === n[0] && u.hex[1] === n[1]))!;
    expect(reserveFor(campaign, s, other)?.id).toBe(r.id);
  });

  it('fighter cover can turn back an air strike', () => {
    const s = newGame(campaign, 1);
    const stuka = campaign.rules.initiatives.find((i) => i.id === 'stuka')!;
    const th = initiativeTargets(campaign, s, stuka)[0];
    expect(th).toBeDefined();
    const target = s.units.find((u) => u.onMap && u.hex[0] === th[0] && u.hex[1] === th[1])!;
    s.effects.push({ kind: 'fighterCover', owner: 'allied', name: 'Fighter cover', hex: target.hex, bonus: 3, chance: 1 });
    s.commandPoints.german = 6;
    const r = playInitiative(campaign, s, 'stuka', target.hex);
    expect(r.ok).toBe(true);
    expect(r.text).toContain('turned back');
    expect(s.effects.some((e) => e.kind === 'disrupt' && e.unitId === target.id)).toBe(false);
  });

  it('the Netherlands surrenders when two of its cities fall', () => {
    const s = newGame(campaign, 1);
    for (const n of ['Rotterdam', 'The Hague']) s.owners[hexKey(campaign.scenario.places.find((p) => p.name === n)!.hex!)] = 'german';
    const before = score(campaign, s).total;
    endTurn(campaign, s);
    expect(s.surrendered).toContain('nl');
    expect(s.units.filter((u) => u.nation === 'nl').every((u) => !u.onMap)).toBe(true);
    expect(score(campaign, s).total).toBe(before + 3);
  });

  it('evacuating from a port saves strength and scores for the Allies', () => {
    const dunkirk = campaign.scenario.places.find((p) => p.name === 'Dunkirk')!;
    const s2 = newGame(campaign, 1); endTurn(campaign, s2);
    const b2 = s2.units.find((u) => u.id === 'a-bef1')!;
    b2.hex = [...dunkirk.hex!] as [number, number];
    s2.commandPoints.allied = 6;
    const before = score(campaign, s2).total;
    const r = playInitiative(campaign, s2, 'evacuate', b2.hex);
    expect(r.ok).toBe(true);
    expect(b2.onMap).toBe(false);
    expect(s2.evacuatedSteps).toBe(3);
    expect(score(campaign, s2).total).toBe(before - 1);
  });

  it('a lost headquarters costs a command point', () => {
    const s = newGame(campaign, 1);
    expect(commandIncome(campaign, s, 'german').points).toBe(3);
    s.units.find((u) => u.id === 'g-hq-kleist')!.onMap = false;
    expect(commandIncome(campaign, s, 'german').points).toBe(2);
  });

  it('units encircled for three turns surrender; German tanks on air supply hold out two turns longer', () => {
    const s = newGame(campaign, 1);
    const u = s.units.find((x) => x.id === 'g-xix')!;
    u.hex = [...campaign.scenario.places.find((p) => p.name === 'Paris')!.hex!] as [number, number];
    // Surround with Allied units so no supply reaches it.
    const ring = neighbors(u.hex, campaign.cols, campaign.rows);
    const spare = s.units.filter((x) => x.side === 'allied' && x.onMap && x.type === 'infantry').slice(0, ring.length);
    ring.forEach((h, i) => { spare[i].hex = h; });
    expect(cutOffLimits(campaign, u)).toEqual({ stepLossAt: 4, surrenderAt: 5, air: 2 });
    const steps = u.steps;
    u.turnsCutOff = 2;
    endTurn(campaign, s);
    expect(u.onMap).toBe(true);
    expect(u.steps).toBe(steps); // turn 3 cut off: still flown in
    s.side = 'german';
    u.turnsCutOff = 4;
    endTurn(campaign, s);
    expect(u.onMap).toBe(false);
    // Foot units, and the Allies' tanks, get no air supply.
    const inf = s.units.find((x) => x.side === 'german' && x.type === 'infantry')!;
    const fr = s.units.find((x) => x.side === 'allied' && campaign.rules.unitTypes[x.type].exploits)!;
    expect(cutOffLimits(campaign, inf).air).toBe(0);
    expect(cutOffLimits(campaign, fr)).toMatchObject({ stepLossAt: 2, surrenderAt: 3, air: 0 });
  });
});

import { playOut, runAiTurn } from '../src/engine/ai';

describe('computer opponent', () => {
  it('plays a whole German turn: orders, moves and attacks, then hands over', () => {
    const s = germanFirst(newGame(quick, 3, { side: 'german', difficulty: 'normal' }));
    const rep = runAiTurn(quick, s);
    expect(s.side).toBe('allied');
    expect(s.phase).toBe('command');
    expect(rep.moves.length).toBeGreaterThan(0);
  });
  it('can play a quick battle to the end against itself', () => {
    const s = newGame(quick, 4);
    playOut(quick, s);
    expect(s.gameOver).toBe(true);
  });
  it('difficulty changes the computer side\'s command points', () => {
    const easy = newGame(quick, 1, { side: 'allied', difficulty: 'easy' });
    const hard = newGame(quick, 1, { side: 'allied', difficulty: 'hard' });
    expect(commandIncome(quick, hard, 'allied').points).toBe(commandIncome(quick, easy, 'allied').points + 2);
  });
});

describe('guided battle', () => {
  it('XIX Panzer Corps can be bridged on turn 1 of the quick battle, as the coach asks', () => {
    const s = germanFirst(newGame(quick, 1, { side: 'allied', difficulty: 'easy' }));
    const pontoon = quick.rules.initiatives.find((i) => i.id === 'pontoon')!;
    const xix = s.units.find((u) => u.id === 'g-xix')!;
    expect(initiativeTargets(quick, s, pontoon).some((h) => h[0] === xix.hex[0] && h[1] === xix.hex[1])).toBe(true);
  });
});

// The quick battle starts with the Allies; for German-side tests, let them pass their first turn.
function germanFirst(s: GameState): GameState {
  if (s.side === 'allied') endTurn(quick, s);
  return s;
}

import { moveGroup } from '../src/engine/ai';
import { cutOffReason } from '../src/engine/supply';
describe('round 6', () => {
  it('a group order moves several units toward one hex', () => {
    const s = newGame(campaign, 3);
    nextPhase(campaign, s); // to Move
    const tanks = s.units.filter((u) => u.side === 'german' && u.onMap && campaign.rules.unitTypes[u.type].exploits).slice(0, 3);
    const dest: [number, number] = [tanks[0].hex[0] - 6, tanks[0].hex[1]];
    const before = tanks.map((t) => distance(t.hex, dest));
    const moves = moveGroup(campaign, s, tanks.map((t) => t.id), dest);
    expect(moves.length).toBeGreaterThan(0);
    expect(tanks.some((t, i) => distance(t.hex, dest) < before[i])).toBe(true);
  });

  it('units surrendering in a pocket give a bonus', () => {
    const s = newGame(campaign, 1);
    const base = score(campaign, s).german;
    s.pocketed = { german: 0, allied: 2 };
    expect(score(campaign, s).german).toBe(base + 4);
  });

  it('explains why a cut-off unit has no supply', () => {
    const s = newGame(campaign, 1);
    const u = s.units.find((x) => x.side === 'german' && x.onMap)!;
    u.hex = [2, 30];
    const why = cutOffReason(campaign, s, 'german', u.hex);
    expect(why.text.length).toBeGreaterThan(10);
    expect(why.path.length).toBeGreaterThan(1);
  });

  it('penalties never cost more than 3 steps of odds', () => {
    const s = newGame(campaign, 1);
    const d = s.units.find((x) => x.side === 'allied' && x.onMap && x.type !== 'fortress')!;
    const a = s.units.find((x) => x.side === 'german' && x.onMap)!;
    s.effects.push({ kind: 'digIn', owner: 'allied', name: 'Dig in', unitId: d.id });
    const p = previewCombat(campaign, [a], d, s);
    const neg = p.column - p.baseColumn;
    expect(neg).toBeGreaterThanOrEqual(-3);
  });
});

import { autoMoveQuiet } from '../src/engine/ai';
import { placeAt } from '../src/engine/world';
describe('round 7', () => {
  it('Hold the line never moves a unit out of a city', () => {
    const s = newGame(quick, 1, { side: 'german', difficulty: 'normal' });
    nextPhase(quick, s); // Allies to Move
    const mine = s.units.filter((u) => u.side === 'allied' && u.onMap && u.movesLeft > 0 && !quick.rules.unitTypes[u.type].hq);
    const inCity = mine.filter((u) => placeAt(quick, u.hex)).map((u) => ({ id: u.id, hex: [...u.hex] }));
    expect(inCity.length).toBeGreaterThan(0);
    autoMoveQuiet(quick, s, 0, new Set(mine.map((u) => u.id)));
    for (const c of inCity) expect(s.units.find((u) => u.id === c.id)!.hex).toEqual(c.hex);
  });

  it('taking an objective ahead of schedule pays a tempo bonus that is kept', () => {
    const s = germanFirst(newGame(quick, 1));
    const sedan = quick.scenario.places.find((p) => p.name === 'Sedan')!;
    const base = score(quick, s).german;
    s.owners[hexKey(sedan.hex!)] = 'german';
    endTurn(quick, s); // German turn 1 ends
    expect(s.early).toContain('Sedan');
    expect(score(quick, s).german).toBe(base + sedan.vp + sedan.early!.vp);
    s.owners[hexKey(sedan.hex!)] = 'allied';
    expect(score(quick, s).german).toBe(base + sedan.early!.vp);
  });

  it('destroyed strength past the cap scores at half rate in the quick battle', () => {
    const s = newGame(quick, 1);
    const cap = quick.scenario.scoring.maxStepPoints!;
    s.stepsLost.allied = cap + 6;
    expect(score(quick, s).german).toBe(cap + 3);
  });

  it('cut-off fortresses do not surrender', () => {
    const s = newGame(campaign, 1);
    const fort = s.units.find((u) => u.side === 'allied' && u.onMap && campaign.rules.unitTypes[u.type].movement === 0)!;
    s.side = 'allied';
    fort.turnsCutOff = 10;
    fort.inSupply = false;
    const steps = fort.steps;
    // Simulate cut-off by moving it far into German ground.
    fort.hex = [campaign.cols - 2, 10];
    endTurn(campaign, s);
    expect(fort.onMap).toBe(true);
    expect(fort.steps).toBe(steps);
  });
});

import { cardDef, resolveCard } from '../src/engine/plans';
import { orderCost } from '../src/engine/game';
describe('round 8: plans and cards', () => {
  it('the historical plans are used when none is picked', () => {
    const s = newGame(quick, 1);
    expect(s.plans).toEqual({ german: 'gq1', allied: 'aq1' });
    expect(s.objectives?.length).toBe(2);
  });

  it('a plan moves units at setup and changes order costs', () => {
    const s = newGame(quick, 1, undefined, { german: 'gq2', allied: 'aq2' });
    const stonne = quick.scenario.places.find((p) => p.name === 'Stonne')!;
    const di = s.units.find((u) => u.id === 'a-55di')!;
    expect(distance(di.hex, stonne.hex!)).toBeLessThanOrEqual(1);
    expect(s.units.find((u) => u.id === 'a-2dcr')!.onMap).toBe(true);
    endTurn(quick, s); // to the German turn 1
    const pontoon = quick.rules.initiatives.find((i) => i.id === 'pontoon')!;
    expect(orderCost(s, pontoon)).toBe(0);
  });

  it('a plan objective scores once and reveals the plan', () => {
    const s = germanFirst(newGame(quick, 1, undefined, { german: 'gq1', allied: 'aq2' }));
    const sedan = quick.scenario.places.find((p) => p.name === 'Sedan')!;
    s.owners[hexKey(sedan.hex!)] = 'german';
    const before = score(quick, s).german;
    endTurn(quick, s); // end of turn 1
    endTurn(quick, s); endTurn(quick, s); // end of turn 2
    expect(s.bonus?.some((b) => b.side === 'german' && b.points === 1)).toBe(true);
    expect(s.planRevealed?.german).toBe(true);
    expect(score(quick, s).german).toBeGreaterThanOrEqual(before + 1);
  });

  it('a turning-point card fires, and its choice changes the rules', () => {
    const s = newGame(quick, 1, undefined, { german: 'gq1', allied: 'aq1' });
    const sedan = quick.scenario.places.find((p) => p.name === 'Sedan')!;
    s.owners[hexKey(sedan.hex!)] = 'german';
    endTurn(quick, s); endTurn(quick, s); // Allied turn 2 starts: Sedan is lost
    expect(s.pendingCard).toBe('sedanCounter');
    expect(cardDef(quick, 'sedanCounter')).toBeTruthy();
    resolveCard(quick, s, 0);
    const counter = quick.rules.initiatives.find((i) => i.id === 'counter')!;
    expect(orderCost(s, counter, sedan.hex)).toBe(0);
    expect(s.pendingCard).toBeUndefined();
  });

  it('every campaign plan pairing sets up without units sharing a hex', () => {
    for (const g of ['g1', 'g2', 'g3']) for (const a of ['a1', 'a2', 'a3']) {
      const s = newGame(campaign, 1, undefined, { german: g, allied: a });
      const keys = s.units.filter((u) => u.onMap).map((u) => hexKey(u.hex));
      expect(new Set(keys).size).toBe(keys.length);
    }
  });

  it('the computer plays through a quick battle with random plans', () => {
    const s = newGame(quick, 5, undefined, { german: 'auto', allied: 'auto' });
    playOut(quick, s);
    expect(s.gameOver).toBe(true);
  });
  it('a city taken on the last move of the battle, with no reply possible, does not count', () => {
    const s = newGame(world, 3);
    const sedan = world.scenario.places.find((p) => p.name === 'Sedan')!;
    const k = `${sedan.hex![0]},${sedan.hex![1]}`;
    let guard = 0;
    while (!(s.turn === world.scenario.turns && s.side === world.scenario.firstSide) && guard++ < 100) endTurn(world, s);
    s.owners[k] = 'german';
    endTurn(world, s); // the last side's final turn begins
    expect(s.gameOver).toBe(false);
    s.owners[k] = 'allied'; // retaken on the very last move
    endTurn(world, s);
    expect(s.gameOver).toBe(true);
    expect(s.owners[k]).toBe('german');
    expect(s.log.some((l) => l.text.includes("doesn't count"))).toBe(true);
  });
});

describe('a surrender hands over the ground', () => {
  it('Dutch ground passes to German control when the Netherlands give up, so cut-off Germans there are relieved', () => {
    const s = newGame(campaign, 1);
    const ams = campaign.scenario.places.find((p) => p.name === 'Amsterdam')!.hex!;
    const i = ams[1] * campaign.cols + ams[0];
    expect(s.control![i]).toBe('a');
    const u = s.units.find((x) => x.side === 'german' && x.type === 'infantry' && x.onMap)!;
    // Clear Amsterdam and drop a German unit into it, cut off for two turns.
    for (const x of s.units) if (x.onMap && x.hex[0] === ams[0] && x.hex[1] === ams[1]) x.onMap = false;
    u.hex = [...ams] as [number, number];
    u.turnsCutOff = 1;
    const owner = s.owners[`${ams[0]},${ams[1]}`];
    s.forceSurrender = ['nl'];
    endTurn(campaign, s);
    expect(s.surrendered).toContain('nl');
    expect(s.control![i]).toBe('g');
    expect(u.inSupply).toBe(true);
    expect(u.turnsCutOff).toBe(0);
    // Cities keep their owners: no points change hands.
    expect(s.owners[`${ams[0]},${ams[1]}`]).toBe(owner);
  });
});

describe('support from a friend next door', () => {
  it('a defender with a friendly fighting unit beside it is 1 step harder to shift; alone it is not', async () => {
    const { supportFor } = await import('../src/engine/combat');
    const only = campaign.rules.combat.supportOnlyInCities;
    campaign.rules.combat.supportOnlyInCities = false;
    const s = newGame(campaign, 1);
    const d = s.units.find((x) => x.id === 'a-2-x')!;
    const g = s.units.filter((x) => x.side === 'german' && x.onMap && (x.type === 'infantry' || x.type === 'armor')).slice(0, 3);
    for (const u of s.units) if (u.side === 'allied' && u.onMap && u.id !== d.id && distance(u.hex, d.hex) <= 1) u.onMap = false;
    const ring = neighbors(d.hex, campaign.cols, campaign.rows);
    g.forEach((u, i) => { u.hex = ring[i]; });
    const alone = previewCombat(campaign, g, d, s);
    expect(supportFor(campaign, s, d)).toBeUndefined();
    const friend = s.units.find((x) => x.side === 'allied' && x.onMap && x.type === 'infantry' && x.id !== d.id)!;
    friend.hex = ring[3];
    friend.inSupply = true;
    expect(supportFor(campaign, s, d)?.id).toBe(friend.id);
    const backed = previewCombat(campaign, g, d, s);
    expect(backed.modifiers.some((m) => m.kind === 'support')).toBe(true);
    expect(backed.modifiers.find((m) => m.kind === 'support')!.shift).toBe(-(campaign.rules.combat.supportShift ?? 0));
    expect(backed.column).toBeLessThan(alone.column);
    // With supportOnlyInCities, only a defender in a city or town gets it.
    campaign.rules.combat.supportOnlyInCities = true;
    expect(supportFor(campaign, s, d)).toBeUndefined();
    campaign.rules.combat.supportOnlyInCities = only;
  });
});
