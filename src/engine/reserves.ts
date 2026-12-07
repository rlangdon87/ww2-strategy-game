// Known results, hidden reserves (newGame options.combat 'known').
//
// Each headquarters in supply lets its side hide one reserve: a unit that holds still (no move, no attack) and backs
// up friends near it. Both sides see how many reserves the other has, never where, until air recon or a probe finds
// one. A German reserve backs up units within 2 hexes from the Allied turn right after it is set (radio, mission
// command); an Allied one backs up only its neighbours, and only from the second German turn after it is set (slow
// French command in 1940). A reserve joins only an attack that would otherwise succeed and takes the first step lost
// (combat.ts). Nothing here runs in dice games: every function returns early unless the mode is 'known'.
import { distance } from './hex';
import type { GameState, KnownRules, Side, Unit } from './types';
import { type World, enemyOf, liveUnits } from './world';

export const isKnown = (state?: GameState): boolean => state?.options?.combat === 'known';

// The known-mode rules, with defaults for a rules file that has none.
export function knownRules(world: World): KnownRules {
  return world.rules.combat.known ?? {
    table: [['AL', 'AL'], ['AL', 'NE'], ['NE', 'DR'], ['DR', 'DR'], ['DR', 'DLR'], ['DLR', 'DLR'], ['DLR', 'DB'], ['DB', 'DB'], ['DB', 'DB']],
    softCapFrom: 3, pursuitFrom: 15, reserveReach: { german: 2, allied: 1 }, reserveDelay: { german: 0, allied: 1 },
    reserveShift: 1, bigReserveShift: 2, bigReserveAt: 7,
  };
}

const isHq = (world: World, u: Unit) => !!world.rules.unitTypes[u.type].hq;

// How many reserves the side may hold: one per headquarters on the map and in supply.
export function reserveCap(world: World, state: GameState, side: Side): number {
  return liveUnits(state, side).filter((u) => isHq(world, u) && u.inSupply).length;
}

// The side's reserves (set, whether or not ready yet). The count is public; the units are not.
export const reservesOf = (state: GameState, side: Side): Unit[] => liveUnits(state, side).filter((u) => u.reserveSet !== undefined);
export const reserveCount = (state: GameState, side: Side): number => reservesOf(state, side).length;

// A unit type that can serve as a reserve: it moves and fights, and is not a headquarters.
export function reserveType(world: World, u: Unit): boolean {
  const t = world.rules.unitTypes[u.type];
  return t.movement > 0 && t.attackPerStep > 0 && !t.hq && !u.garrison;
}

// Why the unit can't be put in reserve now, or undefined if it can.
export function reserveBlock(world: World, state: GameState, u: Unit): string | undefined {
  if (!isKnown(state)) return 'Only with known results';
  if (state.gameOver || u.side !== state.side || !u.onMap) return 'Not your unit';
  if (u.reserveSet !== undefined) return 'Already in reserve';
  if (!reserveType(world, u)) return 'Headquarters, forts and garrisons can\'t be a reserve';
  if (u.moved || u.hasAttacked || (u.hexesMoved ?? 0) > 0) return 'It has already moved or attacked this turn';
  if (!u.inSupply) return 'Out of supply';
  if (liveUnits(state, enemyOf(u.side)).some((e) => distance(e.hex, u.hex) === 1)) return 'It is touching the enemy';
  if (reserveCount(state, u.side) >= reserveCap(world, state, u.side)) return `One reserve per headquarters in supply (${reserveCap(world, state, u.side)})`;
  return undefined;
}

// Put a unit in reserve (on) or release it (off). Returns false if not allowed. A reserve holds still: it gets no
// movement this turn or later turns until released. Releasing it during the move phase gives its movement back
// only if it was set this turn (a reserve kept from an earlier turn stood still at the start of this one).
export function setReserve(world: World, state: GameState, unitId: string, on: boolean): boolean {
  const u = state.units.find((x) => x.id === unitId);
  if (!u) return false;
  if (on) {
    if (reserveBlock(world, state, u)) return false;
    u.reserveSet = state.turn;
    u.reserveSpotted = false;
    u.reserveMoves = u.movesLeft;
    u.movesLeft = 0;
    return true;
  }
  if (u.reserveSet === undefined || u.side !== state.side || state.gameOver) return false;
  // Released the same turn it was set: it gets its moves back.
  if (u.reserveSet === state.turn && u.reserveMoves !== undefined) u.movesLeft = u.reserveMoves;
  delete u.reserveSet;
  delete u.reserveSpotted;
  delete u.reserveMoves;
  return true;
}

// Enemy turns started since the reserve was set (the side moving first sets, then the other side moves the same turn).
function enemyTurnsSince(world: World, state: GameState, u: Unit): number {
  const setterFirst = world.scenario.firstSide === u.side;
  const n = state.turn - u.reserveSet! + (setterFirst ? 1 : 0);
  // Only counts during the enemy's turn; during the owner's own turn the next enemy turn hasn't started.
  return state.side === u.side ? n - (setterFirst ? 1 : 0) : n;
}

// The reserve is ready to join a defence now (its side's delay has passed).
export function reserveReady(world: World, state: GameState, u: Unit): boolean {
  if (!isKnown(state) || u.reserveSet === undefined || !u.onMap) return false;
  return enemyTurnsSince(world, state, u) > knownRules(world).reserveDelay[u.side];
}

// The first turn (as state.turn counts) the reserve can join, for the UI ("ready from turn 5").
export function reserveReadyTurn(world: World, u: Unit): number | undefined {
  if (u.reserveSet === undefined) return undefined;
  const delay = world.rules.combat.known?.reserveDelay?.[u.side] ?? (u.side === 'allied' ? 1 : 0);
  const setterFirst = world.scenario.firstSide === u.side;
  // Enemy turn k after setting falls on turn reserveSet + k - (setterFirst ? 1 : 0); it joins on enemy turn delay + 1.
  return u.reserveSet + delay + 1 - (setterFirst ? 1 : 0);
}

// Odds steps the reserve costs the attacker.
export function reserveShiftOf(world: World, u: Unit): number {
  const k = knownRules(world);
  const def = world.rules.unitTypes[u.type].defensePerStep * u.steps * (world.rules.quality[u.quality] ?? 1);
  return def >= k.bigReserveAt ? k.bigReserveShift : k.reserveShift;
}

// The ready reserve that would back up this defender (the nearest, then the strongest), if any.
export function knownReserveFor(world: World, state: GameState, defender: Unit): Unit | undefined {
  if (!isKnown(state)) return undefined;
  const reach = knownRules(world).reserveReach[defender.side];
  return reservesOf(state, defender.side)
    .filter((u) => u.id !== defender.id && distance(u.hex, defender.hex) <= reach && reserveReady(world, state, u))
    .sort((a, b) => distance(a.hex, defender.hex) - distance(b.hex, defender.hex) || reserveShiftOf(world, b) - reserveShiftOf(world, a))[0];
}

// Units of `side` that might be a hidden reserve, as an enemy can judge from the map: the right type, and held still
// during their last turn (a reserve never moves or attacks). Every real reserve is in this list, so "no reserve
// possible" is always true. Spotted reserves are included (they are known to be one).
export function possibleReserves(world: World, state: GameState, side: Side): Unit[] {
  if (!isKnown(state)) return [];
  return liveUnits(state, side).filter((u) => (u.reserveSet !== undefined && u.reserveSpotted)
    || (reserveType(world, u) && !u.hasAttacked && !(u.hexesMoved ?? 0)));
}

// What the viewer knows about a reserve that could back up this defender:
//  'seen'  a ready reserve the viewer has spotted (or the viewer owns), 'maybe' a hidden one could be there,
//  'none'  no reserve can be there. candidates: the units within reach that might be it.
export interface ReserveRisk { status: 'seen' | 'maybe' | 'none'; unit?: Unit; candidates: Unit[]; chance: number }
export function reserveRisk(world: World, state: GameState, defender: Unit, viewer?: Side): ReserveRisk {
  if (!isKnown(state)) return { status: 'none', candidates: [], chance: 0 };
  const truth = knownReserveFor(world, state, defender);
  if (!viewer || viewer === defender.side) return truth ? { status: 'seen', unit: truth, candidates: [truth], chance: 1 } : { status: 'none', candidates: [], chance: 0 };
  if (truth?.reserveSpotted) return { status: 'seen', unit: truth, candidates: [truth], chance: 1 };
  const hidden = reserveCount(state, defender.side) - reservesOf(state, defender.side).filter((u) => u.reserveSpotted).length;
  if (hidden <= 0) return { status: 'none', candidates: [], chance: 0 };
  const reach = knownRules(world).reserveReach[defender.side];
  const all = possibleReserves(world, state, defender.side).filter((u) => !u.reserveSpotted);
  const near = all.filter((u) => u.id !== defender.id && distance(u.hex, defender.hex) <= reach);
  if (!near.length) return { status: 'none', candidates: [], chance: 0 };
  // A rough chance for the computer: hidden reserves spread over every unit that might be one.
  const chance = Math.min(1, 1 - Math.pow(1 - Math.min(1, hidden / Math.max(1, all.length)), near.length));
  return { status: 'maybe', candidates: near, chance };
}

// Find the enemy's hidden reserves within `radius` of a hex (air recon, a probe). Returns the units found.
export function spotReserves(world: World, state: GameState, spotter: Side, hex: [number, number], radius: number): Unit[] {
  if (!isKnown(state)) return [];
  const found = reservesOf(state, enemyOf(spotter)).filter((u) => !u.reserveSpotted && distance(u.hex, hex) <= radius);
  for (const u of found) u.reserveSpotted = true;
  return found;
}

// As a side's turn starts: drop reserves beyond the cap (headquarters lost or cut off), newest first.
export function checkReserves(world: World, state: GameState, side: Side): string[] {
  if (!isKnown(state)) return [];
  const cap = reserveCap(world, state, side);
  const mine = reservesOf(state, side).sort((a, b) => a.reserveSet! - b.reserveSet!);
  const dropped = mine.slice(cap);
  for (const u of dropped) { delete u.reserveSet; delete u.reserveSpotted; }
  return dropped.map((u) => u.name);
}

// For the screens: the reserves a viewer may know about on each side.
//  own: every reserve of the viewer's side, with when it is ready and its reach.
//  enemy: the public count, the ones the viewer has spotted, and the units that might be one (map rings).
export interface ReserveEntry { unitId: string; name: string; hex: [number, number]; ready: boolean; readyTurn: number; reach: number; spotted: boolean; shift: number }
export interface ReserveList {
  cap: Record<Side, number>; // reserves each side may hold now (headquarters in supply)
  count: Record<Side, number>; // reserves each side holds (public)
  own: ReserveEntry[];
  enemySpotted: ReserveEntry[];
  enemyPossible: string[]; // unit ids that might be a hidden reserve (excludes spotted ones)
}
export function reserveList(world: World, state: GameState, viewer: Side): ReserveList {
  const enemy = enemyOf(viewer);
  const entry = (u: Unit): ReserveEntry => ({ unitId: u.id, name: u.name, hex: [...u.hex] as [number, number], ready: reserveReady(world, state, u),
    readyTurn: reserveReadyTurn(world, u)!, reach: knownRules(world).reserveReach[u.side], spotted: !!u.reserveSpotted, shift: reserveShiftOf(world, u) });
  const hidden = reservesOf(state, enemy).filter((u) => !u.reserveSpotted).length;
  return {
    cap: { german: reserveCap(world, state, 'german'), allied: reserveCap(world, state, 'allied') },
    count: { german: reserveCount(state, 'german'), allied: reserveCount(state, 'allied') },
    own: reservesOf(state, viewer).map(entry),
    enemySpotted: reservesOf(state, enemy).filter((u) => u.reserveSpotted).map(entry),
    enemyPossible: hidden > 0 ? possibleReserves(world, state, enemy).filter((u) => !u.reserveSpotted).map((u) => u.id) : [],
  };
}
