declare const process: { env: Record<string, string | undefined> };
// Parallel versions of the matchup sims (tests/matchups.test.ts) and the dated-goal audit (tests/audit.test.ts).
// Do not run this file by hand: `node tools/sims.mjs` starts one copy per processor core, each copy plays its share
// of the games and writes them to a folder, then one last copy reads the folder and prints the same report as the
// sequential tests. The games are the same (same plans, same seeds), so results match the sequential runs.
//
// Env set by tools/sims.mjs: SIM_KIND=matchups|audit, SIM_N=<games per pairing>, ONLY, G,
// SIM_DIR=<results folder>, and either SIM_SHARD=<i>/<count> (play) or SIM_MERGE=1 (report).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'vitest';
import mapJson from '../src/data/france-1940-map.json';
import rulesJson from '../src/data/rules.json';
import campaignJson from '../src/data/france-1940.json';
import quickJson from '../src/data/sedan-1940.json';
import { playOut, runAiTurn } from '../src/engine/ai';
import { combatObservers } from '../src/engine/combat';
import { newGame, score, scoringFor } from '../src/engine/game';
import { distance, hexKey } from '../src/engine/hex';
import type { CombatMode, GameState, MapData, Rules, Scenario } from '../src/engine/types';
import { makeWorld } from '../src/engine/world';

type Kind = 'matchups' | 'audit';
interface Job { scn: 'quick' | 'campaign'; g: string; a: string; seed: number }
interface Rec extends Job {
  score?: number;
  dunkirk?: number; // matchups: the German turn Dunkirk was first held at its end (round 11d)
  goals?: Record<string, boolean>; // matchups: each plan goal, met or not
  first?: Record<string, number>;
  early?: string[];
  objectives?: { k: string; won: boolean }[];
  cards?: { id: string; turn: number }[];
  wheel?: { turn: number; near: number; ports: string[] }; // audit: Wheel north chosen on turn; closest panzer to Calais 2 turns on; ports taken by the end
  fc?: number[]; // forecasts: [attacks, came true, hidden reserve possible, reserve joined, joined while hidden]
}

const env = process.env;
const kind = (env.SIM_KIND ?? 'matchups') as Kind;
const N = Number(env.SIM_N ?? 0);
const scenarios = [['quick', quickJson], ['campaign', campaignJson]] as const;
const world = (sc: unknown) => makeWorld(rulesJson as unknown as Rules, sc as Scenario, mapJson as unknown as MapData);
// Seeds as in the sequential tests, so the games are identical.
const seedBase = kind === 'audit' ? 977 : 101;

function jobs(): Job[] {
  const out: Job[] = [];
  for (const [scn, sc] of scenarios) {
    if (env.ONLY && env.ONLY !== scn) continue;
    const w = world(sc);
    for (const g of w.scenario.plans!.german.filter((p) => kind === 'audit' || !env.G || p.id === env.G))
      for (const a of w.scenario.plans!.allied)
        for (let seed = 1; seed <= N; seed++) out.push({ scn, g: g.id, a: a.id, seed });
  }
  return out;
}

// Round 11d: WHATIF=<id,id> plays every game with those what-ifs; CMD=german:guderian,allied:georges with those commanders.
function options() {
  const whatIfs = env.WHATIF ? env.WHATIF.split(',') : undefined;
  const commanders = env.CMD ? Object.fromEntries(env.CMD.split(',').map((x) => x.split(':'))) : undefined;
  const combat = env.COMBAT as CombatMode | undefined;
  return whatIfs || commanders || combat ? { whatIfs, commanders, ...(combat ? { combat } : {}) } : undefined;
}
// COMBAT=known plays every game with known results and hidden reserves; the report then uses scoring.known marks.
const marks = (w: ReturnType<typeof world>) => scoringFor(w, { options: { combat: env.COMBAT as CombatMode } } as GameState);
const showForecasts = !!(env.COMBAT || env.FORECAST);
let fc = [0, 0, 0, 0, 0];
combatObservers.push((o) => {
  fc[0]++;
  if (o.forecast === o.actual) fc[1]++;
  if (o.seen.known?.reserve === 'maybe') fc[2]++;
  if (o.outcome.reserve?.joined) { fc[3]++; if (o.outcome.reserve.hidden) fc[4]++; }
});

function play(job: Job): Rec {
  fc = [0, 0, 0, 0, 0];
  const r = play0(job);
  return showForecasts ? { ...r, fc } : r;
}

function play0(job: Job): Rec {
  const w = world(job.scn === 'quick' ? quickJson : campaignJson);
  const s = newGame(w, job.seed * seedBase, undefined, { german: job.g, allied: job.a }, options());
  if (kind === 'matchups') {
    // Same as playOut (Normal), watching Dunkirk on the way.
    const dk = w.scenario.places.find((x) => x.name === 'Dunkirk');
    let dunkirk: number | undefined, guard = 0;
    while (!s.gameOver && guard++ < 198) {
      const side = s.side, turn = s.turn;
      runAiTurn(w, s);
      if (dk && side === 'german' && dunkirk === undefined && s.owners[hexKey(dk.hex!)] === 'german') dunkirk = turn;
    }
    if (!s.gameOver) playOut(w, s, 'normal', 0);
    const goals = Object.fromEntries((s.objectives ?? []).filter((o) => o.source.startsWith('plan:')).map((o) => [o.label, o.done === 'won']));
    return { ...job, score: score(w, s).total, dunkirk, goals };
  }
  const first: Record<string, number> = {};
  const early = w.scenario.places.filter((x) => x.early);
  // The Channel coast: the first German turn that ends holding any of these ports (campaign only).
  const coast = w.scenario.places.filter((x) => COAST.includes(x.name));
  let guard = 0;
  let near: number | undefined;
  const calais = w.scenario.places.find((x) => x.name === 'Calais');
  while (!s.gameOver && guard++ < 200) {
    const side = s.side, turn = s.turn;
    runAiTurn(w, s, 'hard');
    const wc = s.cardChoices?.find((c) => c.id === 'wheel' && c.option === 0);
    if (calais && wc && near === undefined && side === 'german' && turn >= wc.turn + 2) {
      near = Math.min(99, ...s.units.filter((u) => u.side === 'german' && u.onMap && w.rules.unitTypes[u.type].armour).map((u) => distance(u.hex, calais.hex!)));
    }
    if (side === 'german') for (const p of early) if (first[p.name] === undefined && s.owners[hexKey(p.hex!)] === 'german') first[p.name] = turn;
    if (side === 'german' && first.coast === undefined && coast.some((p) => s.owners[hexKey(p.hex!)] === 'german')) first.coast = turn;
  }
  return {
    ...job,
    first,
    early: early.filter((p) => s.early?.includes(p.name)).map((p) => p.name),
    objectives: (s.objectives ?? []).map((o) => ({
      k: `${o.source.replace('plan:', '')} ${o.side === 'german' ? (o.source.startsWith('plan') ? job.g : '') : (o.source.startsWith('plan') ? job.a : '')} "${o.label}" (due ${o.atEndOfTurn})`,
      won: o.done === 'won',
    })),
    cards: (s.cardChoices ?? []).map((c) => ({ id: c.id, turn: c.turn })),
    ...(wheelOn(s) ? { wheel: { turn: wheelOn(s)!.turn, near: near ?? 99, ports: ['Boulogne', 'Calais', 'Dunkirk'].filter((n) => { const p = w.scenario.places.find((x) => x.name === n); return p && s.captured?.[hexKey(p.hex!)] !== undefined; }) } } : {}),
  };
}

const COAST = ['Abbeville', 'Boulogne', 'Calais', 'Dunkirk'];
const wheelOn = (s: GameState) => s.cardChoices?.find((c) => c.id === 'wheel' && c.option === 0);

function reportMatchups(recs: Rec[]): string[] {
  const out: string[] = [];
  for (const [scn, sc] of scenarios) {
    const mine = recs.filter((r) => r.scn === scn);
    if (!mine.length) continue;
    const w = world(sc);
    const all: number[] = [];
    for (const g of w.scenario.plans!.german) for (const a of w.scenario.plans!.allied) {
      const scores = mine.filter((r) => r.g === g.id && r.a === a.id).sort((x, y) => x.seed - y.seed).map((r) => r.score!);
      if (!scores.length) continue;
      all.push(...scores);
      const avg = scores.reduce((x, y) => x + y, 0) / scores.length;
      out.push(`${scn} ${g.id} vs ${a.id}: avg ${avg.toFixed(1)}  [${scores.join(' ')}]`);
    }
    all.sort((x, y) => x - y);
    out.push(`${scn} all: ${all.join(' ')}`);
    const n = all.length, avg = all.reduce((x, y) => x + y, 0) / Math.max(1, n);
    const scoring = marks(w);
    const gw = all.filter((x) => x >= scoring.germanVictoryAt).length, aw = all.filter((x) => x <= scoring.alliedVictoryAt).length;
    out.push(`${scn} avg ${avg.toFixed(1)}; German ${gw}, draw ${n - gw - aw}, Allied ${aw} (at +${scoring.germanVictoryAt} / ${scoring.alliedVictoryAt < 0 ? '' : '+'}${scoring.alliedVictoryAt})`);
    if (showForecasts) out.push(forecastLine(scn, mine));
    for (const side of ['german', 'allied'] as const) for (const p of w.scenario.plans![side]) {
      const games = mine.filter((r) => (side === 'german' ? r.g : r.a) === p.id);
      if (!games.length) continue;
      const pavg = games.reduce((x, r) => x + r.score!, 0) / games.length;
      const met = games.filter((r) => r.goals?.[p.objective.label]).length;
      const dk = games.filter((r) => r.dunkirk !== undefined).map((r) => r.dunkirk!);
      out.push(`${scn} ${p.id} (${p.name}): avg ${pavg.toFixed(1)} over ${games.length}; goal "${p.objective.label}" met ${met}/${games.length}${scn === 'campaign' ? `; Dunkirk taken ${dk.length}/${games.length}${dk.length ? ` (turns ${dk.sort((x, y) => x - y).join(',')})` : ''}` : ''}`);
    }
  }
  return out;
}

function forecastLine(scn: string, mine: Rec[]): string {
  const t = [0, 0, 0, 0, 0];
  for (const r of mine) r.fc?.forEach((x, i) => { t[i] += x; });
  const pct = (a: number, b: number) => `${b ? Math.round((a / b) * 1000) / 10 : 0}%`;
  return `${scn} forecasts (${env.COMBAT ?? 'dice'}): ${t[0]} attacks, came true ${t[1]} (${pct(t[1], t[0])}); hidden reserve possible ${t[2]}; reserves joined ${t[3]} (${t[4]} hidden), ${(t[3] / Math.max(1, mine.length)).toFixed(1)} per game`;
}

function reportAudit(recs: Rec[]): string[] {
  const out: string[] = [];
  for (const [scn, sc] of scenarios) {
    const w = world(sc);
    const gi = (id: string) => w.scenario.plans!.german.findIndex((p) => p.id === id);
    const ai = (id: string) => w.scenario.plans!.allied.findIndex((p) => p.id === id);
    // Same game order as the sequential audit, so lists come out in the same order.
    const mine = recs.filter((r) => r.scn === scn).sort((x, y) => gi(x.g) - gi(y.g) || ai(x.a) - ai(y.a) || x.seed - y.seed);
    if (!mine.length) continue;
    const games = mine.length;
    out.push(`== ${scn}: ${games} games`);
    for (const p of w.scenario.places.filter((x) => x.early)) {
      const f = mine.map((r) => r.first![p.name]).filter((t) => t !== undefined).sort((x, y) => x - y);
      const inTime = mine.filter((r) => r.early!.includes(p.name)).length;
      const late = f.filter((t) => t <= p.early!.by + 1).length;
      out.push(`tempo ${p.name} by ${p.early!.by}: in time ${inTime}/${games}; by turn ${p.early!.by + 1} ${late}/${games}; taken at all ${f.length}; earliest ${f[0] ?? '-'}, median ${f[Math.floor(f.length / 2)] ?? '-'}`);
    }
    const c = mine.map((r) => r.first!.coast).filter((t) => t !== undefined).sort((x, y) => x - y);
    if (scn === 'campaign') {
      const by = (n: number) => c.filter((t) => t <= n).length;
      out.push(`coast (any of ${COAST.join(', ')}): by turn 4 ${by(4)}/${games}; by 6 ${by(6)}/${games}; by 8 ${by(8)}/${games}; ever ${c.length}; median ${c[Math.floor(c.length / 2)] ?? '-'}`);
    }
    const objs: Record<string, { met: number; games: number }> = {};
    for (const r of mine) for (const o of r.objectives!) {
      const x = (objs[o.k] ??= { met: 0, games: 0 });
      x.games++; if (o.won) x.met++;
    }
    for (const [k, x] of Object.entries(objs)) out.push(`objective ${k}: met ${x.met}/${x.games}`);
    const wh = mine.filter((r) => r.wheel);
    if (wh.length) {
      const n = (p: string) => wh.filter((r) => r.wheel!.ports.includes(p)).length;
      out.push(`wheel north chosen ${wh.length}/${games}: closest panzer to Calais 2 turns later ${wh.map((r) => r.wheel!.near).sort((a, b) => a - b).join(',')} hexes; taken by the end: Boulogne ${n('Boulogne')}, Calais ${n('Calais')}, Dunkirk ${n('Dunkirk')}`);
    }
    for (const c of w.scenario.cards ?? []) {
      const t = mine.flatMap((r) => r.cards!.filter((x) => x.id === c.id).map((x) => x.turn)).sort((x, y) => x - y);
      out.push(`card ${c.id} window ${c.window.join('-')} (${c.date}): fired ${t.length}/${games}, turns ${[...new Set(t)].join(',')}`);
    }
  }
  return out;
}

it.skipIf(!env.SIM_DIR || !env.SIM_SHARD)('sim shard', () => {
  const [i, count] = env.SIM_SHARD!.split('/').map(Number);
  mkdirSync(env.SIM_DIR!, { recursive: true });
  const recs = jobs().filter((_, n) => n % count === i).map(play);
  writeFileSync(join(env.SIM_DIR!, `shard-${i}.json`), JSON.stringify(recs));
}, 7200000);

it.skipIf(!env.SIM_DIR || !env.SIM_MERGE)('sim report', () => {
  const recs: Rec[] = readdirSync(env.SIM_DIR!).filter((f) => f.startsWith('shard-'))
    .flatMap((f) => JSON.parse(readFileSync(join(env.SIM_DIR!, f), 'utf8')) as Rec[]);
  const lines = kind === 'audit' ? reportAudit(recs) : reportMatchups(recs);
  writeFileSync(join(env.SIM_DIR!, 'report.txt'), lines.join('\n') + '\n');
}, 600000);
