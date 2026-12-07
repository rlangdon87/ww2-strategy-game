// Auto-resolve for zoom-in battles: outcome tables built from thousands of computer-played runs of the real battle
// (tools/v2/battle-table.ts on GitHub Actions). A Major offensive finds the table cell closest to its situation and
// draws one of that cell's recorded battles, so auto-resolve and playing the battle stay fair to each other.
// Design: https://claude.ai/artifact/F9nW9hVD3u6QqL1NSzqSe9 ("Auto-resolve: outcome tables").
import { score } from '../../engine/game';
import type { GameState as BattleState, Rules as BattleRules, Scenario as BattleScenario } from '../../engine/types';
import type { World as BattleWorld } from '../../engine/world';
import { regionSide } from '../state';
import type { BattleResolver, World } from '../season';
import type { BattleOutcome, BattleRequest, CampaignState, ResultBand } from '../types';
import { bandFor, keptShares, pocketsFor, regionHolders, type HexRegions } from './result';
import { battleSeed, fieldedSteps, scenarioFor, situationFor, type BattleSituation } from './setup';
import { theatreFor, theatres as allTheatres, type Theatre } from './theatres';

export type LowCountries = 'in' | 'partial' | 'gone';
export const BANDS: ResultBand[] = ['decisiveWin', 'win', 'loss', 'decisiveLoss'];

export interface TableGrid {
  /** Attacker-to-defender strength steps, relative to the historical setup (1 = as in May 1940). */
  ratio: number[];
  lowCountries: LowCountries[];
  will: number[];
  /** Air advantage in orders per turn: attacker's change minus defender's, -1 to +1. */
  air: number[];
}

export interface TableCell {
  ratio: number;
  lowCountries: LowCountries;
  will: number;
  air: number;
  /** One row per battle: [band index, regions held by the attacker (bit mask), armistice 0/1, score after turn 5,
   *  strength kept % per nation (-1 = not there), extra will lost to pockets per nation]. */
  rows: number[][];
}

export interface OutcomeTable {
  _readme?: string;
  theatre: string;
  builtFrom: { commit: string; rules: string; scenario: string; date: string };
  computer: Record<'german' | 'allied', string>;
  /** Combat mode the battles were played in (tables before run 3 were dice). */
  combat?: 'dice' | 'known';
  /** Bit order of the held mask. */
  regions: string[];
  /** Order of the per-nation columns. */
  nations: string[];
  grid: TableGrid;
  perCell: number;
  cells: TableCell[];
}

/** The situation that stands for a table cell: history's armies, scaled so the strength ratio matches. */
export function cellSituation(th: Theatre, cell: Omit<TableCell, 'rows'>, template: BattleScenario, battleRules: BattleRules): BattleSituation {
  const outOfWar = cell.lowCountries === 'gone' ? ['nl', 'be'] : cell.lowCountries === 'partial' ? ['nl'] : [];
  const lowRegions: Record<string, string> = { nl: 'netherlands', be: 'belgium' };
  const scale: Record<string, number> = {};
  for (const code of Object.keys(th.nations)) scale[code] = outOfWar.includes(code) ? 0 : 1;
  const sit: BattleSituation = {
    season: 'spring', year: 1940, label: 'Spring 1940', scale, outOfWar,
    heldByGerman: outOfWar.map((c) => lowRegions[c]).concat(cell.lowCountries === 'gone' ? ['luxembourg'] : []),
    cpShift: { german: cell.air > 0 ? 1 : 0, allied: cell.air < 0 ? 1 : 0 },
    will: cell.will,
    oilShort: [],
  };
  const t = fieldedSteps(template, battleRules);
  const base = fieldedSteps(scenarioFor(th, sit, template, battleRules).scenario, battleRules);
  const attackerCode = Object.entries(th.nations).find(([, n]) => n === th.attacker)![0];
  scale[attackerCode] = Math.round(((cell.ratio * (t.german / t.allied) * base.allied) / t.german) * 1000) / 1000;
  return sit;
}

/** Where a situation sits on the table's grid. */
export function situationFeatures(th: Theatre, sit: BattleSituation, template: BattleScenario, battleRules: BattleRules) {
  const t = fieldedSteps(template, battleRules);
  const f = fieldedSteps(scenarioFor(th, sit, template, battleRules).scenario, battleRules);
  const present = ['nl', 'be'].filter((c) => !sit.outOfWar.includes(c) && (sit.scale[c] ?? 1) > 0).length;
  return {
    ratio: f.allied > 0 ? (f.german / f.allied) / (t.german / t.allied) : 9,
    lowCountries: (present === 2 ? 'in' : present === 1 ? 'partial' : 'gone') as LowCountries,
    will: sit.will,
    air: Math.max(-1, Math.min(1, sit.cpShift.german - sit.cpShift.allied)),
  };
}

export function nearestCell(table: OutcomeTable, f: ReturnType<typeof situationFeatures>): TableCell {
  const dist = (c: TableCell) => (c.lowCountries === f.lowCountries ? 0 : 100)
    + Math.abs(Math.log(Math.max(f.ratio, 0.05) / c.ratio)) / Math.log(1.2) + Math.abs(f.will - c.will) / 2 + Math.abs(f.air - c.air);
  return table.cells.reduce((best, c) => (dist(c) < dist(best) ? c : best));
}

/** One recorded battle as a table row. */
export function tableRow(th: Theatre, table: Pick<OutcomeTable, 'regions' | 'nations'>, sit: BattleSituation, scenario: BattleScenario,
  bw: BattleWorld, bs: BattleState, hexRegions: HexRegions, early: number): number[] {
  const band = bandFor(score(bw, bs).grade, 'german');
  const holders = regionHolders(th, bw, bs, hexRegions);
  let held = 0;
  table.regions.forEach((r, i) => {
    const german = holders[r] ? holders[r] === 'german' : sit.heldByGerman.includes(r);
    if (german) held |= 1 << i;
  });
  const { remaining } = keptShares(th, scenario, bw, bs);
  const { pocketWill } = pocketsFor(th, scenario, bs);
  return [
    BANDS.indexOf(band), held, bs.armistice ? 1 : 0, early,
    ...table.nations.map((n) => (n in remaining ? Math.round(remaining[n] * 100) : -1)),
    ...table.nations.map((n) => pocketWill[n] ?? 0),
  ];
}

/** Chance of each result band in a cell. */
export function cellOdds(cell: TableCell): Record<ResultBand, number> {
  const out = { decisiveWin: 0, win: 0, loss: 0, decisiveLoss: 0 } as Record<ResultBand, number>;
  for (const row of cell.rows) out[BANDS[row[0]]] += 1 / cell.rows.length;
  return out;
}

/** The rows that follow a quick Sedan battle with this verdict: the third of the cell's battles whose first five
 *  turns went the same way (Allied win: the worst third for Germany; draw: the middle; German win: the best). */
export function rowsAfterSedan(cell: TableCell, sedanGrade?: string): number[][] {
  if (!sedanGrade) return cell.rows;
  const sorted = [...cell.rows].sort((a, b) => a[3] - b[3]);
  const third = Math.ceil(sorted.length / 3);
  const part = /Allied/.test(sedanGrade) ? 0 : /German/.test(sedanGrade) ? 2 : 1;
  return sorted.slice(part * third, Math.min(sorted.length, (part + 1) * third));
}

/** Turns a table row into campaign terms for this campaign's map. */
export function outcomeFromRow(world: World, state: CampaignState, th: Theatre, req: BattleRequest, table: OutcomeTable,
  cell: TableCell, row: number[], units: string[], steps: { german: number; allied: number }): BattleOutcome {
  const n = table.nations.length;
  const band = BANDS[row[0]];
  const cellStart = cellSituationRegions(cell);
  const captured: BattleOutcome['captured'] = [];
  for (const r of [req.target, ...table.regions.filter((x) => x !== req.target)]) {
    const i = table.regions.indexOf(r);
    if (i < 0) continue;
    const before = regionSide(state, r);
    const startedGerman = before === th.sides.german;
    if (startedGerman !== cellStart.has(r)) continue; // the cell started this region differently: leave it as it is
    const german = ((row[1] >> i) & 1) === 1;
    const by = german ? th.sides.german : th.sides.allied;
    if (before === by || (before === 'neutral' && !german)) continue;
    captured.push({ region: r, by });
  }
  const remaining: Record<string, number> = {};
  const pocketWill: Record<string, number> = {};
  table.nations.forEach((nation, i) => {
    if (row[4 + i] >= 0) remaining[nation] = row[4 + i] / 100;
    if (row[4 + n + i]) pocketWill[nation] = row[4 + n + i];
  });
  const armistice = row[2] === 1;
  const odds = cellOdds(cell);
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  return {
    band,
    invaded: [...new Set(th.regions.map((r) => world.map.regions[r].nation))]
      .filter((x) => state.nations[x]?.status === 'active' && state.nations[x].alignment === 'neutral'),
    captured,
    units,
    remaining,
    pocketWill,
    shipHome: armistice && th.shipHome ? [th.shipHome] : [],
    surrendered: armistice ? [th.defender] : [],
    attack: steps.german,
    defence: steps.allied,
    notes: [
      `${th.name} auto-resolved from ${cell.rows.length} computer-played battles (attacker wins ${pct(odds.decisiveWin + odds.win)}, decisively ${pct(odds.decisiveWin)})`,
      ...(armistice ? [`${state.nations[th.defender]?.name ?? th.defender} asks for an armistice`] : []),
    ],
    source: 'table',
  };
}

function cellSituationRegions(cell: Omit<TableCell, 'rows'>): Set<string> {
  return new Set(cell.lowCountries === 'gone' ? ['netherlands', 'belgium', 'luxembourg'] : cell.lowCountries === 'partial' ? ['netherlands'] : []);
}

export interface TableResolverOptions {
  theatres?: Theatre[];
  /** The quick Sedan battle's verdict, when the player played it: auto-resolve the rest from matching battles. */
  sedanGrade?: (state: CampaignState, req: BattleRequest) => string | undefined;
}

/** Templates the tables need: the battle scenario and rules of each theatre. */
export type TemplateLookup = (th: Theatre) => { scenario: BattleScenario; rules: BattleRules };

/** The cell and odds for a Major offensive: what the Play-or-auto card shows. */
export function tableOdds(world: World, state: CampaignState, req: BattleRequest, th: Theatre, table: OutcomeTable, templates: TemplateLookup) {
  const t = templates(th);
  const { situation, units } = situationFor(world, state, th, req);
  const cell = nearestCell(table, situationFeatures(th, situation, t.scenario, t.rules));
  return { cell, odds: cellOdds(cell), situation, units, steps: fieldedSteps(scenarioFor(th, situation, t.scenario, t.rules).scenario, t.rules) };
}

/** A battle resolver that auto-resolves every theatre Major from the outcome tables. Instant. */
export function tableBattles(tables: Record<string, OutcomeTable>, templates: TemplateLookup, opts: TableResolverOptions = {}): BattleResolver {
  return (world, state, req) => {
    const th = theatreFor(state, req, opts.theatres ?? allTheatres);
    const table = th && tables[th.id];
    if (!th || !table?.cells.length) return null;
    const { cell, units, steps } = tableOdds(world, state, req, th, table, templates);
    const rows = rowsAfterSedan(cell, opts.sedanGrade?.(state, req));
    // battleSeed can be negative (a valid battle seed); read it as unsigned for a draw in [0, 1).
    const pick = (battleSeed(state.seed, `auto:${state.turn}:${req.target}`) >>> 0) / 4294967296;
    const row = rows[Math.min(rows.length - 1, Math.floor(pick * rows.length))];
    return outcomeFromRow(world, state, th, req, table, cell, row, units, steps);
  };
}
