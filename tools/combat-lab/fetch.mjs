#!/usr/bin/env node
// Pulls a finished CI combat lab batch back from the job logs (each machine prints its results between CL-BEGIN and
// CL-END) and merges the shards. Needs the gh CLI.
//
//   node tools/combat-lab/fetch.mjs <run id> [out dir]       writes <out dir>/<spec>.jsonl (default combat-lab-out/ci-<run id>)
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [run, outDir = `combat-lab-out/ci-${run}`] = process.argv.slice(2);
if (!run) { console.error('usage: node tools/combat-lab/fetch.mjs <run id> [out dir]'); process.exit(2); }
const repo = process.env.REPO || 'rlangdon87/ww2-strategy-game';
const gh = (path) => execFileSync('gh', ['api', path], { maxBuffer: 1 << 30 }).toString();
const jobs = JSON.parse(gh(`repos/${repo}/actions/runs/${run}/jobs?per_page=100`)).jobs.filter((j) => j.name.startsWith('play'));
mkdirSync(outDir, { recursive: true });
for (const f of readdirSync(outDir)) if (f.endsWith('.jsonl')) writeFileSync(join(outDir, f), '');
let got = 0;
for (const j of jobs) {
  if (j.status !== 'completed') { console.error(`${j.name}: still ${j.status} (skipped)`); continue; }
  if (j.conclusion !== 'success') console.error(`${j.name}: ${j.conclusion}, reading whatever it printed`);
  const log = gh(`repos/${repo}/actions/jobs/${j.id}/logs`).split('\n').map((l) => l.replace(/^\S+Z /, '').trim());
  const a = log.lastIndexOf('CL-BEGIN'), b = log.lastIndexOf('CL-END');
  if (a < 0 || b < a) { console.error(`${j.name}: no results in log`); continue; }
  const tmp = mkdtempSync(join(tmpdir(), 'clfetch-'));
  writeFileSync(join(tmp, 'r.tgz'), Buffer.from(log.slice(a + 1, b).join(''), 'base64'));
  execFileSync('tar', ['xzf', 'r.tgz'], { cwd: tmp });
  for (const f of readdirSync(join(tmp, 'combat-lab-out'))) {
    const spec = f.replace(/-\d+\.jsonl$/, '.jsonl');
    appendFileSync(join(outDir, spec), readFileSync(join(tmp, 'combat-lab-out', f)));
  }
  got++;
}
console.error(`${got}/${jobs.length} machines fetched into ${outDir}`);
