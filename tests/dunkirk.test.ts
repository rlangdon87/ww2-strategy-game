// Dunkirk, 24 May-4 June 1940 (history lane draft, not in the battle picker yet). Six turns of two days.
// The history lane owns its names, positions, arrival turns, dates, card and what-if texts and 1940 record; the
// engine sets VP, scoring, effects and the lift rules (each option carries a "proposal" until then).
// These checks keep the draft loadable and the 1940 record consistent, so it is ready when France is locked.
import { describe, expect, it } from 'vitest';
import rulesJson from '../src/data/rules.json';
import mapJson from '../src/data/france-1940-map.json';
import dunkirkJson from '../src/data/dunkirk-1940.json';
import { newGame } from '../src/engine/game';
import type { Hex } from '../src/engine/hex';
import type { MapData, Rules, Scenario } from '../src/engine/types';
import { makeWorld } from '../src/engine/world';

interface Option { label: string; proposal?: string; historical?: boolean }
interface DkScn {
  draft: boolean;
  turns: number;
  dates: string[];
  ports: string[];
  beaches: string[];
  units: { id: string; side: string; nation: string; arrivesTurn?: number; leavesTurn?: number }[];
  places: { name: string; owner?: string }[];
  cards: { id: string; side: string; window: [number, number]; options: Option[] }[];
  whatIfs: { id: string; side: string; text: string }[];
  surrender: { nation: string; turn: number }[];
  history: {
    taken: Record<string, number>;
    evacuated: { Dunkirk: { men: number; turns: [number, number]; byTurn: Record<string, number>; byDay: Record<string, [number, number]>; harbour: number; beaches: number } };
    surrendered: Record<string, number>;
    routes: Record<string, [number, string][]>;
    fate: Record<string, [number, string]>;
  };
}
const dk = dunkirkJson as unknown as DkScn;
const world = makeWorld(rulesJson as unknown as Rules, dunkirkJson as unknown as Scenario, mapJson as unknown as MapData);
const terrainAt = ([c, r]: Hex): string => (mapJson as unknown as MapData).terrain[r][c];

describe('Dunkirk draft', () => {
  it('stays out of the picker until the engine wires it', () => {
    expect(dk.draft).toBe(true);
    expect(dk.dates).toHaveLength(dk.turns);
  });

  it('every unit and place stands on land, one unit to a hex', () => {
    const seen = new Set<string>();
    for (const u of world.scenario.units) {
      expect(terrainAt(u.hex as Hex), u.id).not.toBe('S');
      const key = (u.hex as Hex).join(',');
      expect(seen.has(key), `${u.id} shares ${key}`).toBe(false);
      seen.add(key);
    }
    for (const p of world.scenario.places) expect(terrainAt(p.hex as Hex), p.name).not.toBe('S');
    const names = new Set(dk.places.map((p) => p.name));
    for (const n of [...dk.ports, ...dk.beaches]) expect(names.has(n), n).toBe(true);
  });

  it('nations are the British, French and Belgian armies against Germany', () => {
    for (const u of dk.units) {
      if (u.side === 'german') expect(u.nation, u.id).toBe('de');
      else expect(['uk', 'fr', 'be'], u.id).toContain(u.nation);
    }
    expect(dk.units.filter((u) => u.nation === 'uk').length).toBeGreaterThanOrEqual(9);
    expect(dk.surrender).toEqual([expect.objectContaining({ nation: 'be', turn: dk.history.surrendered.be })]);
  });

  it('arrivals and departures fall inside the battle', () => {
    for (const u of dk.units) {
      if (u.arrivesTurn) expect(u.arrivesTurn, u.id).toBeLessThanOrEqual(dk.turns);
      if (u.leavesTurn) expect(u.leavesTurn, u.id).toBeLessThanOrEqual(dk.turns);
    }
  });

  it('cards: at most one per side per turn, each with a historical option and an engine proposal', () => {
    for (const side of ['german', 'allied']) {
      for (let t = 1; t <= dk.turns; t++) {
        const live = dk.cards.filter((c) => c.side === side && c.window[0] <= t && t <= c.window[1]);
        expect(live.length, `${side} T${t}: ${live.map((c) => c.id)}`).toBeLessThanOrEqual(1);
      }
    }
    for (const c of dk.cards) {
      expect(c.options.filter((o) => o.historical).length, c.id).toBe(1);
      for (const o of c.options) expect(o.proposal, `${c.id}: ${o.label}`).toBeTruthy();
    }
  });

  it('what-ifs fit the panel', () => {
    for (const w of dk.whatIfs) expect(w.text.length, w.id).toBeLessThan(170);
  });

  it('the lift adds up to 338,226 men, about 70:30 harbour to beaches', () => {
    const e = dk.history.evacuated.Dunkirk;
    expect(e.men).toBe(338226);
    expect(Object.values(e.byTurn).reduce((a, b) => a + b, 0)).toBe(e.men);
    expect(Object.values(e.byDay).reduce((a, [h, b]) => a + h + b, 0)).toBe(e.men);
    expect(e.harbour + e.beaches).toBe(e.men);
    expect(e.harbour / e.men).toBeGreaterThan(0.65);
    for (const t of Object.keys(e.byTurn).map(Number)) {
      expect(t).toBeGreaterThanOrEqual(e.turns[0]);
      expect(t).toBeLessThanOrEqual(e.turns[1]);
    }
  });

  it('routes and fates name real units, places and turns', () => {
    const places = new Set(dk.places.map((p) => p.name));
    for (const [place, turn] of Object.entries(dk.history.taken)) {
      expect(places.has(place), place).toBe(true);
      expect(turn).toBeLessThanOrEqual(dk.turns);
    }
    for (const [id, route] of Object.entries(dk.history.routes)) {
      const u = dk.units.find((x) => x.id === id);
      expect(u, id).toBeDefined();
      let last = 0;
      for (const [turn, place] of route) {
        expect(turn, id).toBeGreaterThan(last);
        expect(turn, id).toBeGreaterThanOrEqual(u!.arrivesTurn ?? 1);
        expect(turn, id).toBeLessThanOrEqual(dk.turns);
        expect(places.has(place), `${id}: ${place}`).toBe(true);
        last = turn;
      }
      const fate = dk.history.fate[id];
      if (fate) expect(last, id).toBeLessThanOrEqual(fate[0]);
    }
    for (const [id, [turn, how]] of Object.entries(dk.history.fate)) {
      expect(dk.units.some((u) => u.id === id), id).toBe(true);
      expect(turn).toBeLessThanOrEqual(dk.turns);
      expect(['destroyed', 'surrendered', 'evacuated']).toContain(how);
    }
  });

  it('loads into the engine as it stands', () => {
    const g = newGame(world, 1940);
    expect(g.units.length).toBeGreaterThan(30);
  });
});
