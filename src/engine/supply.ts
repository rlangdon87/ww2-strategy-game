import { hexKey, neighbors } from './hex';
import type { GameState, Side } from './types';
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
export function suppliedHexes(world: World, state: GameState, side: Side): Set<string> {
  const depots = depotHexes(world, state, side);
  const zone = enemyZone(world, state, side);
  const range = world.rules.supply.rangeHexes;
  const dist = new Map<string, number>();
  const queue: [number, number][] = [];

  const passable = (col: number, row: number) => {
    if (terrainAt(world, [col, row]).impassable) return false;
    const occupant = unitAt(state, [col, row]);
    if (occupant && occupant.side !== side) return false;
    if (zone.has(hexKey([col, row])) && !occupant) return false;
    return true;
  };

  // Ports and other supply cities the side still holds also hand out supply.
  for (const name of world.scenario.sides[side].supplyCities ?? []) {
    const place = world.scenario.places.find((p) => p.name === name);
    if (place?.hex && state.owners[hexKey(place.hex)] === side && passable(place.hex[0], place.hex[1])) {
      dist.set(hexKey(place.hex), 0);
      queue.push(place.hex);
    }
  }
  for (let row = 0; row < world.rows; row++) {
    for (let col = 0; col < world.cols; col++) {
      if (isSupplyEdge(world, side, [col, row]) && passable(col, row)) {
        dist.set(hexKey([col, row]), 0);
        queue.push([col, row]);
      }
    }
  }
  // Hexes in an enemy zone can still receive supply; they just don't pass it on.
  const reached = new Set(dist.keys());
  while (queue.length) {
    const hex = queue.shift()!;
    const d = dist.get(hexKey(hex))!;
    if (d >= range) continue;
    for (const n of neighbors(hex, world.cols, world.rows)) {
      const key = hexKey(n);
      const occupant = unitAt(state, n);
      if (occupant && occupant.side !== side) continue;
      if (terrainAt(world, n).impassable) continue;
      const open = passable(n[0], n[1]);
      // Supply crawls through enemy-held ground (double cost): lone spearheads run dry fast.
      const enemyGround = state.control?.[n[1] * world.cols + n[0]] === (side === 'german' ? 'a' : 'g') && !(occupant && occupant.side === side);
      const nd = open && depots.has(key) ? 0 : d + (enemyGround ? 2 : 1);
      if (nd > range) continue;
      if (dist.has(key) && dist.get(key)! <= nd) continue;
      reached.add(key);
      dist.set(key, nd);
      if (open) queue.push(n);
    }
  }
  return reached;
}

export function updateSupply(world: World, state: GameState, side: Side): void {
  const supplied = suppliedHexes(world, state, side);
  for (const u of liveUnits(state, side)) u.inSupply = supplied.has(hexKey(u.hex));
}
