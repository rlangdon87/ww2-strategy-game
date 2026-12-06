// Small read-only helpers over the campaign state.
import type { Alignment, CampaignState, Side, StrategicMap, Unit } from './types';

export function sideOf(state: CampaignState, nationId: string): Alignment {
  const n = state.nations[nationId];
  return n && n.status === 'active' ? n.alignment : 'neutral';
}

export function enemyOf(side: Side): Side {
  return side === 'axis' ? 'allies' : 'axis';
}

/** Side that holds a region, or neutral. */
export function regionSide(state: CampaignState, regionId: string): Alignment {
  return sideOf(state, state.regions[regionId].controller);
}

export function unitsAt(state: CampaignState, location: string): Unit[] {
  return state.units.filter((u) => u.location === location);
}

export function landUnitsAt(state: CampaignState, regionId: string): Unit[] {
  return state.units.filter((u) => u.location === regionId && (u.kind === 'infantry' || u.kind === 'armour'));
}

export function unitById(state: CampaignState, id: string): Unit | undefined {
  return state.units.find((u) => u.id === id);
}

export function isLand(u: Unit): boolean {
  return u.kind === 'infantry' || u.kind === 'armour';
}

export function isNaval(u: Unit): boolean {
  return u.kind === 'fleet' || u.kind === 'uboat';
}

/** Surface fleet strength each side has in a sea zone. */
export function fleetStrength(state: CampaignState, zone: string, side: Side): number {
  return state.units
    .filter((u) => u.location === zone && u.kind === 'fleet' && sideOf(state, u.nation) === side)
    .reduce((s, u) => s + u.strength, 0);
}

/** A side dominates a sea zone when its surface fleets there outnumber the enemy's. */
export function enemyDominates(state: CampaignState, zone: string, side: Side): boolean {
  const enemy = enemyOf(side);
  return fleetStrength(state, zone, enemy) > fleetStrength(state, zone, side);
}

/** Regions a nation holds, split into its own (home) and occupied ones. */
export function heldRegions(state: CampaignState, map: StrategicMap, nationId: string): { home: string[]; occupied: string[] } {
  const home: string[] = [];
  const occupied: string[] = [];
  for (const id of map.regionIds) {
    if (state.regions[id].controller !== nationId) continue;
    (map.regions[id].nation === nationId ? home : occupied).push(id);
  }
  return { home, occupied };
}

export function activeMajors(state: CampaignState, side?: Side): string[] {
  return Object.values(state.nations)
    .filter((n) => n.major && n.status === 'active' && (side ? n.alignment === side : true))
    .map((n) => n.id);
}
