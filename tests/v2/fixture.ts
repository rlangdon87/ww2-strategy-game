// A tiny hand-made map and scenario for v2 unit tests, so they do not depend on balance data.
import type { RegionDataFile } from '../../src/v2/map';
import type { Scenario } from '../../src/v2/scenario';
import { defaultRules, type Rules } from '../../src/v2/rules';
import { loadMap } from '../../src/v2/map';
import { initialState } from '../../src/v2/setup';
import type { World } from '../../src/v2/season';
import { readFileSync } from 'node:fs';

const r = (id: string, owner: string, industry: number, land: string[], sea: string[] = [], extra: Partial<RegionDataFile['regions'][number]> = {}) => ({
  id, name: id, owner, terrain: 'clear', resource: 'none', fortress: false, industry, land, straits: [], sea, ...extra,
});

export const miniMap: RegionDataFile = {
  nations: [
    { id: 'germany', name: 'Germany', side1939: 'axis' },
    { id: 'france', name: 'France', side1939: 'allies' },
    { id: 'uk', name: 'UK', side1939: 'allies' },
    { id: 'belgium', name: 'Belgium', side1939: 'neutral' },
    { id: 'sweden', name: 'Sweden', side1939: 'neutral' },
  ],
  regions: [
    r('berlin', 'germany', 10, ['ruhr', 'ore']),
    r('ruhr', 'germany', 6, ['berlin', 'belgium', 'paris'], [], { terrain: 'hills', fortress: true }),
    r('belgium', 'belgium', 4, ['ruhr', 'paris'], ['north_sea'], { fortress: true }),
    r('paris', 'france', 6, ['ruhr', 'belgium', 'south'], ['channel']),
    r('south', 'france', 2, ['paris'], [], { terrain: 'mountain' }),
    r('london', 'uk', 12, [], ['channel', 'north_sea']),
    r('ore', 'sweden', 1, ['berlin', 'narvik'], [], { resource: 'iron' }),
    r('narvik', 'sweden', 0, ['ore']),
  ],
  seaZones: [
    { id: 'channel', name: 'Channel', sea: ['north_sea'], coast: ['paris', 'london'] },
    { id: 'north_sea', name: 'North Sea', sea: ['channel'], coast: ['belgium', 'london'] },
  ],
};

export const miniScenario: Scenario = {
  id: 'mini',
  name: 'Mini test map',
  initiative: 'axis',
  majors: {
    germany: { capital: 'berlin', mobilisation: 'war', will: 8, tradeWith: ['sweden'] },
    france: { capital: 'paris', mobilisation: 'war', will: 5, capitalLostWill: 3 },
    uk: { capital: 'london', mobilisation: 'war', will: 7 },
  },
  control: {},
  flags: {},
  surrender: { france: { occupy: ['paris'], text: 'France signs an armistice.' } },
  units: [
    ['germany', 'infantry', 4, 'ruhr'],
    ['germany', 'armour', 3, 'ruhr'],
    ['germany', 'infantry', 2, 'berlin'],
    ['france', 'infantry', 3, 'paris'],
    ['france', 'infantry', 2, 'south'],
    ['uk', 'fleet', 3, 'channel'],
  ],
  garrisonDefault: 1,
  garrisons: { belgium: 2 },
  resources: {
    oil: { needs: [], regions: [] },
    iron: { needs: ['germany'], regions: ['ore'], winterRoute: 'narvik', summerRoute: 'north_sea' },
  },
  events: [],
  ai: { neutralTargets: { germany: [{ from: '1939-autumn', nations: ['belgium'] }] } },
  historicalAxisRegions1941: ['berlin', 'ruhr', 'belgium', 'paris'],
};

/** Rules with no dice noise, so test battles are predictable. */
export const steadyRules: Rules = { ...defaultRules, combat: { ...defaultRules.combat, noise: 0 } };

export function miniWorld(rules: Rules = steadyRules): World {
  return { map: loadMap(miniMap), rules, scenario: miniScenario };
}

export function miniState(world = miniWorld(), seed = 1) {
  return initialState(world.map, world.scenario, world.rules, seed);
}

/** The real Europe region data (PR 7), or null until it is on this branch. */
export function realRegionData(): RegionDataFile | null {
  try {
    return JSON.parse(readFileSync('src/data/europe-regions.json', 'utf8')) as RegionDataFile;
  } catch {
    return null;
  }
}
