// Spearheads on the clock: the rules. Plain logic, no DOM, so tests and sims can play whole battles.
//
// You (Germany) drag tank groups. Every move lays a supply trail behind the group. Trails are walls the Allies
// can't cross, so joining a trail to the coast or to your own ground traps the armies on the far side (a ring).
// Trails your foot soldiers have reached are safe (solid); the rest are stretched (dashed) and an Allied army
// nearby can cut them. Both sides spend hours from a 16-hour day; whoever has spent fewer hours moves next.
//
// The three fates of a broken army: hit an army hard enough and it breaks and falls back. Hit it again the same
// day with another group: from behind it surrenders (full points), from the front it is destroyed (half points).
// Leave it alone and it recovers overnight. Its city falls only when the army is finished.

import {
  N, Cell, land, germany, coast, safety, neighbours, dist, center, cellAt, RIVERS, CITIES, City,
} from './map';

export const DAY_HOURS = 16;
export const MAX_STEPS = 8; // cells per move
export const MAX_STEPS_CUT = 4; // a group whose trail is cut moves at most this far
export const RESERVE_REACH = 4;
export const RESERVE_REACH_DELAYED = 2;
export const AIR_BONUS = 2;
export const CUT_PENALTY = 2;
export const DIG_HOURS = 3;
export const FOOT_PER_NIGHT = 4;
export const POINTS = { ring: 4, surrender: 4, destroyed: 2, city: 2 };

export type Nat = 'fr' | 'uk' | 'be';
export interface Group {
  id: string; name: string; cell: Cell; str: number; maxStr: number;
  trail: Cell[]; // from the start cell to the group's cell
  foot: number; // trail cells [0, foot) are safe
  cut: number | null; // trail index the enemy cut, or null
  spent: boolean;
}
export interface Army {
  id: string; name: string; nat: Nat; cell: Cell; str: number;
  guard: string | null; // city it stands on and holds
  broken: boolean; acted: boolean; trappedDays: number;
  /** Cell it fell back from when it broke (to draw the retreat arrow). */
  brokeFrom: Cell | null;
}
export interface Reserve {
  id: string; name: string; cell: Cell; str: number; used: boolean; moved: boolean;
  /** Why it is where it is, e.g. "they feared Sedan". */
  why: string; seen: boolean;
}
export type EvKind = 'move' | 'break' | 'repulse' | 'surrender' | 'destroyed' | 'cut' | 'retreat' | 'reserve' |
  'ring' | 'sea' | 'city' | 'dig' | 'day' | 'air' | 'recover' | 'end';
export interface Ev { kind: EvKind; text: string; cell?: Cell; side: 'de' | 'al' | 'both'; day: number }

export interface Battle {
  id: string; title: string; blurb: string; days: number;
  groups: { id: string; name: string; at: [number, number]; str: number; via?: [number, number][] }[];
  armies: { id: string; name: string; nat: Nat; at: [number, number]; str: number; city?: string }[];
  reserves: { id: string; name: string; at: [number, number]; str: number }[];
  /** Score marks: [win, big win]. */
  marks: [number, number];
  /** Tips shown in order while the battle is new (tutorials). */
  tips?: string[];
  alliesActive?: boolean; // false = Allied armies don't counter-strike (battle 1)
  noSea?: boolean; // rings on the coast don't leak (battle 1)
  noCities?: boolean; // lessons: cities don't score
}

export interface State {
  battle: Battle; day: number; days: number;
  hours: { de: number; al: number }; passed: { de: boolean; al: boolean };
  groups: Group[]; armies: Army[]; reserves: Reserve[];
  air: { used: boolean; mode: 'support' | 'delay' | null };
  held: Set<string>; startHeld: Set<string>;
  score: { rings: number; surrendered: number; destroyed: number; cities: number };
  log: Ev[]; seed: number; over: boolean;
  /** Start ground the Allies can't cross (Germany and the Ardennes east of the Meuse). */
  control: boolean[];
}

// ---------- geometry helpers ----------
function segX(a: [number, number], b: [number, number], c: [number, number], d: [number, number]): boolean {
  const o = (p: [number, number], q: [number, number], r: [number, number]) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  return (o(a, b, c) > 0) !== (o(a, b, d) > 0) && (o(c, d, a) > 0) !== (o(c, d, b) > 0);
}
const riverCache = new Map<number, boolean>();
/** True if the step between two neighbouring cells crosses a river. */
export function crossesRiver(a: Cell, b: Cell): boolean {
  const key = a < b ? a * N + b : b * N + a;
  let v = riverCache.get(key);
  if (v === undefined) {
    const p = center(a), q = center(b);
    v = RIVERS.some((r) => r.some((pt, i) => i > 0 && segX(p, q, r[i - 1], pt)));
    riverCache.set(key, v);
  }
  return v;
}
function meuseX(y: number): number {
  const m = RIVERS[0];
  if (y <= m[0][1]) return m[0][0];
  for (let i = 1; i < m.length; i++) if (y <= m[i][1]) {
    const [x1, y1] = m[i - 1], [x2, y2] = m[i];
    return x1 + ((x2 - x1) * (y - y1)) / (y2 - y1);
  }
  return m[m.length - 1][0];
}
export function startControl(): boolean[] {
  const c: boolean[] = [];
  for (let k = 0; k < N; k++) {
    const [x, y] = center(k);
    c[k] = land[k] && (germany[k] || (y > 280 && y < 650 && x > meuseX(y) + 12));
  }
  return c;
}
export const cityAtCell = (k: Cell): City | undefined => CITIES.find((c) => cellAt(c.x, c.y) === k);

/** A trail already laid before the battle: shortest land paths through the given points. */
export function laidTrail(pts: [number, number][]): Cell[] {
  const cells = [cellAt(...pts[0])];
  for (let i = 1; i < pts.length; i++) {
    const from = cells[cells.length - 1], to = cellAt(...pts[i]);
    const parent = new Map<Cell, Cell>([[from, from]]);
    const q = [from];
    for (let j = 0; j < q.length && !parent.has(to); j++) for (const n of neighbours(q[j])) if (land[n] && !parent.has(n)) { parent.set(n, q[j]); q.push(n); }
    const seg: Cell[] = [];
    for (let k = to; k !== from; k = parent.get(k)!) seg.unshift(k);
    cells.push(...seg);
  }
  return cells;
}

// ---------- random ----------
export function rand(s: State): number {
  s.seed = (s.seed + 0x6d2b79f5) | 0;
  let t = s.seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

// ---------- setup ----------
export function newGame(b: Battle, seed = 1): State {
  const control = startControl();
  const startHeld = new Set(CITIES.filter((c) => control[cellAt(c.x, c.y)]).map((c) => c.name));
  const s: State = {
    battle: b, day: 1, days: b.days, hours: { de: 0, al: 0 }, passed: { de: false, al: false },
    groups: b.groups.map((g) => {
      const trail = g.via ? laidTrail([...g.via, g.at]) : [cellAt(...g.at)];
      const cell = trail[trail.length - 1];
      return { id: g.id, name: g.name, cell, str: g.str, maxStr: g.str, trail, foot: trail.length, cut: null, spent: false };
    }),
    armies: b.armies.map((a) => ({
      id: a.id, name: a.name, nat: a.nat, cell: a.city ? cellAt(CITIES.find((c) => c.name === a.city)!.x, CITIES.find((c) => c.name === a.city)!.y) : cellAt(...a.at),
      str: a.str, guard: a.city ?? null, broken: false, acted: false, trappedDays: 0, brokeFrom: null,
    })),
    reserves: b.reserves.map((r) => ({ id: r.id, name: r.name, cell: cellAt(...r.at), str: r.str, used: false, moved: false, why: 'it was close by', seen: false })),
    air: { used: false, mode: null }, held: new Set(startHeld), startHeld,
    score: { rings: 0, surrendered: 0, destroyed: 0, cities: 0 }, log: [], seed, over: false, control,
  };
  return s;
}

// ---------- walls, rings, supply ----------
/** Cells the Allies can't enter: start ground, tank groups, and trails up to any cut. */
export function wall(s: State): boolean[] {
  const w = s.control.slice();
  for (const g of s.groups) {
    w[g.cell] = true;
    const end = g.cut === null ? g.trail.length : g.cut;
    for (let i = 0; i < end; i++) w[g.trail[i]] = true;
    if (g.cut !== null) for (let i = g.cut + 1; i < g.trail.length; i++) w[g.trail[i]] = true;
  }
  return w;
}
/** Steps from each cell to safety for the Allies (Infinity = trapped). */
export function safeDist(s: State, w = wall(s)): number[] {
  const d = new Array<number>(N).fill(Infinity);
  const q: Cell[] = [];
  for (let k = 0; k < N; k++) if (safety[k] && !w[k]) { d[k] = 0; q.push(k); }
  for (let i = 0; i < q.length; i++) {
    const k = q[i];
    for (const n of neighbours(k)) if (land[n] && !w[n] && d[n] === Infinity) { d[n] = d[k] + 1; q.push(n); }
  }
  return d;
}
/** Allied-side region (cells reachable without crossing a wall) from a cell. */
export function region(s: State, from: Cell, w = wall(s)): Set<Cell> {
  const seen = new Set<Cell>([from]);
  const q = [from];
  for (let i = 0; i < q.length; i++) for (const n of neighbours(q[i])) if (land[n] && !w[n] && !seen.has(n)) { seen.add(n); q.push(n); }
  return seen;
}
export interface Ring { cells: Set<Cell>; armies: Army[]; coastal: boolean }
export function rings(s: State): Ring[] {
  const w = wall(s), d = safeDist(s, w);
  const out: Ring[] = [];
  const done = new Set<Cell>();
  for (const a of alive(s)) {
    if (d[a.cell] !== Infinity || done.has(a.cell)) continue;
    const cells = region(s, a.cell, w);
    cells.forEach((c) => done.add(c));
    out.push({ cells, armies: alive(s).filter((x) => cells.has(x.cell)), coastal: [...cells].some((c) => coast[c]) });
  }
  return out;
}
export const alive = (s: State) => s.armies.filter((a) => a.str > 0);
export const supplied = (g: Group) => g.cut === null;
export const safeAt = (g: Group, i: number) => i < g.foot && (g.cut === null || i < g.cut);

// ---------- German movement ----------
export interface Plan {
  group: Group; path: Cell[]; hours: number; rivers: number;
  target: Army | null; // attack or finish this army
  finish: 'surrender' | 'destroyed' | null; // when target is broken
  odds: Odds | null;
  takes: string[]; // cities taken on the way
}
export interface Odds {
  you: number; them: number; themMax: number; reserves: Reserve[];
  result: 'win' | 'lose' | 'depends';
}

function occupiedByGroup(s: State, k: Cell, except?: Group) { return s.groups.some((g) => g !== except && g.cell === k); }
function armyAt(s: State, k: Cell) { return alive(s).find((a) => a.cell === k); }

/** BFS reach for a group: parent links and distance. */
export function reach(s: State, g: Group): { dist: Map<Cell, number>; parent: Map<Cell, Cell> } {
  const max = supplied(g) ? MAX_STEPS : MAX_STEPS_CUT;
  const distm = new Map<Cell, number>([[g.cell, 0]]), parent = new Map<Cell, Cell>();
  const q = [g.cell];
  for (let i = 0; i < q.length; i++) {
    const k = q[i], dk = distm.get(k)!;
    if (dk >= max) continue;
    if (k !== g.cell && armyAt(s, k)) continue; // can't pass through an army
    for (const n of neighbours(k)) {
      if (!land[n] || distm.has(n)) continue;
      if (occupiedByGroup(s, n, g)) continue;
      distm.set(n, dk + 1); parent.set(n, k); q.push(n);
    }
  }
  return { dist: distm, parent };
}

export function reserveReach(s: State) { return s.air.mode === 'delay' ? RESERVE_REACH_DELAYED : RESERVE_REACH; }
/** Reserves that could join a fight at this army (same side of every wall, in reach, not used today). */
export function reservesFor(s: State, a: Army, w = wall(s)): Reserve[] {
  const reg = region(s, a.cell, w);
  return s.reserves.filter((r) => r.str > 0 && !r.used && dist(r.cell, a.cell) <= reserveReach(s) && reg.has(r.cell))
    .sort((x, y) => dist(x.cell, a.cell) - dist(y.cell, a.cell));
}

/** Behind (on its way out) = it surrenders; in front = destroyed. A trapped army always surrenders. */
export function finishKind(s: State, a: Army, from: Cell, g: Group): 'surrender' | 'destroyed' {
  const w = wall(s);
  if (safeDist(s, w)[a.cell] === Infinity) return 'surrender';
  // Judge "behind" as if the attacking group and its own road weren't there, so it matches the way home you saw.
  return safeDist(s, wallWithout(s, g))[from] < safeDist(s, wallWithout(s, g))[a.cell] ? 'surrender' : 'destroyed';
}

/** Walls with one group (and its road) taken away. */
export function wallWithout(s: State, g: Group): boolean[] {
  const w = s.control.slice();
  for (const o of s.groups) {
    if (o === g) continue;
    w[o.cell] = true;
    o.trail.forEach((k, i) => { if (o.cut === null || i !== o.cut) w[k] = true; });
  }
  return w;
}
export function attackStrength(s: State, g: Group) {
  return g.str + (supplied(g) ? 0 : -CUT_PENALTY) + (s.air.mode === 'support' && !s.air.used ? AIR_BONUS : 0);
}

export function planMove(s: State, g: Group, to: Cell): Plan | null {
  if (g.spent || s.over) return null;
  const { dist: dm, parent } = reach(s, g);
  if (!dm.has(to) || to === g.cell) return null;
  const path: Cell[] = [to];
  while (path[0] !== g.cell) path.unshift(parent.get(path[0])!);
  let rivers = 0;
  for (let i = 1; i < path.length; i++) if (crossesRiver(path[i - 1], path[i])) rivers++;
  const steps = path.length - 1;
  const target = armyAt(s, to) ?? null;
  const hours = 2 + Math.ceil(steps / 2) + 2 * rivers;
  let finish: Plan['finish'] = null, odds: Odds | null = null;
  const w = wall(s);
  if (target) {
    const rs = reservesFor(s, target, w);
    const you = attackStrength(s, g);
    if (target.broken) {
      finish = finishKind(s, target, path[path.length - 2], g);
      const them = 1, themMax = 1 + rs.reduce((t, r) => t + r.str, 0);
      odds = { you, them, themMax, reserves: rs, result: you > themMax ? 'win' : you <= them ? 'lose' : 'depends' };
    } else {
      const them = target.str, themMax = them + rs.reduce((t, r) => t + r.str, 0);
      odds = { you, them, themMax, reserves: rs, result: you > themMax ? 'win' : you <= them ? 'lose' : 'depends' };
    }
  }
  const takes: string[] = [];
  const passes = target ? path.slice(1, -1) : path.slice(1);
  for (const k of passes) { const c = cityAtCell(k); if (c && !s.held.has(c.name) && !armyAt(s, k)) takes.push(c.name); }
  return { group: g, path, hours, rivers, target, finish, odds, takes };
}

/** Cells a group could end a move on this turn (for highlighting reach). */
export function reachable(s: State, g: Group): Cell[] {
  if (g.spent) return [];
  const left = DAY_HOURS - s.hours.de;
  const { dist: dm } = reach(s, g);
  const out: Cell[] = [];
  for (const [k, d] of dm) if (k !== g.cell && 2 + Math.ceil(d / 2) <= left) out.push(k);
  return out;
}

function log(s: State, kind: EvKind, text: string, side: Ev['side'], cell?: Cell) { s.log.push({ kind, text, side, cell, day: s.day }); }

function takeCity(s: State, name: string) {
  if (s.held.has(name)) return;
  s.held.add(name);
  const c = CITIES.find((x) => x.name === name)!;
  log(s, 'city', `You took ${name}.`, 'de', cellAt(c.x, c.y));
}

/** Allied AI picks which reserves join: only enough to hold, and none if even all can't. */
function chooseJoin(you: number, base: number, rs: Reserve[]): Reserve[] {
  const all = base + rs.reduce((t, r) => t + r.str, 0);
  if (all < you) return [];
  const out: Reserve[] = [];
  let t = base;
  for (const r of rs) { if (t >= you) break; out.push(r); t += r.str; }
  return t >= you ? out : [];
}

/** Carry out a German move (and any attack at its end). Returns the events it caused. */
export function doMove(s: State, p: Plan): Ev[] {
  const before = s.log.length;
  const g = p.group;
  if (s.hours.de + p.hours > DAY_HOURS) return [];
  s.hours.de += p.hours;
  const walk = p.target ? p.path.slice(0, -1) : p.path;
  for (const k of walk.slice(1)) g.trail.push(k);
  g.cell = walk[walk.length - 1];
  for (const c of p.takes) takeCity(s, c);
  if (!p.target) {
    log(s, 'move', `${g.name} moved to ${placeName(g.cell)} (${p.hours} h).`, 'de', g.cell);
  } else {
    const a = p.target;
    const w = wall(s);
    const rs = reservesFor(s, a, w);
    const you = attackStrength(s, g);
    if (s.air.mode === 'support' && !s.air.used) s.air.used = true;
    const base = a.broken ? 1 : a.str;
    const join = chooseJoin(you, base, rs);
    for (const r of join) {
      r.used = true; r.seen = true;
      log(s, 'reserve', `${r.name} joined the fight at ${placeName(a.cell)}: ${r.why}.`, 'al', r.cell);
    }
    const them = base + join.reduce((t, r) => t + r.str, 0);
    g.spent = true;
    if (you > them) {
      if (a.broken) {
        finishArmy(s, a, finishKind(s, a, p.path[p.path.length - 2], g));
        g.trail.push(a.cell); g.cell = a.cell;
      } else {
        breakArmy(s, a, g);
      }
    } else {
      g.str = Math.max(1, g.str - 1);
      log(s, 'repulse', `${g.name} was thrown back at ${placeName(a.cell)} (${you} vs ${them}).`, 'de', a.cell);
    }
  }
  afterAction(s);
  return s.log.slice(before);
}

export function placeName(k: Cell): string {
  const [x, y] = center(k);
  let best = CITIES[0], bd = Infinity;
  for (const c of CITIES) { const d = (c.x - x) ** 2 + (c.y - y) ** 2; if (d < bd) { bd = d; best = c; } }
  return bd < 30 * 30 ? best.name : `near ${best.name}`;
}

function breakArmy(s: State, a: Army, g: Group) {
  a.broken = true; a.brokeFrom = a.cell;
  // Fall back up to 2 cells toward safety, away from the attacker.
  const w = wall(s); w[a.cell] = false;
  const d = safeDist(s, w);
  let at = a.cell;
  for (let i = 0; i < 2; i++) {
    const opts = neighbours(at).filter((n) => land[n] && !w[n] && d[n] < d[at] && !armyAt(s, n) && !s.groups.some((x) => x.cell === n));
    if (!opts.length) break;
    opts.sort((x, y) => d[x] - d[y] || dist(y, g.cell) - dist(x, g.cell));
    at = opts[0];
  }
  a.cell = at;
  log(s, 'break', `${g.name} broke the ${a.name}. It is running home. Block its way home and hit it again today.`, 'de', at);
}

function finishArmy(s: State, a: Army, how: 'surrender' | 'destroyed') {
  const pts = how === 'surrender' ? POINTS.surrender : POINTS.destroyed;
  if (how === 'surrender') s.score.surrendered += pts; else s.score.destroyed += pts;
  log(s, how, how === 'surrender'
    ? `The ${a.name} surrendered: you blocked its way home. +${pts}.`
    : `The ${a.name} was destroyed head-on. +${pts} (blocking its way home first would have made it surrender: +${POINTS.surrender}).`, 'de', a.cell);
  a.str = 0;
  if (a.guard) takeCity(s, a.guard);
}

export function digIn(s: State, g: Group): boolean {
  if (s.hours.de + DIG_HOURS > DAY_HOURS || s.over) return false;
  const was = g.cut !== null;
  s.hours.de += DIG_HOURS;
  g.foot = g.trail.length; g.cut = null;
  log(s, 'dig', was ? `${g.name}'s foot soldiers re-opened the trail. Supplied again.` : `${g.name}'s foot soldiers dug in along the trail. It is safe now.`, 'de', g.cell);
  afterAction(s);
  return true;
}

export function setAir(s: State, mode: 'support' | 'delay') {
  if (s.air.used || s.air.mode) return;
  s.air.mode = mode;
  if (mode === 'delay') s.air.used = true;
  log(s, 'air', mode === 'support' ? 'Air: your next attack today gets +2.' : 'Air: enemy reserves can only reach 2 away today.', 'de');
}

export function passDay(s: State, side: 'de' | 'al') {
  s.passed[side] = true;
  s.hours[side] = Math.max(s.hours[side], DAY_HOURS);
  afterAction(s);
}

/** Whose move is it: the side that has spent fewer hours (Germany on a tie). */
export function whoNext(s: State): 'de' | 'al' | null {
  if (s.over) return null;
  // Your day only ends when you press End day, even with no hours left.
  const deOpen = !s.passed.de, alOpen = !s.passed.al && s.hours.al < DAY_HOURS;
  if (!deOpen && !alOpen) return null;
  if (!alOpen) return 'de';
  if (!deOpen || s.hours.de >= DAY_HOURS) return 'al';
  return s.hours.de <= s.hours.al ? 'de' : 'al';
}

function afterAction(_s: State) { /* the day ends only on End day */ }

// ---------- Allied AI ----------
export interface AiAct { kind: 'cut' | 'retreat' | 'reserve' | 'pass'; hours: number; text?: string }

function threatOf(s: State, g: Group): number {
  const [x, y] = center(g.cell);
  // Closer to the coast (west) and to Paris (south-west) is scarier; a supplied group is scarier.
  return (1440 - x) / 60 + (y > 450 ? 2 : 0) + g.str + (supplied(g) ? 2 : 0) + rand(s) * 3;
}

/** One Allied action; returns what it did. */
export function alliedTurn(s: State): AiAct {
  const w = wall(s), d = safeDist(s, w);
  const active = s.battle.alliesActive !== false;
  if (!active) { passDay(s, 'al'); return { kind: 'pass', hours: 0 }; }
  // 1. Counter-strike a stretched trail.
  if (active && s.hours.al + 4 <= DAY_HOURS) {
    let best: { a: Army; g: Group; i: number; score: number; stand: Cell } | null = null;
    for (const a of alive(s)) {
      if (a.broken || a.acted || a.str < 2 || d[a.cell] === Infinity && a.trappedDays > 1) continue;
      for (const g of s.groups) {
        for (let i = 1; i < g.trail.length; i++) {
          if (safeAt(g, i) || g.cut !== null || g.trail[i] === g.cell) continue;
          const t = g.trail[i];
          if (dist(a.cell, t) > 3) continue;
          const reg = region(s, a.cell, w);
          const stand = neighbours(t).find((n) => reg.has(n) && !armyAt(s, n) || n === a.cell);
          if (stand === undefined) continue;
          const score = (g.trail.length - i) * 2 - dist(a.cell, t) + (a.guard ? -3 : 0) + rand(s);
          if (!best || score > best.score) best = { a, g, i, score, stand };
        }
      }
    }
    if (best && best.score > 2) {
      const { a, g, i, stand } = best;
      s.hours.al += 4; a.acted = true;
      if (a.guard && stand !== a.cell) a.guard = null;
      a.cell = stand; g.cut = i;
      const text = `The ${a.name} struck ${g.name}'s stretched trail ${placeName(g.trail[i])} and cut it. ${g.name} is out of supply (-2) until you dig in.`;
      log(s, 'cut', text, 'al', g.trail[i]);
      return { kind: 'cut', hours: 4, text };
    }
  }
  // 2. Pull back an army whose way out is threatened.
  if (s.hours.al + 3 <= DAY_HOURS) {
    for (const a of alive(s)) {
      if (a.acted || a.broken || d[a.cell] === Infinity || d[a.cell] <= 2) continue;
      // Walk its way out and see if a tank group is close to it.
      const route: Cell[] = [];
      let at = a.cell;
      while (d[at] > 0 && route.length < 40) {
        const n = neighbours(at).filter((x) => land[x] && !w[x] && d[x] < d[at]);
        if (!n.length) break;
        at = n[0]; route.push(at);
      }
      const danger = s.groups.some((g) => route.some((k) => dist(k, g.cell) <= 3));
      if (!danger || rand(s) < 0.35) continue;
      let to = a.cell;
      for (let i = 0; i < 3; i++) {
        const n = neighbours(to).filter((x) => land[x] && !w[x] && d[x] < d[to] && !armyAt(s, x));
        if (!n.length) break;
        to = n[0];
      }
      if (to === a.cell) continue;
      s.hours.al += 3; a.acted = true;
      const left = a.guard;
      a.guard = null; a.cell = to;
      const text = `The ${a.name} fell back to save itself${left ? `, leaving ${left} open` : ''}.`;
      log(s, 'retreat', text, 'al', to);
      return { kind: 'retreat', hours: 3, text };
    }
  }
  // 3. Move a hidden reserve toward the scariest tank group.
  if (s.hours.al + 2 <= DAY_HOURS) {
    const r = s.reserves.find((x) => x.str > 0 && !x.moved && !x.used);
    if (r && s.groups.length) {
      const g = s.groups.map((x) => ({ x, t: threatOf(s, x) })).sort((p, q) => q.t - p.t)[0].x;
      const reg = region(s, r.cell, w);
      let to = r.cell;
      for (let i = 0; i < 3; i++) {
        const n = neighbours(to).filter((x) => reg.has(x) && !armyAt(s, x)).sort((p, q) => dist(p, g.cell) - dist(q, g.cell))[0];
        if (n === undefined || dist(n, g.cell) < 2 || dist(n, g.cell) >= dist(to, g.cell)) break;
        to = n;
      }
      r.cell = to; r.moved = true; r.why = `they feared ${placeName(g.cell).replace(/^near /, '')}`;
      s.hours.al += 2;
      return { kind: 'reserve', hours: 2 };
    }
  }
  passDay(s, 'al');
  return { kind: 'pass', hours: 0 };
}

// ---------- end of day ----------
export function endDay(s: State): Ev[] {
  const before = s.log.length;
  // Broken armies that weren't finished recover.
  for (const a of alive(s)) if (a.broken) {
    a.broken = false; a.brokeFrom = null; a.str = Math.max(1, a.str - 1);
    log(s, 'recover', `The ${a.name} got away and regrouped overnight (strength ${a.str}).`, 'al', a.cell);
  }
  // Rings squeeze; coastal rings leak by sea.
  for (const r of rings(s)) {
    if (r.coastal && !s.battle.noSea) {
      const esc = r.armies.slice().sort((p, q) => q.str - p.str)[0];
      if (esc) { esc.str = 0; log(s, 'sea', `The ${esc.name} escaped by sea from the coast (a Dunkirk). Seal the coast ring sooner, or squeeze it.`, 'al', esc.cell); }
    }
    for (const a of r.armies) {
      if (a.str <= 0) continue;
      a.trappedDays++; a.str -= 1;
      if (a.str <= 0 || a.trappedDays >= 2) {
        a.str = 0; s.score.rings += POINTS.ring;
        log(s, 'ring', `The ${a.name} surrendered inside your ring. +${POINTS.ring}.`, 'de', a.cell);
        if (a.guard) takeCity(s, a.guard);
      } else log(s, 'ring', `The ${a.name} is trapped and weakening (strength ${a.str}). It surrenders tomorrow night if the ring holds.`, 'al', a.cell);
    }
  }
  for (const a of alive(s)) if (!rings(s).some((r) => r.armies.includes(a))) a.trappedDays = 0;
  // Foot soldiers march up the trails.
  for (const g of s.groups) { g.foot = Math.min(g.trail.length, g.foot + FOOT_PER_NIGHT); g.spent = false; }
  for (const a of s.armies) a.acted = false;
  for (const r of s.reserves) { r.used = false; r.moved = false; }
  s.air = { used: false, mode: null };
  s.hours = { de: 0, al: 0 }; s.passed = { de: false, al: false };
  if (s.day >= s.days || alive(s).length === 0) finishGame(s);
  else { s.day++; log(s, 'day', `Day ${s.day} begins.`, 'both'); }
  return s.log.slice(before);
}

/** Cities that score at the end: taken by you and linked by a safe trail (or standing on your start ground). */
export function linkedCities(s: State): string[] {
  if (s.battle.noCities) return [];
  const safe = new Set<Cell>();
  for (const g of s.groups) for (let i = 0; i < g.trail.length; i++) if (safeAt(g, i)) safe.add(g.trail[i]);
  return [...s.held].filter((n) => !s.startHeld.has(n)).filter((n) => {
    const c = CITIES.find((x) => x.name === n)!, k = cellAt(c.x, c.y);
    return [...safe].some((t) => dist(t, k) <= 2);
  });
}

export function total(s: State) {
  const live = s.over ? s.score.cities : linkedCities(s).length * POINTS.city;
  const trapped = s.over ? 0 : rings(s).reduce((t, r) => t + r.armies.length, 0) * POINTS.ring;
  return { rings: s.score.rings, trapped, surrendered: s.score.surrendered + s.score.destroyed, cities: live,
    all: s.score.rings + s.score.surrendered + s.score.destroyed + live };
}

function finishGame(s: State) {
  // Armies still trapped at the end surrender.
  for (const r of rings(s)) for (const a of r.armies) { a.str = 0; s.score.rings += POINTS.ring; log(s, 'ring', `The ${a.name} surrendered inside your ring. +${POINTS.ring}.`, 'de', a.cell); }
  s.score.cities = linkedCities(s).length * POINTS.city;
  s.over = true;
  const t = total(s).all, [win, big] = s.battle.marks;
  log(s, 'end', `${t >= big ? 'Big win' : t >= win ? 'Win' : 'Not enough'}: ${t} points (win ${win}, big win ${big}).`, 'both');
}

/** Run Allied actions until it's Germany's move or the day ends; then end the day if both are done. */
export function runAllies(s: State, onAct?: (a: AiAct) => void): void {
  let guard = 0;
  while (whoNext(s) === 'al' && guard++ < 50) { const a = alliedTurn(s); onAct?.(a); }
  if (whoNext(s) === null && !s.over) endDay(s);
}
