declare const process: { env: Record<string, string | undefined> };
import { it } from 'vitest';
import mapJson from '../src/data/france-1940-map.json';
import rulesJson from '../src/data/rules.json';
import campaignJson from '../src/data/france-1940.json';
import quickJson from '../src/data/sedan-1940.json';
import { runAiTurn } from '../src/engine/ai';
import { newGame } from '../src/engine/game';
import type { MapData, Rules, Scenario } from '../src/engine/types';
import { makeWorld } from '../src/engine/world';
it.skipIf(!process.env.SIMLOG)('log', () => {
  const w = makeWorld(rulesJson as unknown as Rules, (process.env.ONLY === 'quick' ? quickJson : campaignJson) as unknown as Scenario, mapJson as unknown as MapData);
  const s = newGame(w, Number(process.env.SEED ?? 1));
  for (let i = 0; i < Number(process.env.SIMLOG) * 2 && !s.gameOver; i++) runAiTurn(w, s);
  console.log(s.log.map((l) => `T${l.turn} ${l.side[0]} ${l.text}`).join('\n'));
}, 60000);
