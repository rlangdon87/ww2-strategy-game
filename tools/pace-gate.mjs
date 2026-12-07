#!/usr/bin/env node
// Pace gates for CI: reads merged dated-goal audit reports (tools/sims.mjs audit output) and fails (exit 1) when the
// German drive is clearly slower than it should be. Thresholds sit well under today's numbers, so only a real
// regression trips them, not the noise of a small sample.
//   node tools/pace-gate.mjs quick=sims/audit-quick-known.txt campaign=sims/audit-campaign-known.txt
import { readFileSync } from 'node:fs';

// share = minimum fraction of games. Today (known results, round 12): quick Sedan by 2 in 24/24; campaign Sedan by 2
// in 12/18, coast by turn 8 in 6/18.
const GATES = {
  quick: [{ what: 'Sedan taken by turn 2', re: /^tempo Sedan by 2: in time (\d+)\/(\d+)/m, share: 0.75 }],
  campaign: [
    { what: 'Sedan taken by turn 2', re: /^tempo Sedan by 2: in time (\d+)\/(\d+)/m, share: 0.45 },
    { what: 'Channel coast reached by turn 8', re: /^coast .*?by 8 (\d+)\/(\d+)/m, share: 0.15 },
  ],
};

let failed = 0;
for (const arg of process.argv.slice(2)) {
  const [scn, file] = arg.split('=');
  const text = readFileSync(file, 'utf8');
  for (const g of GATES[scn] ?? []) {
    const m = text.match(g.re);
    if (!m) { console.log(`✗ ${scn}: ${g.what}: line not found in ${file}`); failed++; continue; }
    const [n, of] = [Number(m[1]), Number(m[2])];
    const ok = of > 0 && n / of >= g.share;
    console.log(`${ok ? '✓' : '✗'} ${scn}: ${g.what} in ${n}/${of} games (gate ${Math.round(g.share * 100)}%)`);
    if (!ok) failed++;
  }
}
process.exit(failed ? 1 : 0);
