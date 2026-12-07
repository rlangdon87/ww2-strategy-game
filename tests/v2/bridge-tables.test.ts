// Auto-resolve from outcome tables: grid cells, the nearest cell, rows back into campaign terms, the Sedan option.
// Uses a small hand-made table so it doesn't depend on the generated data; the last test checks the generated one.
import { describe, expect, it } from 'vitest';
import { battleTemplates } from '../../src/v2/bridge/battles';
import { outcomeTables } from '../../src/v2/bridge/outcomes';
import { scenarioFor, situationFor } from '../../src/v2/bridge/setup';
import { cellSituation, cellOdds, nearestCell, outcomeFromRow, rowsAfterSedan, situationFeatures, tableBattles, type OutcomeTable, type TableCell } from '../../src/v2/bridge/tables';
import { theatres } from '../../src/v2/bridge/theatres';
import { loadMap } from '../../src/v2/map';
import { defaultRules } from '../../src/v2/rules';
import { start1939 } from '../../src/v2/scenario';
import { runSeason, type World } from '../../src/v2/season';
import { initialState } from '../../src/v2/setup';
import type { BattleRequest, CampaignState } from '../../src/v2/types';
import { realRegionData } from './fixture';

const world: World = { map: loadMap(realRegionData()!), rules: defaultRules, scenario: start1939 };
const th = theatres.find((t) => t.id === 'france-1940')!;
const t = battleTemplates[th.battle];
const templates = () => ({ scenario: t.scenario, rules: t.rules });
const nations = ['germany', 'france', 'uk', 'belgium', 'netherlands'];
const bit = (r: string) => 1 << th.regions.indexOf(r);

// Rows: [band, held mask, armistice, early score, keep% x5, pocket will x5]
const germanRout = [0, bit('luxembourg') | bit('belgium') | bit('netherlands') | bit('france_north') | bit('paris'), 1, 30, 80, 40, 30, 20, 0, 0, 2, 0, 0, 0];
const stalemate = [2, bit('luxembourg'), 0, 2, 60, 80, 90, 70, 60, 0, 0, 0, 0, 0];
const alliedWin = [3, 0, 0, -10, 40, 85, 95, 90, 80, 1, 0, 0, 0, 0];
const cell = (o: Partial<TableCell>): TableCell => ({ ratio: 1, lowCountries: 'in', will: 5, air: 0, rows: [germanRout, stalemate, alliedWin], ...o });
const table: OutcomeTable = {
  theatre: th.id, builtFrom: { commit: 'test', rules: 'x', scenario: 'x', date: '2026-12-07' }, computer: th.computer,
  regions: th.regions, nations, perCell: 3,
  grid: { ratio: [0.7, 1, 1.45], lowCountries: ['in', 'gone'], will: [5], air: [0] },
  cells: [cell({ ratio: 0.7, rows: [alliedWin, alliedWin, stalemate] }), cell({}), cell({ ratio: 1.45, rows: [germanRout, germanRout, stalemate] }), cell({ lowCountries: 'gone' })],
};

function staged(): CampaignState {
  const s = initialState(world.map, world.scenario, world.rules, 7);
  s.turn = 3;
  const ground = new Set([...th.regions, ...th.staging, 'southeast_england']);
  const known = new Set(Object.values(th.nations));
  s.units = s.units.filter((u) => !(ground.has(u.location) && known.has(u.nation)));
  const add = (id: string, nation: string, kind: 'infantry' | 'air', strength: number, location: string) => s.units.push({ id, nation, kind, strength, full: strength, location });
  add('g1', 'germany', 'infantry', 27, 'rhineland');
  add('f1', 'france', 'infantry', 22, 'france_east');
  add('b1', 'uk', 'infantry', 2, 'france_north');
  add('be1', 'belgium', 'infantry', 3, 'belgium');
  add('nl1', 'netherlands', 'infantry', 2, 'netherlands');
  add('ga', 'germany', 'air', 5, 'rhineland');
  add('fa', 'france', 'air', 5, 'france_north');
  return s;
}
const req: BattleRequest = { side: 'axis', nation: 'germany', from: 'rhineland', target: 'france_east', units: ['g1'] };

describe('outcome table grid', () => {
  it('a cell situation has the strength ratio the cell names', () => {
    for (const ratio of [0.7, 1, 1.45]) for (const lowCountries of ['in', 'partial', 'gone'] as const) {
      const sit = cellSituation(th, { ratio, lowCountries, will: 5, air: 0 }, t.scenario, t.rules);
      const f = situationFeatures(th, sit, t.scenario, t.rules);
      expect(f.lowCountries).toBe(lowCountries);
      expect(Math.abs(f.ratio - ratio) / ratio).toBeLessThan(0.05);
    }
  });

  it('cities Germany already holds count partly toward its score: every score line drops', () => {
    const base = scenarioFor(th, cellSituation(th, { ratio: 1, lowCountries: 'in', will: 5, air: 0 }, t.scenario, t.rules), t.scenario, t.rules).scenario.scoring;
    const gone = scenarioFor(th, cellSituation(th, { ratio: 1, lowCountries: 'gone', will: 5, air: 0 }, t.scenario, t.rules), t.scenario, t.rules).scenario.scoring;
    // Belgium (Brussels 4, Antwerp 3, Liege 1, Namur 1) and the Netherlands (2 + 2 + 2) are 15 points.
    const banked = Math.round(15 * th.bankedShare!);
    expect(banked).toBeGreaterThan(0);
    expect(base.germanVictoryAt - gone.germanVictoryAt).toBe(banked);
    expect(base.alliedVictoryAt - gone.alliedVictoryAt).toBe(banked);
    expect(base.alliedDecisiveAt - gone.alliedDecisiveAt).toBe(banked);
    expect(gone.germanDecisiveAt).toBeLessThan(base.germanDecisiveAt);
    // Known-results games use their own marks; they move the same way.
    expect(base.known!.germanVictoryAt! - gone.known!.germanVictoryAt!).toBe(banked);
    expect(base.known!.alliedVictoryAt! - gone.known!.alliedVictoryAt!).toBe(banked);
  });

  it('a campaign at historical strength lands on the 1.0 cell with the Low Countries in', () => {
    const { situation } = situationFor(world, staged(), th, req);
    const c = nearestCell(table, situationFeatures(th, situation, t.scenario, t.rules));
    expect(c.ratio).toBe(1);
    expect(c.lowCountries).toBe('in');
  });

  it('odds come from the rows; the Sedan option picks the matching third', () => {
    const odds = cellOdds(cell({}));
    expect(odds.decisiveWin).toBeCloseTo(1 / 3);
    expect(odds.loss).toBeCloseTo(1 / 3);
    expect(rowsAfterSedan(cell({}), 'German victory')).toEqual([germanRout]);
    expect(rowsAfterSedan(cell({}), 'Decisive Allied victory')).toEqual([alliedWin]);
    expect(rowsAfterSedan(cell({}), 'Draw')).toEqual([stalemate]);
  });
});

describe('a table row back on the Europe map', () => {
  it('captures what the attacker held at the end, France asks for terms, the British sail home', () => {
    const s = staged();
    const out = outcomeFromRow(world, s, th, req, table, cell({}), germanRout, ['g1', 'f1', 'b1', 'be1', 'nl1'], { german: 76, allied: 137 });
    expect(out.source).toBe('table');
    expect(out.band).toBe('decisiveWin');
    expect(out.captured.map((c) => c.region)).toEqual(['netherlands', 'belgium', 'luxembourg', 'france_north', 'paris']);
    expect(out.surrendered).toEqual(['france']);
    expect(out.shipHome).toEqual([th.shipHome]);
    expect(out.remaining.france).toBe(0.4);
    expect(out.pocketWill.france).toBe(2);
    expect(out.invaded).toEqual(expect.arrayContaining(['belgium', 'netherlands']));
  });

  it('leaves alone a region the cell started differently from this campaign', () => {
    const s = staged();
    // The 'gone' cell starts the Low Countries German; here they are still neutral, so its bits for them are ignored.
    const out = outcomeFromRow(world, s, th, req, table, cell({ lowCountries: 'gone' }), germanRout, ['g1'], { german: 76, allied: 100 });
    expect(out.captured.map((c) => c.region)).toEqual(['france_north', 'paris']);
  });

  it('the table resolver auto-resolves a France offensive in the season loop, instantly', () => {
    const s0 = staged();
    const w: World = { ...world, battle: tableBattles({ [th.id]: table }, templates) };
    const s1 = runSeason(w, s0, { axis: { attacks: [{ from: 'rhineland', target: 'france_east', units: ['g1'], major: true }] } });
    const b = s1.reports[0].battles.find((x) => x.target === 'france_east')!;
    expect(b.source).toBe('table');
    expect(['decisiveWin', 'loss', 'decisiveLoss']).toContain(b.band);
    // Same campaign seed, same draw.
    const s2 = runSeason(w, s0, { axis: { attacks: [{ from: 'rhineland', target: 'france_east', units: ['g1'], major: true }] } });
    expect(s2.reports[0].battles.find((x) => x.target === 'france_east')!.band).toBe(b.band);
  });

  it('draws a battle for every campaign seed (some battle seeds are negative)', () => {
    const resolve = tableBattles({ [th.id]: table }, templates);
    for (let seed = 1; seed <= 60; seed++) {
      const s = { ...staged(), seed };
      expect(resolve(world, s, req)?.source).toBe('table');
    }
  });

  it('the generated France table is complete and its odds rise with German strength', () => {
    const real = outcomeTables['france-1940'];
    expect(real.cells.length).toBe(real.grid.ratio.length * real.grid.lowCountries.length * real.grid.will.length * real.grid.air.length);
    expect(real.cells.every((c) => c.rows.length === real.perCell)).toBe(true);
    const winShare = (ratio: number) => {
      const rows = real.cells.filter((c) => c.ratio === ratio).flatMap((c) => c.rows);
      return rows.filter((r) => r[0] <= 1).length / rows.length;
    };
    const ratios = real.grid.ratio;
    expect(winShare(ratios[ratios.length - 1])).toBeGreaterThan(winShare(ratios[0]) + 0.2);
  });
});
