// Arrow orders with commander's intent: give a group of units a destination and a style, Bold or Cautious,
// and the units carry it out turn after turn until they arrive or the order is cancelled.
//
// Bold:     tanks and motorised units get +1 movement; arrow attacks go in at 3:2 or better;
//           units may end their move next to the enemy.
// Cautious: units never end their move next to two or more enemy units; units that don't move dig in
//           (enemy attacks on them one column worse); arrow attacks go in only at 2:1 or better.
import { type CombatOutcome, eligibleAttackers, previewCombat } from './combat';
import { advanceAfterCombat, attack, moveUnit, visibleEnemies } from './game';
import { type Hex, distance, hexKey, neighbors } from './hex';
import { reachableHexes, unitMaxMoves } from './movement';
import { cutByMove, suppliedHexes } from './supply';
import type { Arrow, GameState, Intent, Side, Unit } from './types';
import { type World, enemyOf, hasEffect, liveUnits, placeAt, terrainAt, unbridgedRiver } from './world';

export const INTENT = {
  bold: { label: 'Bold', minColumn: '3:2', moveBonus: 1,
    text: 'Tanks and motorised units +1 movement. Arrow attacks go in at 3:2 or better. Units may end next to the enemy.' },
  cautious: { label: 'Cautious', minColumn: '2:1', moveBonus: 0,
    text: 'Units never stop next to two or more enemy units. Units that hold still dig in (enemy attacks one column worse). Arrow attacks go in only at 2:1 or better.' },
} as const;

// An arrow that stopped because the next hex is past the supply line (or would cut a friend off).
export const HELD_AT_SUPPLY = 'held at the edge of supply: bring a headquarters forward or take a city';

export interface ArrowMove { unitId: string; from: Hex; to: Hex }
export interface ArrowAttack { attackerIds: string[]; defenderId: string; outcome: CombatOutcome }

export const arrowOf = (state: GameState, unitId: string): Arrow | undefined => state.arrows?.find((a) => a.unitIds.includes(unitId));

// Gives an arrow order. Units already under another arrow move to this one.
export function addArrow(world: World, state: GameState, side: Side, unitIds: string[], target: Hex, intent: Intent): Arrow | null {
  const ids = unitIds.filter((id) => {
    const u = state.units.find((x) => x.id === id);
    return u && u.onMap && u.side === side && world.rules.unitTypes[u.type].movement > 0;
  });
  if (!ids.length) return null;
  const arrows = (state.arrows ??= []);
  for (const a of arrows) a.unitIds = a.unitIds.filter((id) => !ids.includes(id));
  state.arrows = arrows.filter((a) => a.unitIds.length);
  const arrow: Arrow = { id: `ar${state.turn}-${(state.arrowSeq = (state.arrowSeq ?? 0) + 1)}`, side, unitIds: ids, target: [...target] as Hex, intent, turn: state.turn };
  state.arrows.push(arrow);
  // Units that haven't moved yet this movement phase get their movement recounted (Bold adds 1).
  if (state.phase === 'move') for (const id of ids) {
    const u = state.units.find((x) => x.id === id)!;
    if (!u.moved) u.movesLeft = unitMaxMoves(world, u, state);
  }
  return arrow;
}

export function cancelArrow(world: World, state: GameState, id: string): void {
  const a = state.arrows?.find((x) => x.id === id);
  state.arrows = (state.arrows ?? []).filter((x) => x.id !== id);
  if (a && state.phase === 'move') for (const uid of a.unitIds) {
    const u = state.units.find((x) => x.id === uid);
    if (u && !u.moved) u.movesLeft = unitMaxMoves(world, u, state);
  }
}

// Drops dead units, and arrows that have arrived (a unit on or next to the target, which is ours) or have no units.
export function tidyArrows(world: World, state: GameState): string[] {
  const done: string[] = [];
  for (const a of state.arrows ?? []) {
    a.unitIds = a.unitIds.filter((id) => state.units.some((u) => u.id === id && u.onMap && u.steps > 0));
    const units = a.unitIds.map((id) => state.units.find((u) => u.id === id)!);
    const there = units.some((u) => distance(u.hex, a.target) === 0)
      || (units.some((u) => distance(u.hex, a.target) <= 1) && !state.units.some((u) => u.onMap && u.side !== a.side && distance(u.hex, a.target) === 0));
    if (!a.unitIds.length || there) done.push(a.id);
  }
  state.arrows = (state.arrows ?? []).filter((a) => !done.includes(a.id));
  return done;
}

// Movement phase (or exploit): every arrow of the side to move takes a step toward its target.
export function runArrowMoves(world: World, state: GameState): ArrowMove[] {
  if (state.phase !== 'move' && state.phase !== 'exploit') return [];
  const moves: ArrowMove[] = [];
  const seenIds = visibleEnemies(world, state, state.side);
  const seen = liveUnits(state, enemyOf(state.side)).filter((e) => seenIds.has(e.id));
  tidyArrows(world, state);
  for (const a of (state.arrows ?? []).filter((x) => x.side === state.side)) {
    let movedAny = false;
    // A unit holding a city stays put unless it is the only unit on the arrow.
    const units = a.unitIds.map((id) => state.units.find((u) => u.id === id && u.onMap && u.movesLeft > 0)).filter((u): u is Unit => !!u)
      .filter((u) => !(a.unitIds.length > 1 && placeAt(world, u.hex) && state.owners[hexKey(u.hex)] === state.side && !a.unitIds.some((o) => o !== u.id && distance(state.units.find((x) => x.id === o)!.hex, u.hex) === 0)))
      .sort((x, y) => distance(x.hex, a.target) - distance(y.hex, a.target));
    let heldBySupply = false;
    for (const u of units) {
      // Supply is traced again after every move: one unit leaving a hex can close the corridor behind another.
      const supplied = suppliedHexes(world, state, state.side);
      const near = (h: Hex) => seen.filter((e) => distance(e.hex, h) <= 1).length;
      const cost = (h: Hex) => distance(h, a.target) + (supplied.has(hexKey(h)) ? 0 : 1.5) - terrainAt(world, h).defenseShift * 0.1
        + (a.intent === 'bold' ? Math.max(0, near(h) - 1) * 0.8 : near(h) * 0.6);
      const hq = !!world.rules.unitTypes[u.type].hq;
      // A group keeps together: a unit within 2 hexes of another unit on the arrow stays within 2 of one.
      const mates = a.unitIds.filter((id) => id !== u.id).map((id) => state.units.find((x) => x.id === id)).filter((m): m is Unit => !!m && m.onMap && m.steps > 0);
      const together = mates.some((m) => distance(m.hex, u.hex) <= 2);
      const here = cost(u.hex);
      const options: { hex: Hex; v: number }[] = [];
      for (const { hex } of reachableHexes(world, state, u).values()) {
        if (a.intent === 'cautious' && near(hex) >= 2) continue;
        // Never off the end of the supply line (unless already cut off), and headquarters never next to the enemy.
        if (!supplied.has(hexKey(hex)) && u.inSupply) { if (distance(hex, a.target) < distance(u.hex, a.target)) heldBySupply = true; continue; }
        if (hq && near(hex) > 0) continue;
        if (together && !mates.some((m) => distance(m.hex, hex) <= 2)) continue;
        const v = cost(hex);
        if (v < here - 0.01) options.push({ hex, v });
      }
      options.sort((x, y) => x.v - y.v);
      // The best hex that doesn't cut any of our units off.
      const pick = options.find((o) => !cutByMove(world, state, u.id, o.hex).length);
      if (!pick) { if (options.length) heldBySupply = true; continue; }
      const from: Hex = [...u.hex] as Hex;
      if (moveUnit(world, state, u.id, pick.hex)) { moves.push({ unitId: u.id, from, to: [...pick.hex] as Hex }); movedAny = true; }
    }
    if (state.phase === 'move') a.stalled = movedAny || !units.length ? undefined : heldBySupply ? HELD_AT_SUPPLY : stallReason(world, state, a, seen, suppliedHexes(world, state, state.side));
  }
  if (state.phase === 'move') digInCautious(world, state);
  return moves;
}

// Why an arrow made no progress this turn, in plain words.
function stallReason(world: World, state: GameState, a: Arrow, seen: Unit[], supplied: Set<string>): string {
  const units = a.unitIds.map((id) => state.units.find((u) => u.id === id)).filter((u): u is Unit => !!u && u.onMap);
  const lead = [...units].sort((x, y) => distance(x.hex, a.target) - distance(y.hex, a.target))[0];
  if (!lead) return 'no units left';
  if (!lead.inSupply) return 'out of supply';
  if (seen.some((e) => distance(e.hex, lead.hex) <= 1)) return 'enemy in the way: attack or go round';
  if (world.rules.unitTypes[lead.type].exploits && unbridgedRiverAhead(world, state, lead, a.target)) return 'river without a bridge: play Pontoon bridge';
  if (!supplied.size) return 'no supply';
  return a.intent === 'cautious' ? 'Cautious: every hex closer is too exposed' : 'no hex closer it can reach';
}

function unbridgedRiverAhead(world: World, state: GameState, u: Unit, target: Hex): boolean {
  const d = distance(u.hex, target);
  return neighbors(u.hex, world.cols, world.rows).some((h) => distance(h, target) < d && unbridgedRiver(world, state, u.hex, h));
}

// Cautious units that have not moved this turn dig in, until the side's next turn.
export function digInCautious(world: World, state: GameState): void {
  for (const a of (state.arrows ?? []).filter((x) => x.side === state.side && x.intent === 'cautious')) {
    for (const id of a.unitIds) {
      const u = state.units.find((x) => x.id === id);
      if (!u || !u.onMap || u.moved || hasEffect(state, 'digIn', u.id)) continue;
      state.effects.push({ kind: 'digIn', owner: u.side, name: 'Cautious: dug in', unitId: u.id });
    }
  }
}

const colIndex = (world: World, label: string) => world.rules.combat.columns.findIndex((c) => c.label === label);

// Attack phase: arrow units attack enemies next to them when the odds meet their intent.
export function runArrowAttacks(world: World, state: GameState): ArrowAttack[] {
  if (state.phase !== 'combat') return [];
  const out: ArrowAttack[] = [];
  for (let guard = 0; guard < 30; guard++) {
    const seenIds = visibleEnemies(world, state, state.side);
    let best: { attackers: Unit[]; defender: Unit; column: number } | null = null;
    for (const e of liveUnits(state, enemyOf(state.side)).filter((x) => seenIds.has(x.id))) {
      const elig = eligibleAttackers(world, state, e).filter((u) => arrowOf(state, u.id)?.side === state.side);
      if (!elig.length) continue;
      // Group by intent: a Bold unit and a Cautious unit only join the same attack if it meets the Cautious bar.
      const intents = new Set(elig.map((u) => arrowOf(state, u.id)!.intent));
      const need = Math.max(...[...intents].map((i) => colIndex(world, INTENT[i].minColumn)));
      const p = previewCombat(world, elig, e, state, { viewer: state.side });
      if (p.column < need) continue;
      if (!best || p.column > best.column) best = { attackers: elig, defender: e, column: p.column };
    }
    if (!best) break;
    const outcome = attack(world, state, best.attackers.map((u) => u.id), best.defender.id);
    if (!outcome) break;
    out.push({ attackerIds: best.attackers.map((u) => u.id), defenderId: best.defender.id, outcome });
    // Bold units take ground they win; Cautious units stay where they are.
    if (outcome.hexVacated) {
      const mover = best.attackers.filter((u) => u.onMap && arrowOf(state, u.id)?.intent === 'bold' && world.rules.unitTypes[u.type].movement > 0
        && !(placeAt(world, u.hex) && state.owners[hexKey(u.hex)] === state.side))
        .sort((x, y) => distance(x.hex, best!.defender.hex) - distance(y.hex, best!.defender.hex))[0];
      if (mover) advanceAfterCombat(world, state, mover.id, outcome.hexVacated);
    }
  }
  return out;
}
