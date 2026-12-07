import { type Hex, hexKey, neighbors } from './hex';
import type { GameState, Side, Unit } from './types';
import { type World, enemyZone, isSupplyEdge, liveUnits, terrainAt, unitAt } from './world';

// Cities a side holds become forward depots: once supply reaches them they hand it on at full range.
// A captured city needs depotAfterTurns turns in friendly hands (rail repair) before it works.
export function depotHexes(world: World, state: GameState, side: Side): Set<string> {
  const delay = world.rules.supply.depotAfterTurns ?? 1;
  const out = new Set<string>();
  for (const p of world.scenario.places) {
    const key = hexKey(p.hex!);
    if (state.owners[key] !== side) continue;
    const since = state.captured?.[key];
    if (since !== undefined && state.turn - since < delay) continue;
    out.add(key);
  }
  // Headquarters are mobile depots.
  // A cut-off headquarters relays nothing (and counts as lost for command points).
  for (const u of liveUnits(state, side)) if (world.rules.unitTypes[u.type].hq && u.inSupply) out.add(hexKey(u.hex));
  return out;
}

// Hexes within supply range of the side's map edge, traced through hexes free of enemy units.
// An enemy zone blocks the trace unless a friendly unit stands in that hex.
// The returned set is shared by every caller for the same position: read it, never change it.
export function suppliedHexes(world: World, state: GameState, side: Side): Set<string> {
  return supplyTrace(world, state, side, false).reached;
}

// One trace for a whole position: every supplied hex and the route back from any of them (for drawing supply lines).
export function supplyRoutes(world: World, state: GameState, side: Side): { reached: Set<string>; pathFrom: (hex: Hex) => Hex[] } {
  const t = supplyTrace(world, state, side, false);
  return { reached: t.reached, pathFrom: (hex: Hex) => walk(t, hexKey(hex)) };
}

// Traces are remembered per position: the same state with the same units, ground, cities and supply rules gives the
// same answer, so the screens and the computer can ask as often as they like.
const memo = new WeakMap<GameState, { sig: string; traces: Map<string, Trace> }>();
function positionSig(world: World, state: GameState): string {
  const s = world.rules.supply;
  const units = state.units.map((u) => (u.onMap && u.steps > 0 ? `${u.hex[0]},${u.hex[1]}${u.side[0]}${u.inSupply ? 1 : 0}` : '')).join(';');
  return `${world.scenario.id}/${s.rangeHexes}/${s.depotsLinkThroughOwnGround}/${s.linkedDepotRange}/${s.portRange}/${s.enemyGroundCost}/${s.zoneBlocksOwnGround}/${s.depotAfterTurns}`
    + `|${state.turn}|${state.control ?? ''}|${units}|${JSON.stringify(state.owners)}|${JSON.stringify(state.captured ?? {})}`;
}
function supplyTrace(world: World, state: GameState, side: Side, relaxed: boolean, noLinks = false): Trace {
  const sig = positionSig(world, state);
  let m = memo.get(state);
  if (!m || m.sig !== sig) { m = { sig, traces: new Map() }; memo.set(state, m); }
  const k = `${side}${relaxed ? 'r' : ''}${noLinks ? 'n' : ''}`;
  let t = m.traces.get(k);
  if (!t) { t = traceNow(world, state, side, relaxed, noLinks); m.traces.set(k, t); }
  return t;
}

interface Trace { reached: Set<string>; dist: Map<string, number>; parent: Map<string, string> }

// The supply trace. Sources (map edge, ports) and working depots (held cities, supplied HQs) start at 0;
// each step costs 1, or rules.supply.enemyGroundCost through enemy-held ground (default 2), up to the supply range. With relaxed set, enemy units,
// their zones and the range are ignored: used to find the route a cut-off unit would need.
function traceNow(world: World, state: GameState, side: Side, relaxed: boolean, noLinks: boolean): Trace {
  const depots = depotHexes(world, state, side);
  const zone = enemyZone(world, state, side);
  const range = relaxed ? 999 : world.rules.supply.rangeHexes;
  const enemyCost = enemyGroundCost(world);
  const ownGroundOpen = world.rules.supply.zoneBlocksOwnGround === false;
  const own = side === 'german' ? 'g' : 'a';
  const home = side === 'german' ? 'G' : undefined;
  const captured = (col: number, row: number) => !!world.map && state.control?.[row * world.cols + col] === own
    && (home ? world.map.country[row]?.[col] !== home : world.map.country[row]?.[col] === 'G');
  const dist = new Map<string, number>();
  const parent = new Map<string, string>();
  const queue: [number, number][] = [];
  const edges: [number, number][] = [];
  // Who stands where, looked up by hex index (unitAt scans every unit; the trace asks thousands of times).
  const occ = new Map<number, Unit>();
  for (const u of state.units) if (u.onMap && u.steps > 0 && !occ.has(u.hex[1] * world.cols + u.hex[0])) occ.set(u.hex[1] * world.cols + u.hex[0], u);
  const occAt = (col: number, row: number) => occ.get(row * world.cols + col);

  const passable = (col: number, row: number) => {
    if (terrainAt(world, [col, row]).impassable) return false;
    if (relaxed) return true;
    const occupant = occAt(col, row);
    if (occupant && occupant.side !== side) return false;
    // An enemy zone blocks supply, unless (rules.supply.zoneBlocksOwnGround false) the hex is ground this side has
    // captured (it holds it, and it lies outside its home country): the corridor an advance has driven through stays
    // open until the enemy takes the ground back. At home, the enemy's zone still cuts the roads.
    if (zone.has(hexKey([col, row])) && !occupant && !(ownGroundOpen && captured(col, row))) return false;
    return true;
  };

  // Ports and other supply cities the side still holds also hand out supply.
  for (const name of world.scenario.sides[side].supplyCities ?? []) {
    const place = world.scenario.places.find((p) => p.name === name);
    if (place?.hex && state.owners[hexKey(place.hex)] === side && passable(place.hex[0], place.hex[1])) {
      // Supply landed by sea reaches only rules.supply.portRange hexes inland (default: the full range).
      dist.set(hexKey(place.hex), relaxed ? 0 : Math.max(0, range - (world.rules.supply.portRange ?? range)));
      queue.push(place.hex);
    }
  }
  for (let row = 0; row < world.rows; row++) {
    for (let col = 0; col < world.cols; col++) {
      if (isSupplyEdge(world, side, [col, row]) && passable(col, row)) {
        dist.set(hexKey([col, row]), 0);
        queue.push([col, row]);
        edges.push([col, row]);
      }
    }
  }
  // Lines of communication (rules.supply.depotsLinkThroughOwnGround): a depot joined to the map edge by an unbroken band
  // of this side's own ground (open to supply as above) works however far away it is. Retaking one city behind the
  // front no longer starves the whole spearhead: the enemy must cut the band itself.
  const linkedOnly = new Set<string>();
  if (!relaxed && !noLinks && world.rules.supply.depotsLinkThroughOwnGround && state.control) {
    const ownCh = side === 'german' ? 'g' : 'a';
    // A linked depot hands supply on only rules.supply.linkedDepotRange hexes (default: the full range).
    const linkedStart = Math.max(0, range - (world.rules.supply.linkedDepotRange ?? range));
    // Depots the ordinary trace already reaches keep their full range; only the rest are linked ones.
    const normal = linkedStart > 0 ? supplyTrace(world, state, side, false, true).reached : new Set<string>();
    const seen = new Set(edges.map((h) => hexKey(h)));
    const band = [...edges];
    for (let bi = 0; bi < band.length; bi++) {
      const h = band[bi];
      for (const n of neighbors(h, world.cols, world.rows)) {
        const key = hexKey(n);
        if (seen.has(key) || state.control[n[1] * world.cols + n[0]] !== ownCh || !passable(n[0], n[1])) continue;
        seen.add(key);
        band.push(n);
        if (depots.has(key) && !normal.has(key)) { dist.set(key, linkedStart); linkedOnly.add(key); queue.push(n); }
      }
    }
  }
  // Hexes in an enemy zone can still receive supply; they just don't pass it on.
  const reached = new Set(dist.keys());
  // First in, first out, read with a pointer (shift() on a long array is slow).
  for (let qi = 0; qi < queue.length; qi++) {
    const hex = queue[qi];
    const hk = hexKey(hex);
    const d = dist.get(hk)!;
    if (d >= range) continue;
    for (const n of neighbors(hex, world.cols, world.rows)) {
      const key = hexKey(n);
      const occupant = occAt(n[0], n[1]);
      if (!relaxed && occupant && occupant.side !== side) continue;
      if (terrainAt(world, n).impassable) continue;
      const open = passable(n[0], n[1]);
      // Supply may crawl through enemy-held ground (enemyGroundCost per hex): lone spearheads run dry faster.
      const enemyGround = state.control?.[n[1] * world.cols + n[0]] === (side === 'german' ? 'a' : 'g') && !(occupant && occupant.side === side);
      const nd = open && depots.has(key) && !linkedOnly.has(key) ? 0 : d + (enemyGround ? enemyCost : 1);
      if (nd > range) continue;
      if (dist.has(key) && dist.get(key)! <= nd) continue;
      reached.add(key);
      dist.set(key, nd);
      parent.set(key, hk);
      if (open) queue.push(n);
    }
  }
  return { reached, dist, parent };
}

// What one hex of enemy-held ground costs the supply trace (a rules number; 2 before round 11b).
export const enemyGroundCost = (world: World): number => world.rules.supply.enemyGroundCost ?? 2;

const toHex = (k: string) => k.split(',').map(Number) as Hex;

// The route supply takes to a hex, back to the nearest source or depot (where the count restarts).
export function supplyPath(world: World, state: GameState, side: Side, hex: Hex): Hex[] {
  const t = supplyTrace(world, state, side, false);
  return walk(t, hexKey(hex));
}

function walk(t: Trace, from: string): Hex[] {
  const path: Hex[] = [];
  let k: string | undefined = from;
  for (let guard = 0; k && guard < 200; guard++) {
    path.push(toHex(k));
    if (t.dist.get(k) === 0) break;
    k = t.parent.get(k);
  }
  return path;
}

export interface CutOff { text: string; path: Hex[]; block?: Hex }

// Why a hex gets no supply, in plain words, with the route it would need and where it breaks.
export function cutOffReason(world: World, state: GameState, side: Side, hex: Hex): CutOff {
  // Units' dots are only updated when a phase ends, so a route opened by this turn's moves already works.
  const live = supplyTrace(world, state, side, false);
  if (live.reached.has(hexKey(hex))) {
    return { text: 'Supply gets through again along the green route. The dot turns green when you finish this phase.', path: walk(live, hexKey(hex)) };
  }
  const t = supplyTrace(world, state, side, true);
  const path = walk(t, hexKey(hex));
  const zone = enemyZone(world, state, side);
  const range = world.rules.supply.rangeHexes;
  // Walk outward from the unit toward the source and find the first thing in the way.
  for (let i = 1; i < path.length; i++) {
    const h = path[i];
    const occ = unitAt(state, h);
    if (occ && occ.side !== side) return { text: `The supply route is blocked by ${occ.name}.`, path: path.slice(0, i + 1), block: h };
    if (zone.has(hexKey(h)) && !occ) {
      return { text: 'The supply route passes an empty hex next to an enemy unit, and supply can\'t pass there. Put one of your units in that hex (marked ✕) or push the enemy back.', path: path.slice(0, i + 1), block: h };
    }
  }
  let cost = 0;
  for (let i = 0; i < path.length - 1; i++) {
    const h = path[i];
    const occ = unitAt(state, h);
    cost += state.control?.[h[1] * world.cols + h[0]] === (side === 'german' ? 'a' : 'g') && !(occ && occ.side === side) ? enemyGroundCost(world) : 1;
  }
  const egc = enemyGroundCost(world);
  const note = egc === 1 ? '' : egc === 2 ? ' (enemy-held ground counts double)' : ` (each hex of enemy-held ground counts ${egc})`;
  if (cost <= range) return { text: 'Every route back to supply is blocked by enemy units or the empty hexes next to them. Open a corridor, or move toward your own lines.', path };
  return { text: `Too far from supply: the nearest city, headquarters or map edge with supply is ${cost} steps away, and supply reaches ${range}${note}. Move a headquarters closer, or hold a city nearby for a turn.`, path };
}

// Friendly units that would lose supply if the given unit moved to a hex.
export function cutByMove(world: World, state: GameState, unitId: string, to: Hex): string[] {
  const before = suppliedHexes(world, state, state.side);
  const u = state.units.find((x) => x.id === unitId)!;
  const from = u.hex;
  u.hex = to;
  const after = suppliedHexes(world, state, state.side);
  u.hex = from;
  return liveUnits(state, state.side).filter((f) => f.id !== unitId && before.has(hexKey(f.hex)) && !after.has(hexKey(f.hex))).map((f) => f.name);
}

export function updateSupply(world: World, state: GameState, side: Side): void {
  const supplied = suppliedHexes(world, state, side);
  for (const u of liveUnits(state, side)) u.inSupply = supplied.has(hexKey(u.hex));
}
