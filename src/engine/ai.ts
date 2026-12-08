// The computer opponent. It plays a whole side's turn using the same rules and
// the same fog of war as a person: it only reacts to enemy units it can see.
// The approach is simple scoring: each order, move and attack is given a value and
// the best ones are taken. Personalities come from the weights in AI_STYLE.
import { type CombatOutcome, type CombatPreview, type StyleOpts, attackStrength, defenseStrength, eligibleAttackers, previewCombat as previewCombat0 } from './combat';
import { isKnown, knownRules, possibleReserves, reserveBlock, reserveRisk, reserveShiftOf, reservesOf, setReserve } from './reserves';
import { aiCardChoice, applyEffects, cardDef, placeHex, planOf, resolveCard } from './plans';
import { type CommanderKnobs, NEUTRAL_KNOBS, commanderOf, fireSignature, knobsOf, signatureFired } from './commanders';
import { type Operation, opActive, pushKnobs } from './ai-staff';
import { advanceAfterCombat, attack, controlAt, endTurn, moveUnit, nextPhase, pursueAfterCombat, pursuitHexes, score, scoringFor, visibleEnemies } from './game';
import { type Hex, distance, hexKey, neighbors } from './hex';
import { availableInitiatives, initiativeTargets, orderCost, playInitiative, pontoonEdges, riverEdgesOf } from './initiatives';
import { reachableHexes, unitMaxMoves } from './movement';
import { streamSeed } from './rng';
import { suppliedHexes } from './supply';
import type { CombatResult, GameState, Place, ScriptStep, ScriptTarget, Side, Unit } from './types';
import { canPrepare, canRegainStep, canStandFast, delayedAttacker, hasFirePlan, hasTrait, markPreparing, preparedBy, traitsKnown, tr, wears } from './tactics';
import { type World, enemyOf, hasEffect, liveUnits, placeAt, riverBetween, terrainAt, unbridgedRiver, unitAt } from './world';

export type Difficulty = 'easy' | 'normal' | 'hard';

interface Style {
  aggression: number; // how much it values getting next to enemies and objectives
  caution: number; // how much it fears standing next to strong enemies
  minSuccess: number; // chance of a good result (out of 6) needed before attacking
}

const AI_STYLE: Record<Side, Style> = {
  german: { aggression: 1.4, caution: 0.6, minSuccess: 3 },
  allied: { aggression: 0.7, caution: 1.2, minSuccess: 3 },
};

// firePlanAir: how much the computer values a Stuka strike that cancels a fire plan.
// probes/prepares: whether it probes, and how many Prepared attacks it marks a turn. exposedRelax: fewer good
// results (of 6) it needs against a cut-off, lone or disrupted target. massArms: on Hard it lines up tanks and
// infantry a turn ahead with Prepare, so the set-piece goes in with combined arms.
// careful: also weighs enemies two hexes away when it moves. bonusCp: extra command points each turn (staff work).
// rearMoves: how many units more than 3 hexes from the enemy it moves each phase (Easy is slow to bring up reserves).
// carefulOrders: spends command points where they pay most. Allied: air strikes only on enemies next to a city it
// holds, and a Counterattack only for an attack that is all but sure. German: Stuka and Schwerpunkt come before
// pontoons, which it buys with what is left.
// retakes: plans massed strikes to take back cities it lost since its last turn, and attacks units in its lost cities at
// easier odds (default yes); false: it leaves units in its lost cities alone (no orders, no strikes) unless an attack
// would hurt badly. strikes: at most this many strikes at over-extended spearheads a turn (default: as its
// commander's knobs say). strikeBar: added to the least result such a strike must reach (known results).
export interface Level { retakes?: boolean; strikes?: number; strikeBar?: number; decoys?: boolean; carefulOrders?: boolean; attackBonus: number; noise: number; ordersPerTurn: number; firePlanAir: number; probes: boolean; prepares: number; exposedRelax: number; massArms: boolean; careful: boolean; bonusCp: number; rearMoves: number }
export const DIFFICULTY: Record<Difficulty, Level> = {
  easy: { attackBonus: 1, noise: 7, ordersPerTurn: 1, firePlanAir: 0, probes: false, prepares: 0, exposedRelax: 1, massArms: false, careful: false, bonusCp: 0, rearMoves: 4 },
  normal: { attackBonus: 0, noise: 2, ordersPerTurn: 3, firePlanAir: 1.5, probes: true, prepares: 2, exposedRelax: 1, massArms: false, careful: false, bonusCp: 0, rearMoves: 99 },
  hard: { attackBonus: 0, noise: 0.5, ordersPerTurn: 6, firePlanAir: 2.5, probes: true, prepares: 3, exposedRelax: 2, massArms: true, careful: true, bonusCp: 1, rearMoves: 99, carefulOrders: true, decoys: true }, // a little noise so Hard isn't the same every reload
};
// Per side: a stronger Allied computer is a more selective one. Every Allied step lost scores for Germany, so on
// Hard the Allies spend no orders on speculative strikes or counterattacks (carefulOrders) and don't chase exposed
// panzers at poor odds; on Easy they throw in counterattacks and orders at poor odds. (AI-vs-AI sims: the extra
// command point and the looser odds against exposed units made the Allies weaker, not stronger.)
export const DIFFICULTY_SIDE: Partial<Record<Difficulty, Partial<Record<Side, Partial<Level>>>>> = {
  easy: { allied: { attackBonus: -1, ordersPerTurn: 3 } },
  hard: { allied: { exposedRelax: 1, bonusCp: 0 } },
};
// Against a person, not another computer (the game passes playerLevel(difficulty, side) to runAiTurn). Easy Allies
// forgive a newcomer: Rob, playing Germany on Easy, saw the Allies take Sedan back every time. Without this, Easy
// Allies mass three orders a turn on the city just lost and attack at poor odds, which loses them the AI-vs-AI games
// the sims (and the wider-war outcome tables) play, but beats a lone unit a new player leaves in Sedan.
export const VS_PLAYER: Partial<Record<Difficulty, Partial<Record<Side, Partial<Level>>>>> = {
  easy: { allied: { attackBonus: 1, ordersPerTurn: 1, retakes: false, strikes: 1, strikeBar: 1 } },
};
export function playerLevel(difficulty: Difficulty, side: Side): Partial<Level> | undefined {
  return VS_PLAYER[difficulty]?.[side];
}

// Tuning for the round 11 behaviour (several parts first tried in the AI lab, src/ai-lab).
export const AI_TUNING = {
  germanFocusBonus: 0.6, // value added to German attacks within 2 hexes of the plan's objective (Schwerpunkt)
  aimOddsRelax: 1, // fewer good results (of 6) the Germans need to attack the plan's objective itself
  advanceCheck: true, // weigh an advance after combat against the counterattack it would face
  advanceCaution: { german: 0.7, allied: 1.3 } as Record<Side, number>,
  axisWeight: 2.5, // how much harder the Allied reserves are pulled to places on the revealed German axis
  alliedDoubtTurns: 3, // turns GQG treats the Ardennes as a feint, before the counter-plan starts
  refitHoldBonus: 8, // how much a worn-out unit in supply prefers to stay put and refit
  driveFlankValue: 0.35, // how much German armour on the drive values touching enemy units that are not in its way
  driveRange: 5, // the drive is on while the objective is further than this
  crisisReach: 2, // commander play: a reserve unit can help at a crisis if it can get this close to it this phase
  reserveFollows: true, // commander play: the held reserve follows behind the fighting (the main effort's lead first), no attacks
  holdGoes: true, // commander play: a hold with a place goes there first, then holds (off: holds where it stands)
  pinPresses: true, // commander play: a pin still takes enemy cities on the way, all but the one it pins
  driveInExploit: false, // commander play: an operation's push (drive) also counts in the exploitation move after the fighting
  // (off since round 14: on all-out, XIX ran on past Sedan before the town was held, and the Allies took it back behind him)
  aimOrderBonus: 3, // value added to a German air strike (and half to a Schwerpunkt) on the defender of the plan's objective
  alliedHqBack: 6, // Allied headquarters' distance from the nearest German unit they can see (hidden panzers)
  hqDanger: 10, // value taken off a headquarters hex an enemy unit seen (or last seen) could reach and attack next move
  hqDangerMargin: 1, // extra hexes of reach allowed to enemy tanks for that (Blitz, a breakout)
  pursuitAdvance: 1, // value of advancing into a hex that opens a pursuit (known results, after a Broken result)
  pursuitGround: 0.3, // value of each pursuit hex taken on enemy-held ground
  pursuitMin: 0.2, // a pursuit hex must be worth at least this (the advance weighing: ground against counterattack)
  soakMinFlip: 0.5, // soak a possible reserve only when it would cost the main attack at least this much (result value)
  soakLossCost: 0.6,
  soakChanceFloor: 0.35, // the least chance of a hidden reserve the soak weighing assumes // how much a step the soaking unit may lose weighs against that
  // Value per Allied step a German tank move would cut off from supply (closing pockets). Off (0): the pocket search made
  // no Allied pockets in 144 campaign sims and cost over half the German turn (AI sims, PR 97). Kept for experiments.
  cutValue: 0,
  cutCap: 8, // at most this much
  cutTries: 40, // hexes tried for that each phase
  opMarch: 1, // commander play: hold, pin and fall back lose this much per hex they stand away from their place (past 1)
  opPull: 30, // commander play: how hard an operation's target place pulls its units (a 10-point city pulls 30)
  garrisonRange: 3, // round 13: our cities this close to enemy ground keep a garrison even with no enemy in sight...
  garrisonValue: 3, // ...worth this much per point of the city to the unit standing in it
  retakeRelax: 1, // round 13: fewer good results (of 6) needed to attack an enemy standing in one of our own lost cities
  retakeStrikes: true, // round 13: the Allies plan massed strikes (with orders) on enemies standing in cities they lost since their last turn
  retakeBar: 0.4, // round 13: when the enemy is winning on score, how much lower the least result such a strike must reach (0.4: a Retreat will do)
  noPeek: true, // round 13: the computer reasons only about enemy units it has seen or last saw (false: every enemy unit, as before; for measuring)
  decoys: 1, // Hard, known results: Allied decoys held still for each real reserve (at most 3)
  tankGuard: 0, // a rigid commander's tanks, early on: how strongly they are drawn to guard our own cities (1 = like everyone else)
  rigidAnyCityTurn: 3, // from this turn Gamelin's signature fires when any Allied city is threatened, axis known or not (2 = PR 77, 99 = PR 83)
  weakestBonus: 2, // how much a reserve prefers to back up our most threatened objective
  portsOnTheWay: true, // on the coast, the German drive takes the Channel ports on its way (round 12 AI)
  counterstroke: true,
  strikeDiceFaces: 4, // dice games: good results (of 6) a strike at a spearhead needs
  strikeKnownFaces: 3, // known results: the same, after allowing for a hidden German reserve // the Allies plan strikes on over-extended panzer spearheads (round 12 AI)
  reconMinChance: 0.4, // air reconnaissance only where it is at least this likely to find a hidden reserve
  reconTouchingWeight: 0.15, // how much a unit touching ours looks like a hidden reserve (one can't be set touching)
  hqAlone: 2, // value taken off a headquarters hex with no friendly combat unit within 2 hexes (never parked alone)
  hqFollow: 2, // how hard German headquarters keep within 3 hexes of the nearest panzers (they are mobile depots)
  hqOwnLine: 3, // round 13: value taken off a headquarters hex that supply reaches only through a headquarters (its own line is thin)
  hqBreakOut: 1.5, // round 13: a cut-off headquarters heads for the nearest hex its own line reaches, this much per hex
  pocketBreakOut: 1.5, // round 13: a cut-off German unit heads for the nearest supplied hex, this much per hex (it surrenders after 3 turns)
  driveGuard: 0.2, // how much German armour on the drive still cares about guarding cities already taken
  driveFlankAttack: 0.8, // value taken off an attack by armour on the drive on a unit not in its way (it can't exploit after)
  commandDelayAttackValue: 0.5, // Allied units without radio value moving into contact this much (attack would be rushed)
  commandDelayExtra: 2, // extra good results (of 6) a rushed Allied attack needs
  // Round 11b (balance report recs 5, 10 and the Rotterdam drop).
  digInRatio: 2, // Allied Dig in only when the enemy next to the unit has this many times its defence (or marked it)
  alliedAirBonus: 1, // extra value of an Allied air strike on an enemy touching our units (beats Dig in)
  railThreat: 4, // Rail reserves when an enemy is this close to one of our objectives
  rotterdamDrop: 12, // value of the German turn-1 paratroop drop beside Rotterdam
  withdraw: true, // German armour down to 1 step, cut off or next to 2+ enemies, pulls back to rest and refit
};

const RESULT_VALUE: Record<CombatResult, number> = { AL: -1.2, NE: 0, DR: 0.6, DL: 1, DLR: 1.5, DL2: 2, DB: 2.4 };

// at: the log lines written this turn when the move or attack was made (its own lines, if any, come just before it);
// n: its place among the turn's moves and attacks together, from 0. The film plays them in n order.
export interface AiMove { unitId: string; from: Hex; to: Hex; at?: number; n?: number }
// attacks: every attack and probe the computer made this turn (inFocus: helped by its own Counterattack or Schwerpunkt).
// rushed: a Hasty attack with command delay (an Allied unit without radio moved first).
export interface AiAttack { defender: string; attackers: string[]; style: 'hasty' | 'prepared' | 'probe'; inFocus: boolean; rushed: boolean; at?: number; n?: number }
export interface AiReport { moves: AiMove[]; logFrom: number; attacks: AiAttack[] }
function recMove(report: AiReport, state: GameState, m: AiMove): void {
  report.moves.push({ ...m, at: state.log.length - report.logFrom, n: report.moves.length + report.attacks.length });
}
function recAttack(report: AiReport, state: GameState, a: AiAttack): void {
  report.attacks.push({ ...a, at: state.log.length - report.logFrom, n: report.moves.length + report.attacks.length });
}
// For sims and tests only (no effect on play): each attack the computer makes, with what it knew beforehand.
// exposedTank: the defender was an enemy tank or motorised unit that was cut off, alone or disrupted.
// purpose: 'main' (the best attack on offer), 'soak' (a cheap attack to draw out a hidden reserve first), 'focus'
// (the attack a Counterattack or Schwerpunkt was bought for), 'probe'.
export interface AiAttackEvent { side: Side; turn: number; defender: string; attackers: string[]; exposedTank: boolean; purpose: 'main' | 'soak' | 'focus' | 'probe' }
export const aiObservers: ((e: AiAttackEvent) => void)[] = [];
function observe(world: World, state: GameState, defender: Unit, attackers: Unit[], purpose: AiAttackEvent['purpose']): void {
  if (!aiObservers.length) return;
  const t = world.rules.unitTypes[defender.type];
  const exposedTank = !!t.exploits && t.attackPerStep > 0 && (!defender.inSupply || isExposed(world, state, defender) || state.effects.some((x) => x.kind === 'disrupt' && x.unitId === defender.id));
  const e: AiAttackEvent = { side: state.side, turn: state.turn, defender: defender.id, attackers: attackers.map((a) => a.id), exposedTank, purpose };
  for (const f of aiObservers) f(e);
}

// What a Counterattack or Schwerpunkt was bought for: the units that will make the attack hold still for it.
interface FocusPlan { hex: Hex; attackers: string[]; victims: string[] }

// Round 11d: the knobs of the commander whose turn the computer is playing (neutral outside runAiTurn).
let K: CommanderKnobs = NEUTRAL_KNOBS;

// Commander play (ai-staff.ts): the operations the staff is running this turn, by unit. Outside a staff turn there are
// none and every unit plays as the computer always has.
// The side's reserve is held back (no moves, no attacks) until the commander throws it in at a crisis: at most one pause
// a turn, during the side's own turn, and only when a reserve unit could reach the trouble in time.
export type CrisisMode = 'ask' | 'carryOn' | 'commit';
// kind river: an operation's lead is stopped by a river with no bridge (at the end of the moves; a committed reserve
// moves at once). kind reserve: a hidden enemy reserve sprang on an attack (a committed reserve's mobile units move in
// the exploitation). at/n: where in the turn it came (AiMove.at/n), so the film stops there.
export interface StaffCrisis { turn: number; kind: 'river' | 'reserve'; opId: string; hex: Hex; unitId: string; attackers: string[]; reserve: { id: string; hex: Hex }[]; text: string; at: number; n: number }
interface StaffCtx { byUnit: Map<string, Operation>; hold: Operation; reserve: Set<string>; mode: CrisisMode; moves: Map<string, number>; fired?: StaffCrisis; stopped: boolean }
let OPS: StaffCtx | undefined;
export function withOps<T>(ops: Operation[] | undefined, f: () => T, staff: { reserve?: string[]; crisis?: CrisisMode } = {}): { value: T; crisis?: StaffCrisis; stopped: boolean } {
  const outer = OPS;
  const reserve = new Set(staff.reserve ?? []);
  OPS = ops && {
    byUnit: new Map(ops.flatMap((o) => o.unitIds.filter((id) => !reserve.has(id)).map((id) => [id, o] as const))),
    hold: { id: 'hold', side: ops[0]?.side ?? 'german', job: 'hold', target: 'auto', unitIds: [], push: 'careful' },
    reserve, mode: staff.crisis ?? 'carryOn', moves: new Map(), stopped: false,
  };
  const ctx = OPS;
  try {
    const value = f();
    return { value, crisis: ctx?.fired, stopped: !!ctx?.stopped };
  } finally {
    OPS = outer;
  }
}
// Attackers the side may use: all of them, less the commander's reserve while it is held back.
function eligible(world: World, state: GameState, e: Unit): Unit[] {
  const all = eligibleAttackers(world, state, e);
  return OPS?.reserve.size ? all.filter((a) => !OPS!.reserve.has(a.id)) : all;
}
// Move phase: the reserve stands still (its moves are kept, for a commitment at the end of the moves).
function holdStaffReserve(state: GameState): void {
  if (!OPS) return;
  for (const id of OPS.reserve) {
    const u = state.units.find((x) => x.id === id && x.onMap);
    if (!u) continue;
    OPS.moves.set(id, u.movesLeft);
    u.movesLeft = 0;
  }
}
// After the moves: the reserve follows the fighting (screens' first playable: a reserve left where it started was soon
// out of reach of every crisis, so the pause never came up). It goes behind the main effort's lead while that is still
// in contact, else behind the lead of the operation with the most enemies around it. Far off, it uses its whole move to
// catch up; close by, at most half, keeping the rest for a commitment. It never steps next to a known enemy, stays
// where the side's supply reaches, and makes no attacks.
function followReserve(world: World, state: GameState, report: AiReport): void {
  if (!OPS || !OPS.reserve.size || !AI_TUNING.reserveFollows) return;
  const side = state.side;
  const res = [...OPS.reserve].map((id) => state.units.find((x) => x.id === id && x.onMap && x.steps > 0)).filter((u): u is Unit => !!u);
  if (!res.length) return;
  const enemies = enemyPicture(world, state);
  const enemyPlaces = world.scenario.places.filter((p) => p.hex && p.vp > 0 && state.owners[hexKey(p.hex)] !== side).map((p) => p.hex!);
  // Each attacking operation's lead (its unit nearest its place) and how hot it is there (known enemies within 2).
  type Spot = { lead: Unit; toGoal: (h: Hex) => number; v: number };
  let spot: Spot | undefined;
  for (const op of new Set(OPS.byUnit.values())) {
    if (!opActive(world, state, op) || (op.job !== 'breakthrough' && op.job !== 'take' && op.job !== 'pin')) continue;
    const tgt = opTarget(world, op);
    const goals = tgt ? [tgt] : enemyPlaces;
    if (!goals.length) continue;
    const toGoal = (h: Hex) => Math.min(...goals.map((g) => distance(h, g)));
    const units = op.unitIds.map((id) => state.units.find((u) => u.id === id)).filter((u): u is Unit => !!u && u.onMap && u.steps > 0 && !world.rules.unitTypes[u.type].hq && !OPS!.reserve.has(u.id));
    if (!units.length) continue;
    const lead = [...units].sort((x, y) => toGoal(x.hex) - toGoal(y.hex))[0];
    const heat = enemies.filter((e) => distance(e.hex, lead.hex) <= 2).length;
    if (!heat) continue; // nothing to fight there: no crisis will come up
    const far = Math.min(...res.map((u) => distance(u.hex, lead.hex)));
    const v = heat + (op.main ? 3 : 0) - far / 6;
    if (!spot || v > spot.v) spot = { lead, toGoal, v };
  }
  if (!spot) return;
  const { lead, toGoal } = spot;
  const supplied = suppliedHexes(world, state, side);
  const leadGap = toGoal(lead.hex);
  // Best spot: two or three hexes behind the lead, not ahead of it, clear of the enemy, in supply.
  const cost = (h: Hex) => {
    const near = Math.min(99, ...enemies.map((e) => distance(e.hex, h)));
    if (near <= 1) return Infinity;
    return Math.abs(distance(h, lead.hex) - 2.5) + Math.max(0, leadGap + 2 - toGoal(h)) * 0.5 + (near === 2 ? 1 : 0) + (supplied.has(hexKey(h)) ? 0 : 4);
  };
  for (const u of res) {
    const kept = OPS.moves.get(u.id) ?? 0;
    const budget = distance(u.hex, lead.hex) > unitMaxMoves(world, u, state) + 3 ? kept : Math.floor(kept / 2);
    if (budget <= 0) continue;
    u.movesLeft = budget;
    let best: { hex: Hex; c: number } = { hex: u.hex, c: cost(u.hex) - 0.5 }; // staying put wins ties
    for (const r of reachableHexes(world, state, u).values()) {
      if (unitAt(state, r.hex)) continue;
      const c = cost(r.hex);
      if (c < best.c) best = { hex: r.hex, c };
    }
    const from: Hex = [...u.hex] as Hex;
    if (hexKey(best.hex) !== hexKey(u.hex) && moveUnit(world, state, u.id, best.hex)) {
      recMove(report, state, { unitId: u.id, from, to: [...best.hex] as Hex });
      OPS.moves.set(u.id, kept - budget + u.movesLeft);
    }
    u.movesLeft = 0;
  }
}
// Reserve units that could reach a hex this phase (within crisisReach of it): all of them in the move phase, the mobile
// ones (with their full move) in the exploitation.
function reserveInReach(world: World, state: GameState, hex: Hex, exploit: boolean): Unit[] {
  if (!OPS) return [];
  const out: Unit[] = [];
  for (const id of OPS.reserve) {
    const u = state.units.find((x) => x.id === id && x.onMap && x.steps > 0);
    if (!u || (exploit && !world.rules.unitTypes[u.type].exploits)) continue;
    const keep = u.movesLeft;
    u.movesLeft = exploit ? unitMaxMoves(world, u, state) : OPS.moves.get(id) ?? 0;
    const reach = AI_TUNING.crisisReach;
    const near = distance(u.hex, hex) <= reach || [...reachableHexes(world, state, u).values()].some((r) => distance(r.hex, hex) <= reach);
    u.movesLeft = keep;
    if (near) out.push(u);
  }
  return out;
}
// A crisis came up: record it, then stop the turn (ask), go on (carryOn), or throw in the reserve units that can reach
// (commit). Returns true when the turn must stop here.
function staffCrisis(world: World, state: GameState, report: AiReport, c: Omit<StaffCrisis, 'reserve' | 'at' | 'n' | 'turn'>, exploit: boolean, after?: (units: Unit[]) => void): boolean {
  if (!OPS || OPS.fired || !OPS.reserve.size) return false;
  const units = reserveInReach(world, state, c.hex, exploit);
  if (!units.length) return false; // no reserve could get there: no pause with a dead choice
  OPS.fired = { ...c, turn: state.turn, reserve: units.map((u) => ({ id: u.id, hex: [...u.hex] as Hex })), at: state.log.length - report.logFrom, n: report.moves.length + report.attacks.length };
  if (OPS.mode === 'ask') { OPS.stopped = true; return true; }
  if (OPS.mode === 'commit') {
    const op = [...OPS.byUnit.values()].find((o) => o.id === c.opId) ?? OPS.hold;
    for (const u of units) { OPS.reserve.delete(u.id); OPS.byUnit.set(u.id, op); }
    STYLE_CACHE = undefined;
    after?.(units);
  }
  return false;
}
// End of the moves: an operation whose lead is stopped by a river with no bridge.
function crisisAfterMoves(world: World, state: GameState, report: AiReport, move: (only: (u: Unit) => boolean) => void): boolean {
  if (!OPS || OPS.fired || !OPS.reserve.size) return false;
  const seenOps = new Set<string>();
  for (const op of OPS.byUnit.values()) {
    if (seenOps.has(op.id)) continue;
    seenOps.add(op.id);
    if (op.job !== 'breakthrough' && op.job !== 'take' && op.job !== 'pin') continue;
    if (!opActive(world, state, op)) continue;
    const tgt = opTarget(world, op);
    if (!tgt || state.owners[hexKey(tgt)] === state.side) continue;
    const units = op.unitIds.map((id) => state.units.find((u) => u.id === id)).filter((u): u is Unit => !!u && u.onMap && u.steps > 0 && !world.rules.unitTypes[u.type].hq);
    if (!units.length) continue;
    const lead = [...units].sort((a, b) => distance(a.hex, tgt) - distance(b.hex, tgt))[0];
    const d = distance(lead.hex, tgt);
    const ahead = neighbors(lead.hex, world.cols, world.rows).filter((n) => distance(n, tgt) < d);
    // Stuck at the river: every way forward is a river with no bridge or an enemy unit, and at least one is the river.
    const wet = ahead.filter((n) => unbridgedRiver(world, state, lead.hex, n));
    if (!wet.length || !ahead.every((n) => wet.includes(n) || unitAt(state, n)?.side === enemyOf(state.side))) continue;
    const river = riverBetween(world, lead.hex, wet[0]) ?? 'river';
    return staffCrisis(world, state, report, { kind: 'river', opId: op.id, hex: [...lead.hex] as Hex, unitId: lead.id, attackers: [],
      text: `${lead.name} is stopped by the ${river}: there is no bridge.` }, false, (committed) => {
      for (const u of committed) u.movesLeft = OPS!.moves.get(u.id) ?? 0;
      const ids = new Set(committed.map((u) => u.id));
      move((u) => ids.has(u.id));
    });
  }
  return false;
}
// After an attack: a hidden enemy reserve sprang.
function crisisAfterAttack(world: World, state: GameState, report: AiReport, out: CombatOutcome, attackers: Unit[], defender: Unit): boolean {
  if (!OPS || OPS.fired || !OPS.reserve.size || !out.reserve?.joined || !out.reserve.hidden) return false;
  const op = attackers.map((a) => OPS!.byUnit.get(a.id)).find((o) => !!o) ?? OPS.hold;
  const where = placeAt(world, defender.hex);
  return staffCrisis(world, state, report, { kind: 'reserve', opId: op.id, hex: [...defender.hex] as Hex, unitId: defender.id, attackers: attackers.map((a) => a.id),
    text: `A hidden reserve, ${out.reserve.name ?? 'an enemy unit'}, joined the defence of ${defender.name}${where ? ` at ${where.name}` : ''}.` }, true);
}
// A unit's operation this turn: units in none, or in one not running yet (or any more), hold.
function opOf(world: World, state: GameState, u: Unit): Operation | undefined {
  if (!OPS) return undefined;
  const op = OPS.byUnit.get(u.id);
  return op && op.side === u.side && opActive(world, state, op) ? op : OPS.hold;
}
// The hex an operation aims at, unless the staff picks it ('auto').
function opTarget(world: World, op: Operation | undefined): Hex | undefined {
  if (!op || op.target === 'auto' || (op.job === 'hold' && !AI_TUNING.holdGoes)) return undefined;
  return typeof op.target === 'string' ? world.scenario.places.find((p) => p.name === op.target)?.hex : op.target;
}

// Commander play: the knobs one unit acts by: its side's commander (K), changed by its operation's push. (Formation
// traits will join here.) Side-wide choices (how many strikes, Prepared marks, GQG's doubt) still read K.
let STYLE_CACHE: { k: CommanderKnobs; ops: typeof OPS; by: Map<string, CommanderKnobs> } | undefined;
let WORLD: World | undefined, STATE: GameState | undefined;
// This turn's difficulty settings (set by playAiTurn).
let LV: Partial<Level> = {};
function styleOf(u: Unit): CommanderKnobs {
  if (!OPS || !WORLD || !STATE) return K;
  if (STYLE_CACHE?.k !== K || STYLE_CACHE.ops !== OPS) STYLE_CACHE = { k: K, ops: OPS, by: new Map() };
  let s = STYLE_CACHE.by.get(u.id);
  if (!s) { const op = opOf(WORLD, STATE, u); s = op ? pushKnobs(K, op) : K; STYLE_CACHE.by.set(u.id, s); }
  return s;
}
// The extra good results (of 6) a group's attack needs beyond the side's bar: its most careful member's push.
function pushShift(g: Unit[]): number {
  if (!OPS || !g.length) return 0;
  return Math.max(...g.map((a) => styleOf(a).oddsShift)) - K.oddsShift;
}

// Plays the side to move from its Orders phase to the end of its turn.
// level: changes to the difficulty's settings for this turn (the commander's staff plays Hard without its extra point).
export function runAiTurn(world: World, state: GameState, difficulty: Difficulty = 'normal', level?: Partial<Level>): AiReport {
  const steps = scriptFor(world, state);
  if (steps) return runScriptedTurn(world, state, steps);
  // Saved and put back, so a forecast or staff turn may run inside another computer turn.
  const outer = { K, WORLD, STATE, STYLE_CACHE, LINE, LV };
  K = knobsOf(world, state, state.side);
  WORLD = world; STATE = state; STYLE_CACHE = undefined; LINE = { from: lineSnapshot(world, state) };
  try {
    return playAiTurn(world, state, difficulty, level);
  } finally {
    ({ K, WORLD, STATE, STYLE_CACHE, LINE, LV } = outer);
  }
}

function playAiTurn(world: World, state: GameState, difficulty: Difficulty, level?: Partial<Level>): AiReport {
  const side = state.side;
  if (state.pendingCard && cardDef(world, state.pendingCard)?.side === state.side) resolveCard(world, state, aiCardChoice(world, state));
  const report: AiReport = { moves: [], logFrom: state.log.length, attacks: [] };
  const d = { ...DIFFICULTY[difficulty], ...DIFFICULTY_SIDE[difficulty]?.[side], ...level };
  LV = d;
  // The computer's own choices (noise) come from its side's 'ai' stream, one seed per turn (older saves: rngSeed).
  let rng = (state.seed === undefined ? state.rngSeed : streamSeed(state.seed, side, 'ai', state.turn)) ^ 0x5bd1e995;
  const rand = () => { rng = (Math.imul(rng ^ (rng >>> 15), 2246822507) + 0x9e3779b9) | 0; return ((rng >>> 0) % 10000) / 10000; };

  if (side === 'german') choosePlan(world, state);
  const minSuccess = AI_STYLE[side].minSuccess + d.attackBonus + K.oddsShift;
  let focusPlan: FocusPlan | undefined;
  let withdrawn: string[] = [];
  const strikes: Counterstroke[] = [];
  if (state.phase === 'command') {
    if (isKnown(state)) releaseReserves(world, state);
    if (d.bonusCp) state.commandPoints[side] = Math.min(world.rules.command.maxBanked + d.bonusCp, state.commandPoints[side] + d.bonusCp);
    setDefenceOrders(world, state, rand);
    signatureBeforeOrders(world, state);
    // Round 12 AI: the Allies strike at an over-extended panzer spearhead when the units in reach can break it.
    let used = 0;
    if (side === 'allied' && AI_TUNING.counterstroke) {
      for (let i = 0; i < Math.min(K.strikes, d.strikes ?? 99); i++) {
        const st = planCounterstroke(world, state, minSuccess - d.exposedRelax, strikes);
        if (!st) break;
        used += openCounterstroke(world, state, st);
        strikes.push(st);
      }
    }
    focusPlan = playOrders(world, state, d.ordersPerTurn - used, d.firePlanAir, minSuccess, !!d.carefulOrders);
    signatureAfterOrders(world, state, focusPlan);
    nextPhase(world, state);
  }
  if (state.phase === 'move') {
    // Units that prepared an attack last turn wait for it, as long as the target is still there and the odds
    // still justify it; otherwise the attack is called off and the unit is free to move.
    for (const u of liveUnits(state, side)) {
      if (!u.preparing) continue;
      const tgt = unitAt(state, u.preparing.hex);
      const ok = tgt?.side === enemyOf(side) && preparedBy(state, [u], tgt) && goodFaces(previewCombat(world, groupFor(world, state, tgt, u), tgt, state, { viewer: side, style: 'prepared' })) >= Math.min(minSuccess, 4);
      if (ok) u.movesLeft = 0; else delete u.preparing;
    }
    // The units a Counterattack or Schwerpunkt was bought for stay beside their target: the order is wasted otherwise.
    if (focusPlan) for (const id of focusPlan.attackers) { const u = state.units.find((x) => x.id === id); if (u) u.movesLeft = 0; }
    if (side === 'german' && AI_TUNING.withdraw) withdrawn = withdrawWorn(world, state, report);
    // Paratroopers hold the ground they landed on for the rest of the day (the drop beside Rotterdam stays there).
    const paraIds = world.rules.initiatives.filter((i) => i.effect === 'paratroopers').map((i) => `${side}-${i.id}-${state.turn}`);
    withdrawn.push(...liveUnits(state, side).filter((u) => paraIds.includes(u.id)).map((u) => u.id));
    for (const id of withdrawn) { const u = state.units.find((x) => x.id === id); if (u) u.movesLeft = 0; }
    for (const st of strikes) moveCounterstroke(world, state, report, st);
    // Known results: hide the reserves before moving, from units already standing behind the line.
    if (isKnown(state)) placeReserves(world, state, rand, true);
    // ... and hold a decoy or two still elsewhere, so the enemy can't tell which is the reserve.
    // (The defending Allies only: German infantry held back would starve the attack of the mass it needs.)
    if (isKnown(state) && d.decoys && side === 'allied') for (const id of chooseDecoys(world, state, rand)) { const u = state.units.find((x) => x.id === id); if (u) u.movesLeft = 0; }
    holdStaffReserve(state);
    moveAll(world, state, report, d.noise, rand, false, undefined, undefined, d.careful, d.rearMoves);
    followReserve(world, state, report);
    // Commander play: a river with no bridge in front of an operation (once a turn, if the reserve could help).
    if (crisisAfterMoves(world, state, report, (only) => moveAll(world, state, report, d.noise, rand, false, only, undefined, d.careful, d.rearMoves))) return report;
    nextPhase(world, state);
  }
  if (state.phase === 'combat') {
    fight(world, state, report, minSuccess, d.exposedRelax, focusPlan, strikes);
    if (OPS?.stopped) return report;
    if (d.probes) probeOnce(world, state, report);
    const prep = Math.max(0, d.prepares + K.prepares);
    if (prep) prepareAttacks(world, state, prep, minSuccess, d.massArms);
    nextPhase(world, state);
  }
  if (state.phase === 'exploit') {
    // Units pulled back to refit stay back, and so does the commander's reserve unless it was thrown in.
    for (const id of [...withdrawn, ...(OPS?.reserve ?? [])]) { const u = state.units.find((x) => x.id === id); if (u) u.movesLeft = 0; }
    moveAll(world, state, report, d.noise, rand, true, undefined, undefined, d.careful, d.rearMoves);
    if (isKnown(state)) placeReserves(world, state, rand);
    nextPhase(world, state); // ends the turn
  }
  return report;
}

// ---------- known results: hidden reserves ----------
// As its turn starts the computer lets go of reserves that no longer do their job: touching the enemy, far from any
// enemy, out of supply, or (tanks) with a cut-off or lone enemy close enough to pounce on. German reserves have no
// delay, so they are all freed and chosen again at the end of the turn.
function releaseReserves(world: World, state: GameState): void {
  const side = state.side;
  const enemies = enemyPicture(world, state); // what it has seen, not every enemy on the map (round 13)
  for (const u of reservesOf(state, side)) {
    const d = Math.min(99, ...enemies.map((e) => distance(e.hex, u.hex)));
    const prey = world.rules.unitTypes[u.type].armour && enemies.some((e) => distance(e.hex, u.hex) <= 3 && (!e.inSupply || exposedAsSeen(world, state, e, enemies)));
    // A rigid commander keeps his reserves where they stand in the first turns, unless the enemy is touching one
    // (or, for tanks, a panzer has run ahead within reach).
    if (state.turn < styleOf(u).holdReserves && d > 1 && u.inSupply && !prey) continue;
    if (side === 'german' || d <= 1 || d > 6 || !u.inSupply || prey) setReserve(world, state, u.id, false);
  }
}

// At the end of its turn: one reserve per headquarters in supply, from units that stood still. Each pick covers the
// most front-line friends (and held objectives) not already covered, strong units and tanks preferred, with some
// chance in it so a player can't read the placement off the map.
function placeReserves(world: World, state: GameState, rand: () => number, early = false): void {
  const side = state.side;
  const enemies = enemyPicture(world, state);
  const reach = knownRules(world).reserveReach[side];
  // The friends a reserve should back up: those an enemy is touching or could reach next turn.
  const front = liveUnits(state, side).filter((u) => !world.rules.unitTypes[u.type].hq && enemies.some((e) => distance(e.hex, u.hex) <= 2));
  const covered = new Set<string>();
  for (const u of reservesOf(state, side)) for (const f of front) if (distance(f.hex, u.hex) <= reach) covered.add(f.id);
  const weakest = weakestObjective(world, state, side);
  for (let guard = 0; guard < 8; guard++) {
    let best: { u: Unit; v: number } | undefined;
    for (const u of liveUnits(state, side)) {
      if (reserveBlock(world, state, u)) continue;
      // Before moving, German tanks are wanted for the drive and units on a prepared attack wait for it.
      const t = world.rules.unitTypes[u.type];
      if (early && (u.preparing || (side === 'german' && t.armour))) continue;
      const cover = front.filter((f) => f.id !== u.id && distance(f.hex, u.hex) <= reach && !covered.has(f.id));
      if (!cover.length) continue;
      const vp = world.scenario.places.filter((p) => p.vp > 0 && state.owners[hexKey(p.hex!)] === side && cover.some((f) => distance(f.hex, p.hex!) <= 0)).reduce((t, p) => t + p.vp, 0);
      // Round 12 AI: the reserve goes behind the weakest objective first (the most enemy strength against it per defender).
      const weak = weakest && (distance(u.hex, weakest) <= reach + 1) ? AI_TUNING.weakestBonus : 0;
      const v = cover.length + vp * 0.3 + weak + reserveShiftOf(world, u) * 0.5 + (t.exploits ? (side === 'german' ? -0.5 : 0.5) : 0) + rand() * 1.5;
      if (!best || v > best.v) best = { u, v };
    }
    if (!best || !setReserve(world, state, best.u.id, true)) return;
    for (const f of front) if (distance(f.hex, best.u.hex) <= reach) covered.add(f.id);
  }
}

// Round 12 AI: our objective (a scoring place we hold) under the heaviest threat: enemy attack strength within 3 hexes
// against our defence on it and next to it. Undefined when no objective is threatened.
function weakestObjective(world: World, state: GameState, side: Side): Hex | undefined {
  const enemies = enemyPicture(world, state);
  let best: { h: Hex; r: number } | undefined;
  for (const p of world.scenario.places) {
    if (p.vp <= 0 || state.owners[hexKey(p.hex!)] !== side) continue;
    const threat = enemies.filter((e) => distance(e.hex, p.hex!) <= 3).reduce((t, e) => t + attackStrength(world, e, state), 0);
    if (!threat) continue;
    const def = liveUnits(state, side).filter((u) => distance(u.hex, p.hex!) <= 1).reduce((t, u) => t + defenseStrength(world, u), 0);
    const r = (threat / Math.max(1, def)) * (1 + p.vp * 0.1);
    if (!best || r > best.r) best = { h: p.hex!, r };
  }
  return best?.h;
}

// Round 12 AI: decoys. Before moving, a few units in places a reserve would stand (behind the line, backing up friends
// in contact, not touching the enemy) hold still as if they were one, away from the real reserves, so the enemy's
// planner and air reconnaissance can't tell which is which. Returns their ids (they get no move this turn).
function chooseDecoys(world: World, state: GameState, rand: () => number): string[] {
  const side = state.side;
  const real = reservesOf(state, side);
  const n = Math.min(AI_TUNING.decoys * real.length, 3);
  if (!n) return [];
  const enemies = enemyPicture(world, state);
  const reach = knownRules(world).reserveReach[side];
  const front = liveUnits(state, side).filter((u) => !world.rules.unitTypes[u.type].hq && enemies.some((e) => distance(e.hex, u.hex) <= 2));
  const picks: string[] = [];
  const cands = liveUnits(state, side).filter((u) => {
    const t = world.rules.unitTypes[u.type];
    if (t.hq || t.movement <= 0 || t.attackPerStep <= 0 || u.garrison || u.reserveSet !== undefined || u.preparing || !u.inSupply || u.movesLeft <= 0) return false;
    if (enemies.some((e) => distance(e.hex, u.hex) <= 1)) return false;
    return front.some((f) => f.id !== u.id && distance(f.hex, u.hex) <= reach) && real.every((r) => distance(r.hex, u.hex) >= 3);
  }).map((u) => ({ u, v: front.filter((f) => distance(f.hex, u.hex) <= reach).length + rand() * 2 })).sort((a, b) => b.v - a.v);
  for (const c of cands) {
    if (picks.length >= n) break;
    // Spread out: decoys at least 3 hexes apart, so one flight can't clear them all.
    if (picks.some((id) => distance(state.units.find((x) => x.id === id)!.hex, c.u.hex) < 3)) continue;
    picks.push(c.u.id);
  }
  return picks;
}

// ---------- round 11d: commanders' signature moves ----------
// The Allied counter-plan: the German plan is known and GQG's doubt has passed (a commander's doubt knob moves it).
const counterPlanOn = (state: GameState) => !!state.planRevealed?.german && state.turn > AI_TUNING.alliedDoubtTurns + K.doubt;

// Who holds a named place (a scoring place, or a map city by its hex's control).
function holds(world: World, state: GameState, side: Side, name: string): boolean {
  const p = world.scenario.places.find((x) => x.name === name);
  if (p?.hex) return state.owners[hexKey(p.hex)] === side;
  const h = placeHex(world, name);
  return !!h && controlAt(world, state, h) === side;
}

// At the start of the computer's orders: does its commander's signature move fire this turn? Once per game.
function signatureBeforeOrders(world: World, state: GameState): void {
  const side = state.side;
  const c = commanderOf(world, state, side);
  if (!c || signatureFired(state, side)) return;
  if (c.style === 'bold' && side === 'german') {
    // Guderian, 15-17 May: across the Meuse, he drives on past his orders. German tanks and motorised units get
    // +1 movement this turn.
    if (state.turn >= 2 && state.turn <= 8 && ['Sedan', 'Charleville', 'Dinant'].some((n) => holds(world, state, 'german', n))) {
      applyEffects(world, state, side, [{ kind: 'moveBonus', filter: { side: 'german', mech: true }, amount: 1, turns: 1 }], c.signature.name);
      fireSignature(world, state, side, 'German tanks and motorised units get +1 movement this turn.');
    }
  } else if (c.style === 'counterpuncher' && side === 'allied') {
    // A panzer unit has run ahead (cut off or alone) within two hexes of our armour: Counterattack is free this turn.
    const tanks = liveUnits(state, side).filter((u) => world.rules.unitTypes[u.type].exploits && world.rules.unitTypes[u.type].attackPerStep > 0 && u.steps >= 2);
    const known = enemyPicture(world, state);
    const target = seenEnemyUnits(world, state).find((e) => world.rules.unitTypes[e.type].exploits && world.rules.unitTypes[e.type].attackPerStep > 0
      && (!e.inSupply || exposedAsSeen(world, state, e, known)) && tanks.some((t) => distance(t.hex, e.hex) <= 2));
    if (target && world.rules.initiatives.some((i) => i.id === 'counter') && !world.scenario.disabledInitiatives?.includes('counter')) {
      applyEffects(world, state, side, [{ kind: 'freeOrder', id: 'counter', turns: 1 }], c.signature.name);
      fireSignature(world, state, side, `${target.name} has run ahead: Counterattack is free this turn.`);
    }
  } else if (c.style === 'rigid' && side === 'allied') {
    // Gamelin, 17 May ("conquer or die"): once the breach is plain, every unit touching the enemy stands fast and
    // Rail reserves is free this turn. Fires when the counter-plan starts; from turn 2 when the German plan is known and
    // a German unit is within 2 hexes of an Allied city on its axis; and from turn 3 (16-18 May in the campaign) when a
    // German unit nears any Allied city. (A trigger on any city from turn 2 sent the quick battle's reserves by rail onto
    // Montcornet on 15 May, two days before the order and long before the French saw the axis.)
    const enemies = liveUnits(state, 'german');
    const gp = state.planRevealed?.german ? planOf(world, state, 'german') : undefined;
    const axis = new Set([...(gp?.aiTargets ?? []), ...((gp?.objective as { hold?: string[] } | undefined)?.hold ?? [])]);
    const threatened = (p: Place) => p.vp > 0 && state.owners[hexKey(p.hex!)] === 'allied' && enemies.some((e) => distance(e.hex, p.hex!) <= 2);
    const breach = counterPlanOn(state)
      || (state.turn >= 2 && world.scenario.places.some((p) => axis.has(p.name) && threatened(p)))
      || (state.turn >= AI_TUNING.rigidAnyCityTurn && world.scenario.places.some(threatened));
    if (breach) {
      let held = 0;
      for (const u of liveUnits(state, side)) {
        if (world.rules.unitTypes[u.type].hq || !canStandFast(u) || !enemies.some((e) => distance(e.hex, u.hex) === 1)) continue;
        u.defenceOrder = 'standFast';
        held++;
      }
      const rail = world.rules.initiatives.some((i) => i.id === 'rail') && !world.scenario.disabledInitiatives?.includes('rail');
      if (rail) applyEffects(world, state, side, [{ kind: 'freeOrder', id: 'rail', turns: 1 }], c.signature.name);
      fireSignature(world, state, side, `${held} unit${held === 1 ? '' : 's'} in the line ${held === 1 ? 'is' : 'are'} ordered to stand fast${rail ? ', and Rail reserves is free this turn' : ''}.`);
    }
  }
}

// After the orders: Rundstedt's signature. The first Schwerpunkt bought for an attack by three or more units counts
// double: the massed attack goes in with everything behind it (+1 more odds step this turn).
function signatureAfterOrders(world: World, state: GameState, focusPlan: FocusPlan | undefined): void {
  const side = state.side;
  const c = commanderOf(world, state, side);
  if (!c || signatureFired(state, side) || c.style !== 'methodical' || side !== 'german' || !focusPlan) return;
  if (new Set(focusPlan.attackers).size < 3) return;
  applyEffects(world, state, side, [{ kind: 'focusBonus', side, shift: 1, turns: 1 }], c.signature.name);
  fireSignature(world, state, side, 'The Schwerpunkt counts double this turn: its attacks get odds one more step better.');
}

// ---------- guided battles: the computer's turn as written ----------
// The script's steps for this turn, when the computer plays the side to move (script.side, or the side the computer
// plays in this game). Undefined: no script, so the computer thinks for itself.
export function scriptFor(world: World, state: GameState): ScriptStep[] | undefined {
  const script = world.scenario.script;
  const steps = script?.ai?.[String(state.turn)];
  if (!steps || state.gameOver) return undefined;
  const side = (script as { side?: Side }).side ?? state.ai?.side;
  return side === state.side ? steps : undefined;
}

// Plays the steps in order through the normal rules: orders through the initiative path (no sight or cost check;
// noLoss skips the random step loss), moves through moveUnit, attacks through attack() (a script.rolls entry may fix
// the die). Logged and reported exactly like the computer's own actions. A step that can't be done as written is
// skipped, never improvised; the turn then ends.
export function runScriptedTurn(world: World, state: GameState, steps: ScriptStep[]): AiReport {
  const side = state.side;
  if (state.pendingCard && cardDef(world, state.pendingCard)?.side === side) resolveCard(world, state, aiCardChoice(world, state));
  const report: AiReport = { moves: [], logFrom: state.log.length, attacks: [] };
  const placeHexOf = (name: string) => world.scenario.places.find((p) => p.name === name)?.hex ?? world.map?.cities.find((c) => c.name === name)?.hex as Hex | undefined;
  const enemyAt = (t: ScriptTarget | undefined): Unit | undefined => {
    if (!t) return undefined;
    const u = t.unit ? state.units.find((x) => x.id === t.unit && x.onMap) : t.place ? (placeHexOf(t.place) ? unitAt(state, placeHexOf(t.place)!) : undefined) : undefined;
    return u && u.side !== side ? u : undefined;
  };
  const toPhase = (want: 'move' | 'combat') => {
    const order = ['command', 'move', 'combat', 'exploit'];
    // Moves after the combat phase are made in the exploit phase.
    const goal = want === 'move' && order.indexOf(state.phase) >= 2 ? 'exploit' : want;
    while (state.side === side && !state.gameOver && order.indexOf(state.phase) < order.indexOf(goal)) nextPhase(world, state);
    return state.side === side && !state.gameOver && state.phase === goal;
  };
  for (const st of steps) {
    if (state.side !== side || state.gameOver) break;
    if (st.do === 'order') {
      if (state.phase !== 'command') continue;
      // A hex as written, or the hex of the unit named (or standing in the place named), or the place itself.
      let target: Hex | undefined;
      if (Array.isArray(st.target)) target = st.target as Hex;
      else if (st.target) {
        const t = st.target as ScriptTarget;
        const ph = t.place ? placeHexOf(t.place) : undefined;
        const u = t.unit ? state.units.find((x) => x.id === t.unit && x.onMap) : ph ? unitAt(state, ph) : undefined;
        target = u?.hex ?? ph;
      }
      playInitiative(world, state, st.id, target, { scripted: true, noLoss: st.noLoss });
    } else if (st.do === 'move') {
      if (!toPhase('move')) continue;
      const u = state.units.find((x) => x.id === st.unit && x.onMap && x.side === side);
      if (!u || u.movesLeft <= 0) continue;
      const reach = reachableHexes(world, state, u);
      let dest: Hex | undefined = reach.has(hexKey(st.to)) ? st.to : undefined;
      // Blocked: the nearest free hex beside the named place that the unit can reach.
      const near = st.near ? placeHexOf(st.near) : undefined;
      if (!dest && near) {
        dest = [...reach.values()].map((r) => r.hex).filter((h) => distance(h, near) === 1)
          .sort((a, b) => distance(a, st.to) - distance(b, st.to))[0];
      }
      if (!dest) continue;
      const from: Hex = [...u.hex] as Hex;
      if (moveUnit(world, state, u.id, dest)) recMove(report, state, { unitId: u.id, from, to: [...dest] as Hex });
    } else if (st.do === 'attack') {
      if (state.phase === 'exploit' || !toPhase('combat')) continue;
      const d = enemyAt(st.target);
      if (!d) continue;
      const ids = st.units.filter((id) => state.units.some((x) => x.id === id && x.onMap && x.side === side && !x.hasAttacked && distance(x.hex, d.hex) === 1));
      if (!ids.length) continue;
      const g = state.units.filter((x) => ids.includes(x.id));
      const rushed = !!delayedAttacker(world, g);
      const out = attack(world, state, ids, d.id, st.style);
      if (!out) continue;
      recAttack(report, state, { defender: d.id, attackers: ids, style: out.style ?? 'hasty', inFocus: false, rushed: rushed && out.style !== 'prepared' });
    }
  }
  while (state.side === side && !state.gameOver) nextPhase(world, state);
  return report;
}

// ---------- plan ----------
// The German computer commits to one main objective (a Schwerpunkt) and keeps it until it falls
// or four turns pass, instead of probing everywhere.
function choosePlan(world: World, state: GameState): void {
  const plan = state.aiPlan;
  const held = (name: string) => { const p = world.scenario.places.find((x) => x.name === name); return p && state.owners[hexKey(p.hex!)] === 'german'; };
  const armour = liveUnits(state, 'german').filter((u) => world.rules.unitTypes[u.type].armour && u.steps > 1);
  if (!armour.length) { state.aiPlan = undefined; return; }
  // How close the nearest two panzer units are to a place: progress means this number falls.
  const closeness = (h: Hex) => armour.map((u) => distance(u.hex, h)).sort((a, b) => a - b).slice(0, 2).reduce((s, d) => s + d, 0);
  const failed = plan?.failed ?? [];
  // A card's order (Wheel north: the Channel ports) overrides the plan while it lasts: its places, in order.
  if (aimOn(state)) {
    const next = state.aiAim!.places.find((n) => !held(n));
    if (next) {
      if (plan?.target !== next) {
        const p = world.scenario.places.find((x) => x.name === next)!;
        state.aiPlan = { target: next, since: state.turn, dist: closeness(p.hex!), failed: failed.slice(-3) };
      }
      return;
    }
  }
  if (plan && !held(plan.target)) {
    const p = world.scenario.places.find((x) => x.name === plan.target)!;
    const d = closeness(p.hex!);
    // German units already close to the target means it isn't stalled, whichever units they are.
    const close = liveUnits(state, 'german').some((u) => world.rules.unitTypes[u.type].movement > 0 && distance(u.hex, p.hex!) <= 2);
    const stalled = !close && state.turn - plan.since >= 2 && d >= (plan.dist ?? 99) - 1;
    if (!stalled && state.turn - plan.since < 5) return;
    if (stalled) failed.push(plan.target); // switch the point of main effort
  }
  const cx = armour.reduce((s, u) => s + u.hex[0], 0) / armour.length, cy = armour.reduce((s, u) => s + u.hex[1], 0) / armour.length;
  const centre: Hex = [Math.round(cx), Math.round(cy)];
  const forts = liveUnits(state, 'allied').filter((u) => world.rules.unitTypes[u.type].movement === 0);
  let best: { name: string; v: number } | null = null;
  // The opening plan says where the panzers aim first.
  const aim = planOf(world, state, 'german')?.aiTargets ?? [];
  const aimUntil = planOf(world, state, 'german')?.aiAimUntil ?? 6;
  for (const p of world.scenario.places) {
    if (state.owners[hexKey(p.hex!)] === 'german') continue;
    // Places near forts don't tempt the panzers, unless the opening plan aims there (Sedan sits by the Maginot Line's end).
    if (forts.some((f) => distance(f.hex, p.hex!) <= 3) && !(aim.includes(p.name) && state.turn <= aimUntil)) continue;
    const v = p.vp / (1 + distance(centre, p.hex!) / 5) * (failed.includes(p.name) ? 0.3 : 1) * (aim.includes(p.name) && state.turn <= aimUntil ? 3 : 1);
    if (!best || v > best.v) best = { name: p.name, v };
  }
  // The opening plan's targets are taken in order: Sedan first, then on to the sea.
  let next = state.turn <= aimUntil ? aim.find((n) => !held(n) && !failed.includes(n)) : undefined;
  // Round 12 AI: once on the coast, the drive takes the Channel ports on the way (Boulogne, Calais before Dunkirk):
  // an Allied port no further off than the target and at most 2 hexes off the straight road to it comes first.
  if (next && AI_TUNING.portsOnTheWay) {
    const t = world.scenario.places.find((x) => x.name === next)!;
    const lead = [...armour].sort((a, b) => distance(a.hex, t.hex!) - distance(b.hex, t.hex!))[0];
    const portPlaces = (world.scenario.sides.allied.supplyCities ?? []).map((n) => world.scenario.places.find((x) => x.name === n)?.hex).filter((h): h is Hex => !!h);
    const onCoast = armour.some((u) => portPlaces.some((h) => distance(u.hex, h) <= 4));
    if (onCoast) {
      const ports = (world.scenario.sides.allied.supplyCities ?? []).map((n) => world.scenario.places.find((x) => x.name === n)).filter((p): p is NonNullable<typeof p> => !!p?.hex && !held(p.name) && !failed.includes(p.name)
        && distance(lead.hex, p.hex!) < distance(lead.hex, t.hex!) && distance(lead.hex, p.hex!) + distance(p.hex!, t.hex!) <= distance(lead.hex, t.hex!) + 2);
      const way = ports.sort((a, b) => distance(lead.hex, a.hex!) - distance(lead.hex, b.hex!))[0];
      if (way) next = way.name;
    }
  }
  if (next) best = { name: next, v: 99 };
  const bp = best ? world.scenario.places.find((x) => x.name === best!.name) : undefined;
  state.aiPlan = best ? { target: best.name, since: state.turn, dist: closeness(bp!.hex!), failed: failed.slice(-3) } : undefined;
}

// A card's order to the German computer is in force (card effect aiAim).
const aimOn = (state: GameState) => !!state.aiAim && state.turn <= state.aiAim.until;

// A unit far from any friend, where it is easy to cut off.
export function isExposed(world: World, state: GameState, u: Unit): boolean {
  if (world.rules.unitTypes[u.type].movement === 0) return false;
  const friends = liveUnits(state, u.side).some((f) => f.id !== u.id && !world.rules.unitTypes[f.type].hq && distance(f.hex, u.hex) <= 2);
  if (friends) return false;
  const enemyHeld = state.control?.[u.hex[1] * world.cols + u.hex[0]] === (u.side === 'german' ? 'a' : 'g');
  return enemyHeld || liveUnits(state, enemyOf(u.side)).some((e) => distance(e.hex, u.hex) <= 2);
}
// One of this side's own cities (it started the battle holding it) that the enemy now holds.
// Easy against a person (Level.retakes false): the computer leaves the enemy alone in cities it has lost, unless an
// attack there would hurt badly (known results: loses two steps or breaks; dice: 5 good results of 6).
function spares(world: World, state: GameState, e: Unit): boolean {
  return LV.retakes === false && lostCity(world, state, state.side, e.hex);
}
function hurtsBadly(p: CombatPreview): boolean {
  return p.known ? RESULT_VALUE[p.known.result] >= RESULT_VALUE.DL2 : goodFaces(p) >= 5;
}
function lostCity(world: World, state: GameState, side: Side, hex: Hex): boolean {
  const p = placeAt(world, hex);
  return !!p && p.vp > 0 && p.owner === side && state.owners[hexKey(hex)] !== side;
}
// Lost since the start of our last turn: the enemy has had no time to dig in (the counterattack doctrine of 1940).
function freshLoss(world: World, state: GameState, side: Side, hex: Hex): boolean {
  // The side moving second in a turn last moved in the turn before; the first side's last turn began a turn earlier.
  return lostCity(world, state, side, hex) && (state.captured?.[hexKey(hex)] ?? -99) >= state.turn - (world.scenario.firstSide === side ? 1 : 0);
}
// Round 13 (no peeking): isExposed for an enemy unit as the side to move sees it: its friends are only those this side
// has seen (or last saw), so a spearhead with hidden support nearby looks as alone as it would to a player.
function exposedAsSeen(world: World, state: GameState, e: Unit, known: Unit[]): boolean {
  if (world.rules.unitTypes[e.type].movement === 0) return false;
  if (known.some((f) => f.id !== e.id && f.side === e.side && !world.rules.unitTypes[f.type].hq && distance(f.hex, e.hex) <= 2)) return false;
  const enemyHeld = state.control?.[e.hex[1] * world.cols + e.hex[0]] === (e.side === 'german' ? 'a' : 'g');
  return enemyHeld || liveUnits(state, enemyOf(e.side)).some((x) => distance(x.hex, e.hex) <= 2);
}

// ---------- orders ----------
function playOrders(world: World, state: GameState, limit: number, firePlanAir = 1.5, minSuccess = 3, careful = false): FocusPlan | undefined {
  const side = state.side;
  const seen = seenEnemyUnits(world, state);
  const mine = liveUnits(state, side);
  const marked = markedTargets(world, state, seen);
  // German Schwerpunkt: air strikes and the main-effort order go where the plan's objective is held.
  const aims = side === 'german' ? germanAims(world, state) : [];
  const aimBonus = (h: Hex) => (aims.some((a) => hexKey(a) === hexKey(h)) ? AI_TUNING.aimOrderBonus : aims.some((a) => distance(a, h) === 1) ? AI_TUNING.aimOrderBonus / 2 : 0);
  const adjacentPairs = mine.flatMap((m) => seen.filter((e) => distance(e.hex, m.hex) === 1).map((e) => ({ m, e })));
  let played = 0;
  let focusPlan: FocusPlan | undefined;
  const focusFor = new Map<string, FocusPlan>();
  for (let guard = 0; guard < 8 && played < limit; guard++) {
    const options = availableInitiatives(world, state).filter((o) => o.canPlay).map((o) => o.initiative);
    let best: { id: string; hex?: Hex; value: number } | null = null;
    const consider = (id: string, value: number, hex?: Hex) => { if (value > 0 && (!best || value > best.value)) best = { id, hex, value }; };
    for (const ini of options) {
      const targets = ini.target === 'none' ? [] : initiativeTargets(world, state, ini);
      switch (ini.effect) {
        case 'airStrike':
          // Hit the strongest enemy that is next to our units, preferring armour.
          for (const h of targets) {
            const e = unitAt(state, h)!;
            if (spares(world, state, e)) continue;
            if (careful && side === 'allied' && !world.scenario.places.some((p) => p.vp > 0 && state.owners[hexKey(p.hex!)] === side && distance(p.hex!, e.hex) <= 1)) continue;
            const near = adjacentPairs.filter((p) => p.e.id === e.id).length;
            // Round 10: German air strikes also cancel fire plans and shake Brittle reservists.
            const ger = side === 'german';
            const fp = ger && near && hasFirePlan(world, state, e) ? firePlanAir : 0;
            const panic = ger ? seen.filter((x) => distance(x.hex, e.hex) <= 1 && hasTrait(x, 'brittle') && traitsKnown(state, side, x)).length * 0.8 : 0;
            const alliedPref = side === 'allied' && near ? AI_TUNING.alliedAirBonus : 0;
            consider(ini.id, (near ? 3 : 1) + defenseStrength(world, e) / 4 + (world.rules.unitTypes[e.type].armour ? 1.5 : 0) + fp + panic + (near ? aimBonus(e.hex) : 0) + alliedPref, h);
          }
          break;
        case 'focus': {
          // Where the most of our units touch the enemy. Only bought for attacks that will go in: the odds are checked
          // with the order's shift and with the units the combat phase would really use (no worn-out or tired ones).
          if (focusPlan) break;
          // Supply is traced again when the turn moves on: a unit cut off now will attack at half strength.
          const supplied = suppliedHexes(world, state, side);
          for (const h of targets) {
            const victims = seen.filter((e) => distance(e.hex, h) <= 1 && !(world.rules.unitTypes[e.type].movement === 0 && e.inSupply) && !spares(world, state, e));
            const fx = { kind: 'focus' as const, owner: side, name: ini.name, hex: h };
            state.effects.push(fx);
            let best = 0;
            const plan: FocusPlan = { hex: h, attackers: [], victims: [] };
            for (const e of victims) {
              const g = eligible(world, state, e).filter((a) => !world.rules.unitTypes[a.type].hq && !needsRefit(world, a) && !tired(world, a) && !plan.attackers.includes(a.id) && supplied.has(hexKey(a.hex)));
              if (!g.length) continue;
              const good = goodFaces(previewCombat(world, g, e, state, { viewer: side }));
              const without = goodFaces(previewCombat(world, g, e, { ...state, effects: state.effects.filter((x) => x !== fx) }, { viewer: side }));
              // Worth it when the shift lifts an attack to what the combat phase accepts, and the attack isn't sure anyway.
              if (good >= minSuccess - 1 + (careful && side === 'allied' ? (lostCity(world, state, side, e.hex) ? 1 : 2) : 0) + pushShift(g) && without <= 5) {
                best += 1 + aimBonus(e.hex) / 2;
                plan.attackers.push(...g.map((a) => a.id));
                plan.victims.push(e.id);
              }
            }
            state.effects.splice(state.effects.indexOf(fx), 1);
            if (best) focusFor.set(hexKey(h), plan);
            consider(ini.id, best * 1.5, h);
          }
          break;
        }
        case 'forcedMarch': {
          const fast = mine.filter((u) => world.rules.unitTypes[u.type].exploits && !world.rules.unitTypes[u.type].hq).length;
          // Turn 1 is when Blitz matters most: the long drive through the Ardennes. A free one is always worth it.
          consider(ini.id, side === 'german' ? fast * 0.5 + (state.turn === 1 ? 2 : 0) + (orderCost(state, ini) === 0 ? 4 : 0) : 0);
          break;
        }
        case 'digIn':
          for (const h of targets) {
            const u = unitAt(state, h)!;
            if (hasEffect(state, 'digIn', u.id)) continue; // already dug in (a plan or card)
            const threat = seen.filter((e) => distance(e.hex, u.hex) === 1).reduce((s, e) => s + attackStrength(world, e, state), 0);
            const ratio = threat / Math.max(1, defenseStrength(world, u));
            // Forts have their own concrete: only dig in one that is in real danger.
            const fort = world.rules.unitTypes[u.type].movement === 0;
            if (fort && ratio < 1.5) continue;
            // A visible Prepared attack on a unit holding a city: dig in rather than give it up.
            const markedHere = marked.has(u.id) && placeAt(world, u.hex) ? 3 : 0;
            // Round 11b: dig in only when a strong attack is expected next turn (the enemy beside it has
            // twice its defence, or has visibly marked it); otherwise the points do more as air strikes.
            if (!markedHere && ratio < AI_TUNING.digInRatio) continue;
            consider(ini.id, threat ? 1 + ratio + (placeAt(world, u.hex) ? 1 : 0) + markedHere : 0, h);
          }
          break;
        case 'blowBridges':
          for (const h of targets) {
            const threatened = riverEdgesOf(world, state, h, 'bridged').length && seen.some((e) => distance(e.hex, h) <= 3 && world.rules.unitTypes[e.type].exploits);
            consider(ini.id, threatened ? 4 : 0, h);
          }
          break;
        case 'buildBridge': {
          // Force one crossing where the most tanks are held up by the river, toward the main objective.
          const planHex = side === 'german' && state.aiPlan ? world.scenario.places.find((p) => p.name === state.aiPlan!.target)?.hex : undefined;
          for (const h of targets) {
            const edges = pontoonEdges(world, state, h).length;
            const enemyAcross = seen.some((e) => distance(e.hex, h) <= 2) || controlAt(world, state, h) !== side
              || neighbors(h, world.cols, world.rows).some((n) => { const o = controlAt(world, state, n); return o && o !== side; });
            const tanks = mine.filter((m) => world.rules.unitTypes[m.type].exploits && !world.rules.unitTypes[m.type].hq && distance(m.hex, h) <= 2).length;
            const toward = planHex ? 2 / (1 + distance(h, planHex) / 4) : 0;
            consider(ini.id, (enemyAcross && tanks && edges ? 2.5 + tanks * 1.2 + toward : 0) * (careful ? 0.4 : 1), h);
          }
          break;
        }
        case 'fighterCover': {
          // Shield the place where most of our units are near the enemy, if the enemy has bombers.
          // Only worth it if enemy bombers have been active lately.
          const enemyAir = state.log.slice(-40).some((l) => l.side !== side && l.text.startsWith('Order: ') && /strike/i.test(l.text) && state.turn - l.turn <= 1);
          for (const h of targets) {
            const n = mine.filter((m) => distance(m.hex, h) <= 3 && seen.some((e) => distance(e.hex, m.hex) <= 2)).length;
            consider(ini.id, enemyAir && n >= 3 ? n * 0.4 : 0, h);
          }
          break;
        }
        case 'rail': {
          // Rush a reserve toward one of our objectives the enemy is closing on (round 11b: looser, so it gets used).
          const threatened = world.scenario.places.filter((p) => p.vp > 0 && state.owners[hexKey(p.hex!)] === side && seen.some((e) => distance(e.hex, p.hex!) <= AI_TUNING.railThreat));
          if (threatened.length) {
            const far = targets.map((h) => unitAt(state, h)!).filter((u) => world.rules.unitTypes[u.type].attackPerStep > 0 && !world.rules.unitTypes[u.type].hq
              && !seen.some((e) => distance(e.hex, u.hex) <= 3) && Math.min(...threatened.map((p) => distance(p.hex!, u.hex))) >= 6)
              .sort((a, b) => b.steps - a.steps);
            if (far.length) consider(ini.id, 3, far[0].hex);
          }
          break;
        }
        case 'paratroopers': {
          // Drop on an enemy-held objective or bridge city near the front.
          // 10 May 1940: the Fallschirmjäger land at Rotterdam's bridges on the first morning. They come down beside the
          // city, not in it: Rotterdam itself held out until 14 May (and its fall ends the Dutch war).
          const rdam = side === 'german' && state.turn === 1 ? world.scenario.places.find((p) => p.name === 'Rotterdam' && state.owners[hexKey(p.hex!)] !== side) : undefined;
          for (const h of targets) {
            const p = placeAt(world, h);
            if (rdam && distance(h, rdam.hex!) === 1) consider(ini.id, 2 + rdam.vp + AI_TUNING.rotterdamDrop + (riverBetween(world, h, rdam.hex!) ? 1 : 0), h);
            else if (p && state.owners[hexKey(p.hex!)] !== side) consider(ini.id, 2 + p.vp, h);
          }
          break;
        }
        case 'recon': {
          // Known results: fly over the sector most likely to hold a hidden reserve that would spoil an attack we want
          // this turn. Each unit that might be a reserve is weighed by how a reserve is really placed: behind the line,
          // not touching our units, backing up friends in contact. No flight unless one is likely to be found.
          const plan = reconPlan(world, state, adjacentPairs.map((p) => p.m));
          if (!plan) break;
          for (const h of targets) {
            const r = plan.chanceAt(h, ini.range ?? 3);
            if (r.any < AI_TUNING.reconMinChance || r.spoil <= 0) continue;
            consider(ini.id, 1.5 + r.spoil * 3 + r.any * 0.5 + aimBonus(h) * 0.5, h);
          }
          break;
        }
        case 'evacuate':
          for (const h of targets) {
            const danger = seen.filter((e) => distance(e.hex, h) <= 3).length;
            const stuck = mine.filter((m) => distance(m.hex, h) <= 1 && seen.some((e) => distance(e.hex, m.hex) <= 2)).length;
            consider(ini.id, danger >= 2 && stuck >= 1 && state.turn >= 5 ? 2 + stuck : 0, h);
          }
          break;
      }
    }
    if (!best) break;
    const pick = best as { id: string; hex?: Hex; value: number };
    const r = playInitiative(world, state, pick.id, pick.hex);
    if (!r.ok) break;
    played++;
    if (pick.hex && world.rules.initiatives.find((i) => i.id === pick.id)?.effect === 'focus') focusPlan = focusFor.get(hexKey(pick.hex));
  }
  return focusPlan;
}

// ---------- round 12 AI: air reconnaissance ----------
// The enemy's hidden reserves as the computer can judge them, for choosing where to fly. weight: how much each unit that
// might be a reserve looks like one (a reserve can't be set touching the enemy, and is put where it backs up the most
// friends in contact). spoilers: units that might be the reserve behind a defender of an attack we want this turn,
// where the reserve would turn a success into a worse result. chanceAt: the chance a flight over a hex finds a hidden
// reserve (any), and finds one of the spoilers (spoil).
interface ReconPlan { chanceAt: (h: Hex, range: number) => { any: number; spoil: number } }
function reconPlan(world: World, state: GameState, attackers: Unit[]): ReconPlan | undefined {
  const side = state.side, enemy = enemyOf(side);
  const hidden = reservesOf(state, enemy).filter((u) => !u.reserveSpotted).length;
  if (!hidden) return undefined;
  const reach = knownRules(world).reserveReach[enemy];
  const ours = liveUnits(state, side).filter((u) => !world.rules.unitTypes[u.type].hq);
  const theirs = liveUnits(state, enemy).filter((u) => !world.rules.unitTypes[u.type].hq);
  const maybe = possibleReserves(world, state, enemy).filter((u) => !u.reserveSpotted);
  const weight = new Map<string, number>();
  for (const u of maybe) {
    const touching = ours.some((m) => distance(m.hex, u.hex) === 1);
    const backs = theirs.filter((f) => f.id !== u.id && distance(f.hex, u.hex) <= reach && ours.some((m) => distance(m.hex, f.hex) <= 2)).length;
    let w = touching ? AI_TUNING.reconTouchingWeight : 1;
    w *= backs ? 1 + Math.min(backs, 4) * 0.5 : 0.25;
    w *= 1 + (reserveShiftOf(world, u) - 1) * 0.3;
    weight.set(u.id, w);
  }
  const total = [...weight.values()].reduce((a, b) => a + b, 0);
  if (!total) return undefined;
  const pOf = (id: string) => Math.min(0.95, (hidden * (weight.get(id) ?? 0)) / total);
  // The attacks we want: enemies next to our combat units now, attacked by everyone beside them.
  const spoilers = new Set<string>();
  const defenders = new Set(theirs.filter((e) => attackers.some((a) => distance(a.hex, e.hex) === 1)).map((e) => e.id));
  for (const id of defenders) {
    const e = state.units.find((x) => x.id === id)!;
    const g = eligible(world, state, e).filter((a) => !world.rules.unitTypes[a.type].hq);
    if (!g.length) continue;
    const clean = previewCombat0(world, g, e, state, { viewer: side });
    if (clean.known?.reserve !== 'maybe' || clean.known.result === 'AL' || clean.known.result === 'NE') continue;
    const risk = reserveRisk(world, state, e, side);
    const shift = Math.max(knownRules(world).reserveShift, ...risk.candidates.map((u) => reserveShiftOf(world, u)));
    const worst = previewCombat0(world, g, e, state, { viewer: side, assumeReserve: shift });
    if (RESULT_VALUE[worst.known!.result] >= RESULT_VALUE[clean.known.result]) continue;
    for (const u of risk.candidates) spoilers.add(u.id);
  }
  return {
    chanceAt(h, range) {
      let none = 1, noSpoil = 1;
      for (const u of maybe) {
        if (distance(u.hex, h) > range) continue;
        const p = pOf(u.id);
        none *= 1 - p;
        if (spoilers.has(u.id)) noSpoil *= 1 - p;
      }
      return { any: 1 - none, spoil: 1 - noSpoil };
    },
  };
}

// ---------- movement ----------
function seenEnemyUnits(world: World, state: GameState): Unit[] {
  const ids = visibleEnemies(world, state, state.side);
  return liveUnits(state, enemyOf(state.side)).filter((u) => ids.has(u.id));
}

// Enemies seen now plus where others were last seen in the past two turns.
// Used for planning moves; attacks still need a unit that is really there and visible.
// Round 13 (no peeking): the enemy units the side to move may reason about: those it has seen or last saw, at the
// strength it saw. With AI_TUNING.noPeek off (for measuring): every enemy unit, as before round 13.
function enemyPicture(world: World, state: GameState): Unit[] {
  return AI_TUNING.noPeek ? knownEnemyUnits(world, state, true) : liveUnits(state, enemyOf(state.side));
}
function knownEnemyUnits(world: World, state: GameState, remember: boolean): Unit[] {
  const seen = seenEnemyUnits(world, state);
  if (!remember) return seen;
  // steps: the strength last seen (the saved-game type has hex and turn; steps rides along, optional).
  const mem = (state.aiMemory ??= {}) as Record<string, { hex: Hex; turn: number; steps?: number }>;
  for (const e of seen) mem[e.id] = { hex: [...e.hex] as Hex, turn: state.turn, steps: e.steps };
  const ghosts: Unit[] = [];
  for (const [id, m] of Object.entries(mem)) {
    if (seen.some((e) => e.id === id)) continue;
    const real = state.units.find((u) => u.id === id);
    // One memory serves both computer sides (computer-vs-computer games): the other side's sightings are left alone.
    if (real && real.side === state.side) continue;
    if (!real || !real.onMap || state.turn - m.turn > 2) { delete mem[id]; continue; }
    // A sighting is dropped once our units are close enough to see that the hex is empty.
    if (liveUnits(state, state.side).some((u) => distance(u.hex, m.hex) <= 1) && !unitAt(state, m.hex)) { delete mem[id]; continue; }
    // A remembered unit keeps the strength it had when last seen (round 13: not its live strength).
    ghosts.push({ ...real, hex: m.hex, steps: AI_TUNING.noPeek ? m.steps ?? real.steps : real.steps });
  }
  return [...seen, ...ghosts];
}

// Hexes where an enemy combat unit seen now, or last seen in the past two turns, could stand beside one of ours after
// its next move: every hex next to a hex it can reach with a full move (the danger zone for headquarters).
function dangerZone(world: World, state: GameState, enemies: Unit[]): Set<string> {
  const out = new Set<string>();
  const view: GameState = { ...state, phase: 'move' };
  for (const e of enemies) {
    const t = world.rules.unitTypes[e.type];
    if (t.hq || t.attackPerStep <= 0 || t.movement <= 0) continue;
    const ghost: Unit = { ...e, movesLeft: unitMaxMoves(world, e, view) + (t.exploits ? AI_TUNING.hqDangerMargin : 0) };
    const reach = [...reachableHexes(world, view, ghost).values()].map((r) => r.hex);
    for (const h of [e.hex, ...reach]) {
      out.add(hexKey(h));
      for (const n of neighbors(h, world.cols, world.rows)) out.add(hexKey(n));
    }
  }
  return out;
}

// Round 12 AI: where German armour would cut Allied supply (the start of a pocket). Candidate hexes: those German tank
// and motorised units can reach this phase that lie on Allied-held ground with an Allied unit within 3 hexes, deepest
// behind the Allied line first (at most AI_TUNING.cutTries of them). For each, the Allied combat steps that would be out
// of supply if a German unit stood there (its zone blocks the roads). Hexes that cut nothing are left out.
function cutMap(world: World, state: GameState): Map<string, number> {
  const out = new Map<string, number>();
  const allies = (AI_TUNING.noPeek ? knownEnemyUnits(world, state, true) : liveUnits(state, 'allied')).filter((u) => { const t = world.rules.unitTypes[u.type]; return u.side === 'allied' && !t.hq && t.movement > 0 && t.attackPerStep > 0; });
  const base = suppliedHexes(world, state, 'allied');
  const inNow = allies.filter((u) => base.has(hexKey(u.hex)));
  if (!inNow.length) return out;
  const front = enemyGround(world, state);
  const cand = new Map<string, { hex: Hex; depth: number }>();
  for (const u of liveUnits(state, 'german')) {
    const t = world.rules.unitTypes[u.type];
    if (!t.exploits || t.hq || t.attackPerStep <= 0 || u.movesLeft <= 0) continue;
    for (const { hex } of reachableHexes(world, state, u).values()) {
      const k = hexKey(hex);
      if (cand.has(k) || controlAt(world, state, hex) !== 'allied' || !allies.some((a) => distance(a.hex, hex) <= 3)) continue;
      cand.set(k, { hex, depth: nearestHex(hex, front) });
    }
  }
  const tries = [...cand.values()].sort((a, b) => b.depth - a.depth).slice(0, AI_TUNING.cutTries);
  // Ghost German units on a group of hexes: the Allied units that group would cut off. Blocking more hexes can only
  // cut more, so a group that cuts nobody clears all its hexes with one supply trace, and only groups that cut
  // someone are split further (one trace per hex used to be most of the computer's campaign turn).
  const cutBy = (group: { hex: Hex }[]) => {
    const ghosts = group.map(({ hex }, i) => ({ ...inNow[0], id: `__cut${i}`, side: 'german' as Side, hex, steps: 1, onMap: true }));
    const sup = suppliedHexes(world, { ...state, units: [...state.units, ...ghosts] }, 'allied');
    return inNow.filter((u) => !sup.has(hexKey(u.hex)));
  };
  const split = (group: { hex: Hex }[]): void => {
    if (!group.length) return;
    const cut = cutBy(group);
    if (!cut.length) return;
    if (group.length === 1) { out.set(hexKey(group[0].hex), cut.reduce((t, u) => t + u.steps, 0)); return; }
    const mid = group.length >> 1;
    split(group.slice(0, mid));
    split(group.slice(mid));
  };
  split(tries);
  return out;
}

// For a person's side: bring up units that are far from the front line, the way a staff officer would.
// "Quiet" means more than quietRange hexes from any enemy-held ground; tanks and HQs are left to the player,
// as are units already moved this turn. Each one moves up to fill the line just behind the front, in supply,
// spreading out to cover gaps and keeping clear of enemy units.
export function quietUnits(world: World, state: GameState, quietRange = 2): Unit[] {
  const front = enemyGround(world, state);
  return liveUnits(state, state.side).filter((u) => {
    const t = world.rules.unitTypes[u.type];
    return u.movesLeft > 0 && !u.moved && !t.hq && !t.armour && !placeAt(world, u.hex) && nearestHex(u.hex, front) > quietRange;
  });
}

export function autoMoveQuiet(world: World, state: GameState, quietRange = 2, onlyIds?: Set<string>): AiMove[] {
  if (state.phase !== 'move' && state.phase !== 'exploit') return [];
  const front = enemyGround(world, state);
  const supplied = suppliedHexes(world, state, state.side);
  const seen = seenEnemyUnits(world, state);
  const moves: AiMove[] = [];
  const holds = (u: Unit) => {
    // Holding means holding: units already in the line, in a city, or dug in stay where they are.
    if (placeAt(world, u.hex) || hasEffect(state, 'digIn', u.id)) return true;
    return nearestHex(u.hex, front) <= 1 || seen.some((e) => distance(e.hex, u.hex) <= 1);
  };
  // With a chosen group ("hold the line"), every unit in it that can still move takes part, tanks included.
  const pool = onlyIds
    ? liveUnits(state, state.side).filter((u) => onlyIds.has(u.id) && u.movesLeft > 0 && !world.rules.unitTypes[u.type].hq && !holds(u))
    : quietUnits(world, state, quietRange).filter((u) => !holds(u));
  const units = pool.sort((a, b) => nearestHex(a.hex, front) - nearestHex(b.hex, front));
  const frontDist = new Map<string, number>();
  const fd = (h: Hex) => { const k = hexKey(h); if (!frontDist.has(k)) frontDist.set(k, nearestHex(h, front)); return frontDist.get(k)!; };
  // A river between a hex and the enemy is a moat; a river behind it is a trap. Holding never crosses one forward.
  const riverSides = (h: Hex) => {
    let ahead = false, behind = false;
    for (const n of neighbors(h, world.cols, world.rows)) {
      if (!riverBetween(world, h, n)) continue;
      if (fd(n) < fd(h)) ahead = true; else if (fd(n) > fd(h)) behind = true;
    }
    return { ahead, behind };
  };
  const score = (u: Unit, hex: Hex) => {
    const d = fd(hex);
    const crowd = liveUnits(state, state.side).filter((f) => f.id !== u.id && distance(f.hex, hex) <= 1).length;
    const r = riverSides(hex);
    return -Math.abs(d - (r.ahead || placeAt(world, hex) ? 1 : 2)) * 1.2 + terrainAt(world, hex).defenseShift * 0.2 + (r.ahead ? 0.6 : 0) + (placeAt(world, hex) ? 0.5 : 0) - crowd * 0.35;
  };
  for (const u of units) {
    let best = { hex: u.hex as Hex, v: score(u, u.hex) };
    const here = fd(u.hex);
    for (const { hex } of reachableHexes(world, state, u).values()) {
      if (!supplied.has(hexKey(hex))) continue;
      if (controlAt(world, state, hex) === enemyOf(state.side)) continue;
      if (fd(hex) < 1 || fd(hex) > here || seen.some((e) => distance(e.hex, hex) <= 1)) continue;
      const r = riverSides(hex);
      if (r.behind && !r.ahead) continue;
      // Unseen enemies may be anywhere on their own ground: keep a hex of space unless a river or a city covers it.
      if (fd(hex) < 2 && !r.ahead && !placeAt(world, hex)) continue;
      const v = score(u, hex);
      if (v > best.v + 0.01) best = { hex, v };
    }
    if (hexKey(best.hex) === hexKey(u.hex)) continue;
    const from: Hex = [...u.hex] as Hex;
    if (moveUnit(world, state, u.id, best.hex)) moves.push({ unitId: u.id, from, to: [...best.hex] as Hex });
  }
  return moves;
}

// Group orders: several units head for one hex together. Units nearest the goal pick first, so the leaders
// take the front spots and the rest form up behind; each prefers hexes in supply and shuns ones it can't attack from.
export function moveGroup(world: World, state: GameState, ids: string[], dest: Hex): AiMove[] {
  if (state.phase !== 'move' && state.phase !== 'exploit') return [];
  const supplied = suppliedHexes(world, state, state.side);
  const seen = seenEnemyUnits(world, state);
  // A unit holding a city stays unless it is the only unit ordered: group orders never empty a city by accident.
  const cityHolders = (u: Unit) => ids.length > 1 && !!placeAt(world, u.hex) && state.owners[hexKey(u.hex)] === state.side;
  const units = ids.map((id) => state.units.find((u) => u.id === id && u.onMap && u.side === state.side && u.movesLeft > 0)).filter((u): u is Unit => !!u && !cityHolders(u))
    .sort((a, b) => distance(a.hex, dest) - distance(b.hex, dest));
  const moves: AiMove[] = [];
  for (const u of units) {
    // Leaders don't walk into a crowd of enemies: each enemy next to a hex beyond the first costs extra.
    const cost = (h: Hex) => { const near = seen.filter((e) => distance(e.hex, h) <= 1).length;
      return distance(h, dest) + (supplied.has(hexKey(h)) ? 0 : 1.5) + terrainAt(world, h).defenseShift * -0.1 + Math.max(0, near - 1) * 1.5; };
    let best = { hex: u.hex as Hex, v: cost(u.hex) };
    for (const { hex } of reachableHexes(world, state, u).values()) {
      const v = cost(hex);
      if (v < best.v - 0.01) best = { hex, v };
    }
    if (hexKey(best.hex) === hexKey(u.hex)) continue;
    const from: Hex = [...u.hex] as Hex;
    if (moveUnit(world, state, u.id, best.hex)) moves.push({ unitId: u.id, from, to: [...best.hex] as Hex });
  }
  return moves;
}

// Hexes held by the enemy that touch our ground: the front line as both sides see it.
function enemyGround(world: World, state: GameState): Hex[] {
  const out: Hex[] = [];
  const me = state.side;
  for (let r = 0; r < world.rows; r++) for (let c = 0; c < world.cols; c++) {
    const ctl = controlAt(world, state, [c, r]);
    if (!ctl || ctl === me) continue;
    if (neighbors([c, r], world.cols, world.rows).some((n) => controlAt(world, state, n) === me)) out.push([c, r]);
  }
  return out;
}

// The hexes a side's supply reaches with no headquarters relaying it. Traced at most once a turn, from the position
// as the turn began (the line changes slowly, a trace is the dearest thing the computer does, and the answer must not
// depend on when in the turn it is first asked: a staff turn replayed after a crisis pause asks at other moments).
let LINE: { from: GameState; set?: Set<string> } | undefined;
function lineSnapshot(world: World, state: GameState): GameState {
  const units = state.units.map((x) => (x.side === state.side && world.rules.unitTypes[x.type].hq ? { ...x, inSupply: false } : { ...x }));
  return { ...state, units, owners: { ...state.owners }, captured: state.captured && { ...state.captured } };
}
function ownSupplyLine(world: World, state: GameState, side: Side): Set<string> {
  if (LINE && LINE.from.side === side) return (LINE.set ??= suppliedHexes(world, LINE.from, side));
  return suppliedHexes(world, lineSnapshot(world, state), side);
}
// Distance (in hexes, terrain ignored) from every hex of the map to the nearest hex of a set: a breadth-first sweep.
function ringsFrom(world: World, set: Set<string>): Map<string, number> {
  const out = new Map<string, number>();
  let ring: Hex[] = [];
  for (const k of set) { out.set(k, 0); ring.push(k.split(',').map(Number) as Hex); }
  for (let d = 1; ring.length; d++) {
    const next: Hex[] = [];
    for (const h of ring) for (const n of neighbors(h, world.cols, world.rows)) {
      const k = hexKey(n);
      if (out.has(k)) continue;
      out.set(k, d);
      next.push(n);
    }
    ring = next;
  }
  return out;
}
function nearestHex(hex: Hex, hexes: Hex[]): number {
  let best = 99;
  for (const h of hexes) { const d = distance(h, hex); if (d < best) best = d; }
  return best;
}

function moveAll(world: World, state: GameState, report: AiReport, noise: number, rand: () => number, exploit: boolean, only?: (u: Unit) => boolean, styleOverride?: Style, careful = false, rearMoves = 99): void {
  const side = state.side;
  const styleFor = (u: Unit): Style => styleOverride ?? { ...AI_STYLE[side], aggression: AI_STYLE[side].aggression * styleOf(u).aggression, caution: AI_STYLE[side].caution * styleOf(u).caution };
  const seen = knownEnemyUnits(world, state, !only);
  const supplied = suppliedHexes(world, state, side);
  // Objectives guarded by forts are less tempting: don't waste the army on the Maginot Line.
  const forts = seen.filter((e) => world.rules.unitTypes[e.type].movement === 0);
  // hold: one of our cities on the front line (within 3 of enemy ground). It keeps a foot garrison even before any
  // enemy is seen (round 13: 55e DI left Sedan on 12 May in every start). Its early bonus to the enemy counts in its
  // value; cities far behind the front, and the tanks, are left alone (Gamelin's armour stays put).
  const frontNow = enemyGround(world, state);
  const goals = world.scenario.places.map((p) => ({ hex: p.hex!, vp: p.vp + (p.early && state.turn <= p.early.by && !state.early?.includes(p.name) ? p.early.vp : 0), ours: state.owners[hexKey(p.hex!)] === side,
    hold: state.owners[hexKey(p.hex!)] === side && nearestHex(p.hex!, frontNow) <= AI_TUNING.garrisonRange,
    lure: forts.some((f) => distance(f.hex, p.hex!) <= 3) && !(side === 'german' && state.turn <= 6 && planOf(world, state, 'german')?.aiTargets?.includes(p.name)) ? 0.35 : 1 }));
  // The battle's last move gets no reply, so enemy cities taken then don't count: don't chase them.
  if (state.turn >= world.scenario.turns && side !== world.scenario.firstSide) for (const g of goals) if (!g.ours) g.vp = 0;
  const planPlace = side === 'german' && state.aiPlan ? world.scenario.places.find((p) => p.name === state.aiPlan!.target) : undefined;
  // Allied theatre plan: early on, the northern armies advance to the Dyle line (Plan D); after that,
  // units with no enemy close by head for the breach: Allied cities lost or threatened, wherever they are.
  const planAdv = side === 'allied' ? planOf(world, state, 'allied')?.aiAdvance : undefined;
  const adv = side === 'allied' ? (planAdv === null ? undefined : planAdv ?? world.scenario.aiHints?.alliedAdvance) : undefined;
  const advHexes = adv && state.turn <= adv.untilTurn ? adv.places.map((n) => world.scenario.places.find((p) => p.name === n)?.hex).filter((h): h is Hex => !!h) : [];
  const breach: { hex: Hex; w: number }[] = [];
  if (side === 'allied') {
    const enemyHeld = enemyGround(world, state);
    for (const p of world.scenario.places) {
      if (p.owner !== side) continue;
      const lost = state.owners[hexKey(p.hex!)] !== side;
      const threatened = !lost && nearestHex(p.hex!, enemyHeld) <= 4;
      if (lost || threatened) breach.push({ hex: p.hex!, w: Math.sqrt(p.vp) * (lost ? 1.3 : 1) });
    }
  }
  // German spearheads the Allied tanks could pounce on.
  const exposedFoes = seen.filter((e) => world.rules.unitTypes[e.type].movement > 0
    && (exposedAsSeen(world, state, e, AI_TUNING.noPeek ? seen : liveUnits(state, enemyOf(side))) || !e.inSupply || state.effects.some((x) => x.kind === 'disrupt' && x.unitId === e.id)));
  // Our side of the front line, and how thinly each stretch is held.
  const myFront: Hex[] = [];
  for (let r = 0; r < world.rows; r++) for (let c = 0; c < world.cols; c++) {
    if (controlAt(world, state, [c, r]) !== side) continue;
    if (neighbors([c, r], world.cols, world.rows).some((n) => { const o = controlAt(world, state, n); return o && o !== side; })) myFront.push([c, r]);
  }
  // Allied counter-plan: once the German plan is known (revealed by intelligence or by an objective falling due)
  // and GQG's doubt has passed, the places it aims at pull the Allied reserves much harder than other cities,
  // and mobile reserves take up blocking positions ahead of the panzers instead of waiting to be hit.
  const axis: Hex[] = [];
  if (side === 'allied' && counterPlanOn(state)) {
    const gp = planOf(world, state, 'german');
    const names = [...(gp?.aiTargets ?? []), ...((gp?.objective as { hold?: string[] } | undefined)?.hold ?? [])];
    for (const n of new Set(names)) {
      const p = world.scenario.places.find((x) => x.name === n);
      if (!p || state.owners[hexKey(p.hex!)] === 'german') continue;
      axis.push(p.hex!);
      const b = breach.find((x) => hexKey(x.hex) === hexKey(p.hex!));
      if (b) b.w *= AI_TUNING.axisWeight; else breach.push({ hex: p.hex!, w: Math.sqrt(p.vp) * AI_TUNING.axisWeight });
    }
  }
  const panzers = seen.filter((e) => world.rules.unitTypes[e.type].exploits && world.rules.unitTypes[e.type].attackPerStep > 0);
  let danger: Set<string> | undefined;
  const hqDanger = () => (danger ??= dangerZone(world, state, seen));
  // German armour: hexes that would cut Allied supply (worked out once a phase, again after a cut is made).
  let cuts: Map<string, number> | undefined;
  const cutAt = (h: Hex) => (side === 'german' && AI_TUNING.cutValue ? (cuts ??= cutMap(world, state)).get(hexKey(h)) ?? 0 : 0);
  // Our units the enemy has visibly marked for a Prepared attack that would likely work, and our own marks.
  const marked = only ? new Map<string, Unit>() : markedTargets(world, state, seen);
  const ourMarks = liveUnits(state, side).filter((u) => u.preparing && u.preparing.turn === state.turn - 1).map((u) => u.preparing!.hex);
  const focusHex = state.effects.find((x) => x.kind === 'focus' && x.owner === side && x.hex)?.hex;
  const T = tr(world);
  const armourNow = liveUnits(state, side).filter((x) => world.rules.unitTypes[x.type].armour);
  // Round 13 (HQ safety): only the headquarters nearest the spearhead follows it; the others follow the rest of the
  // armour, so one cut corridor can't take every German HQ with it. And headquarters keep to ground their own line
  // reaches (supply that no headquarters relays), or head back to it when cut off.
  const lead = side === 'german' && armourNow.length && planPlace && (state.turn <= 8 || aimOn(state))
    ? [...armourNow].sort((a, b) => distance(a.hex, planPlace.hex!) - distance(b.hex, planPlace.hex!)).slice(0, 2) : armourNow;
  const hqs = liveUnits(state, side).filter((x) => world.rules.unitTypes[x.type].hq);
  const follower = lead.length ? [...hqs].sort((a, b) => Math.min(...lead.map((l) => distance(l.hex, a.hex))) - Math.min(...lead.map((l) => distance(l.hex, b.hex))))[0] : undefined;
  const rest = armourNow.filter((x) => !lead.includes(x));
  let ownLine: Set<string> | undefined, ownLineHexes: Hex[] | undefined;
  const lineOf = () => (ownLine ??= ownSupplyLine(world, state, side));
  // Hexes away from supply, for units that are cut off (worked out once, only if one is).
  let toSupply: Map<string, number> | undefined;
  const awayFromSupply = (h: Hex) => (toSupply ??= ringsFrom(world, supplied)).get(hexKey(h)) ?? 99;
  const fields = new Map<string, Map<string, number>>();
  const roadDistance = (to: Hex, from: Hex) => {
    const k = hexKey(to);
    if (!fields.has(k)) fields.set(k, mechField(world, state, to));
    return fields.get(k)!.get(hexKey(from)) ?? distance(to, from) * 2;
  };
  // German armour on the drive to a far objective: the place it is driving to.
  // Under an operation with its own target, armour on a breakthrough or take drives for that target instead.
  const drivingTo = (u: Unit): Hex | undefined => {
    const op = opOf(world, state, u);
    if (op && op.target !== 'auto') {
      const tgt = opTarget(world, op);
      return tgt && (op.job === 'breakthrough' || op.job === 'take') && world.rules.unitTypes[u.type].armour && distance(u.hex, tgt) > AI_TUNING.driveRange ? tgt : undefined;
    }
    if (op && op.job !== 'breakthrough' && op.job !== 'take') return undefined;
    if (side !== 'german' || !planPlace || (state.turn > 8 && !aimOn(state)) || !world.rules.unitTypes[u.type].armour) return undefined;
    return distance(u.hex, planPlace.hex!) > AI_TUNING.driveRange ? planPlace.hex : undefined;
  };
  // Speed: what doesn't change while our own units move (enemy positions, the front line as it stood), worked out once.
  const goalNear = goals.map((g) => [5, 7].map((r) => seen.filter((e) => distance(e.hex, g.hex) <= r)));
  const memo = <T>(f: (h: Hex) => T) => { const m = new Map<string, T>(); return (h: Hex) => { const k = hexKey(h); let v = m.get(k); if (v === undefined) { v = f(h); m.set(k, v); } return v; }; };
  const nearestSeen = memo((h) => nearest(h, seen));
  const frontDist = memo((h) => nearestHex(h, myFront));
  const onFront = memo((h) => myFront.some((f) => distance(f, h) <= 1));
  // Units nearest the enemy or the goals move first, so the front is set before the rear fills in.
  const order = liveUnits(state, side)
    .filter((u) => u.movesLeft > 0 && (!only || only(u)))
    .sort((a, b) => nearest(a.hex, seen) - nearest(b.hex, seen));
  let rear = 0;
  for (const u of order) {
    if (u.movesLeft <= 0) continue;
    // Easy: only a few units away from the fighting are moved each turn, so reserves come up late.
    if (nearest(u.hex, seen) > 3 && ++rear > rearMoves) continue;
    const type = world.rules.unitTypes[u.type];
    const style = styleFor(u), knobs = styleOf(u);
    // Commander play: the unit's operation. Hold, pin and fall back leave other enemy cities alone; a target pulls the
    // unit to it (a pin: to the hexes beside it, to keep the enemy there busy without storming the place).
    const op = opOf(world, state, u);
    const opHex = opTarget(world, op);
    const keepOff = op?.job === 'hold' || op?.job === 'fallBack' || op?.job === 'pin';
    const reach = reachableHexes(world, state, u);
    let best = { hex: u.hex as Hex, value: valueOf(u.hex, true) };
    for (const { hex } of reach.values()) {
      const v = valueOf(hex, false) + (noise ? (rand() - 0.5) * noise * 0.3 : 0);
      if (v > best.value) best = { hex, value: v };
    }
    if (best.hex !== u.hex && hexKey(best.hex) !== hexKey(u.hex)) {
      const from: Hex = [...u.hex] as Hex;
      const cutting = cuts && cutAt(best.hex) > 0;
      if (moveUnit(world, state, u.id, best.hex)) recMove(report, state, { unitId: u.id, from, to: [...best.hex] as Hex });
      if (cutting) cuts = undefined;
    }

    function valueOf(hex: Hex, staying: boolean): number {
      const key = hexKey(hex);
      const driveAim = drivingTo(u);
      const t = terrainAt(world, hex);
      let v = 0;
      if (!supplied.has(key)) v -= 6 * knobs.supplyRisk; // never walk into a pocket on purpose (a bold commander risks it)
      // Round 13: cut off, a German unit makes for the way out before it has to surrender (none did in 1940).
      if (side === 'german' && !u.inSupply && !type.hq && AI_TUNING.pocketBreakOut) v -= Math.min(8, awayFromSupply(hex)) * AI_TUNING.pocketBreakOut;
      v += t.defenseShift * 0.8 * style.caution;
      if (type.hq) {
        // Headquarters stay a few hexes behind the front, inside supply.
        // The Allies can't see panzers hidden in forest: their headquarters keep further back (6).
        const dn = nearestSeen(hex);
        const back = side === 'allied' ? AI_TUNING.alliedHqBack : 4;
        v -= Math.abs(dn - back) * 0.8;
        if (dn < back) v -= (back - dn) * 1.2;
        // Close enough to friends to supply them, but no pull right up to the line.
        v -= Math.max(0, nearestFriendlyDistance(hex, u.id) - (side === 'allied' ? 2 : 0)) * 0.3;
        // No enemy in sight: it can't tell where the front will be (panzers hide in forest), so it stays put.
        if (!seen.length && side === 'allied') v += staying ? 3 : 0;
        if (seen.some((e) => distance(e.hex, hex) <= 2)) v -= 5;
        // Round 12 AI: never where an enemy seen (or last seen) could reach it next move, and never parked alone.
        if (hqDanger().has(key)) v -= AI_TUNING.hqDanger;
        if (nearestFriendlyDistance(hex, u.id) > 2) v -= AI_TUNING.hqAlone;
        // German headquarters follow the panzers: a mobile depot keeps the spearhead in supply. On the drive, the
        // spearhead is the panzers nearest the plan's objective; only the nearest HQ follows it (round 13).
        if (side === 'german' && armourNow.length) {
          const pack = follower && u.id !== follower.id ? (rest.length ? rest : []) : lead;
          if (pack.length) v -= Math.max(0, Math.min(...pack.map((a) => distance(a.hex, hex))) - 3) * AI_TUNING.hqFollow;
        }
        if (AI_TUNING.hqOwnLine && !lineOf().has(key)) v -= AI_TUNING.hqOwnLine;
        if (AI_TUNING.hqBreakOut && !u.inSupply) {
          ownLineHexes ??= [...lineOf()].map((k) => k.split(',').map(Number) as Hex);
          if (ownLineHexes.length) v -= nearestHex(hex, ownLineHexes) * AI_TUNING.hqBreakOut;
        }
        return v;
      }
      // Objectives: take enemy ones, guard our own when the enemy is close.
      for (const [gi, g] of goals.entries()) {
        const dist = distance(hex, g.hex);
        // On the drive to the plan's objective, panzers leave side cities to the infantry behind them.
        const aimHex = opHex ?? (planPlace && side === 'german' && (state.turn <= 8 || aimOn(state)) ? planPlace.hex : undefined);
        const sideShow = aimHex && type.exploits && hexKey(g.hex) !== hexKey(aimHex) ? 0.4 : 1;
        const pinnedHere = op?.job === 'pin' && opHex && hexKey(opHex) === hexKey(g.hex);
        const lured = !keepOff || (op?.job === 'pin' && AI_TUNING.pinPresses && !pinnedHere);
        if (!g.ours) { if (lured) v += ((g.vp * 3 * style.aggression * g.lure) / (1 + dist) + (dist === 0 ? g.vp * 4 : 0)) * sideShow; }
        else if (keepOff && opHex && AI_TUNING.holdGoes && hexKey(g.hex) !== hexKey(opHex)) continue; // sent to hold, pin or fall back at a place: it guards that one
        else {
          const near = goalNear[gi][type.exploits ? 1 : 0];
          if (!near.length && g.hold && dist === 0 && !type.hq && !type.armour && type.attackPerStep > 0) v += g.vp * AI_TUNING.garrisonValue;
          if (near.length) {
            // Panzers on the drive leave guarding the cities behind them to the infantry, too.
            // A rigid commander (Gamelin) keeps his tank reserves where they stand in the first turns, until the German
            // axis is plain: they don't race off to garrison a town far behind the front (as the French reserves didn't
            // reach Montcornet before Kempf on 16 May).
            const guard = driveAim ? AI_TUNING.driveGuard : side === 'allied' && type.armour && state.turn < knobs.holdReserves && !counterPlanOn(state) ? AI_TUNING.tankGuard : 1;
            v += ((g.vp * 2 * style.caution * Math.min(near.length, 3)) / (1 + dist) + (dist === 0 ? g.vp * 3 : 0)) * guard;
            // Stand between the enemy and the objective.
            const ed = Math.min(...near.map((e) => distance(e.hex, g.hex)));
            if (dist < ed && nearest(hex, near) <= 3) v += g.vp * 0.6 * style.caution * guard;
          }
        }
      }
      // The operation's target: the commander's chosen place pulls its units like a big city (fall back: like home).
      if (opHex) {
        const pin = op?.job === 'pin';
        const dist = pin ? Math.abs(distance(hex, opHex) - 1) : distance(hex, opHex);
        v += (AI_TUNING.opPull * (keepOff ? 1 : style.aggression * knobs.drive)) / (1 + dist) + (dist === 0 && !pin ? AI_TUNING.opPull : 0);
        // Hold, pin and fall back far from their place march there first (the pull above fades with distance, and
        // a careful push would rather stay in the woods it stands in).
        if (keepOff) v -= Math.max(0, dist - 1) * AI_TUNING.opMarch;
      }
      // Enemies: the attacker wants to touch weak ones; everyone fears strong stacks next to them.
      const adj = seen.filter((e) => distance(e.hex, hex) === 1);
      const threat = adj.reduce((s, e) => s + attackStrength(world, e, state), 0);
      const myDef = defenseStrength(world, u) * (1 + t.defenseShift * 0.3);
      const worn = u.steps <= 1 && type.maxSteps >= 3;
      v -= (threat / Math.max(1, myDef)) * style.caution * (exploit ? 1.5 : 1) * (worn ? 2.5 : 1);
      // Refit: a worn-out tank or motorised unit in supply stands still for a turn (moving or attacking stops it).
      if (staying && needsRefit(world, u) && !u.hexesMoved && !u.hasAttacked) v += AI_TUNING.refitHoldBonus;
      // Round 11b: a corps below the refit level, in supply and out of contact, rests a turn to regain a step.
      else if (staying && canRegainStep(world, state, u) && !u.hexesMoved && !u.hasAttacked && !adj.length) v += AI_TUNING.refitHoldBonus;
      // A visible Prepared attack is coming: outside a victory-point city, step back out of it; in one, hold.
      const mark = marked.get(u.id);
      if (mark) {
        const city = (placeAt(world, u.hex)?.vp ?? 0) > 0;
        if (staying) v += city ? 1 : -3;
        else if (distance(hex, mark.hex) === 1) v -= 1.5;
      }
      // Join our own prepared attacks and the Counterattack or Schwerpunkt bought this turn: stay beside the target.
      if (staying && !exploit && type.attackPerStep > 0 && adj.some((e) => ourMarks.some((h) => hexKey(h) === hexKey(e.hex)) || (focusHex && distance(focusHex, e.hex) <= 1))) v += 1.5;
      if (careful) {
        // Hard: also weigh enemies two hexes away, who could close in and counterattack.
        const near2 = seen.filter((e) => distance(e.hex, hex) === 2).reduce((s, e) => s + attackStrength(world, e, state), 0);
        // German armour on the opening drive takes the risk; everyone else stays wary.
        const bold = side === 'german' && type.exploits && state.turn <= 6;
        v -= (near2 / Math.max(1, myDef)) * (bold ? 0.1 : 0.35) * style.caution;
      }
      if (!exploit && type.attackPerStep > 0 && !worn) {
        const mech = type.exploits && world.rules.river.mechanizedNeedBridge;
        // Allied units without radio that move into contact attack at a command-delay penalty this turn.
        const rushed = !staying && T.commandDelayNations.includes(u.nation ?? '') && !hasTrait(u, 'radio') ? AI_TUNING.commandDelayAttackValue : 1;
        for (const e of adj) {
          if (mech && unbridgedRiver(world, state, hex, e.hex)) continue; // tanks can't attack over a river
          if (world.rules.unitTypes[e.type].movement === 0 && e.inSupply) continue; // forts are not worth touching
          // Panzers on the drive don't stop to fight units off to the side: only ones in the way.
          const aside = driveAim && distance(e.hex, driveAim) >= distance(hex, driveAim) ? AI_TUNING.driveFlankValue / knobs.drive : 1;
          v += style.aggression * (attackStrength(world, u, state) / Math.max(1, defenseStrength(world, e))) * 0.8 * rushed * aside;
        }
      }
      // The main thrust: German mobile units drive on the plan's objective, infantry follow.
      // A unit can have its own first objective from the plan (XIX Panzer on Sedan), until that place falls.
      // Round 11d: then its later legs from the plan (aiLegs), in order, up to the plan's aiAimUntil turn.
      // Only until each first falls: if the Allies take it back, the infantry behind deal with it and the panzers drive on.
      const routePlace = side === 'german' ? unitLegs(world, state, u.id).map((name) => openPlace(world, state, name)).find((p) => !!p) : undefined;
      const aim = routePlace ?? planPlace;
      if (aim && type.attackPerStep > 0 && !worn) {
        // Tanks measure the road, not the crow's flight: an unbridged river in the way is a long detour.
        const d = type.exploits && side === 'german' ? roadDistance(aim.hex!, hex) : distance(hex, aim.hex!);
        const pushOn = !exploit || AI_TUNING.driveInExploit;
        const drive = pushOn ? knobs.drive : 1;
        v += (type.exploits ? (state.turn <= 6 ? 12 : 6) : 2.5) * style.aggression * drive / (1 + d / 2);
        // Mission command: the panzers keep driving even when the goal is far off (a steady pull, not just near it).
        if (side === 'german' && type.exploits) v -= d * 0.6 * style.aggression * (pushOn ? knobs.drive : 1);
      }
      // Round 12 AI: German armour closes pockets: a hex that cuts Allied units off from supply.
      if (side === 'german' && type.exploits && type.attackPerStep > 0 && !worn) v += Math.min(AI_TUNING.cutCap, cutAt(hex) * AI_TUNING.cutValue);
      // Tempo: German mobile units that just sit on the opening drive, with nothing to hit, lose value.
      if (staying && side === 'german' && type.exploits && state.turn <= 6 && !exploit && !adj.some((e) => world.rules.unitTypes[e.type].movement > 0)) v -= 2;
      // Allied tanks are a mobile reserve: sit a few hexes behind the front, and pounce on exposed spearheads.
      if (side === 'allied' && type.exploits && type.attackPerStep > 0) {
        const mechBlock = (e: Unit) => world.rules.river.mechanizedNeedBridge && unbridgedRiver(world, state, hex, e.hex);
        if (exposedFoes.some((e) => distance(e.hex, hex) === 1 && !mechBlock(e))) v += 3.5 * (careful ? 1.3 : 1) * knobs.pounce;
        // A weak enemy in reach is worth a counterattack too, not just a lone spearhead.
        else if (adj.some((e) => !mechBlock(e) && attackStrength(world, u, state) >= 1.2 * defenseStrength(world, e))) v += 2 * knobs.pounce;
        else if (adj.length) v -= 2; // don't feed the tank reserve into the static line
        else if (myFront.length) {
          const df = frontDist(hex);
          v -= Math.abs(df - knobs.reserveRange) * 0.6;
        }
      }
      // Blocking positions on the revealed German axis: ahead of the panzers, two hexes off, on good ground.
      if (axis.length && panzers.length && type.attackPerStep > 0 && type.movement > 0 && !adj.length) {
        let blk = 0;
        for (const tgt of axis) {
          const pz = panzers.reduce((b, e) => (distance(e.hex, tgt) < distance(b.hex, tgt) ? e : b));
          const dp = distance(pz.hex, tgt);
          if (dp > 10) continue;
          if (distance(hex, tgt) < dp && distance(hex, pz.hex) <= 4) blk = Math.max(blk, (type.exploits ? 2.5 : 1.8) / (1 + Math.abs(distance(hex, pz.hex) - 2)));
        }
        v += blk;
      }
      // Theatre plan for Allied units with no enemy close by.
      if (side === 'allied' && type.attackPerStep > 0 && type.movement > 0 && nearest(u.hex, seen) > 3) {
        const near = advHexes.filter((h) => distance(h, u.hex) <= (adv?.radius ?? 0));
        if (near.length) v += 4 / (1 + Math.min(...near.map((h) => distance(h, hex))) / 2);
        else if (breach.length) v += Math.max(...breach.map((b) => (3 * b.w) / (1 + distance(hex, b.hex) / 6)));
      }
      // Everyone closes in on a cut-off or lone enemy unit: it is the best target on the map.
      if (!type.exploits && type.attackPerStep > 0 && !worn && exposedFoes.some((e) => distance(e.hex, hex) === 1)) v += 2.2 * style.aggression + 1;
      // Defenders plug thin stretches of the front.
      if (side === 'allied' && type.attackPerStep > 0 && onFront(hex)) {
        const near = liveUnits(state, side).filter((f) => f.id !== u.id && !world.rules.unitTypes[f.type].hq && distance(f.hex, hex) <= 2).length;
        v += 1.6 / (1 + near);
      }
      // Don't run far ahead of the rest of the army, where it can be cut off.
      const buddy = nearestFriendlyDistance(hex, u.id);
      if (buddy > 2) v -= (buddy - 2) * 0.9 * style.caution;
      // Without a seen enemy, drift toward the front line so the side keeps a line.
      if (!adj.length) v -= nearestSeen(hex) * 0.08 * style.aggression;
      // Defenders like friends beside them (a continuous line); everyone dislikes standing alone far ahead.
      const friends = neighbors(hex, world.cols, world.rows).filter((n) => { const o = unitAt(state, n); return o && o.side === side && o.id !== u.id; }).length;
      v += friends * 0.25 * style.caution;
      if (staying) {
        v += 0.15; // tiny bias against pointless shuffling
        // A defender already in the line holds it rather than giving ground.
        if (side === 'allied' && supplied.has(key) && seen.some((e) => distance(e.hex, hex) <= 3)) v += 1.2;
      }
      return v;
    }
  }

  function nearestFriendlyDistance(hex: Hex, self: string): number {
    let best = 99;
    for (const f of liveUnits(state, side)) if (f.id !== self && !world.rules.unitTypes[f.type].hq) best = Math.min(best, distance(f.hex, hex));
    return best;
  }
}

function nearest(hex: Hex, units: Unit[]): number {
  let best = 30;
  for (const e of units) best = Math.min(best, distance(e.hex, hex));
  return best;
}

// ---------- combat ----------
function fight(world: World, state: GameState, report: AiReport, minSuccess: number, exposedRelax = 1, focusPlan?: FocusPlan, strikes: Counterstroke[] = []): void {
  const side = state.side;
  const aims = side === 'german' ? germanAims(world, state) : [];
  const planHex = side === 'german' && state.aiPlan ? world.scenario.places.find((p) => p.name === state.aiPlan!.target)?.hex : undefined;
  // Our own Counterattack or Schwerpunkt marker this turn: the attacks it was bought for come first.
  const focus = focusPlan?.hex ?? state.effects.find((x) => x.kind === 'focus' && x.owner === side && x.hex)?.hex;
  const soakTried = new Set<string>();
  for (let guard = 0; guard < 40; guard++) {
    const seen = seenEnemyUnits(world, state);
    const known = enemyPicture(world, state);
    let best: { defender: Unit; attackers: Unit[]; value: number } | null = null;
    for (const e of seen) {
      // Until the attack a Counterattack or Schwerpunkt was bought for has gone in, its units are kept for it.
      const keep = focusPlan && !report.attacks.some((a) => a.inFocus) && !focusPlan.victims.includes(e.id) ? focusPlan.attackers : [];
      const all = eligible(world, state, e).filter((a) => !world.rules.unitTypes[a.type].hq && !keep.includes(a.id));
      if (!all.length) continue;
      // Try the full group, the group without its weakest member (to save units for other attacks),
      // the group without worn-out units (one step left), which should rest rather than die,
      // and the group without units that need a refit.
      const groups = [all];
      const fresh = all.filter((a) => !(a.steps <= 1 && world.rules.unitTypes[a.type].maxSteps >= 3));
      if (fresh.length && fresh.length < all.length) groups.push(fresh);
      const rested = all.filter((a) => !needsRefit(world, a));
      if (rested.length && rested.length < all.length) groups.push(rested);
      if (all.length > 1) groups.push([...all].sort((a, b) => attackStrength(world, b, state) - attackStrength(world, a, state)).slice(0, -1));
      const foot = all.filter((a) => !world.rules.unitTypes[a.type].armour);
      if (planHex && foot.length && foot.length < all.length) groups.push(foot);
      // Allied units that moved this turn without radio would rush in (command delay): try the attack without them.
      const settled = all.filter((a) => !delayedAttacker(world, [a]));
      if (settled.length && settled.length < all.length) groups.push(settled);
      const exposed = !e.inSupply || exposedAsSeen(world, state, e, known) || state.effects.some((x) => x.kind === 'disrupt' && x.unitId === e.id) || strikes.some((x) => x.prey === e.id);
      const onAim = aims.some((h) => hexKey(h) === hexKey(e.hex));
      // Round 13: a deliberate counterattack to take back one of our own cities.
      const retake = LV.retakes !== false && lostCity(world, state, side, e.hex) ? AI_TUNING.retakeRelax : 0;
      const inFocus = !!focus && distance(focus, e.hex) <= 1;
      for (const g of groups) {
        const p = previewCombat(world, g, e, state, { viewer: side });
        const good = goodFaces(p);
        // Panzers are precious: an all-armour attack at 3:2 or worse needs better luck to be worth it.
        const allMech = g.every((a) => world.rules.unitTypes[a.type].exploits);
        const pricey = allMech && side === 'german' && /^(1:3|1:2|1:1|3:2)$/.test(p.columnLabel) ? 1 : 0;
        // Units due a refit only fight for a near-certain result (5 of 6) or a cut-off target.
        if (g.some((a) => needsRefit(world, a)) && good < (exposed ? 4 : 5)) continue;
        if (g.some((a) => tired(world, a)) && good < 4 && !exposed) continue;
        // A rushed attack (command delay) needs one more good result: better to wait a turn and prepare it.
        const rushed = e.inSupply && !!delayedAttacker(world, g) ? AI_TUNING.commandDelayExtra : 0;
        if (good < minSuccess - (exposed ? exposedRelax : 0) + pricey + rushed - (onAim ? AI_TUNING.aimOddsRelax : 0) - (inFocus ? 1 : 0) - retake + pushShift(g)) continue;
        if (spares(world, state, e) && !hurtsBadly(p)) continue;
        // A methodical commander's tanks attack only at the point of main effort in the opening turns.
        if (!exposed && aims.length && g.some((a) => world.rules.unitTypes[a.type].armour && state.turn <= styleOf(a).focusTurns) && !aims.some((h) => distance(h, e.hex) <= 2)) continue;
        // Forts: never chip away at one below 3:1 unless it is cut off; they don't retreat and rarely break.
        const fort = world.rules.unitTypes[e.type].movement === 0;
        if (fort && e.inSupply && p.column < world.rules.combat.columns.findIndex((c) => c.label === '3:1')) continue;
        const ev = p.outcomes.reduce((s, o) => s + o.chance * RESULT_VALUE[o.result], 0) / 6;
        const place = placeAt(world, e.hex);
        const wornIn = g.filter((a) => a.steps <= 1 && world.rules.unitTypes[a.type].maxSteps >= 3).length;
        // On the battle's very last move a city taken doesn't count (no reply possible), so only losses matter then.
        const lastMove = state.turn >= world.scenario.turns && state.side !== world.scenario.firstSide;
        const worn = g.filter((a) => wornOut(world, a)).length;
        // Schwerpunkt: German attacks on the road to the plan's objective come first, so the effort is massed there.
        const schwer = aims.some((h) => distance(h, e.hex) <= 2) ? AI_TUNING.germanFocusBonus : 0;
        // Armour on the drive that stops to fight a unit off to the side can't exploit afterwards.
        const drivers = planHex && (state.turn <= 8 || aimOn(state)) ? g.filter((a) => world.rules.unitTypes[a.type].armour && distance(a.hex, planHex) > AI_TUNING.driveRange
          && distance(e.hex, planHex) >= distance(a.hex, planHex)).length : 0;
        const value = ev * (1 + e.steps * 0.2) + (place && !lastMove ? place.vp * 0.3 : 0) + (exposed ? 0.5 : 0) - g.length * 0.05 - wornIn * 0.4 - worn * 0.3
          + schwer + (inFocus ? 0.8 : 0) - drivers * AI_TUNING.driveFlankAttack + (strikes.some((x) => x.prey === e.id) ? 1 : 0);
        if (value > 0 && (!best || value > best.value)) best = { defender: e, attackers: g, value };
      }
    }
    if (!best) break;
    // Known results: a hidden reserve may spoil this attack. First draw it out with a cheap attack that still succeeds
    // on a neighbour within its reach (a reserve joins only one attack, the first that would succeed), then re-plan.
    if (isKnown(state) && !soakTried.has(best.defender.id)) {
      soakTried.add(best.defender.id);
      const soak = soakFor(world, state, best.defender, best.attackers, seen);
      if (soak) {
        observe(world, state, soak.e, soak.g, 'soak');
        const out = attack(world, state, soak.g.map((a) => a.id), soak.e.id);
        if (out) {
          recAttack(report, state, { defender: soak.e.id, attackers: soak.g.map((a) => a.id), style: out.style ?? 'hasty', inFocus: false, rushed: false });
          if (crisisAfterAttack(world, state, report, out, soak.g, soak.e)) return;
          if (out.hexVacated) advanceInto(world, state, report, soak.g, out.hexVacated, aims);
          continue;
        }
      }
    }
    const target = best.defender;
    const inFocus = !!focus && distance(focus, target.hex) <= 1; // before the attack: the defender may retreat
    const rushed = !!delayedAttacker(world, best.attackers);
    observe(world, state, target, best.attackers, inFocus ? 'focus' : 'main');
    const out = attack(world, state, best.attackers.map((a) => a.id), target.id);
    if (!out) break;
    recAttack(report, state, { defender: target.id, attackers: best.attackers.map((a) => a.id), style: out.style ?? 'hasty', inFocus, rushed: rushed && out.style !== 'prepared' });
    if (crisisAfterAttack(world, state, report, out, best.attackers, target)) return;
    if (out.hexVacated) advanceInto(world, state, report, best.attackers, out.hexVacated, aims);
  }
  // A Counterattack or Schwerpunkt was bought for an attack: make it, even if other attacks used up the margin.
  if (focus && focusPlan && !report.attacks.some((a) => a.inFocus)) {
    let pick: { e: Unit; g: Unit[]; good: number } | undefined;
    for (const id of focusPlan.victims) {
      const e = state.units.find((x) => x.id === id);
      if (!e?.onMap || e.steps <= 0 || distance(e.hex, focus) > 1) continue;
      const g = eligible(world, state, e).filter((a) => !world.rules.unitTypes[a.type].hq);
      if (!g.length) continue;
      const good = goodFaces(previewCombat(world, g, e, state, { viewer: side }));
      if (good >= minSuccess - 1 + pushShift(g) && (!pick || good > pick.good)) pick = { e, g, good };
    }
    if (pick) {
      const rushed = !!delayedAttacker(world, pick.g);
      observe(world, state, pick.e, pick.g, 'focus');
      const out = attack(world, state, pick.g.map((a) => a.id), pick.e.id);
      if (out) {
        recAttack(report, state, { defender: pick.e.id, attackers: pick.g.map((a) => a.id), style: out.style ?? 'hasty', inFocus: true, rushed: rushed && out.style !== 'prepared' });
        if (crisisAfterAttack(world, state, report, out, pick.g, pick.e)) return;
        if (out.hexVacated) advanceInto(world, state, report, pick.g, out.hexVacated, aims);
      }
    }
  }
}

// ---------- round 12 AI: soaking a hidden reserve ----------
// The main attack on target would be spoiled if a hidden reserve joined it. Find the cheapest one-unit attack on another
// enemy within reach of the units that might be that reserve, whose result is a success without the reserve (so a
// reserve there would join it instead). Weighed: how much of the risk it covers times what the main attack stands to
// lose, against the step the soaking unit may lose if the reserve joins. Undefined: no soak worth making.
function soakFor(world: World, state: GameState, target: Unit, main: Unit[], seen: Unit[]): { e: Unit; g: Unit[] } | undefined {
  const side = state.side;
  const risk = reserveRisk(world, state, target, side);
  if (risk.status === 'none' || !risk.candidates.length) return undefined;
  let r0: CombatResult | undefined, rWorst: CombatResult | undefined;
  let shift = knownRules(world).reserveShift;
  if (risk.status === 'seen' && risk.unit) {
    // A reserve we have spotted backs it up: the result with it (as the planner shows) against the result without it.
    const r = risk.unit, set = r.reserveSet;
    rWorst = previewCombat0(world, main, target, state, { viewer: side }).known?.result;
    delete r.reserveSet;
    r0 = previewCombat0(world, main, target, state, { viewer: side }).known?.result;
    r.reserveSet = set;
    shift = reserveShiftOf(world, r);
  } else {
    const clean = previewCombat0(world, main, target, state, { viewer: side });
    if (clean.known?.reserve !== 'maybe') return undefined;
    r0 = clean.known.result;
    shift = Math.max(shift, ...risk.candidates.map((u) => reserveShiftOf(world, u)));
    rWorst = previewCombat0(world, main, target, state, { viewer: side, assumeReserve: shift }).known?.result;
  }
  if (!r0 || !rWorst || r0 === 'AL' || r0 === 'NE') return undefined;
  const flip = RESULT_VALUE[r0] - RESULT_VALUE[rWorst];
  if (flip < AI_TUNING.soakMinFlip) return undefined;
  const reach = knownRules(world).reserveReach[target.side];
  // A unit of the main attack can soak too, if the main attack still gets its result without it.
  const spare = (a: Unit) => {
    if (!main.some((m) => m.id === a.id)) return true;
    if (main.length < 2) return false;
    const r = previewCombat0(world, main.filter((m) => m.id !== a.id), target, state, { viewer: side }).known?.result;
    return !!r && RESULT_VALUE[r] >= RESULT_VALUE[r0];
  };
  const spare2 = (g: Unit[]) => {
    const rest = main.filter((m) => !g.some((a) => a.id === m.id));
    if (!rest.length) return false;
    const r = previewCombat0(world, rest, target, state, { viewer: side }).known?.result;
    return !!r && RESULT_VALUE[r] >= RESULT_VALUE[r0];
  };
  let best: { e: Unit; g: Unit[]; v: number } | undefined;
  for (const e of seen) {
    if (e.id === target.id || (world.rules.unitTypes[e.type].movement === 0 && e.inSupply)) continue;
    // Units that might be the reserve within its reach of e; attacking a possible reserve itself also commits it.
    const covers = risk.candidates.filter((c) => c.id === e.id || distance(c.hex, e.hex) <= reach).length;
    if (!covers) continue;
    const pool = eligible(world, state, e).filter((a) => !world.rules.unitTypes[a.type].hq && !needsRefit(world, a) && !wornOut(world, a) && spare(a));
    // One unit, or two if one alone can't do it. Attacking a possible reserve itself commits it whatever the result,
    // so a Stalled attack on it is enough; on anyone else the attack must succeed for a reserve to join it.
    const isCand = risk.candidates.some((c) => c.id === e.id);
    const groups: Unit[][] = pool.map((a) => [a]);
    for (let i = 0; i < pool.length; i++) for (let j = i + 1; j < pool.length; j++) groups.push([pool[i], pool[j]]);
    for (const g of groups) {
      if (g.length > 1 && main.filter((m) => g.some((a) => a.id === m.id)).length > 0 && !spare2(g)) continue;
      const pc = previewCombat0(world, g, e, state, { viewer: side }).known?.result;
      if (!pc || pc === 'AL' || (pc === 'NE' && !isCand)) continue;
      const pw = previewCombat0(world, g, e, state, { viewer: side, assumeReserve: shift }).known!.result;
      const loss = pw === 'AL' ? AI_TUNING.soakLossCost * (g.some((a) => a.steps <= 1) ? 2 : 1) : 0;
      // A strong player soaks whenever the main attack matters: the chance of a reserve counts at least soakChanceFloor.
      const chance = Math.max(risk.chance, AI_TUNING.soakChanceFloor);
      const extra = g.filter((a) => !main.some((m) => m.id === a.id)).length * 0.05 + (g.length - 1) * 0.1;
      const v = (covers / risk.candidates.length) * flip * chance - loss * risk.chance - extra;
      if (v > 0 && (!best || v > best.v)) best = { e, g, v };
      if (g.length === 1 && v > 0) break;
    }
  }
  return best;
}

// ---------- round 12 AI: Allied counterstrokes on over-extended spearheads ----------
// An enemy tank or motorised unit that has run ahead: cut off, alone, disrupted, or with no infantry of its own within
// 3 hexes and at most one friend within 2.
// known: the enemy units the side to move has seen or last saw (round 13: a player can't count hidden support either).
function overExtended(world: World, state: GameState, e: Unit, known = enemyPicture(world, state)): boolean {
  const t = world.rules.unitTypes[e.type];
  if (!t.exploits || t.attackPerStep <= 0 || t.hq) return false;
  if (!e.inSupply || exposedAsSeen(world, state, e, known) || state.effects.some((x) => x.kind === 'disrupt' && x.unitId === e.id)) return true;
  const friends = known.filter((f) => f.id !== e.id && f.side === e.side && !world.rules.unitTypes[f.type].hq && world.rules.unitTypes[f.type].movement > 0);
  const foot = friends.some((f) => !world.rules.unitTypes[f.type].exploits && distance(f.hex, e.hex) <= 3);
  return !foot && friends.filter((f) => distance(f.hex, e.hex) <= 2).length <= 1;
}

// prey: the enemy unit; moves: our units and the hex beside it each goes to; air/counter: orders bought for it.
export interface Counterstroke { prey: string; moves: { id: string; hex: Hex }[]; air: boolean; counter: boolean; value: number }

// At the start of the Allied turn: for each over-extended enemy spearhead in sight, the units that can reach a hex
// beside it this turn (strongest first, best ground, never tanks across an unbridged river) and the cheapest orders
// (Counterattack, an air strike) that make the attack succeed. Known results: a result of Pushed back with a loss or
// better (the commander's strike knob); dice: enough good results. The best such strike, or undefined.
function planCounterstroke(world: World, state: GameState, need: number, planned: Counterstroke[] = []): Counterstroke | undefined {
  const side = state.side;
  const busy = new Set(planned.flatMap((p) => p.moves.map((m) => m.id)));
  const picture = enemyPicture(world, state);
  // Round 13: also a deliberate counterattack on an enemy standing in one of our own cities it took since our last
  // turn, massed with orders.
  const retake = (e: Unit) => AI_TUNING.retakeStrikes && LV.retakes !== false && freshLoss(world, state, side, e.hex);
  // The enemy is past its win mark on today's score.
  let losing: boolean | undefined;
  const desperate = () => (losing ??= (() => { const s = score(world, state).total, m = scoringFor(world, state); return side === 'allied' ? s >= m.germanVictoryAt : s <= m.alliedVictoryAt; })());
  const prey = seenEnemyUnits(world, state).filter((e) => (overExtended(world, state, e, picture) || retake(e)) && !spares(world, state, e) && !planned.some((p) => p.prey === e.id));
  if (!prey.length) return undefined;
  const known = isKnown(state);
  const view: GameState = { ...state, phase: 'move' };
  const cp = state.commandPoints[side];
  const ini = (effect: string) => availableInitiatives(world, state).find((o) => o.canPlay && o.initiative.effect === effect)?.initiative;
  const airIni = ini('airStrike'), counterIni = ini('focus');
  const pool = liveUnits(state, side).filter((u) => {
    const t = world.rules.unitTypes[u.type];
    return !t.hq && t.attackPerStep > 0 && t.movement > 0 && u.inSupply && !u.garrison && u.steps >= 1 && !needsRefit(world, u) && !u.preparing && !busy.has(u.id);
  });
  let best: Counterstroke | undefined;
  for (const p of prey) {
    const mech = world.rules.river.mechanizedNeedBridge;
    const ring = neighbors(p.hex, world.cols, world.rows).filter((h) => !terrainAt(world, h).impassable);
    const opts: { u: Unit; hexes: Hex[] }[] = [];
    for (const u of pool) {
      if (distance(u.hex, p.hex) > 8) continue;
      const tanks = world.rules.unitTypes[u.type].exploits;
      const ok = (h: Hex) => !(tanks && mech && unbridgedRiver(world, state, h, p.hex));
      if (distance(u.hex, p.hex) === 1) { if (ok(u.hex)) opts.push({ u, hexes: [u.hex] }); continue; }
      if (u.reserveSet !== undefined && u.reserveSet !== state.turn && !known) continue;
      const ghost: Unit = { ...u, movesLeft: unitMaxMoves(world, u, view) };
      const hexes = [...reachableHexes(world, view, ghost).values()].map((r) => r.hex).filter((h) => !unitAt(state, h) && ring.some((k) => hexKey(k) === hexKey(h)) && ok(h));
      if (hexes.length) opts.push({ u, hexes });
    }
    if (!opts.length) continue;
    opts.sort((a, b) => attackStrength(world, b.u, state) - attackStrength(world, a.u, state));
    const taken = new Set<string>();
    const group: Unit[] = [];
    const moves: { id: string; hex: Hex }[] = [];
    for (const o of opts) {
      if (group.length >= 4) break;
      const free = o.hexes.filter((h) => !taken.has(hexKey(h)) || hexKey(h) === hexKey(o.u.hex));
      if (!free.length) continue;
      // Best ground to attack from (and to hold next turn), no river between it and the target.
      const h = free.sort((a, b) => (riverBetween(world, a, p.hex) ? 1 : 0) - (riverBetween(world, b, p.hex) ? 1 : 0) || terrainAt(world, b).defenseShift - terrainAt(world, a).defenseShift)[0];
      taken.add(hexKey(h));
      const moved = hexKey(h) !== hexKey(o.u.hex);
      group.push({ ...o.u, hex: [...h] as Hex, hexesMoved: moved ? 1 : o.u.hexesMoved, moved: moved || o.u.moved, reserveSet: undefined, movesLeft: 0 });
      if (moved) moves.push({ id: o.u.id, hex: [...h] as Hex });
    }
    if (!group.length) continue;
    // The cheapest orders that make it work.
    const tries: { air: boolean; counter: boolean }[] = [{ air: false, counter: false }];
    if (counterIni && cp >= orderCost(state, counterIni)) tries.push({ air: false, counter: true });
    if (airIni && cp >= orderCost(state, airIni)) tries.push({ air: true, counter: false });
    if (airIni && counterIni && cp >= orderCost(state, airIni) + orderCost(state, counterIni)) tries.push({ air: true, counter: true });
    for (const t of tries) {
      const fx = [
        ...(t.counter ? [{ kind: 'focus' as const, owner: side, name: counterIni!.name, hex: [...p.hex] as Hex }] : []),
        ...(t.air ? [{ kind: 'disrupt' as const, owner: side, name: airIni!.name, unitId: p.id }] : []),
      ];
      state.effects.push(...fx);
      const pv = previewCombat(world, group, p, state, { viewer: side });
      for (const f of fx) state.effects.splice(state.effects.indexOf(f), 1);
      const r = pv.known?.result;
      // A retake must also hurt (a strike that only pushes the enemy back a hex isn't worth the orders), unless the
      // enemy is winning: then driving it out of the city will do.
      const bar = K.strike + (LV.strikeBar ?? 0) - (retake(p) && desperate() ? AI_TUNING.retakeBar : 0);
      const ok = known ? !!r && RESULT_VALUE[r] >= bar && goodFaces(pv) >= AI_TUNING.strikeKnownFaces : goodFaces(pv) >= Math.max(need, AI_TUNING.strikeDiceFaces + (LV.strikeBar ?? 0));
      if (!ok) continue;
      const ev = pv.outcomes.reduce((acc, o) => acc + o.chance * RESULT_VALUE[o.result], 0) / 6;
      const value = ev * (1 + p.steps * 0.25) + (p.inSupply ? 0 : 0.5) - (t.air ? 0.6 : 0) - (t.counter ? 0.3 : 0) - moves.length * 0.05 + (retake(p) ? (placeAt(world, p.hex)?.vp ?? 0) * 0.3 : 0);
      if (!best || value > best.value) best = { prey: p.id, moves, air: t.air, counter: t.counter, value };
      break;
    }
  }
  return best;
}

// Buys the strike's orders (air strike on the spearhead, Counterattack on its hex) and frees reserves it needs.
// Returns how many orders were played.
function openCounterstroke(world: World, state: GameState, strike: Counterstroke): number {
  const prey = state.units.find((u) => u.id === strike.prey);
  if (!prey?.onMap) return 0;
  let played = 0;
  for (const m of strike.moves) {
    const u = state.units.find((x) => x.id === m.id);
    if (u?.reserveSet !== undefined) setReserve(world, state, u.id, false);
  }
  const play = (effect: string) => {
    const o = availableInitiatives(world, state).find((x) => x.canPlay && x.initiative.effect === effect);
    if (o && playInitiative(world, state, o.initiative.id, [...prey.hex] as Hex).ok) played++;
  };
  if (strike.air) play('airStrike');
  if (strike.counter && prey.onMap) play('focus');
  const who = state.side === 'allied' ? 'Allies' : 'Germans';
  const city = lostCity(world, state, state.side, prey.hex) ? placeAt(world, prey.hex) : undefined;
  state.log.push({ turn: state.turn, side: state.side, text: city ? `The ${who} gather to retake ${city.name} from ${prey.name}.` : `The ${who} gather to strike at ${prey.name}, which has run ahead of its support.` });
  return played;
}

// Moves the strike's units to their hexes beside the spearhead (first, before the rest of the army), and holds them.
function moveCounterstroke(world: World, state: GameState, report: AiReport, strike: Counterstroke): void {
  const prey = state.units.find((u) => u.id === strike.prey);
  if (!prey?.onMap) return;
  for (const m of strike.moves) {
    const u = state.units.find((x) => x.id === m.id);
    if (!u?.onMap || u.movesLeft <= 0 || unitAt(state, m.hex)) continue;
    const from: Hex = [...u.hex] as Hex;
    if (moveUnit(world, state, u.id, m.hex)) { recMove(report, state, { unitId: u.id, from, to: [...m.hex] as Hex }); u.movesLeft = 0; }
  }
  for (const u of liveUnits(state, state.side)) if (distance(u.hex, prey.hex) === 1 && !world.rules.unitTypes[u.type].hq) u.movesLeft = 0;
}

// ---------- round 11b: worn panzers pull back ----------
// A German armoured corps down to its last step that is cut off, or next to two or more enemy units, falls back to a
// hex in supply out of contact (as far from the enemy as it can get, preferring good ground and friends nearby), so
// it can rest and refit instead of dying where it stands. Returns the ids of the units that pulled back.
export function withdrawWorn(world: World, state: GameState, report: AiReport): string[] {
  const side = state.side;
  const out: string[] = [];
  const seen = seenEnemyUnits(world, state);
  for (const u of liveUnits(state, side)) {
    const t = world.rules.unitTypes[u.type];
    if (!t.armour || t.hq || u.steps > 1 || u.movesLeft <= 0 || u.preparing) continue;
    const adj = seen.filter((e) => distance(e.hex, u.hex) === 1).length;
    if (u.inSupply && adj < 2) continue;
    const supplied = suppliedHexes(world, state, side);
    let best: { hex: Hex; v: number } | undefined;
    for (const { hex } of reachableHexes(world, state, u).values()) {
      if (!supplied.has(hexKey(hex)) || seen.some((e) => distance(e.hex, hex) <= 1)) continue;
      const friends = liveUnits(state, side).filter((f) => f.id !== u.id && distance(f.hex, hex) <= 2).length;
      const v = Math.min(nearest(hex, seen), 5) + terrainAt(world, hex).defenseShift * 0.3 + Math.min(friends, 3) * 0.2;
      if (!best || v > best.v) best = { hex, v };
    }
    if (!best) continue;
    const from: Hex = [...u.hex] as Hex;
    if (!moveUnit(world, state, u.id, best.hex)) continue;
    u.movesLeft = 0;
    recMove(report, state, { unitId: u.id, from, to: [...best.hex] as Hex });
    state.log.push({ turn: state.turn, side, text: `${u.name} is worn down and pulls back to refit.` });
    out.push(u.id);
  }
  return out;
}

// ---------- round 10: defence orders, preparation and probes ----------
// Stand fast only with a purpose: on a victory-point city with a supply line, or on a river line whose loss would
// open the road to one of our objectives, with 2 steps or more to spend. Most such units get the order, not all,
// so players can't read it. German armour on the drive (turns 1-8) never stands fast: its job is to move.
function setDefenceOrders(world: World, state: GameState, rand: () => number): void {
  const side = state.side;
  const foes = enemyPicture(world, state);
  const ours = world.scenario.places.filter((p) => state.owners[hexKey(p.hex!)] === side);
  for (const u of liveUnits(state, side)) {
    const t = world.rules.unitTypes[u.type];
    u.defenceOrder = 'normal';
    if (t.hq || t.movement === 0 || !canStandFast(u) || u.steps < 2) continue;
    if (side === 'german' && t.exploits && state.turn <= 8) continue;
    const near = foes.filter((e) => distance(e.hex, u.hex) <= 2);
    if (!near.length) continue;
    const place = placeAt(world, u.hex);
    const city = !!place && place.vp > 0 && u.inSupply;
    // A river between this unit and the enemy, with one of our objectives close behind it.
    const riverLine = u.inSupply && near.some((e) => neighbors(u.hex, world.cols, world.rows).some((n) => riverBetween(world, u.hex, n) && distance(n, e.hex) < distance(u.hex, e.hex)))
      && ours.some((p) => distance(p.hex!, u.hex) <= 4 && near.every((e) => distance(e.hex, p.hex!) > distance(u.hex, p.hex!)));
    if ((city || riverLine) && rand() < 0.85) u.defenceOrder = 'standFast';
  }
}

// Prepare for next turn where a Hasty attack now would be poor (thick armour, a fire plan, command delay, a dug-in
// defender) but a Prepared one, with every unit beside the target joining, would be good. The odds are checked as
// they would be next turn. On Hard it also lines up tanks and infantry so the set-piece goes in with combined arms.
function prepareAttacks(world: World, state: GameState, limit: number, minSuccess: number, massArms: boolean): void {
  const side = state.side;
  const cands: { u: Unit; e: Unit; v: number }[] = [];
  for (const e of seenEnemyUnits(world, state)) {
    if (world.rules.unitTypes[e.type].movement === 0 && e.inSupply) continue; // forts don't break
    const able = liveUnits(state, side).filter((a) => canPrepare(world, state, a, e) && !world.rules.unitTypes[a.type].hq && a.steps >= 2 && !wornOut(world, a) && !OPS?.reserve.has(a.id));
    if (!able.length) continue;
    const u = [...able].sort((a, b) => attackStrength(world, b, state) - attackStrength(world, a, state))[0];
    // Who could join next turn: units beside the target now (the ones that already attacked included).
    const group = liveUnits(state, side).filter((a) => distance(a.hex, e.hex) === 1 && !world.rules.unitTypes[a.type].hq && world.rules.unitTypes[a.type].attackPerStep > 0 && !a.garrison);
    const hasty = goodFaces(previewCombat(world, group, e, state, { viewer: side, style: 'hasty' }));
    const prepared = goodFaces(preparedPreview(world, state, u, group, e));
    const need = Math.max(minSuccess + pushShift(group), 4);
    const arms = massArms && group.some((a) => isTanks(world, a)) && group.some((a) => !isTanks(world, a));
    if (prepared < need || prepared <= hasty) continue;
    if (hasty >= need && !arms) continue; // a Hasty attack next turn would do as well
    cands.push({ u, e, v: prepared - hasty + (arms ? 1 : 0) + (placeAt(world, e.hex) ? 0.5 : 0) + (lostCity(world, state, side, e.hex) ? 1.5 : 0) });
  }
  let done = 0;
  for (const c of cands.sort((a, b) => b.v - a.v)) {
    if (done >= limit) break;
    if (c.u.preparing || !canPrepare(world, state, c.u, c.e)) continue;
    if (markPreparing(world, state, c.u, c.e)) {
      state.log.push({ turn: state.turn, side, text: `${c.u.name} prepares an attack on ${c.e.name}.` });
      done++;
    }
  }
}

// The odds of a Prepared attack next turn by this group, as if u had marked the target now.
function preparedPreview(world: World, state: GameState, u: Unit, group: Unit[], e: Unit) {
  const had = u.preparing;
  u.preparing = { hex: [...e.hex] as Hex, turn: state.turn };
  // Next turn: nobody has moved yet, and fire plans and disruption are what they will be then (assume as now).
  const p = previewCombat(world, group.map((a) => ({ ...a, hexesMoved: 0, hasAttacked: false })), e, { ...state, turn: state.turn + 1 }, { viewer: state.side, style: 'prepared' });
  if (had) u.preparing = had; else delete u.preparing;
  return p;
}

// Known results: the computer plans with the same fog as a player. Behind a "?" (a hidden reserve could join) it
// blends the clean result with the result if the reserve joins, by its rough chance that one is there, so its count
// of good results (out of 6) falls with the risk. Dice games: exactly previewCombat.
function previewCombat(world: World, attackers: Unit[], defender: Unit, state: GameState, opts: StyleOpts = {}): CombatPreview {
  const p = previewCombat0(world, attackers, defender, state, opts);
  if (p.known?.reserve !== 'maybe' || !opts.viewer) return p;
  const risk = reserveRisk(world, state, defender, opts.viewer);
  if (risk.status !== 'maybe') return p;
  const shift = Math.max(...risk.candidates.map((u) => reserveShiftOf(world, u)), knownRules(world).reserveShift);
  const worst = previewCombat0(world, attackers, defender, state, { ...opts, assumeReserve: shift });
  // The most careful attacker's view of the risk counts.
  const riskReserve = attackers.length ? Math.max(...attackers.map((a) => styleOf(a).riskReserve)) : K.riskReserve;
  const k = Math.max(0, Math.min(6, Math.round(6 * risk.chance * riskReserve)));
  const faces = [...worst.faces.slice(0, k), ...p.faces.slice(k)];
  const counts = new Map<CombatResult, number>();
  for (const f of faces) counts.set(f, (counts.get(f) ?? 0) + 1);
  return { ...p, faces, outcomes: [...counts].map(([result, chance]) => ({ result, chance })) };
}

const goodFaces = (p: { outcomes: { result: CombatResult; chance: number }[] }) => p.outcomes.filter((o) => o.result !== 'AL' && o.result !== 'NE').reduce((s, o) => s + o.chance, 0);
const isTanks = (world: World, u: Unit) => !!world.rules.unitTypes[u.type].armour || !!u.arms?.includes('tanks');
const wornOut = (world: World, u: Unit) => wears(world, u) && (u.wear ?? 0) >= tr(world).wearLimit;
// Due a refit: worn out and in supply, so a quiet turn would restore it. Tired: one more turn of attacks wears it out.
const needsRefit = (world: World, u: Unit) => wears(world, u) && u.inSupply && (u.wear ?? 0) >= tr(world).wearLimit;
const tired = (world: World, u: Unit) => wears(world, u) && (u.wear ?? 0) === tr(world).wearLimit - 1;
// The units that would join an attack with u on e: everyone eligible beside the target, u included.
function groupFor(world: World, state: GameState, e: Unit, u: Unit): Unit[] {
  const g = liveUnits(state, u.side).filter((a) => distance(a.hex, e.hex) === 1 && !world.rules.unitTypes[a.type].hq && world.rules.unitTypes[a.type].attackPerStep > 0 && !a.garrison);
  return g.length ? g : [u];
}

// At most one probe a turn, at an unknown unit near what the computer is aiming for.
function probeOnce(world: World, state: GameState, report: AiReport): void {
  const aim = state.side === 'german' && state.aiPlan ? world.scenario.places.find((p) => p.name === state.aiPlan!.target)?.hex : undefined;
  for (const e of seenEnemyUnits(world, state)) {
    if (traitsKnown(state, state.side, e)) continue;
    if (aim ? distance(e.hex, aim) > 3 : !placeAt(world, e.hex)) continue;
    const prober = eligible(world, state, e).filter((a) => a.steps >= 3 && !world.rules.unitTypes[a.type].hq && !needsRefit(world, a))[0];
    if (!prober) continue;
    observe(world, state, e, [prober], 'probe');
    const out = attack(world, state, [prober.id], e.id, 'probe');
    if (out) recAttack(report, state, { defender: e.id, attackers: [prober.id], style: 'probe', inFocus: false, rushed: false });
    if (out?.hexVacated) advanceInto(world, state, report, [prober], out.hexVacated, state.side === 'german' ? germanAims(world, state) : []);
    return;
  }
}

// How far each hex is from a target for tanks, in hexes: forest and hills count a little extra, and a river with no
// bridge counts as a long detour (they need a bridge or a pontoon). Ignores units. Used to steer the drive.
function mechField(world: World, state: GameState, to: Hex): Map<string, number> {
  const out = new Map<string, number>([[hexKey(to), 0]]);
  const queue: { h: Hex; c: number }[] = [{ h: to, c: 0 }];
  while (queue.length) {
    let bi = 0;
    for (let i = 1; i < queue.length; i++) if (queue[i].c < queue[bi].c) bi = i;
    const { h, c } = queue.splice(bi, 1)[0];
    if (c > (out.get(hexKey(h)) ?? Infinity)) continue;
    for (const n of neighbors(h, world.cols, world.rows)) {
      const t = terrainAt(world, n);
      if (t.impassable) continue;
      const step = 1 + (t.moveCost - 1) * 0.3 + (unbridgedRiver(world, state, h, n) ? 5 : 0);
      const nc = c + step, k = hexKey(n);
      if (nc < (out.get(k) ?? Infinity)) { out.set(k, nc); queue.push({ h: n, c: nc }); }
    }
  }
  return out;
}

// Our units that a visible enemy unit has marked for a Prepared attack, when that attack would likely work
// (4 or more good results of 6). Maps our unit's id to the enemy that marked it.
function markedTargets(world: World, state: GameState, seen: Unit[]): Map<string, Unit> {
  const out = new Map<string, Unit>();
  for (const e of seen) {
    if (!e.preparing) continue;
    const ours = unitAt(state, e.preparing.hex);
    if (!ours || ours.side !== state.side || out.has(ours.id)) continue;
    const group = liveUnits(state, e.side).filter((a) => distance(a.hex, ours.hex) === 1 && seen.some((x) => x.id === a.id) && !world.rules.unitTypes[a.type].hq && world.rules.unitTypes[a.type].attackPerStep > 0 && !a.garrison);
    const p = previewCombat(world, group.length ? group : [e], ours, { ...state, turn: e.preparing.turn + 1 }, { viewer: state.side, style: 'prepared' });
    if (goodFaces(p) >= 4) out.set(ours.id, e);
  }
  return out;
}

// A German unit's own objectives from the plan, in order: its first route (turns 1-6), then its later legs (round 11d,
// up to the plan's aiAimUntil turn).
function unitLegs(world: World, state: GameState, id: string): string[] {
  const plan = planOf(world, state, 'german');
  if (!plan) return [];
  const first = state.turn <= 6 && plan.aiRoutes?.[id] ? [plan.aiRoutes[id]] : [];
  return [...first, ...(state.turn <= (plan.aiAimUntil ?? 6) ? plan.aiLegs?.[id] ?? [] : [])];
}
// A place Germany has never taken (a route leg still open).
const openPlace = (world: World, state: GameState, name: string) =>
  world.scenario.places.find((p) => p.name === name && state.owners[hexKey(p.hex!)] !== 'german' && state.captured?.[hexKey(p.hex!)] === undefined);

// Where the German computer is driving: the plan's current objective plus each unit's route leg still open.
function germanAims(world: World, state: GameState): Hex[] {
  const out: Hex[] = [];
  const t = state.aiPlan ? world.scenario.places.find((p) => p.name === state.aiPlan!.target)?.hex : undefined;
  if (t) out.push(t);
  const plan = planOf(world, state, 'german');
  for (const id of new Set([...Object.keys(plan?.aiRoutes ?? {}), ...Object.keys(plan?.aiLegs ?? {})])) {
    const p = unitLegs(world, state, id).map((name) => openPlace(world, state, name)).find((x) => !!x);
    if (p) out.push(p.hex!);
  }
  return out;
}

// Advance after combat only when it pays: weigh what the empty hex is worth (a city, a river crossing, ground toward
// the objective) against the counterattack the advancing unit would face there, and pick the best unit for it.
function advanceInto(world: World, state: GameState, report: AiReport, attackers: Unit[], hex: Hex, aims: Hex[]): void {
  const pick = AI_TUNING.advanceCheck ? chooseAdvance(world, state, attackers, hex, aims)
    : attackers.filter((a) => a.onMap && world.rules.unitTypes[a.type].movement > 0).sort((a, b) => attackStrength(world, b, state) - attackStrength(world, a, state))[0];
  if (!pick) return;
  const from: Hex = [...pick.hex] as Hex;
  if (advanceAfterCombat(world, state, pick.id, hex)) {
    recMove(report, state, { unitId: pick.id, from, to: [...hex] as Hex });
    if (state.pursuit) pursueOn(world, state, report, pick, aims);
  }
}

function chooseAdvance(world: World, state: GameState, attackers: Unit[], hex: Hex, aims: Hex[]): Unit | undefined {
  return advanceBest(world, state, attackers, hex, aims)?.u;
}

function advanceBest(world: World, state: GameState, attackers: Unit[], hex: Hex, aims: Hex[]): { u: Unit; v: number } | undefined {
  const side = state.side;
  const seen = seenEnemyUnits(world, state);
  const supplied = suppliedHexes(world, state, side).has(hexKey(hex));
  const place = placeAt(world, hex);
  const t = terrainAt(world, hex);
  const lastMove = state.turn >= world.scenario.turns && side !== world.scenario.firstSide;
  let best: { u: Unit; v: number } | undefined;
  for (const u of attackers) {
    const type = world.rules.unitTypes[u.type];
    if (!u.onMap || type.movement <= 0 || type.hq) continue;
    // Gain: a city, a river crossing (a bridgehead), and ground toward the objective.
    let gain = 0.4; // pursuit: keeps the defender from settling back in
    // Known results: the hex a Broken defender left opens a pursuit, worth taking for the ground beyond.
    if (state.pursuit && state.pursuit.side === side && hexKey(state.pursuit.hex) === hexKey(hex)) gain += AI_TUNING.pursuitAdvance;
    // Pursuing deeper: enemy-held ground taken from under the enemy's feet.
    if (u.advanced && controlAt(world, state, hex) === enemyOf(side)) gain += AI_TUNING.pursuitGround;
    if (place && state.owners[hexKey(hex)] !== side && !lastMove) gain += 1 + place.vp * 0.8;
    if (riverBetween(world, u.hex, hex)) gain += 1.2;
    if (aims.length) {
      const before = Math.min(...aims.map((a) => distance(a, u.hex))), after = Math.min(...aims.map((a) => distance(a, hex)));
      if (after < before) gain += type.exploits ? 1.2 : 0.6;
    }
    gain += t.defenseShift * 0.3;
    // Risk: enemy strength able to hit the hex next turn against what this unit can hold.
    const adj = seen.filter((e) => distance(e.hex, hex) === 1).reduce((s, e) => s + attackStrength(world, e, state), 0);
    const near2 = seen.filter((e) => distance(e.hex, hex) === 2 && world.rules.unitTypes[e.type].movement > 0).reduce((s, e) => s + attackStrength(world, e, state), 0);
    const def = defenseStrength(world, u) * (1 + t.defenseShift * 0.3);
    const friends = liveUnits(state, side).filter((f) => f.id !== u.id && !world.rules.unitTypes[f.type].hq && distance(f.hex, hex) === 1).length;
    const worn = u.steps <= 1 && type.maxSteps >= 3;
    let risk = (adj + near2 * 0.35) / Math.max(1, def) - friends * 0.35;
    if (!supplied) risk += 3;
    if (worn) risk += 1.5;
    // German armour on the opening drive accepts more risk: speed is its protection.
    const bold = side === 'german' && type.exploits && state.turn <= 6 ? 0.6 : 1;
    const v = gain - Math.max(0, risk) * AI_TUNING.advanceCaution[side] * bold * styleOf(u).advance;
    if (v > 0 && (!best || v > best.v)) best = { u, v };
  }
  return best;
}

// Known results: after advancing into a Broken defender's hex, pursue onwards while a pursuit hex is worth it
// (the same weighing as an advance: ground, cities, crossings against the counterattack there).
function pursueOn(world: World, state: GameState, report: AiReport, u: Unit, aims: Hex[]): void {
  for (let guard = 0; guard < 4 && u.onMap; guard++) {
    const options = pursuitHexes(world, state, u.id);
    let best: { h: Hex; v: number } | undefined;
    for (const h of options) {
      const r = advanceBest(world, state, [u], h, aims);
      if (r && (!best || r.v > best.v)) best = { h, v: r.v };
    }
    if (!best || best.v < AI_TUNING.pursuitMin * styleOf(u).pursuit) return;
    const from: Hex = [...u.hex] as Hex;
    if (!pursueAfterCombat(world, state, u.id, best.h)) return;
    recMove(report, state, { unitId: u.id, from, to: [...best.h] as Hex });
  }
}

// Plays both sides to the end. Used by tests and balance checks.
export function playOut(world: World, state: GameState, difficulty: Difficulty = 'normal', maxTurns = 99): void {
  let guard = 0;
  while (!state.gameOver && guard++ < maxTurns * 2) {
    runAiTurn(world, state, difficulty);
  }
  if (!state.gameOver) endTurn(world, state);
}
