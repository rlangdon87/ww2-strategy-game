// Plays a theatre's zoom-in battle headless (computer against computer) and turns the result into campaign terms.
// Uses only the battle engine's public functions: makeWorld, newGame, runAiTurn (as playOut does), score.
// Design: https://claude.ai/artifact/F9nW9hVD3u6QqL1NSzqSe9
import rulesJson from '../../data/rules.json';
import france1940 from '../../data/france-1940.json';
import france1940Map from '../../data/france-1940-map.json';
import franceHexRegions from '../../data/france-hex-regions.json';
import { runAiTurn } from '../../engine/ai';
import { newGame, score } from '../../engine/game';
import type { GameOptions, GameState as BattleState, MapData, Rules as BattleRules, Scenario as BattleScenario } from '../../engine/types';
import { makeWorld, type World as BattleWorld } from '../../engine/world';
import type { BattleResolver, World } from '../season';
import type { BattleOutcome, BattleRequest, CampaignState } from '../types';
import { readBattle, type HexRegions } from './result';
import { buildBattleSetup, type BattleSetup } from './setup';
import { theatreFor, theatres as allTheatres, type Theatre } from './theatres';

export interface BattleTemplate {
  rules: BattleRules;
  scenario: BattleScenario;
  map: MapData;
  hexRegions: HexRegions;
}

export const battleTemplates: Record<string, BattleTemplate> = {
  'france-1940': {
    rules: rulesJson as unknown as BattleRules,
    scenario: france1940 as unknown as BattleScenario,
    map: france1940Map as unknown as MapData,
    hexRegions: franceHexRegions as unknown as HexRegions,
  },
};

export interface PlayedBattle {
  setup: BattleSetup;
  world: BattleWorld;
  state: BattleState;
  outcome: BattleOutcome;
}

/**
 * Builds the battle for a Major offensive and starts it, ready to be played (by a person or the computer). Options
 * default to the theatre's combat mode; a played battle passes the player's own choice.
 */
export function startBattle(world: World, state: CampaignState, th: Theatre, req: BattleRequest, options: GameOptions = { combat: th.combat }): { setup: BattleSetup; world: BattleWorld; state: BattleState } {
  const t = battleTemplates[th.battle];
  if (!t) throw new Error(`No battle template "${th.battle}" for theatre ${th.id}`);
  const setup = buildBattleSetup(world, state, th, req, t.scenario, t.rules);
  const bw = makeWorld(t.rules, setup.scenario, t.map);
  const bs = newGame(bw, setup.seed, undefined, { german: 'auto', allied: 'auto' }, options);
  return { setup, world: bw, state: bs };
}

/** Reads a finished battle back into campaign terms. */
export function finishBattle(world: World, state: CampaignState, th: Theatre, req: BattleRequest, setup: BattleSetup, bw: BattleWorld, bs: BattleState, source: BattleOutcome['source']): BattleOutcome {
  return readBattle(world, state, th, req, setup, bw, bs, battleTemplates[th.battle].hexRegions, source);
}

type Level = 'easy' | 'normal' | 'hard';

/**
 * Plays a battle to the end with the computer on both sides, each at its own level (like the engine's playOut, which
 * uses one level for both). Returns the score after `earlyTurn` turns (or at the end, if it ends sooner): it ties a
 * full battle to the quick Sedan battle, which covers about its first five turns.
 */
export function playComputer(bw: BattleWorld, bs: BattleState, levels: Record<'german' | 'allied', Level>, earlyTurn = 5): { early: number } {
  let early: number | undefined;
  for (let guard = 0; !bs.gameOver && guard < 400; guard++) {
    runAiTurn(bw, bs, levels[bs.side]);
    if (early === undefined && bs.turn > earlyTurn) early = score(bw, bs).total;
  }
  return { early: early ?? score(bw, bs).total };
}

/** Plays the whole battle computer against computer, at the theatre's levels. A France battle takes about 15 seconds. */
export function playBattle(world: World, state: CampaignState, th: Theatre, req: BattleRequest, levels: Record<'german' | 'allied', Level> = th.computer): PlayedBattle {
  const { setup, world: bw, state: bs } = startBattle(world, state, th, req);
  playComputer(bw, bs, levels);
  return { setup, world: bw, state: bs, outcome: finishBattle(world, state, th, req, setup, bw, bs, 'computer') };
}

export interface ComputerBattleOptions {
  levels?: Record<'german' | 'allied', Level>;
  theatres?: Theatre[];
  /** Called after each battle, e.g. to print it. */
  onBattle?: (played: PlayedBattle, state: CampaignState, req: BattleRequest) => void;
}

/** A battle resolver that fights every theatre Major as a full computer-vs-computer battle. Slow: for tools and tests. */
export function computerBattles(opts: ComputerBattleOptions = {}): BattleResolver {
  return (world, state, req) => {
    const th = theatreFor(state, req, opts.theatres ?? allTheatres);
    if (!th) return null;
    const played = playBattle(world, state, th, req, opts.levels ?? th.computer);
    opts.onBattle?.(played, state, req);
    return played.outcome;
  };
}
