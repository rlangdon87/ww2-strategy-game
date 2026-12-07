import { describe, expect, it } from 'vitest';
import regionsJson from '../src/data/europe-regions.json';
import hexRegionsJson from '../src/data/france-hex-regions.json';
import mapJson from '../src/data/france-1940-map.json';

interface Region {
  id: string;
  owner: string;
  terrain: string;
  resource: string;
  fortress: boolean;
  industry: number;
  centroid: number[];
  land: string[];
  straits: string[];
  sea: string[];
  outline: string;
}
interface SeaZone {
  id: string;
  centroid: number[];
  sea: string[];
  coast: string[];
  outline: string;
}

const data = regionsJson as unknown as {
  nations: { id: string }[];
  terrainTypes: string[];
  resourceTypes: string[];
  regions: Region[];
  seaZones: SeaZone[];
};
const hexRegions = hexRegionsJson as { cols: number; rows: number; key: Record<string, string>; hexes: string[] };
const regionIds = new Set(data.regions.map((r) => r.id));
const zoneIds = new Set(data.seaZones.map((z) => z.id));
const byId = new Map(data.regions.map((r) => [r.id, r]));
const zoneById = new Map(data.seaZones.map((z) => [z.id, z]));

describe('Europe regions (v2 strategic map)', () => {
  it('has about 50 land regions and 8 sea zones with unique ids', () => {
    expect(data.regions.length).toBeGreaterThanOrEqual(45);
    expect(data.regions.length).toBeLessThanOrEqual(65);
    expect(data.seaZones.length).toBe(8);
    expect(regionIds.size).toBe(data.regions.length);
    for (const z of zoneIds) expect(regionIds.has(z)).toBe(false);
  });

  it('gives every region a known owner, terrain, resource and an outline', () => {
    const nations = new Set(data.nations.map((n) => n.id));
    for (const r of data.regions) {
      expect(nations.has(r.owner), r.id).toBe(true);
      expect(data.terrainTypes).toContain(r.terrain);
      expect(data.resourceTypes).toContain(r.resource);
      expect(r.industry).toBeGreaterThanOrEqual(0);
      expect(r.outline.startsWith('M'), r.id).toBe(true);
      expect(r.centroid).toHaveLength(2);
    }
  });

  it('has symmetric land adjacency between known regions', () => {
    for (const r of data.regions) {
      expect(r.land, r.id).not.toContain(r.id);
      for (const n of r.land) {
        expect(regionIds.has(n), `${r.id} -> ${n}`).toBe(true);
        expect(byId.get(n)!.land, `${n} should list ${r.id}`).toContain(r.id);
      }
      for (const n of r.straits) expect(r.land, `${r.id} strait ${n}`).toContain(n);
    }
  });

  it('has symmetric coast and sea-zone adjacency', () => {
    for (const r of data.regions) {
      for (const s of r.sea) {
        expect(zoneIds.has(s), `${r.id} -> ${s}`).toBe(true);
        expect(zoneById.get(s)!.coast).toContain(r.id);
      }
    }
    for (const z of data.seaZones) {
      for (const r of z.coast) expect(byId.get(r)!.sea).toContain(z.id);
      for (const s of z.sea) {
        expect(zoneIds.has(s)).toBe(true);
        expect(zoneById.get(s)!.sea, `${s} should list ${z.id}`).toContain(z.id);
      }
    }
  });

  it('reaches every region from Berlin by land or sea', () => {
    const seen = new Set<string>(['berlin']);
    const queue = ['berlin'];
    while (queue.length) {
      const id = queue.shift()!;
      const next = regionIds.has(id) ? [...byId.get(id)!.land, ...byId.get(id)!.sea] : [...zoneById.get(id)!.sea, ...zoneById.get(id)!.coast];
      for (const n of next) if (!seen.has(n)) seen.add(n), queue.push(n);
    }
    for (const id of [...regionIds, ...zoneIds]) expect(seen.has(id), id).toBe(true);
  });

  it('maps every Battle of France hex to a region or sea zone', () => {
    expect(hexRegions.cols).toBe(mapJson.cols);
    expect(hexRegions.rows).toBe(mapJson.rows);
    expect(hexRegions.hexes).toHaveLength(mapJson.rows);
    for (let r = 0; r < mapJson.rows; r++) {
      expect(hexRegions.hexes[r]).toHaveLength(mapJson.cols);
      for (let c = 0; c < mapJson.cols; c++) {
        const id = hexRegions.key[hexRegions.hexes[r][c]];
        expect(id, `hex ${c},${r}`).toBeDefined();
        const sea = mapJson.terrain[r][c] === 'S';
        expect(sea ? zoneIds.has(id) : regionIds.has(id), `hex ${c},${r} -> ${id}`).toBe(true);
      }
    }
  });

  it('puts the key France 1940 cities in the right regions', () => {
    const at = (name: string) => {
      const city = mapJson.cities.find((x) => x.name === name)!;
      return hexRegions.key[hexRegions.hexes[city.hex[1]][city.hex[0]]];
    };
    expect(at('Brussels')).toBe('belgium');
    expect(at('Amsterdam')).toBe('netherlands');
    expect(at('Aachen')).toBe('rhineland');
    expect(at('Arras')).toBe('france_north');
  });
});
