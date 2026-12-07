// Where a unit may move this season. Shared by the season loop (to check orders) and the AI (to plan them),
// so the computer never plans a move the rules would refuse.
//   Land units march `movement` regions through ground their side holds.
//   Rail: away from the fighting they go up to `rail` regions, as long as they do not pass through a region
//   that touches the enemy (they may stop in one). This is how Germany shifts east in 1941.
//   Sea lift: a land unit in a port may sail to any friendly port linked by sea zones the enemy fleet does not
//   dominate. Each side has a few sea lifts per season (rules.movement.seaLift).
//   Air fleets fly `movement` regions through friendly ground, hopping across sea zones to friendly coasts.
import { landNeighbours } from './map';
import { enemyDominates, enemyOf, regionSide } from './state';
import type { Rules } from './rules';
import type { CampaignState, Side, StrategicMap, Unit } from './types';

/** Does this region touch a region held by the enemy? */
export function touchesEnemy(state: CampaignState, map: StrategicMap, side: Side, regionId: string): boolean {
  const enemy = enemyOf(side);
  return landNeighbours(map, regionId).some((n) => regionSide(state, n) === enemy);
}

function walk(state: CampaignState, map: StrategicMap, side: Side, from: string, steps: number, viaSea: boolean, stopAtFront: boolean): Set<string> {
  const seen = new Set([from]);
  let frontier = [from];
  for (let i = 0; i < steps && frontier.length; i++) {
    const next: string[] = [];
    for (const id of frontier) {
      if (stopAtFront && id !== from && touchesEnemy(state, map, side, id)) continue;
      const around = [...landNeighbours(map, id)];
      if (viaSea) for (const z of map.regions[id].sea) around.push(...map.seaZones[z].coast);
      for (const n of around) {
        if (seen.has(n) || regionSide(state, n) !== side) continue;
        seen.add(n);
        next.push(n);
      }
    }
    frontier = next;
  }
  return seen;
}

/** Regions a land or air unit can reach overland (or by air) this season, its own region included. */
export function overlandReach(state: CampaignState, map: StrategicMap, rules: Rules, side: Side, unit: Unit): Set<string> {
  if (unit.kind === 'air') return walk(state, map, side, unit.location, rules.movement.air, true, false);
  const march = walk(state, map, side, unit.location, rules.movement[unit.kind], false, false);
  const rail = rules.movement.rail ?? 0;
  if (rail > rules.movement[unit.kind]) for (const r of walk(state, map, side, unit.location, rail, false, true)) march.add(r);
  return march;
}

/** Friendly ports a land unit in `from` can sail to, through sea zones the enemy fleet does not dominate. */
export function seaReach(state: CampaignState, map: StrategicMap, side: Side, from: string): Set<string> {
  const out = new Set<string>();
  const region = map.regions[from];
  if (!region) return out;
  const seen = new Set<string>();
  const queue = region.sea.filter((z) => !enemyDominates(state, z, side));
  while (queue.length) {
    const z = queue.shift()!;
    if (seen.has(z)) continue;
    seen.add(z);
    for (const c of map.seaZones[z].coast) if (c !== from && regionSide(state, c) === side) out.add(c);
    for (const next of map.seaZones[z].sea) if (!seen.has(next) && !enemyDominates(state, next, side)) queue.push(next);
  }
  return out;
}

/** Sea zones a fleet or U-boat can reach this season. */
export function zoneReach(map: StrategicMap, from: string, steps: number): Set<string> {
  const seen = new Set([from]);
  let frontier = [from];
  for (let i = 0; i < steps; i++) {
    frontier = frontier.flatMap((z) => map.seaZones[z].sea).filter((z) => !seen.has(z));
    frontier.forEach((z) => seen.add(z));
  }
  return seen;
}
