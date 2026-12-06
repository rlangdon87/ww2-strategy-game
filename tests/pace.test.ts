declare const process: { env: Record<string, string | undefined> };
import { it } from 'vitest';
import mapJson from '../src/data/france-1940-map.json';
import rulesJson from '../src/data/rules.json';
import campaignJson from '../src/data/france-1940.json';
import { runAiTurn } from '../src/engine/ai';
import { newGame } from '../src/engine/game';
import { distance, hexKey } from '../src/engine/hex';
import type { MapData, Rules, Scenario } from '../src/engine/types';
import { makeWorld } from '../src/engine/world';

// Campaign pace trace: PACE=<seed>. Where the panzer corps are each turn, and what stops them.
it.skipIf(!process.env.PACE)('campaign pace trace', () => {
  const w = makeWorld(rulesJson as unknown as Rules, campaignJson as unknown as Scenario, mapJson as unknown as MapData);
  const s = newGame(w, Number(process.env.PACE) * 977, undefined, { german: process.env.G ?? 'g1', allied: process.env.A ?? 'a1' });
  const sedan = w.scenario.places.find((p) => p.name === (process.env.AT ?? 'Sedan'))!.hex!;
  for (let guard = 0; guard < 16 && !s.gameOver; guard++) {
    const side = s.side, from = s.log.length;
    runAiTurn(w, s, 'hard');
    if (side !== 'german') continue;
    const pz = ['g-xix', 'g-xli', 'g-xv'].map((id) => s.units.find((u) => u.id === id)!);
    console.log(`T${s.turn - 1}: Sedan ${s.owners[hexKey(sedan)]} | ${pz.map((u) => `${u.id} d${distance(u.hex, sedan)} s${u.steps} w${u.wear ?? 0}`).join(' | ')} | plan ${s.aiPlan?.target}`);
    const x = pz[0];
    const adj = s.units.filter((u) => u.onMap && u.side === 'allied' && distance(u.hex, x.hex) <= 2).map((u) => `${u.name}@${distance(u.hex, x.hex)}`);
    console.log(`   XIX at ${x.hex} attacked=${x.hasAttacked} moved=${x.hexesMoved} enemies near: ${adj.join(', ')}`);
    console.log('   ' + s.log.slice(from).filter((l) => l.side === 'german').map((l) => l.text).slice(0, 12).join('\n   '));
  }
});
