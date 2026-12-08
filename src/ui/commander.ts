// Commander play ("Command the front", first playable): the player sets a few operations (an army, a job, a target
// place, how hard to push) and the staff (src/engine/ai-staff.ts) plays the turn with the computer's own brain.
// A turn is Plan (arrows on the map, a card per operation), Watch (the staff's turn, then the enemy's, as films) and
// Debrief (one line per operation from staffNotes). Units in no operation hold. Design and API notes:
// /mnt/project-files/designs/engine-api/operations.md; the doc: https://claude.ai/artifact/X1f6nJJznB7PV2fgjoN78d
//
// This file holds the plain logic (no DOM): the opening plan as operations, the next stage of an army's plan once its
// place falls, the words for jobs and pushes. Drawing and the cards live in commander-ui.ts.
import { hexKey } from '../engine/hex';
import { planOf } from '../engine/plans';
import type { GameState, OpJob, Operation, PlanDef, Push, Scenario, Side } from '../engine/types';
import type { World } from '../engine/world';

// A later stage of the same army's plan ("Break through at Sedan", then "Race to the sea"): it takes over once the
// operation's place is ours.
export interface OpStage { job: OpJob; target: string; name: string }
export type CmdOp = Operation & { army?: string; next?: OpStage[] };

export const JOBS: OpJob[] = ['breakthrough', 'take', 'pin', 'hold', 'fallBack'];
export const PUSHES: Push[] = ['careful', 'steady', 'allout'];

export const JOB_WORDS: Record<OpJob, { label: string; verb: string; tip: string }> = {
  breakthrough: { label: 'Break through', verb: 'Break through to', tip: 'Tanks lead and drive for the place; the rest widen the gap.' },
  take: { label: 'Take', verb: 'Take', tip: 'Move on the place and take it.' },
  pin: { label: 'Pin', verb: 'Pin them at', tip: 'Press the enemy there and keep them busy, at low cost.' },
  hold: { label: 'Hold', verb: 'Hold at', tip: 'Stay put and give no ground. Fights only at good odds.' },
  fallBack: { label: 'Fall back', verb: 'Fall back to', tip: 'Pull back to the place. Attacks only for a sure thing.' },
};
export const PUSH_WORDS: Record<Push, { label: string; tip: string }> = {
  careful: { label: 'Careful', tip: 'Closes up and keeps supplied. Attacks only at good odds. Slower, fewer losses.' },
  steady: { label: 'Steady', tip: 'As the computer plays: balanced speed and losses.' },
  allout: { label: 'All-out', tip: 'Drives hard for the place and pursues. Fastest, but costs more and leaves flanks open.' },
};

// Commander play is on when the player's side has operations (they are saved with the game).
export const commanderGame = (game: GameState | null | undefined, me: Side): boolean => !!game?.ops?.some((o) => o.side === me);
// Offered for the France campaign as Germany against the computer (the first playable; the staff's sims gates were run there).
export const commanderAvailable = (scn: Pick<Scenario, 'formations' | 'plans'> | null | undefined, side: Side | 'both'): boolean =>
  side === 'german' && !!scn?.formations?.length && !!scn.plans?.german?.some((p) => p.historical && p.operations?.length);

// The plans the staff is offered for, the historical one first. All three German plans, as written: the staff plays
// each about as well as the computer (AI PR 145; Gelb I after history PR 147 put Holland before Antwerp: 53.3 vs 52.2).
export function commanderPlans(scn: Pick<Scenario, 'formations' | 'plans'> | null | undefined, side: Side | 'both'): PlanDef[] {
  if (!commanderAvailable(scn, side)) return [];
  const list = (scn!.plans!.german ?? []).filter((p) => p.operations?.length);
  return [...list.filter((p) => p.historical), ...list.filter((p) => !p.historical)];
}

export const opsOf = (game: GameState, side: Side): CmdOp[] => (game.ops ?? []).filter((o) => o.side === side) as CmdOp[];

// The opening plan as operations: one per army the plan names (an army named twice gets the later stage as `next`),
// the plan's first breakthrough as the main effort, and everyone else in one operation that the staff aims itself.
export function opsFromPlan(world: World, game: GameState, side: Side): CmdOp[] {
  const plan = planOf(world, game, side);
  const unitsOf = (army: string) => world.scenario.units.filter((u) => u.side === side && u.army === army).map((u) => u.id);
  const ops: CmdOp[] = [];
  for (const po of plan?.operations ?? []) {
    // The plan as written (AI PR 145: hold marches to its place and guards it; pin takes towns on the way but not
    // the one it pins). GitHub sims, Known, Hard Allies, 144 campaigns: as written 46.4, the old mapping (hold armies
    // follow up, pins take) 44.9, the computer without its bonus point 49.1.
    const job = (JOBS as string[]).includes(po.job) ? (po.job as OpJob) : 'take';
    const prev = ops.find((o) => o.army === po.army);
    if (prev) { (prev.next ??= []).push({ job, target: po.place, name: po.name }); continue; }
    const ids = unitsOf(po.army);
    if (!ids.length) continue;
    ops.push({ id: `op-${po.army}`, side, job, target: po.place, unitIds: ids, push: 'steady', name: po.name, army: po.army });
  }
  const used = new Set(ops.flatMap((o) => o.unitIds));
  const rest = world.scenario.units.filter((u) => u.side === side && !used.has(u.id));
  // Everyone else, aimed by the staff as the computer aims its own units: tanks break through where it sees a gap,
  // the rest follow up (the Allies hold).
  const tanks = side === 'german' ? rest.filter((u) => world.rules.unitTypes[u.type].exploits && !world.rules.unitTypes[u.type].hq).map((u) => u.id) : [];
  const others = rest.filter((u) => !tanks.includes(u.id)).map((u) => u.id);
  if (tanks.length) ops.push({ id: 'op-tanks', side, job: 'breakthrough', target: 'auto', unitIds: tanks, push: 'steady', name: 'Other tanks: break through where the staff sees a gap' });
  if (others.length) ops.push({ id: 'op-rest', side, job: side === 'german' ? 'take' : 'hold', target: 'auto', unitIds: others, push: 'steady', name: side === 'german' ? 'Everyone else follows up' : 'Everyone else holds' });
  const main = ops.find((o) => o.job === 'breakthrough') ?? ops[0];
  if (main) main.main = true;
  return ops;
}

// Before a plan: an operation whose place is ours moves on to its army's next stage. Returns what changed, in words.
export function advanceStages(world: World, game: GameState, side: Side): string[] {
  const said: string[] = [];
  for (const op of opsOf(game, side)) {
    while (op.next?.length && typeof op.target === 'string' && op.target !== 'auto') {
      const p = world.scenario.places.find((x) => x.name === op.target);
      if (!p?.hex || game.owners[hexKey(p.hex)] !== side) break;
      const st = op.next.shift()!;
      said.push(`${op.target} is ours: "${st.name}" starts, for ${st.target}.`);
      op.job = st.job; op.target = st.target; op.name = st.name;
      if (!op.next.length) delete op.next;
    }
    // Its place taken and no stage left: the army follows up, aimed by the staff, rather than sit on its prize
    // (sims: armies left on a taken place cost about 10 campaign points).
    if (!op.next?.length && op.job !== 'hold' && op.job !== 'fallBack' && typeof op.target === 'string' && op.target !== 'auto') {
      const p = world.scenario.places.find((x) => x.name === op.target);
      if (p?.hex && game.owners[hexKey(p.hex)] === side) {
        said.push(`${op.target} is ours: ${armyLabel(world, op)} follows up, aimed by the staff.`);
        op.target = 'auto'; op.job = 'take'; op.name = `Follow up from ${p.name}`;
      }
    }
  }
  return said;
}

// The army an operation belongs to, as the map writes it ("Kleist's tanks", "18th Army"), or its name.
export function armyLabel(world: World, op: CmdOp): string {
  const f = op.army ? world.scenario.formations?.find((x) => x.id === op.army) : undefined;
  if (!f) return op.id === 'op-tanks' ? 'the other tanks' : op.id === 'op-rest' ? 'everyone else' : (op.name ?? 'the operation');
  const pz = f.name.match(/^Panzergruppe (\w+)/);
  return pz ? `${pz[1]}'s tanks` : f.name;
}
