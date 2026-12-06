// Supply: a region is in supply for a side if it links back to that side's homeland,
// overland through friendly regions or by sea through zones the enemy fleet does not dominate.
import { landNeighbours } from './map';
import { enemyDominates, regionSide, sideOf } from './state';
import type { CampaignState, Side, StrategicMap } from './types';

export function suppliedRegions(state: CampaignState, map: StrategicMap, side: Side): Set<string> {
  const supplied = new Set<string>();
  const seenZones = new Set<string>();
  const queue: string[] = [];

  for (const id of map.regionIds) {
    const homeNation = state.nations[map.regions[id].nation];
    if (homeNation.major && sideOf(state, homeNation.id) === side && regionSide(state, id) === side) {
      supplied.add(id);
      queue.push(id);
    }
  }

  while (queue.length) {
    const id = queue.shift()!;
    for (const n of landNeighbours(map, id)) {
      if (!supplied.has(n) && regionSide(state, n) === side) {
        supplied.add(n);
        queue.push(n);
      }
    }
    // By sea: out through open zones to any friendly coast.
    const zoneQueue = map.regions[id].sea.filter((z) => !seenZones.has(z) && !enemyDominates(state, z, side));
    while (zoneQueue.length) {
      const z = zoneQueue.shift()!;
      if (seenZones.has(z)) continue;
      seenZones.add(z);
      const zone = map.seaZones[z];
      for (const c of zone.coast) {
        if (!supplied.has(c) && regionSide(state, c) === side) {
          supplied.add(c);
          queue.push(c);
        }
      }
      for (const next of zone.sea) if (!seenZones.has(next) && !enemyDominates(state, next, side)) zoneQueue.push(next);
    }
  }
  return supplied;
}
