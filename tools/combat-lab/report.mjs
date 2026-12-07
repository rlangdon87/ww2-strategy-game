#!/usr/bin/env node
// Combat lab report: node tools/combat-lab/report.mjs <file.jsonl> [more.jsonl ...]
// Compares every config with the 'dice' config of the same scenario, game for game (same plans and seed).
import { readFileSync } from 'node:fs';

const recs = process.argv.slice(2).flatMap((f) => readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
const by = new Map();
for (const r of recs) { const k = `${r.scn}|${r.cfg}`; if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
const mean = (a) => a.reduce((s, x) => s + x, 0) / Math.max(1, a.length);
const sd = (a) => { const m = mean(a); return Math.sqrt(mean(a.map((x) => (x - m) ** 2))); };
const ci = (a) => 1.96 * sd(a) / Math.sqrt(Math.max(1, a.length));
const pct = (x) => `${Math.round(100 * x)}%`;
const f1 = (x) => (Math.round(x * 10) / 10).toFixed(1);
const key = (r) => `${r.g}|${r.a}|${r.seed}`;
const COAST = ['Abbeville', 'Boulogne', 'Calais', 'Dunkirk'];
const rows = [];
for (const [k, rs] of by) {
  const [scn, cfg] = k.split('|');
  const base = new Map((by.get(`${scn}|dice`) ?? []).map((r) => [key(r), r]));
  const diffs = rs.map((r) => base.get(key(r))).map((b, i) => (b ? rs[i].score - b.score : null)).filter((x) => x !== null);
  const C = rs.flatMap((r) => r.combats);
  const att = C.length / rs.length;
  const fail = C.filter((c) => c[3] <= 1).length / Math.max(1, C.length);
  const miss = C.filter((c) => c[4] !== c[5]).length / Math.max(1, C.length);
  const worse = C.filter((c) => c[5] < c[4]).length / Math.max(1, C.length);
  const hidRes = C.filter((c) => c[6]).length / rs.length;
  // Variety: spread of scores among games with the same plans.
  const pairs = new Map(); for (const r of rs) { const p = `${r.g}|${r.a}`; if (!pairs.has(p)) pairs.set(p, []); pairs.get(p).push(r.score); }
  const spread = mean([...pairs.values()].map(sd));
  const firstBy = (place, t) => rs.filter((r) => r.first[place] !== undefined && r.first[place] <= t).length / rs.length;
  const med = (place) => { const t = rs.map((r) => r.first[place] ?? 99).sort((a, b) => a - b); const m = t[Math.floor(t.length / 2)]; return m === 99 ? 'never' : m; };
  const coast = rs.filter((r) => COAST.some((p) => r.first[p] !== undefined)).length / rs.length;
  rows.push({ scn, cfg, n: rs.length,
    G: pct(mean(rs.map((r) => r.band === 2 ? 1 : 0))), D: pct(mean(rs.map((r) => r.band === 1 ? 1 : 0))), A: pct(mean(rs.map((r) => r.band === 0 ? 1 : 0))),
    score: `${f1(mean(rs.map((r) => r.score)))}`, vsDice: diffs.length && cfg !== 'dice' ? `${diffs[0] >= 0 && mean(diffs) >= 0 ? '+' : ''}${f1(mean(diffs))} ±${f1(ci(diffs))}` : '',
    spread: f1(spread), attacks: f1(att), fail: pct(fail), forecastWrong: pct(miss), worseThanForecast: pct(worse), hiddenReserveHits: f1(hidRes),
    lostG: f1(mean(rs.map((r) => r.lost[0]))), lostA: f1(mean(rs.map((r) => r.lost[1]))), panzersLost: f1(mean(rs.map((r) => r.armourLost))),
    sedanBy2: pct(firstBy('Sedan', 2)), sedanMed: med('Sedan'), charleville: pct(firstBy('Charleville', 99)), coast: pct(coast), paris: pct(firstBy('Paris', 99)),
    quiet: f1(mean(rs.map((r) => r.quietTurns))),
    // Win marks that would split these games about a third each way: Germany wins at >= hi, the Allies at <= lo.
    fairMarks: (() => { const s = rs.map((r) => r.score).sort((a, b) => a - b); return `>=${s[Math.floor(s.length * 2 / 3)]} / <=${s[Math.floor(s.length / 3) - 1]}`; })() });
}
rows.sort((a, b) => a.scn.localeCompare(b.scn) || (a.cfg === 'dice' ? -1 : b.cfg === 'dice' ? 1 : a.cfg.localeCompare(b.cfg)));
const cols = Object.keys(rows[0] ?? {});
console.log('| ' + cols.join(' | ') + ' |');
console.log('|' + cols.map(() => '---').join('|') + '|');
for (const r of rows) console.log('| ' + cols.map((c) => r[c]).join(' | ') + ' |');
