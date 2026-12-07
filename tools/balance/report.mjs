#!/usr/bin/env node
// Balance analyst's report: reads the game records written by tools/balance/run.mjs and prints findings.
//
//   node tools/balance/report.mjs summary  a.jsonl [b.jsonl ...]       outcomes, plans, pace, orders, dice, cards
//   node tools/balance/report.mjs compare  base.jsonl:cfg  other.jsonl:cfg [...]   paired score change vs a baseline
//   node tools/balance/report.mjs cards    base.jsonl:cfg  forced.jsonl          card option A vs B (forced runs)
import { readFileSync } from 'node:fs';

const scen = {
  quick: JSON.parse(readFileSync(new URL('../../src/data/sedan-1940.json', import.meta.url))),
  campaign: JSON.parse(readFileSync(new URL('../../src/data/france-1940.json', import.meta.url))),
};
const RES = ['AL', 'NE', 'DR', 'DL', 'DLR', 'DL2', 'DB'];
const TYPES = ['armor', 'motorized', 'infantry', 'fortress', 'airborne', 'hq'];
const COLS = ['1:3', '1:2', '1:1', '3:2', '2:1', '3:1', '4:1', '5:1', '6:1'];
// combat record fields
const C = { turn: 0, side: 1, style: 2, col: 3, roll: 4, res: 5, dType: 6, dSteps: 7, dLost: 8, aLost: 9, dead: 10, sf: 11, attArm: 12, nAtt: 13, pos: 14, neg: 15, base: 16, kinds: 17 };

const load = (f) => readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
const sd = (xs) => { const m = mean(xs); return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, xs.length - 1)); };
const med = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : NaN; };
const pct = (n, d) => (d ? `${Math.round((100 * n) / d)}%` : '-');
const f1 = (x) => (Number.isFinite(x) ? x.toFixed(1) : '-');
const f2 = (x) => (Number.isFinite(x) ? x.toFixed(2) : '-');
const groupBy = (xs, k) => xs.reduce((m, x) => { const key = typeof k === 'function' ? k(x) : x[k]; (m[key] ??= []).push(x); return m; }, {});
const S = (scn) => scen[scn].scoring;
const gWin = (r) => r.score >= S(r.scn).germanVictoryAt;
const aWin = (r) => r.score <= S(r.scn).alliedVictoryAt;
const out = [];
const p = (...a) => out.push(a.join(' '));

function outcomes(recs) {
  p('## Outcomes by config');
  p('| config | games | German win | draw | Allied win | avg score | median | sd |');
  p('|---|---|---|---|---|---|---|---|');
  for (const [cfg, rs] of Object.entries(groupBy(recs, 'cfg'))) {
    const n = rs.length, g = rs.filter(gWin).length, a = rs.filter(aWin).length, sc = rs.map((r) => r.score);
    p(`| ${cfg} | ${n} | ${pct(g, n)} | ${pct(n - g - a, n)} | ${pct(a, n)} | ${f1(mean(sc))} | ${med(sc)} | ${f1(sd(sc))} |`);
  }
}

// Zero-sum matrix game on average score: German maximises, Allies minimise. Mixed equilibrium by fictitious play.
function equilibrium(M) {
  const R = M.length, Cn = M[0].length;
  const rc = Array(R).fill(0), cc = Array(Cn).fill(0);
  let rowSum = Array(Cn).fill(0), colSum = Array(R).fill(0);
  let r = 0, c = 0;
  for (let t = 0; t < 20000; t++) {
    rc[r]++; cc[c]++;
    for (let j = 0; j < Cn; j++) rowSum[j] += M[r][j];
    for (let i = 0; i < R; i++) colSum[i] += M[i][c];
    r = colSum.indexOf(Math.max(...colSum));
    c = rowSum.indexOf(Math.min(...rowSum));
  }
  const T = 20000;
  const x = rc.map((v) => v / T), y = cc.map((v) => v / T);
  let v = 0; for (let i = 0; i < R; i++) for (let j = 0; j < Cn; j++) v += x[i] * y[j] * M[i][j];
  return { x, y, v };
}

function plans(recs) {
  p('\n## Opening plans (average score; + favours Germany)');
  for (const [cfg, rs] of Object.entries(groupBy(recs, 'cfg'))) {
    const scn = rs[0].scn, P = scen[scn].plans;
    const G = P.german.map((x) => x.id), A = P.allied.map((x) => x.id);
    const M = G.map((g) => A.map((a) => mean(rs.filter((r) => r.g === g && r.a === a).map((r) => r.score))));
    const W = G.map((g) => A.map((a) => { const c = rs.filter((r) => r.g === g && r.a === a); return c.length ? c.filter(gWin).length / c.length : NaN; }));
    const AW = G.map((g) => A.map((a) => { const c = rs.filter((r) => r.g === g && r.a === a); return c.length ? c.filter(aWin).length / c.length : NaN; }));
    if (M.some((row) => row.some((v) => !Number.isFinite(v)))) continue;
    p(`\n**${cfg}** (rows German, columns Allied; cell = avg score, German win %, Allied win %)`);
    p(`| | ${A.map((a) => `${a} ${P.allied.find((x) => x.id === a).name}`).join(' | ')} | row avg |`);
    p(`|---|${A.map(() => '---').join('|')}|---|`);
    G.forEach((g, i) => p(`| ${g} ${P.german[i].name} | ${A.map((_, j) => `${f1(M[i][j])} (${Math.round(W[i][j] * 100)}% / ${Math.round(AW[i][j] * 100)}%)`).join(' | ')} | ${f1(mean(M[i]))} |`));
    p(`| col avg | ${A.map((_, j) => f1(mean(M.map((row) => row[j])))).join(' | ')} | |`);
    const eq = equilibrium(M);
    p(`Best mix (zero-sum on score): German ${G.map((g, i) => `${g} ${Math.round(eq.x[i] * 100)}%`).join(', ')}; Allied ${A.map((a, j) => `${a} ${Math.round(eq.y[j] * 100)}%`).join(', ')}; value ${f1(eq.v)}.`);
    // Dominance checks
    for (let i = 0; i < G.length; i++) {
      const dom = G.every((_, k) => k === i || A.every((_, j) => M[i][j] >= M[k][j]));
      if (dom) p(`- German ${G[i]} is at least as good as every other German plan against every Allied plan (dominant).`);
      const dead = G.some((_, k) => k !== i && A.every((_, j) => M[k][j] > M[i][j]));
      if (dead) p(`- German ${G[i]} is beaten by another German plan against every Allied plan (dominated).`);
    }
    for (let j = 0; j < A.length; j++) {
      const dom = A.every((_, k) => k === j || G.every((_, i) => M[i][j] <= M[i][k]));
      if (dom) p(`- Allied ${A[j]} is at least as good as every other Allied plan against every German plan (dominant).`);
      const dead = A.some((_, k) => k !== j && G.every((_, i) => M[i][k] < M[i][j]));
      if (dead) p(`- Allied ${A[j]} is beaten by another Allied plan against every German plan (dominated).`);
    }
  }
}

function pace(recs) {
  p('\n## Pace (turn Germany first holds a place)');
  const sets = {
    quick: [['Sedan', 1], ['Charleville', 2], ['Stonne', 2], ['Montcornet', 2], ['Laon', 3], ['Reims', 4]],
    campaign: [['Rotterdam', 2], ['Sedan', 2], ['Brussels', 3], ['Antwerp', 3], ['Laon', 3], ['Abbeville', 4], ['Amiens', 4], ['COAST', 4], ['Boulogne', 6], ['Calais', 6], ['Dunkirk', 9], ['Paris', 12]],
  };
  p('Historical turn in brackets (campaign: turn 1 = 10 May, 3 days a turn; quick: turn 1 = 12 May).');
  for (const [cfg, rs] of Object.entries(groupBy(recs, 'cfg'))) {
    const scn = rs[0].scn;
    const row = sets[scn].map(([name, hist]) => {
      const t = rs.map((r) => (name === 'COAST' ? Math.min(...['Abbeville', 'Boulogne', 'Calais', 'Dunkirk'].map((n) => r.first[n] ?? 99)) : r.first[name] ?? 99));
      const got = t.filter((x) => x < 99);
      const byHist = t.filter((x) => x <= hist).length, byHist1 = t.filter((x) => x <= hist + 1).length;
      return `${name} [${hist}]: median ${got.length > rs.length / 2 ? med(t) : 'never'}, by ${hist} ${pct(byHist, rs.length)}, by ${hist + 1} ${pct(byHist1, rs.length)}, ever ${pct(got.length, rs.length)}`;
    });
    p(`- **${cfg}**: ${row.join('; ')}`);
    if (scn === 'campaign') {
      for (const g of scen.campaign.plans.german.map((x) => x.id)) {
        const c = rs.filter((r) => r.g === g);
        const sed = c.map((r) => r.first.Sedan ?? 99), sea = c.map((r) => Math.min(...['Abbeville', 'Boulogne', 'Calais', 'Dunkirk'].map((n) => r.first[n] ?? 99)));
        p(`  - plan ${g}: Sedan median ${med(sed) >= 99 ? 'never' : med(sed)}, coast median ${med(sea) >= 99 ? 'never' : med(sea)} (by turn 6: ${pct(sea.filter((x) => x <= 6).length, c.length)}), armistice ${pct(c.filter((r) => r.armistice).length, c.length)}, avg last turn ${f1(mean(c.map((r) => r.turn)))}`);
      }
    }
  }
}

function orders(recs) {
  p('\n## Orders: how often the computer uses each (plays per game) and air strike results');
  for (const [cfg, rs] of Object.entries(groupBy(recs, 'cfg'))) {
    const n = rs.length;
    const cnt = {}, hits = {}, tries = {}, perTurn = {};
    for (const r of rs) for (const [turn, side, id, , hit] of r.orders) {
      cnt[id] = (cnt[id] ?? 0) + 1;
      if (hit >= 0 && (id === 'stuka' || id === 'raf')) { tries[id] = (tries[id] ?? 0) + 1; hits[id] = (hits[id] ?? 0) + (hit > 0 ? 1 : 0); }
      (perTurn[id] ??= {})[turn] = (perTurn[id][turn] ?? 0) + 1;
    }
    const all = (scen[rs[0].scn].disabledInitiatives ?? []);
    const ids = ['stuka', 'schwerpunkt', 'blitz', 'paras', 'pontoon', 'luftwaffe-cover', 'raf', 'digin', 'rail', 'counter', 'blow', 'raf-cover', 'evacuate'].filter((x) => !all.includes(x));
    p(`- **${cfg}**: ${ids.map((id) => `${id} ${f2((cnt[id] ?? 0) / n)}${tries[id] ? ` (step lost ${pct(hits[id], tries[id])})` : ''}`).join(', ')}`);
  }
}

function dice(recs) {
  p('\n## Dice and combat');
  for (const [cfg, rs] of Object.entries(groupBy(recs, 'cfg'))) {
    const all = rs.flatMap((r) => r.combats);
    const n = rs.length;
    const bySide = [0, 1].map((s) => all.filter((c) => c[C.side] === s && c[C.style] !== 2));
    p(`\n**${cfg}**: ${f1(all.length / n)} combats a game (German ${f1(bySide[0].length / n)}, Allied ${f1(bySide[1].length / n)}, probes ${f1(all.filter((c) => c[C.style] === 2).length / n)})`);
    for (const s of [0, 1]) {
      const xs = bySide[s];
      if (!xs.length) continue;
      const colHist = COLS.map((_, i) => xs.filter((c) => c[C.col] === i).length);
      const resHist = RES.map((_, i) => xs.filter((c) => c[C.res] === i).length);
      const big = xs.filter((c) => c[C.dLost] >= 2).length, dead = xs.filter((c) => c[C.dead]).length;
      const deadFull = xs.filter((c) => c[C.dead] && c[C.dSteps] >= 3).length;
      p(`- ${s ? 'Allied' : 'German'} attacks: odds ${COLS.map((l, i) => colHist[i] ? `${l} ${pct(colHist[i], xs.length)}` : '').filter(Boolean).join(', ')}`);
      p(`  results ${RES.map((l, i) => resHist[i] ? `${l} ${pct(resHist[i], xs.length)}` : '').filter(Boolean).join(', ')}; avg defender steps lost ${f2(mean(xs.map((c) => c[C.dLost])))}, attacker ${f2(mean(xs.map((c) => c[C.aLost])))}`);
      p(`  one roll took 2+ steps: ${pct(big, xs.length)} of attacks (${f2(big / n)} a game); destroyed the defender: ${pct(dead, xs.length)} (${f2(dead / n)} a game), of which full-strength (3-step) units: ${f2(deadFull / n)} a game`);
      const shifts = xs.map((c) => c[C.col] - c[C.base]);
      p(`  odds shift from modifiers: avg ${f2(mean(shifts))}, +3 or more ${pct(shifts.filter((x) => x >= 3).length, xs.length)}, bonus cap hit ${pct(xs.filter((c) => c[C.kinds] & 2048).length, xs.length)}`);
    }
    // Allied counterattacks on German armour: the reviewer's "one roll wiped a panzer corps".
    const onArm = bySide[1].filter((c) => c[C.dType] === 0);
    if (onArm.length) {
      const twoPlus = onArm.filter((c) => c[C.dLost] >= 2), killed = onArm.filter((c) => c[C.dead]);
      p(`- Allied attacks on German armour: ${f2(onArm.length / n)} a game; 2+ steps lost in one roll ${pct(twoPlus.length, onArm.length)} (${f2(twoPlus.length / n)} a game), panzer unit destroyed ${f2(killed.length / n)} a game (${f2(killed.filter((c) => c[C.dSteps] >= 3).length / n)} from full strength); games with 2+ panzer units destroyed by attacks: ${pct(rs.filter((r) => r.combats.filter((c) => c[C.side] === 1 && c[C.dType] === 0 && c[C.dead]).length >= 2).length, n)}`);
      const colOnArm = COLS.map((_, i) => onArm.filter((c) => c[C.col] === i).length);
      p(`  odds on armour: ${COLS.map((l, i) => colOnArm[i] ? `${l} ${pct(colOnArm[i], onArm.length)}` : '').filter(Boolean).join(', ')}; German Stand fast in ${pct(onArm.filter((c) => c[C.sf]).length, onArm.length)}`);
    }
    // Luck: how much of the final score the dice explain, inside each plan pairing.
    const luck = rs.map((r) => {
      let gl = 0, al = 0;
      for (const c of r.combats) { if (c[C.style] === 2) continue; if (c[C.side] === 0) gl += c[C.roll] - 3.5; else al += c[C.roll] - 3.5; }
      return { r, l: gl - al };
    });
    let ssr = 0, sst = 0, sxy = 0, sxx = 0;
    for (const grp of Object.values(groupBy(luck, (x) => `${x.r.g}|${x.r.a}`))) {
      const my = mean(grp.map((x) => x.r.score)), mx = mean(grp.map((x) => x.l));
      for (const x of grp) { sxy += (x.l - mx) * (x.r.score - my); sxx += (x.l - mx) ** 2; sst += (x.r.score - my) ** 2; }
    }
    const b = sxy / sxx;
    for (const grp of Object.values(groupBy(luck, (x) => `${x.r.g}|${x.r.a}`))) {
      const my = mean(grp.map((x) => x.r.score)), mx = mean(grp.map((x) => x.l));
      for (const x of grp) ssr += (x.r.score - my - b * (x.l - mx)) ** 2;
    }
    const lsd = sd(luck.map((x) => x.l));
    p(`- Luck: each pip of net German luck is worth ${f2(b)} points; dice explain ${pct(sst - ssr, sst)} of the score spread inside a plan pairing; one sd of luck (${f1(lsd)} pips) = ${f1(b * lsd)} points (score sd ${f1(sd(rs.map((r) => r.score)))})`);
    // Steps lost by cause
    const lostCombat = [0, 1].map((s) => mean(rs.map((r) => r.combats.reduce((t, c) => t + (c[C.side] !== s ? c[C.dLost] : c[C.aLost]), 0))));
    p(`- Steps lost a game: German ${f1(mean(rs.map((r) => r.lost[0])))} (combat ${f1(lostCombat[0])}, air ${f1(mean(rs.map((r) => r.air[0])))}, supply/surrender ${f1(mean(rs.map((r) => r.attrition[0])))}); Allied ${f1(mean(rs.map((r) => r.lost[1])))} (combat ${f1(lostCombat[1])}, air ${f1(mean(rs.map((r) => r.air[1])))}, supply/surrender ${f1(mean(rs.map((r) => r.attrition[1])))}); Allied units pocketed ${f2(mean(rs.map((r) => r.pocketed[1])))}`);
  }
}

function cardsObs(recs) {
  p('\n## Cards (as the computer chose them; option 0 / option 1)');
  for (const [cfg, rs] of Object.entries(groupBy(recs, 'cfg'))) {
    const scn = rs[0].scn, n = rs.length;
    const row = (scen[scn].cards ?? []).map((c) => {
      const fired = rs.filter((r) => r.cards.some((x) => x[0] === c.id));
      const turns = fired.map((r) => r.cards.find((x) => x[0] === c.id)[2]);
      const o0 = fired.filter((r) => r.cards.find((x) => x[0] === c.id)[1] === 0);
      return `${c.id} fired ${pct(fired.length, n)} (median turn ${fired.length ? med(turns) : '-'}; window ${c.window.join('-')}), option 0 ${pct(o0.length, fired.length)}`;
    });
    p(`- **${cfg}**: ${row.join('; ')}`);
  }
}

function objectives(recs) {
  p('\n## Objectives met');
  for (const [cfg, rs] of Object.entries(groupBy(recs, 'cfg'))) {
    const m = {};
    for (const r of rs) for (const [side, label, due, met] of r.objectives) {
      const k = `${side === 'german' ? 'G' : 'A'} ${label}${label.startsWith('plan') ? ` (${side === 'german' ? r.g : r.a})` : ''}`;
      (m[k] ??= [0, 0]); m[k][1]++; if (met) m[k][0]++;
    }
    p(`- **${cfg}**: ${Object.entries(m).map(([k, [a, b]]) => `${k} ${pct(a, b)} of ${b}`).join('; ')}`);
  }
}

// Paired comparison: same plans and seeds, one change. Positive = better for Germany.
function compare(base, others) {
  const key = (r) => `${r.g}|${r.a}|${r.seed}`;
  // The baseline row counts only the games (plans and seeds) the variants also played, so win rates compare like for like.
  const keys = new Set(others.flatMap((rs) => rs.map(key)));
  base = base.filter((r) => keys.has(key(r)));
  const bm = new Map(base.map((r) => [key(r), r]));
  const bn = base.length, bg = base.filter(gWin).length, ba = base.filter(aWin).length;
  p(`| change | games | avg score change (±95%) | German win | Allied win | avg score |`);
  p(`|---|---|---|---|---|---|`);
  p(`| (baseline ${base[0].cfg}) | ${bn} | | ${pct(bg, bn)} | ${pct(ba, bn)} | ${f1(mean(base.map((r) => r.score)))} |`);
  for (const rs of others) {
    const d = rs.filter((r) => bm.has(key(r))).map((r) => r.score - bm.get(key(r)).score);
    const n = rs.length, g = rs.filter(gWin).length, a = rs.filter(aWin).length;
    p(`| ${rs[0].cfg} | ${n} | ${d.length ? `${mean(d) >= 0 ? '+' : ''}${f1(mean(d))} (±${f1(1.96 * sd(d) / Math.sqrt(d.length))})` : '-'} | ${pct(g, n)} | ${pct(a, n)} | ${f1(mean(rs.map((r) => r.score)))} |`);
  }
}

const [mode, ...files] = process.argv.slice(2);
const pick = (spec) => { const [f, cfg] = spec.split(':'); const rs = load(f); return cfg ? rs.filter((r) => r.cfg === cfg) : rs; };
if (mode === 'summary') {
  const recs = files.flatMap(load);
  outcomes(recs); plans(recs); pace(recs); orders(recs); dice(recs); cardsObs(recs); objectives(recs);
} else if (mode === 'compare') {
  const [b, ...o] = files;
  const others = o.flatMap((spec) => { const rs = pick(spec); return Object.values(groupBy(rs, 'cfg')); });
  compare(pick(b), others);
} else if (mode === 'cards') {
  // forced file: configs named <scn>-card-<id>-<opt>
  const [b, f] = files;
  const base = pick(b);
  const forced = load(f);
  const byCfg = groupBy(forced, 'cfg');
  p('| card | games where it fired | avg score, option 0 | avg score, option 1 | option 1 minus option 0 (±95%) |');
  p('|---|---|---|---|---|');
  const names = [...new Set(Object.keys(byCfg).map((k) => k.replace(/-\d$/, '')))];
  for (const nm of names) {
    const id = nm.split('-card-')[1];
    const r0 = byCfg[`${nm}-0`] ?? [], r1 = byCfg[`${nm}-1`] ?? [];
    const fired = (r) => r.cards.some((x) => x[0] === id);
    const key = (r) => `${r.g}|${r.a}|${r.seed}`;
    const m1 = new Map(r1.filter(fired).map((r) => [key(r), r]));
    const d = r0.filter(fired).filter((r) => m1.has(key(r))).map((r) => m1.get(key(r)).score - r.score);
    const card = Object.values(scen).flatMap((s) => s.cards ?? []).find((c) => c.id === id);
    p(`| ${id}: "${card?.options[0].label}" vs "${card?.options[1].label}" | ${r0.filter(fired).length}/${r0.length} | ${f1(mean(r0.filter(fired).map((r) => r.score)))} | ${f1(mean(r1.filter(fired).map((r) => r.score)))} | ${d.length ? `${mean(d) >= 0 ? '+' : ''}${f1(mean(d))} (±${f1(1.96 * sd(d) / Math.sqrt(d.length))})` : '-'} |`);
  }
}
console.log(out.join('\n'));
