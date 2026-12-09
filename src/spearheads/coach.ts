// The guided first minutes: one idea per step, each shown on the map (a glowing target and a "drag here" arrow).
import { State, rings, alive, safeDist, wall, wallWithout, finishKind } from './model';
import { Cell, neighbours, land, cellAt, dist } from './map';

export type Target = [number, number] | { army: string } | { behind: string };
export interface Step {
  big: string; small: string;
  group?: string; // which tank group the arrow starts from
  target?: Target;
  button?: 'end'; // glow this button
  done: (s: State) => boolean;
}

const army = (s: State, id: string) => s.armies.find((a) => a.id === id)!;
const grp = (s: State, id: string) => s.groups.find((g) => g.id === id)!;
const anyRing = (s: State) => rings(s).length > 0 || s.score.rings > 0;

/** Cells on a broken army's way home, next to it: stand here, then hit it, and it surrenders. */
export function wayHomeCells(s: State, id: string, groupId?: string): Cell[] {
  const a = army(s, id);
  if (a.str <= 0) return [];
  const g = groupId ? grp(s, groupId) : null;
  const w = g ? wallWithout(s, g) : wall(s), d = safeDist(s, w);
  return neighbours(a.cell).filter((n) => land[n] && !w[n] && d[n] < d[a.cell] && !alive(s).some((x) => x.cell === n));
}

export function targetCells(s: State, t: Target, groupFor?: string): Cell[] {
  if (Array.isArray(t)) return [cellAt(t[0], t[1])];
  if ('army' in t) { const a = army(s, t.army); return a.str > 0 ? [a.cell] : []; }
  return wayHomeCells(s, t.behind, groupFor);
}

export const COACH: Record<string, Step[]> = {
  ring: [
    { big: 'Cut across their way home', small: 'The blue arrows are how the 2 enemy armies get home. Drag your gold tank onto the glowing circle.', group: 'g', target: [330, 520],
      done: (s) => dist(grp(s, 'g').cell, cellAt(330, 520)) <= 2 || anyRing(s) },
    { big: 'See the gold road behind you?', small: 'Enemy armies can never cross it. Now drag Guderian to the sea to close the gap.', group: 'g', target: [205, 500],
      done: anyRing },
    { big: 'Cut off! They have no way home', small: 'Trapped armies give up after 2 nights. Press End day.', button: 'end',
      done: (s) => s.day > 1 || s.over },
    { big: 'They are weakening', small: 'Press End day once more and they surrender.', button: 'end', done: (s) => s.over },
  ],
  finish: [
    { big: 'Attack the 9th Army', small: 'Drag Guderian onto it. You are stronger: 4 against 3.', group: 'g', target: { army: 'a9' },
      done: (s) => army(s, 'a9').broken || army(s, 'a9').str <= 0 },
    { big: 'Broken! It is running home', small: 'Block its way home: drag Reinhardt onto the glowing spot.', group: 'r', target: { behind: 'a9' },
      done: (s) => army(s, 'a9').str <= 0 || isBehind(s) },
    { big: 'Now hit it', small: 'Drag Reinhardt onto the army. With its way home blocked, it surrenders.', group: 'r', target: { army: 'a9' },
      done: (s) => army(s, 'a9').str <= 0 },
    { big: 'Surrendered!', small: 'Hit from the front, it would only be destroyed (half the points). Press End day.', button: 'end', done: (s) => s.over },
  ],
  sedan: [
    { big: 'Break through at Sedan', small: 'Drag Guderian onto the 2nd Army. Each move uses hours from your 16-hour day.', group: 'g', target: { army: 'a2' },
      done: (s) => army(s, 'a2').broken || army(s, 'a2').str <= 0 || s.day > 1 },
    { big: 'Block its way home', small: 'Bring Reinhardt to the glowing spot, then hit it. (Guderian is tired after attacking.)', group: 'r', target: { behind: 'a2' },
      done: (s) => army(s, 'a2').str <= 0 || s.day > 1 || wayHomeCells(s, 'a2').length === 0 },
    { big: 'From now on, the enemy fights back', small: 'They move after you. Dotted roads are stretched: they can cut them. Dig in to make them solid.',
      done: (s) => s.day > 1 },
    { big: 'Cut off Belgium', small: 'Reach the sea near Abbeville to trap the armies in the north. Cities your solid roads reach also score.', target: [214, 470],
      done: (s) => anyRing(s) || s.day >= 5 },
  ],
};

/** True when Reinhardt stands on the 9th Army's way home (lesson 2). */
function isBehind(s: State): boolean {
  const r = grp(s, 'r'), a = army(s, 'a9');
  return a.str > 0 && dist(r.cell, a.cell) === 1 && finishKind(s, a, r.cell, r) === 'surrender';
}
