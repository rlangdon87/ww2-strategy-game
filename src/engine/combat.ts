import { type Hex, areAdjacent, hexKey, neighbors } from './hex';
import { cannotAttack, columnMods, focusBonus } from './plans';
import { nextRandom } from './rng';
import type { CombatResult, GameState, Unit } from './types';
import { distance } from './hex';
import { type World, edgeKey, enemyOf, enemyZone, hasEffect, isSupplyEdge, liveUnits, riverBetween, terrainAt, unbridgedRiver, unitAt } from './world';

export interface Modifier {
  text: string;
}

export interface CombatPreview {
  attack: number;
  defense: number;
  baseColumn: number;
  column: number;
  columnLabel: string;
  modifiers: Modifier[];
  // Chance of each result, out of 6.
  outcomes: { result: CombatResult; chance: number }[];
}

export const RESULT_TEXT: Record<CombatResult, string> = {
  AL: 'Attacker loses a step',
  NE: 'No effect',
  DR: 'Defender retreats',
  DL: 'Defender loses a step',
  DLR: 'Defender loses a step and retreats',
  DB: 'Defender broken: loses two steps and retreats',
};

export function attackStrength(world: World, u: Unit, state?: GameState): number {
  const type = world.rules.unitTypes[u.type];
  let s = type.attackPerStep * u.steps * (world.rules.quality[u.quality] ?? 1);
  if (!u.inSupply) s *= world.rules.supply.outOfSupplyAttackMultiplier;
  if (hasEffect(state, 'disrupt', u.id)) s *= 0.5;
  return Math.round(s * 10) / 10;
}

export function defenseStrength(world: World, u: Unit): number {
  const type = world.rules.unitTypes[u.type];
  return Math.round(type.defensePerStep * u.steps * (world.rules.quality[u.quality] ?? 1) * 10) / 10;
}

export function eligibleAttackers(world: World, state: GameState, target: Unit): Unit[] {
  return liveUnits(state, enemyOf(target.side)).filter(
    (u) =>
      !u.hasAttacked &&
      areAdjacent(u.hex, target.hex) &&
      !cannotAttack(world, state, u) &&
      world.rules.unitTypes[u.type].attackPerStep > 0 &&
      // Tanks can't attack across a river with no bridge.
      !(world.rules.river.mechanizedNeedBridge && world.rules.unitTypes[u.type].exploits && unbridgedRiver(world, state, u.hex, target.hex)),
  );
}

export function previewCombat(world: World, attackers: Unit[], defender: Unit, state?: GameState): CombatPreview {
  const modifiers: Modifier[] = [];
  const attack = Math.round(attackers.reduce((s, u) => s + attackStrength(world, u, state), 0) * 10) / 10;
  const defense = Math.max(0.5, defenseStrength(world, defender));
  const cols = world.rules.combat.columns;
  const ratio = attack / defense;
  let baseColumn = 0;
  cols.forEach((c, i) => { if (ratio >= c.minRatio) baseColumn = i; });

  let shift = 0;
  let neg = 0; // total of the penalties, capped below
  const terrain = terrainAt(world, defender.hex);
  if (terrain.defenseShift) {
    shift -= terrain.defenseShift; neg += terrain.defenseShift;
    modifiers.push({ text: `Defender in ${terrain.name.toLowerCase()}: odds ${terrain.defenseShift} step${terrain.defenseShift > 1 ? 's' : ''} worse` });
  }
  if (state && attackers.length && attackers.every((a) => riverBetween(world, a.hex, defender.hex))) {
    const open = attackers.some((a) => unbridgedRiver(world, state, a.hex, defender.hex));
    // A pontoon laid by engineers is built for the assault: no penalty. An old road bridge is a bottleneck.
    // Engineers who bridged a river at a hex also clear its old bridges for the assault.
    const pontoon = !open && attackers.some((a) => state.bridgesBuilt.includes(edgeKey(a.hex, defender.hex))
      || state.bridgesBuilt.some((k) => k.split('|').includes(`${a.hex[0]},${a.hex[1]}`)));
    const s = open ? world.rules.river.attackShift : pontoon ? 0 : world.rules.river.bridgedAttackShift;
    if (s) {
      shift -= s; neg += s;
      modifiers.push({ text: `Attacking across the ${riverBetween(world, attackers[0].hex, defender.hex)}${open ? '' : ' by bridge'}: odds ${s} step${s > 1 ? 's' : ''} worse` });
    }
  }
  if (!defender.inSupply) {
    shift += world.rules.supply.defenderOutOfSupplyShift;
    modifiers.push({ text: 'Defender out of supply: odds 1 step better' });
  }
  if (hasEffect(state, 'disrupt', defender.id)) {
    shift += 1;
    modifiers.push({ text: 'Defender disrupted by air attack: odds 1 step better' });
  }
  if (hasEffect(state, 'digIn', defender.id)) {
    shift -= 1; neg += 1;
    modifiers.push({ text: 'Defender dug in: odds 1 step worse' });
  }
  const attackerSide = attackers[0]?.side;
  const focus = state?.effects.find((e) => e.kind === 'focus' && e.owner === attackerSide && e.hex && distance(e.hex, defender.hex) <= 1);
  if (focus) {
    const extra = state ? focusBonus(state, attackerSide) : 0;
    shift += 1 + extra;
    modifiers.push({ text: `${focus.name}: odds ${1 + extra} step${extra ? 's' : ''} better` });
  }
  // Opening plans and turning points.
  if (state) for (const m of columnMods(world, state, attackers, defender)) {
    shift += m.shift;
    if (m.shift < 0) neg -= m.shift;
    modifiers.push({ text: m.text });
  }
  const types = attackers.map((a) => world.rules.unitTypes[a.type]);
  const ca = world.rules.combat.combinedArmsShift ?? 0;
  if (ca && types.some((t) => t.armour) && types.some((t) => !t.armour && !t.hq && t.attackPerStep > 0)) {
    shift += ca;
    modifiers.push({ text: `Combined arms (tanks with infantry): odds ${ca} step better` });
  }
  const reserve = state ? reserveFor(world, state, defender) : undefined;
  if (reserve) {
    const rs = world.rules.combat.reserveShift ?? 1;
    shift -= rs; neg += rs;
    modifiers.push({ text: `${reserve.name} waits in reserve right behind: odds ${rs} step worse (attack a unit with no reserve beside it to avoid this)` });
  }
  for (const a of attackers) {
    if (hasEffect(state, 'disrupt', a.id)) modifiers.push({ text: `${a.name} disrupted: half strength` });
    if (!a.inSupply) modifiers.push({ text: `${a.name} out of supply: half strength` });
    if (a.quality !== 'regular') modifiers.push({ text: `${a.name} is ${a.quality}: strength ×${world.rules.quality[a.quality]} (already in its numbers)` });
  }
  if (defender.quality !== 'regular') modifiers.push({ text: `Defender is ${defender.quality}: strength ×${world.rules.quality[defender.quality]} (already in its numbers)` });

    // However many penalties pile up, they never cost more than 3 steps of odds.
  const cap = world.rules.combat.maxPenaltyShift ?? 3;
  if (neg > cap) {
    shift += neg - cap;
    modifiers.push({ text: `Penalties capped: at most ${cap} steps worse in total (${neg - cap} ignored)` });
  }
const column = Math.max(0, Math.min(cols.length - 1, baseColumn + shift));
  const row = world.rules.combat.table[column];
  const counts = new Map<CombatResult, number>();
  for (const r of row) counts.set(r, (counts.get(r) ?? 0) + 1);
  const order: CombatResult[] = ['AL', 'NE', 'DR', 'DL', 'DLR', 'DB'];
  const outcomes = order.filter((r) => counts.has(r)).map((r) => ({ result: r, chance: counts.get(r)! }));
  return { attack, defense, baseColumn, column, columnLabel: cols[column].label, modifiers, outcomes };
}

// A friendly unit held in reserve close enough to back up the defender.
export function reserveFor(world: World, state: GameState, defender: Unit): Unit | undefined {
  const range = world.rules.combat.reserveRange ?? 1;
  return state.units.find((u) => u.onMap && u.reserve && u.side === defender.side && u.id !== defender.id && distance(u.hex, defender.hex) <= range);
}

function loseStep(state: GameState, u: Unit, n = 1): void {
  const lost = Math.min(n, u.steps);
  u.steps -= lost;
  state.stepsLost[u.side] += lost;
  if (u.steps <= 0) u.onMap = false;
}

// Moves the defender away from the attackers: one hex, or two if it has to pass through a friendly unit.
// The new hex must be empty and not next to an attacker. Returns false if there is nowhere to go.
function retreat(world: World, state: GameState, defender: Unit, attackers: Unit[]): boolean {
  if (world.rules.unitTypes[defender.type].movement === 0) return false;
  const zone = enemyZone(world, state, defender.side);
  const mech = world.rules.unitTypes[defender.type].exploits;
  const canStep = (from: Hex, h: Hex) => {
    if (terrainAt(world, h).impassable) return false;
    const o = unitAt(state, h);
    if (o && o.side !== defender.side) return false;
    return !(mech && unbridgedRiver(world, state, from, h));
  };
  const options: Hex[] = [];
  const seen = new Set<string>([hexKey(defender.hex)]);
  for (const h of neighbors(defender.hex, world.cols, world.rows)) {
    if (!canStep(defender.hex, h) || attackers.some((a) => areAdjacent(a.hex, h))) continue;
    seen.add(hexKey(h));
    if (!unitAt(state, h)) { options.push(h); continue; }
    // Pass through a friendly unit to the hex beyond.
    for (const h2 of neighbors(h, world.cols, world.rows)) {
      if (seen.has(hexKey(h2)) || unitAt(state, h2) || !canStep(h, h2) || attackers.some((a) => distance(a.hex, h2) <= 1)) continue;
      seen.add(hexKey(h2));
      options.push(h2);
    }
  }
  if (!options.length) return false;
  const score = (h: Hex) =>
    (zone.has(hexKey(h)) ? -3 : 0) +
    (isSupplyEdge(world, defender.side, h) ? 2 : 0) +
    attackers.reduce((s, a) => s + distance(a.hex, h), 0) * 0.5 -
    distance(defender.hex, h) * 0.3 -
    terrainAt(world, h).moveCost * 0.1;
  options.sort((a, b) => score(b) - score(a));
  defender.hex = options[0];
  return true;
}

export interface CombatOutcome {
  roll: number;
  result: CombatResult;
  preview: CombatPreview;
  hexVacated: Hex | null;
  text: string;
}

export function resolveCombat(world: World, state: GameState, attackers: Unit[], defender: Unit): CombatOutcome {
  const preview = previewCombat(world, attackers, defender, state);
  const r = nextRandom(state.rngSeed);
  state.rngSeed = r.seed;
  const roll = Math.floor(r.value * 6) + 1;
  const result = world.rules.combat.table[preview.column][roll - 1];
  const startHex: Hex = [...defender.hex] as Hex;
  for (const a of attackers) { a.hasAttacked = true; a.moved = true; }
  const reserve = reserveFor(world, state, defender);
  if (reserve) reserve.reserve = false; // committed

  const extra: string[] = [];
  switch (result) {
    case 'AL': {
      const strongest = [...attackers].sort((a, b) => b.steps - a.steps)[0];
      loseStep(state, strongest);
      extra.push(`${strongest.name} loses a step`);
      break;
    }
    case 'DL':
      loseStep(state, defender);
      break;
    case 'DR':
    case 'DLR':
    case 'DB':
      if (result === 'DLR') loseStep(state, defender);
      if (result === 'DB') loseStep(state, defender, 2);
      if (defender.onMap && !retreat(world, state, defender, attackers)) {
        loseStep(state, defender);
        extra.push('no room to retreat, so it loses another step');
      }
      break;
  }
  if (!defender.onMap) extra.push(`${defender.name} is destroyed`);
  const vacated = !unitAt(state, startHex) ? startHex : null;
  if (reserve) extra.push(`${reserve.name}, waiting in reserve next door, joined the defence and is now used up`);
  const text =
    `${attackers.map((a) => a.name).join(' and ')} attack ${defender.name} at ${preview.columnLabel}. ` +
    `Rolled ${roll}: ${RESULT_TEXT[result]}${extra.length ? ` (${extra.join('; ')})` : ''}.`;
  return { roll, result, preview, hexVacated: vacated, text };
}
