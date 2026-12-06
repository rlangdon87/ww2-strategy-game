import { expect, it } from 'vitest';
import mapJson from '../src/data/france-1940-map.json';
import rulesJson from '../src/data/rules.json';
import quickJson from '../src/data/sedan-1940.json';
import { runAiTurnFor } from '../src/ai-lab';
import { newGame } from '../src/engine/game';
import type { MapData, Rules, Scenario } from '../src/engine/types';
import { makeWorld } from '../src/engine/world';

// The lab AI plays a whole quick battle on both sides, and mixed with the current AI, without errors.
it('lab AI finishes a quick battle against itself and the current AI', () => {
  const w = makeWorld(rulesJson as unknown as Rules, quickJson as unknown as Scenario, mapJson as unknown as MapData);
  for (const [g, a] of [['new', 'new'], ['new', 'old'], ['old', 'new']] as const) {
    const s = newGame(w, 4242, undefined, { german: 'gq1', allied: 'aq1' });
    let guard = 0;
    while (!s.gameOver && guard++ < 40) runAiTurnFor(s.side === 'german' ? g : a, w, s, 'hard');
    expect(s.gameOver).toBe(true);
  }
}, 60000);
