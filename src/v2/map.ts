// Loads the strategic map from the region data file (src/data/europe-regions.json, built by
// tools/build_regions.py) into lookup tables. Outlines and centroids stay in the JSON for the UI.
import type { Alignment, NationDef, RegionDef, SeaZoneDef, StrategicMap } from './types';

/** The shape of europe-regions.json that the game logic needs. */
export interface RegionDataFile {
  nations: { id: string; name: string; side1939: string }[];
  regions: {
    id: string; name: string; owner: string; terrain: string; resource: string; fortress: boolean;
    industry: number; city?: string; land: string[]; straits: string[]; sea: string[];
  }[];
  seaZones: { id: string; name: string; sea: string[]; coast: string[] }[];
}

export function loadMap(data: RegionDataFile): StrategicMap {
  const regions: Record<string, RegionDef> = {};
  for (const r of data.regions) {
    regions[r.id] = {
      id: r.id, name: r.name, nation: r.owner, terrain: r.terrain, resource: r.resource,
      fortress: r.fortress, industry: r.industry, city: r.city,
      land: [...r.land], straits: [...r.straits], sea: [...r.sea],
    };
  }
  const seaZones: Record<string, SeaZoneDef> = {};
  for (const z of data.seaZones) seaZones[z.id] = { id: z.id, name: z.name, sea: [...z.sea], coast: [...z.coast] };
  const nations: Record<string, NationDef> = {};
  for (const n of data.nations) nations[n.id] = { id: n.id, name: n.name, side1939: n.side1939 as Alignment };
  return { regions, regionIds: data.regions.map((r) => r.id), seaZones, nations };
}

/** Land neighbours, counting strait crossings. */
export function landNeighbours(map: StrategicMap, regionId: string): string[] {
  const r = map.regions[regionId];
  return r ? [...r.land, ...r.straits] : [];
}

export function isRegion(map: StrategicMap, id: string): boolean {
  return id in map.regions;
}

export function isSeaZone(map: StrategicMap, id: string): boolean {
  return id in map.seaZones;
}
