// Winning-move finder kit: plays a game with a weak "player" (the computer at Easy) against the computer, keeps the
// player's turn starts the way the screens do (src/ui/turns.ts), then runs the finder on it.
// Bundled and run by tools/winning-move/run.mjs.
import mapJson from '../../src/data/france-1940-map.json';
import rulesJson from '../../src/data/rules.json';
import campaignJson from '../../src/data/france-1940.json';
import quickJson from '../../src/data/sedan-1940.json';
import { type Difficulty, runAiTurn } from '../../src/engine/ai';
import { cloneState, newGame, score } from '../../src/engine/game';
import type { CombatMode, GameState, MapData, Rules, Scenario, Side } from '../../src/engine/types';
import { enemyOf, makeWorld } from '../../src/engine/world';
import { type StudyInput, type StudyOptions, findWinningMove } from '../../src/analysis/winning-move';

export interface Game { scn: 'quick' | 'campaign'; side: Side; seed: number; player: Difficulty; enemy: Difficulty; combat: CombatMode; g?: string; a?: string }

export const worldOf = (scn: Game['scn']) => makeWorld(rulesJson as unknown as Rules, (scn === 'quick' ? quickJson : campaignJson) as unknown as Scenario, mapJson as unknown as MapData);

export function playGame(g: Game): StudyInput {
  const w = worldOf(g.scn);
  const ai = { side: enemyOf(g.side), difficulty: g.enemy };
  const s = newGame(w, g.seed * 7919 + 13, ai, { german: g.g ?? 'auto', allied: g.a ?? 'auto' }, { combat: g.combat });
  const turns: StudyInput['turns'] = [];
  while (!s.gameOver) {
    if (s.side === g.side && s.phase === 'command' && !turns.some((t) => t.turn === s.turn)) turns.push({ turn: s.turn, game: cloneState(s) });
    runAiTurn(w, s, s.side === g.side ? g.player : g.enemy);
  }
  return { scenarioId: w.scenario.id, turns, final: s };
}

export function study(g: Game, opts: StudyOptions = {}) {
  const input = playGame(g);
  const w = worldOf(g.scn);
  const t0 = Date.now();
  const r = findWinningMove(w, input, opts);
  return { game: g, actual: score(w, input.final).gradeText, ms: Date.now() - t0, result: r };
}
export type { GameState };
