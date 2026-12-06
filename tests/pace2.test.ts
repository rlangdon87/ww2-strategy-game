declare const process: { env: Record<string, string | undefined> };
import { it } from 'vitest';
import mapJson from '../src/data/france-1940-map.json';
import rulesJson from '../src/data/rules.json';
import campaignJson from '../src/data/france-1940.json';
import { newGame, nextPhase, reachableHexes } from '../src/engine/game';
import { distance } from '../src/engine/hex';
import type { MapData, Rules, Scenario } from '../src/engine/types';
import { makeWorld, riverBetween, terrainAt } from '../src/engine/world';
import { playInitiative } from '../src/engine/game';

it.skipIf(!process.env.PACE)('xix reach', () => {
  const w = makeWorld(rulesJson as unknown as Rules, campaignJson as unknown as Scenario, mapJson as unknown as MapData);
  const s = newGame(w, 977, undefined, { german: 'g1', allied: 'a1' });
  const sedan = w.scenario.places.find((p) => p.name === 'Sedan')!.hex!;
  console.log(playInitiative(w, s, 'blitz').text);
  nextPhase(w, s);
  for (const id of ['g-xix', 'g-xli', 'g-xv', 'g-xiv']) {
    const u = s.units.find((x) => x.id === id)!;
    const r = [...reachableHexes(w, s, u).values()];
    const best = r.sort((a, b) => distance(a.hex, sedan) - distance(b.hex, sedan))[0];
    console.log(id, u.hex, 'moves', u.movesLeft, 'd', distance(u.hex, sedan), 'reach', r.length, 'best d', best && distance(best.hex, sedan), best?.hex, terrainAt(w, u.hex).name);
  }
});
