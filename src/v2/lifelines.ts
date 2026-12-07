// Economic lifelines: Swedish ore, Romanian oil, Soviet trade and the Atlantic convoys, each flowing, threatened or
// cut, with the place that cuts or threatens it; and the blockade. A view for the economy layer of the Europe map
// (design: https://claude.ai/artifact/YNwHyP5mKXDM4AyCuuZ4pL). E1 changes no rule: a lifeline flows exactly when the
// economy's own rules say the resource reaches the nation (economy.ts resourceAccess, the shipping track).
import lifelinesJson from './data/lifelines.json';
import { seasonOf } from './calendar';
import { suspendedAgreement } from './cards';
import { canReach, oilBombing, resourceAccess, withinRange } from './economy';
import { overlandReach } from './movement';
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
  /** Places on the path where the enemy stands next to it or sits on it, when it still flows. Any of them makes the
   *  line threatened, except on the convoys, which follow the shipping track. */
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

/** Enemy pressure on a path: enemy ships in a sea zone; a region the enemy holds, or with enemy land units on it or next
 *  to it. The fed nation's own homeland is left out: the route is not what is at stake there. */
function threatsOn(c: Ctx, path: string[], side: Side, nation: string): string[] {
  const enemy = enemyOf(side);
  const enemyHere = (loc: string, kinds: string[]) => c.state.units.some((u) => u.location === loc && kinds.includes(u.kind) && sideOf(c.state, u.nation) === enemy);
  const out: string[] = [];
  for (const id of path) {
    if (isSeaZone(c.map, id)) {
      if (enemyHere(id, ['fleet', 'uboat'])) out.push(id);
      continue;
    }
    if (c.map.regions[id]?.nation === nation) continue;
    if (regionSide(c.state, id) === enemy) { out.push(id); continue; }
    if ([id, ...landNeighbours(c.map, id)].some((r) => enemyHere(r, ['infantry', 'armour']))) out.push(id);
  }
  return out;
}

/** "Axis U-boats in the Atlantic; Axis troops near Narvik". */
function threatText(c: Ctx, threats: string[], side: Side): string {
  const enemy = enemyOf(side) === 'axis' ? 'Axis' : 'Allied';
  const names = (ids: string[]) => ids.map((t) => nameOf(c, t)).join(', ');
  const seas = threats.filter((t) => isSeaZone(c.map, t));
  const lands = threats.filter((t) => !isSeaZone(c.map, t));
  const uboatsOnly = seas.length > 0 && seas.every((z) => c.state.units.every((u) => u.location !== z || u.kind !== 'fleet' || sideOf(c.state, u.nation) !== enemyOf(side)));
  const parts: string[] = [];
  if (seas.length) parts.push(`${enemy} ${uboatsOnly ? 'U-boats' : 'warships'} in the ${names(seas)}`);
  if (lands.length) parts.push(`${enemy} forces at or near ${names(lands)}`);
  return parts.join('; ');
}

const names = (c: Ctx, ids: string[]) => ids.map((t) => nameOf(c, t)).join(', ');
const bomberNames = (c: Ctx, field: string) => (c.scenario.resources.oil.bombing?.[field]?.by ?? []).map((n) => (n === 'uk' ? 'British' : nationName(c, n))).join(' and ');

/** Bombers that could fly to a base within range of an oilfield next season and stop its oil: the regions they sit
 *  in now. Empty when no bombing power has the air strength in reach. */
function bomberThreats(c: Ctx, field: string): string[] {
  const def = c.scenario.resources.oil.bombing?.[field];
  const holderSide = regionSide(c.state, field);
  if (!def || holderSide === 'neutral') return [];
  const inRange = withinRange(c.map, field, def.range);
  let strength = 0;
  const from = new Set<string>();
  for (const u of c.state.units) {
    if (u.kind !== 'air' || !def.by.includes(u.nation) || c.state.nations[u.nation]?.status !== 'active') continue;
    const side = sideOf(c.state, u.nation);
    if (side === 'neutral' || side === holderSide) continue;
    if (![...overlandReach(c.state, c.map, c.rules, side, u)].some((r) => inRange.has(r))) continue;
    strength += u.strength;
    from.add(u.location);
  }
  return strength >= def.minAir ? [...from].sort() : [];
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
      const mined = !!c.state.flags['leads-mined'] && cutAt !== def.source && regionSide(c.state, cutAt) === 'neutral';
      why = cutAt === def.source
        ? `${nameOf(c, def.source)} no longer sells ore to ${nationName(c, nation)}`
        : mined
          ? `British mines in Norway's coastal waters stop the winter ore ships from Narvik`
          : `The winter route is blocked at ${nameOf(c, cutAt)}`;
    } else {
      why = season === 'winter' ? `The Baltic is frozen: ore goes by rail to Narvik and down the Norwegian coast` : `Ore crosses the Baltic by ship`;
    }
  } else if (def.kind === 'oil') {
    const reach = canReach(c.state, nation, def.source);
    const bombing = oilBombing(c.state, c.map, c.scenario, def.source);
    flows = reach && !bombing.bombed;
    const holder = c.state.regions[def.source].controller;
    if (reach && bombing.bombed) {
      cutAt = bombing.bases[0];
      why = `${bomberNames(c, def.source)} bombers from ${names(c, bombing.bases)} hit the oilfields, so no oil reaches ${nationName(c, nation)} this season`;
    } else if (!flows) {
      cutAt = def.source;
      why = suspendedAgreement(c.state, nation, holder)
        ? `${nationName(c, holder)} has suspended its deliveries: ${nationName(c, nation)} fell behind on its side of the trade`
        : `${nameOf(c, def.source)} is held by ${nationName(c, holder)}, who no longer trades with ${nationName(c, nation)}`;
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
  const pathThreats = threatsOn(c, route.path, side, nation);
  const bombers = def.kind === 'oil' ? bomberThreats(c, def.source) : [];
  const threats = [...pathThreats, ...bombers.filter((b) => !pathThreats.includes(b))];
  // The convoys follow the shipping track, which the U-boats will drive once the sea war is in; until then a U-boat in
  // the Atlantic is shown but does not turn the line amber.
  const state: LifelineState = def.kind === 'convoy'
    ? (c.state.shipping < c.rules.shipping.fullAt ? 'threatened' : 'flowing')
    : (threats.length ? 'threatened' : 'flowing');
  if (pathThreats.length) why = `${why}. ${threatText(c, pathThreats, side)}`;
  if (bombers.length) why = `${why}. ${bomberNames(c, def.source)} bombers at ${names(c, bombers)} could fly within reach of the oilfields`;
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
