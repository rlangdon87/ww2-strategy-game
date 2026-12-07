import { type Hex, distance, hexKey, neighbors } from './hex';
import { activeMods, keptOut, moveMod } from './plans';
import type { GameState, Unit } from './types';
import { suppliedHexes } from './supply';
import { type World, enemyOf, enemyZone, liveUnits, riverBetween, terrainAt, unbridgedRiver, unitAt } from './world';

// Every hex a unit can reach this phase, with the movement points it would cost.
// crossings: river edges crossed on the cheapest route there (for the unit's service record).
export function reachableHexes(world: World, state: GameState, unit: Unit): Map<string, { hex: Hex; cost: number; crossings?: number }> {
  const result = new Map<string, { hex: Hex; cost: number; crossings?: number }>();
  const zone = enemyZone(world, state, unit.side);
  const budget = unit.movesLeft;
  // Rail reserves: before moving, the unit may go to any empty supplied hex away from the enemy.
  const rail = state.effects?.find((e) => e.kind === 'rail' && e.unitId === unit.id);
  if (state.phase === 'move' && rail && budget > 0 && budget === unitMaxMoves(world, unit, state)) {
    for (const key of suppliedHexes(world, state, unit.side)) {
      const hex = key.split(',').map(Number) as Hex;
      if (!unitAt(state, hex) && !zone.has(key) && !keptOut(world, state, unit, hex) && distance(unit.hex, hex) <= (rail.bonus ?? 99)) result.set(key, { hex, cost: budget });
    }
    return result;
  }
  const startKey = hexKey(unit.hex);
  const startsInZone = zone.has(startKey);
  // Breakout: tanks may push on through a hex touched by only one enemy unit, at extra cost. Hexes next to two or
  // more enemy units (a real line) still stop them. In the Exploit phase any tanks may; in the Move phase (with
  // moveZocBreakout) only tanks free of command delay, that is German ones or Allied ones with radio.
  const mv = world.rules.movement;
  const delayNations = (world.rules.tactics?.commandDelayNations as string[] | undefined) ?? [];
  const quick = !delayNations.includes(unit.nation ?? '') || !!unit.traits?.includes('radio');
  const breakout = ((state.phase === 'exploit' && !!mv.exploitZocBreakout) || (state.phase === 'move' && !!mv.moveZocBreakout && quick)) && !!world.rules.unitTypes[unit.type].armour;
  const zoneCount = breakout ? enemyZoneCount(world, state, unit.side) : undefined;
  const keepOut = activeMods(state, 'keepOut').length > 0;
  const best = new Map<string, number>([[startKey, 0]]);
  const queue: { hex: Hex; cost: number; rivers: number }[] = [{ hex: unit.hex, cost: 0, rivers: 0 }];

  while (queue.length) {
    queue.sort((a, b) => a.cost - b.cost);
    const { hex, cost, rivers } = queue.shift()!;
    const key = hexKey(hex);
    // A unit that enters an enemy zone must stop there (unless it is breaking out through a thin screen).
    if (key !== startKey && zone.has(key) && !(zoneCount && (zoneCount.get(key) ?? 0) <= 1)) continue;

    for (const next of neighbors(hex, world.cols, world.rows)) {
      const nextKey = hexKey(next);
      const occupant = unitAt(state, next);
      if (occupant && occupant.side !== unit.side) continue; // enemy hexes are blocked
      // Friendly units can be passed through, but a move can't end on one (one unit per hex).
      const t = terrainAt(world, next);
      if (t.impassable) continue;
      if (keepOut && keptOut(world, state, unit, next)) continue;
      let stepCost = t.moveCost;
      const river = riverBetween(world, hex, next);
      if (river && unbridgedRiver(world, state, hex, next)) {
        // Tanks and trucks need a bridge; infantry can cross in boats, slowly.
        if (world.rules.river.mechanizedNeedBridge && world.rules.unitTypes[unit.type].exploits) continue;
        stepCost += world.rules.river.crossCost;
      }
      if (key === startKey && startsInZone) stepCost += world.rules.movement.leaveEnemyZoneExtraCost;
      if (zoneCount && zone.has(nextKey)) stepCost += mv.zocBreakoutCost ?? 1;
      const total = cost + stepCost;
      // A unit can always move at least one hex if it has any movement left.
      const allowed = total <= budget || (key === startKey && budget > 0 && budget === unitMaxMoves(world, unit, state));
      if (!allowed) continue;
      if ((best.get(nextKey) ?? Infinity) <= total) continue;
      best.set(nextKey, total);
      const crossed = rivers + (river ? 1 : 0);
      if (!occupant) result.set(nextKey, { hex: next, cost: Math.min(total, budget), crossings: crossed });
      queue.push({ hex: next, cost: total, rivers: crossed });
    }
  }
  return result;
}

function enemyZoneCount(world: World, state: GameState, side: GameState['side']): Map<string, number> {
  const out = new Map<string, number>();
  for (const e of liveUnits(state, enemyOf(side))) for (const n of neighbors(e.hex, world.cols, world.rows)) out.set(hexKey(n), (out.get(hexKey(n)) ?? 0) + 1);
  return out;
}

export function unitMaxMoves(world: World, unit: Unit, state: GameState): number {
  const type = world.rules.unitTypes[unit.type];
  let moves = type.movement;
  if (state.phase === 'exploit') {
    if (!type.exploits) return 0;
    moves = Math.floor(moves * world.rules.movement.exploitMovementMultiplier);
  }
  const march = state.effects?.find((e) => e.kind === 'forcedMarch' && e.owner === unit.side);
  if (march && type.exploits && state.phase === 'move') moves += march.bonus ?? 0;
  // A Bold arrow order drives tanks and motorised units on: +1 movement.
  if (type.exploits && state.phase === 'move' && state.arrows?.some((a) => a.intent === 'bold' && a.unitIds.includes(unit.id))) moves += 1;
  const mm = moveMod(world, state, unit);
  if (mm.frozen) return 0;
  if (state.phase === 'move') moves += mm.bonus;
  if (!unit.inSupply) moves = Math.floor(moves * world.rules.supply.outOfSupplyMovementMultiplier);
  return moves;
}
