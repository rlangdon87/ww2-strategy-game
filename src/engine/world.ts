import { type Hex, hexKey, neighbors, sameHex } from './hex';
import type { GameState, Rules, Scenario, Side, TerrainRule, Unit } from './types';

// Static information about a battle: its rules, its scenario and the map built from them.
export interface World {
  rules: Rules;
  scenario: Scenario;
  cols: number;
  rows: number;
}

export function makeWorld(rules: Rules, scenario: Scenario): World {
  return { rules, scenario, rows: scenario.map.length, cols: scenario.map[0].length };
}

export function terrainAt(world: World, [col, row]: Hex): TerrainRule {
  const ch = world.scenario.map[row][col];
  const rule = Object.values(world.rules.terrain).find((t) => t.char === ch);
  if (!rule) throw new Error(`Unknown terrain character "${ch}" at ${col},${row}`);
  return rule;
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

export function isSupplyEdge(world: World, side: Side, [col, row]: Hex): boolean {
  switch (world.scenario.sides[side].supplyEdge) {
    case 'east': return col === world.cols - 1;
    case 'west': return col === 0;
    case 'north': return row === 0;
    case 'south': return row === world.rows - 1;
  }
}

export function placeAt(world: World, hex: Hex) {
  return world.scenario.places.find((p) => sameHex(p.hex, hex));
}

export function hasEffect(state: GameState | undefined, kind: string, unitId: string): boolean {
  return !!state?.effects?.some((e) => e.kind === kind && e.unitId === unitId);
}
