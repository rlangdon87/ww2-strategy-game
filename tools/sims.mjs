#!/usr/bin/env node
// Runs the AI-vs-AI sims on every processor core and prints the same report as the sequential tests.
//
//   node tools/sims.mjs matchups 10 quick        same as MATCH=10 ONLY=quick npx vitest run tests/matchups.test.ts
//   node tools/sims.mjs matchups 3 campaign g2   same as MATCH=3 ONLY=campaign G=g2 ...
//   node tools/sims.mjs audit 2 campaign         same as AUDIT=2 ONLY=campaign npx vitest run tests/audit.test.ts
//
// Options: JOBS=<copies> (default: number of cores), OUT=<file> to also save the report.
// COMBAT=known plays known results and hidden reserves (win marks from scoring.known) and adds a forecast line
// (how often the attacker's forecast came true, reserves that joined); FORECAST=1 adds that line to dice games.
// On GitHub Actions, SHARD=<k>/<m> plays only part k of m and leaves the shard files in SIM_DIR for a later merge;
// MERGE_ONLY=1 with SIM_DIR set just prints the report from shard files already there.
import { spawn } from 'node:child_process';
import { cpus } from 'node:os';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [kind = 'matchups', n = '3', only = '', g = ''] = process.argv.slice(2);
if (!['matchups', 'audit'].includes(kind)) {
  console.error('usage: node tools/sims.mjs matchups|audit <games per pairing> [quick|campaign] [german plan id]');
  process.exit(2);
}
const jobs = Math.max(1, Number(process.env.JOBS) || cpus().length);
const dir = process.env.SIM_DIR || mkdtempSync(join(tmpdir(), 'sims-'));
mkdirSync(dir, { recursive: true });
const base = { ...process.env, SIM_KIND: kind, SIM_N: n, ONLY: only, G: g, SIM_DIR: dir };

function vitest(extra) {
  return new Promise((resolve, reject) => {
    const p = spawn('npx', ['vitest', 'run', 'tests/sims-sharded.test.ts', '--reporter=dot'], {
      env: { ...base, ...extra }, stdio: ['ignore', 'ignore', 'inherit'],
    });
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`vitest exited ${code}`))));
  });
}

const t0 = Date.now();
if (!process.env.MERGE_ONLY) {
  // Shard numbers are global: with SHARD=k/m on m machines, machine k runs shards k*jobs .. k*jobs+jobs-1.
  const [k, m] = (process.env.SHARD ?? '0/1').split('/').map(Number);
  const total = jobs * m;
  await Promise.all(Array.from({ length: jobs }, (_, i) => vitest({ SIM_SHARD: `${k * jobs + i}/${total}` })));
  if (m > 1) {
    console.log(`shard ${k}/${m} done in ${Math.round((Date.now() - t0) / 1000)} s; results in ${dir}`);
    process.exit(0);
  }
}
await vitest({ SIM_MERGE: '1' });
const report = readFileSync(join(dir, 'report.txt'), 'utf8');
process.stdout.write(report);
console.log(`(${kind}, ${n} per pairing, ${jobs} parallel copies, ${Math.round((Date.now() - t0) / 1000)} s)`);
if (process.env.OUT) writeFileSync(process.env.OUT, report);
