import { type Hex, areAdjacent, hexKey, neighbors } from './hex';
import { cannotAttack, columnMods, focusBonus } from './plans';
import { drawRandom } from './rng';
import { unitStat } from './stats';
import type { AttackStyle, CombatResult, GameState, Side, Unit } from './types';
import { type ArmsSlots, wornOut, armsSlots, canStandFast, closeTerrain, delayedAttacker, fuelSpent, hasFirePlan, hasTrait, orderKnown, preparedBy, reveal, shakeAround, tr, traitsKnown } from './tactics';
import { distance } from './hex';
import { type World, placeAt, edgeKey, enemyOf, enemyZone, hasEffect, isSupplyEdge, liveUnits, riverBetween, terrainAt, unbridgedRiver, unitAt } from './world';

export type ModKind = 'terrain' | 'river' | 'supply' | 'air' | 'order' | 'plan' | 'arms' | 'reserve' | 'trait' | 'doctrine' | 'style' | 'cap' | 'note';

// One reason the odds moved. shift is in odds steps (columns): + helps the attacker.
// chosen: something a player decided (an order, a style, which units joined), not the ground.
export interface Modifier {
  text: string;
  shift: number;
  kind: ModKind;
  chosen: boolean;
}

export interface CombatPreview {
  attack: number;
  defense: number;
  baseColumn: number;
  column: number;
  columnLabel: string;
  modifiers: Modifier[];
  style: AttackStyle;
  arms: ArmsSlots;
  standFast: boolean; // the defender's Stand fast order holds (as far as the viewer knows)
  standFastBroken: boolean; // full combined arms ignores it
  hidden: string[]; // what the viewer can't see yet, with the true range
  faces: CombatResult[]; // the result for each roll of the die, 1 to 6
  // Chance of each result, out of 6.
  outcomes: { result: CombatResult; chance: number }[];
}

export const RESULT_TEXT: Record<CombatResult, string> = {
  AL: 'Attacker loses a step',
  NE: 'No effect',
  DR: 'Defender retreats',
  DL: 'Defender loses a step',
  DLR: 'Defender loses a step and retreats',
  DL2: 'Defender stands fast: loses two steps',
  DB: 'Defender broken: loses two steps and retreats',
};

export function attackStrength(world: World, u: Unit, state?: GameState): number {
  const type = world.rules.unitTypes[u.type];
  let s = type.attackPerStep * u.steps * (world.rules.quality[u.quality] ?? 1);
  if (!u.inSupply) s *= world.rules.supply.outOfSupplyAttackMultiplier;
  if (hasEffect(state, 'disrupt', u.id)) s *= 0.5;
  if (wornOut(world, u)) s *= tr(world).wornAttackMultiplier;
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
      !fuelSpent(world, u) &&
      !u.garrison &&
      world.rules.unitTypes[u.type].attackPerStep > 0 &&
      // Tanks can't attack across a river with no bridge.
      !(world.rules.river.mechanizedNeedBridge && world.rules.unitTypes[u.type].exploits && unbridgedRiver(world, state, u.hex, target.hex)),
  );
}

export const HIDDEN_TRAITS = 'Traits unknown: odds could be 1 step worse (thick armour). Probe it, attack it, or stay next to it for a turn to find out.';
export const HIDDEN_ORDER = 'Defence order unknown: it may stand fast and lose steps instead of retreating.';

export interface StyleOpts { style?: AttackStyle; viewer?: Side }

// Prepared when one of the attackers prepared against this hex last turn, otherwise Hasty.
export const defaultStyle = (state: GameState | undefined, attackers: Unit[], defender: Unit): AttackStyle =>
  preparedBy(state, attackers, defender) ? 'prepared' : 'hasty';

export const canProbe = (attackers: Unit[]) => attackers.some((a) => a.steps >= 2);

// Stand fast turns a retreat into a step loss: retreats become losses, losses-and-retreat become two losses.
export function standFastResult(r: CombatResult): CombatResult {
  return r === 'DR' ? 'DL' : r === 'DLR' ? 'DL2' : r;
}

// A strong position: a city (or fort) hex, a river hex, or a river between the defender and every attacker.
export function strongPosition(world: World, defender: Unit, attackers: Unit[]): boolean {
  const t = terrainAt(world, defender.hex);
  return !!placeAt(world, defender.hex) || ['C', '~', 'X'].includes(t.char)
    || (attackers.length > 0 && attackers.every((a) => !!riverBetween(world, a.hex, defender.hex)));
}

// Loss cap on Stand fast: a regular or veteran unit standing fast in a strong position loses at most one extra
// step per enemy turn from Stand fast. After that, a retreat result makes it fall back instead.
export const standFastKey = (state: GameState) => `${state.turn}-${state.side}`;
export function standFastCapped(world: World, state: GameState | undefined, defender: Unit, attackers: Unit[]): boolean {
  return !!state && defender.standFastLoss === standFastKey(state) && strongPosition(world, defender, attackers);
}

export function previewCombat(world: World, attackers: Unit[], defender: Unit, state?: GameState, opts: StyleOpts = {}): CombatPreview {
  const prepared = preparedBy(state, attackers, defender);
  let style: AttackStyle = opts.style ?? defaultStyle(state, attackers, defender);
  if (style === 'prepared' && !prepared) style = 'hasty';
  if (style === 'probe' && !canProbe(attackers)) style = 'hasty';
  const viewer = opts.viewer;
  const hidden: string[] = [];
  const modifiers: Modifier[] = [];
  const attack = Math.round(attackers.reduce((s, u) => s + attackStrength(world, u, state), 0) * 10) / 10;
  const defense = Math.max(0.5, defenseStrength(world, defender));
  const cols = world.rules.combat.columns;
  const ratio = attack / defense;
  let baseColumn = 0;
  cols.forEach((c, i) => { if (ratio >= c.minRatio) baseColumn = i; });

  const add = (text: string, sh: number, kind: ModKind, chosen = false) => { modifiers.push({ text, shift: sh, kind, chosen }); };
  const steps = (n: number) => `${Math.abs(n)} step${Math.abs(n) > 1 ? 's' : ''} ${n > 0 ? 'better' : 'worse'}`;
  const terrain = terrainAt(world, defender.hex);
  if (terrain.defenseShift) add(`Defender in ${terrain.name.toLowerCase()}: odds ${steps(-terrain.defenseShift)}`, -terrain.defenseShift, 'terrain');
  if (state && attackers.length && attackers.every((a) => riverBetween(world, a.hex, defender.hex))) {
    const open = attackers.some((a) => unbridgedRiver(world, state, a.hex, defender.hex));
    // A pontoon laid by engineers is built for the assault: no penalty. An old road bridge is a bottleneck.
    // Engineers who bridged a river at a hex also clear its old bridges for the assault.
    const pontoon = !open && attackers.some((a) => state.bridgesBuilt.includes(edgeKey(a.hex, defender.hex))
      || state.bridgesBuilt.some((k) => k.split('|').includes(`${a.hex[0]},${a.hex[1]}`)));
    const s = open ? world.rules.river.attackShift : pontoon ? 0 : world.rules.river.bridgedAttackShift;
    if (s) add(`Attacking across the ${riverBetween(world, attackers[0].hex, defender.hex)}${open ? '' : ' by bridge'}: odds ${steps(-s)}`, -s, 'river');
  }
  if (!defender.inSupply) add(`Defender out of supply: odds ${steps(world.rules.supply.defenderOutOfSupplyShift)}`, world.rules.supply.defenderOutOfSupplyShift, 'supply');
  if (hasEffect(state, 'disrupt', defender.id)) add('Defender disrupted by air attack: odds 1 step better', 1, 'air', true);
  if (hasEffect(state, 'digIn', defender.id)) add('Defender dug in: odds 1 step worse', -1, 'order', true);
  const attackerSide = attackers[0]?.side;
  const focus = state?.effects.find((e) => e.kind === 'focus' && e.owner === attackerSide && e.hex && distance(e.hex, defender.hex) <= 1);
  if (focus) {
    const extra = state ? focusBonus(state, attackerSide) : 0;
    add(`${focus.name}: odds ${steps(1 + extra)}`, 1 + extra, 'order', true);
  }
  // Opening plans and turning points.
  if (state) for (const m of columnMods(world, state, attackers, defender)) add(m.text, m.shift, 'plan', true);
  const ca = world.rules.combat.combinedArmsShift ?? 0;
  const slots0 = armsSlots(world, attackers, defender, state, 'hasty', false);
  if (ca && slots0.tanks && slots0.infantry) {
    add(`Combined arms (tanks with infantry): odds ${steps(ca)}`, ca, 'arms', true);
  }
  const reserve = state ? reserveFor(world, state, defender) : undefined;
  if (reserve && style !== 'probe') {
    const rs = world.rules.combat.reserveShift ?? 1;
    add(`${reserve.name} waits in reserve right behind: odds ${steps(-rs)} (attack a unit with no reserve beside it to avoid this)`, -rs, 'reserve', true);
  }
  const T = tr(world);
  const hasty = style === 'hasty';
  if (style === 'prepared') add(`Prepared attack (${prepared!.name} got ready last turn): odds ${steps(T.preparedShift)}`, T.preparedShift, 'style', true);
  if (hasTrait(defender, 'thickArmour')) {
    if (!traitsKnown(state, viewer, defender)) hidden.push(HIDDEN_TRAITS);
    else if (hasty) add(`${defender.name} has thick armour: odds ${steps(-T.thickArmourShift)} (a Prepared attack ignores this)`, -T.thickArmourShift, 'trait');
    else if (style === 'prepared') add('Thick armour ignored: the big guns were brought up', 0, 'note');
  } else if (viewer && defender.side !== viewer && !traitsKnown(state, viewer, defender)) {
    hidden.push(HIDDEN_TRAITS);
  }
  if (hasEffect(state, 'shaken', defender.id) && !hasEffect(state, 'disrupt', defender.id)) add(`${defender.name} is shaken: odds ${steps(T.shakenShift)}`, T.shakenShift, 'trait');
  if (hasty) {
    const late = delayedAttacker(world, attackers);
    if (late) add(`Command delay: ${late.name} moved this turn and has no radio, so the attack is rushed: odds ${steps(-T.commandDelayShift)} (attack without moving first, or prepare it)`, -T.commandDelayShift, 'doctrine');
    if (hasFirePlan(world, state, defender)) add(`${defender.name} held its ground last turn and has a fire plan ready: odds ${steps(-T.firePlanShift)} (an air strike first cancels it)`, -T.firePlanShift, 'doctrine');
  }
  const arms = armsSlots(world, attackers, defender, state, style, !!prepared);
  if (arms.tanks && !arms.infantry && closeTerrain(world, defender.hex) && T.tanksAloneShift) {
    add(`Tanks alone in the ${terrain.name.toLowerCase()}: odds ${steps(-T.tanksAloneShift)} (add infantry to remove this)`, -T.tanksAloneShift, 'arms');
  }
  for (const a of attackers) {
    if (hasEffect(state, 'disrupt', a.id)) add(`${a.name} disrupted: half strength`, 0, 'note');
    if (!a.inSupply) add(`${a.name} out of supply: half strength`, 0, 'note');
    if (wornOut(world, a)) add(`${a.name} is worn out from fighting without a rest: strength ×${tr(world).wornAttackMultiplier}`, 0, 'note');
    if (a.quality !== 'regular') add(`${a.name} is ${a.quality}: strength ×${world.rules.quality[a.quality]} (already in its numbers)`, 0, 'note');
  }
  if (defender.quality !== 'regular') add(`Defender is ${defender.quality}: strength ×${world.rules.quality[defender.quality]} (already in its numbers)`, 0, 'note');

  // However many penalties or bonuses pile up, they never move the odds more than a few steps each way.
  const neg = -modifiers.filter((m) => m.shift < 0).reduce((t, m) => t + m.shift, 0);
  const pos = modifiers.filter((m) => m.shift > 0).reduce((t, m) => t + m.shift, 0);
  const negCap = world.rules.combat.maxPenaltyShift ?? 3;
  const posCap = world.rules.combat.maxBonusShift ?? 99;
  if (neg > negCap) add(`Penalties capped: at most ${negCap} steps worse in total (${neg - negCap} ignored)`, neg - negCap, 'cap');
  if (pos > posCap) add(`Bonuses capped: at most ${posCap} steps better in total (${pos - posCap} ignored)`, posCap - pos, 'cap');
  const shift = modifiers.reduce((t, m) => t + m.shift, 0);
  const column = Math.max(0, Math.min(cols.length - 1, baseColumn + shift));
  const full = arms.tanks && arms.infantry && arms.support;
  const sfOrder = defender.defenceOrder === 'standFast' && canStandFast(defender);
  const sfVisible = sfOrder && orderKnown(state, viewer, defender);
  if (viewer && defender.side !== viewer && !orderKnown(state, viewer, defender)) hidden.push(HIDDEN_ORDER);
  const standFast = sfVisible && !full && !standFastCapped(world, state, defender, attackers);
  const row: CombatResult[] = style === 'probe' ? [...T.probeTable] : world.rules.combat.table[column];
  const counts = new Map<CombatResult, number>();
  const faces: CombatResult[] = [];
  for (const r0 of row) {
    let r = r0;
    if (style === 'probe') { if (r === 'DR' && sfVisible) r = 'NE'; } else if (standFast) r = standFastResult(r);
    counts.set(r, (counts.get(r) ?? 0) + 1);
    faces.push(r);
  }
  const order: CombatResult[] = ['AL', 'NE', 'DR', 'DL', 'DLR', 'DL2', 'DB'];
  const outcomes = order.filter((r) => counts.has(r)).map((r) => ({ result: r, chance: counts.get(r)! }));
  return { attack, defense, baseColumn, column, columnLabel: style === 'probe' ? 'Probe' : cols[column].label, modifiers, outcomes, faces, style, arms, standFast, standFastBroken: sfVisible && full, hidden };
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
  headline: string;
  why: string;
  style: AttackStyle;
  steadied?: boolean; // steady luck turned a failed roll into a good one
  scripted?: boolean; // the guided battle's script fixed the die
}

// The two or three factors that moved the odds most, biggest first; ties go to what a player chose.
export function whyLine(mods: Modifier[]): string {
  const top = mods.filter((m) => m.shift !== 0 && m.kind !== 'cap')
    .sort((a, b) => Math.abs(b.shift) - Math.abs(a.shift) || Number(b.chosen) - Number(a.chosen)).slice(0, 3);
  return top.map((m) => `${shortMod(m.text)} (${m.shift > 0 ? '+' : '−'}${Math.abs(m.shift)})`).join(', ');
}
export const shortMod = (text: string) => text.split(':')[0].replace(/ \(.*\)$/, '');
// Each row of the table runs from worst to best roll.
export const rollVerdict = (roll: number) => roll <= 2 ? 'a bad roll' : roll <= 4 ? 'about average' : 'a good roll';

function headlineFor(place: string | undefined, who: string, d: Unit, r: CombatResult, attackers: Unit[], noRoom = false): string {
  const at = place ? `${place}: ` : '';
  if (!d.onMap) return `${at}${d.name} is destroyed.`;
  if (noRoom) {
    if (r === 'DR') return `${at}${d.name} has no room to pull back and loses a step.`;
    if (r === 'DLR') return `${at}${d.name} loses a step, has no room to retreat and loses another.`;
    if (r === 'DB') return `${at}${d.name} breaks with no room to retreat: three steps lost.`;
  }
  switch (r) {
    case 'AL': return `${place ? `${place} holds: ` : ''}${who} ${attackers.length > 1 ? 'are' : 'is'} thrown back and lose${attackers.length > 1 ? '' : 's'} a step.`;
    case 'NE': return `${place ? `${place} holds: ` : ''}the attack on ${d.name} stalls.`;
    case 'DR': return `${at}${d.name} pulls back.`;
    case 'DL': return `${at}${d.name} loses a step but holds.`;
    case 'DLR': return `${at}${d.name} loses a step and retreats.`;
    case 'DL2': return `${at}${d.name} stands fast and loses two steps.`;
    case 'DB': return `${at}${d.name} breaks and retreats.`;
  }
}

// Running record of how each side fought, for the turn recap and the end screen.
function recordBattle(state: GameState, side: Side, style: AttackStyle, mods: Modifier[], roll: number): void {
  state.fought ??= {};
  const f = state.fought[side] ??= { hasty: 0, prepared: 0, probe: 0, luck: 0, n: 0, kinds: {}, turn: {} };
  f[style]++;
  f.n++;
  f.luck += roll - 3.5;
  const t = f.turn[state.turn] ??= { n: 0, up: 0, down: 0, luck: 0 };
  t.n++; t.luck += roll - 3.5;
  for (const m of mods) {
    if (!m.shift || m.kind === 'cap') continue;
    f.kinds[m.kind] = (f.kinds[m.kind] ?? 0) + m.shift;
    if (m.shift > 0) t.up += m.shift; else t.down -= m.shift;
  }
}

export function resolveCombat(world: World, state: GameState, attackers: Unit[], defender: Unit, style0?: AttackStyle): CombatOutcome {
  const preview = previewCombat(world, attackers, defender, state, { style: style0 });
  const style = preview.style;
  const side = attackers[0].side;
  let roll = Math.floor(drawRandom(state, side, 'combat') * 6) + 1;
  // A guided battle may fix the die of a scripted attack.
  const scripted = scriptedRoll(world, state, defender);
  if (scripted !== undefined) roll = scripted;
  // Steady luck: a good-odds attack (4 or more good results in 6) can't fail twice running for the same side.
  let steadied = false;
  if (state.options?.steadyLuck && style !== 'probe' && scripted === undefined) {
    const good = preview.faces.map((f, i) => (isFail(f) ? -1 : i)).filter((i) => i >= 0);
    if (good.length >= STEADY_MIN_GOOD) {
      const streak = (state.luckStreak ??= {});
      if (isFail(preview.faces[roll - 1]) && (streak[side] ?? 0) >= 1) {
        roll = good[Math.floor(drawRandom(state, side, 'combat') * good.length)] + 1;
        steadied = true;
      }
      streak[side] = isFail(preview.faces[roll - 1]) ? (streak[side] ?? 0) + 1 : 0;
    }
  }
  const T = tr(world);
  const raw: CombatResult = style === 'probe' ? T.probeTable[roll - 1] : world.rules.combat.table[preview.column][roll - 1];
  const startHex: Hex = [...defender.hex] as Hex;
  const stepsBefore = new Map([...attackers, defender].map((u) => [u.id, u.onMap ? u.steps : 0]));
  for (const a of attackers) { a.hasAttacked = true; a.moved = true; delete a.preparing; }
  // The attack shows the defender's character and orders. A probe doesn't trigger the reserve.
  const reserve = style === 'probe' ? undefined : reserveFor(world, state, defender);
  if (reserve) reserve.reserve = false; // committed
  const sfOrder = defender.defenceOrder === 'standFast' && canStandFast(defender);
  const full = preview.arms.tanks && preview.arms.infantry && preview.arms.support;
  // Conversion order: the probe table, then Stand fast, then no room to retreat.
  let result: CombatResult = raw;
  const extra: string[] = [];
  if (style === 'probe') {
    if (raw === 'DR' && sfOrder) { result = 'NE'; extra.push('it is ordered to stand fast, so it stays'); }
  } else if (sfOrder && !full && standFastCapped(world, state, defender, attackers) && raw !== standFastResult(raw)) {
    extra.push(`${defender.name} has already lost a step standing fast this turn, so it falls back`);
  } else if (sfOrder && !full) {
    result = standFastResult(raw);
    if (result !== raw) {
      extra.push(`${defender.name} stands fast instead of retreating`);
      if (strongPosition(world, defender, attackers)) defender.standFastLoss = standFastKey(state);
    }
  } else if (sfOrder && full && raw !== standFastResult(raw)) {
    extra.push('full combined arms: its Stand fast order was ignored');
  }
  const wasBroken = result === 'DB';
  let noRoom = false;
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
    case 'DL2':
      loseStep(state, defender, 2);
      break;
    case 'DR':
    case 'DLR':
    case 'DB':
      if (result === 'DLR') loseStep(state, defender);
      if (result === 'DB') loseStep(state, defender, 2);
      if (defender.onMap && !retreat(world, state, defender, attackers)) {
        loseStep(state, defender);
        noRoom = true;
        if (result !== 'DR') extra.push('no room to retreat, so it loses another step');
      }
      break;
  }
  // Rout: a Shaken unit that is driven back runs, and loses another step.
  if (defender.onMap && hasEffect(state, 'shaken', defender.id) && (result === 'DR' || result === 'DLR' || result === 'DB')) {
    loseStep(state, defender);
    extra.push(`${defender.name} was shaken and routs, losing another step`);
  }
  // The headline already says so for a normal attack; a probe's headline doesn't.
  if (!defender.onMap && style === 'probe') extra.push(`${defender.name} is destroyed`);
  // Blooded: winning at even odds or worse promotes green or regular attackers, once each.
  if (result !== 'AL' && result !== 'NE' && style !== 'probe' && preview.column <= 2) {
    for (const a of attackers) {
      if (a.blooded || !a.onMap || a.quality === 'veteran' || a.garrison) continue;
      a.quality = a.quality === 'green' ? 'regular' : 'veteran';
      a.blooded = true;
      extra.push(`${a.name} is blooded: now ${a.quality}`);
    }
  }
  if (defender.side === 'allied' && (wasBroken || !defender.onMap)) {
    const shaken = shakeAround(world, state, defender, startHex, `Panic after ${defender.name} ${defender.onMap ? 'broke' : 'was destroyed'}`);
    if (shaken.length) extra.push(`${shaken.join(' and ')} ${shaken.length > 1 ? 'are' : 'is'} shaken`);
  }
  if (defender.onMap) reveal(state, defender);
  // A Prepared attack is a set-piece: no advance into the hex afterwards.
  // A Probe that pushes the defender back may follow it up.
  const vacated = !unitAt(state, startHex) && style !== 'prepared' && (style !== 'probe' || result === 'DR') ? startHex : null;
  if (reserve) extra.push(`${reserve.name}, waiting in reserve next door, joined the defence and can't back up anyone else this turn`);
  let found = '';
  if (style === 'probe' && defender.onMap) {
    const traits = (defender.traits ?? []).map((t) => t.replace(/[A-Z]/g, (c) => ' ' + c.toLowerCase()));
    const res = reserveFor(world, state, defender);
    found = ` Found: ${defender.name} has ${traits.length ? traits.join(' and ') : 'no special traits'}, is ${sfOrder ? 'ordered to stand fast' : 'on normal orders'}, and ${res ? `${res.name} waits in reserve beside it` : 'has no reserve beside it'}.`;
  }
  const place = placeAt(world, startHex)?.name;
  const who = attackers.map((a) => a.name).join(' and ');
  const headline = style === 'probe'
    ? `Probe${place ? ` at ${place}` : ''}: ${who} ${result === 'AL' ? 'are caught and lose a step' : result === 'DR' ? `push ${defender.name} back` : 'find out without losses'}.`
    : headlineFor(place, who, defender, result, attackers, noRoom);
  const why = whyLine(preview.modifiers);
  const after = extra.filter((e) => !/ loses a step$/.test(e) || result !== 'AL');
  const rollText = style === 'probe' ? `Roll: ${roll}.` : `Roll: ${roll}, ${rollVerdict(roll)}.`;
  const text = [headline, why ? `Why: ${why}${after.length ? `; ${after.join('; ')}` : ''}.` : after.length ? `${after.join('; ')}.` : '', `${rollText}${style === 'probe' ? found : ''}`]
    .filter(Boolean).join(' ');
  recordBattle(state, attackers[0].side, style, preview.modifiers, roll);
  // Service records: attacks, wins and steps dealt for each attacker; steps lost on both sides.
  const lost = (u: Unit) => Math.max(0, stepsBefore.get(u.id)! - (u.onMap ? u.steps : 0));
  const dealt = lost(defender);
  for (const a of attackers) {
    const rec = unitStat(state, a.id);
    rec.attacks++;
    if (result !== 'AL' && result !== 'NE') rec.wins++;
    rec.stepsDealt += dealt;
    rec.stepsLost += lost(a);
  }
  unitStat(state, defender.id).stepsLost += dealt;
  return { roll, result, preview, hexVacated: vacated, text: steadied ? `${text} Steady luck: the last good-odds attack failed, so this one couldn't.` : text, headline, why, style, ...(steadied ? { steadied } : {}), ...(scripted !== undefined ? { scripted: true } : {}) };
}

// ---------- round 11b: steady luck, scripted dice, and the forecast ----------
export const STEADY_MIN_GOOD = 4;
const isFail = (r: CombatResult) => r === 'AL' || r === 'NE';

// The die a guided battle's script fixes for this attack: the first unused script.rolls entry for this turn and side
// whose target is the defender (by id) or the place it stands in. It is marked used in state.scriptRolls.
export function scriptedRoll(world: World, state: GameState, defender: Unit): number | undefined {
  const rolls = world.scenario.script?.rolls;
  if (!rolls?.length) return undefined;
  const used = (state.scriptRolls ??= []);
  const place = placeAt(world, defender.hex)?.name;
  const i = rolls.findIndex((x, n) => !used.includes(n) && x.turn === state.turn && x.side === state.side
    && (typeof x.target === 'string' ? x.target === defender.id : (x.target.unit ? x.target.unit === defender.id : !!place && x.target.place === place)));
  if (i < 0) return undefined;
  used.push(i);
  return rolls[i].roll;
}

// Results from the attacker's point of view, worst first.
export const RESULT_RANK: CombatResult[] = ['AL', 'NE', 'DR', 'DL', 'DLR', 'DL2', 'DB'];

export interface CombatForecast {
  likely: CombatResult; // the result that comes up most often (ties: the worse one)
  worst: CombatResult; // the worst face (with steady luck covering this attack: the worst good face)
  best: CombatResult;
  good: number; // results out of 6 that hurt the defender (not AL or NE)
  fail: number; // results out of 6 that fail (AL or NE)
  steady: boolean; // steady luck guarantees this attack won't fail (the side's last good-odds attack failed)
  steadyApplies: boolean; // the attack has good enough odds for steady luck to count it
  // Take the hex / only hurt it / fail, out of 6 (with steady luck covering this attack, fails are re-rolled into the rest).
  take: number; // the defender leaves the hex: retreats (DR, DLR, DB) or is destroyed by its losses
  hurt: number; // the defender loses steps but holds the hex (DL, DL2): not a capture
  likelyOutcome: AttackOutcome;
  worstOutcome: AttackOutcome;
}

export type AttackOutcome = 'take' | 'hurt' | 'fail';
// What one result means for the hex. defenderSteps (optional): a loss that wipes the defender out takes the hex too.
export function outcomeOf(r: CombatResult, defenderSteps?: number): AttackOutcome {
  if (isFail(r)) return 'fail';
  if (r === 'DR' || r === 'DLR' || r === 'DB') return 'take';
  const loss = r === 'DL2' ? 2 : 1;
  return defenderSteps !== undefined && defenderSteps <= loss ? 'take' : 'hurt';
}

// "Likely and worst-case result" for an attack, from a preview (previewCombat). Pure: reads state, changes nothing.
// defenderSteps (optional) counts a step loss that destroys the defender as taking the hex.
export function forecastFromPreview(p: Pick<CombatPreview, 'faces' | 'style'>, state?: GameState, side?: Side, defenderSteps?: number): CombatForecast {
  const faces = p.faces;
  const rank = (r: CombatResult) => RESULT_RANK.indexOf(r);
  const counts = new Map<CombatResult, number>();
  for (const f of faces) counts.set(f, (counts.get(f) ?? 0) + 1);
  const likely = [...counts.entries()].sort((a, b) => b[1] - a[1] || rank(a[0]) - rank(b[0]))[0][0];
  const good = faces.filter((f) => !isFail(f)).length;
  const steadyApplies = !!state?.options?.steadyLuck && p.style !== 'probe' && good >= STEADY_MIN_GOOD;
  const steady = steadyApplies && !!side && (state?.luckStreak?.[side] ?? 0) >= 1;
  const pool = steady ? faces.filter((f) => !isFail(f)) : faces;
  const sorted = [...pool].sort((a, b) => rank(a) - rank(b));
  const outs = pool.map((f) => outcomeOf(f, defenderSteps));
  const n = (o: AttackOutcome) => outs.filter((x) => x === o).length;
  // Out of 6: with steady luck covering it, the good faces share the six (as the re-roll does).
  const scale = (k: number) => (steady ? Math.round((k * 6) / Math.max(1, pool.length) * 100) / 100 : k);
  const order: AttackOutcome[] = ['fail', 'hurt', 'take'];
  const tally = order.map((o) => [o, n(o)] as const);
  const likelyOutcome = [...tally].sort((a, b) => b[1] - a[1] || order.indexOf(a[0]) - order.indexOf(b[0]))[0][0];
  const worstOutcome = order.find((o) => n(o) > 0)!;
  return { likely, worst: sorted[0], best: sorted[sorted.length - 1], good, fail: 6 - good, steady, steadyApplies,
    take: scale(n('take')), hurt: scale(n('hurt')), likelyOutcome, worstOutcome };
}

// The same, straight from the units: previewCombat plus forecastFromPreview.
export function forecastCombat(world: World, attackers: Unit[], defender: Unit, state?: GameState, opts: StyleOpts = {}): CombatForecast & { preview: CombatPreview } {
  const preview = previewCombat(world, attackers, defender, state, opts);
  return { ...forecastFromPreview(preview, state, attackers[0]?.side, defender.steps), preview };
}
