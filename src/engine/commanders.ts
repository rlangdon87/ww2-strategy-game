// Round 11d: the computer's commander. Each commander has a style, a set of small knobs on the computer's weights
// (ai.ts reads them), and a signature move that the log tags when it fires. Commanders change how the computer plays,
// not how strong it is: the default commander of each side has neutral knobs (the computer as it was before), and the
// others were checked in AI-vs-AI sims to stay within about two points of it on average.
import type { Commander, CommanderStyleId, GameState, Side } from './types';
import type { World } from './world';

export interface CommanderKnobs {
  aggression: number; // multiplies the side's aggression (closing on enemies and objectives)
  caution: number; // multiplies the side's caution (fear of strong stacks, good ground): lower takes more risks
  oddsShift: number; // added to the good results (of 6) it needs before attacking
  prepares: number; // added to the Prepared attacks it marks each turn (prepared rather than hasty)
  supplyRisk: number; // multiplies the penalty for moving out of supply (a bold commander outruns his supply)
  reserveRange: number; // Allied tanks wait this many hexes behind the front as a mobile reserve
  pounce: number; // multiplies how much Allied tanks want to counterattack exposed or weak enemies
  doubt: number; // added to the turns the Allied computer treats the Ardennes as a feint (slow to react)
  strike: number; // known results: the least result value (ai.ts RESULT_VALUE) an Allied strike at a spearhead must reach
  strikes: number; // how many strikes at spearheads the Allied computer may plan in one turn
  riskReserve: number; // multiplies the chance of a hidden reserve the computer allows for when it judges an attack
  holdReserves: number; // known results: before this turn it keeps its reserves where they are (unless touching the enemy)
  pursuit: number; // multiplies the least value a pursuit hex must have (lower: pursues further)
  advance: number; // multiplies the caution of an advance after combat (lower: advances into more danger)
  focusTurns: number; // up to this turn, tanks only attack within 2 hexes of the point of main effort (or a cut-off enemy)
  drive: number; // multiplies the pull of the objective on mobile units, and how little they care for enemies off their road
}

export const NEUTRAL_KNOBS: CommanderKnobs = { aggression: 1, caution: 1, oddsShift: 0, prepares: 0, supplyRisk: 1, reserveRange: 3, pounce: 1, doubt: 0, strike: 1, strikes: 1, riskReserve: 1, holdReserves: 0, pursuit: 1, advance: 1, focusTurns: 0, drive: 1 };

// Sims (AI v AI Hard, known results, round 12, tools/ai-sims; score change against the default commander, + is better
// for Germany): Guderian -4 in the campaign (36 games; he loses about 27% more steps) and +1.4 in the quick battle
// (40 games); de Gaulle +4 (he attacks about 22% more often) and -0.5. A campaign figure is only good to about +-7
// points, the quick battle's to about +-0.6.
export const COMMANDER_STYLES: Record<CommanderStyleId, CommanderKnobs> = {
  // Methodical: one point of main effort, massed before it attacks. The German computer as it was, except that up to
  // turn 4 his tanks attack only at the point of main effort; his signature (ai.ts) makes the first big massed
  // Schwerpunkt count double.
  methodical: { ...NEUTRAL_KNOBS, focusTurns: 4 },
  // Rigid: slow to read the real axis, then holds every line. The Allied computer as it was, except that until turn 3
  // (or until the German plan is known) he keeps his reserves where they stand and his tanks don't race off to garrison
  // towns behind the front; his signature (ai.ts) orders the line to stand fast and rails reserves in once the German
  // axis is known. (Quick battle, Hard: Montcornet falls on turn 2 in about half the games against him, none against
  // de Gaulle, as Kempf reached it on 16 May 1940.)
  rigid: { ...NEUTRAL_KNOBS, holdReserves: 3 },
  // Bold: fast, takes risks and outruns his supply; hasty attacks rather than set-pieces, attacks into a possible
  // hidden reserve, pursues further.
  bold: { ...NEUTRAL_KNOBS, aggression: 1.2, caution: 0.8, prepares: -1, supplyRisk: 0.5, riskReserve: 0.6, pursuit: 0.5, advance: 0.7 },
  // Counterpuncher: throws his armour at any panzer that runs ahead of its support, even for a Pushed back. (Two strikes
  // a turn made him 15 points stronger than Gamelin in the campaign sims, so it stays one. Keeping the tanks 4 hexes
  // back instead of 3 cost the Allies about 9 points, so the reserve distance stays as it was.)
  counterpuncher: { ...NEUTRAL_KNOBS, pounce: 1.4, strike: 0.6, aggression: 1.1 },
};

// Round 12 AI, for the start screen ("how he plays"): one line per style, measured in computer-vs-computer sims
// (tools/ai-sims). The screens lane shows it under the commander's blurb.
export const COMMANDER_PLAY: Record<CommanderStyleId, string> = {
  methodical: 'Masses his panzers at one point of main effort: until turn 4 his tanks attack nowhere else, and his first big massed attack counts double.',
  bold: 'Attacks more often and drives deeper, even past a possible hidden reserve, and loses about a quarter more strength doing it.',
  rigid: 'Keeps his reserves and tanks where they stand until turn 3 or until he sees the German axis; then the whole line stands fast and reserves come by rail.',
  counterpuncher: 'Strikes at any panzer that runs ahead of its support, even for a small gain: about a fifth more attacks than Gamelin.',
};

// The commander the computer plays for a side: the one chosen in the game options, else the scenario's default.
export function commanderOf(world: World, state: GameState, side: Side): Commander | undefined {
  const want = state.options?.commanders?.[side];
  const def = world.scenario.sides[side].commander;
  if (want) {
    const pick = world.scenario.commanders?.[side]?.find((c) => c.id === want) ?? (def?.id === want ? def : undefined);
    if (pick) return pick;
  }
  return def;
}

export const knobsOf = (world: World, state: GameState, side: Side): CommanderKnobs => {
  const c = commanderOf(world, state, side);
  return c ? COMMANDER_STYLES[c.style] ?? NEUTRAL_KNOBS : NEUTRAL_KNOBS;
};

export const signatureFired = (state: GameState, side: Side) => !!state.signatures?.some((s) => s.side === side);

// Marks the signature move: once per game per side. Writes a log entry tagged 'signature' (the UI's cue for the
// commander card) and records it in state.signatures. Returns false if it already fired or there is no commander.
export function fireSignature(world: World, state: GameState, side: Side, detail?: string): boolean {
  const c = commanderOf(world, state, side);
  if (!c || signatureFired(state, side)) return false;
  (state.signatures ??= []).push({ side, commander: c.id, turn: state.turn });
  state.log.push({ turn: state.turn, side, text: `${c.name}: ${c.signature.name}.${detail ? ` ${detail}` : ''}`, tag: 'signature', commander: c.id });
  return true;
}
