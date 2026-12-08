#!/usr/bin/env node
// AI lane sims: computer-vs-computer games on every core, reporting the round 11 AI review's measures.
//
//   node tools/ai-sims/run.mjs <games per plan pairing> <config> [<config> ...]
//
// A config is comma-separated key=value pairs:
//   scn=quick|campaign  combat=known|dice  diff=easy|normal|hard  cmdG=rundstedt|guderian  cmdA=gamelin|georges
//   diffG=, diffA= (one side's level, over diff)
//   pushG=, pushA=careful|steady|allout (commander play: that side's default operations run by the staff at this push)
//   targetG=<place> (commander play: the German main operation drives for this place instead of the computer's pick)
//   pushKnobs=<push>.<knob>:<value>;... (commander play: what a push level changes, e.g. allout.oddsShift:-2)
//   opsG=plan-mapped|plan: Germany plays its plan's army operations by the staff (plan-mapped: as the game builds them;
//     plan: as written, hold holds and pin pins); resG=<army id, e.g. de-12a> holds that army as the reserve, and
//     resMode=carryOn|commit says what the commander answers at a crisis pause (report: pauses per game)
//   playerG=1, playerA=1: that side's computer plays as it does against a person (ai.ts VS_PLAYER: Easy Allies go easier)
//   cpG=, cpA=<n> extra command points a turn for that side, in place of its level's (Hard Germany gets 1, so cpG=0
//     compares the computer fairly with the staff; the staff gets none, cpG=1 gives it Hard's point)
//   allied=ai|static (static: the Allies hold a still line and hide reserves, like a careful person)  label=<name>
// Defaults: scn=quick, combat=known, diff=hard. Every German plan meets every Allied plan, n games each.
//   node tools/ai-sims/run.mjs 10 scn=quick scn=quick,combat=dice
//   tune=<knob>:<value>;<knob>:<value>   overrides AI_TUNING knobs for this config (A/B tests of the computer)
// Options: JOBS=<workers> (default: cores), OUT=<file.json> saves every game record.
// GitHub Actions (.github/workflows/ai-sims.yml): SHARD=<k>/<m> plays every m-th game from k and saves the records
// to OUT; MERGE_FROM=<folder> plays nothing and prints the report from every .json record file in the folder.
import { build } from 'esbuild';
import { cpus, tmpdir } from 'node:os';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

const here = dirname(fileURLToPath(import.meta.url));

if (!isMainThread) {
  const { bundle, jobs } = workerData;
  const h = await import(bundle);
  for (const job of jobs) parentPort.postMessage(h.play(job));
  process.exit(0);
}

const [nArg, ...cfgArgs] = process.argv.slice(2);
const n = Number(nArg);
if (!n || !cfgArgs.length) { console.error('usage: node tools/ai-sims/run.mjs <n> <config> [<config> ...]'); process.exit(2); }
const PLANS = { quick: { g: ['gq1', 'gq2'], a: ['aq1', 'aq2'] }, campaign: { g: ['g1', 'g2', 'g3'], a: ['a1', 'a2', 'a3'] } };
const configs = cfgArgs.map((c) => {
  const o = Object.fromEntries(c.split(',').map((kv) => kv.split('=')));
  return { scn: 'quick', combat: 'known', diff: 'hard', allied: 'ai', label: c, ...o };
});
const jobs = [];
for (const c of configs) {
  const plans = PLANS[c.scn];
  for (const g of c.g ? [c.g] : plans.g) for (const a of c.a ? [c.a] : plans.a) for (let seed = 1; seed <= n; seed++) jobs.push({ ...c, g, a, seed });
}
const [shardK, shardM] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const mine = jobs.filter((_, i) => i % shardM === shardK);
const t0 = Date.now();
const recs = [];
let workers = 0;
if (process.env.MERGE_FROM) {
  for (const f of readdirSync(process.env.MERGE_FROM).filter((x) => x.endsWith('.json'))) recs.push(...JSON.parse(readFileSync(join(process.env.MERGE_FROM, f), 'utf8')));
} else {
  const dir = mkdtempSync(join(tmpdir(), 'ai-sims-'));
  const bundle = join(dir, 'harness.mjs');
  await build({ entryPoints: [join(here, 'harness.ts')], bundle: true, format: 'esm', platform: 'node', outfile: bundle, logLevel: 'error' });
  workers = Math.min(mine.length, Math.max(1, Number(process.env.JOBS) || cpus().length));
  // Campaign games are slow: deal jobs round-robin so each worker gets a mix.
  const slices = Array.from({ length: workers }, () => []);
  mine.forEach((j, i) => slices[i % workers].push(j));
  await Promise.all(slices.map((js) => new Promise((resolve, reject) => {
    const wk = new Worker(fileURLToPath(import.meta.url), { workerData: { bundle, jobs: js } });
    wk.on('message', (r) => recs.push(r));
    wk.on('error', reject);
    wk.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`worker exited ${code}`))));
  })));
  if (process.env.OUT) writeFileSync(process.env.OUT, JSON.stringify(recs));
  if (shardM > 1) { console.log(`shard ${shardK}/${shardM}: ${mine.length} games in ${Math.round((Date.now() - t0) / 1000)} s`); process.exit(0); }
}

const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const pct = (k, t) => (t ? `${Math.round((100 * k) / t)}%` : '-');
const f1 = (x) => (Math.round(x * 10) / 10).toFixed(1);
const median = (xs) => { const s = xs.filter((x) => x !== undefined && x !== null).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : '-'; };
for (const c of configs) {
  const rs = recs.filter((r) => r.label === c.label);
  const N = rs.length;
  const sum = (f) => rs.reduce((t, r) => t + f(r), 0);
  const res = (k) => rs.filter((r) => r.result === k).length;
  const sd = Math.sqrt(avg(rs.map((r) => (r.score - avg(rs.map((x) => x.score))) ** 2)));
  const out = [];
  out.push(`== ${c.label}  (${N} games)`);
  out.push(`score ${f1(avg(rs.map((r) => r.score)))} (sd ${f1(sd)}, ±${f1(sd / Math.sqrt(N))})  German win ${pct(res('G'), N)}  draw ${pct(res('D'), N)}  Allied win ${pct(res('A'), N)}`);
  out.push(`Allied HQ in German reach after Allied T1: ${pct(sum((r) => r.hqReachT1), N)}   HQ destroyed by T4: ${pct(rs.filter((r) => r.hqLost.some((t) => t <= 4)).length, N)} (any time ${pct(rs.filter((r) => r.hqLost.length).length, N)})   Allied turns ending with an HQ in reach ${pct(sum((r) => r.hqReachTurns), sum((r) => r.alliedTurns))}   German HQs lost ${f1(sum((r) => (r.gHqLost ?? []).length) / N)}/game (in ${pct(rs.filter((r) => r.gHqLost?.length).length, N)} of games)`);
  for (const side of ['german', 'allied']) {
    const fl = sum((r) => r.recon[side].flown), fo = sum((r) => r.recon[side].found);
    out.push(`${side.padEnd(7)} attacks/game ${f1(sum((r) => r.attacks[side]) / N)} (soaks ${f1(sum((r) => r.soaks[side]) / N)}, probes ${f1(sum((r) => r.probes[side]) / N)})  steps lost ${f1(sum((r) => r.stepsLost[side]) / N)}  recon ${f1(fl / N)}/game found ${pct(fo, fl)}  pursuit ${sum((r) => r.pursuit[side].taken)}/${sum((r) => r.pursuit[side].offered)} offers  reserves met ${f1(sum((r) => r.reserves[side].joined) / N)}/game (main ${sum((r) => r.reserves[side].joinedMain)}, soak ${sum((r) => r.reserves[side].joinedSoak)})  front dist ${f1(avg(rs.map((r) => r.frontDist[side])))}  pocketed ${f1(sum((r) => r.pocketed[side]) / N)}  signature ${pct(rs.filter((r) => r.sig[side] !== undefined).length, N)}`);
  }
  out.push(`Allied hits on exposed panzers ${f1(sum((r) => r.exposedHits) / N)}/game; turns with a chance ${f1(sum((r) => r.exposedChances) / N)}/game, taken ${pct(sum((r) => r.exposedTaken), sum((r) => r.exposedChances))}`);
  out.push(`Germany lost fewer steps than the Allies: ${pct(rs.filter((r) => r.stepsLost.german < r.stepsLost.allied).length, N)}`);
  const pairs = [...new Set(rs.map((r) => `${r.g}/${r.a}`))].sort();
  if (pairs.length > 1) out.push(`by plans: ${pairs.map((k) => { const xs = rs.filter((r) => `${r.g}/${r.a}` === k).map((r) => r.score); return `${k} ${f1(avg(xs))}`; }).join('  ')}`);
  const takenLine = (names) => names.map((p) => `${p} T${median(rs.map((r) => r.taken?.[p]))} (${pct(rs.filter((r) => r.taken?.[p] !== undefined).length, N)})`).join('  ');
  if (c.targetG) out.push(`target (German main operation): ${takenLine([c.targetG])}`);
  if (c.scn === 'quick') out.push(`taken: ${takenLine(['Montcornet', 'Laon', 'Reims'])}`);
  if (c.scn === 'quick') out.push(`Sedan German after the Allied turn: ${[2, 3, 4].map((t) => `T${t} ${pct(rs.filter((r) => r.sedan?.[t]).length, rs.filter((r) => r.sedan?.[t] !== undefined).length)}`).join('  ')}; taken back by the Allies at least once in ${pct(rs.filter((r) => r.sedanLost).length, rs.filter((r) => r.taken?.Sedan !== undefined).length)} of games where Germany took it`);
  if (c.resG) out.push(`reserve ${c.resG} (${c.resMode ?? 'carryOn'}): crisis pauses ${f1(sum((r) => r.crises.river + r.crises.reserve) / N)}/game (river ${f1(sum((r) => r.crises.river) / N)}, hidden reserve ${f1(sum((r) => r.crises.reserve) / N)}) in ${pct(sum((r) => r.crises.river + r.crises.reserve), sum((r) => r.crises.turns))} of turns with a reserve; games with at least one ${pct(rs.filter((r) => r.crises.river + r.crises.reserve > 0).length, N)}`);
  if (c.scn === 'campaign') {
    out.push(`coast (first port) median T${median(rs.map((r) => r.coast))}, by T6 ${pct(rs.filter((r) => r.coast !== undefined && r.coast <= 6).length, N)}, ever ${pct(rs.filter((r) => r.coast !== undefined).length, N)}  Abbeville T${median(rs.map((r) => r.abbeville))} Boulogne T${median(rs.map((r) => r.boulogne))} Calais T${median(rs.map((r) => r.calais))} (${pct(rs.filter((r) => r.calais !== undefined).length, N)}) Dunkirk T${median(rs.map((r) => r.dunkirk))} (${pct(rs.filter((r) => r.dunkirk !== undefined).length, N)})`);
  }
  console.log(out.join('\n') + '\n');
}
console.log(`(${recs.length} games, ${workers || 'merged'} workers, ${Math.round((Date.now() - t0) / 1000)} s)`);
