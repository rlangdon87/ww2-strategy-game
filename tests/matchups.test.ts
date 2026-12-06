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

// Every opening-plan pairing, played AI vs AI: MATCH=<games per cell> ONLY=quick|campaign G=<german plan id>
it.skipIf(!process.env.MATCH)('plan matchups', () => {
  const which = process.env.ONLY;
  for (const [name, sc] of [['quick', quickJson], ['campaign', campaignJson]] as const) {
    if (which && which !== name) continue;
    const w = makeWorld(rulesJson as unknown as Rules, sc as unknown as Scenario, mapJson as unknown as MapData);
    const out: string[] = [];
    const all: number[] = [];
    for (const g of w.scenario.plans!.german.filter((p) => !process.env.G || p.id === process.env.G)) for (const a of w.scenario.plans!.allied) {
      const scores: number[] = [];
      for (let seed = 1; seed <= Number(process.env.MATCH); seed++) {
        const s = newGame(w, seed * 101, undefined, { german: g.id, allied: a.id });
        playOut(w, s);
        scores.push(score(w, s).total);
      }
      all.push(...scores);
      const avg = scores.reduce((x, y) => x + y, 0) / scores.length;
      out.push(`${name} ${g.id} vs ${a.id}: avg ${avg.toFixed(1)}  [${scores.join(' ')}]`);
    }
    all.sort((x, y) => x - y);
    out.push(`${name} all: ${all.join(' ')}`);
    console.log(out.join('\n'));
  }
}, 3600000);
