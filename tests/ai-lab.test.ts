declare const process: { env: Record<string, string | undefined> };
// AI lab sims: plays the current computer opponent (src/engine/ai.ts, "old") against the lab one
// (src/ai-lab/ai2.ts, "new"), each side picked separately, on every plan pairing.
// Do not run by hand: `node tools/ai-lab-sims.mjs` starts one copy per core, then merges and prints a report.
//
// Env set by tools/ai-lab-sims.mjs: LAB_N (games per plan pairing), ONLY (quick|campaign), LAB_G / LAB_A (old|new),
// LAB_DIFF (normal|hard), SIM_DIR, and SIM_SHARD=<i>/<count> (play) or SIM_MERGE=1 (report).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'vitest';
import mapJson from '../src/data/france-1940-map.json';
import rulesJson from '../src/data/rules.json';
import campaignJson from '../src/data/france-1940.json';
import quickJson from '../src/data/sedan-1940.json';
import { type AiVersion, runAiTurnFor } from '../src/ai-lab';
import { LAB } from '../src/ai-lab/ai2';
import { endTurn, newGame, score } from '../src/engine/game';
import { hexKey } from '../src/engine/hex';
import type { MapData, Rules, Scenario, Side } from '../src/engine/types';
import { makeWorld } from '../src/engine/world';

interface Job { scn: 'quick' | 'campaign'; g: string; a: string; seed: number }
interface Rec extends Job {
  score: number;
  first: Record<string, number>; // turn Germany first held each place
  early: string[]; // tempo bonuses won
  attacks: Record<Side, number>;
  lost: Record<Side, number>;
  pocketed: number; // Allied units that surrendered in pockets
  sea?: number; // turn Germany first held a Channel port
}

const env = process.env;
// LAB_SET='{"germanFocusBonus":0}' tries other values for the lab AI's tuning knobs.
if (env.LAB_SET) Object.assign(LAB, JSON.parse(env.LAB_SET));
const N = Number(env.LAB_N ?? 0);
const verG = (env.LAB_G ?? 'old') as AiVersion, verA = (env.LAB_A ?? 'old') as AiVersion;
const diff = (env.LAB_DIFF ?? 'normal') as 'normal' | 'hard';
const scenarios = [['quick', quickJson], ['campaign', campaignJson]] as const;
const world = (sc: unknown) => makeWorld(rulesJson as unknown as Rules, sc as Scenario, mapJson as unknown as MapData);
const SEA = ['Abbeville', 'Boulogne', 'Calais', 'Dunkirk'];
const WATCH = ['Sedan', 'Montcornet', 'Abbeville', 'Brussels', 'Antwerp', 'Dunkirk', 'Paris'];

function jobs(): Job[] {
  const out: Job[] = [];
  for (const [scn, sc] of scenarios) {
    if (env.ONLY && env.ONLY !== scn) continue;
    const w = world(sc);
    for (const g of w.scenario.plans!.german) for (const a of w.scenario.plans!.allied)
      for (let seed = 1; seed <= N; seed++) out.push({ scn, g: g.id, a: a.id, seed });
  }
  return out;
}

function play(job: Job): Rec {
  const w = world(job.scn === 'quick' ? quickJson : campaignJson);
  const s = newGame(w, job.seed * 101, undefined, { german: job.g, allied: job.a });
  const first: Record<string, number> = {};
  const watch = w.scenario.places.filter((p) => WATCH.includes(p.name) || SEA.includes(p.name));
  let guard = 0;
  while (!s.gameOver && guard++ < 200) {
    const side = s.side, turn = s.turn;
    runAiTurnFor(side === 'german' ? verG : verA, w, s, diff);
    if (side === 'german') for (const p of watch) if (first[p.name] === undefined && s.owners[hexKey(p.hex!)] === 'german') first[p.name] = turn;
  }
  if (!s.gameOver) endTurn(w, s);
  const attacks = { german: 0, allied: 0 };
  for (const l of s.log) if (/ Roll: \d/.test(l.text) && !l.text.startsWith('Probe')) attacks[l.side]++;
  const seaTurns = SEA.map((n) => first[n]).filter((t) => t !== undefined);
  return {
    ...job, score: score(w, s).total, first, early: [...(s.early ?? [])], attacks,
    lost: { german: s.stepsLost.german, allied: s.stepsLost.allied }, pocketed: s.pocketed?.allied ?? 0,
    sea: seaTurns.length ? Math.min(...seaTurns) : undefined,
  };
}

const med = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : NaN; };
const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
const pct = (n: number, d: number) => `${Math.round((100 * n) / Math.max(1, d))}%`;

function report(recs: Rec[]): string[] {
  const out: string[] = [`German AI: ${verG}, Allied AI: ${verA}, difficulty ${diff}${env.LAB_SET ? `, knobs ${env.LAB_SET}` : ''}`];
  for (const [scn, sc] of scenarios) {
    const mine = recs.filter((r) => r.scn === scn);
    if (!mine.length) continue;
    const w = world(sc);
    const S = w.scenario.scoring;
    const n = mine.length;
    const gw = mine.filter((r) => r.score >= S.germanVictoryAt).length, aw = mine.filter((r) => r.score <= S.alliedVictoryAt).length;
    out.push(`== ${scn}: ${n} games. German wins ${pct(gw, n)}, draws ${pct(n - gw - aw, n)}, Allied wins ${pct(aw, n)}; score avg ${avg(mine.map((r) => r.score)).toFixed(1)}, median ${med(mine.map((r) => r.score))}`);
    for (const g of w.scenario.plans!.german) for (const a of w.scenario.plans!.allied) {
      const c = mine.filter((r) => r.g === g.id && r.a === a.id).sort((x, y) => x.seed - y.seed);
      if (c.length) out.push(`  ${g.id} vs ${a.id}: avg ${avg(c.map((r) => r.score)).toFixed(1)}  [${c.map((r) => r.score).join(' ')}]`);
    }
    for (const p of WATCH) {
      if (!w.scenario.places.some((x) => x.name === p)) continue;
      const t = mine.map((r) => r.first[p]).filter((x) => x !== undefined);
      const place = w.scenario.places.find((x) => x.name === p)!;
      const tempo = place.early ? `, tempo bonus (by ${place.early.by}) ${mine.filter((r) => r.early.includes(p)).length}/${n}` : '';
      out.push(`  ${p}: taken ${t.length}/${n}, median turn ${med(t)}${tempo}`);
    }
    for (const g of w.scenario.plans!.german) {
      const c = mine.filter((r) => r.g === g.id);
      const t = c.map((r) => r.first.Sedan).filter((x) => x !== undefined);
      out.push(`  plan ${g.id}: Sedan median turn ${med(t)} (${t.length}/${c.length})`);
    }
    if (scn === 'campaign') {
      const s = mine.map((r) => r.sea).filter((x): x is number => x !== undefined);
      out.push(`  Channel coast reached ${s.length}/${n}, median turn ${med(s)}`);
    }
    out.push(`  attacks per game: German ${avg(mine.map((r) => r.attacks.german)).toFixed(1)}, Allied ${avg(mine.map((r) => r.attacks.allied)).toFixed(1)}; steps lost: German ${avg(mine.map((r) => r.lost.german)).toFixed(1)}, Allied ${avg(mine.map((r) => r.lost.allied)).toFixed(1)}; Allied units pocketed ${avg(mine.map((r) => r.pocketed)).toFixed(1)}`);
  }
  return out;
}

it.skipIf(!env.SIM_DIR || !env.SIM_SHARD)('ai lab shard', () => {
  const [i, count] = env.SIM_SHARD!.split('/').map(Number);
  mkdirSync(env.SIM_DIR!, { recursive: true });
  const recs = jobs().filter((_, k) => k % count === i).map(play);
  writeFileSync(join(env.SIM_DIR!, `shard-${i}.json`), JSON.stringify(recs));
}, 7200000);

it.skipIf(!env.SIM_DIR || !env.SIM_MERGE)('ai lab report', () => {
  const recs: Rec[] = readdirSync(env.SIM_DIR!).filter((f) => f.startsWith('shard-'))
    .flatMap((f) => JSON.parse(readFileSync(join(env.SIM_DIR!, f), 'utf8')) as Rec[]);
  writeFileSync(join(env.SIM_DIR!, 'report.txt'), report(recs).join('\n') + '\n');
}, 600000);
