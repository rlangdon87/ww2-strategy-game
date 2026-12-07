// Builds a fresh campaign from the map, the scenario file and the rules file.
import { loadMap, type RegionDataFile } from './map';
import type { Alignment, CampaignState, Mobilisation, NationState, StrategicMap, Unit, UnitKind } from './types';
import type { Rules } from './rules';
import type { Scenario } from './scenario';
import { drawLendLease } from './cards';
import { initialPolitics } from './politics';

export interface Campaign {
  map: StrategicMap;
  rules: Rules;
  scenario: Scenario;
  state: CampaignState;
}

export function newCampaign(mapData: RegionDataFile, scenario: Scenario, rules: Rules, seed = 1): Campaign {
  const map = loadMap(mapData);
  return { map, rules, scenario, state: initialState(map, scenario, rules, seed) };
}

export function initialState(map: StrategicMap, scenario: Scenario, rules: Rules, seed = 1): CampaignState {
  const nations: Record<string, NationState> = {};
  for (const def of Object.values(map.nations)) {
    const major = scenario.majors[def.id];
    nations[def.id] = {
      id: def.id,
      name: def.name,
      major: !!major,
      alignment: def.side1939,
      status: scenario.nationStatus?.[def.id] ?? 'active',
      capital: major?.capital,
      mobilisation: (major?.mobilisation ?? 'peace') as Mobilisation,
      will: major?.will ?? null,
      capitalLostWill: major?.capitalLostWill ?? 2,
      ...(major?.willLossShare !== undefined ? { willLossShare: major.willLossShare } : {}),
      bank: 0,
      lastIncome: 0,
      tradeWith: major?.tradeWith ?? [],
    };
  }
  for (const [id, alignment] of Object.entries(scenario.alignment ?? {})) nations[id].alignment = alignment as Alignment;

  const regions: CampaignState['regions'] = {};
  for (const id of map.regionIds) {
    const def = map.regions[id];
    regions[id] = {
      id,
      controller: scenario.control[id] ?? def.nation,
      fortLevel: scenario.forts?.[id] ?? (def.fortress ? rules.fortressStartLevel : 0),
    };
  }

  const units: Unit[] = [];
  let next = 1;
  const add = (nation: string, kind: UnitKind, strength: number, location: string) => {
    if (!(location in map.regions) && !(location in map.seaZones)) throw new Error(`Unknown location ${location}`);
    if (!nations[nation]) throw new Error(`Unknown nation ${nation}`);
    units.push({ id: `u${next++}`, nation, kind, strength, full: strength, location });
  };
  for (const [nation, kind, strength, location] of scenario.units) add(nation, kind as UnitKind, strength, location);

  // Minor neutrals defend their own regions with a garrison army group.
  for (const id of map.regionIds) {
    const def = map.regions[id];
    const n = nations[def.nation];
    if (n.major || n.status !== 'active' || regions[id].controller !== def.nation) continue;
    const strength = scenario.garrisons[id] ?? scenario.garrisonDefault;
    if (strength > 0) add(def.nation, 'infantry', strength, id);
  }

  const politics = initialPolitics(scenario);
  return {
    version: 1,
    turn: 1,
    seed,
    startSeed: seed,
    nations,
    regions,
    units,
    builds: [],
    nextUnitId: next,
    shipping: rules.shipping.start,
    bans: [],
    eventsFired: [],
    flags: { ...(scenario.flags ?? {}) },
    reports: [],
    over: false,
    economy: {
      played: {}, income: [], occupation: {},
      ...(rules.gold ? { gold: { ...rules.gold.reserve }, lendLeaseTurn: drawLendLease(rules, seed) } : {}),
    },
    ...(politics ? { politics } : {}),
  };
}
