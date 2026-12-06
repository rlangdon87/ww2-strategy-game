import { type Hex, hexKey, neighbors, sameHex } from './hex';
import type { GameState, MapData, Rules, Scenario, Side, TerrainRule, Unit } from './types';

// Static information about a battle: its rules, its scenario and the map built from them.
export interface World {
  rules: Rules;
  scenario: Scenario;
  map: MapData | null;
  terrain: string[];
  cols: number;
  rows: number;
  riverEdges: Map<string, string>; // edge key -> river name
  bridges: Set<string>; // edge keys with a bridge at the start
  terrainByChar: Map<string, TerrainRule>;
}

// A stable key for the edge between two neighbouring hexes, whichever order they're given in.
export function edgeKey(a: Hex, b: Hex): string {
  const first = a[1] < b[1] || (a[1] === b[1] && a[0] < b[0]);
  const [p, q] = first ? [a, b] : [b, a];
  return `${p[0]},${p[1]}|${q[0]},${q[1]}`;
}

export function lonLatToHex(map: MapData, lon: number, lat: number): Hex {
  const R = map.hexKm / Math.sqrt(3);
  const x = (lon - map.bounds.lonMin) * map.bounds.kmPerDegLon;
  const y = (map.bounds.latMax - lat) * map.bounds.kmPerDegLat;
  const row = Math.max(0, Math.min(map.rows - 1, Math.round((y - R) / (1.5 * R))));
  const col = Math.max(0, Math.min(map.cols - 1, Math.round((x - map.hexKm / 2) / map.hexKm - 0.5 * (row & 1))));
  return [col, row];
}

export function makeWorld(rules: Rules, scenario: Scenario, map: MapData | null = null): World {
  const terrain = map ? map.terrain : scenario.map!;
  if (scenario.supplyRange) rules = { ...rules, supply: { ...rules.supply, rangeHexes: scenario.supplyRange } };
  const world: World = {
    rules,
    scenario: { ...scenario },
    map,
    terrain,
    rows: terrain.length,
    cols: terrain[0].length,
    riverEdges: new Map((map?.riverEdges ?? []).map(([k, n]) => [k, n])),
    bridges: new Set(map?.bridges ?? []),
    terrainByChar: new Map(Object.values(rules.terrain).map((t) => [t.char, t])),
  };
  // Scenarios may place units and places by longitude/latitude or by city name; turn those into hexes.
  if (map) {
    const cityHex = new Map(map.cities.map((c) => [c.name, c.hex as Hex]));
    world.scenario.units = scenario.units.map((u) => {
      const hex = u.hex ?? (u.at ? lonLatToHex(map, u.at[0], u.at[1]) : cityHex.get(u.city ?? ''));
      if (!hex) throw new Error(`Unit ${u.id} has no position`);
      return { ...u, hex };
    });
    world.scenario.places = scenario.places.map((p) => {
      const hex = p.hex ?? cityHex.get(p.name);
      if (!hex) throw new Error(`Place ${p.name} is not on the map`);
      return { ...p, hex };
    });
  }
  return world;
}

export function terrainAt(world: World, [col, row]: Hex): TerrainRule {
  const ch = world.terrain[row][col];
  const rule = world.terrainByChar.get(ch);
  if (!rule) throw new Error(`Unknown terrain character "${ch}" at ${col},${row}`);
  return rule;
}

export function isPassable(world: World, hex: Hex): boolean {
  return !terrainAt(world, hex).impassable;
}

export function riverBetween(world: World, a: Hex, b: Hex): string | undefined {
  return world.riverEdges.get(edgeKey(a, b));
}

export function hasBridge(world: World, state: GameState, a: Hex, b: Hex): boolean {
  const key = edgeKey(a, b);
  if (state.bridgesBuilt?.includes(key)) return true;
  return world.bridges.has(key) && !state.bridgesBlown?.includes(key);
}

// A river with no bridge stands between the two hexes.
export function unbridgedRiver(world: World, state: GameState, a: Hex, b: Hex): boolean {
  return !!riverBetween(world, a, b) && !hasBridge(world, state, a, b);
}

export const enemyOf = (side: Side): Side => (side === 'german' ? 'allied' : 'german');

export function unitAt(state: GameState, hex: Hex): Unit | undefined {
  return state.units.find((u) => u.onMap && u.steps > 0 && sameHex(u.hex, hex));
}

export function liveUnits(state: GameState, side?: Side): Unit[] {
  return state.units.filter((u) => u.onMap && u.steps > 0 && (!side || u.side === side));
}

// Hexes next to an enemy unit. Entering one ends a unit's movement.
export function enemyZone(world: World, state: GameState, side: Side): Set<string> {
  const zone = new Set<string>();
  for (const u of liveUnits(state, enemyOf(side))) {
    for (const n of neighbors(u.hex, world.cols, world.rows)) zone.add(hexKey(n));
  }
  return zone;
}

export function isSupplyEdge(world: World, side: Side, hex: Hex): boolean {
  if (!isPassable(world, hex)) return false;
  const [col, row] = hex;
  const edges = world.scenario.sides[side].supplyEdge;
  return (Array.isArray(edges) ? edges : [edges]).some((edge) => {
    switch (edge) {
      case 'east': return col === world.cols - 1;
      case 'west': return col === 0;
      case 'north': return row === 0;
      case 'south': return row === world.rows - 1;
    }
  });
}

export function placeAt(world: World, hex: Hex) {
  return world.scenario.places.find((p) => p.hex && sameHex(p.hex, hex));
}

export function hasEffect(state: GameState | undefined, kind: string, unitId: string): boolean {
  return !!state?.effects?.some((e) => e.kind === kind && e.unitId === unitId);
}
