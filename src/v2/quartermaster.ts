// The quartermaster (economy step E4): spends a major power's IP to a priority, so the player picks a priority instead
// of choosing every build. Refits come first (they can be turned off), then new strength points in the priority's
// mix. Each one is placed where it is needed: on a unit at the front first, the smallest there first, or as a new army
// group once those units are full (at the front region that needs it most when rules.newUnitsAt is 'held', else at
// the capital). Every purchase comes with a ghost (where and when it arrives) that
// the player can move to any place `placementOptions` lists. The computer uses the same quartermaster.
// Design: https://claude.ai/artifact/YNwHyP5mKXDM4AyCuuZ4pL
import { resourceAccess } from './economy';
import { landNeighbours } from './map';
import { enemyOf, isLand, regionSide, sideOf } from './state';
import { suppliedRegions } from './supply';
import type { World } from './season';
import type { CampaignState, Purchase, Unit, UnitKind } from './types';

/**
 * balanced: the computer's usual mix, infantry with an armour point every few (per nation, when it has oil).
 * panzers: armour for three points in four when it has oil (infantry without), and an air point in every four.
 * defence: infantry only, and a fort in the most threatened front region when there is money for one.
 */
export type Priority = 'balanced' | 'panzers' | 'defence';
export const PRIORITIES: Priority[] = ['balanced', 'panzers', 'defence'];

export interface QuartermasterOptions {
  /** Refit damaged units first (default true). */
  refits?: boolean;
  /** IP to spend; default the bank plus last season's income (income is paid after orders are written). */
  budget?: number;
  /** Regions where reinforcements go first; default the nation's side's regions next to the enemy. */
  front?: Set<string>;
  /** Regions in supply; default traced for the nation's side (null: the nation's own regions, for neutrals). */
  supplied?: Set<string> | null;
}

export interface Ghost {
  purchase: Purchase;
  kind: Purchase['kind'];
  /** Where it arrives (the unit's region for a refit or an extra strength point). */
  location: string;
  /** The season it joins the map (now for a refit). */
  readyTurn: number;
  cost: number;
}

export interface QuartermasterPlan {
  purchases: Purchase[];
  ghosts: Ghost[];
  /** IP left unspent. */
  left: number;
}

/** Regions the nation's side holds next to the enemy. */
export function frontRegions(world: World, state: CampaignState, nation: string): Set<string> {
  const side = sideOf(state, nation);
  if (side === 'neutral') return new Set();
  const enemy = enemyOf(side);
  return new Set(world.map.regionIds.filter((id) => regionSide(state, id) === side
    && landNeighbours(world.map, id).some((n) => regionSide(state, n) === enemy)));
}

/** The kind of the n-th new strength point (counting from 1) for a priority. */
function kindFor(world: World, state: CampaignState, nation: string, priority: Priority, n: number, budget: number): UnitKind {
  const { rules } = world;
  const oil = resourceAccess(state, world.map, world.scenario, nation).oil;
  const armour = oil && budget >= rules.costs.armour;
  if (priority === 'panzers') {
    if (n % 4 === 0 && budget >= rules.costs.air) return 'air';
    return armour ? 'armour' : 'infantry';
  }
  if (priority === 'defence') return 'infantry';
  const every = rules.ai?.armourEvery?.[nation] ?? rules.ai?.armourEvery?.default ?? 3;
  return armour && every > 0 && n % every === 0 ? 'armour' : 'infantry';
}

/** Spends one major power's IP to a priority. */
export function quartermaster(world: World, state: CampaignState, nation: string, priority: Priority = 'balanced', opts: QuartermasterOptions = {}): QuartermasterPlan {
  const { map, rules } = world;
  const n = state.nations[nation];
  const purchases: Purchase[] = [];
  const ghosts: Ghost[] = [];
  let budget = opts.budget ?? n.bank + n.lastIncome;
  const side = sideOf(state, nation);
  const supplied = opts.supplied !== undefined ? opts.supplied : side === 'neutral' ? null : suppliedRegions(state, map, side);
  const front = opts.front ?? frontRegions(world, state, nation);
  const inSupply = (r: string) => (supplied ? supplied.has(r) : state.regions[r]?.controller === nation);
  const buy = (p: Purchase, location: string, readyTurn: number, cost: number) => {
    purchases.push(p);
    ghosts.push({ purchase: p, kind: p.kind, location, readyTurn, cost });
    budget -= cost;
  };

  const mine = state.units.filter((u) => u.nation === nation && isLand(u) && inSupply(u.location));
  const byNeed = [...mine].sort((a, b) => Number(front.has(b.location)) - Number(front.has(a.location)) || a.strength - b.strength);
  if (opts.refits !== false) {
    for (const u of byNeed) {
      const amount = Math.min(u.full - u.strength, Math.floor(budget / rules.costs.repair));
      if (amount > 0) buy({ nation, kind: 'repair', target: u.id, amount }, u.location, state.turn, amount * rules.costs.repair);
    }
  }

  // Enemy land strength next to a region.
  const threat = (r: string) => (side === 'neutral' ? 0 : landNeighbours(map, r).filter((x) => regionSide(state, x) === enemyOf(side))
    .reduce((t, x) => t + state.units.filter((u) => u.location === x && isLand(u) && sideOf(state, u.nation) === enemyOf(side)).reduce((s, u) => s + u.strength, 0), 0));

  // A fort where the enemy presses hardest, for the defence priority.
  if (priority === 'defence' && budget >= rules.costs.fort) {
    const queued = (r: string) => state.builds.filter((b) => b.kind === 'fort' && b.location === r).length;
    const spot = [...front]
      .filter((r) => inSupply(r) && state.regions[r].controller === nation && state.regions[r].fortLevel + queued(r) < rules.maxFortLevel)
      .sort((a, b) => threat(b) - threat(a) || a.localeCompare(b))[0];
    if (spot) buy({ nation, kind: 'fort', location: spot }, spot, state.turn + rules.buildDelay.fort, rules.costs.fort);
  }

  const planned = new Map<string, number>();
  for (const b of state.builds) if (b.target) planned.set(b.target, (planned.get(b.target) ?? 0) + 1);
  const size = (u: Unit) => u.full + (planned.get(u.id) ?? 0);
  const airUnits = state.units.filter((u) => u.nation === nation && u.kind === 'air' && inSupply(u.location));
  const newUnitsPerSeason = rules.ai?.newUnitsPerSeason ?? 2;
  let fresh = 0;
  // New army groups: at the front region that needs them most if the rules let them form anywhere held, else the capital.
  let newAt: string | null | undefined;
  const newUnitSpot = (): string | null => {
    if (rules.newUnitsAt === 'held' && side !== 'neutral') {
      const own = (r: string) => state.units.filter((u) => u.location === r && isLand(u) && sideOf(state, u.nation) === side).reduce((t, u) => t + u.strength, 0);
      const spot = [...front]
        .filter((r) => state.regions[r].controller === nation && inSupply(r))
        .sort((a, b) => (threat(b) - own(b)) - (threat(a) - own(a)) || a.localeCompare(b))[0];
      if (spot) return spot;
    }
    return n.capital && state.regions[n.capital].controller === nation && inSupply(n.capital) ? n.capital : null;
  };
  for (let count = 1; budget >= rules.costs.infantry && count <= 30; count++) {
    const kind = kindFor(world, state, nation, priority, count, budget);
    const pool = kind === 'air' ? airUnits : byNeed;
    const target = pool
      .filter((u) => u.kind === kind && size(u) < rules.maxStrength[kind])
      .sort((a, b) => Number(front.has(b.location)) - Number(front.has(a.location)) || size(a) - size(b))[0];
    const ready = state.turn + rules.buildDelay[kind];
    if (target) {
      buy({ nation, kind, target: target.id }, target.location, ready, rules.costs[kind]);
      planned.set(target.id, (planned.get(target.id) ?? 0) + 1);
    } else if (fresh < newUnitsPerSeason && (newAt ??= newUnitSpot())) {
      buy({ nation, kind, location: newAt }, newAt, ready, rules.costs[kind]);
      fresh += 1;
    } else break;
  }
  return { purchases, ghosts, left: budget };
}

export interface Placement {
  /** Add the strength point to this unit... */
  target?: string;
  /** ...or start a new unit here. */
  location?: string;
  /** Where it shows on the map. */
  region: string;
}

/** Everywhere a new strength point of this kind may go: units of the kind with room, in supply, and the regions in
 *  supply where a new unit may start (home regions, or any it holds under rules.newUnitsAt 'held'). The places a
 *  player can drag a ghost to. */
export function placementOptions(world: World, state: CampaignState, nation: string, kind: 'infantry' | 'armour' | 'air'): Placement[] {
  const { map, rules } = world;
  const side = sideOf(state, nation);
  const supplied = side === 'neutral' ? null : suppliedRegions(state, map, side);
  const inSupply = (r: string) => (supplied ? supplied.has(r) : state.regions[r]?.controller === nation);
  const planned = new Map<string, number>();
  for (const b of state.builds) if (b.target) planned.set(b.target, (planned.get(b.target) ?? 0) + 1);
  const units: Placement[] = state.units
    .filter((u) => u.nation === nation && u.kind === kind && inSupply(u.location) && u.full + (planned.get(u.id) ?? 0) < rules.maxStrength[kind])
    .map((u) => ({ target: u.id, region: u.location }));
  const anywhere = rules.newUnitsAt === 'held';
  const fresh: Placement[] = map.regionIds
    .filter((r) => (anywhere || map.regions[r].nation === nation) && state.regions[r].controller === nation && inSupply(r))
    .map((r) => ({ location: r, region: r }));
  return [...units, ...fresh];
}
