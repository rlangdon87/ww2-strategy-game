#!/usr/bin/env node
// Pulls a finished outcome table back from the merge job's log of a "v2 battle outcome table" run (the table is
// printed gzip+base64 between TABLE-BEGIN and TABLE-END). Needs the gh CLI.
//
//   node tools/v2/fetch-table.mjs <run id> src/v2/data/battle-outcomes-france.json
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

const [run, out] = process.argv.slice(2);
if (!run || !out) { console.error('usage: node tools/v2/fetch-table.mjs <run id> <out file>'); process.exit(2); }
const repo = process.env.REPO || 'rlangdon87/ww2-strategy-game';
const gh = (path) => execFileSync('gh', ['api', path], { maxBuffer: 1 << 30 }).toString();
const job = JSON.parse(gh(`repos/${repo}/actions/runs/${run}/jobs?per_page=100`)).jobs.find((j) => j.name === 'merge');
if (!job || job.conclusion !== 'success') { console.error(`merge job: ${job ? job.status + ' ' + (job.conclusion ?? '') : 'not found'}`); process.exit(1); }
const log = gh(`repos/${repo}/actions/jobs/${job.id}/logs`).split('\n').map((l) => l.replace(/^\S+Z /, '').trim());
const a = log.lastIndexOf('TABLE-BEGIN');
const b = log.lastIndexOf('TABLE-END');
if (a < 0 || b < a) { console.error('no table in the merge log'); process.exit(1); }
const json = gunzipSync(Buffer.from(log.slice(a + 1, b).join(''), 'base64')).toString();
JSON.parse(json);
writeFileSync(out, json);
console.log(`wrote ${out} (${json.length} bytes)`);
