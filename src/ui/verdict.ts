// History's verdict: the end of the battle set against what really happened in 1940.
// Reads scenario.history = { taken: { place: turn Germany took it in 1940 }, front?: { turn: hexKey[] } }
// (written by the history thread). With no history data the end screen simply leaves this out.
import { score } from '../engine/game';
import { type Hex, distance, hexKey } from '../engine/hex';
import type { GameState, Side } from '../engine/types';
import type { World } from '../engine/world';
import { daysPerTurn } from './clarity';
import { type UI, dateOf, geo, marks, viewer } from './core';
import { readingLink } from './reading';

// A turn's days, like "15–17 May": history records the turn a place fell, not the day, so the verdict gives the
// turn's span (history thread, round 11 historian: "Montcornet fell on 15 May" when it fell on 16 May).
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function dayOf(text: string | undefined): Date | null {
  const m = text?.match(/^(\d{1,2})\s+([A-Za-z]{3})/);
  const mon = m ? MONTHS.indexOf(m[2][0].toUpperCase() + m[2].slice(1, 3).toLowerCase()) : -1;
  return m && mon >= 0 ? new Date(Date.UTC(1940, mon, Number(m[1]))) : null;
}
export function turnSpan(world: World, turn: number): string {
  const dates = world.scenario.dates;
  const start = dayOf(dates?.[turn - 1]);
  if (!dates || !start) return dateOf(world, turn);
  const next = dayOf(dates[turn]);
  const prev = dayOf(dates[turn - 2]);
  // The last turn lasts as long as the one before it.
  const len = next ? Math.round((+next - +start) / 864e5) : prev ? Math.round((+start - +prev) / 864e5) : 1;
  if (len <= 1) return dateOf(world, turn);
  const end = new Date(+start + (len - 1) * 864e5);
  const sm = MONTHS[start.getUTCMonth()], em = MONTHS[end.getUTCMonth()];
  return sm === em ? `${start.getUTCDate()}–${end.getUTCDate()} ${em}` : `${start.getUTCDate()} ${sm}–${end.getUTCDate()} ${em}`;
}

export interface History {
  taken: Record<string, number>;
  front?: Record<string, string[]>;
  // 1940's cost (history thread, PR 67): men lost per side, the sea evacuation and the turns nations surrendered.
  losses?: { text?: string };
  evacuated?: Record<string, { men: number; turns: [number, number] }>;
  surrendered?: Record<string, number>;
}

export function historyOf(world: World): History | null {
  const h = (world.scenario as { history?: History }).history;
  return h && h.taken && typeof h.taken === 'object' ? h : null;
}

export interface PlaceRace {
  name: string;
  vp: number;
  then: number | null; // turn Germany took it in 1940, null if it held out through the battle's dates
  you: number | null; // turn Germany first took it in this game
  held: boolean; // in German hands at the end
}

export interface Verdict {
  side: Side; // whose eyes: the player against the computer; Germany in a two-player game
  you: boolean; // false in a two-player game: the words say "Germany", not "you"
  lastTurn: number;
  rows: PlaceRace[];
  due: number; // places 1940's Germany had taken by the last turn played
  took: number; // of those, how many fell in this game too
  sooner: number; later: number; missed: number;
  beyond: string[]; // places taken here that held out in 1940
  tone: 'good' | 'even' | 'bad'; // for the player
  headline: string;
  line: string;
}

const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The turn Germany first took each place, from the log. A city taken on the battle's last move goes back
// (the last-move rule), so a first capture undone that way doesn't count.
export function firstTaken(world: World, game: GameState): Map<string, number> {
  const ger = world.scenario.sides.german.name;
  const out = new Map<string, number>();
  for (const p of world.scenario.places) {
    const took = new RegExp(`^${escRe(ger)} (captures|capture|retakes|retake) ${escRe(p.name)}\\.`);
    const undone = new RegExp(`^${escRe(p.name)} was taken on the last move`);
    for (const l of game.log) {
      if (took.test(l.text) && !out.has(p.name)) out.set(p.name, l.turn);
      else if (undone.test(l.text) && out.get(p.name) === l.turn && game.owners[hexKey(p.hex!)] !== 'german') out.delete(p.name);
    }
  }
  return out;
}

export function lastTurnOf(world: World, game: GameState): number {
  return Math.max(1, Math.min(game.turn, world.scenario.turns));
}

export function verdictOf(world: World, game: GameState): Verdict | null {
  const h = historyOf(world);
  if (!h) return null;
  const sc = world.scenario, T = lastTurnOf(world, game);
  const first = firstTaken(world, game);
  const rows: PlaceRace[] = [];
  for (const p of sc.places) {
    if (p.owner !== 'allied' || !p.hex) continue;
    const t = h.taken[p.name];
    const then = typeof t === 'number' && t <= sc.turns ? t : null;
    const you = first.get(p.name) ?? null;
    if (then === null && you === null) continue;
    rows.push({ name: p.name, vp: p.vp, then, you, held: game.owners[hexKey(p.hex)] === 'german' });
  }
  if (!rows.length) return null;
  const due = rows.filter((r) => r.then !== null && r.then <= T);
  const sooner = due.filter((r) => r.you !== null && r.you < r.then!);
  const later = due.filter((r) => r.you !== null && r.you > r.then!);
  const missed = due.filter((r) => r.you === null);
  const beyond = rows.filter((r) => r.you !== null && (r.then === null || r.then > T));
  // Germany's pace against 1940, in turns: each place taken sooner or later counts its gap; a place that never
  // fell counts the turns from its 1940 date to the end; a place that held out in 1940 counts the turns it was held.
  const pace = due.reduce((n, r) => n + (r.you === null ? -(T + 1 - r.then!) : r.then! - r.you), 0) + beyond.reduce((n, r) => n + (T + 1 - r.you!), 0);
  const side: Side = game.ai ? viewer(game) : 'german';
  const you = !!game.ai;
  const forMe = side === 'german' ? pace : -pace;
  const tone = forMe > 0 ? 'good' : forMe < 0 ? 'bad' : 'even';
  const d = daysPerTurn(world);
  const gap = (n: number) => (d ? `${n * d} day${n * d === 1 ? '' : 's'}` : `${n} turn${n === 1 ? '' : 's'}`);
  const best = (list: PlaceRace[], by: (r: PlaceRace) => number) => [...list].sort((a, b) => by(b) - by(a) || b.vp - a.vp)[0];
  const names = (list: PlaceRace[]) => {
    const n = list.map((r) => r.name).slice(0, 2);
    return n.length > 1 ? `${n[0]} and ${n[1]}` : n[0];
  };
  const G = you && side === 'german' ? 'You' : 'Germany';
  const lower = (t: string) => (t.startsWith('You ') ? `you ${t.slice(4)}` : t);
  // One fact that went Germany's way and one that didn't, each the biggest of its kind.
  const gerGood = sooner.length ? (() => { const r = best(sooner, (x) => x.then! - x.you!); return `${G} took ${r.name} ${gap(r.then! - r.you!)} sooner than in 1940`; })()
    : beyond.length ? `${G} took ${names(beyond)}, which held out in 1940` : '';
  const gerBad = missed.length ? (side === 'german' ? (() => { const r = [...missed].sort((a, b) => b.vp - a.vp || a.then! - b.then!)[0]; return `${r.name} fell ${turnSpan(world, r.then!)} in 1940, but not to ${you ? 'you' : 'Germany'}`; })() : `You held ${names([...missed].sort((a, b) => b.vp - a.vp || a.then! - b.then!))}, which fell in 1940`)
    : later.length ? (() => { const r = best(later, (x) => x.you! - x.then!); return side === 'german' ? `${G} took ${r.name} ${gap(r.you! - r.then!)} later than in 1940` : `Germany reached ${r.name} ${gap(r.you! - r.then!)} later than in 1940`; })() : '';
  const [mine, theirs] = side === 'german' ? [gerGood, gerBad] : [gerBad, gerGood];
  let headline: string, line: string;
  if (side === 'german') headline = pace > 0 ? 'Ahead of 1940' : pace < 0 ? 'Behind 1940' : "On 1940's pace";
  else headline = forMe > 0 ? 'Better than 1940' : forMe < 0 ? 'Worse than 1940' : 'Much as in 1940';
  const lead = tone === 'bad' ? theirs : mine, other = tone === 'bad' ? mine : theirs;
  if (!lead && !other) line = 'Germany took each place when it did in 1940.';
  else if (!lead || !other) line = `${lead || other}.`;
  else line = `${lead}, ${tone === 'even' ? 'but' : 'though'} ${lower(other).replace(/ than in 1940$/, '')}.`;
  return { side, you, lastTurn: T, rows, due: due.length, took: due.length - missed.length, sooner: sooner.length, later: later.length, missed: missed.length, beyond: beyond.map((r) => r.name), tone, headline, line };
}

// ---------- the cost, against 1940 ----------

// One line each: what it cost in this game, and in 1940. Losses always; a surrender or an evacuation only when
// 1940 had one within the battle's dates (or this game did).
export interface CostLine { kind: 'losses' | 'surrender' | 'sea'; label: string; you: string; then: string }
const LOG_TURN = (game: GameState, re: RegExp): number[] => game.log.filter((l) => re.test(l.text)).map((l) => l.turn);
// From the first turn's first day to the last turn's last day: "26 May–4 Jun".
function span(world: World, turns: number[]): string {
  if (!turns.length) return '';
  const a = turnSpan(world, turns[0]), b = turnSpan(world, turns[turns.length - 1]);
  if (a === b) return a;
  const [a0, a1] = a.split('–');
  const from = a1 && !/\s/.test(a0) ? `${a0} ${a1.replace(/^\d+\s*/, '')}` : a0;
  return `${from}–${b.split('–').pop()}`;
}
const thousands = (n: number) => n.toLocaleString('en-GB');
export function costOf(world: World, game: GameState): CostLine[] {
  const h = historyOf(world);
  if (!h) return [];
  const sc = world.scenario, T = sc.turns;
  const G = sc.sides.german.name, A = sc.sides.allied.name;
  const out: CostLine[] = [];
  const pocketed = game.pocketed?.allied ?? 0;
  if (h.losses?.text) out.push({ kind: 'losses', label: 'Losses', you: `${G} lost ${game.stepsLost.german} strength, ${A === 'Allies' ? 'the Allies' : A} ${game.stepsLost.allied}${pocketed ? ` (${pocketed} unit${pocketed > 1 ? 's' : ''} surrendered in pockets)` : ''}.`, then: h.losses.text.replace(/^In 1940,? (\w)/, (_, c: string) => c.toUpperCase()) });
  for (const n of sc.surrender ?? []) {
    const then = h.surrendered?.[n.nation];
    const you = LOG_TURN(game, new RegExp(`^${escRe(n.name)} surrenders\\.`))[0];
    if ((then === undefined || then > T) && you === undefined) continue;
    out.push({ kind: 'surrender', label: n.name.replace(/^The /, ''), you: you !== undefined ? `Surrendered ${turnSpan(world, you)}.` : 'Fought on to the end.', then: then !== undefined && then <= T ? `Surrendered ${turnSpan(world, then)}.` : 'Fought on past these dates.' });
  }
  for (const [port, e] of Object.entries(h.evacuated ?? {})) {
    const turns = LOG_TURN(game, new RegExp(`^Evacuation from ${escRe(port)}:`));
    if (e.turns[0] > T && !turns.length) continue;
    const saved = game.evacuatedSteps ?? 0;
    out.push({ kind: 'sea', label: `By sea from ${port}`, you: turns.length ? `${saved} strength taken off, ${span(world, turns)}.` : 'Nobody was taken off.', then: `${thousands(e.men)} men taken off, ${span(world, [e.turns[0], Math.min(e.turns[1], T)])}.` });
  }
  return out;
}

function costHtml(world: World, game: GameState, v: Verdict): string {
  const lines = costOf(world, game);
  if (!lines.length) return '';
  const who = v.you ? 'Your battle' : 'This battle';
  return `<details class="vd-cost"><summary>The cost, against 1940</summary>
    <div class="vd-cost-rows">${lines.map((l) => `<div class="vd-cost-row"><b>${l.label}</b><span><i>${who}:</i> ${l.you}</span><span><i>1940:</i> ${l.then}</span></div>`).join('')}</div></details>`;
}

// ---------- the end-screen panel ----------

const MAX_ROWS = 8;

// The rows worth showing: the biggest prizes first, then shown in the order they fell.
function shownRows(v: Verdict, all: boolean): PlaceRace[] {
  const pick = all ? v.rows : [...v.rows].sort((a, b) => b.vp - a.vp || (a.then ?? 99) - (b.then ?? 99)).slice(0, MAX_ROWS);
  return [...pick].sort((a, b) => (a.then ?? a.you ?? 99) - (b.then ?? b.you ?? 99) || (a.you ?? 99) - (b.you ?? 99));
}

function rowDiff(world: World, v: Verdict, r: PlaceRace): { cls: string; text: string } {
  const d = daysPerTurn(world);
  const gap = (n: number) => (d ? `${n * d} days` : `${n} turn${n === 1 ? '' : 's'}`);
  const ger = v.side === 'german';
  const good = (b: boolean) => (b === ger ? 'good' : 'bad');
  if (r.then !== null && r.then > v.lastTurn && r.you === null) return { cls: '', text: 'not yet' };
  if (r.you === null) return { cls: good(false), text: ger ? 'not taken' : 'held' };
  if (r.then === null) return { cls: good(true), text: 'beyond 1940' };
  if (r.you < r.then) return { cls: good(true), text: `${gap(r.then - r.you)} sooner` };
  if (r.you > r.then) return { cls: good(false), text: `${gap(r.you - r.then)} later` };
  return { cls: '', text: 'on time' };
}

// What the dot is called: the day Germany took the place in this game.
const youWord = (v: Verdict) => (!v.you ? 'Germany' : v.side === 'german' ? 'You' : 'Your game');

function trackHtml(world: World, v: Verdict, r: PlaceRace, n: number, mySide: Side): string {
  const at = (t: number) => `left:${(((t - 0.5) / n) * 100).toFixed(1)}%`;
  const o: string[] = [];
  const same = r.then !== null && r.then === r.you ? ' same' : '';
  if (r.then !== null) o.push(`<i class="vd-then${same}" style="${at(r.then)}" title="1940: ${turnSpan(world, r.then)}"></i>`);
  if (r.you !== null) {
    const lost = !r.held;
    o.push(`<i class="vd-you ${mySide}${lost ? ' lost' : ''}${same}" style="${at(r.you)}" title="${youWord(v)}: ${turnSpan(world, r.you)}${lost ? ', lost again' : ''}"></i>`);
  }
  return `<span class="vd-track">${o.join('')}</span>`;
}

// Score turn by turn: one line, with the two winning lines dashed behind it.
function scoreChart(ui: UI, v: Verdict): string {
  const world = ui.world!, game = ui.game!, S = marks(world, game);
  const T = v.lastTurn, trail = ui.trail ?? {};
  const pts: [number, number][] = [];
  for (let t = 1; t <= T; t++) {
    const val = t === T ? score(world, game).total : trail[t];
    if (typeof val === 'number') pts.push([t, val]);
  }
  if (pts.length < 2) return '';
  const vals = pts.map((p) => p[1]).concat([S.germanVictoryAt, S.alliedVictoryAt]);
  const lo = Math.min(...vals) - 1, hi = Math.max(...vals) + 1;
  const W = 640, H = 92, L = 6, R = 92, top = 14, bot = 8;
  const x = (t: number) => L + ((t - 1) / Math.max(1, T - 1)) * (W - L - R);
  const y = (s: number) => top + ((hi - s) / (hi - lo)) * (H - top - bot);
  const fmt = (n: number) => `${n > 0 ? '+' : ''}${n}`;
  const line = (s: number, cls: string, label: string) => `<line class="vd-goal ${cls}" x1="${L}" x2="${W - R}" y1="${y(s).toFixed(1)}" y2="${y(s).toFixed(1)}"/><text class="vd-goal-t" x="${W - R + 8}" y="${y(s).toFixed(1)}">${label}</text>`;
  const path = pts.map(([t, s], i) => `${i ? 'L' : 'M'}${x(t).toFixed(1)},${y(s).toFixed(1)}`).join(' ');
  const dots = pts.map(([t, s]) => `<g class="vd-pt"><circle class="hit" cx="${x(t).toFixed(1)}" cy="${y(s).toFixed(1)}" r="10"/><circle cx="${x(t).toFixed(1)}" cy="${y(s).toFixed(1)}" r="4"/><title>Turn ${t}, ${turnSpan(world, t)}: ${fmt(s)}</title></g>`).join('');
  const last = pts[pts.length - 1];
  return `<div class="vd-chart"><div class="vd-sub">Score, turn by turn</div>
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Score by turn: ${pts.map(([t, s]) => `turn ${t} ${fmt(s)}`).join(', ')}">
      ${line(S.germanVictoryAt, 'ger', `${world.scenario.sides.german.name} wins`)}${line(S.alliedVictoryAt, 'all', `${world.scenario.sides.allied.name} win`)}
      <path class="vd-path" d="${path}"/>${dots}
      <text class="vd-end" x="${(x(last[0]) - 8).toFixed(1)}" y="${(y(last[1]) - 8).toFixed(1)}">${fmt(last[1])}</text>
    </svg></div>`;
}

export function renderVerdict(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  const v = verdictOf(world, game);
  if (!v) return '';
  const n = world.scenario.turns;
  const rows = shownRows(v, !!ui.verdictAll);
  const mySide: Side = 'german';
  const every = n > 8 ? 2 : 1;
  const axis = Array.from({ length: n }, (_, i) => i + 1).map((t) => `<span style="left:${(((t - 0.5) / n) * 100).toFixed(1)}%">${(t - 1) % every === 0 ? dateOf(world, t) : ''}</span>`).join('');
  const front = !!historyOf(world)?.front;
  const more = v.rows.length > MAX_ROWS ? `<button class="link" data-action="verdict-all">${ui.verdictAll ? 'Fewer places ▴' : `All ${v.rows.length} places ▸`}</button>` : '';
  return `<div class="hverdict hv-${v.tone}" data-panel="verdict" data-budget="90">
    <div class="vd-h"><span class="vd-seal" aria-hidden="true">1940</span><div><div class="vd-kicker">History's verdict</div><div class="vd-head">${v.headline}</div><div class="vd-line">${v.line}</div></div></div>
    <div class="vd-key"><span><i class="vd-then"></i> 1940</span><span><i class="vd-you ${mySide}"></i> ${youWord(v)}</span><span><i class="vd-you ${mySide} lost"></i> lost again</span></div>
    <div class="vd-rows" style="--n:${n}">
      ${rows.map((r) => { const df = rowDiff(world, v, r); return `<div class="vd-row"><span class="vd-name">${r.name}</span>${trackHtml(world, v, r, n, mySide)}<span class="vd-diff ${df.cls}">${df.text}</span></div>`; }).join('')}
      <div class="vd-row vd-axis-row"><span></span><span class="vd-axis">${axis}</span><span></span></div>
    </div>
    <div class="vd-foot">${more}${readingLink()}${front ? '<button data-action="review" class="vd-map">See the map against 1940 ▸</button>' : ''}</div>
    ${costHtml(world, game, v)}
    ${scoreChart(ui, v)}
  </div>`;
}

// ---------- the 1940 front on the final map ----------

export function frontTurn(world: World, game: GameState): number | null {
  const f = historyOf(world)?.front;
  if (!f) return null;
  const T = lastTurnOf(world, game);
  const ks = Object.keys(f).map(Number).filter((k) => Number.isFinite(k) && k <= T && f[String(k)]?.length);
  return ks.length ? Math.max(...ks) : null;
}

// The real line of contact on the last turn played, as a dashed line through hex centres.
// The data runs line by line, so a jump of more than one hex starts a new stretch.
export function renderFront1940(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  const t = frontTurn(world, game);
  if (t === null) return '';
  const g = geo(world);
  const hexes: Hex[] = historyOf(world)!.front![String(t)].map((k) => k.split(',').map(Number) as Hex).filter((h) => h.length === 2 && h.every(Number.isFinite));
  const runs: Hex[][] = [];
  for (const h of hexes) {
    const run = runs[runs.length - 1];
    if (run && distance(run[run.length - 1], h) <= 1) run.push(h);
    else runs.push([h]);
  }
  const d = runs.filter((r) => r.length > 1).map((r) => r.map((h, i) => { const [x, y] = g.center(h); return `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`; }).join(' ')).join(' ');
  if (!d) return '';
  const w = g.R * 0.32;
  return `<g class="front-1940" pointer-events="none"><path class="f40-halo" d="${d}" style="stroke-width:${(w * 2.4).toFixed(2)}px"/><path class="f40" d="${d}" style="stroke-width:${w.toFixed(2)}px;stroke-dasharray:${(w * 3).toFixed(2)} ${(w * 2).toFixed(2)}"/></g>`;
}
