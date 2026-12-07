// One concrete next move, named on the action bar (newcomer review round 10.6, the "9" list: "advice that names
// the move, with the hexes highlighted"). Hover the tip and the map shows it: the unit glows and an arrow points
// where to go (or the odds on the enemy to hit). Click it and the unit is picked (or the attack opens).
// Move: bring a unit over a bridge into your bridgehead, else the general's advice turned into a move.
// Bonus move: the tanks that can still push on. Attack: the best odds of taking a hex.
import { KNOWN_WORD, eligibleAttackers } from '../engine/combat';
import { reachableHexes } from '../engine/game';
import { type Hex, distance, hexKey, neighbors } from '../engine/hex';
import type { GameState, Side, Unit } from '../engine/types';
import { type World, enemyOf, hasBridge, liveUnits, placeAt, riverBetween, terrainAt, unbridgedRiver, unitAt } from '../engine/world';
import { type UI, viewer, visibleIds } from './core';
import { rollCall } from './clarity';
import { rollSplit, shortName } from './combat-ui';
import { currentAdvice, oddsIfAllJoin } from './focus';
import { danger } from './map';
import { coachOn } from './guide';

export interface Tip { text: string; key: string; unit?: string; foe?: string }

const parse = (k: string) => k.split(',').map(Number) as Hex;
const fighting = (world: World, u: Unit) => { const t = world.rules.unitTypes[u.type]; return t.attackPerStep > 0 && t.movement > 0 && !t.hq && !u.garrison; };

// Hexes on the same river bank as `from`: reached in at most `steps` hexes without crossing a river. Counting
// steps (not distance) keeps it from creeping round the end of a river that a unit could never walk round in a turn.
// With `game`, bridged river edges may be crossed (where a unit can get to using bridges only).
export function bankOf(world: World, from: Hex, steps: number, game?: GameState): Set<string> {
  const seen = new Set([hexKey(from)]);
  let ring: Hex[] = [from];
  for (let d = 0; d < steps && ring.length; d++) {
    const next: Hex[] = [];
    for (const h of ring) for (const n of neighbors(h, world.cols, world.rows)) {
      const k = hexKey(n);
      if (seen.has(k) || terrainAt(world, n).impassable || (riverBetween(world, h, n) && !(game && hasBridge(world, game, h, n)))) continue;
      seen.add(k);
      next.push(n);
    }
    ring = next;
  }
  return seen;
}

// The best unit to send over a bridge to friends on the far bank: infantry first (the tanks are usually there
// already), to a hex beside a friend in danger or beside the most friends, and not into danger itself.
export function bridgeTip(world: World, game: GameState, side: Side, seen?: Set<string>): { unit: Unit; hex: Hex } | null {
  const mine = liveUnits(game, side).filter((u) => u.onMap && fighting(world, u));
  const foes = liveUnits(game, enemyOf(side)).filter((e) => e.onMap && (!seen || seen.has(e.id)));
  if (!foes.length) return null;
  const foeDist = (h: Hex) => Math.min(...foes.map((e) => distance(e.hex, h)));
  let best: { unit: Unit; hex: Hex; score: number } | null = null;
  for (const u of mine) {
    if (u.movesLeft <= 0) continue;
    const reach = reachableHexes(world, game, u);
    if (!reach.size) continue;
    const home = bankOf(world, u.hex, Math.max(u.movesLeft, 1)); // where it can go without crossing a river
    const viaBridge = bankOf(world, u.hex, Math.max(u.movesLeft, 1), game); // ... and using bridges (not wading)
    for (const [k, { hex }] of reach) {
      if (home.has(k) || !viaBridge.has(k) || unitAt(game, hex)) continue; // same bank, not by a bridge, or taken
      if (foeDist(hex) > 3 || foeDist(hex) >= foeDist(u.hex)) continue; // only forward, into the fight
      const far = bankOf(world, hex, 3);
      const friends = mine.filter((f) => f.id !== u.id && far.has(hexKey(f.hex)));
      if (!friends.length) continue; // no bridgehead over there to reinforce
      const beside = friends.filter((f) => distance(f.hex, hex) === 1);
      const home0 = u.hex;
      u.hex = hex;
      const risky = !!danger(world, game, u);
      u.hex = home0;
      const score = (world.rules.unitTypes[u.type].exploits ? 0 : 3) + beside.length + 3 * beside.filter((f) => danger(world, game, f)).length - (risky ? 4 : 0);
      if (!best || score > best.score) best = { unit: u, hex, score };
    }
  }
  return best && best.score > 0 ? { unit: best.unit, hex: best.hex } : null;
}

// The general's "go to" step as a move: the named (or nearest) unit to the hex that gets it closest. A unit
// already beside the place is left alone, and tanks are never sent to the far bank of an unbridged river from
// an enemy-held place (they could not attack from there).
function adviceMove(world: World, game: GameState, side: Side): { unit: Unit; hex: Hex; place: string } | null {
  for (const s of currentAdvice(world, game, side).steps) {
    const at = s.hexes[0];
    if (!at || (s.icon !== 'advance' && s.icon !== 'shield')) continue;
    const held = unitAt(game, at);
    const foeThere = !!held && held.side !== side;
    for (const id of s.units) {
      const u = game.units.find((x) => x.id === id && x.onMap);
      if (!u || u.movesLeft <= 0 || distance(u.hex, at) <= 1) continue;
      const mech = !!world.rules.river.mechanizedNeedBridge && !!world.rules.unitTypes[u.type].exploits;
      const cost = (h: Hex) => distance(h, at) + (foeThere && mech && distance(h, at) === 1 && unbridgedRiver(world, game, h, at) ? 2 : 0);
      let pick: Hex | null = null;
      for (const { hex } of reachableHexes(world, game, u).values()) if (!unitAt(game, hex) && cost(hex) < cost(pick ?? u.hex)) pick = hex;
      if (pick) return { unit: u, hex: pick, place: placeAt(world, at)?.name ?? 'the goal' };
    }
  }
  return null;
}

// The attack with the best chance of taking a hex (a place worth points breaks a tie).
export function bestAttack(world: World, game: GameState, side: Side, seen: Set<string>): { foe: Unit; take: number; known?: string } | null {
  let best: { foe: Unit; take: number; vp: number; known?: string } | null = null;
  for (const foe of liveUnits(game, enemyOf(side))) {
    if (!seen.has(foe.id) || !eligibleAttackers(world, game, foe).length) continue;
    const r = oddsIfAllJoin(world, game, foe, side);
    if (!r) continue;
    const take = rollSplit(r.p, foe.steps).take;
    const vp = placeAt(world, foe.hex)?.vp ?? 0;
    // Known results: the one result, in words ("pushed back"), instead of rolls in 6.
    const known = r.p.known ? KNOWN_WORD[r.p.faces[0]].toLowerCase() : undefined;
    if (!best || take > best.take || (take === best.take && vp > best.vp)) best = { foe, take, vp, known };
  }
  return best && best.take >= 2 ? { foe: best.foe, take: best.take, known: best.known } : null;
}

let memo: { key: string; tip: Tip | null } | null = null;

// The tip for the step of the turn you are on, or null (not your turn, the coach is talking, nothing worth saying).
export function phaseTip(ui: UI): Tip | null {
  const world = ui.world, game = ui.game;
  if (!world || !game || game.gameOver || game.side !== viewer(game) || ui.tutorial !== null || coachOn(ui) || ui.replay || ui.film) return null;
  const me = viewer(game);
  const seen = visibleIds(ui);
  const key = `${game.turn}|${game.phase}|${game.side}|${game.bridgesBuilt.join()}|${game.bridgesBlown.join()}|${[...seen].join()}|${game.units.map((u) => (u.onMap ? `${u.id}@${u.hex}:${u.steps}:${u.movesLeft}:${u.hasAttacked ? 1 : 0}` : '')).join(';')}`;
  if (memo?.key === key) return memo.tip;
  let tip: Tip | null = null;
  if (game.phase === 'move') {
    const b = bridgeTip(world, game, me, seen);
    if (b) tip = { text: `${shortName(b.unit.name)} over the bridge`, key: `mv:${b.unit.id}@${b.hex[0]},${b.hex[1]}`, unit: b.unit.id };
    else {
      const a = adviceMove(world, game, me);
      if (a) tip = { text: `${shortName(a.unit.name)} toward ${a.place}`, key: `mv:${a.unit.id}@${a.hex[0]},${a.hex[1]}`, unit: a.unit.id };
    }
  } else if (game.phase === 'exploit') {
    const rc = rollCall(world, game, me, seen, ui.hold, false);
    const go = rc.toAct.map((e) => e.unit).filter((u) => world.rules.unitTypes[u.type].exploits && !world.rules.unitTypes[u.type].hq);
    if (go.length) tip = { text: `${go.slice(0, 2).map((u) => shortName(u.name)).join(', ')}${go.length > 2 ? ` +${go.length - 2}` : ''} can push on`, key: `units:${go.map((u) => u.id).join(',')}`, unit: go[0].id };
  } else if (game.phase === 'combat') {
    const b = bestAttack(world, game, me, seen);
    if (b) tip = { text: `${placeAt(world, b.foe.hex)?.name ?? shortName(b.foe.name).replace(/ \(.*\)$/, '')}: ${b.known ?? `${b.take} in 6 take it`}`, key: `foe:${b.foe.id}`, foe: b.foe.id };
  }
  memo = { key, tip };
  return tip;
}

// The tip as a chip for the action bar.
export function tipChip(tip: Tip | null, lead = 'Try'): string {
  if (!tip) return '';
  const data = tip.foe ? `data-foe="${tip.foe}"` : `data-unit="${tip.unit ?? ''}"`;
  const title = tip.foe ? 'The attack most likely to take a hex. Hover to see what it would do, click to plan it.' : 'Hover to see it on the map, click to pick the unit.';
  return `<button class="ab-chip tip" data-action="tip" data-key="${tip.key}" data-hl="${tip.key}" ${data} title="${title}"><span class="tip-lead">${lead}:</span> ${tip.text}</button>`;
}
