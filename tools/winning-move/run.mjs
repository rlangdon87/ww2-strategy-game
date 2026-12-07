#!/usr/bin/env node
// Runs the winning-move finder on simulated lost games, one game per worker (all cores).
//   node tools/winning-move/run.mjs <games> [scn=quick|campaign] [side=allied|german] [player=easy] [enemy=normal]
//     [combat=known|dice] [horizon=<n>|end] [maxJobs=<n>] [perTurn=<n>] [first=<seed>]  OUT=<file.json> saves results
import { build } from 'esbuild';
import { cpus, tmpdir } from 'node:os';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

const here = dirname(fileURLToPath(import.meta.url));
if (!isMainThread) {
  const h = await import(workerData.bundle);
  for (const job of workerData.jobs) parentPort.postMessage(h.study(job.game, job.opts));
  process.exit(0);
}
const [nArg, ...kv] = process.argv.slice(2);
const o = Object.fromEntries(kv.map((x) => x.split('=')));
const n = Number(nArg) || 1;
const first = Number(o.first ?? 1);
const opts = {};
if (o.horizon) opts.horizon = o.horizon === 'end' ? 'end' : Number(o.horizon);
if (o.maxJobs) opts.maxJobs = Number(o.maxJobs);
if (o.perTurn) opts.perTurn = Number(o.perTurn);
const jobs = Array.from({ length: n }, (_, i) => ({ game: { scn: o.scn ?? 'quick', side: o.side ?? 'allied', seed: first + i, player: o.player ?? 'easy', enemy: o.enemy ?? 'normal', combat: o.combat ?? 'known' }, opts }));
const dir = mkdtempSync(join(tmpdir(), 'wm-'));
const bundle = join(dir, 'harness.mjs');
await build({ entryPoints: [join(here, 'harness.ts')], bundle: true, format: 'esm', platform: 'node', outfile: bundle, logLevel: 'error' });
const W = Math.min(jobs.length, Number(process.env.JOBS) || cpus().length);
const slices = Array.from({ length: W }, () => []);
jobs.forEach((j, i) => slices[i % W].push(j));
const out = [];
const t0 = Date.now();
await Promise.all(slices.map((js) => new Promise((res, rej) => {
  const w = new Worker(fileURLToPath(import.meta.url), { workerData: { bundle, jobs: js } });
  w.on('message', (r) => {
    out.push(r);
    const m = r.result;
    console.log(`seed ${r.game.seed} ${r.game.side}: ${r.actual} -> ${m.verdict}: ${m.short} | ${m.text} | ${m.why} | ${m.studied.tries} replays, ${(r.ms / 1000).toFixed(1)} s`);
  });
  w.on('error', rej); w.on('exit', res);
})));
const v = (k) => out.filter((r) => r.result.verdict === k).length;
console.log(`\n${out.length} games: win ${v('win')}, better ${v('better')}, closer ${v('closer')}, none ${v('none')}. Median ${(out.map((r) => r.ms).sort((a, b) => a - b)[Math.floor(out.length / 2)] / 1000).toFixed(1)} s per study (one core). Wall ${((Date.now() - t0) / 1000).toFixed(0)} s.`);
if (process.env.OUT) writeFileSync(process.env.OUT, JSON.stringify(out, null, 1));
