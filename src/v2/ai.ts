// A simple baseline strategic AI, used for headless campaigns and as a sparring partner until
// the doctrine-based AI (roadmap Phase 4) replaces it. It repairs, reinforces the front,
// moves rear armies forward and picks its best attack as the season's Major offensive.
import { turnOf } from './calendar';
import { battleOdds, defenceMultiplier } from './combat';
import { resourceAccess } from './economy';
import { landNeighbours } from './map';
import { activeMajors, enemyOf, isLand, landUnitsAt, regionSide, sideOf } from './state';
import { suppliedRegions } from './supply';
import type { World } from './season';
import type { Attack, CampaignState, Move, Purchase, Side, SideOrders, Unit } from './types';

/** May this nation's AI invade the given neutral this season? */
function mayInvade(world: World, state: CampaignState, attacker: string, neutral: string): boolean {
  const plans = world.scenario.ai.neutralTargets[attacker] ?? [];
  return plans.some((p) => state.turn >= turnOf(p.from) && p.nations.includes(neutral));
}

function isTarget(world: World, state: CampaignState, side: Side, attacker: string, regionId: string): boolean {
  const rs = regionSide(state, regionId);
  if (rs === enemyOf(side)) return true;
  return rs === 'neutral' && mayInvade(world, state, attacker, state.regions[regionId].controller);
}

function frontRegions(world: World, state: CampaignState, side: Side): Set<string> {
  const front = new Set<string>();
  for (const id of world.map.regionIds) {
    if (regionSide(state, id) !== side) continue;
    if (landNeighbours(world.map, id).some((n) => regionSide(state, n) === enemyOf(side))) front.add(id);
  }
  return front;
}

export function planOrders(world: World, input: CampaignState, side: Side): SideOrders {
  const state: CampaignState = structuredClone(input);
  const { map, rules } = world;
  const majors = activeMajors(state, side);
  const front = frontRegions(world, state, side);
  const supplied = suppliedRegions(state, map, side);

  // ---- Spending ----
  // Income has not been paid yet when orders are written, so budget on bank + last income.
  const purchases: Purchase[] = [];
  for (const nation of majors) {
    const n = state.nations[nation];
    let budget = n.bank + n.lastIncome;
    const mine = state.units.filter((u) => u.nation === nation && supplied.has(u.location) && isLand(u));
    const byNeed = [...mine].sort((a, b) => Number(front.has(b.location)) - Number(front.has(a.location)) || a.strength - b.strength);
    for (const u of byNeed) {
      const amount = Math.min(u.full - u.strength, Math.floor(budget / rules.costs.repair));
      if (amount > 0) {
        purchases.push({ nation, kind: 'repair', target: u.id, amount });
        budget -= amount * rules.costs.repair;
      }
    }
    const planned = new Map<string, number>();
    for (const b of state.builds) if (b.target) planned.set(b.target, (planned.get(b.target) ?? 0) + 1);
    const oil = resourceAccess(state, map, world.scenario, nation).oil;
    let guard = 0;
    while (budget >= rules.costs.infantry && guard++ < 20) {
      const wantArmour = oil && budget >= rules.costs.armour && guard % 3 === 0;
      const kind = wantArmour ? 'armour' : 'infantry';
      const candidates = byNeed
        .filter((u) => u.kind === kind && u.full + (planned.get(u.id) ?? 0) < rules.maxStrength[kind])
        .sort((a, b) => Number(front.has(b.location)) - Number(front.has(a.location)) || (a.full + (planned.get(a.id) ?? 0)) - (b.full + (planned.get(b.id) ?? 0)));
      const target = candidates[0];
      if (target) {
        purchases.push({ nation, kind, target: target.id });
        planned.set(target.id, (planned.get(target.id) ?? 0) + 1);
      } else if (n.capital && state.regions[n.capital].controller === nation && supplied.has(n.capital)) {
        purchases.push({ nation, kind, location: n.capital });
      } else break;
      budget -= rules.costs[kind];
    }
  }

  // ---- Movement: rear armies march toward the most threatened front region ----
  const strengthAt = (r: string, who: (u: Unit) => boolean) => landUnitsAt(state, r).filter(who).reduce((t, u) => t + u.strength, 0);
  const isEnemy = (u: Unit) => sideOf(state, u.nation) === enemyOf(side);
  const isMine = (u: Unit) => sideOf(state, u.nation) === side;
  const threat = (r: string) => landNeighbours(map, r).reduce((t, n) => t + strengthAt(n, isEnemy), 0);
  const need = new Map<string, number>();
  for (const r of front) {
    const mult = defenceMultiplier(map.regions[r].terrain, state.regions[r].fortLevel, rules);
    need.set(r, threat(r) - strengthAt(r, isMine) * mult + map.regions[r].industry / 2 + 1);
  }
  const moves: Move[] = [];
  for (const u of state.units) {
    if (!isLand(u) || !majors.includes(u.nation) || front.has(u.location)) continue;
    // Keep one army group at home in the capital.
    const n = state.nations[u.nation];
    if (u.location === n.capital && landUnitsAt(state, u.location).filter((x) => x.nation === u.nation).length <= 1) continue;
    // Distance from this unit to every friendly region.
    const dist = new Map<string, number>([[u.location, 0]]);
    const prev = new Map<string, string>();
    let frontier = [u.location];
    while (frontier.length) {
      const next: string[] = [];
      for (const r of frontier) for (const x of landNeighbours(map, r)) {
        if (dist.has(x) || regionSide(state, x) !== side) continue;
        dist.set(x, dist.get(r)! + 1);
        prev.set(x, r);
        next.push(x);
      }
      frontier = next;
    }
    const goal = [...front]
      .filter((r) => dist.has(r))
      .sort((x, y) => (need.get(y)! - dist.get(y)! * 2) - (need.get(x)! - dist.get(x)! * 2) || x.localeCompare(y))[0];
    if (!goal) continue;
    // Walk back from the goal to find how far this unit gets this season.
    const path = [goal];
    while (path[0] !== u.location) path.unshift(prev.get(path[0])!);
    const to = path[Math.min(rules.movement[u.kind], path.length - 1)];
    if (to !== u.location) {
      moves.push({ unit: u.id, to });
      u.location = to;
      if (front.has(to)) need.set(to, need.get(to)! - u.strength);
    }
  }

  // ---- Attacks, judged on positions after the moves ----
  type Option = { from: string; target: string; units: Unit[]; ratio: number; score: number };
  const options: Option[] = [];
  for (const id of map.regionIds) {
    if (regionSide(state, id) !== side) continue;
    const units = landUnitsAt(state, id).filter((u) => majors.includes(u.nation));
    if (!units.length) continue;
    const lead = units.sort((a, b) => b.strength - a.strength)[0].nation;
    const waitUntil = world.scenario.ai.noAttacksBefore?.[lead];
    if (waitUntil && state.turn < turnOf(waitUntil)) continue;
    for (const t of landNeighbours(map, id)) {
      if (!isTarget(world, state, side, lead, t)) continue;
      const defSide = enemyOf(side);
      const defenders = landUnitsAt(state, t).filter((u) => sideOf(state, u.nation) !== side && (sideOf(state, u.nation) === defSide || sideOf(state, u.nation) === 'neutral'));
      const air = (where: string, who: (u: Unit) => boolean) => state.units.filter((u) => u.kind === 'air' && u.location === where && who(u));
      const { attack, defence } = battleOdds(
        { units, air: air(id, (u) => sideOf(state, u.nation) === side), supplied: supplied.has(id), oil: resourceAccess(state, map, world.scenario, lead).oil },
        { units: defenders, air: air(t, (u) => sideOf(state, u.nation) !== side), supplied: true, oil: true },
        map.regions[t].terrain, state.regions[t].fortLevel, rules,
      );
      const ratio = defence > 0 ? attack / defence : 99;
      const isCapital = Object.values(state.nations).some((n) => n.capital === t);
      const score = ratio * (1 + map.regions[t].industry / 10 + (isCapital ? 0.5 : 0));
      options.push({ from: id, target: t, units, ratio, score });
    }
  }
  options.sort((a, b) => b.score - a.score || a.from.localeCompare(b.from) || a.target.localeCompare(b.target));
  const attacks: Attack[] = [];
  const usedFrom = new Set<string>();
  const usedTarget = new Set<string>();
  let majorUsed = false;
  for (const o of options) {
    if (usedFrom.has(o.from) || usedTarget.has(o.target)) continue;
    let major = false;
    if (!majorUsed && o.ratio >= 1.3) major = true;
    else if (o.ratio < 2.5) continue;
    // Leave the weakest army group behind if other enemies border the region.
    let units = o.units;
    const otherThreat = landNeighbours(map, o.from).some((n) => n !== o.target && strengthAt(n, isEnemy) > 0);
    if (otherThreat) {
      if (units.length < 2) continue;
      units = [...units].sort((x, y) => y.strength - x.strength).slice(0, -1);
    }
    attacks.push({ from: o.from, target: o.target, units: units.map((u) => u.id), major });
    usedFrom.add(o.from);
    usedTarget.add(o.target);
    if (major) majorUsed = true;
  }

  return { purchases, moves, attacks };
}
