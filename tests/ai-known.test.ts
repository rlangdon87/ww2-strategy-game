// Round 11 AI review: in known-results games the computer pursues after a Broken result, and Allied headquarters
// don't walk towards panzers they can't see.
import { describe, expect, it } from 'vitest';
import rulesJson from '../src/data/rules.json';
import mapJson from '../src/data/france-1940-map.json';
import quickJson from '../src/data/sedan-1940.json';
import { hexKey } from '../src/engine/hex';
import { newGame, visibleEnemies } from '../src/engine/game';
import { runAiTurn } from '../src/engine/ai';
import type { MapData, Rules, Scenario } from '../src/engine/types';
import { makeWorld } from '../src/engine/world';

const W = makeWorld(rulesJson as unknown as Rules, quickJson as unknown as Scenario, mapJson as unknown as MapData);

describe('computer opponent in known-results games', () => {
  it('pursues after Broken results', () => {
    let pursuits = 0;
    for (let seed = 1; seed <= 8; seed++) {
      const s = newGame(W, seed, undefined, undefined, { combat: 'known' });
      for (let k = 0; k < 8 && !s.gameOver; k++) runAiTurn(W, s, 'hard');
      pursuits += s.log.filter((l) => / pursues into /.test(l.text)).length;
    }
    expect(pursuits).toBeGreaterThan(0);
  }, 300_000);

  it('Allied headquarters stay put while no German unit is in sight', () => {
    for (let seed = 1; seed <= 4; seed++) {
      const s = newGame(W, seed, undefined, undefined, { combat: 'known' });
      if (s.side !== 'allied' || visibleEnemies(W, s, 'allied').size) continue;
      const hqs = s.units.filter((u) => u.onMap && u.side === 'allied' && W.rules.unitTypes[u.type].hq).map((u) => [u, hexKey(u.hex)] as const);
      runAiTurn(W, s, 'hard');
      for (const [u, at] of hqs) expect(hexKey(u.hex)).toBe(at);
    }
  });
});
