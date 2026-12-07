// "The move that would have won": after a battle, replay it from the start of each of the player's turns, try one
// change on that turn, play both lines on with the same seeds, and return the change that turns the result.
//
// Fair comparison: from the chosen turn on, the computer plays both sides in both lines (the player's side at
// Normal, the enemy at the game's level) and the player's own card choices are kept, so the one change is the only
// difference. A change is offered only where the line without it does not already beat the real result, so the
// computer's play is never what made the difference.
//
// Nothing here changes the engine: it only calls it (newGame, runAiTurn, playInitiative, markPreparing, resolveCard)
// on copies. API notes: /mnt/project-files/designs/engine-api/winning-move.md (project files).
import { type Difficulty, runAiTurn } from '../engine/ai';
import { previewCombat } from '../engine/combat';
import { cloneState, moveUnit, newGame, score } from '../engine/game';
import { reachableHexes, unitMaxMoves } from '../engine/movement';
import { suppliedHexes } from '../engine/supply';
import { type Hex, distance, hexKey, neighbors, sameHex } from '../engine/hex';
import { availableInitiatives, initiativeTargets, playInitiative } from '../engine/initiatives';
import { applyEffects, bonusPoints, cardDef, resolveCard } from '../engine/plans';
import { isKnown, knownRules, possibleReserves, reserveCap, reserveType, reservesOf } from '../engine/reserves';
import { RESULT_RANK } from '../engine/combat';
import { canPrepare, canStandFast, markPreparing } from '../engine/tactics';
import type { AttackStyle, GameState, Initiative, Side, Unit } from '../engine/types';
import { type World, enemyOf, liveUnits, placeAt, riverBetween } from '../engine/world';

// ---------- the contract (see winning-move.md) ----------
export interface StudyInput {
  scenarioId: string;
  turns: { turn: number; game: GameState }[]; // the player's turn starts (src/ui/turns.ts TurnSnap), oldest first
  final: GameState; // the finished game
  side?: Side; // whose moves to study (default: the human side, or in a two-player game the side that lost)
}

export type MoveKind = 'plan' | 'card' | 'order' | 'prepare' | 'reserve' | 'standFast' | 'move';
export interface MoveSpec {
  kind: MoveKind;
  turn: number; // the side's turn it changes (0 = the opening plan, before turn 1)
  side: Side;
  unitIds?: string[];
  targetId?: string;
  hex?: Hex;
  orderId?: string;
  planId?: string;
  cardId?: string;
  option?: number;
}

export interface Outcome { score: number; grade: string; rank: number }
export interface LineStep {
  turn: number;
  side: Side;
  moves: { unitId: string; from: Hex; to: Hex }[];
  attacks: { defender: string; attackers: string[]; style: AttackStyle }[];
  log: string[];
  units: { id: string; hex: Hex; steps: number }[];
  owners: Record<string, Side>;
  score: number;
}
export interface Line { from: number; start: LineStep; steps: LineStep[]; result: Outcome }
export interface PlaceDiff { name: string; hex: Hex; with: Side; without: Side }
export interface ReserveSighting { turn: number; unitId: string; name: string; hex: Hex; spotted: boolean; joined?: { turn: number; defenderId: string; at: Hex } }
export type Verdict = 'win' | 'better' | 'closer' | 'none';
export interface WinningMove {
  verdict: Verdict; // win: one change wins (or, after a win, wins decisively); better: a better result short of a win;
  // closer: the same result with a clearly better score; none: nothing found
  side: Side;
  move?: MoveSpec;
  text: string;
  short: string;
  why: string;
  actual: Outcome;
  without?: Line;
  with?: Line;
  places: PlaceDiff[];
  steps: { with: Record<Side, number>; without: Record<Side, number> };
  reserves: ReserveSighting[];
  turning?: number; // the last turn from which the computer, playing on for the player, still did better than the
  // real result: where the battle slipped away (undefined if it never did better)
  robust?: boolean; // the change also beat the line without it when the rest of the battle was replayed with small
  // differences (other choices by the computer): a lesson, not a fluke
  studied: { turns: number[]; tries: number; ms: number };
}

export interface StudyOptions {
  maxJobs?: number; // replays allowed in all (default: 60 quick battle, 30 campaign)
  perTurn?: number; // changes tried per turn (default 6)
  horizon?: number | 'end'; // half-turns each try is played before comparing (default: 'end' for battles of 8 turns
  // or fewer, 4 otherwise; the best few are then played to the end)
  studyTurns?: number; // turns studied with a horizon (default 3, the turns that cost the player most)
  confirm?: number; // tries confirmed to the end after a horizon search (default 2)
  variants?: number; // replays with small differences used to check a winning change (default 2, quick battles only)
  playerLevel?: Difficulty; // how the computer plays the player's side on (default 'normal')
  plans?: boolean; // also try the other opening plans (default true)
}

// ---------- small helpers ----------
const GRADES_FOR: Record<Side, string[]> = {
  german: ['Decisive Allied victory', 'Allied victory', 'Draw', 'German victory', 'Decisive German victory'],
  allied: ['Decisive German victory', 'German victory', 'Draw', 'Allied victory', 'Decisive Allied victory'],
};
const sign = (side: Side) => (side === 'german' ? 1 : -1);

export function resultFor(world: World, state: GameState, side: Side): Outcome {
  const s = score(world, state);
  return { score: s.total, grade: s.grade, rank: Math.max(0, GRADES_FOR[side].indexOf(s.grade)) };
}

const isHq = (world: World, u: Unit) => !!world.rules.unitTypes[u.type].hq;
const combatUnit = (world: World, u: Unit) => !isHq(world, u) && world.rules.unitTypes[u.type].attackPerStep > 0;

function vpAt(world: World, hex: Hex): number {
  return placeAt(world, hex)?.vp ?? 0;
}
function vpNear(world: World, hex: Hex, r: number): number {
  return world.scenario.places.filter((p) => p.hex && distance(p.hex, hex) <= r).reduce((t, p) => t + p.vp, 0);
}

// "at Sedan" on a place, "near Sedan" within 3 hexes of a place or map town, else "".
export function whereWords(world: World, hex: Hex): string {
  const p = placeAt(world, hex);
  if (p) return ` at ${p.name}`;
  const towns: { name: string; hex: Hex }[] = [
    ...world.scenario.places.filter((x) => x.hex).map((x) => ({ name: x.name, hex: x.hex! })),
    ...(world.map?.cities ?? []).map((c) => ({ name: c.name, hex: c.hex as Hex })),
  ];
  let best: { name: string; d: number } | undefined;
  for (const t of towns) {
    const d = distance(t.hex, hex);
    if (d === 0) return ` at ${t.name}`;
    if (d <= 3 && (!best || d < best.d)) best = { name: t.name, d };
  }
  return best ? ` near ${best.name}` : '';
}

function dateOf(world: World, turn: number): string {
  const d = world.scenario.dates?.[turn - 1];
  return d ? `Turn ${turn} (${d})` : `Turn ${turn}`;
}

// The side the study is for: the human side, or (two-player) the side that did worse.
export function studySide(world: World, input: StudyInput): Side {
  if (input.side) return input.side;
  if (input.final.ai) return enemyOf(input.final.ai.side);
  return score(world, input.final).total >= 0 ? 'allied' : 'german';
}

// ---------- where the enemy's hidden reserves were ----------
export function hiddenReserves(world: World, input: StudyInput): ReserveSighting[] {
  const side = studySide(world, input);
  const enemy = enemyOf(side);
  const out: ReserveSighting[] = [];
  for (const snap of input.turns) {
    if (!isKnown(snap.game)) continue;
    for (const u of reservesOf(snap.game, enemy)) {
      out.push({ turn: snap.turn, unitId: u.id, name: u.name, hex: [...u.hex] as Hex, spotted: !!u.reserveSpotted });
    }
  }
  for (const e of input.final.log) {
    if (e.tag !== 'reserve' || !e.reserve) continue;
    const r = e.reserve;
    const owner = input.final.units.find((u) => u.id === r.unitId)?.side;
    if (owner !== enemy) continue;
    const seen = out.filter((s) => s.unitId === r.unitId && s.turn <= e.turn).sort((a, b) => b.turn - a.turn)[0];
    if (seen && !seen.joined) seen.joined = { turn: e.turn, defenderId: r.defenderId, at: [...r.at] as Hex };
  }
  return out;
}

// ---------- the changes worth trying on one turn ----------
interface Cand { move: MoveSpec; v: number }

// How good an attack looks: the average result rank of its faces (known games have one result).
function attackQuality(world: World, attackers: Unit[], target: Unit, state: GameState, style: AttackStyle): number {
  if (!attackers.length) return -1;
  const p = previewCombat(world, attackers, target, state, { viewer: attackers[0].side, style });
  return p.faces.reduce((t, f) => t + RESULT_RANK.indexOf(f), 0) / Math.max(1, p.faces.length);
}

function prepareCands(world: World, state: GameState, side: Side): Cand[] {
  const out: Cand[] = [];
  const mine = liveUnits(state, side).filter((u) => combatUnit(world, u));
  for (const e of liveUnits(state, enemyOf(side))) {
    if (world.rules.unitTypes[e.type].movement === 0 && e.inSupply) continue; // forts don't break
    const able = mine.filter((u) => canPrepare(world, state, u, e) && u.steps >= 2);
    if (!able.length) continue;
    const group = mine.filter((u) => distance(u.hex, e.hex) === 1 && !u.garrison);
    const lead = [...able].sort((a, b) => b.steps - a.steps)[0];
    const hasty = attackQuality(world, group, e, state, 'hasty');
    // Next turn, with the lead unit marked: nobody has moved yet.
    const next = { ...state, turn: state.turn + 1 };
    const g2 = group.map((a) => ({ ...a, hexesMoved: 0, hasAttacked: false, ...(a.id === lead.id ? { preparing: { hex: [...e.hex] as Hex, turn: state.turn } } : {}) }));
    const prepared = attackQuality(world, g2, e, next, 'prepared');
    if (prepared < RESULT_RANK.indexOf('DR')) continue; // still a failure
    const gain = prepared - hasty;
    if (gain <= 0) continue;
    out.push({ move: { kind: 'prepare', turn: state.turn, side, unitIds: [lead.id], targetId: e.id, hex: [...e.hex] as Hex }, v: gain + vpAt(world, e.hex) * 0.3 + (world.rules.unitTypes[e.type].armour ? 0.5 : 0) });
  }
  return out.sort((a, b) => b.v - a.v);
}

function orderTargetValue(world: World, state: GameState, side: Side, ini: Initiative, h: Hex): number {
  const enemies = liveUnits(state, enemyOf(side)), mine = liveUnits(state, side);
  const near = (list: Unit[], r: number) => list.filter((u) => distance(u.hex, h) <= r).length;
  const foeDist = Math.min(99, ...enemies.map((e) => distance(e.hex, h)));
  switch (ini.target) {
    case 'enemyUnit': case 'hex': {
      const e = enemies.find((u) => sameHex(u.hex, h));
      if (!e) return near(enemies, 1) && near(mine, 1) ? 0.5 : -1;
      return 3 * vpAt(world, h) + 2 * near(mine, 1) + (world.rules.unitTypes[e.type].armour ? 1.5 : 0) + e.steps * 0.3;
    }
    case 'ownUnit': {
      const u = mine.find((x) => sameHex(x.hex, h));
      if (!u) return -1;
      if (ini.effect === 'rail') return foeDist >= 4 && combatUnit(world, u) ? 1 + u.steps * 0.2 : -1;
      if (ini.effect === 'evacuate') return u.inSupply ? 1 + (u.turnsCutOff ? 2 : 0) : -1;
      if (foeDist > 3) return -1;
      return 3 * vpAt(world, h) + 2 * near(enemies, 2) + 0.5 * vpNear(world, h, 2) + (ini.effect === 'buildBridge' && world.rules.unitTypes[u.type].exploits ? 2 : 0);
    }
    case 'emptyHex':
      return 3 * vpAt(world, h) + vpNear(world, h, 1) - (foeDist <= 1 ? 1 : 0);
    default:
      return 0;
  }
}

function orderCands(world: World, state: GameState, side: Side): Cand[] {
  const out: Cand[] = [];
  for (const st of availableInitiatives(world, state)) {
    if (!st.canPlay) continue;
    const ini = st.initiative;
    if (ini.target === 'none') {
      out.push({ move: { kind: 'order', turn: state.turn, side, orderId: ini.id }, v: 1 });
      continue;
    }
    let targets = initiativeTargets(world, state, ini);
    if (ini.effect === 'recon') {
      // Air reconnaissance: where the most units that could be a hidden reserve are.
      const maybe = possibleReserves(world, state, enemyOf(side)).filter((u) => !u.reserveSpotted);
      const r = ini.range ?? 3;
      const scored = targets.map((h) => ({ h, v: maybe.filter((u) => distance(u.hex, h) <= r).length })).filter((x) => x.v > 0).sort((a, b) => b.v - a.v);
      for (const x of scored.slice(0, 1)) out.push({ move: { kind: 'order', turn: state.turn, side, orderId: ini.id, hex: x.h }, v: x.v * 0.6 });
      continue;
    }
    targets = targets.filter((h) => orderTargetValue(world, state, side, ini, h) > 0);
    const scored = targets.map((h) => ({ h, v: orderTargetValue(world, state, side, ini, h) })).sort((a, b) => b.v - a.v);
    for (const x of scored.slice(0, 2)) {
      const u = state.units.find((y) => y.onMap && y.steps > 0 && sameHex(y.hex, x.h));
      out.push({ move: { kind: 'order', turn: state.turn, side, orderId: ini.id, hex: [...x.h] as Hex,
        ...(u && u.side !== side ? { targetId: u.id } : {}), ...(u && u.side === side ? { unitIds: [u.id] } : {}) }, v: x.v * 0.5 });
    }
  }
  return out.sort((a, b) => b.v - a.v);
}

function reserveCands(world: World, state: GameState, side: Side): Cand[] {
  if (!isKnown(state)) return [];
  const enemies = liveUnits(state, enemyOf(side));
  const reach = knownRules(world).reserveReach[side];
  const front = liveUnits(state, side).filter((u) => !isHq(world, u) && enemies.some((e) => distance(e.hex, u.hex) <= 2));
  const out: Cand[] = [];
  for (const u of liveUnits(state, side)) {
    if (!reserveType(world, u) || u.reserveSet !== undefined || !u.inSupply) continue;
    if (enemies.some((e) => distance(e.hex, u.hex) === 1)) continue;
    const cover = front.filter((f) => f.id !== u.id && distance(f.hex, u.hex) <= reach);
    if (!cover.length) continue;
    const vp = cover.reduce((t, f) => t + vpAt(world, f.hex), 0);
    out.push({ move: { kind: 'reserve', turn: state.turn, side, unitIds: [u.id], hex: [...u.hex] as Hex }, v: cover.length + vp * 0.3 + u.steps * 0.2 });
  }
  return out.sort((a, b) => b.v - a.v);
}

function standFastCands(world: World, state: GameState, side: Side): Cand[] {
  const enemies = liveUnits(state, enemyOf(side));
  const out: Cand[] = [];
  for (const u of liveUnits(state, side)) {
    const t = world.rules.unitTypes[u.type];
    if (t.hq || t.movement === 0 || !canStandFast(u) || u.steps < 2 || u.defenceOrder === 'standFast') continue;
    const near = enemies.filter((e) => distance(e.hex, u.hex) <= 2);
    if (!near.length) continue;
    const river = neighbors(u.hex, world.cols, world.rows).some((n) => riverBetween(world, u.hex, n) && near.some((e) => distance(e.hex, n) < distance(e.hex, u.hex)));
    const v = 3 * vpAt(world, u.hex) + (river ? 2 : 0) + near.length * 0.5;
    if (v < 2) continue;
    out.push({ move: { kind: 'standFast', turn: state.turn, side, unitIds: [u.id], hex: [...u.hex] as Hex }, v: v * 0.4 });
  }
  return out.sort((a, b) => b.v - a.v);
}

// Send a unit somewhere at the start of the turn: take an empty enemy place, garrison an empty place of ours the
// enemy is near, or get a cut-off unit back into supply. (Moves the computer would make anyway compare equal and drop out.)
function moveCands(world: World, state: GameState, side: Side): Cand[] {
  const s = cloneState(state);
  s.phase = 'move';
  const enemies = liveUnits(s, enemyOf(side));
  const supplied = suppliedHexes(world, s, side);
  const out: Cand[] = [];
  for (const u of liveUnits(s, side)) {
    const t = world.rules.unitTypes[u.type];
    if (t.hq || t.movement === 0 || u.garrison || u.reserveSet !== undefined || !combatUnit(world, u)) continue;
    u.movesLeft = unitMaxMoves(world, u, s);
    if (!u.movesLeft) continue;
    let best: { h: Hex; v: number } | undefined;
    for (const { hex: h } of reachableHexes(world, s, u).values()) {
      if (sameHex(h, u.hex)) continue;
      const p = placeAt(world, h);
      let v = 0;
      if (p && p.vp > 0 && s.owners[hexKey(h)] !== side) v += 4 * p.vp;
      else if (p && p.vp > 0 && enemies.some((e) => distance(e.hex, h) <= 3)) v += 1.5 * p.vp;
      if (!u.inSupply && supplied.has(hexKey(h))) v += 3;
      if (v > 0 && enemies.filter((e) => distance(e.hex, h) === 1).length >= 2) v -= 2;
      if (v >= 2 && (!best || v > best.v)) best = { h, v };
    }
    u.movesLeft = 0;
    if (best) out.push({ move: { kind: 'move', turn: state.turn, side, unitIds: [u.id], hex: [...best.h] as Hex }, v: best.v * 0.5 });
  }
  return out.sort((a, b) => b.v - a.v);
}

// The changes to try at one turn start, best first, at most `max`: the other card option first, then the best of
// each kind in turn (so a turn always gets a mix).
export function candidateMoves(world: World, state: GameState, side: Side, final: GameState, max = 6): MoveSpec[] {
  const out: MoveSpec[] = [];
  const card = state.pendingCard ? cardDef(world, state.pendingCard) : undefined;
  if (card && card.side === side) {
    const chose = playerCardChoice(final, side, card.id);
    if (chose !== undefined) out.push({ kind: 'card', turn: state.turn, side, cardId: card.id, option: 1 - chose });
  }
  // Orders and the rest are looked at after the card is settled the way the player settled it.
  const s = cloneState(state);
  settleCard(world, s, side, final);
  const lists = [prepareCands(world, s, side), orderCands(world, s, side), moveCands(world, s, side), reserveCands(world, s, side), standFastCands(world, s, side)];
  const idx = lists.map(() => 0);
  while (out.length < max && lists.some((l, i) => idx[i] < l.length)) {
    // Round robin, but a kind whose next idea is much weaker than another's waits a round.
    const order = lists.map((l, i) => ({ i, v: idx[i] < l.length ? l[idx[i]].v : -Infinity })).sort((a, b) => b.v - a.v);
    for (const { i, v } of order) {
      if (out.length >= max || v === -Infinity) break;
      out.push(lists[i][idx[i]++].move);
    }
  }
  return out.slice(0, max);
}

// ---------- applying a change and playing on ----------
function playerCardChoice(final: GameState, side: Side, cardId: string): number | undefined {
  return final.cardChoices?.find((c) => c.id === cardId && c.side === side)?.option;
}

// The player's card waiting at the start of their turn is settled the way the player settled it.
function settleCard(world: World, state: GameState, side: Side, final: GameState): void {
  if (!state.pendingCard || state.side !== side) return;
  const c = cardDef(world, state.pendingCard);
  if (!c || c.side !== side) return;
  const chose = playerCardChoice(final, side, c.id);
  if (chose !== undefined) resolveCard(world, state, chose);
}

// A change that must outlast the computer's turn (it resets defence orders and frees reserves as its turn starts),
// put back once that turn is over, before the enemy moves.
type After = (state: GameState) => void;

// Applies the change at the start of its turn. Returns false if it can't be made (then the try is dropped).
export function applyMove(world: World, state: GameState, m: MoveSpec): { ok: boolean; after?: After } {
  const u = m.unitIds?.length ? state.units.find((x) => x.id === m.unitIds![0] && x.onMap && x.steps > 0) : undefined;
  switch (m.kind) {
    case 'card': {
      const c = state.pendingCard ? cardDef(world, state.pendingCard) : undefined;
      if (!c || c.id !== m.cardId || m.option === undefined) return { ok: false };
      resolveCard(world, state, m.option);
      return { ok: true };
    }
    case 'order': {
      const r = playInitiative(world, state, m.orderId!, m.hex);
      return { ok: r.ok };
    }
    case 'prepare': {
      const e = state.units.find((x) => x.id === m.targetId && x.onMap && x.steps > 0);
      if (!u || !e) return { ok: false };
      return { ok: markPreparing(world, state, u, e) };
    }
    case 'reserve': {
      if (!u || !isKnown(state)) return { ok: false };
      // It holds still all turn (no move, no attack), then goes into reserve as the turn ends.
      applyEffects(world, state, m.side, [{ kind: 'freeze', filter: { ids: [u.id] }, mayAttack: false, turns: 1 }], 'Held back in reserve');
      const turn = state.turn;
      return {
        ok: true,
        after: (s) => {
          const x = s.units.find((y) => y.id === u.id && y.onMap && y.steps > 0);
          if (!x || !x.inSupply || x.reserveSet !== undefined) return;
          if (liveUnits(s, enemyOf(x.side)).some((e) => distance(e.hex, x.hex) === 1)) return;
          // One reserve per headquarters in supply: this one takes the place of the newest other.
          const others = reservesOf(s, x.side).filter((y) => y.id !== x.id).sort((a, b) => (b.reserveSet ?? 0) - (a.reserveSet ?? 0));
          if (others.length >= reserveCap(world, s, x.side)) {
            if (!others.length) return;
            delete others[0].reserveSet;
            delete others[0].reserveSpotted;
            delete others[0].reserveMoves;
          }
          x.reserveSet = turn;
          x.reserveSpotted = false;
          delete x.reserveMoves;
        },
      };
    }
    case 'move': {
      // Made before the turn's orders, then it holds there (it may still attack): the computer plays the rest.
      if (!u || !m.hex) return { ok: false };
      state.phase = 'move';
      u.movesLeft = unitMaxMoves(world, u, state);
      const ok = moveUnit(world, state, u.id, m.hex);
      u.movesLeft = 0;
      state.phase = 'command';
      if (!ok) return { ok: false };
      applyEffects(world, state, m.side, [{ kind: 'freeze', filter: { ids: [u.id] }, turns: 1 }], 'Sent ahead');
      return { ok: true };
    }
    case 'standFast': {
      if (!u || !canStandFast(u)) return { ok: false };
      applyEffects(world, state, m.side, [{ kind: 'freeze', filter: { ids: [u.id] }, turns: 1 }], 'Stand fast');
      return {
        ok: true,
        after: (s) => {
          const x = s.units.find((y) => y.id === u.id && y.onMap && y.steps > 0);
          if (x) x.defenceOrder = 'standFast';
        },
      };
    }
    default:
      return { ok: false };
  }
}

function stepOf(world: World, state: GameState, turn: number, side: Side, logFrom: number, moves: LineStep['moves'], attacks: LineStep['attacks']): LineStep {
  const owners: Record<string, Side> = {};
  for (const p of world.scenario.places) owners[p.name] = state.owners[hexKey(p.hex!)] ?? p.owner;
  return {
    turn, side, moves, attacks,
    log: state.log.slice(logFrom).map((e) => e.text),
    units: liveUnits(state).map((u) => ({ id: u.id, hex: [...u.hex] as Hex, steps: u.steps })),
    owners,
    score: score(world, state).total,
  };
}

interface Ctx { side: Side; final: GameState; playerLevel: Difficulty; enemyLevel: Difficulty }

// Plays on for `horizon` half-turns (or to the end), the computer on both sides. `after` runs once the first
// half-turn (the changed one) is over.
function playOn(world: World, ctx: Ctx, state: GameState, horizon: number, after?: After): LineStep[] {
  const steps: LineStep[] = [];
  for (let n = 0; n < horizon && !state.gameOver; n++) {
    const side = state.side, turn = state.turn;
    if (side === ctx.side) settleCard(world, state, side, ctx.final);
    const r = runAiTurn(world, state, side === ctx.side ? ctx.playerLevel : ctx.enemyLevel);
    if (n === 0 && after) after(state);
    steps.push(stepOf(world, state, turn, side, r.logFrom, r.moves.map((m) => ({ unitId: m.unitId, from: [...m.from] as Hex, to: [...m.to] as Hex })),
      r.attacks.map((a) => ({ defender: a.defender, attackers: [...a.attackers], style: a.style }))));
  }
  return steps;
}

// ---------- jobs (one replay each), so a pool of workers can share the search ----------
// variant: 0 replays with the game's own seeds; 1, 2 ... with other seeds for the rest of the battle (the
// computer's choices and any dice), to check that a change wins for a reason and not by a fluke.
export interface Job { id: string; turn: number; move?: MoveSpec; horizon: number | 'end'; variant?: number }
export interface JobResult {
  id: string; turn: number; move?: MoveSpec; horizon: number | 'end'; variant: number;
  ok: boolean; // the change could be made
  outcome: Outcome; // at the end of the replay (the horizon, or the battle's end)
  ended: boolean; // the battle ended inside the replay
  stepsLost: Record<Side, number>;
  pocketed: Record<Side, number>; // units each side lost in pockets
  bonus: Record<Side, number>; // plan and card points (objectives met)
  start?: LineStep; steps?: LineStep[];
  ms: number;
}

const jobId = (turn: number, move: MoveSpec | undefined, horizon: number | 'end', variant = 0) =>
  `${turn}|${horizon}|${variant}|${move ? JSON.stringify(move) : 'as played'}`;

function ctxOf(world: World, input: StudyInput, opts: StudyOptions): Ctx {
  const side = studySide(world, input);
  const enemyLevel: Difficulty = input.final.ai?.side === enemyOf(side) ? input.final.ai.difficulty : 'normal';
  return { side, final: input.final, playerLevel: opts.playerLevel ?? 'normal', enemyLevel };
}

// The position a replay starts from: the saved turn start, or (turn 0) a new game with the same seed.
function startOf(world: World, input: StudyInput, turn: number, planId?: string, variant = 0): GameState | undefined {
  const f = input.final;
  let s: GameState | undefined;
  if (turn === 0) {
    if (f.seed === undefined || !f.plans) return undefined;
    const side = studySide(world, input);
    const plans = { ...f.plans, ...(planId ? { [side]: planId } : {}) };
    s = newGame(world, f.seed, f.ai ? { ...f.ai } : undefined, plans, f.options ? JSON.parse(JSON.stringify(f.options)) : undefined);
  } else {
    const snap = input.turns.find((t) => t.turn === turn);
    s = snap ? cloneState(snap.game) : undefined;
  }
  if (s && variant) {
    const mix = (x: number) => (Math.abs(Math.imul(x ^ (variant * 0x9e3779b9), 0x85ebca6b) ^ variant) % 2147483646) + 1;
    if (s.seed !== undefined) s.seed = mix(s.seed);
    s.rngSeed = mix(s.rngSeed);
  }
  return s;
}

export function runJob(world: World, input: StudyInput, job: Job, opts: StudyOptions = {}): JobResult {
  const t0 = Date.now();
  const ctx = ctxOf(world, input, opts);
  const variant = job.variant ?? 0;
  const state = startOf(world, input, job.turn, job.move?.kind === 'plan' ? job.move.planId : undefined, variant);
  const base = { id: job.id, turn: job.turn, move: job.move, horizon: job.horizon, variant };
  const zero = () => ({ german: 0, allied: 0 });
  const fail = (): JobResult => ({ ...base, ok: false, outcome: { score: 0, grade: '', rank: -1 }, ended: false, stepsLost: zero(), pocketed: zero(), bonus: zero(), ms: Date.now() - t0 });
  if (!state) return fail();
  let after: After | undefined;
  const logFrom = state.log.length;
  if (job.move && job.move.kind !== 'plan') {
    if (state.side !== ctx.side) return fail();
    // The player's own card at this turn start is settled their way first, unless the change is that card.
    if (job.move.kind !== 'card') settleCard(world, state, ctx.side, ctx.final);
    const r = applyMove(world, state, job.move);
    if (!r.ok) return fail();
    after = r.after;
  }
  // The position the change is made in; its log holds what the change itself wrote (an order's result, a card).
  const start = stepOf(world, state, state.turn, state.side, job.move?.kind === 'plan' ? state.log.length : logFrom, [], []);
  const steps = playOn(world, ctx, state, job.horizon === 'end' ? Infinity : job.horizon, after);
  return { ...base, ok: true, outcome: resultFor(world, state, ctx.side), ended: state.gameOver, stepsLost: { ...state.stepsLost },
    pocketed: { german: state.pocketed?.german ?? 0, allied: state.pocketed?.allied ?? 0 }, bonus: { german: bonusPoints(state, 'german'), allied: bonusPoints(state, 'allied') },
    ...(variant ? {} : { start, steps }), ms: Date.now() - t0 };
}

// ---------- the search ----------
// Quick battles (8 turns or fewer): every replay goes to the end. 1) The battle as it stood at each of the player's
// turn starts, played on (controls): the last turn from which that still beat the real result is the turning point.
// 2) The changes at one turn per wave, starting at the turning point and working outwards. 3) A change that turns
// the result (better than its control's grade and the real one) is checked with replays that differ a little; the
// first that holds up ends the search.
// Longer battles: the changes at the three costliest turns are played a few half-turns on (horizon) and the best
// are then played to the end.
export interface StudyPlan {
  side: Side;
  actual: Outcome;
  turns: number[]; // turns that may be studied (0 = opening plan), costliest first
  horizon: number | 'end';
  maxJobs: number;
  perTurn: number;
  confirm: number;
  variants: number;
  stage: 'controls' | 'tries' | 'check' | 'confirm' | 'final' | 'done';
  queue: number[];
  queued: boolean;
  cands: Record<number, MoveSpec[]>;
  issued: number;
  estimate: number; // replays the study will probably take (for a progress bar; it can end sooner)
  checking?: string; // the try being checked
  rejected: string[]; // tries that did not hold up
  accepted?: string; // the try that held up
  turning?: number;
}

const sideTurns = (input: StudyInput, side: Side) =>
  input.turns.filter((t) => t.game.side === side && !t.game.gameOver).map((t) => t.turn);

export function planStudy(world: World, input: StudyInput, opts: StudyOptions = {}): StudyPlan {
  const side = studySide(world, input);
  const actual = resultFor(world, input.final, side);
  const long = world.scenario.turns > 8;
  const horizon = opts.horizon ?? (long ? 4 : 'end');
  let turns = sideTurns(input, side);
  const at = (t: number) => {
    const s = input.turns.find((x) => x.turn === t);
    return s ? score(world, s.game).total : score(world, input.final).total;
  };
  // What each turn cost the player: the score's swing from its start to the next turn start (or the end).
  const cost = (t: number) => {
    const next = turns.find((x) => x > t);
    return -((next !== undefined ? at(next) : score(world, input.final).total) - at(t)) * sign(side);
  };
  turns = [...turns].sort((a, b) => cost(b) - cost(a) || a - b);
  if (horizon !== 'end') turns = turns.slice(0, opts.studyTurns ?? 3);
  const plansOk = input.final.seed !== undefined && !!input.final.plans?.[side] && (world.scenario.plans?.[side]?.length ?? 0) > 1;
  if (plansOk && horizon === 'end' && opts.plans !== false) turns.push(0);
  const perTurn = opts.perTurn ?? 6;
  const variants = horizon === 'end' ? opts.variants ?? 2 : 0;
  const maxJobs = opts.maxJobs ?? (long ? 30 : 60);
  const confirm = opts.confirm ?? 2;
  const estimate = Math.min(maxJobs, turns.length + (horizon === 'end' ? Math.ceil(turns.length / 2) * perTurn + variants * 2 : turns.length * perTurn + confirm * 2));
  // A decisive win can't be bettered: nothing to study.
  const stage = actual.rank >= 4 || !turns.length ? 'done' : 'controls';
  return { side, actual, turns, horizon, maxJobs, perTurn, confirm, variants, stage, queue: [], queued: false, cands: {}, issued: 0, estimate, rejected: [] };
}

function candsFor(world: World, input: StudyInput, plan: StudyPlan, turn: number): MoveSpec[] {
  if (plan.cands[turn]) return plan.cands[turn];
  let out: MoveSpec[] = [];
  if (turn === 0) {
    const mine = input.final.plans?.[plan.side];
    out = (world.scenario.plans?.[plan.side] ?? []).filter((p) => p.id !== mine).map((p) => ({ kind: 'plan' as const, turn: 0, side: plan.side, planId: p.id }));
  } else {
    const snap = input.turns.find((t) => t.turn === turn);
    if (snap) out = candidateMoves(world, snap.game, plan.side, input.final, plan.perTurn);
  }
  return (plan.cands[turn] = out);
}

const controlOf = (results: JobResult[], turn: number, horizon: number | 'end', variant = 0) =>
  results.find((r) => r.turn === turn && !r.move && r.horizon === horizon && r.variant === variant);
const gainOf = (results: JobResult[], r: JobResult, side: Side) =>
  (r.outcome.score - (controlOf(results, r.turn, r.horizon, r.variant)?.outcome.score ?? r.outcome.score)) * sign(side);

// A change that turns the result: a better grade than its own line without it, and than the real result.
function turnsIt(results: JobResult[], r: JobResult, plan: StudyPlan): boolean {
  const c = controlOf(results, r.turn, 'end');
  return !!r.move && r.ok && r.horizon === 'end' && r.variant === 0 && !!c?.ok && r.outcome.rank > c.outcome.rank && r.outcome.rank > plan.actual.rank;
}
// Best first: the better grade, a plan change last (the biggest change), the bigger gain, the earlier turn.
const byStrength = (results: JobResult[], side: Side) => (a: JobResult, b: JobResult) =>
  b.outcome.rank - a.outcome.rank || Number(a.move?.kind === 'plan') - Number(b.move?.kind === 'plan') || gainOf(results, b, side) - gainOf(results, a, side) || a.turn - b.turn;

function checkJobs(r: JobResult, plan: StudyPlan): Job[] {
  const jobs: Job[] = [];
  for (let v = 1; v <= plan.variants; v++) {
    jobs.push({ id: jobId(r.turn, undefined, 'end', v), turn: r.turn, horizon: 'end', variant: v });
    jobs.push({ id: jobId(r.turn, r.move, 'end', v), turn: r.turn, move: r.move, horizon: 'end', variant: v });
  }
  return jobs;
}

function heldUp(results: JobResult[], r: JobResult, plan: StudyPlan): boolean | undefined {
  let wins = 0;
  for (let v = 1; v <= plan.variants; v++) {
    const a = results.find((x) => x.id === jobId(r.turn, r.move, 'end', v)), c = controlOf(results, r.turn, 'end', v);
    if (!a || !c) return undefined; // not back yet
    if (a.ok && c.ok && a.outcome.rank > c.outcome.rank) wins++;
  }
  return wins >= Math.ceil(plan.variants / 2);
}

// The next wave of replays, given what has come back. Empty when the study is done.
export function nextJobs(world: World, input: StudyInput, plan: StudyPlan, results: JobResult[]): Job[] {
  const issue = (jobs: Job[], overBudget = false) => {
    const fresh = jobs.filter((j, i) => !results.some((r) => r.id === j.id) && jobs.findIndex((k) => k.id === j.id) === i);
    const out = overBudget ? fresh : fresh.slice(0, Math.max(0, plan.maxJobs - plan.issued));
    plan.issued += out.length;
    plan.estimate = Math.max(plan.estimate, plan.issued);
    return out;
  };
  const end = plan.horizon === 'end';
  for (let guard = 0; guard < 100; guard++) {
    switch (plan.stage) {
      case 'controls':
        plan.stage = 'tries';
        return issue(plan.turns.map((t) => ({ id: jobId(t, undefined, plan.horizon), turn: t, horizon: plan.horizon })), true);
      case 'tries': {
        if (!end) {
          plan.stage = 'confirm';
          const jobs: Job[] = [];
          for (const t of plan.turns) for (const m of candsFor(world, input, plan, t)) jobs.push({ id: jobId(t, m, plan.horizon), turn: t, move: m, horizon: plan.horizon });
          const out = issue(jobs);
          if (out.length) return out;
          continue;
        }
        if (!plan.queued) {
          plan.queued = true;
          const better = plan.turns.filter((t) => t !== 0 && (controlOf(results, t, 'end')?.outcome.rank ?? -1) > plan.actual.rank);
          plan.turning = better.length ? Math.max(...better) : undefined;
          const real = plan.turns.filter((t) => t !== 0 && controlOf(results, t, 'end')?.ok);
          if (plan.turning !== undefined) {
            const tp = plan.turning;
            plan.queue = [...real].sort((a, b) => Math.abs(a - tp) - Math.abs(b - tp) || (a > tp ? -1 : 1) - (b > tp ? -1 : 1));
          } else plan.queue = real; // costliest first
          if (plan.turns.includes(0) && controlOf(results, 0, 'end')?.ok) plan.queue.push(0);
        }
        // A change that turned the result and has not been checked yet: check the strongest.
        const found = results.filter((r) => turnsIt(results, r, plan) && !plan.rejected.includes(r.id)).sort(byStrength(results, plan.side));
        if (found.length) {
          if (!plan.variants) { plan.accepted = found[0].id; plan.stage = 'done'; return []; }
          plan.checking = found[0].id;
          plan.stage = 'check';
          const jobs = issue(checkJobs(found[0], plan), true);
          if (jobs.length) return jobs;
          continue;
        }
        while (plan.queue.length && plan.issued < plan.maxJobs) {
          const t = plan.queue.shift()!;
          const jobs = issue(candsFor(world, input, plan, t).map((m) => ({ id: jobId(t, m, 'end'), turn: t, move: m, horizon: 'end' as const })));
          if (jobs.length) return jobs;
        }
        plan.stage = 'done';
        return [];
      }
      case 'check': {
        const r = results.find((x) => x.id === plan.checking);
        const ok = r ? heldUp(results, r, plan) : false;
        if (ok === undefined) return []; // waiting for the checks
        if (ok) { plan.accepted = r!.id; plan.stage = 'done'; return []; }
        plan.rejected.push(plan.checking!);
        plan.checking = undefined;
        plan.stage = 'tries';
        continue;
      }
      case 'confirm': {
        plan.stage = 'final';
        const tries = results.filter((r) => r.move && r.ok && r.horizon === plan.horizon && gainOf(results, r, plan.side) > 0)
          .sort((a, b) => gainOf(results, b, plan.side) - gainOf(results, a, plan.side)).slice(0, plan.confirm);
        const jobs: Job[] = [];
        for (const r of tries) {
          jobs.push({ id: jobId(r.turn, undefined, 'end'), turn: r.turn, horizon: 'end' });
          jobs.push({ id: jobId(r.turn, r.move, 'end'), turn: r.turn, move: r.move, horizon: 'end' });
        }
        const out = issue(jobs, true);
        if (out.length) return out;
        continue;
      }
      default:
        plan.stage = 'done';
        return [];
    }
  }
  return [];
}

// ---------- describing the change ----------
const unitName = (state: GameState | undefined, id?: string) => state?.units.find((u) => u.id === id)?.name ?? id ?? '';

export function describeMove(world: World, input: StudyInput, m: MoveSpec): { text: string; short: string } {
  const snap = input.turns.find((t) => t.turn === m.turn)?.game;
  const when = dateOf(world, m.turn);
  switch (m.kind) {
    case 'plan': {
      const list = world.scenario.plans?.[m.side] ?? [];
      const p = list.find((x) => x.id === m.planId), was = list.find((x) => x.id === input.final.plans?.[m.side]);
      return { text: `Before the battle: pick the plan "${p?.name ?? m.planId}"${was ? ` instead of "${was.name}"` : ''}.`, short: `Pick "${p?.name ?? m.planId}"` };
    }
    case 'card': {
      const c = cardDef(world, m.cardId!);
      const o = c?.options[m.option ?? 0];
      return { text: `${when}: on the "${c?.title ?? m.cardId}" card, choose "${o?.label ?? ''}".`, short: `"${o?.label ?? 'The other choice'}" on turn ${m.turn}` };
    }
    case 'order': {
      const ini = world.rules.initiatives.find((i) => i.id === m.orderId);
      const name = ini?.name ?? m.orderId ?? 'Order';
      const on = m.targetId ? ` on ${unitName(snap, m.targetId)}${whereWords(world, m.hex!)}` : m.unitIds?.length ? ` for ${unitName(snap, m.unitIds[0])}${whereWords(world, m.hex!)}` : m.hex ? whereWords(world, m.hex) : '';
      return { text: `${when}: ${name}${on}.`, short: `${name} on turn ${m.turn}` };
    }
    case 'prepare':
      return { text: `${when}: ${unitName(snap, m.unitIds?.[0])} prepares an attack on ${unitName(snap, m.targetId)}${whereWords(world, m.hex!)}, to strike the turn after.`, short: `Prepare on turn ${m.turn}` };
    case 'reserve':
      return { text: `${when}: hold ${unitName(snap, m.unitIds?.[0])} back as a hidden reserve${whereWords(world, m.hex!)}.`, short: `Reserve on turn ${m.turn}` };
    case 'standFast':
      return { text: `${when}: ${unitName(snap, m.unitIds?.[0])} stands fast${whereWords(world, m.hex!)}.`, short: `Stand fast on turn ${m.turn}` };
    case 'move': {
      const p = placeAt(world, m.hex!);
      const owner = p && snap ? snap.owners[hexKey(p.hex!)] : undefined;
      const verb = p && owner && owner !== m.side ? `takes ${p.name}` : p ? `moves into ${p.name}` : `moves${whereWords(world, m.hex!)}`;
      return { text: `${when}: ${unitName(snap, m.unitIds?.[0])} ${verb} first thing.`, short: p && owner && owner !== m.side ? `Take ${p.name} on turn ${m.turn}` : `Move on turn ${m.turn}` };
    }
  }
}

function whyText(side: Side, places: PlaceDiff[], w: JobResult, wo: JobResult): string {
  const won = places.filter((p) => p.with === side).map((p) => p.name);
  const lost = places.filter((p) => p.with !== side).map((p) => p.name);
  const list = (xs: string[]) => (xs.length <= 2 ? xs.join(' and ') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
  const foe = enemyOf(side);
  // The two things that mattered most, in this order (the screens keep the line short).
  const parts: string[] = [];
  if (won.length) parts.push(`you hold ${list(won.slice(0, 3))}`);
  const pockets = w.pocketed[foe] - wo.pocketed[foe];
  if (pockets > 0) parts.push(`${pockets} enemy unit${pockets === 1 ? ' is' : 's are'} trapped`);
  if (w.bonus[side] > wo.bonus[side]) parts.push('you meet your plan\'s objective');
  if (w.bonus[foe] < wo.bonus[foe]) parts.push('the enemy misses its objective');
  const mine = wo.stepsLost[side] - w.stepsLost[side], theirs = w.stepsLost[foe] - wo.stepsLost[foe];
  if (mine > 0) parts.push(`you lose ${mine} fewer step${mine === 1 ? '' : 's'}`);
  if (theirs > 0) parts.push(`the enemy loses ${theirs} more step${theirs === 1 ? '' : 's'}`);
  if (!parts.length && lost.length) parts.push(`you give up ${list(lost.slice(0, 2))} but come out ahead`);
  parts.splice(2);
  const pts = (w.outcome.score - wo.outcome.score) * sign(side);
  const head = parts.length ? `With it, ${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0]}.`
    : `With it, you finish ${pts} point${pts === 1 ? '' : 's'} better.`;
  const fmt = (o: Outcome) => `${o.grade.toLowerCase().replace(/german|allied/, (x) => x[0].toUpperCase() + x.slice(1))} (${o.score >= 0 ? '+' : ''}${o.score})`;
  return `${head} Played on from there: ${fmt(w.outcome)} instead of ${fmt(wo.outcome)}.`;
}

function lineOf(r: JobResult): Line {
  return { from: r.turn, start: r.start!, steps: r.steps ?? [], result: r.outcome };
}

// Picks the answer from all the replays.
export function pickWinningMove(world: World, input: StudyInput, plan: StudyPlan, results: JobResult[], ms = 0): WinningMove {
  const side = plan.side;
  const studied = { turns: [...new Set(results.map((r) => r.turn))].sort((a, b) => a - b), tries: results.length, ms };
  const base = { side, actual: plan.actual, reserves: hiddenReserves(world, input), studied, turning: plan.turning, places: [] as PlaceDiff[], steps: { with: { german: 0, allied: 0 }, without: { german: 0, allied: 0 } } };
  let best = plan.accepted ? results.find((r) => r.id === plan.accepted) : undefined;
  let verdict: Verdict = 'none';
  let robust: boolean | undefined = best ? true : undefined;
  if (!best) {
    // A change that turned the result but did not hold up in the checks (or was never checked) still counts, flagged.
    best = results.filter((r) => turnsIt(results, r, plan)).sort(byStrength(results, side))[0];
    if (best) robust = plan.rejected.includes(best.id) ? false : undefined;
  }
  if (best) verdict = best.outcome.rank >= 3 ? 'win' : 'better';
  else {
    // Closer: the same grade as the real result, from a turn where the line without the change did no better than
    // the player, and a clearly better score.
    best = results.filter((r) => {
      const c = controlOf(results, r.turn, 'end');
      return r.move && r.ok && r.horizon === 'end' && r.variant === 0 && c?.ok && c.outcome.rank <= plan.actual.rank && r.outcome.rank >= c.outcome.rank && gainOf(results, r, side) >= 3;
    }).sort(byStrength(results, side))[0];
    if (best) verdict = 'closer';
  }
  if (!best) {
    const won = plan.actual.rank >= 4;
    return { ...base, verdict: 'none', text: won ? 'A decisive win: nothing to better.' : 'No single change on one turn would have changed this result.', short: won ? 'Nothing to better' : 'No single move would have changed it', why: '' };
  }
  const ctl = controlOf(results, best.turn, 'end')!;
  const w = lineOf(best), wo = lineOf(ctl);
  const endOwners = (l: Line) => (l.steps.length ? l.steps[l.steps.length - 1] : l.start).owners;
  const ow = endOwners(w), oo = endOwners(wo);
  const places: PlaceDiff[] = world.scenario.places.filter((p) => ow[p.name] && oo[p.name] && ow[p.name] !== oo[p.name])
    .sort((a, b) => b.vp - a.vp).map((p) => ({ name: p.name, hex: [...p.hex!] as Hex, with: ow[p.name], without: oo[p.name] }));
  const steps = { with: { ...best.stepsLost }, without: { ...ctl.stepsLost } };
  const d = describeMove(world, input, best.move!);
  return { ...base, verdict, move: best.move, text: d.text, short: d.short, why: whyText(side, places, best, ctl), without: wo, with: w, places, steps, ...(robust !== undefined ? { robust } : {}) };
}

// The whole study on this thread (tests, tools, a single worker). Deterministic: same input, same answer.
export function findWinningMove(world: World, input: StudyInput, opts: StudyOptions = {}, onProgress?: (done: number, estimate: number) => void): WinningMove {
  const t0 = Date.now();
  if (world.scenario.script || !input.final.gameOver) {
    const side = studySide(world, input);
    return { verdict: 'none', side, text: 'Only finished battles against the computer are studied.', short: '', why: '', actual: resultFor(world, input.final, side), places: [], steps: { with: { german: 0, allied: 0 }, without: { german: 0, allied: 0 } }, reserves: [], studied: { turns: [], tries: 0, ms: 0 } };
  }
  const plan = planStudy(world, input, opts);
  const results: JobResult[] = [];
  for (let wave = nextJobs(world, input, plan, results); wave.length; wave = nextJobs(world, input, plan, results)) {
    for (const j of wave) {
      results.push(runJob(world, input, j, opts));
      onProgress?.(results.length, plan.estimate);
    }
  }
  return pickWinningMove(world, input, plan, results, Date.now() - t0);
}
