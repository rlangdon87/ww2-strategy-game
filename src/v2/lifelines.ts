// Economic lifelines: Swedish ore, Romanian oil, Soviet trade and the Atlantic convoys, each flowing, threatened or
// cut, with the place that cuts or threatens it; and the blockade. A view for the economy layer of the Europe map
// (design: https://claude.ai/artifact/YNwHyP5mKXDM4AyCuuZ4pL). E1 changes no rule: a lifeline flows exactly when the
// economy's own rules say the resource reaches the nation (economy.ts resourceAccess, the shipping track).
import lifelinesJson from './data/lifelines.json';
import { seasonOf } from './calendar';
import { canReach, resourceAccess } from './economy';
import { isSeaZone, landNeighbours } from './map';
import type { Rules } from './rules';
import type { Scenario } from './scenario';
import { enemyOf, regionSide, sideOf } from './state';
import type { CampaignState, SeasonName, Side, StrategicMap } from './types';

export interface LifelineRoute {
  seasons?: SeasonName[];
  path: string[];
  /** The place on this route whose loss cuts it under the current rules. */
  gate?: string;
}

export interface LifelineDef {
  id: string;
  name: string;
  kind: 'iron' | 'oil' | 'convoy';
  feeds: string[];
  source: string;
  partner?: string;
  routes: LifelineRoute[];
  cutEffect: string;
}

export interface BlockadeDef {
  by: string;
  against: Side;
  zones: string[];
}

export const lifelineDefs: LifelineDef[] = (lifelinesJson as unknown as { lifelines: LifelineDef[] }).lifelines;
export const blockadeDef: BlockadeDef = (lifelinesJson as unknown as { blockade: BlockadeDef }).blockade;

export type LifelineState = 'flowing' | 'threatened' | 'cut' | 'idle';

export interface LifelineStatus {
  id: string;
  name: string;
  /** The nation it feeds this season (the first of `feeds` still fighting), or null when idle. */
  nation: string | null;
  side: Side | null;
  state: LifelineState;
  /** Path the map draws this season, source first. */
  path: string[];
  /** Where it is cut, when it is. */
  cutAt?: string;
  /** Places on the path where the enemy stands next to it or sits on it, when it still flows. */
  threats: string[];
  /** One line for the hover. */
  why: string;
  /** What being cut costs, shown when it is cut. */
  effect: string;
}

interface Ctx {
  state: CampaignState;
  map: StrategicMap;
  rules: Rules;
  scenario: Scenario;
}

const nameOf = (c: Ctx, id: string) => c.map.regions[id]?.name ?? c.map.seaZones[id]?.name ?? id;
const nationName = (c: Ctx, id: string) => c.state.nations[id]?.name ?? id;

/** Enemy pressure on a path: enemy land units on or next to a region, enemy ships in a sea zone. */
function threatsOn(c: Ctx, path: string[], side: Side): string[] {
  const enemy = enemyOf(side);
  const enemyHere = (loc: string, kinds: string[]) => c.state.units.some((u) => u.location === loc && kinds.includes(u.kind) && sideOf(c.state, u.nation) === enemy);
  const out: string[] = [];
  for (const id of path) {
    if (isSeaZone(c.map, id)) {
      if (enemyHere(id, ['fleet', 'uboat'])) out.push(id);
      continue;
    }
    if (regionSide(c.state, id) === enemy) { out.push(id); continue; }
    if ([id, ...landNeighbours(c.map, id)].some((r) => enemyHere(r, ['infantry', 'armour']))) out.push(id);
  }
  return out;
}

function routeFor(def: LifelineDef, season: SeasonName): LifelineRoute {
  return def.routes.find((r) => !r.seasons || r.seasons.includes(season)) ?? def.routes[0];
}

function statusOf(c: Ctx, def: LifelineDef): LifelineStatus {
  const season = seasonOf(c.state.turn).season;
  const route = routeFor(def, season);
  const base = { id: def.id, name: def.name, path: route.path, threats: [] as string[], effect: def.cutEffect };
  const nation = def.feeds.find((n) => c.state.nations[n]?.status === 'active') ?? null;
  const side = nation ? sideOf(c.state, nation) : 'neutral';
  if (!nation || side === 'neutral') {
    return { ...base, nation, side: null, state: 'idle', why: `${def.name}: not needed while ${nationName(c, def.feeds[0])} is out of the war` };
  }

  let flows = false;
  let cutAt: string | undefined;
  let why = '';
  if (def.kind === 'iron') {
    flows = resourceAccess(c.state, c.map, c.scenario, nation).iron;
    if (!flows) {
      cutAt = canReach(c.state, nation, def.source) ? route.gate ?? def.source : def.source;
      why = cutAt === def.source
        ? `${nameOf(c, def.source)} no longer sells ore to ${nationName(c, nation)}`
        : `The ${season === 'winter' ? 'winter' : 'summer'} route is blocked at ${nameOf(c, cutAt)}`;
    } else {
      why = season === 'winter' ? `The Baltic is frozen: ore goes by rail to Narvik and down the Norwegian coast` : `Ore crosses the Baltic by ship`;
    }
  } else if (def.kind === 'oil') {
    flows = canReach(c.state, nation, def.source);
    const holder = c.state.regions[def.source].controller;
    if (!flows) {
      cutAt = def.source;
      why = `${nameOf(c, def.source)} is held by ${nationName(c, holder)}, who no longer trades with ${nationName(c, nation)}`;
    } else if (sideOf(c.state, holder) === side) {
      why = holder === nation ? `${nationName(c, nation)} holds ${nameOf(c, def.source)} itself` : `${nameOf(c, def.source)} is held by its ally ${nationName(c, holder)}`;
    } else {
      why = `${nationName(c, holder)} sells its oil to ${nationName(c, nation)}`;
    }
  } else {
    const { fullAt, halfAt } = c.rules.shipping;
    flows = c.state.shipping >= halfAt;
    if (!flows) {
      cutAt = route.path[0];
      why = `U-boats have closed the Atlantic: no imports reach ${nationName(c, nation)}`;
    } else if (c.state.shipping < fullAt) {
      why = `Losses at sea: only half the imports get through`;
    } else {
      why = `Convoys bring food, oil and arms from across the Atlantic`;
    }
  }

  if (!flows) return { ...base, nation, side, state: 'cut', cutAt, why };
  const threats = threatsOn(c, route.path, side);
  const halfImports = def.kind === 'convoy' && c.state.shipping < c.rules.shipping.fullAt;
  const state: LifelineState = threats.length || halfImports ? 'threatened' : 'flowing';
  if (threats.length && !halfImports) why = `${why}. Enemy forces near ${threats.map((t) => nameOf(c, t)).join(', ')}`;
  return { ...base, nation, side, state, threats, why };
}

/** Every lifeline's status for the coming season. */
export function lifelines(state: CampaignState, map: StrategicMap, rules: Rules, scenario: Scenario): LifelineStatus[] {
  const c = { state, map, rules, scenario };
  return lifelineDefs.map((d) => statusOf(c, d));
}

export interface BlockadeStatus {
  by: string;
  against: Side;
  active: boolean;
  zones: string[];
  why: string;
}

/** The blockade closes the seas to one side's overseas trade while the blockading power fights. */
export function blockade(state: CampaignState): BlockadeStatus {
  const d = blockadeDef;
  const by = state.nations[d.by];
  const active = !!by && by.status === 'active' && by.alignment === enemyOf(d.against);
  const why = active
    ? `The ${by.name === 'United Kingdom' ? 'Royal Navy' : `${by.name} navy`} closes the oceans to ${d.against === 'axis' ? 'Axis' : 'Allied'} trade, so ore, oil and grain must come overland`
    : 'No blockade';
  return { by: d.by, against: d.against, active, zones: active ? d.zones : [], why };
}
