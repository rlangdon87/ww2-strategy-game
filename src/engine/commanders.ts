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
}

export const NEUTRAL_KNOBS: CommanderKnobs = { aggression: 1, caution: 1, oddsShift: 0, prepares: 0, supplyRisk: 1, reserveRange: 3, pounce: 1, doubt: 0 };

// Sims (AI against AI, see the round 11d PR): bold and counterpuncher averages stay within about 2 points of the
// neutral default in both scenarios.
export const COMMANDER_STYLES: Record<CommanderStyleId, CommanderKnobs> = {
  // Methodical: one point of main effort, massed before it attacks. This is the German computer as it was.
  methodical: NEUTRAL_KNOBS,
  // Rigid: slow to read the real axis, then holds every line. This is the Allied computer as it was.
  rigid: NEUTRAL_KNOBS,
  // Bold: fast, takes risks and outruns his supply; hasty attacks rather than set-pieces.
  bold: { ...NEUTRAL_KNOBS, aggression: 1.2, caution: 0.8, prepares: -1, supplyRisk: 0.5 },
  // Counterpuncher: keeps the armour back as a reserve and throws it at any panzer that runs ahead; reads the axis sooner.
  counterpuncher: { ...NEUTRAL_KNOBS, reserveRange: 4, pounce: 1.2, doubt: -1, caution: 1.1 },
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
