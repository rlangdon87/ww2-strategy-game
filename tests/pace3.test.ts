declare const process: { env: Record<string, string | undefined> };
import { it } from 'vitest';
import mapJson from '../src/data/france-1940-map.json';
import rulesJson from '../src/data/rules.json';
import campaignJson from '../src/data/france-1940.json';
import { runAiTurn } from '../src/engine/ai';
import { newGame } from '../src/engine/game';
import { hexKey } from '../src/engine/hex';
import type { MapData, Rules, Scenario } from '../src/engine/types';
import { makeWorld } from '../src/engine/world';

// Quick campaign pace check: PACEN=<games>. Turn Sedan falls, turn the Channel coast (Abbeville) falls, final score.
it.skipIf(!process.env.PACEN)('campaign pace', () => {
  const w = makeWorld(rulesJson as unknown as Rules, campaignJson as unknown as Scenario, mapJson as unknown as MapData);
  const at = (n: string) => hexKey(w.scenario.places.find((p) => p.name === n)!.hex!);
  const rows: string[] = [];
  const plans = [['g1', 'a1'], ['g1', 'a2'], ['g3', 'a3'], ['g2', 'a1'], ['g1', 'a3'], ['g3', 'a1']];
  for (let i = 0; i < Number(process.env.PACEN); i++) {
    const [g, a] = plans[i % plans.length];
    const s = newGame(w, (i + 1) * 977, undefined, { german: g, allied: a });
    const first: Record<string, number> = {};
    let guard = 0;
    while (!s.gameOver && guard++ < 40) {
      const side = s.side, turn = s.turn;
      runAiTurn(w, s, 'hard');
      if (side === 'german') for (const n of ['Sedan', 'Abbeville', 'Paris']) if (first[n] === undefined && s.owners[at(n)] === 'german') first[n] = turn;
    }
    rows.push(`${g}/${a}: Sedan T${first.Sedan ?? '-'} Abbeville T${first.Abbeville ?? '-'} Paris T${first.Paris ?? '-'}`);
  }
  console.log(rows.join('\n'));
});
