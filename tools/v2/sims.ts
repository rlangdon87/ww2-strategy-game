// v2 balance sims: plays many AI-vs-AI campaigns of the grand-strategy layer and prints how they went.
//
//   npx vite-node tools/v2/sims.ts                      200 campaigns with the data files as they are
//   npx vite-node tools/v2/sims.ts -- --n 500 --seed 1000
//   npx vite-node tools/v2/sims.ts -- --rules '{"combat":{"noise":0.6}}' --scenario '{"initiative":"axis"}'
//   npx vite-node tools/v2/sims.ts -- --trace 7          one campaign, season by season
//   npx vite-node tools/v2/sims.ts -- --json out.json    also save the per-campaign rows
//   npx vite-node tools/v2/sims.ts -- --battles dice     fight theatre Majors with the old dice instead of the tables
//
// --rules and --scenario are JSON patches deep-merged over src/v2/data/*.json (arrays are replaced),
// so a value can be tried without editing the files. Campaigns take a few milliseconds each.
//
// By default a Major offensive into a theatre (France 1940) is auto-resolved from the outcome tables that computer-
// played battles built (src/v2/data/battle-outcomes-*.json), as the real game will; `--battles dice` uses the dice.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { planNeutralOrders, planOrders } from '../../src/v2/ai';
import { autoResolve, outcomeTables } from '../../src/v2/bridge/outcomes';
import { seasonOf } from '../../src/v2/calendar';
import { loadMap, type RegionDataFile } from '../../src/v2/map';
import { defaultRules, type Rules } from '../../src/v2/rules';
import { start1939, type Scenario } from '../../src/v2/scenario';
import { industryOfSide, runSeason, type World } from '../../src/v2/season';
import { lifelineDefs, lifelines } from '../../src/v2/lifelines';
import { resourceAccess } from '../../src/v2/economy';
import { initialState } from '../../src/v2/setup';
import { regionSide } from '../../src/v2/state';
import type { CampaignState } from '../../src/v2/types';

type Json = Record<string, unknown>;

function merge<T>(base: T, patch: unknown): T {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) return patch as T;
  const out: Json = { ...(base as Json) };
  for (const [k, v] of Object.entries(patch as Json)) {
    const cur = out[k];
    out[k] = cur && typeof cur === 'object' && !Array.isArray(cur) && v && typeof v === 'object' && !Array.isArray(v) ? merge(cur, v) : v;
  }
  return out as T;
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const mapData = JSON.parse(readFileSync(new URL('../../src/data/europe-regions.json', import.meta.url), 'utf8')) as RegionDataFile;
const rules = merge<Rules>(defaultRules, JSON.parse(arg('rules') ?? '{}'));
const scenario = merge<Scenario>(start1939, JSON.parse(arg('scenario') ?? '{}'));
const battles = arg('battles') ?? 'table';
const world: World = { map: loadMap(mapData), rules, scenario, battle: battles === 'table' ? autoResolve() : undefined };

if (battles === 'table') {
  const sha = (file: string) => createHash('sha256').update(readFileSync(new URL(`../../${file}`, import.meta.url))).digest('hex').slice(0, 12);
  for (const t of Object.values(outcomeTables)) {
    const stale = sha('src/data/rules.json') !== t.builtFrom.rules || sha(`src/data/${t.theatre}.json`) !== t.builtFrom.scenario;
    if (stale) console.log(`(warning: the ${t.theatre} outcome table was built ${t.builtFrom.date} from older battle rules or scenario; rebuild it, see BALANCE.md)`);
  }
}

/** Regions that count as "how far into the Soviet Union": its 1939 lands plus what it took under the pact. */
const FRANCE_THEATRE = new Set(['netherlands', 'belgium', 'luxembourg', 'france_north', 'france_east', 'paris']);
const SOVIET = world.map.regionIds.filter((id) => world.map.regions[id].nation === 'ussr' || id === 'east_poland' || id === 'baltic_states');

interface Row {
  seed: number;
  winner: string;
  reason: string;
  margin: number;
  turns: number;
  franceFalls: number | null;
  italyJoins: number | null;
  barbarossa: number | null;
  sovietLost: number;
  sovietLostPeak: number;
  moscow: boolean;
  leningrad: boolean;
  lowCountries: number | null;
  franceBattles: string[];
  balkansAxis: number;
  egyptLost: boolean;
  libyaLost: boolean;
  ukWill: number | null;
  axisIndustry: number[];
  /** Seasons each lifeline started cut, and seasons Germany started without oil. */
  cut: Record<string, number>;
  germanyNoOil: number;
}

function play(seed: number, trace = false): Row {
  let s: CampaignState = initialState(world.map, scenario, rules, seed);
  const row: Row = {
    seed, winner: '', reason: '', margin: 0, turns: 0, franceFalls: null, italyJoins: null, barbarossa: null,
    sovietLost: 0, sovietLostPeak: 0, moscow: false, leningrad: false, lowCountries: null, franceBattles: [], balkansAxis: 0,
    egyptLost: false, libyaLost: false, ukWill: null, axisIndustry: [], cut: {}, germanyNoOil: 0,
  };
  const sovietLost = (st: CampaignState) => SOVIET.filter((r) => regionSide(st, r) === 'axis').length;
  for (let i = 0; i < rules.campaign.turns && !s.over; i++) {
    const turn = s.turn;
    for (const l of lifelines(s, world.map, rules, scenario)) if (l.state === 'cut') row.cut[l.id] = (row.cut[l.id] ?? 0) + 1;
    if (s.nations.germany.status === 'active' && !resourceAccess(s, world.map, scenario, 'germany').oil) row.germanyNoOil += 1;
    s = runSeason(world, s, { axis: planOrders(world, s, 'axis'), allies: planOrders(world, s, 'allies'), neutral: planNeutralOrders(world, s) });
    if (row.franceFalls === null && s.nations.france.status !== 'active') row.franceFalls = turn;
    if (row.italyJoins === null && s.nations.italy.alignment === 'axis') row.italyJoins = turn;
    if (row.barbarossa === null && s.nations.ussr.alignment === 'allies') row.barbarossa = turn;
    if (row.lowCountries === null && ['belgium', 'netherlands'].every((r) => regionSide(s, r) === 'axis')) row.lowCountries = turn;
    for (const b of s.reports[s.reports.length - 1].battles) {
      if (b.major && b.attacker === 'germany' && FRANCE_THEATRE.has(b.target)) row.franceBattles.push(`${seasonOf(turn).label} ${b.band}`);
    }
    row.sovietLostPeak = Math.max(row.sovietLostPeak, sovietLost(s));
    row.axisIndustry.push(industryOfSide(s, world.map, 'axis'));
    if (trace) printSeason(s);
  }
  const r = s.result!;
  row.winner = r.winner;
  row.reason = r.reason.split(':')[0];
  row.margin = r.axisIndustry - r.historicalAxisIndustry;
  row.turns = s.reports.length;
  row.sovietLost = sovietLost(s);
  row.moscow = regionSide(s, 'moscow') === 'axis';
  row.leningrad = regionSide(s, 'leningrad') === 'axis';
  row.balkansAxis = ['hungary', 'romania', 'bulgaria', 'yugoslavia', 'greece'].filter((x) => regionSide(s, x) === 'axis').length;
  row.egyptLost = regionSide(s, 'egypt') === 'axis';
  row.libyaLost = regionSide(s, 'libya') === 'allies';
  row.ukWill = s.nations.uk.will;
  if (trace) console.log(JSON.stringify(r));
  return row;
}

function printSeason(s: CampaignState): void {
  const r = s.reports[s.reports.length - 1];
  const will = Object.entries(r.will).filter(([, w]) => w !== null).map(([n, w]) => `${n} ${w}`).join(', ');
  console.log(`== ${r.label}  income ${Object.entries(r.income).map(([n, x]) => `${n} ${x}`).join(', ')}  will ${will}`);
  for (const e of r.events) console.log(`   ${e}`);
  for (const b of r.battles) {
    console.log(`   ${b.major ? 'MAJOR ' : ''}${b.attacker} ${b.from} -> ${b.target} (${b.defender}) ${b.attack} v ${b.defence}: ${b.band}`
      + `${b.captured.length ? `, takes ${b.captured.join(' + ')}` : ''}; losses ${b.attackerLosses}/${b.defenderLosses}${b.notes.length ? `; ${b.notes.join('; ')}` : ''}`);
  }
  if (r.rejected.length) console.log(`   (refused: ${r.rejected.slice(0, 4).join(' | ')}${r.rejected.length > 4 ? ' ...' : ''})`);
  if (process.argv.includes('--armies')) {
    const at = new Map<string, string[]>();
    for (const u of s.units) {
      if (u.kind !== 'infantry' && u.kind !== 'armour') continue;
      if (!s.nations[u.nation].major) continue;
      at.set(u.location, [...(at.get(u.location) ?? []), `${u.nation.slice(0, 3)}${u.kind === 'armour' ? 'A' : ''}${u.strength}`]);
    }
    console.log(`   armies: ${[...at].map(([r, us]) => `${r}[${us.join(' ')}]`).join(' ')}`);
  }
}

const pct = (k: number, n: number) => `${Math.round((100 * k) / n)}%`;
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const label = (t: number | null) => (t === null ? 'never' : seasonOf(t).label);

function histogram(rows: Row[], key: (r: Row) => number | null): string {
  const counts = new Map<string, number>();
  const order: string[] = [];
  for (let t = 1; t <= rules.campaign.turns; t++) order.push(label(t));
  order.push('never');
  for (const r of rows) counts.set(label(key(r)), (counts.get(label(key(r))) ?? 0) + 1);
  return order.filter((o) => counts.has(o)).map((o) => `${o} ${pct(counts.get(o)!, rows.length)}`).join(', ');
}

function firstBattles(rows: Row[]): string {
  const counts = new Map<string, number>();
  for (const r of rows) {
    const band = r.franceBattles[0]?.split(' ').pop() ?? 'none';
    counts.set(band, (counts.get(band) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${pct(v, rows.length)}`).join(', ');
}

function summary(rows: Row[]): string {
  const n = rows.length;
  const count = (f: (r: Row) => boolean) => rows.filter(f).length;
  const margins = rows.map((r) => r.margin).sort((a, b) => a - b);
  const q = (p: number) => margins[Math.min(n - 1, Math.floor(p * n))];
  const reasons = new Map<string, number>();
  for (const r of rows) reasons.set(`${r.winner}: ${r.reason}`, (reasons.get(`${r.winner}: ${r.reason}`) ?? 0) + 1);
  const curve = Array.from({ length: rules.campaign.turns }, (_, t) => Math.round(avg(rows.filter((r) => r.axisIndustry.length > t).map((r) => r.axisIndustry[t]))));
  const barb = rows.filter((r) => r.barbarossa !== null);
  return [
    `${n} AI-vs-AI campaigns (theatre battles: ${battles === 'table' ? 'outcome tables' : 'dice'})`,
    `Winner: Axis ${pct(count((r) => r.winner === 'axis'), n)}, Allies ${pct(count((r) => r.winner === 'allies'), n)}, draw ${pct(count((r) => r.winner === 'draw'), n)}`,
    `How: ${[...reasons].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${pct(v, n)}`).join('; ')}`,
    `Axis industry minus history at the end: median ${q(0.5)}, middle half ${q(0.25)} to ${q(0.75)}, range ${margins[0]} to ${margins[n - 1]}`,
    `Axis industry by season: ${curve.join(' ')}`,
    `France falls: ${histogram(rows, (r) => r.franceFalls)}`,
    `France holds out past summer 1940: ${pct(count((r) => r.franceFalls === null || r.franceFalls > 4), n)}; into 1941 (past autumn 1940): ${pct(count((r) => r.franceFalls === null || r.franceFalls > 5), n)}`,
    `Low Countries both taken: ${histogram(rows, (r) => r.lowCountries)}`,
    `German Major offensives in the west: average ${avg(rows.map((r) => r.franceBattles.length)).toFixed(1)} per campaign; first one ${firstBattles(rows)}`,
    `Italy joins the Axis: ${histogram(rows, (r) => r.italyJoins)}`,
    `USSR at war: ${histogram(rows, (r) => r.barbarossa)}`,
    `Soviet regions in Axis hands at the end (of ${SOVIET.length}), when at war: average ${avg(barb.map((r) => r.sovietLost)).toFixed(1)}, peak average ${avg(barb.map((r) => r.sovietLostPeak)).toFixed(1)}; `
      + `Leningrad falls ${pct(count((r) => r.leningrad), n)}, Moscow falls ${pct(count((r) => r.moscow), n)}`,
    `Balkan nations Axis-held at the end (of 5): average ${avg(rows.map((r) => r.balkansAxis)).toFixed(1)}`,
    `North Africa: Egypt lost ${pct(count((r) => r.egyptLost), n)}, Libya lost ${pct(count((r) => r.libyaLost), n)}`,
    `UK will at the end: average ${avg(rows.map((r) => r.ukWill ?? 0)).toFixed(1)}`,
    `Lifelines cut at least once (average seasons cut): ${lifelineDefs.map((d) => `${d.name} ${pct(count((r) => (r.cut[d.id] ?? 0) > 0), n)} (${avg(rows.map((r) => r.cut[d.id] ?? 0)).toFixed(1)})`).join(', ')}; `
      + `Germany out of oil at least one season ${pct(count((r) => r.germanyNoOil > 0), n)}`,
  ].join('\n');
}

const traceSeed = arg('trace');
if (traceSeed) {
  play(Number(traceSeed), true);
} else {
  const n = Number(arg('n') ?? 200);
  const first = Number(arg('seed') ?? 1);
  const rows = Array.from({ length: n }, (_, i) => play(first + i));
  console.log(summary(rows));
  const out = arg('json');
  if (out) writeFileSync(out, JSON.stringify(rows, null, 1));
}
