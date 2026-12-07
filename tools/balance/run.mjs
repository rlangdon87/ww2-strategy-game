#!/usr/bin/env node
// Balance analyst's batch runner: plays thousands of instrumented AI-vs-AI games on every core.
//
//   node tools/balance/run.mjs tools/balance/specs/baseline.json            plays every config in the spec
//   node tools/balance/run.mjs '[{"name":"x","scn":"quick","n":20}]'         an inline spec
//
// Output: one JSON line per game in OUT (default balance-out/<spec name>.jsonl), read by tools/balance/report.mjs.
// Options: JOBS=<workers> (default: cores), SHARD=<k>/<m> plays only every m-th game from k (for CI machines),
// ONLY=<config name,...> plays only those configs.
// The engine is bundled with esbuild and three functions are wrapped in memory to report every roll, order and card;
// nothing in src/ changes.
import { build } from 'esbuild';
import { Worker } from 'node:worker_threads';
import { cpus, tmpdir } from 'node:os';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const arg = process.argv[2];
if (!arg) { console.error('usage: node tools/balance/run.mjs <spec.json | inline JSON>'); process.exit(2); }
const inline = arg.trim().startsWith('[');
let configs = JSON.parse(inline ? arg : readFileSync(arg, 'utf8'));
if (process.env.ONLY) { const only = process.env.ONLY.split(','); configs = configs.filter((c) => only.includes(c.name)); }
const out = process.env.OUT || join('balance-out', `${inline ? 'inline' : basename(arg, '.json')}.jsonl`);
mkdirSync(dirname(out), { recursive: true });

// Wrap three engine functions so the harness hears about every roll, order and card.
const WRAP = {
  'combat.ts': `\n;{ const __o = resolveCombat; resolveCombat = function (world, state, attackers, defender, style0) {
    const before = { d: defender.steps, a: attackers.map((u) => u.steps) };
    const out = __o(world, state, attackers, defender, style0);
    globalThis.__BAL?.combat?.(world, state, attackers, defender, before, out);
    return out; }; }\n`,
  'initiatives.ts': `\n;{ const __o = playInitiative; playInitiative = function (world, state, id, target) {
    const tu = target ? unitAt(state, target) : undefined; const before = tu?.steps;
    const res = __o(world, state, id, target);
    globalThis.__BAL?.order?.(world, state, id, tu, before, res);
    return res; }; }\n`,
};
// What-if switches for rules that live in code, read from globalThis.__WHATIF (set per game from a config's
// "whatif" object). Each edit must match exactly once, so a refactor in src/ fails loudly instead of silently.
const W = 'globalThis.__WHATIF';
const AIM = [
  ['!(aim.includes(p.name) && state.turn <= 6)) continue;', `!(aim.includes(p.name) && state.turn <= (${W}?.aimTurns ?? 6))) continue;`],
  ['(aim.includes(p.name) && state.turn <= 6 ? 3 : 1)', `(aim.includes(p.name) && state.turn <= (${W}?.aimTurns ?? 6) ? 3 : 1)`],
  ['const next = state.turn <= 6 ? aim.find(', `const next = state.turn <= (${W}?.aimTurns ?? 6) ? aim.find(`],
];
const EDITS = {
  'tactics.ts': [[
    "if ((u.wear ?? 0) >= tr(world).wearLimit && before < tr(world).wearLimit) out.push(`${u.name} is worn out`);",
    "if ((u.wear ?? 0) >= tr(world).wearLimit && before < tr(world).wearLimit) out.push(`${u.name} is worn out`);\n" +
    `    if (${W}?.refitStep && !u.hexesMoved && !u.hasAttacked && u.inSupply && u.steps < world.rules.unitTypes[u.type].maxSteps && !liveUnits(state).some((e) => e.side !== side && areAdjacent(e.hex, u.hex))) { u.steps++; out.push(u.name + ' takes in replacements'); }`,
  ]],
  'ai.ts': AIM,
  'ai2.ts': AIM,
  'movement.ts': [[
    'if (key !== startKey && zone.has(key)) continue;',
    `if (key !== startKey && zone.has(key) && !(${W}?.exploitIgnoresZoc && state.phase === 'exploit' && world.rules.unitTypes[unit.type].exploits)) continue;`,
  ]],
  'supply.ts': [[
    'if (zone.has(hexKey([col, row])) && !occupant) return false;',
    `if (!${W}?.supplyThroughZoc && zone.has(hexKey([col, row])) && !occupant) return false;`,
  ], [
    'd + (enemyGround ? 2 : 1);',
    `d + (enemyGround && !${W}?.supplyCrawl1 ? 2 : 1);`,
  ]],
  'combat.ts': [[
    'if (defender.onMap && !retreat(world, state, defender, attackers)) {',
    `if (defender.onMap && !retreat(world, state, defender, attackers) && !(${W}?.noRoomNoExtra && result !== 'DR')) {`,
  ], [
    "if (defender.onMap && hasEffect(state, 'shaken', defender.id) && (result === 'DR' || result === 'DLR' || result === 'DB')) {",
    `if (!${W}?.noRout && defender.onMap && hasEffect(state, 'shaken', defender.id) && (result === 'DR' || result === 'DLR' || result === 'DB')) {`,
  ]],
};
const wrapPlugin = {
  name: 'balance-wrap',
  setup(b) {
    b.onLoad({ filter: /src[\\/](engine[\\/](combat|initiatives|movement|supply|ai|tactics)|ai-lab[\\/]ai2)\.ts$/ }, (args) => {
      let src = readFileSync(args.path, 'utf8');
      const key = basename(args.path);
      for (const [find, repl] of EDITS[key] ?? []) {
        const n = src.split(find).length - 1;
        if (n !== 1) throw new Error(`balance-wrap: expected one match in ${key}, found ${n}: ${find}`);
        src = src.replace(find, repl);
      }
      if (WRAP[key]) {
        const fn = key === 'combat.ts' ? 'resolveCombat' : 'playInitiative';
        if (!new RegExp(`export function ${fn}\\(`).test(src)) throw new Error(`balance-wrap: ${fn} not found in ${key}`);
        src += WRAP[key];
      }
      return { contents: src, loader: 'ts' };
    });
  },
};

const tmp = mkdtempSync(join(tmpdir(), 'balance-'));
const bundle = join(tmp, 'harness.mjs');
await build({
  entryPoints: [join(here, 'harness.ts')], bundle: true, format: 'esm', platform: 'node', outfile: bundle,
  plugins: [wrapPlugin], logLevel: 'error', define: { __BUILD__: '"balance"' },
});
const workerFile = join(tmp, 'worker.mjs');
writeFileSync(workerFile, `import { parentPort } from 'node:worker_threads';
import { play } from ${JSON.stringify(bundle)};
parentPort.on('message', (job) => { if (!job) process.exit(0); let rec; try { rec = play(job); } catch (e) { rec = { error: String(e && e.stack || e), job: { ...job, cfg: job.cfg.name } }; } parentPort.postMessage(rec); });
`);
const { jobsFor } = await import(bundle);

let jobs = configs.flatMap((c) => jobsFor(c));
const [k, m] = (process.env.SHARD ?? '0/1').split('/').map(Number);
jobs = jobs.filter((_, i) => i % m === k);
// Longest first: campaign games take ~10x a quick game, so start them early.
jobs.sort((a, b) => (b.cfg.scn === 'campaign') - (a.cfg.scn === 'campaign'));
const nWorkers = Math.min(jobs.length, Math.max(1, Number(process.env.JOBS) || cpus().length));
const t0 = Date.now();
let next = 0, done = 0, errors = 0;
if (!process.env.APPEND && existsSync(out)) writeFileSync(out, '');
console.error(`${jobs.length} games, ${nWorkers} workers -> ${out}`);
// One worker per core, fed one game at a time. A game that runs past GAME_TIMEOUT seconds (default 300) is
// recorded as an error and its worker replaced, so one stuck game can't hold up a whole batch.
const limit = (Number(process.env.GAME_TIMEOUT) || 300) * 1000;
await Promise.all(Array.from({ length: nWorkers }, () => new Promise((res) => {
  let w, timer, current;
  const start = () => {
    w = new Worker(workerFile);
    w.on('message', (rec) => {
      clearTimeout(timer);
      done++;
      if (rec.error) { errors++; if (errors <= 3) console.error(rec.error, JSON.stringify(rec.job)); }
      else appendFileSync(out, JSON.stringify(rec) + '\n');
      if (done % 200 === 0 || done === jobs.length) console.error(`  ${done}/${jobs.length} (${Math.round((Date.now() - t0) / 1000)} s)`);
      feed();
    });
    w.on('error', (e) => { console.error(e); clearTimeout(timer); res(); });
  };
  const feed = () => {
    if (next >= jobs.length) { w.postMessage(null); w.on('exit', res); return; }
    current = jobs[next++];
    timer = setTimeout(() => {
      done++; errors++;
      console.error(`timeout after ${limit / 1000} s: ${JSON.stringify({ ...current, cfg: current.cfg.name })}`);
      w.removeAllListeners(); w.terminate().then(() => { start(); feed(); });
    }, limit);
    w.postMessage(current);
  };
  start();
  feed();
})));
console.error(`done: ${done - errors} games, ${errors} errors, ${Math.round((Date.now() - t0) / 1000)} s`);
