// The real 1940 front as a ghost on the map (commander play groundwork, round 11.14): where the line of contact stood
// at the end of this turn in 1940, as thin grey dots, and Germany's pace against 1940 in days for the Since card.
// Reads scenario.history.front = { turn: hexKey[] } (history thread: "the rough line of contact at the end of each
// turn"). The same line, for the last turn played, is drawn on the final map for History's verdict.
import { type Hex, distance } from '../engine/hex';
import type { GameState, Side } from '../engine/types';
import type { World } from '../engine/world';
import { daysPerTurn } from './clarity';
import { type UI, geo, viewer } from './core';
import { isGuided } from './guide';
import { firstTaken, historyOf, lastTurnOf, turnSpan } from './verdict';

// The turn whose 1940 line to draw: this turn's, or the last one the history has up to it.
export function frontTurn(world: World, game: GameState): number | null {
  const f = historyOf(world)?.front;
  if (!f) return null;
  const T = lastTurnOf(world, game);
  const ks = Object.keys(f).map(Number).filter((k) => Number.isFinite(k) && k <= T && f[String(k)]?.length);
  return ks.length ? Math.max(...ks) : null;
}

// The line runs hex by hex, so a jump of more than one hex starts a new stretch.
export function frontRuns(world: World, turn: number): Hex[][] {
  const keys = historyOf(world)?.front?.[String(turn)] ?? [];
  const runs: Hex[][] = [];
  for (const k of keys) {
    const h = k.split(',').map(Number) as Hex;
    if (h.length !== 2 || !h.every(Number.isFinite)) continue;
    const run = runs[runs.length - 1];
    if (run && distance(run[run.length - 1], h) <= 1) run.push(h);
    else runs.push([h]);
  }
  return runs.filter((r) => r.length > 1);
}

// The last day of a turn, like "18 May" (a turn of 16-18 May).
export function endDay(world: World, turn: number): string {
  return turnSpan(world, turn).split('–').pop()!.trim();
}

// On the map during play: not in the guided battles (their lesson is Sedan, not 1940's pace) or while picking a plan.
export const ghostOn = (ui: UI): boolean => !!ui.game && !ui.game.gameOver && !isGuided(ui) && ui.overlay !== 'plan';

// Grey dots through the hex centres, over a pale halo so they read on forest and city alike, and a small date tag.
export function renderFront1940(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  const t = frontTurn(world, game);
  if (t === null) return '';
  const runs = frontRuns(world, t);
  if (!runs.length) return '';
  const g = geo(world);
  const d = runs.map((r) => r.map((h, i) => { const [x, y] = g.center(h); return `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`; }).join(' ')).join(' ');
  const w = g.R * 0.2, gap = g.R * 0.6;
  const dots = `stroke-dasharray:0 ${gap.toFixed(2)}`;
  // The tag sits beside the middle of the longest stretch, where the eye already is, rather than at an end off screen.
  const long = runs.reduce((a, b) => (b.length > a.length ? b : a));
  const [tx, ty] = g.center(long[long.length >> 1]);
  const fs = g.R * 0.42;
  return `<g class="front-1940" pointer-events="none"><path class="f40-halo" d="${d}" style="stroke-width:${(w * 1.7).toFixed(2)}px;${dots}"/><path class="f40" d="${d}" style="stroke-width:${w.toFixed(2)}px;${dots}"/>`
    + `<text class="f40-tag" x="${tx.toFixed(1)}" y="${(ty - g.R * 0.8).toFixed(1)}" style="font-size:${fs.toFixed(2)}px">1940 · ${endDay(world, t)}</text></g>`;
}

// Germany's pace against 1940 after `T` turns, in turns (more = Germany ahead): the middle of each place's gap.
// A place taken here and in 1940 counts the turns between; one that fell in 1940 but not here counts at least the
// turns since; one taken here before 1940 took it (or that held out in 1940) counts the turns it was taken early so far.
export function paceVs1940(world: World, game: GameState, T: number): number | null {
  const h = historyOf(world);
  if (!h || T < 1) return null;
  const first = firstTaken(world, game);
  const gaps: number[] = [];
  for (const p of world.scenario.places) {
    if (p.owner !== 'allied' || !p.hex) continue;
    const t = h.taken[p.name];
    const then = typeof t === 'number' && t <= world.scenario.turns ? t : null;
    const took = first.get(p.name);
    const you = took !== undefined && took <= T ? took : null;
    if (then !== null && then <= T) gaps.push(you === null ? -(T + 1 - then) : then - you);
    else if (you !== null) gaps.push(Math.min(then ?? T + 1, T + 1) - you);
  }
  if (!gaps.length) return null;
  gaps.sort((a, b) => a - b);
  const m = gaps.length >> 1;
  return gaps.length % 2 ? gaps[m] : (gaps[m - 1] + gaps[m]) / 2;
}

// One line for the Since card: the pace in days (turns when the scenario has no dates), in the viewer's words.
export function paceLine(world: World, game: GameState): { text: string; tone: 'good' | 'bad' | '' } | null {
  const pace = paceVs1940(world, game, game.turn - 1);
  if (pace === null) return null;
  const per = daysPerTurn(world);
  const n = Math.round(Math.abs(pace) * (per ?? 1));
  const unit = per ? (n === 1 ? 'day' : 'days') : (n === 1 ? 'turn' : 'turns');
  const me: Side = viewer(game);
  const ger = me === 'german';
  if (!n) return { text: ger ? "On 1940's pace" : "Germany is on 1940's pace", tone: '' };
  const ahead = pace > 0;
  const words = `${n} ${unit} ${ahead ? 'ahead of' : 'behind'} 1940`;
  return { text: ger ? words[0].toUpperCase() + words.slice(1) : `Germany is ${words}`, tone: ahead === ger ? 'good' : 'bad' };
}
