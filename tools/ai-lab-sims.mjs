#!/usr/bin/env node
// Compares the current computer opponent ("old", src/engine/ai.ts) with the lab one ("new", src/ai-lab/ai2.ts)
// in AI-vs-AI games on every processor core.
//
//   node tools/ai-lab-sims.mjs 10 quick                 all four pairings: old-old, new-old, old-new, new-new
//   node tools/ai-lab-sims.mjs 3 campaign hard new-new  one pairing (German-Allied), on Hard
//
// Options: JOBS=<copies> (default: number of cores), OUT=<file> to also save the report.
import { spawn } from 'node:child_process';
import { cpus, tmpdir } from 'node:os';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [n = '3', only = '', diff = 'normal', combos = 'old-old,new-old,old-new,new-new'] = process.argv.slice(2);
const jobs = Math.max(1, Number(process.env.JOBS) || cpus().length);

function vitest(env) {
  return new Promise((resolve, reject) => {
    const p = spawn('npx', ['vitest', 'run', 'tests/ai-lab.test.ts', '--reporter=dot'], { env: { ...process.env, ...env }, stdio: ['ignore', 'ignore', 'inherit'] });
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`vitest exited ${code}`))));
  });
}

let all = '';
for (const combo of combos.split(',')) {
  const [g, a] = combo.split('-');
  const t0 = Date.now();
  const dir = mkdtempSync(join(tmpdir(), 'ai-lab-'));
  const base = { LAB_N: n, ONLY: only, LAB_G: g, LAB_A: a, LAB_DIFF: diff, SIM_DIR: dir };
  await Promise.all(Array.from({ length: jobs }, (_, i) => vitest({ ...base, SIM_SHARD: `${i}/${jobs}` })));
  await vitest({ ...base, SIM_MERGE: '1' });
  const rep = readFileSync(join(dir, 'report.txt'), 'utf8') + `(${n} per plan pairing, ${Math.round((Date.now() - t0) / 1000)} s)\n\n`;
  process.stdout.write(rep);
  all += rep;
}
if (process.env.OUT) writeFileSync(process.env.OUT, all);
