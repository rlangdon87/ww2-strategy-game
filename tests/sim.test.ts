declare const process: { env: Record<string, string | undefined> };
import { it } from 'vitest';
import mapJson from '../src/data/france-1940-map.json';
import rulesJson from '../src/data/rules.json';
import campaignJson from '../src/data/france-1940.json';
import quickJson from '../src/data/sedan-1940.json';
import { playOut } from '../src/engine/ai';
import { newGame, score } from '../src/engine/game';
import type { MapData, Rules, Scenario } from '../src/engine/types';
import { makeWorld } from '../src/engine/world';

it.skipIf(!process.env.SIM)('simulate AI vs AI', () => {
  for (const [name, sc] of [...(process.env.ONLY === 'quick' ? [['quick', quickJson]] : [['quick', quickJson], ['campaign', campaignJson]])] as const) {
    const w = makeWorld(rulesJson as unknown as Rules, sc as unknown as Scenario, mapJson as unknown as MapData);
    const res: string[] = [];
    for (let seed = 1; seed <= Number(process.env.SIM); seed++) {
      const t = Date.now();
      const s = newGame(w, seed);
      playOut(w, s);
      const sc2 = score(w, s);
      const caps = s.log.filter((l) => /captures|surrenders|armistice/.test(l.text)).map((l) => `T${l.turn} ${l.text}`);
      res.push(`${name} seed ${seed}: ${sc2.gradeText} G${sc2.german} A${sc2.allied} lost A${s.stepsLost.allied} G${s.stepsLost.german} ${Date.now() - t}ms\n   ${caps.join('\n   ')}`);
    }
    console.log(res.join('\n'));
  }
}, 600000);
