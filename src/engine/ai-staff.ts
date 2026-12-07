// Commander play ("Command the front"): the staff turns a commander's operations into unit moves and attacks.
// The player (or the computer) sets a few operations: a job, a target place, how hard to push; the staff moves every
// unit with the same brain as the computer opponent (ai.ts), each unit acting by its operation's style.
//
// API notes: /mnt/project-files/designs/engine-api/operations.md. The Operation shape lives here until the engine lane
// moves it into types.ts; keep the two in step.
import { type AiAttack, type AiMove, type AiReport, runAiTurn, withOps } from './ai';
import { eligibleAttackers, previewCombat } from './combat';
import type { CommanderKnobs } from './commanders';
import { type Hex, distance, hexKey, neighbors } from './hex';
import { tr, wears } from './tactics';
import type { GameState, Side, Unit } from './types';
import { type World, enemyOf, liveUnits, riverBetween, unbridgedRiver } from './world';

export type OpJob = 'breakthrough' | 'pin' | 'take' | 'hold' | 'fallBack';
export type Push = 'careful' | 'steady' | 'allout';
export type OpWhen = { kind: 'now' } | { kind: 'turn'; turn: number } | { kind: 'after'; place: string };

export interface Operation {
  id: string;
  side: Side;
  job: OpJob;
  // A place name, a hex, or 'auto': the staff picks the target each turn (the computer's own plan, re-aimed as it goes).
  target: string | Hex | 'auto';
  unitIds: string[];
  push: Push;
  when?: OpWhen; // default: now
  until?: number; // last turn the operation runs; after it, its units hold
  support?: string[]; // order ids the staff may spend for it (not used yet)
  main?: boolean; // the side's main effort
  name?: string; // codename, text only
}

// How hard to push, as changes to the commander's knobs (ai.ts styleOf). Steady is the computer as it plays today.
// Multipliers apply to aggression, caution, supplyRisk, riskReserve, advance and pursuit; oddsShift is added to the
// good results (of 6) an attack needs.
export const PUSH_KNOBS: Record<Push, Partial<CommanderKnobs>> = {
  careful: { aggression: 0.75, caution: 1.4, oddsShift: 1, supplyRisk: 1.8, riskReserve: 1.4, advance: 1.5, pursuit: 1.5 },
  steady: {},
  allout: { aggression: 1.5, caution: 0.55, oddsShift: -1, supplyRisk: 0.4, riskReserve: 0.6, advance: 0.5, pursuit: 0.5 },
};

// A unit's knobs under an operation: its commander's knobs changed by the push. Hold always fights at the careful bar.
// A unit falling back attacks only for a sure thing (two more good results than careful).
export function pushKnobs(base: CommanderKnobs, op: Operation): CommanderKnobs {
  const back = op.job === 'fallBack';
  const p = PUSH_KNOBS[op.job === 'hold' || back ? 'careful' : op.push];
  if (!Object.keys(p).length) return base;
  const mul = (k: 'aggression' | 'caution' | 'supplyRisk' | 'riskReserve' | 'advance' | 'pursuit') => base[k] * (p[k] ?? 1);
  return { ...base, aggression: mul('aggression'), caution: mul('caution'), supplyRisk: mul('supplyRisk'), riskReserve: mul('riskReserve'),
    advance: mul('advance'), pursuit: mul('pursuit'), oddsShift: base.oddsShift + (p.oddsShift ?? 0) + (back ? 2 : 0) };
}

// Whether an operation runs this turn. Before its start (or after `until`) its units hold.
export function opActive(world: World, state: GameState, op: Operation): boolean {
  if (op.until !== undefined && state.turn > op.until) return false;
  const w = op.when ?? { kind: 'now' };
  if (w.kind === 'turn') return state.turn >= w.turn;
  if (w.kind === 'after') {
    const p = world.scenario.places.find((x) => x.name === w.place);
    return !!p?.hex && state.owners[`${p.hex[0]},${p.hex[1]}`] === op.side;
  }
  return true;
}

// The opening plan as operations: the computer's own plan, so a staff turn with these plays exactly as the computer
// would. German: the armour drives for the plan's objective (re-aimed by the staff), the rest take ground behind it.
// Allied: one operation for the whole army (the Dyle advance, then answering the breach), as the computer plays it.
export function defaultOps(world: World, state: GameState, side: Side): Operation[] {
  const units = liveUnits(state, side);
  if (side === 'german') {
    const armour = units.filter((u) => world.rules.unitTypes[u.type].exploits).map((u) => u.id);
    const rest = units.filter((u) => !world.rules.unitTypes[u.type].exploits).map((u) => u.id);
    return [
      { id: 'g-main', side, job: 'breakthrough', target: 'auto', unitIds: armour, push: 'steady', main: true },
      { id: 'g-follow', side, job: 'take', target: 'auto', unitIds: rest, push: 'steady' },
    ];
  }
  return [{ id: 'a-front', side, job: 'take', target: 'auto', unitIds: units.map((u) => u.id), push: 'steady', main: true }];
}

// What the staff did, for the film and the debrief: its moves, then its attacks.
export type StaffAction = ({ kind: 'move' } & AiMove) | ({ kind: 'attack' } & AiAttack);
// A moment the staff stops for the commander (a reserve to commit, a general's request). None yet.
export interface Crisis { turn: number; reason: string; opId?: string }
export type StaffReport = AiReport & { actions: StaffAction[]; pauses: Crisis[] };

// The staff always plays at full strength, whatever the game's difficulty (that changes only the enemy): the Hard
// computer's judgement, without the extra command point Hard gives the computer.
export const STAFF_LEVEL = { bonusCp: 0 };

// Plays the side to move for one turn under the given operations. Units in no operation hold.
export function runStaffTurn(world: World, state: GameState, side: Side, ops: Operation[]): StaffReport {
  if (state.side !== side) throw new Error(`runStaffTurn: it is ${state.side}'s turn, not ${side}'s`);
  const rep = withOps(ops.filter((o) => o.side === side), () => runAiTurn(world, state, 'hard', STAFF_LEVEL));
  const actions: StaffAction[] = [...rep.moves.map((m) => ({ kind: 'move' as const, ...m })), ...rep.attacks.map((a) => ({ kind: 'attack' as const, ...a }))];
  return { ...rep, actions, pauses: [] };
}

// Staff notes: one plain line per operation after a turn, from the staff's own checks. An operation that has not reached
// its place says what stopped it (supply, a river with no bridge, an enemy it can't beat, worn-out units).
export type StaffNoteKind = 'reached' | 'onWay' | 'noSupply' | 'river' | 'heldUp' | 'worn' | 'waiting' | 'finished' | 'holding' | 'gone' | 'choosing';
export interface StaffNote { opId: string; kind: StaffNoteKind; text: string; hex?: Hex }

const placeName = (world: World, hex: Hex, within = 2) => {
  let best: { name: string; d: number } | undefined;
  for (const p of world.scenario.places) {
    if (!p.hex) continue;
    const d = distance(p.hex, hex);
    if (d <= within && (!best || d < best.d)) best = { name: p.name, d };
  }
  return best ? (best.d === 0 ? `at ${best.name}` : `near ${best.name}`) : '';
};
const goodResults = (p: { outcomes: { result: string; chance: number }[] }) => p.outcomes.filter((o) => o.result !== 'AL' && o.result !== 'NE').reduce((t, o) => t + o.chance, 0);

export function staffNotes(world: World, state: GameState, side: Side, ops: Operation[]): StaffNote[] {
  const out: StaffNote[] = [];
  const place = (n: string) => world.scenario.places.find((p) => p.name === n);
  for (const op of ops.filter((o) => o.side === side)) {
    const note = (kind: StaffNoteKind, text: string, hex?: Hex) => out.push({ opId: op.id, kind, text, ...(hex ? { hex } : {}) });
    if (op.until !== undefined && state.turn > op.until) { note('finished', `Finished on turn ${op.until}; its units hold.`); continue; }
    if (!opActive(world, state, op)) {
      const w = op.when;
      note('waiting', w?.kind === 'turn' ? `Starts on turn ${w.turn}.` : w?.kind === 'after' ? `Starts once ${w.place} is ours.` : 'Waiting.');
      continue;
    }
    const units = op.unitIds.map((id) => state.units.find((u) => u.id === id)).filter((u): u is Unit => !!u && u.onMap && u.steps > 0 && !world.rules.unitTypes[u.type].hq);
    if (!units.length) { note('gone', 'No units left.'); continue; }
    if (op.job === 'hold') { note('holding', 'Holding the line.'); continue; }
    const name = op.target === 'auto' ? (side === 'german' && op.main ? state.aiPlan?.target : undefined) : typeof op.target === 'string' ? op.target : undefined;
    const tgt = op.target !== 'auto' && typeof op.target !== 'string' ? op.target : name ? place(name)?.hex : undefined;
    if (!tgt) { note('choosing', 'The staff picks targets as it goes.'); continue; }
    const label = name ?? 'the target';
    if (state.owners[hexKey(tgt)] === side || (op.job === 'fallBack' && units.some((u) => distance(u.hex, tgt) <= 1))) {
      note('reached', op.job === 'fallBack' ? `Back at ${label}.` : `${label} is ours.`, tgt);
      continue;
    }
    const lead = [...units].sort((a, b) => distance(a.hex, tgt) - distance(b.hex, tgt))[0];
    const d = distance(lead.hex, tgt);
    const where = placeName(world, lead.hex);
    if (!lead.inSupply) { note('noSupply', `${lead.name} is out of supply${where ? ` ${where}` : ''}, ${d} hexes from ${label}.`, lead.hex); continue; }
    if (wears(world, lead) && (lead.wear ?? 0) >= tr(world).wearLimit) { note('worn', `${lead.name} is worn out and must rest a turn, ${d} hexes from ${label}.`, lead.hex); continue; }
    const ahead = neighbors(lead.hex, world.cols, world.rows).filter((n) => distance(n, tgt) < d);
    const blocked = ahead.filter((n) => unbridgedRiver(world, state, lead.hex, n));
    if (ahead.length && blocked.length === ahead.length) {
      const river = riverBetween(world, lead.hex, blocked[0]);
      note('river', `No bridge over the ${river ?? 'river'} in front of ${lead.name}${where ? ` ${where}` : ''}.`, lead.hex);
      continue;
    }
    const foes = liveUnits(state, enemyOf(side)).filter((e) => ahead.some((n) => n[0] === e.hex[0] && n[1] === e.hex[1]));
    if (foes.length) {
      // The best attack the staff could make on the enemy in the way, by the side's own view.
      const tries = foes.map((e) => ({ e, p: previewCombat(world, eligibleAttackers(world, state, e), e, state, { viewer: side }) }));
      const best = tries.sort((a, b) => goodResults(b.p) - goodResults(a.p))[0];
      if (goodResults(best.p) < 3) {
        note('heldUp', `${best.e.name} holds the way${where ? ` ${where}` : ''}; the best odds, ${best.p.columnLabel}, are too poor to attack.`, best.e.hex);
        continue;
      }
    }
    note('onWay', `${d} hex${d === 1 ? '' : 'es'} to go to ${label}.`, lead.hex);
  }
  return out;
}
