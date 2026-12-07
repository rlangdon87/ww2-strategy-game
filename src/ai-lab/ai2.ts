// LAB computer opponent (prototype). A copy of src/engine/ai.ts with changes marked "LAB:", switched in through
// src/ai-lab/index.ts. Same rules and the same fog of war as a person: it only reacts to enemy units it can see.
// The approach is simple scoring: each order, move and attack is given a value and the best ones are taken.
// Changes from the current AI (tuning knobs in LAB below):
//  1. Advance after combat only when it pays: city, river crossing or ground toward the objective, weighed
//     against the counterattack the unit would face there (AI specialist, round 9).
//  2. Allied counter-plan: once the German plan is known and GQG's doubt has passed, places on its axis pull the
//     reserves harder and mobile reserves take blocking positions ahead of the panzers (AI specialist, round 9).
//  3. Allied command friction: a budget of deliberate counterattacks per turn, better odds needed against a
//     solid enemy, and only a few far-off units redeployed per turn (staff officer, round 9).
//  4. German Schwerpunkt: attacks near the plan's objective come first, orders are saved for the assault while
//     the panzers close in, and the set-piece orders (pontoons, Stuka, Schwerpunkt) go on the objective itself.
import { attackStrength, defenseStrength, eligibleAttackers, previewCombat } from '../engine/combat';
import { aiCardChoice, cardDef, planOf, resolveCard } from '../engine/plans';
import { advanceAfterCombat, attack, controlAt, endTurn, moveUnit, nextPhase, visibleEnemies } from '../engine/game';
import { type Hex, distance, hexKey, neighbors } from '../engine/hex';
import { availableInitiatives, initiativeTargets, orderCost, playInitiative, pontoonEdges, riverEdgesOf } from '../engine/initiatives';
import { reachableHexes } from '../engine/movement';
import { suppliedHexes } from '../engine/supply';
import type { CombatResult, GameState, Side, Unit } from '../engine/types';
import { canPrepare, canStandFast, hasFirePlan, hasTrait, markPreparing, preparedBy, traitsKnown, tr } from '../engine/tactics';
import { type World, enemyOf, liveUnits, placeAt, riverBetween, terrainAt, unbridgedRiver, unitAt } from '../engine/world';
import type { AiReport, Difficulty } from '../engine/ai';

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
const DIFFICULTY: Record<Difficulty, { attackBonus: number; noise: number; ordersPerTurn: number; firePlanAir: number }> = {
  easy: { attackBonus: 1, noise: 6, ordersPerTurn: 1, firePlanAir: 0 },
  normal: { attackBonus: 0, noise: 2, ordersPerTurn: 3, firePlanAir: 1.5 },
  hard: { attackBonus: 0, noise: 0.5, ordersPerTurn: 6, firePlanAir: 2.5 }, // a little noise so Hard isn't the same every reload
};

const RESULT_VALUE: Record<CombatResult, number> = { AL: -1.2, NE: 0, DR: 0.6, DL: 1, DLR: 1.5, DL2: 2, DB: 2.4 };


// Plays the side to move from its Orders phase to the end of its turn.
export function runAiTurn2(world: World, state: GameState, difficulty: Difficulty = 'normal'): AiReport {
  const side = state.side;
  if (state.pendingCard && cardDef(world, state.pendingCard)?.side === state.side) resolveCard(world, state, aiCardChoice(world, state));
  const report: AiReport = { moves: [], logFrom: state.log.length, attacks: [] };
  const d = DIFFICULTY[difficulty];
  let rng = state.rngSeed ^ 0x5bd1e995;
  const rand = () => { rng = (Math.imul(rng ^ (rng >>> 15), 2246822507) + 0x9e3779b9) | 0; return ((rng >>> 0) % 10000) / 10000; };

  if (side === 'german') choosePlan(world, state);
  if (state.phase === 'command') {
    setDefenceOrders(world, state, rand);
    playOrders(world, state, d.ordersPerTurn, d.firePlanAir);
    nextPhase(world, state);
  }
  if (state.phase === 'move') {
    // Units that prepared an attack last turn wait for it, as long as the target is still there.
    for (const u of liveUnits(state, side)) if (u.preparing && unitAt(state, u.preparing.hex)?.side === enemyOf(side) && preparedBy(state, [u], unitAt(state, u.preparing.hex)!)) u.movesLeft = 0;
    moveAll(world, state, report, d.noise, rand, false, undefined, undefined, difficulty === 'hard');
    nextPhase(world, state);
  }
  if (state.phase === 'combat') {
    fight(world, state, report, AI_STYLE[side].minSuccess + d.attackBonus, difficulty);
    probeOnce(world, state);
    prepareAttacks(world, state);
    nextPhase(world, state);
  }
  if (state.phase === 'exploit') {
    moveAll(world, state, report, d.noise, rand, true, undefined, undefined, difficulty === 'hard');
    nextPhase(world, state); // ends the turn
  }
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
  for (const p of world.scenario.places) {
    if (state.owners[hexKey(p.hex!)] === 'german') continue;
    // Places near forts don't tempt the panzers, unless the opening plan aims there (Sedan sits by the Maginot Line's end).
    if (forts.some((f) => distance(f.hex, p.hex!) <= 3) && !(aim.includes(p.name) && state.turn <= 6)) continue;
    const v = p.vp / (1 + distance(centre, p.hex!) / 5) * (failed.includes(p.name) ? 0.3 : 1) * (aim.includes(p.name) && state.turn <= 6 ? 3 : 1);
    if (!best || v > best.v) best = { name: p.name, v };
  }
  // The opening plan's targets are taken in order: Sedan first, then on to the sea.
  const next = state.turn <= 6 ? aim.find((n) => !held(n) && !failed.includes(n)) : undefined;
  if (next) best = { name: next, v: 99 };
  const bp = best ? world.scenario.places.find((x) => x.name === best!.name) : undefined;
  state.aiPlan = best ? { target: best.name, since: state.turn, dist: closeness(bp!.hex!), failed: failed.slice(-3) } : undefined;
}

// A unit far from any friend, where it is easy to cut off.
function isExposed(world: World, state: GameState, u: Unit): boolean {
  if (world.rules.unitTypes[u.type].movement === 0) return false;
  const friends = liveUnits(state, u.side).some((f) => f.id !== u.id && !world.rules.unitTypes[f.type].hq && distance(f.hex, u.hex) <= 2);
  if (friends) return false;
  const enemyHeld = state.control?.[u.hex[1] * world.cols + u.hex[0]] === (u.side === 'german' ? 'a' : 'g');
  return enemyHeld || liveUnits(state, enemyOf(u.side)).some((e) => distance(e.hex, u.hex) <= 2);
}

// ---------- orders ----------
function playOrders(world: World, state: GameState, limit: number, firePlanAir = 1.5): void {
  const side = state.side;
  const seen = seenEnemyUnits(world, state);
  const mine = liveUnits(state, side);
  const adjacentPairs = mine.flatMap((m) => seen.filter((e) => distance(e.hex, m.hex) === 1).map((e) => ({ m, e })));
  let played = 0;
  // LAB: set-piece at the Schwerpunkt. When German units stand next to the plan's objective, the orders that crack it
  // (pontoons, a Stuka strike on its defender, Schwerpunkt on it) come before anything else, as at Sedan on 13 May.
  const aimHexes = side === 'german' ? germanAims(world, state) : [];
  const atAim = (h: Hex, r = 1) => aimHexes.some((a) => distance(a, h) <= r);
  const contactAtAim = aimHexes.some((a) => mine.some((m) => distance(m.hex, a) <= (world.rules.unitTypes[m.type].exploits ? 4 : 2)) && unitAt(state, a)?.side === enemyOf(side));
  // Orders cost more each turn they are used in a row, so with the panzers a turn short of the objective,
  // the Stuka and Schwerpunkt are saved for the assault instead of spent on side targets.
  const saveForAssault = LAB.saveOrders && side === 'german' && !contactAtAim && aimHexes.some((a) => state.owners[hexKey(a)] !== 'german'
    && mine.some((m) => world.rules.unitTypes[m.type].exploits && distance(m.hex, a) <= LAB.saveRange));
  for (let guard = 0; guard < 8 && played < limit; guard++) {
    const options = availableInitiatives(world, state).filter((o) => o.canPlay).map((o) => o.initiative);
    let best: { id: string; hex?: Hex; value: number } | null = null;
    const consider = (id: string, value: number, hex?: Hex) => { if (value > 0 && (!best || value > best.value)) best = { id, hex, value }; };
    for (const ini of options) {
      const targets = ini.target === 'none' ? [] : initiativeTargets(world, state, ini);
      switch (ini.effect) {
        case 'airStrike':
          if (saveForAssault) break;
          // Hit the strongest enemy that is next to our units, preferring armour.
          for (const h of targets) {
            const e = unitAt(state, h)!;
            const near = adjacentPairs.filter((p) => p.e.id === e.id).length;
            // Round 10: German air strikes also cancel fire plans and shake Brittle reservists.
            const ger = side === 'german';
            const fp = ger && near && hasFirePlan(world, state, e) ? firePlanAir : 0;
            const panic = ger ? seen.filter((x) => distance(x.hex, e.hex) <= 1 && hasTrait(x, 'brittle') && traitsKnown(state, side, x)).length * 0.8 : 0;
            const setPiece = contactAtAim && atAim(e.hex, 0) ? LAB.setPieceBonus * 1.5 : contactAtAim && atAim(e.hex) ? LAB.setPieceBonus / 4 : 0;
            consider(ini.id, (near ? 3 : 1) + defenseStrength(world, e) / 4 + (world.rules.unitTypes[e.type].armour ? 1.5 : 0) + fp + panic + setPiece, h);
          }
          break;
        case 'focus': {
          if (saveForAssault) break;
          // Where the most of our units touch the enemy.
          for (const h of targets) {
            const victims = seen.filter((e) => distance(e.hex, h) <= 1);
            let best = 0;
            for (const e of victims) {
              const g = eligibleAttackers(world, state, e);
              if (!g.length) continue;
              const p = previewCombat(world, g, e, state, { viewer: state.side });
              const good = p.outcomes.filter((o) => o.result !== 'AL' && o.result !== 'NE').reduce((s, o) => s + o.chance, 0);
              if (good >= 2 && good <= 5) best += 1; // the shift turns a doubtful attack into a good one
            }
            consider(ini.id, best * 1.5 + (best && contactAtAim && atAim(h) ? LAB.setPieceBonus : 0), h);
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
            const threat = seen.filter((e) => distance(e.hex, u.hex) === 1).reduce((s, e) => s + attackStrength(world, e, state), 0);
            consider(ini.id, threat ? 1 + threat / Math.max(1, defenseStrength(world, u)) + (placeAt(world, u.hex) ? 1 : 0) : 0, h);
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
            consider(ini.id, enemyAcross && tanks && edges ? 2.5 + tanks * 1.2 + toward + (contactAtAim && atAim(h, 2) ? LAB.setPieceBonus : 0) : 0, h);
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
        case 'rail':
          // Rush a reserve if the enemy is next to one of our objectives.
          if (world.scenario.places.some((p) => state.owners[hexKey(p.hex!)] === side && seen.some((e) => distance(e.hex, p.hex!) <= 2))) {
            const far = targets.map((h) => unitAt(state, h)!).filter((u) => !seen.some((e) => distance(e.hex, u.hex) <= 4));
            if (far.length) consider(ini.id, 2.5, far[0].hex);
          }
          break;
        case 'paratroopers': {
          if (saveForAssault && !targets.some((h) => atAim(h, 0))) break;
          // Drop on an enemy-held objective or bridge city near the front.
          for (const h of targets) {
            const p = placeAt(world, h);
            if (p && state.owners[hexKey(p.hex!)] !== side) consider(ini.id, 2 + p.vp, h);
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
  }
}

// ---------- movement ----------
function seenEnemyUnits(world: World, state: GameState): Unit[] {
  const ids = visibleEnemies(world, state, state.side);
  return liveUnits(state, enemyOf(state.side)).filter((u) => ids.has(u.id));
}

// Enemies seen now plus where others were last seen in the past two turns.
// Used for planning moves; attacks still need a unit that is really there and visible.
function knownEnemyUnits(world: World, state: GameState, remember: boolean): Unit[] {
  const seen = seenEnemyUnits(world, state);
  if (!remember) return seen;
  const mem = (state.aiMemory ??= {});
  for (const e of seen) mem[e.id] = { hex: [...e.hex] as Hex, turn: state.turn };
  const ghosts: Unit[] = [];
  for (const [id, m] of Object.entries(mem)) {
    if (seen.some((e) => e.id === id)) continue;
    const real = state.units.find((u) => u.id === id);
    if (!real || real.side === state.side || state.turn - m.turn > 2) { delete mem[id]; continue; }
    // A sighting is dropped once our units are close enough to see that the hex is empty.
    if (liveUnits(state, state.side).some((u) => distance(u.hex, m.hex) <= 1) && !unitAt(state, m.hex)) { delete mem[id]; continue; }
    ghosts.push({ ...real, hex: m.hex });
  }
  return [...seen, ...ghosts];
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

function nearestHex(hex: Hex, hexes: Hex[]): number {
  let best = 99;
  for (const h of hexes) { const d = distance(h, hex); if (d < best) best = d; }
  return best;
}

function moveAll(world: World, state: GameState, report: AiReport, noise: number, rand: () => number, exploit: boolean, only?: (u: Unit) => boolean, styleOverride?: Style, careful = false): void {
  const side = state.side;
  const style = styleOverride ?? AI_STYLE[side];
  const seen = knownEnemyUnits(world, state, !only);
  const supplied = suppliedHexes(world, state, side);
  // Objectives guarded by forts are less tempting: don't waste the army on the Maginot Line.
  const forts = seen.filter((e) => world.rules.unitTypes[e.type].movement === 0);
  const goals = world.scenario.places.map((p) => ({ hex: p.hex!, vp: p.vp + (p.early && state.turn <= p.early.by && !state.early?.includes(p.name) ? p.early.vp : 0), ours: state.owners[hexKey(p.hex!)] === side,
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
  // LAB: Allied counter-plan. Once the German plan is known (revealed by intelligence or by an objective falling due),
  // the places it aims at, and the ones its goal names, pull the Allied reserves much harder than other cities,
  // and mobile reserves take up blocking positions ahead of the panzers instead of waiting to be hit.
  const axis: Hex[] = [];
  if (side === 'allied' && state.planRevealed?.german && state.turn > LAB.alliedDoubtTurns) {
    const gp = planOf(world, state, 'german');
    const names = [...(gp?.aiTargets ?? []), ...((gp?.objective as { hold?: string[] } | undefined)?.hold ?? [])];
    for (const n of new Set(names)) {
      const p = world.scenario.places.find((x) => x.name === n);
      if (!p || state.owners[hexKey(p.hex!)] === 'german') continue;
      axis.push(p.hex!);
      const b = breach.find((x) => hexKey(x.hex) === hexKey(p.hex!));
      if (b) b.w *= LAB.axisWeight; else breach.push({ hex: p.hex!, w: Math.sqrt(p.vp) * LAB.axisWeight });
    }
  }
  const panzers = seen.filter((e) => world.rules.unitTypes[e.type].exploits && world.rules.unitTypes[e.type].attackPerStep > 0);
  // LAB: command friction on redeployments. Only a few Allied units far from the fighting may be sent toward a
  // breach each turn (fewer while GQG still doubts the Ardennes); the rest stay put until orders reach them.
  const frozen = side === 'allied' ? alliedFrozen(world, state, seen, breach, advHexes, adv?.radius ?? 0) : new Set<string>();
  // German spearheads the Allied tanks could pounce on.
  const exposedFoes = seen.filter((e) => world.rules.unitTypes[e.type].movement > 0
    && (isExposed(world, state, e) || !e.inSupply || state.effects.some((x) => x.kind === 'disrupt' && x.unitId === e.id)));
  // Our side of the front line, and how thinly each stretch is held.
  const myFront: Hex[] = [];
  for (let r = 0; r < world.rows; r++) for (let c = 0; c < world.cols; c++) {
    if (controlAt(world, state, [c, r]) !== side) continue;
    if (neighbors([c, r], world.cols, world.rows).some((n) => { const o = controlAt(world, state, n); return o && o !== side; })) myFront.push([c, r]);
  }
  // Units nearest the enemy or the goals move first, so the front is set before the rear fills in.
  const order = liveUnits(state, side)
    .filter((u) => u.movesLeft > 0 && (!only || only(u)))
    .sort((a, b) => nearest(a.hex, seen) - nearest(b.hex, seen));
  for (const u of order) {
    if (u.movesLeft <= 0 || frozen.has(u.id)) continue;
    const type = world.rules.unitTypes[u.type];
    const reach = reachableHexes(world, state, u);
    let best = { hex: u.hex as Hex, value: valueOf(u.hex, true) };
    for (const { hex } of reach.values()) {
      const v = valueOf(hex, false) + (noise ? (rand() - 0.5) * noise * 0.3 : 0);
      if (v > best.value) best = { hex, value: v };
    }
    if (best.hex !== u.hex && hexKey(best.hex) !== hexKey(u.hex)) {
      // LAB: Allied hand moves. Only so many Allied units near the fighting get fresh orders each turn
      // (the round 11 design's "6 hand moves"); the pre-planned advance to the Dyle doesn't count.
      const planned = advHexes.some((h) => distance(h, u.hex) <= (adv?.radius ?? 0)) && nearest(u.hex, seen) > 3;
      if (side === 'allied' && !planned && !only) {
        const used = handMoves.get(state);
        const n = used && used.turn === state.turn ? used.n : 0;
        if (n >= LAB.alliedHandMoves) continue;
        handMoves.set(state, { turn: state.turn, n: n + 1 });
      }
      const from: Hex = [...u.hex] as Hex;
      if (moveUnit(world, state, u.id, best.hex)) report.moves.push({ unitId: u.id, from, to: [...best.hex] as Hex });
    }

    function valueOf(hex: Hex, staying: boolean): number {
      const key = hexKey(hex);
      const t = terrainAt(world, hex);
      let v = 0;
      if (!supplied.has(key)) v -= 6; // never walk into a pocket on purpose
      v += t.defenseShift * 0.8 * style.caution;
      if (type.hq) {
        // Headquarters stay a few hexes behind the front, inside supply.
        const dn = nearest(hex, seen);
        v -= Math.abs(dn - 4) * 0.8;
        v -= nearestFriendlyDistance(hex, u.id) * 0.3;
        if (seen.some((e) => distance(e.hex, hex) <= 2)) v -= 5;
        return v;
      }
      // Objectives: take enemy ones, guard our own when the enemy is close.
      for (const g of goals) {
        const dist = distance(hex, g.hex);
        // On the drive to the plan's objective, panzers leave side cities to the infantry behind them.
        const sideShow = planPlace && side === 'german' && type.exploits && state.turn <= 8 && hexKey(g.hex) !== hexKey(planPlace.hex!) ? 0.4 : 1;
        if (!g.ours) v += ((g.vp * 3 * style.aggression * g.lure) / (1 + dist) + (dist === 0 ? g.vp * 4 : 0)) * sideShow;
        else {
          const near = seen.filter((e) => distance(e.hex, g.hex) <= (type.exploits ? 7 : 5));
          if (near.length) {
            v += (g.vp * 2 * style.caution * Math.min(near.length, 3)) / (1 + dist) + (dist === 0 ? g.vp * 3 : 0);
            // Stand between the enemy and the objective.
            const ed = Math.min(...near.map((e) => distance(e.hex, g.hex)));
            if (dist < ed && nearest(hex, near) <= 3) v += g.vp * 0.6 * style.caution;
          }
        }
      }
      // Enemies: the attacker wants to touch weak ones; everyone fears strong stacks next to them.
      const adj = seen.filter((e) => distance(e.hex, hex) === 1);
      const threat = adj.reduce((s, e) => s + attackStrength(world, e, state), 0);
      const myDef = defenseStrength(world, u) * (1 + t.defenseShift * 0.3);
      const worn = u.steps <= 1 && type.maxSteps >= 3;
      // LAB: mission command. On the drive to the plan's objective, panzers in supply exploit through gaps instead of
      // shying away from every enemy beside the road: speed is their protection.
      const driving = side === 'german' && type.exploits && !!planPlace && state.turn <= LAB.driveUntilTurn && supplied.has(key) && !worn;
      v -= (threat / Math.max(1, myDef)) * style.caution * (exploit ? (driving ? LAB.driveExploitThreat : 1.5) : 1) * (worn ? 2.5 : 1);
      if (careful) {
        // Hard: also weigh enemies two hexes away, who could close in and counterattack.
        const near2 = seen.filter((e) => distance(e.hex, hex) === 2).reduce((s, e) => s + attackStrength(world, e, state), 0);
        // German armour on the opening drive takes the risk; everyone else stays wary.
        const bold = side === 'german' && type.exploits && state.turn <= 6;
        v -= (near2 / Math.max(1, myDef)) * (bold ? 0.1 : 0.35) * style.caution;
      }
      if (!exploit && type.attackPerStep > 0 && !worn) {
        const mech = type.exploits && world.rules.river.mechanizedNeedBridge;
        for (const e of adj) {
          if (mech && unbridgedRiver(world, state, hex, e.hex)) continue; // tanks can't attack over a river
          if (world.rules.unitTypes[e.type].movement === 0 && e.inSupply) continue; // forts are not worth touching
          v += style.aggression * (attackStrength(world, u, state) / Math.max(1, defenseStrength(world, e))) * 0.8;
        }
      }
      // The main thrust: German mobile units drive on the plan's objective, infantry follow.
      // A unit can have its own first objective from the plan (XIX Panzer on Sedan), until that place falls.
      const route = side === 'german' && state.turn <= 6 ? planOf(world, state, 'german')?.aiRoutes?.[u.id] : undefined;
      const routePlace = route ? world.scenario.places.find((p) => p.name === route && state.owners[hexKey(p.hex!)] !== 'german') : undefined;
      const aim = routePlace ?? planPlace;
      if (aim && type.attackPerStep > 0 && !worn) {
        const d = distance(hex, aim.hex!);
        v += (type.exploits ? (state.turn <= 6 ? 12 : 6) : 2.5) * style.aggression / (1 + d / 2);
        // Mission command: the panzers keep driving even when the goal is far off (a steady pull, not just near it).
        if (side === 'german' && type.exploits) v -= d * LAB.drivePull * style.aggression;
      }
      // Tempo: German mobile units that just sit on the opening drive, with nothing to hit, lose value.
      if (staying && side === 'german' && type.exploits && state.turn <= 6 && !exploit && !adj.some((e) => world.rules.unitTypes[e.type].movement > 0)) v -= 2;
      // Allied tanks are a mobile reserve: sit a few hexes behind the front, and pounce on exposed spearheads.
      if (side === 'allied' && type.exploits && type.attackPerStep > 0) {
        const mechBlock = (e: Unit) => world.rules.river.mechanizedNeedBridge && unbridgedRiver(world, state, hex, e.hex);
        if (exposedFoes.some((e) => distance(e.hex, hex) === 1 && !mechBlock(e))) v += 3.5 * (careful ? 1.3 : 1);
        // A weak enemy in reach is worth a counterattack too, not just a lone spearhead.
        else if (adj.some((e) => !mechBlock(e) && attackStrength(world, u, state) >= 1.2 * defenseStrength(world, e))) v += 2;
        else if (adj.length) v -= 2; // don't feed the tank reserve into the static line
        else if (myFront.length) {
          const df = nearestHex(hex, myFront);
          v -= Math.abs(df - 3) * 0.6;
        }
      }
      // LAB: blocking positions on the revealed German axis: ahead of the panzers, two hexes off, on good ground.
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
      if (side === 'allied' && type.attackPerStep > 0 && myFront.some((f) => distance(f, hex) <= 1)) {
        const near = liveUnits(state, side).filter((f) => f.id !== u.id && !world.rules.unitTypes[f.type].hq && distance(f.hex, hex) <= 2).length;
        v += 1.6 / (1 + near);
      }
      // Don't run far ahead of the rest of the army, where it can be cut off.
      const buddy = nearestFriendlyDistance(hex, u.id);
      if (buddy > 2) v -= (buddy - 2) * 0.9 * style.caution;
      // Without a seen enemy, drift toward the front line so the side keeps a line.
      if (!adj.length) v -= nearest(hex, seen) * 0.08 * style.aggression;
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

const handMoves = new WeakMap<GameState, { turn: number; n: number }>();
// LAB: which far-off Allied units must wait for orders this turn (see moveAll). Picked once per turn.
const frozenByState = new WeakMap<GameState, { turn: number; ids: Set<string> }>();
function alliedFrozen(world: World, state: GameState, seen: Unit[], breach: { hex: Hex; w: number }[], advHexes: Hex[], advRadius: number): Set<string> {
  const had = frozenByState.get(state);
  if (had && had.turn === state.turn) return had.ids;
  const far = liveUnits(state, 'allied').filter((u) => {
    const t = world.rules.unitTypes[u.type];
    if (t.hq || t.movement === 0 || t.attackPerStep <= 0) return false;
    if (nearest(u.hex, seen) <= 5) return false;
    return !advHexes.some((h) => distance(h, u.hex) <= advRadius); // the pre-planned move to the Dyle needs no new orders
  });
  const pull = (u: Unit) => breach.length ? Math.max(...breach.map((b) => b.w / (1 + distance(u.hex, b.hex) / 6))) : 0;
  far.sort((a, b) => pull(b) - pull(a));
  const n = state.turn <= LAB.alliedDoubtTurns ? LAB.alliedRedeploy[0] : LAB.alliedRedeploy[1];
  const ids = new Set(far.slice(n).map((u) => u.id));
  frozenByState.set(state, { turn: state.turn, ids });
  return ids;
}

// ---------- combat ----------
function fight(world: World, state: GameState, report: AiReport, minSuccess: number, difficulty: Difficulty): void {
  const side = state.side;
  // LAB: Allied command friction. French counterattacks needed orders from a slow chain of command, so the
  // Allied computer gets a small budget of deliberate attacks each turn (one while GQG still doubts the Ardennes,
  // turns 1-3), and attacks on a solid enemy need better odds. Hitting a cut-off, lone or disrupted unit is
  // a local initiative and doesn't need orders, so it is always allowed.
  const budget = side === 'allied' ? (state.turn <= LAB.alliedDoubtTurns ? 1 : 2) + (difficulty === 'hard' ? 1 : 0) : 99;
  let used = 0;
  const aims = side === 'german' ? germanAims(world, state) : [];
  for (let guard = 0; guard < 40; guard++) {
    const seen = seenEnemyUnits(world, state);
    let best: { defender: Unit; attackers: Unit[]; value: number; local: boolean } | null = null;
    for (const e of seen) {
      const all = eligibleAttackers(world, state, e).filter((a) => !world.rules.unitTypes[a.type].hq);
      if (!all.length) continue;
      // Try the full group, the group without its weakest member (to save units for other attacks),
      // and the group without worn-out units (one step left), which should rest rather than die.
      const groups = [all];
      const fresh = all.filter((a) => !(a.steps <= 1 && world.rules.unitTypes[a.type].maxSteps >= 3));
      if (fresh.length && fresh.length < all.length) groups.push(fresh);
      if (all.length > 1) groups.push([...all].sort((a, b) => attackStrength(world, b, state) - attackStrength(world, a, state)).slice(0, -1));
      const exposed = !e.inSupply || isExposed(world, state, e) || state.effects.some((x) => x.kind === 'disrupt' && x.unitId === e.id);
      const place = placeAt(world, e.hex);
      // A city of our own the enemy has just taken is worth a deliberate effort to win back.
      const retake = !!place && place.owner === side && place.vp >= 2;
      const local = exposed;
      if (side === 'allied' && !local && used >= budget) continue;
      for (const g of groups) {
        const p = previewCombat(world, g, e, state, { viewer: state.side });
        const good = p.outcomes.filter((o) => o.result !== 'AL' && o.result !== 'NE').reduce((s, o) => s + o.chance, 0);
        // Panzers are precious: an all-armour attack at 3:2 or worse needs better luck to be worth it.
        const allMech = g.every((a) => world.rules.unitTypes[a.type].exploits);
        const pricey = allMech && side === 'german' && /^(1:3|1:2|1:1|3:2)$/.test(p.columnLabel) ? 1 : 0;
        const deliberate = side === 'allied' && !local && !retake ? LAB.alliedSolidOddsExtra : 0;
        const onAim = aims.some((h) => hexKey(h) === hexKey(e.hex));
        if (good < minSuccess - (exposed ? 1 : 0) + pricey + deliberate - (onAim ? LAB.aimOddsRelax : 0)) continue;
        // Forts: never chip away at one below 3:1 unless it is cut off; they don't retreat and rarely break.
        const fort = world.rules.unitTypes[e.type].movement === 0;
        if (fort && e.inSupply && p.column < world.rules.combat.columns.findIndex((c) => c.label === '3:1')) continue;
        const ev = p.outcomes.reduce((s, o) => s + o.chance * RESULT_VALUE[o.result], 0) / 6;
        const wornIn = g.filter((a) => a.steps <= 1 && world.rules.unitTypes[a.type].maxSteps >= 3).length;
        // On the battle's very last move a city taken doesn't count (no reply possible), so only losses matter then.
        const lastMove = state.turn >= world.scenario.turns && state.side !== world.scenario.firstSide;
        // LAB: Schwerpunkt. German attacks on the road to the plan's objective come first, so the effort is massed there.
        const focus = aims.some((h) => distance(h, e.hex) <= 2) ? LAB.germanFocusBonus : 0;
        const value = ev * (1 + e.steps * 0.2) + (place && !lastMove ? place.vp * 0.3 : 0) + (exposed ? 0.5 : 0) - g.length * 0.05 - wornIn * 0.4 + focus;
        if (value > 0 && (!best || value > best.value)) best = { defender: e, attackers: g, value, local };
      }
    }
    if (!best) return;
    const target = best.defender;
    const out = attack(world, state, best.attackers.map((a) => a.id), target.id);
    if (!out) return;
    if (!best.local) used++;
    if (out.hexVacated) {
      // LAB: advance only when it pays. Weigh what the empty hex is worth (a city, a river crossing, ground toward
      // the objective) against the counterattack the advancing unit would face there, and pick the best unit for it.
      const pick = LAB.advanceCheck ? chooseAdvance(world, state, best.attackers, out.hexVacated, aims)
        : best.attackers.filter((a) => a.onMap && world.rules.unitTypes[a.type].movement > 0).sort((a, b) => attackStrength(world, b, state) - attackStrength(world, a, state))[0];
      if (pick) {
        const from: Hex = [...pick.hex] as Hex;
        if (advanceAfterCombat(world, state, pick.id, out.hexVacated)) report.moves.push({ unitId: pick.id, from, to: out.hexVacated });
      }
    }
  }
}

// LAB: tuning knobs for the lab AI, kept together so sims can try values.
export const LAB = {
  alliedDoubtTurns: 3, // turns GQG treats the Ardennes as a feint: slow Allied reactions
  alliedSolidOddsExtra: 1, // extra good results (of 6) the Allies need to attack a unit that is not exposed
  alliedRedeploy: [1, 3] as [number, number], // far-off Allied units allowed to redeploy per turn: during doubt, after
  germanFocusBonus: 0.6,
  aimOddsRelax: 1, // fewer good results (of 6) the Germans need to attack the plan's objective itself
  advanceCheck: true, // false = advance with the strongest attacker as the old AI does
  saveOrders: false, // save Stuka and Schwerpunkt while the panzers close in on the objective
  alliedHandMoves: 99, // Allied units that may move each turn outside the pre-planned advance (round 11 design: 6)
  saveRange: 13,
  driveUntilTurn: 10, // turns German armour drives boldly on the plan's objective
  driveExploitThreat: 1.5, // threat weight for driving panzers in the exploit phase (old AI: 1.5 for everyone)
  drivePull: 0.6, // steady pull per hex toward the plan's objective (old AI: 0.6) // hexes from the objective at which German armour starts saving orders for the assault
  setPieceBonus: 0, // order value added for cracking the plan's objective when German units are at its gates
  axisWeight: 2.5, // how much more an Allied reserve cares about places on the revealed German axis
  advanceCaution: { german: 0.7, allied: 1.3 } as Record<Side, number>,
};

// Where the German computer is driving: the plan's current objective plus each unit route still open.
function germanAims(world: World, state: GameState): Hex[] {
  const out: Hex[] = [];
  const t = state.aiPlan ? world.scenario.places.find((p) => p.name === state.aiPlan!.target)?.hex : undefined;
  if (t) out.push(t);
  if (state.turn <= 6) for (const r of Object.values(planOf(world, state, 'german')?.aiRoutes ?? {})) {
    const p = world.scenario.places.find((x) => x.name === r);
    if (p && state.owners[hexKey(p.hex!)] !== 'german') out.push(p.hex!);
  }
  return out;
}

// LAB: the advance-after-combat check the AI specialist asked for.
function chooseAdvance(world: World, state: GameState, attackers: Unit[], hex: Hex, aims: Hex[]): Unit | undefined {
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
    if (place && state.owners[hexKey(hex)] !== side && !lastMove) gain += 1 + place.vp * 0.8;
    if (riverBetween(world, u.hex, hex)) gain += 1.2;
    if (aims.length) {
      const before = Math.min(...aims.map((a) => distance(a, u.hex))), after = Math.min(...aims.map((a) => distance(a, hex)));
      if (after < before) gain += type.exploits ? 1.2 : 0.6;
    }
    gain += t.defenseShift * 0.3;
    // Risk: enemy strength able to hit the hex next turn against what this unit can hold.
    const adj = seen.filter((e) => e.id && distance(e.hex, hex) === 1).reduce((s, e) => s + attackStrength(world, e, state), 0);
    const near2 = seen.filter((e) => distance(e.hex, hex) === 2 && world.rules.unitTypes[e.type].movement > 0).reduce((s, e) => s + attackStrength(world, e, state), 0);
    const def = defenseStrength(world, u) * (1 + t.defenseShift * 0.3);
    const friends = liveUnits(state, side).filter((f) => f.id !== u.id && !world.rules.unitTypes[f.type].hq && distance(f.hex, hex) === 1).length;
    const worn = u.steps <= 1 && type.maxSteps >= 3;
    let risk = (adj + near2 * 0.35) / Math.max(1, def) - friends * 0.35;
    if (!supplied) risk += 3;
    if (worn) risk += 1.5;
    // German armour on the opening drive accepts more risk: speed is its protection.
    const bold = side === 'german' && type.exploits && state.turn <= 6 ? 0.6 : 1;
    const v = gain - Math.max(0, risk) * LAB.advanceCaution[side] * bold;
    if (v > 0 && (!best || v > best.v)) best = { u, v };
  }
  return best?.u;
}

// ---------- round 10: defence orders, preparation and probes ----------
// Stand fast in victory-point cities that still have a supply line, and on about a quarter of other
// front-line regulars at random, so players can't read it.
function setDefenceOrders(world: World, state: GameState, rand: () => number): void {
  const side = state.side;
  const foes = liveUnits(state, enemyOf(side));
  for (const u of liveUnits(state, side)) {
    const t = world.rules.unitTypes[u.type];
    if (t.hq || t.movement === 0 || !canStandFast(u)) { u.defenceOrder = 'normal'; continue; }
    const place = placeAt(world, u.hex);
    const front = foes.some((e) => distance(e.hex, u.hex) <= 2);
    u.defenceOrder = (place && place.vp > 0 && u.inSupply && front) || (front && rand() < 0.25) ? 'standFast' : 'normal';
  }
}

// Prepare when a target that stays put has thick armour or a fire plan, and preparing gains 2 steps or more.
function prepareAttacks(world: World, state: GameState): void {
  const T = tr(world);
  let done = 0;
  for (const e of seenEnemyUnits(world, state)) {
    if (done >= 2) break;
    const gain = T.preparedShift + (hasTrait(e, 'thickArmour') && traitsKnown(state, state.side, e) ? T.thickArmourShift : 0) + (hasFirePlan(world, state, e) ? T.firePlanShift : 0);
    if (gain < 2) continue;
    const u = liveUnits(state, state.side).filter((a) => canPrepare(world, state, a, e) && !world.rules.unitTypes[a.type].hq && a.steps >= 2)
      .sort((a, b) => attackStrength(world, b, state) - attackStrength(world, a, state))[0];
    if (u && markPreparing(world, state, u, e)) {
      state.log.push({ turn: state.turn, side: state.side, text: `${u.name} prepares an attack on ${e.name}.` });
      done++;
    }
  }
}

// At most one probe a turn, at an unknown unit near what the computer is aiming for.
function probeOnce(world: World, state: GameState): void {
  const aim = state.side === 'german' && state.aiPlan ? world.scenario.places.find((p) => p.name === state.aiPlan!.target)?.hex : undefined;
  for (const e of seenEnemyUnits(world, state)) {
    if (traitsKnown(state, state.side, e)) continue;
    if (aim ? distance(e.hex, aim) > 3 : !placeAt(world, e.hex)) continue;
    const prober = eligibleAttackers(world, state, e).filter((a) => a.steps >= 3 && !world.rules.unitTypes[a.type].hq)[0];
    if (!prober) continue;
    attack(world, state, [prober.id], e.id, 'probe');
    return;
  }
}

// Plays both sides to the end. Used by tests and balance checks.
export function playOut2(world: World, state: GameState, difficulty: Difficulty = 'normal', maxTurns = 99): void {
  let guard = 0;
  while (!state.gameOver && guard++ < maxTurns * 2) {
    runAiTurn2(world, state, difficulty);
  }
  if (!state.gameOver) endTurn(world, state);
}
