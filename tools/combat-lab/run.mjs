#!/usr/bin/env node
// Combat lab batch runner (design prototype): plays AI-vs-AI games under alternative combat mechanics.
//
//   node tools/combat-lab/run.mjs tools/combat-lab/specs/quick.json
//   node tools/combat-lab/run.mjs '[{"name":"k","scn":"quick","mode":"known","n":10}]'
//
// Output: one JSON line per game in OUT (default combat-lab-out/<spec>.jsonl), read by tools/combat-lab/report.mjs.
// Options: JOBS=<workers> (default: cores), SHARD=<k>/<m> plays every m-th game from k, ONLY=<config,...>.
// combat.ts is edited in memory by the bundler (src/ is untouched): see EDITS below. Each edit must match exactly
// once, so a refactor of combat.ts fails loudly instead of silently testing the wrong thing.
import { build } from 'esbuild';
import { Worker } from 'node:worker_threads';
import { cpus, tmpdir } from 'node:os';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const arg = process.argv[2];
if (!arg) { console.error('usage: node tools/combat-lab/run.mjs <spec.json | inline JSON>'); process.exit(2); }
const inline = arg.trim().startsWith('[');
let configs = JSON.parse(inline ? arg : readFileSync(arg, 'utf8'));
if (process.env.ONLY) { const only = process.env.ONLY.split(','); configs = configs.filter((c) => only.includes(c.name)); }
const out = process.env.OUT || join('combat-lab-out', `${inline ? 'inline' : basename(arg, '.json')}.jsonl`);
mkdirSync(dirname(out), { recursive: true });

const CL = 'globalThis.__CL';
const EDITS = [
  // Known results: one result per odds band half, picked by the exact strength ratio. Fortune: the tray's die.
  ["const row: CombatResult[] = style === 'probe' ? [...T.probeTable] : world.rules.combat.table[column];",
   `const row0: CombatResult[] = style === 'probe' ? [...T.probeTable] : world.rules.combat.table[column];
  const detRoll = ${CL}?.mode === 'known' ? __clDetRoll(ratio, baseColumn, cols)
    : ${CL}?.mode === 'fortune' && state && attackers[0]?.side === state.side && (!viewer || viewer === state.side) ? __clFortunePick(world, state, attackers[0].side, row0, false) : 0;
  const row: CombatResult[] = detRoll ? Array(6).fill(row0[detRoll - 1]) : row0;`],
  ['return { attack, defense, baseColumn, column,', 'return { detRoll, attack, defense, baseColumn, column,'],
  // Fog: the defender's reserve is hidden from the attacker's forecast until a probe finds it.
  ['const reserve = state ? reserveFor(world, state, defender) : undefined;',
   `const reserve0 = state && !${CL}?.__skipReserve ? reserveFor(world, state, defender) : undefined;
  const reserveHidden = !!reserve0 && !!${CL}?.fog && !!viewer && viewer !== defender.side && !(state?.reserveSeen ?? []).includes(defender.id);
  if (reserveHidden) hidden.push('A reserve may be waiting nearby');
  const reserve = reserveHidden ? undefined : reserve0;`],
  ['const roll = Math.floor(r.value * 6) + 1;',
   `let roll = Math.floor(r.value * 6) + 1;
  if (${CL}?.mode === 'known') roll = preview.detRoll || roll;
  else if (${CL}?.mode === 'fortune') { const row0 = style0 === 'probe' || preview.style === 'probe' ? tr(world).probeTable : world.rules.combat.table[preview.column]; roll = __clFortunePick(world, state, attackers[0].side, row0, true) || roll; }`],
  ["found = ` Found: ${defender.name} has", "(state.reserveSeen ??= []).push(defender.id); found = ` Found: ${defender.name} has"],
  // Reserve rework: a reserve is committed only when it actually joined the fight.
  ["const reserve = style === 'probe' ? undefined : reserveFor(world, state, defender);",
   "const reserve = style === 'probe' || !preview.modifiers.some((m) => m.kind === 'reserve') ? undefined : reserveFor(world, state, defender);"],
  // Soft cap: attack bonuses past the third count half.
  ['if (pos > posCap) add(', `if (${CL}?.softCap && pos > 3) add('Bonuses past three count half', Math.min(posCap, 3 + Math.floor((pos - 3) / 2)) - pos, 'cap'); else if (pos > posCap) add(`],
];
// game.ts: one reserve per HQ in supply, the candidates nearest the enemy first.
const GAME_EDITS = [
  ['      && !enemies.some((e) => distance(e.hex, u.hex) === 1);\n  }\n',
   `      && !enemies.some((e) => distance(e.hex, u.hex) === 1);
  }
  if (${CL}?.resCap) {
    const hqs = liveUnits(state, state.side).filter((u) => world.rules.unitTypes[u.type].hq && u.inSupply).length;
    const near = (u) => Math.min(30, ...enemies.map((e) => distance(e.hex, u.hex)));
    liveUnits(state, state.side).filter((u) => u.reserve).sort((a, b) => near(a) - near(b)).slice(hqs).forEach((u) => { u.reserve = false; });
  }
`],
];
const HELPERS = `
function __clDetRoll(ratio, base, cols) {
  if (base >= cols.length - 1) return 4;
  const lo = cols[base].minRatio, hi = cols[base + 1].minRatio;
  return (ratio - lo) / (hi - lo) < 0.5 ? 3 : 4;
}
// Fortune: the side's dice for this turn, rolled once when first needed (from the game's seed, without using it up).
function __clTray(state, side) {
  let t = state.__tray;
  if (!t || t.turn !== state.turn || t.side !== side) {
    const n = side === 'german' ? ${CL}.trayG : ${CL}.trayA;
    let sd = (state.rngSeed ^ 0x5bd1e995) | 0; const dice = [];
    for (let i = 0; i < n; i++) { const x = nextRandom(sd); sd = x.seed; dice.push(Math.floor(x.value * 6) + 1); }
    t = state.__tray = { turn: state.turn, side, dice };
  }
  return t;
}
// The lowest die that takes the hex, else the lowest that hurts the defender, else the lowest die. 0 = tray empty.
function __clFortunePick(world, state, side, row, spend) {
  const t = __clTray(state, side);
  if (!t.dice.length) return 0;
  const take = (r) => r === 'DR' || r === 'DLR' || r === 'DB';
  const ok = (r) => r !== 'AL' && r !== 'NE';
  const sorted = [...t.dice].sort((a, b) => a - b);
  const pick = sorted.find((d) => take(row[d - 1])) ?? sorted.find((d) => ok(row[d - 1])) ?? sorted[0];
  if (spend) t.dice.splice(t.dice.indexOf(pick), 1);
  return pick;
}
;{ const __o = resolveCombat; resolveCombat = function (world, state, attackers, defender, style0) {
  const before = { d: defender.steps, a: attackers.map((u) => u.steps) };
  const seen = previewCombat(world, attackers, defender, state, { style: style0, viewer: attackers[0].side });
  const truth = previewCombat(world, attackers, defender, state, { style: style0 });
  const hiddenReserve = seen.hidden.some((h) => h.startsWith('A reserve')) && truth.modifiers.some((m) => m.kind === 'reserve');
  const out = __o(world, state, attackers, defender, style0);
  globalThis.__CLHOOK?.(state, attackers, defender, seen, before, out, hiddenReserve);
  return out; }; }
// Reserve rework: a reserve only joins an attack that would succeed without it (no soaking it up with a doomed attack).
;{ const __p = previewCombat; previewCombat = function (world, attackers, defender, state, opts = {}) {
  const p = __p(world, attackers, defender, state, opts);
  if (!${CL}?.resOnlyIfGive || !p.modifiers.some((m) => m.kind === 'reserve')) return p;
  ${CL}.__skipReserve = true;
  const q = __p(world, attackers, defender, state, opts);
  ${CL}.__skipReserve = false;
  return q.faces.every((r) => r === 'AL' || r === 'NE') ? q : p; }; }
`;
const plugin = {
  name: 'combat-lab',
  setup(b) {
    b.onLoad({ filter: /src[\\/]engine[\\/](combat|game)\.ts$/ }, (args) => {
      let src = readFileSync(args.path, 'utf8');
      const isCombat = basename(args.path) === 'combat.ts';
      for (const [find, repl] of isCombat ? EDITS : GAME_EDITS) {
        const n = src.split(find).length - 1;
        if (n !== 1) throw new Error(`combat-lab: expected one match in ${basename(args.path)}, found ${n}: ${find}`);
        src = src.split(find).join(repl);
      }
      return { contents: isCombat ? src + HELPERS : src, loader: 'ts' };
    });
  },
};

const tmp = mkdtempSync(join(tmpdir(), 'combat-lab-'));
const bundle = join(tmp, 'harness.mjs');
await build({ entryPoints: [join(here, 'harness.ts')], bundle: true, format: 'esm', platform: 'node', outfile: bundle,
  plugins: [plugin], logLevel: 'error', define: { __BUILD__: '"combat-lab"' } });
const workerFile = join(tmp, 'worker.mjs');
writeFileSync(workerFile, `import { parentPort } from 'node:worker_threads';
import { play } from ${JSON.stringify(bundle)};
parentPort.on('message', (job) => { if (!job) process.exit(0); let rec; try { rec = play(job); } catch (e) { rec = { error: String(e && e.stack || e), job: { ...job, cfg: job.cfg.name } }; } parentPort.postMessage(rec); });
`);
const { jobsFor } = await import(bundle);
let jobs = configs.flatMap((c) => jobsFor(c));
const [k, m] = (process.env.SHARD ?? '0/1').split('/').map(Number);
jobs = jobs.filter((_, i) => i % m === k);
jobs.sort((a, b) => (b.cfg.scn === 'campaign') - (a.cfg.scn === 'campaign'));
const nWorkers = Math.min(jobs.length, Math.max(1, Number(process.env.JOBS) || cpus().length));
const t0 = Date.now();
let next = 0, done = 0, errors = 0;
if (!process.env.APPEND && existsSync(out)) writeFileSync(out, '');
console.error(`${jobs.length} games, ${nWorkers} workers -> ${out}`);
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
      if (done % 100 === 0 || done === jobs.length) console.error(`  ${done}/${jobs.length} (${Math.round((Date.now() - t0) / 1000)} s)`);
      feed();
    });
    w.on('error', (e) => { console.error(e); clearTimeout(timer); res(); });
  };
  const feed = () => {
    if (next >= jobs.length) { w.postMessage(null); w.on('exit', res); return; }
    current = jobs[next++];
    timer = setTimeout(() => {
      done++; errors++;
      console.error(`timeout: ${JSON.stringify({ ...current, cfg: current.cfg.name })}`);
      w.removeAllListeners(); w.terminate().then(() => { start(); feed(); });
    }, limit);
    w.postMessage(current);
  };
  start();
  feed();
})));
console.error(`done: ${done - errors} games, ${errors} errors, ${Math.round((Date.now() - t0) / 1000)} s`);
