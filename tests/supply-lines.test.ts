// Lines of communication (rules.supply.depotsLinkThroughOwnGround): a held city joined to the map edge by an
// unbroken band of your own ground is a depot at any distance, handing supply on linkedDepotRange hexes.
import { describe, expect, it } from 'vitest';
import mapJson from '../src/data/france-1940-map.json';
import rulesJson from '../src/data/rules.json';
import campaignJson from '../src/data/france-1940.json';
import { newGame } from '../src/engine/game';
import { distance, hexKey } from '../src/engine/hex';
import { suppliedHexes } from '../src/engine/supply';
import type { MapData, Rules, Scenario } from '../src/engine/types';
import { makeWorld } from '../src/engine/world';

const rules = structuredClone(rulesJson) as unknown as Rules;
const W = makeWorld(rules, campaignJson as unknown as Scenario, mapJson as unknown as MapData);
const laon = W.scenario.places.find((p) => p.name === 'Amiens')!.hex!; // far from Germany: out of normal reach

function setup(band: boolean) {
  const s = newGame(W, 7);
  for (const u of s.units) u.onMap = false; // no units: no HQ depots, no zones
  const c = s.control!.split('');
  for (let i = 0; i < c.length; i++) if (c[i] === 'g') c[i] = 'a';
  // A band of German ground along the city's row from the east edge, cut in the middle when band is false.
  for (let col = laon[0]; col < W.cols; col++) if (band || col !== laon[0] + 8) c[laon[1] * W.cols + col] = 'g';
  s.control = c.join('');
  for (const p of W.scenario.places) s.owners[hexKey(p.hex!)] = p.name === 'Amiens' ? 'german' : 'allied';
  return s;
}

describe('supply lines through your own ground', () => {
  it('a city linked home by your ground hands supply on 3 hexes; cut the band and it fails', () => {
    expect(W.rules.supply.depotsLinkThroughOwnGround).toBe(true);
    const r = W.rules.supply.linkedDepotRange!;
    const on = suppliedHexes(W, setup(true), 'german');
    expect(on.has(hexKey(laon))).toBe(true);
    const west: [number, number] = [laon[0] - r, laon[1]];
    const tooFar: [number, number] = [laon[0] - r - 1, laon[1]];
    expect(distance(west, laon)).toBe(r);
    expect(on.has(hexKey(west))).toBe(true);
    expect(on.has(hexKey(tooFar))).toBe(false);
    const cut = suppliedHexes(W, setup(false), 'german');
    expect(cut.has(hexKey(laon))).toBe(false);
  });

  it('switched off, the old rule applies: a far city needs supply to reach it', () => {
    W.rules.supply.depotsLinkThroughOwnGround = false; // makeWorld copies the supply rules (scenario range)
    try {
      expect(suppliedHexes(W, setup(true), 'german').has(hexKey(laon))).toBe(false);
    } finally {
      W.rules.supply.depotsLinkThroughOwnGround = true;
    }
  });
});
