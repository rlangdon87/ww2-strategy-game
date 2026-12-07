// v2 balance sims: plays many AI-vs-AI campaigns of the grand-strategy layer and prints how they went.
//
//   npx vite-node tools/v2/sims.ts                      200 campaigns with the data files as they are
//   npx vite-node tools/v2/sims.ts -- --n 500 --seed 1000
//   npx vite-node tools/v2/sims.ts -- --rules '{"combat":{"noise":0.6}}' --scenario '{"initiative":"axis"}'
//   npx vite-node tools/v2/sims.ts -- --trace 7          one campaign, season by season
//   npx vite-node tools/v2/sims.ts -- --json out.json    also save the per-campaign rows
//   npx vite-node tools/v2/sims.ts -- --battles dice     fight theatre Majors with the old dice instead of the tables
//   npx vite-node tools/v2/sims.ts -- --force plunder-or-harness=a   the computer always picks that card option
//   npx vite-node tools/v2/sims.ts -- --duel all --n 200  each card (or --duel crises): always option a against always b, same seeds
//   npx vite-node tools/v2/sims.ts -- --greedy both --n 300  a side changing history with every card against leaving them all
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
import { oilBombing, resourceAccess } from '../../src/v2/economy';
import { allCards, cardsOnOffer, crisisCards, economicCards, planCards } from '../../src/v2/cards';
import { initialState } from '../../src/v2/setup';
import { regionSide } from '../../src/v2/state';
import type { CampaignState, CardOptionId, Side, SideOrders } from '../../src/v2/types';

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
const MAJORS = ['germany', 'italy', 'ussr', 'uk', 'france'];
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
  /** Economic cards played: card id -> options picked, in order. */
  cards: Record<string, CardOptionId[]>;
  /** The side each card was played for, the first time. */
  cardSide: Record<string, string>;
  /** Britain ran out of gold before Lend-Lease began. */
  goldGone: boolean;
  /** First season Germany / Britain was at total war. */
  germanyTotal: number | null;
  ukTotal: number | null;
  /** First season each major power asked for terms (resolve at 0, or an armistice). */
  terms: Record<string, number>;
  /** Each major power's resolve at the end. */
  willEnd: Record<string, number | null>;
  /** Seasons Romania's oil was bombed, and the first. */
  bombed: number;
  firstBombed: number | null;
  /** First season each watched neutral was in the war, and on which side. */
  neutrals: Record<string, { turn: number; side: string }>;
  /** Stalin's trust (pips) the season Germany attacked, or at the end if it never did. */
  trustAtWar: number | null;
  /** Italy asked for terms and German troops took it over (else a neutral rump). */
  italyTakenOver?: boolean;
}

/** Neutrals the politics layer cares about: the four that lean, and the scripted joins. */
const NEUTRALS = ['greece', 'yugoslavia', 'spain', 'turkey', 'bulgaria', 'hungary', 'finland'];

/** Card options forced on the computer (both sides), e.g. --force plunder-or-harness=a. */
let forced: Record<string, CardOptionId> = Object.fromEntries((arg('force') ?? '').split(',').filter(Boolean).map((x) => x.split('=') as [string, CardOptionId]));
/** The greedy test's card policy for a side: always change history (the first card due), or never answer a card. */
let cardPolicy: Partial<Record<Side, 'greedy' | 'history'>> = {};
const ordersFor = (s: CampaignState, side: Side): SideOrders => {
  const o = planOrders(world, s, side);
  const policy = cardPolicy[side];
  if (policy === 'history') return { ...o, cards: {} };
  if (policy === 'greedy') {
    const due = cardsOnOffer(world, s).find((x) => x.side === side);
    return { ...o, cards: due ? { [due.card.id]: due.card.default === 'a' ? 'b' : 'a' } : {} };
  }
  if (!Object.keys(forced).length) return o;
  // A forced option takes the side's one card when it changes history; a forced default leaves the card alone.
  return { ...o, cards: planCards(world, s, side, allCards, forced) };
};

function play(seed: number, trace = false): Row {
  let s: CampaignState = initialState(world.map, scenario, rules, seed);
  const row: Row = {
    seed, winner: '', reason: '', margin: 0, turns: 0, franceFalls: null, italyJoins: null, barbarossa: null,
    sovietLost: 0, sovietLostPeak: 0, moscow: false, leningrad: false, lowCountries: null, franceBattles: [], balkansAxis: 0,
    egyptLost: false, libyaLost: false, ukWill: null, axisIndustry: [], cut: {}, germanyNoOil: 0, cards: {}, cardSide: {}, goldGone: false, germanyTotal: null, ukTotal: null, terms: {}, willEnd: {}, bombed: 0, firstBombed: null, neutrals: {}, trustAtWar: null,
  };
  const sovietLost = (st: CampaignState) => SOVIET.filter((r) => regionSide(st, r) === 'axis').length;
  for (let i = 0; i < rules.campaign.turns && !s.over; i++) {
    const turn = s.turn;
    for (const l of lifelines(s, world.map, rules, scenario)) if (l.state === 'cut') row.cut[l.id] = (row.cut[l.id] ?? 0) + 1;
    if (s.nations.germany.status === 'active' && !resourceAccess(s, world.map, scenario, 'germany').oil) row.germanyNoOil += 1;
    if (oilBombing(s, world.map, scenario, 'romania').bombed) { row.bombed += 1; row.firstBombed ??= turn; }
    if (row.barbarossa === null) row.trustAtWar = s.politics?.trust?.pips ?? null;
    s = runSeason(world, s, { axis: ordersFor(s, 'axis'), allies: ordersFor(s, 'allies'), neutral: planNeutralOrders(world, s) });
    for (const c of s.reports[s.reports.length - 1].cards ?? []) {
      (row.cards[c.card] ??= []).push(c.option);
      row.cardSide[c.card] ??= s.nations[c.nation].alignment;
    }
    const ll = s.economy?.lendLeaseTurn;
    if (ll !== undefined && s.turn < ll && (s.economy?.gold?.uk ?? 1) <= 0) row.goldGone = true;
    if (row.germanyTotal === null && s.nations.germany.mobilisation === 'total') row.germanyTotal = turn;
    if (row.ukTotal === null && s.nations.uk.mobilisation === 'total') row.ukTotal = turn;
    for (const id of MAJORS) {
      if (row.terms[id] !== undefined || s.nations[id].status !== 'surrendered') continue;
      row.terms[id] = turn;
      if (id === 'italy') row.italyTakenOver = s.regions.north_italy.controller === 'germany';
    }
    if (row.franceFalls === null && s.nations.france.status !== 'active') row.franceFalls = turn;
    for (const id of NEUTRALS) if (!row.neutrals[id] && s.nations[id]?.alignment !== 'neutral') row.neutrals[id] = { turn, side: s.nations[id].alignment };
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
  for (const id of MAJORS) row.willEnd[id] = s.nations[id].will;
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
      + `Germany out of oil at least one season ${pct(count((r) => r.germanyNoOil > 0), n)}; `
      + `Romanian oil bombed ${pct(count((r) => r.bombed > 0), n)} (${avg(rows.map((r) => r.bombed)).toFixed(1)} seasons; first: ${
        [...new Set(rows.map((r) => r.firstBombed).filter((t): t is number => t !== null))].sort((a, b) => a - b).map((t) => `${label(t)} ${pct(count((r) => r.firstBombed === t), n)}`).join(', ')})`,
    `Britain's imports stop before Lend-Lease (gold gone): ${pct(count((r) => r.goldGone), n)}; Germany at total war before 1942: ${pct(count((r) => r.germanyTotal !== null), n)}; `
      + `Britain at total war by autumn 1940: ${pct(count((r) => r.ukTotal !== null && r.ukTotal <= 5), n)}`,
    `Asks for terms (average resolve at the end, where still fighting): ${MAJORS.map((id) => {
      const left = rows.map((r) => r.willEnd[id]).filter((w): w is number => w !== null && w > 0);
      return `${id} ${pct(count((r) => r.terms[id] !== undefined), n)} (${avg(left).toFixed(1)})`;
    }).join(', ')}; Italy taken over by Germany ${count((r) => !!r.italyTakenOver)} of ${count((r) => r.terms.italy !== undefined)}`,
    `Neutrals in the war (Axis / Allies; by winter 1940, by spring 1941): ${NEUTRALS.map((id) => {
      const side = (x: string) => count((r) => r.neutrals[id]?.side === x);
      const by = (t: number) => count((r) => r.neutrals[id] !== undefined && r.neutrals[id].turn <= t);
      return `${id} ${pct(side('axis'), n)}/${pct(side('allies'), n)} (${pct(by(6), n)}, ${pct(by(7), n)})`;
    }).join(', ')}`,
    `Stalin's trust when Germany attacks (pips; never attacked: at the end): ${[3, 2, 1, 0].map((p) => `${p} ${pct(count((r) => r.trustAtWar === p), n)}`).join(', ')}`,
    `Economic cards (dealt; option a picked): ${economicCards.map((c) => {
      const dealt = rows.filter((r) => r.cards[c.id]?.length);
      const a = dealt.filter((r) => r.cards[c.id][0] === 'a').length;
      return `${c.name} ${pct(dealt.length, n)}; ${c.options.a.label} ${pct(a, dealt.length || 1)}`;
    }).join(' | ')}`,
    `Crisis cards (dealt; history changed): ${crisisCards.map((c) => {
      const dealt = rows.filter((r) => r.cards[c.id]?.length);
      const changed = dealt.filter((r) => r.cards[c.id].some((o) => o !== c.default)).length;
      return `${c.name} ${pct(dealt.length, n)}; ${pct(changed, dealt.length || 1)}`;
    }).join(' | ')}`,
  ].join('\n');
}

/**
 * Always option a against always option b for one card, on the same seeds. Scores the side that decides: its win rate
 * each way, and how often a beats b seed for seed (by the Axis industry margin, flipped for the Allies; ties split).
 */
function duel(cardId: string, n: number, first: number): string {
  const card = allCards.find((c) => c.id === cardId);
  if (!card) throw new Error(`no card ${cardId}`);
  const run = (option: CardOptionId) => {
    forced = { [cardId]: option };
    return Array.from({ length: n }, (_, i) => play(first + i));
  };
  const a = run('a');
  const b = run('b');
  forced = {};
  const side = [...a, ...b].find((r) => r.cardSide[cardId])?.cardSide[cardId] ?? 'neutral';
  const mine = (r: Row) => (side === 'allies' ? -r.margin : r.margin);
  const wins = (rows: Row[]) => rows.filter((r) => r.winner === side).length;
  let aBetter = 0;
  let dealt = 0;
  for (let i = 0; i < n; i++) {
    if (!a[i].cards[cardId] && !b[i].cards[cardId]) continue;
    dealt += 1;
    aBetter += mine(a[i]) > mine(b[i]) ? 1 : mine(a[i]) === mine(b[i]) ? 0.5 : 0;
  }
  const how = (rows: Row[]) => {
    const m = new Map<string, number>();
    for (const r of rows) m.set(`${r.winner} ${r.reason}`, (m.get(`${r.winner} ${r.reason}`) ?? 0) + 1);
    return [...m].sort((x, y) => y[1] - x[1]).slice(0, 4).map(([k, v]) => `${k} ${pct(v, n)}`).join(', ');
  };
  const median = (rows: Row[]) => [...rows.map((r) => r.margin)].sort((x, y) => x - y)[Math.floor(rows.length / 2)];
  return `${card.name} (${card.nation}, dealt in ${pct(dealt, n)}): always ${card.options.a.label} wins ${pct(wins(a), n)}, `
    + `always ${card.options.b.label} wins ${pct(wins(b), n)}; ${card.options.a.label} does better seed for seed in ${pct(aBetter, dealt || 1)}`
    + (process.argv.includes('--detail') ? `\n  a: ${how(a)}; median margin ${median(a)}\n  b: ${how(b)}; median margin ${median(b)}` : '');
}

/**
 * The greedy test (design target): a side that changes history with every card it can, against the same side leaving
 * every card to history, on the same seeds; the other side plays as usual. Greedy should not do better in more than
 * three seeds in four.
 */
function greedy(side: Side, n: number, first: number): string {
  const run = (policy: 'greedy' | 'history') => {
    cardPolicy = { [side]: policy };
    return Array.from({ length: n }, (_, i) => play(first + i));
  };
  const g = run('greedy');
  const h = run('history');
  cardPolicy = {};
  const mine = (r: Row) => (side === 'allies' ? -r.margin : r.margin);
  const wins = (rows: Row[]) => rows.filter((r) => r.winner === side).length;
  let better = 0;
  for (let i = 0; i < n; i++) better += mine(g[i]) > mine(h[i]) ? 1 : mine(g[i]) === mine(h[i]) ? 0.5 : 0;
  return `Greedy ${side} (changes history with every card) wins ${pct(wins(g), n)}, history ${pct(wins(h), n)}; greedy does better seed for seed in ${pct(better, n)}`;
}

const traceSeed = arg('trace');
const greedySide = arg('greedy');
const duelCard = arg('duel');
if (greedySide) {
  const n = Number(arg('n') ?? 200);
  const first = Number(arg('seed') ?? 1);
  for (const side of (greedySide === 'both' ? ['axis', 'allies'] : [greedySide]) as Side[]) console.log(greedy(side, n, first));
} else if (duelCard) {
  const n = Number(arg('n') ?? 200);
  const first = Number(arg('seed') ?? 1);
  const ids = duelCard === 'all' ? allCards.map((c) => c.id) : duelCard === 'crises' ? crisisCards.map((c) => c.id) : duelCard.split(',');
  for (const id of ids) console.log(duel(id, n, first));
} else if (traceSeed) {
  play(Number(traceSeed), true);
} else {
  const n = Number(arg('n') ?? 200);
  const first = Number(arg('seed') ?? 1);
  const rows = Array.from({ length: n }, (_, i) => play(first + i));
  console.log(summary(rows));
  const out = arg('json');
  if (out) writeFileSync(out, JSON.stringify(rows, null, 1));
}
