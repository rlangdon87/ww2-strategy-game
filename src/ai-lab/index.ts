// Switch between the current computer opponent and the lab one.
// "old" = src/engine/ai.ts (what the game ships today); "new" = src/ai-lab/ai2.ts.
// To wire it in, call runAiTurnFor(version, ...) where the game calls runAiTurn(...), with the version from a setting.
import { type AiReport, type Difficulty, runAiTurn } from '../engine/ai';
import type { GameState } from '../engine/types';
import type { World } from '../engine/world';
import { runAiTurn2 } from './ai2';

export type AiVersion = 'old' | 'new';
export const DEFAULT_AI: AiVersion = 'old'; // switch to 'new' after a retune (see src/ai-lab/REPORT.md)

export function runAiTurnFor(version: AiVersion, world: World, state: GameState, difficulty: Difficulty = 'normal'): AiReport {
  return version === 'new' ? runAiTurn2(world, state, difficulty) : runAiTurn(world, state, difficulty);
}
