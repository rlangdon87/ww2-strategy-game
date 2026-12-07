// The Industry-points economy: income = industry held x mobilisation share, adjusted for
// resources, imports and tribute; purchases and repairs spend from the same bank.
import { seasonOf } from './calendar';
import { landNeighbours } from './map';
import { heldRegions, isLand, isNaval, regionSide, sideOf, unitById } from './state';
import { suppliedRegions } from './supply';
import { leanIncome } from './politics';
import { cardIncome, importsPaid, occupiedShare, regionIndustry, relocatedIndustry } from './cards';
import type { Rules } from './rules';
import type { Scenario } from './scenario';
import type { CampaignState, Mobilisation, Purchase, StrategicMap, UnitKind } from './types';

export interface ResourceAccess {
  oil: boolean;
  iron: boolean;
}

/** Can a nation reach a resource region: held by its own side, or by a neutral it trades with. */
export function canReach(state: CampaignState, nationId: string, regionId: string): boolean {
  const side = sideOf(state, nationId);
  const holder = state.regions[regionId].controller;
  if (side !== 'neutral' && sideOf(state, holder) === side) return true;
  return sideOf(state, holder) === 'neutral' && state.nations[nationId].tradeWith.includes(holder);
}

/** Regions within `range` land steps of a region (flying over anything), itself included. */
export function withinRange(map: StrategicMap, from: string, range: number): Set<string> {
  const seen = new Set([from]);
  let frontier = [from];
  for (let i = 0; i < range; i++) {
    const next: string[] = [];
    for (const id of frontier) for (const n of landNeighbours(map, id)) if (!seen.has(n)) { seen.add(n); next.push(n); }
    frontier = next;
  }
  return seen;
}

export interface OilBombing {
  /** Air strength of the bombing powers within range of the field, and the regions it flies from. */
  strength: number;
  bases: string[];
  /** Enough to stop the oil this season. */
  bombed: boolean;
}

/** Bombers over an oilfield (Ploiesti: British bombers from Greece, the threat that helped send Germany into Greece in
 *  April 1941). Only a field held by the bombers' enemy is bombed. */
export function oilBombing(state: CampaignState, map: StrategicMap, scenario: Scenario, field: string): OilBombing {
  const def = scenario.resources.oil.bombing?.[field];
  const none = { strength: 0, bases: [], bombed: false };
  if (!def) return none;
  const holderSide = regionSide(state, field);
  const reach = withinRange(map, field, def.range);
  let strength = 0;
  const bases = new Set<string>();
  for (const u of state.units) {
    if (u.kind !== 'air' || !def.by.includes(u.nation) || state.nations[u.nation]?.status !== 'active') continue;
    const side = sideOf(state, u.nation);
    if (side === 'neutral' || holderSide === side || holderSide === 'neutral' || !reach.has(u.location)) continue;
    if (regionSide(state, u.location) !== side) continue;
    strength += u.strength;
    bases.add(u.location);
  }
  return { strength, bases: [...bases].sort(), bombed: strength >= def.minAir };
}

export function resourceAccess(state: CampaignState, map: StrategicMap, scenario: Scenario, nationId: string): ResourceAccess {
  const { oil, iron } = scenario.resources;
  const side = sideOf(state, nationId);
  const hasOil = !oil.needs.includes(nationId)
    || oil.regions.some((r) => canReach(state, nationId, r) && !oilBombing(state, map, scenario, r).bombed);

  let hasIron = true;
  if (iron.needs.includes(nationId)) {
    const source = iron.regions.some((r) => canReach(state, nationId, r));
    // Winter: the Gulf of Bothnia freezes and ore goes by rail to Narvik, then down the Norwegian coast, where the
    // enemy can cut it by holding northern Norway, or by mining Norway's neutral waters (the Leads).
    // Summer: by ship across the Baltic, out of the enemy's reach (the Soviet Baltic Fleet was mined in from 1941).
    let route = true;
    if (seasonOf(state.turn).season === 'winter') {
      const narvik = regionSide(state, iron.winterRoute);
      const mined = !!state.flags['leads-mined'] && narvik === 'neutral';
      route = (narvik === side || narvik === 'neutral') && !mined;
    }
    hasIron = source && route;
  }
  return { oil: hasOil, iron: hasIron };
}

export interface IncomeBreakdown {
  homeIndustry: number;
  occupiedIndustry: number;
  share: number;
  base: number;
  ironPenalty: number;
  imports: number;
  tribute: number;
  /** Economic cards in force (negative for a cost). */
  cards: number;
  /** Favours from neutrals leaning this power's way (the politics layer). */
  neutrals: number;
  total: number;
}

/** Industry points a major power earns this season. */
export function incomeFor(state: CampaignState, map: StrategicMap, rules: Rules, scenario: Scenario, nationId: string): IncomeBreakdown {
  const nation = state.nations[nationId];
  const { home, occupied } = heldRegions(state, map, nationId);
  // Factories moved east keep paying from there; the regions they left pay a fraction.
  const homeIndustry = home.reduce((s, id) => s + regionIndustry(map, state, id), 0) + relocatedIndustry(map, state, nationId);
  // Occupied regions pay half their industry, or what the occupation card set for that nation.
  const occupiedIndustry = occupied.reduce((s, id) => s + regionIndustry(map, state, id) * occupiedShare(state, rules, map.regions[id].nation), 0);
  let industry = homeIndustry + occupiedIndustry;
  const res = resourceAccess(state, map, scenario, nationId);
  let ironPenalty = 0;
  if (!res.iron) {
    ironPenalty = industry * (1 - rules.resources.ironCutIndustryFactor);
    industry -= ironPenalty;
  }
  const share = mobilisationShare(state, rules, nationId);
  const base = Math.round(industry * share);

  let imports = 0;
  const bonus = rules.shipping.importBonus[nationId] ?? 0;
  // Before Lend-Lease, imports are bought with gold: none left, none bought.
  if (bonus > 0 && importsPaid(state, nationId)) {
    if (state.shipping >= rules.shipping.fullAt) imports = bonus;
    else if (state.shipping >= rules.shipping.halfAt) imports = Math.floor(bonus / 2);
  }

  // Surrendered nations pay a share of their remaining industry to the nation that beat them.
  let tribute = 0;
  for (const other of Object.values(state.nations)) {
    if (other.status !== 'surrendered' || other.lastAttacker !== nationId) continue;
    const kept = heldRegions(state, map, other.id).home.reduce((s, id) => s + map.regions[id].industry, 0);
    tribute += Math.round(kept * rules.tributeShare * share);
  }

  const neutrals = leanIncome(state, scenario, nationId);
  // Card costs can take income down to nothing, never below.
  const before = base + imports + tribute + neutrals;
  const cards = Math.max(cardIncome(state, nationId), -before);
  return { homeIndustry, occupiedIndustry, share, base, ironPenalty, imports, tribute, cards, neutrals, total: before + cards };
}

/** The share of industry a power's mobilisation turns into IP this season: total war pays only part of its gain in
 *  its first season (rules.mobilisation.total.firstSeasonGain). */
export function mobilisationShare(state: CampaignState, rules: Rules, nationId: string): number {
  const n = state.nations[nationId];
  const level = rules.mobilisation[n.mobilisation];
  const ramp = level.firstSeasonGain;
  if (ramp === undefined || n.totalSince !== state.turn || n.mobilisation !== 'total') return level.share;
  const war = rules.mobilisation.war.share;
  return war + (level.share - war) * ramp;
}

export function canChangeMobilisation(from: Mobilisation, to: Mobilisation, wonBattleLastSeason: boolean, atWar = false): boolean {
  if (from === to) return true;
  // Peace is gone once a power is at war.
  if (to === 'peace' && atWar) return false;
  // Total war can only be stepped down after a victory.
  if (from === 'total' && !wonBattleLastSeason) return false;
  return true;
}

export interface PurchaseResult {
  ok: boolean;
  cost: number;
  reason?: string;
}

/** Where a nation may place a new unit: home regions it holds that are in supply, or with `anywhereHeld` any region it
 *  holds in supply (rules.newUnitsAt 'held': new army groups form at the front); coastal zones for fleets. */
export function placementOk(state: CampaignState, map: StrategicMap, nationId: string, kind: UnitKind | 'fort', location: string, supplied: Set<string>, anywhereHeld = false): boolean {
  if (kind === 'fleet' || kind === 'uboat') {
    const zone = map.seaZones[location];
    return !!zone && zone.coast.some((c) => map.regions[c].nation === nationId && state.regions[c].controller === nationId && supplied.has(c));
  }
  const region = map.regions[location];
  if (!region || !supplied.has(location)) return false;
  if (kind === 'fort') return sideOf(state, state.regions[location].controller) === sideOf(state, nationId);
  return (anywhereHeld || region.nation === nationId) && state.regions[location].controller === nationId;
}

/** Validate and pay for one purchase. Repairs apply at once; builds join the queue. */
export function applyPurchase(state: CampaignState, map: StrategicMap, rules: Rules, p: Purchase, supplied?: Set<string>): PurchaseResult {
  const nation = state.nations[p.nation];
  if (!nation || !nation.major || nation.status !== 'active') return { ok: false, cost: 0, reason: `${p.nation} cannot buy` };
  const side = sideOf(state, p.nation);
  const held = heldRegions(state, map, p.nation);
  const inSupply = supplied ?? (side === 'neutral' ? new Set([...held.home, ...held.occupied]) : suppliedRegions(state, map, side));

  if (p.kind === 'repair') {
    const unit = p.target ? unitById(state, p.target) : undefined;
    if (!unit || unit.nation !== p.nation) return { ok: false, cost: 0, reason: 'no such unit to repair' };
    const where = isNaval(unit) ? null : unit.location;
    if (where && !inSupply.has(where)) return { ok: false, cost: 0, reason: `${unit.id} is out of supply` };
    const amount = Math.min(p.amount ?? unit.full - unit.strength, unit.full - unit.strength);
    if (amount <= 0) return { ok: false, cost: 0, reason: `${unit.id} is at full strength` };
    const cost = amount * rules.costs.repair;
    if (cost > nation.bank) return { ok: false, cost, reason: 'not enough IP' };
    nation.bank -= cost;
    unit.strength += amount;
    return { ok: true, cost };
  }

  const cost = rules.costs[p.kind];
  if (cost > nation.bank) return { ok: false, cost, reason: 'not enough IP' };
  const ready = state.turn + rules.buildDelay[p.kind];

  if (p.kind === 'fort') {
    if (!p.location || !placementOk(state, map, p.nation, 'fort', p.location, inSupply)) return { ok: false, cost, reason: 'fort must go in a friendly region in supply' };
    const queued = state.builds.filter((b) => b.kind === 'fort' && b.location === p.location).length;
    if (state.regions[p.location].fortLevel + queued >= rules.maxFortLevel) return { ok: false, cost, reason: 'fort already at the top level' };
    nation.bank -= cost;
    state.builds.push({ nation: p.nation, kind: 'fort', location: p.location, readyTurn: ready });
    return { ok: true, cost };
  }

  // A strength point added to an existing unit, or a new unit of strength 1.
  if (p.target) {
    const unit = unitById(state, p.target);
    if (!unit || unit.nation !== p.nation || unit.kind !== p.kind) return { ok: false, cost, reason: 'target unit does not match' };
    const queued = state.builds.filter((b) => b.target === unit.id).length;
    if (unit.full + queued >= rules.maxStrength[unit.kind]) return { ok: false, cost, reason: `${unit.id} is at maximum size` };
    if (isLand(unit) || unit.kind === 'air') {
      if (!inSupply.has(unit.location)) return { ok: false, cost, reason: `${unit.id} is out of supply` };
    }
    nation.bank -= cost;
    state.builds.push({ nation: p.nation, kind: p.kind, location: unit.location, target: unit.id, readyTurn: ready });
    return { ok: true, cost };
  }
  const anywhere = rules.newUnitsAt === 'held';
  if (!p.location || !placementOk(state, map, p.nation, p.kind, p.location, inSupply, anywhere)) {
    return { ok: false, cost, reason: `new ${p.kind} must appear in a ${anywhere ? '' : 'home '}region it holds (or home coast) in supply` };
  }
  nation.bank -= cost;
  state.builds.push({ nation: p.nation, kind: p.kind, location: p.location, readyTurn: ready });
  return { ok: true, cost };
}

/** Builds whose time has come join the map. */
export function deployBuilds(state: CampaignState): string[] {
  const notes: string[] = [];
  const waiting = [];
  for (const b of state.builds) {
    if (b.readyTurn > state.turn) { waiting.push(b); continue; }
    const nation = state.nations[b.nation];
    if (nation.status !== 'active') continue;
    if (b.kind === 'fort') {
      state.regions[b.location].fortLevel += 1;
      notes.push(`${nation.name} finished a fort in ${b.location}`);
      continue;
    }
    const target = b.target ? unitById(state, b.target) : undefined;
    if (target) {
      target.full += 1;
      target.strength += 1;
    } else {
      // New unit, or the target unit was lost: the strength point forms a new unit where it was ordered,
      // as long as that place is still friendly (sea zones always are).
      const region = state.regions[b.location];
      if (region && sideOf(state, region.controller) !== sideOf(state, b.nation)) {
        notes.push(`${nation.name} lost a build: ${b.location} fell before it was ready`);
        continue;
      }
      state.units.push({ id: `u${state.nextUnitId++}`, nation: b.nation, kind: b.kind, strength: 1, full: 1, location: b.location });
    }
  }
  state.builds = waiting;
  return [...new Set(notes)];
}
