import { type Hex, distance, hexKey } from './hex';
import { shakeAround } from './tactics';
import { modOrderCost, orderBlocked } from './plans';
import { drawRandom, knownChance } from './rng';
import { isKnown } from './reserves';
import { spotReserves } from './reserves';
import { suppliedHexes } from './supply';
import type { GameState, Initiative, Unit } from './types';
import { type World, edgeKey, enemyOf, liveUnits, riverBetween, terrainAt, unitAt } from './world';
import { neighbors } from './hex';

// Which enemies the side can see; kept here to avoid a circular import with game.ts.
function seenEnemies(world: World, state: GameState): Unit[] {
  const mine = liveUnits(state, state.side);
  return liveUnits(state, enemyOf(state.side)).filter((e) => {
    const forest = terrainAt(world, e.hex).blocksSight;
    return mine.some((m) => distance(m.hex, e.hex) <= (forest ? 1 : 2));
  });
}

// Orders used turn after turn get dearer: each use adds 1 to the cost (up to +2), and each
// turn an order is rested takes 1 off again. Keeps every order a fresh choice.
const MAX_HEAT = 2;
export function orderCost(state: GameState, ini: Initiative, target?: Hex): number {
  const base = ini.oncePerGame ? ini.cost : ini.cost + (state.orderHeat?.[ini.id]?.level ?? 0);
  return modOrderCost(state, ini, base, target);
}

// Called as a side's turn starts: orders it did not use last turn cool down.
export function coolOrders(world: World, state: GameState): void {
  const heat = state.orderHeat;
  if (!heat) return;
  for (const ini of world.rules.initiatives) {
    const h = heat[ini.id];
    if (!h || ini.side !== state.side) continue;
    if (h.turn < state.turn - 1) h.level = Math.max(0, h.level - 1), h.turn = state.turn - 1;
  }
}

export interface InitiativeStatus {
  initiative: Initiative;
  canPlay: boolean;
  reason?: string;
}

export function availableInitiatives(world: World, state: GameState): InitiativeStatus[] {
  return world.rules.initiatives
    .filter((i) => i.side === state.side && !world.scenario.disabledInitiatives?.includes(i.id) && (!i.modes || i.modes.includes(state.options?.combat ?? 'dice')))
    .map((initiative) => {
      let reason: string | undefined;
      if (state.phase !== 'command') reason = 'Only in the Orders phase';
      else if (initiative.oncePerGame && state.usedOnce.includes(initiative.id)) reason = 'Already used this game';
      else if (state.playedThisTurn.includes(initiative.id)) reason = 'Already played this turn';
      else if (initiative.turns && (state.turn < initiative.turns[0] || state.turn > initiative.turns[1])) reason = initiative.turns[0] === initiative.turns[1] ? `Only on turn ${initiative.turns[0]}` : `Only on turns ${initiative.turns[0]} to ${initiative.turns[1]}`;
      else if (orderBlocked(state, initiative)) reason = `Not this turn (${orderBlocked(state, initiative)!.label})`;
      else if (state.commandPoints[state.side] < orderCost(state, initiative)) reason = 'Not enough command points';
      else if (initiative.target !== 'none' && initiativeTargets(world, state, initiative).length === 0) reason = 'No valid target';
      return { initiative, canPlay: !reason, reason };
    });
}

// Hexes that are a legal target for the initiative.
export function initiativeTargets(world: World, state: GameState, initiative: Initiative): Hex[] {
  const all: Hex[] = [];
  for (let row = 0; row < world.rows; row++) for (let col = 0; col < world.cols; col++) all.push([col, row]);
  switch (initiative.target) {
    case 'enemyUnit':
      return seenEnemies(world, state).map((u) => u.hex);
    case 'ownUnit': {
      const own = liveUnits(state, state.side).filter((u) => world.rules.unitTypes[u.type].movement > 0 || initiative.effect !== 'rail');
      if (initiative.effect === 'rail') {
        const supplied = suppliedHexes(world, state, state.side);
        return own.filter((u) => supplied.has(hexKey(u.hex))).map((u) => u.hex);
      }
      if (initiative.effect === 'buildBridge') return own.filter((u) => ((world.rules.river.pontoonReach ?? 1) >= 2 ? pontoonEdges(world, state, u.hex) : riverEdgesOf(world, state, u.hex, 'unbridged')).length).map((u) => u.hex);
      if (initiative.effect === 'blowBridges') return own.filter((u) => riverEdgesOf(world, state, u.hex, 'bridged').length).map((u) => u.hex);
      if (initiative.effect === 'evacuate') return own.filter((u) => u.inSupply && portNear(world, state, u.hex)).map((u) => u.hex);
      return own.map((u) => u.hex);
    }
    case 'hex': {
      // A point of main effort only makes sense where the enemy has been seen.
      const seen = seenEnemies(world, state);
      return all.filter((h) => seen.some((e) => distance(e.hex, h) <= 1));
    }
    case 'emptyHex': {
      const mine = liveUnits(state, state.side);
      const range = initiative.range ?? 3;
      const enemies = liveUnits(state, enemyOf(state.side));
      // Paratroopers drop behind the enemy's lines (not on your own ground), even next to enemy units.
      if (initiative.effect === 'paratroopers') {
        const ownCode = state.side === 'german' ? 'g' : 'a';
        // With zones (and a map), only in those countries, each with its own reach (Fortress Holland on 10 May).
        const zones = world.map ? initiative.zones : undefined;
        const reach = (h: Hex) => {
          if (!zones) return range;
          const z = zones.find((x) => world.map!.country[h[1]]?.[h[0]] === x.country);
          return z ? z.range : -1;
        };
        return all.filter((h) => !unitAt(state, h) && !terrainAt(world, h).impassable && mine.some((m) => distance(m.hex, h) <= reach(h))
          && state.control?.[h[1] * world.cols + h[0]] !== ownCode);
      }
      return all.filter((h) => !unitAt(state, h) && !terrainAt(world, h).impassable && mine.some((m) => distance(m.hex, h) <= range)
        && !enemies.some((e) => distance(e.hex, h) <= 1));
    }
    case 'none':
      return [];
  }
}

export interface PlayResult {
  ok: boolean;
  text: string;
  // The order showed the player something hidden (air reconnaissance): the screens must not let it be undone.
  revealed?: boolean;
}

// scripted: a guided battle's written order. It skips the checks on sight, cost, turn limits and heat (the order is
// free and costs no points), but the target must still be the right kind (an enemy unit for an air strike ...).
// noLoss: the order's random step loss doesn't happen.
export interface PlayOpts { scripted?: boolean; noLoss?: boolean }

function scriptedTargetOk(world: World, state: GameState, ini: Initiative, target?: Hex): boolean {
  if (ini.target === 'none') return true;
  if (!target || terrainAt(world, target).impassable) return false;
  const u = unitAt(state, target);
  if (ini.target === 'enemyUnit') return !!u && u.side !== state.side;
  if (ini.target === 'ownUnit') return !!u && u.side === state.side;
  if (ini.target === 'emptyHex') return !u;
  return true;
}

export function playInitiative(world: World, state: GameState, id: string, target?: Hex, opts: PlayOpts = {}): PlayResult {
  let ini: Initiative;
  if (opts.scripted) {
    const found = world.rules.initiatives.find((i) => i.id === id && i.side === state.side);
    if (!found) return { ok: false, text: 'Unknown order.' };
    if (state.phase !== 'command' || state.gameOver) return { ok: false, text: 'Only in the Orders phase' };
    if (!scriptedTargetOk(world, state, found, target)) return { ok: false, text: `${found.name} has no target there.` };
    ini = found;
  } else {
    const status = availableInitiatives(world, state).find((s) => s.initiative.id === id);
    if (!status) return { ok: false, text: 'Unknown order.' };
    if (!status.canPlay) return { ok: false, text: status.reason! };
    ini = status.initiative;
    if (ini.target !== 'none') {
      if (!target || !initiativeTargets(world, state, ini).some((h) => h[0] === target[0] && h[1] === target[1])) {
        const what = ini.target === 'enemyUnit' ? 'an enemy unit you can see' : ini.target === 'hex' ? 'a highlighted hex next to an enemy you can see' : 'one of your highlighted units';
        return { ok: false, text: `${ini.name} can't go there: pick ${what}. Nothing was spent.` };
      }
    }
  }
  const side = state.side;
  const cost = opts.scripted ? 0 : orderCost(state, ini, target);
  if (state.commandPoints[side] < cost) return { ok: false, text: `That costs ${cost} there: the cheaper price only applies inside its area.` };
  const targetUnit = target ? unitAt(state, target) : undefined;
  let text = '';
  switch (ini.effect) {
    case 'airStrike': {
      const u = targetUnit!;
      const cover = state.effects.find((e) => e.kind === 'fighterCover' && e.owner === u.side && e.hex && distance(e.hex, u.hex) <= (e.bonus ?? 3));
      if (cover) {
        const chance = cover.chance ?? 0.5;
        if (isKnown(state) ? knownChance(state, side, 'intercept', chance) : drawRandom(state, side, 'order') < chance) {
          text = `${ini.name} on ${u.name} is turned back by enemy fighters (${cover.name}).`;
          break;
        }
      }
      state.effects.push({ kind: 'disrupt', owner: side, name: ini.name, unitId: u.id });
      const lossChance = ini.stepLossChance ?? 0;
      const hit = !opts.noLoss && (isKnown(state) ? lossChance > 0 && knownChance(state, side, 'airLoss', lossChance) : drawRandom(state, side, 'order') < lossChance);
      if (hit) {
        u.steps--;
        state.stepsLost[u.side]++;
        if (u.steps <= 0) u.onMap = false;
      }
      text = `${ini.name} on ${u.name}: disrupted${hit ? (u.onMap ? ' and loses a step' : ' and destroyed') : ''}.`;
      // German air strikes spread panic among Brittle reservists.
      if (side === 'german') {
        const shaken = shakeAround(world, state, u, u.hex, `Panic after ${ini.name}`);
        if (shaken.length) text += ` ${shaken.join(' and ')} ${shaken.length > 1 ? 'are' : 'is'} shaken.`;
      }
      break;
    }
    case 'recon': {
      // Known results: air reconnaissance finds every hidden enemy reserve within range of the hex.
      const found = spotReserves(world, state, side, target!, ini.range ?? 3);
      text = `${ini.name}: ${found.length ? `${found.map((u) => u.name).join(' and ')} found waiting in reserve` : 'no hidden reserve within ' + (ini.range ?? 3) + ' hexes'}.`;
      break;
    }
    case 'fighterCover':
      state.effects.push({ kind: 'fighterCover', owner: side, name: ini.name, hex: [...target!] as Hex, bonus: ini.range ?? 3, chance: ini.interceptChance ?? 0.5 });
      text = `${ini.name} over ${targetUnit!.name}: enemy air strikes within ${ini.range ?? 3} hexes may be turned back until your next turn.`;
      break;
    case 'evacuate': {
      const port = portNear(world, state, targetUnit!.hex)!;
      const saved = liveUnits(state, side).filter((u) => u.inSupply && distance(u.hex, port.hex!) <= 1 && world.rules.unitTypes[u.type].movement > 0);
      let steps = 0;
      for (const u of saved) {
        steps += u.steps;
        u.onMap = false;
        u.evacuated = true;
      }
      state.evacuatedSteps = (state.evacuatedSteps ?? 0) + steps;
      text = `Evacuation from ${port.name}: ${saved.map((u) => u.name).join(', ')} taken off by sea (${steps} strength saved).`;
      break;
    }
    case 'focus':
      state.effects.push({ kind: 'focus', owner: side, name: ini.name, hex: target });
      text = `${ini.name}: attacks around the marked hex get better odds this turn.`;
      break;
    case 'forcedMarch':
      state.effects.push({ kind: 'forcedMarch', owner: side, name: ini.name, bonus: ini.bonus ?? 2 });
      text = `${ini.name}: armour and motorised units get +${ini.bonus ?? 2} movement this turn.`;
      break;
    case 'digIn':
      state.effects.push({ kind: 'digIn', owner: side, name: ini.name, unitId: targetUnit!.id });
      text = `${targetUnit!.name} digs in.`;
      break;
    case 'rail':
      state.effects.push({ kind: 'rail', owner: side, name: ini.name, unitId: targetUnit!.id, bonus: ini.range ?? 99 });
      text = `${targetUnit!.name} boards trains: it can move to any safe hex in supply this turn.`;
      break;
    case 'buildBridge': {
      const keys = pontoonEdges(world, state, targetUnit!.hex);
      state.bridgesBuilt.push(...keys);
      state.bridgesBlown = state.bridgesBlown.filter((k) => !keys.includes(k));
      text = `Engineers lay ${keys.length} pontoon bridge${keys.length > 1 ? 's' : ''} at ${targetUnit!.name} and the units beside it. Tanks can now cross there.`;
      break;
    }
    case 'blowBridges': {
      const keys = riverEdgesOf(world, state, targetUnit!.hex, 'bridged');
      state.bridgesBlown.push(...keys);
      state.bridgesBuilt = state.bridgesBuilt.filter((k) => !keys.includes(k));
      text = `${targetUnit!.name} blows ${keys.length} bridge${keys.length > 1 ? 's' : ''}.`;
      break;
    }
    case 'paratroopers': {
      const t = ini.unit!;
      const uid = `${side}-${ini.id}-${state.turn}`;
      state.units.push({
        id: uid, name: t.name, side, type: t.type, quality: t.quality, hex: [...target!] as Hex,
        steps: world.rules.unitTypes[t.type].maxSteps, onMap: true, arrivesTurn: state.turn,
        movesLeft: 0, hasAttacked: false, inSupply: true, turnsCutOff: 0,
      });
      const place = world.scenario.places.find((p) => p.hex![0] === target![0] && p.hex![1] === target![1]);
      if (place) state.owners[hexKey(place.hex!)] = side;
      text = `${t.name} drops behind the lines${place ? ` and seizes ${place.name}` : ''}.`;
      break;
    }
  }
  state.commandPoints[side] -= cost;
  state.playedThisTurn.push(ini.id);
  if (!opts.scripted) {
    const heat = (state.orderHeat ??= {});
    heat[ini.id] = { level: Math.min(MAX_HEAT, (heat[ini.id]?.level ?? 0) + 1), turn: state.turn };
  }
  if (ini.oncePerGame) state.usedOnce.push(ini.id);
  (state.ordersUsed ??= {})[ini.id] = (state.ordersUsed[ini.id] ?? 0) + 1;
  state.log.push({ turn: state.turn, side, text: `Order: ${text}` });
  return { ok: true, text, ...(ini.effect === 'recon' ? { revealed: true } : {}) };
}

// River edges around a hex, either those with a working bridge or those without.
export function riverEdgesOf(world: World, state: GameState, hex: Hex, which: 'bridged' | 'unbridged'): string[] {
  const out: string[] = [];
  for (const n of neighbors(hex, world.cols, world.rows)) {
    if (!riverBetween(world, hex, n)) continue;
    const key = edgeKey(hex, n);
    const bridged = state.bridgesBuilt.includes(key) || (world.bridges.has(key) && !state.bridgesBlown.includes(key));
    if ((which === 'bridged') === bridged) out.push(key);
  }
  return out;
}

// Pontoon bridges: every unbridged river edge of the chosen unit's hex and of friendly units next to it.
// With pontoonReach 2, also the river edges of the empty hexes around the chosen unit: engineers go ahead of the
// tanks, so a corps a hex short of the river can have its crossing ready when it gets there.
export function pontoonEdges(world: World, state: GameState, hex: Hex): string[] {
  const side = unitAt(state, hex)?.side ?? state.side;
  const far = (world.rules.river.pontoonReach ?? 1) >= 2;
  const hexes = [hex, ...neighbors(hex, world.cols, world.rows).filter((n) => { const o = unitAt(state, n); return o ? o.side === side : far && !terrainAt(world, n).impassable; })];
  return [...new Set(hexes.flatMap((h) => riverEdgesOf(world, state, h, 'unbridged')))];
}

// A port the side holds, in or next to the hex.
export function portNear(world: World, state: GameState, hex: Hex) {
  return world.scenario.places.find((p) => (world.scenario.ports ?? []).includes(p.name) && p.hex
    && state.owners[hexKey(p.hex)] === state.side && distance(p.hex, hex) <= 1);
}
