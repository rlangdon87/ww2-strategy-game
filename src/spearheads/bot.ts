// A simple German player for tests and balance sims (not used by the page).
import { State, Group, Plan, planMove, reachable, doMove, digIn, passDay, whoNext, runAllies, rings, safeAt, DIG_HOURS, DAY_HOURS, POINTS } from './model';
import { Cell, dist, coast, cellAt } from './map';

const GOAL: Record<string, [number, number]> = { g: [214, 470], r: [328, 517], h: [403, 423] };

function trappedAfter(s: State, p: Plan): number {
  const g = p.group, old = { cell: g.cell, trail: g.trail };
  g.trail = [...g.trail, ...p.path.slice(1)]; g.cell = p.path[p.path.length - 1];
  const n = rings(s).reduce((t, r) => t + r.armies.length, 0);
  g.trail = old.trail; g.cell = old.cell;
  return n;
}

function value(s: State, p: Plan, before: number, style: string): number {
  const g = p.group;
  if (p.target && p.odds) {
    if (p.odds.result === 'lose') return -10;
    const sure = p.odds.result === 'win' ? 1 : 0.4;
    if (p.target.broken) return sure * (p.finish === 'surrender' ? 12 : 7);
    const follow = s.groups.some((x) => x !== g && !x.spent);
    return sure * (4 + (follow ? 3 : 0) + (style === 'cities' && p.target.guard ? 2 : 0));
  }
  const goal = cellAt(...(GOAL[g.id] ?? GOAL.g));
  const to = p.path[p.path.length - 1];
  let v = (dist(g.cell, goal) - dist(to, goal)) * 0.6 - p.hours * 0.25 + p.takes.length * (style === 'cities' ? 3 : 1.5);
  if (style !== 'cities') v += (trappedAfter(s, p) - before) * 6 + (coast[to] ? 1 : 0);
  return v;
}

/** Play Germany's moves until it is the Allies' turn or the day is done. */
export function botTurn(s: State, style = 'mixed'): void {
  let guard = 0;
  while (whoNext(s) === 'de' && guard++ < 30) {
    const before = rings(s).reduce((t, r) => t + r.armies.length, 0);
    let best: { v: number; act: () => void } | null = null;
    for (const g of s.groups) {
      if (g.spent) continue;
      const stretched = g.trail.filter((_, i) => !safeAt(g, i)).length;
      if ((g.cut !== null || stretched > 7) && s.hours.de + DIG_HOURS <= DAY_HOURS) {
        const v = g.cut !== null ? 6 : 2.5;
        if (!best || v > best.v) best = { v, act: () => digIn(s, g) };
      }
      for (const k of reachable(s, g) as Cell[]) {
        const p = planMove(s, g, k);
        if (!p || s.hours.de + p.hours > DAY_HOURS) continue;
        const v = value(s, p, before, style);
        if (!best || v > best.v) best = { v, act: () => doMove(s, p) };
      }
    }
    if (!best || best.v <= 0.5) { passDay(s, 'de'); break; }
    best.act();
  }
}

/** Play a whole battle with the bot; returns the final state. */
export function playOut(s: State, style = 'mixed'): State {
  let guard = 0;
  while (!s.over && guard++ < 400) {
    if (whoNext(s) === 'de') botTurn(s, style);
    runAllies(s);
  }
  return s;
}
export { POINTS };
