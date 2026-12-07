// The battle bridge's contract with the battle engine (agreed with the engine thread, 2026-12-07).
// The bridge only builds a starting scenario and reads a finished game through these fields and functions.
// If this test fails, the engine or the scenario data changed something the wider war depends on:
// update src/v2/bridge/ (setup.ts, result.ts, battles.ts) and data/theatres.json together with the change.
import { describe, expect, it } from 'vitest';
import rulesJson from '../../src/data/rules.json';
import sedan1940 from '../../src/data/sedan-1940.json';
import mapJson from '../../src/data/france-1940-map.json';
import { playOut } from '../../src/engine/ai';
import { controlAt, newGame, score } from '../../src/engine/game';
import { hexKey } from '../../src/engine/hex';
import type { GameOptions, GameState, MapData, Rules, Scenario, ScenarioUnit } from '../../src/engine/types';
import { makeWorld } from '../../src/engine/world';
import { battleTemplates } from '../../src/v2/bridge/battles';
import { bandFor } from '../../src/v2/bridge/result';
import { theatres } from '../../src/v2/bridge/theatres';

// Compile-time half: the type check (npm run build) fails if any of these fields is renamed or removed.
const scenarioFields: (keyof Scenario)[] = ['id', 'name', 'description', 'turns', 'dates', 'units', 'places', 'surrender', 'scoring', 'commandPoints', 'plans', 'sides'];
const unitFields: (keyof ScenarioUnit)[] = ['id', 'side', 'type', 'nation', 'steps', 'arrivesTurn', 'name', 'traits', 'arms'];
const stateFields: (keyof GameState)[] = ['turn', 'gameOver', 'units', 'owners', 'control', 'stepsLost', 'pocketedIds', 'evacuatedSteps', 'surrendered', 'armistice', 'plans'];
const scoringFields: (keyof Scenario['scoring'])[] = ['germanVictoryAt', 'germanDecisiveAt', 'alliedVictoryAt', 'alliedDecisiveAt', 'known'];
// Computer-played battles and the outcome tables start games in the theatre's combat mode ('dice' or 'known').
const optionFields: (keyof GameOptions)[] = ['combat'];
const knownMode: GameOptions['combat'] = 'known';

describe('battle engine contract for the battle bridge', () => {
  it('names the fields the bridge reads and writes', () => {
    expect(scenarioFields.length + unitFields.length + stateFields.length + scoringFields.length + optionFields.length).toBeGreaterThan(0);
    expect(knownMode).toBe('known');
  });

  it('every theatre key city exists in its battle, and every battle hex maps to a known region', () => {
    for (const th of theatres) {
      const t = battleTemplates[th.battle];
      expect(t, `battle template ${th.battle}`).toBeTruthy();
      const names = new Set(t.scenario.places.map((p) => p.name));
      for (const [region, places] of Object.entries(th.keyPlaces)) {
        expect(th.regions).toContain(region);
        for (const p of places) expect(names.has(p), `${p} (${region}) is a place in ${th.battle}`).toBe(true);
      }
      for (const code of new Set(t.scenario.units.map((u) => u.nation ?? ''))) expect(th.nations[code], `nation code ${code}`).toBeTruthy();
      const regionIds = new Set(Object.values(t.hexRegions.key));
      for (const r of th.regions) expect(regionIds.has(r), `${r} has hexes on the battle map`).toBe(true);
      expect(t.hexRegions.hexes.length).toBe(t.map.rows);
      expect(t.hexRegions.hexes.every((row) => row.length === t.map.cols)).toBe(true);
    }
  });

  it('makeWorld, newGame, playOut and score play a battle and give one of the five verdicts the bridge knows', () => {
    const w = makeWorld(rulesJson as unknown as Rules, sedan1940 as unknown as Scenario, mapJson as unknown as MapData);
    const s = newGame(w, 11, undefined, { german: 'auto', allied: 'auto' });
    expect(typeof s.control).toBe('string');
    for (const p of w.scenario.places) expect(['german', 'allied']).toContain(s.owners[hexKey(p.hex!)]);
    expect(['german', 'allied', null]).toContain(controlAt(w, s, w.scenario.places[0].hex!));
    playOut(w, s);
    expect(s.gameOver).toBe(true);
    expect(s.stepsLost.german).toBeGreaterThanOrEqual(0);
    const verdict = score(w, s);
    expect(['Decisive German victory', 'German victory', 'Draw', 'Allied victory', 'Decisive Allied victory']).toContain(verdict.grade);
    expect(['decisiveWin', 'win', 'loss', 'decisiveLoss']).toContain(bandFor(verdict.grade, 'german'));
  }, 60_000);

  it('a known-results game plays out to one of the same verdicts', () => {
    const w = makeWorld(rulesJson as unknown as Rules, sedan1940 as unknown as Scenario, mapJson as unknown as MapData);
    const s = newGame(w, 11, undefined, { german: 'auto', allied: 'auto' }, { combat: 'known' });
    playOut(w, s);
    expect(s.gameOver).toBe(true);
    expect(['decisiveWin', 'win', 'loss', 'decisiveLoss']).toContain(bandFor(score(w, s).grade, 'german'));
  }, 60_000);
});
