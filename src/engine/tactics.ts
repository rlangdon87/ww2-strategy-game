// Round 10: how a corps fights its battle. Attack styles, defence orders, traits, doctrine and combined arms.
import { areAdjacent, distance, type Hex } from './hex';
import type { AttackStyle, GameState, Side, Trait, Unit } from './types';
import { type World, hasEffect, liveUnits, terrainAt } from './world';

export interface TacticsRules {
  preparedShift: number;
  probeTable: ('AL' | 'NE' | 'DR')[];
  probeMinSteps: number;
  thickArmourShift: number;
  fuelHungryMaxMove: number;
  commandDelayShift: number;
  firePlanShift: number;
  shakenShift: number;
  tanksAloneShift: number;
  firePlanNations: string[];
  commandDelayNations: string[];
  wearLimit: number;
  wornAttackMultiplier: number;
  refitToSteps?: number; // a resting tank or motorised unit below this many steps regains one (round 11b; off if unset)
}

export const TRAIT_TEXT: Record<Trait, { name: string; icon: string; text: string }> = {
  thickArmour: { name: 'Thick armour', icon: '🛡', text: 'Thick armour: Hasty attacks on it are 1 step worse. A Prepared attack ignores this.' },
  fuelHungry: { name: 'Fuel-hungry', icon: '⛽', text: 'Fuel-hungry: if it moves more than 2 hexes in a turn, it can\'t attack that turn.' },
  radio: { name: 'Radio', icon: '📡', text: 'Radio: no command delay, so it attacks straight after moving at full odds.' },
  brittle: { name: 'Brittle', icon: '💔', text: 'Brittle reservists: when it or a friendly neighbour is hit by a German air strike, broken or destroyed, it is Shaken until its next turn (attacks on it 1 step better).' },
};

export const tr = (world: World): TacticsRules => world.rules.tactics as unknown as TacticsRules;
export const hasTrait = (u: Unit, t: Trait) => !!u.traits?.includes(t);

// Can this side see the unit's traits? Own units always; enemy ones once probed, attacked or watched for a turn.
export const traitsKnown = (state: GameState | undefined, viewer: Side | undefined, u: Unit) =>
  !state || !viewer || u.side === viewer || !!state.revealed?.includes(u.id);
export const orderKnown = (state: GameState | undefined, viewer: Side | undefined, u: Unit) =>
  !state || !viewer || u.side === viewer || !!state.orderSeen?.includes(u.id);

export function reveal(state: GameState, u: Unit, order = true): void {
  state.revealed ??= [];
  if (!state.revealed.includes(u.id)) state.revealed.push(u.id);
  if (order) {
    state.orderSeen ??= [];
    if (!state.orderSeen.includes(u.id)) state.orderSeen.push(u.id);
  }
}

export const canStandFast = (u: Unit) => u.quality !== 'green';

// A Prepared attack: one of the attackers marked this hex at the end of its side's last turn.
export function preparedBy(state: GameState | undefined, attackers: Unit[], defender: Unit): Unit | undefined {
  if (!state) return undefined;
  return attackers.find((a) => a.preparing && a.preparing.turn === state.turn - 1
    && a.preparing.hex[0] === defender.hex[0] && a.preparing.hex[1] === defender.hex[1]);
}

// Units that can still be marked Preparing this turn against this enemy.
export function canPrepare(world: World, state: GameState, u: Unit, target: Unit): boolean {
  return u.side === state.side && u.onMap && !u.hasAttacked && !u.moved && !u.preparing && !u.garrison
    && areAdjacent(u.hex, target.hex) && world.rules.unitTypes[u.type].attackPerStep > 0 && state.phase !== 'exploit';
}

export function markPreparing(world: World, state: GameState, u: Unit, target: Unit): boolean {
  if (!canPrepare(world, state, u, target)) return false;
  u.preparing = { hex: [...target.hex] as Hex, turn: state.turn };
  u.hasAttacked = true;
  u.movesLeft = 0;
  return true;
}

export const closeTerrain = (world: World, hex: Hex) => {
  const t = terrainAt(world, hex);
  return (t.defenseShift ?? 0) > 0 && !t.impassable;
};

export interface ArmsSlots { tanks: boolean; infantry: boolean; support: boolean }

export function armsSlots(world: World, attackers: Unit[], defender: Unit, state: GameState | undefined, style: AttackStyle, prepared: boolean): ArmsSlots {
  const types = attackers.map((a) => world.rules.unitTypes[a.type]);
  const tanks = attackers.some((a, i) => types[i].armour || a.arms?.includes('tanks'));
  const infantry = attackers.some((a, i) => (!types[i].armour && !types[i].hq && types[i].attackPerStep > 0) || a.arms?.includes('infantry'));
  // Only German air strikes light Support: Allied bombers rarely hit what they aimed at in 1940.
  const germanAir = !!state?.effects.some((e) => e.kind === 'disrupt' && e.unitId === defender.id && e.owner === 'german');
  const support = (style === 'prepared' && prepared) || germanAir;
  return { tanks, infantry, support };
}

// Allied (and Belgian, Dutch) command delay: a unit without Radio that moved this turn rushes in.
export function delayedAttacker(world: World, attackers: Unit[]): Unit | undefined {
  const n = tr(world).commandDelayNations;
  return attackers.find((a) => n.includes(a.nation ?? '') && !hasTrait(a, 'radio') && (a.hexesMoved ?? 0) > 0);
}

// French and British fire plans: a regular or veteran unit that held its ground last turn.
export function hasFirePlan(world: World, state: GameState | undefined, u: Unit): boolean {
  return tr(world).firePlanNations.includes(u.nation ?? '') && u.quality !== 'green' && u.heldLastTurn !== false
    && !hasEffect(state, 'disrupt', u.id) && !hasEffect(state, 'shaken', u.id) && world.rules.unitTypes[u.type].attackPerStep > 0;
}

export const fuelSpent = (world: World, u: Unit) => hasTrait(u, 'fuelHungry') && (u.hexesMoved ?? 0) > tr(world).fuelHungryMaxMove;

// Panic: a Brittle unit (and Brittle friends next to it) is Shaken when hit from the air, broken or destroyed.
export function shakeAround(world: World, state: GameState, hit: Unit, at: Hex, why: string): string[] {
  const out: string[] = [];
  for (const u of liveUnits(state, hit.side)) {
    if (!hasTrait(u, 'brittle') || hasEffect(state, 'shaken', u.id)) continue;
    if (u.id !== hit.id && distance(u.hex, at) !== 1) continue;
    state.effects.push({ kind: 'shaken', owner: u.side, name: why, unitId: u.id });
    out.push(u.name);
  }
  return out;
}

// What a side learns at the start of its turn: enemy units its own units have stood next to for a whole turn.
export function revealContacts(state: GameState, side: Side): void {
  const own = liveUnits(state, side);
  for (const e of state.units) {
    if (!e.onMap || e.side === side) continue;
    if (own.some((u) => areAdjacent(u.hex, e.hex))) reveal(state, e, false);
  }
  // Orders the side itself showed are hidden again: it may change them now.
  state.orderSeen = (state.orderSeen ?? []).filter((id) => state.units.find((u) => u.id === id)?.side !== side);
}

// Panzer wear: tanks and motorised units that attack turn after turn wear out; a quiet turn in supply refits them.
export const wears = (world: World, u: Unit) => { const t = world.rules.unitTypes[u.type]; return !!t.exploits && !t.hq; };
export const wornOut = (world: World, u: Unit) => wears(world, u) && (u.wear ?? 0) >= tr(world).wearLimit;

// Round 11b refit: a tank or motorised unit below tactics.refitToSteps that spends its whole turn resting (no move,
// no attack) in supply with no enemy next to it regains one step. Off when refitToSteps is not set. Steps regained
// this way don't change the score (like card and plan step changes).
export function canRegainStep(world: World, state: GameState, u: Unit): boolean {
  const cap = Math.min(tr(world).refitToSteps ?? 0, world.rules.unitTypes[u.type].maxSteps);
  return wears(world, u) && u.onMap && u.inSupply && u.steps < cap
    && !liveUnits(state, u.side === 'german' ? 'allied' : 'german').some((e) => areAdjacent(e.hex, u.hex));
}

export function wearAndRefit(world: World, state: GameState, side: Side): string[] {
  const out: string[] = [];
  for (const u of liveUnits(state, side)) {
    if (!wears(world, u)) continue;
    const before = u.wear ?? 0;
    const rested = !u.hexesMoved && !u.hasAttacked;
    if (rested && canRegainStep(world, state, u)) {
      u.steps++;
      u.wear = 0;
      out.push(`${u.name} rests and regains a step`);
      continue;
    }
    if (u.hasAttacked && !u.preparing) u.wear = Math.min(tr(world).wearLimit, before + 1);
    else if (rested && u.inSupply && before > 0) { u.wear = 0; out.push(`${u.name} refits`); }
    if ((u.wear ?? 0) >= tr(world).wearLimit && before < tr(world).wearLimit) out.push(`${u.name} is worn out`);
  }
  return out;
}

// Detach a garrison: a unit of 2+ steps leaves 1 step to hold a hex next to it. The garrison can't attack.
export function canDetach(world: World, state: GameState, u: Unit): boolean {
  const t = world.rules.unitTypes[u.type];
  return u.side === state.side && u.onMap && !u.garrison && u.steps >= 2 && !t.hq && t.movement > 0 && t.attackPerStep > 0
    && !u.hasAttacked && (state.phase === 'move' || state.phase === 'exploit');
}

export function detachGarrison(world: World, state: GameState, u: Unit, to: Hex): Unit | null {
  if (!canDetach(world, state, u) || !areAdjacent(u.hex, to) || state.units.some((x) => x.onMap && x.hex[0] === to[0] && x.hex[1] === to[1])) return null;
  if (terrainAt(world, to).impassable) return null;
  const n = state.units.filter((x) => x.garrison === u.id).length + 1;
  const g: Unit = { ...u, id: `${u.id}-g${n}`, name: `${u.name} (garrison)`, hex: [...to] as Hex, steps: 1, movesLeft: 0, hasAttacked: false, garrison: u.id,
    traits: u.traits ? [...u.traits] : undefined, arms: u.arms ? [...u.arms] : undefined, preparing: undefined, reserve: false, arrivesTurn: state.turn };
  u.steps -= 1;
  state.units.push(g);
  return g;
}

// A garrison next to its parent (or any unit of the same type with room) rejoins it. Steps are kept.
export function rejoinTarget(world: World, state: GameState, g: Unit): Unit | undefined {
  if (!g.garrison || g.side !== state.side) return undefined;
  const max = world.rules.unitTypes[g.type].maxSteps;
  return liveUnits(state, g.side).filter((u) => !u.garrison && u.type === g.type && u.steps < max && areAdjacent(u.hex, g.hex))
    .sort((a, b) => Number(b.id === g.garrison) - Number(a.id === g.garrison))[0];
}

export function rejoin(world: World, state: GameState, g: Unit): Unit | undefined {
  const t = rejoinTarget(world, state, g);
  if (!t) return undefined;
  t.steps += g.steps;
  g.steps = 0;
  g.onMap = false;
  g.evacuated = true; // gone without counting as a loss
  return t;
}
