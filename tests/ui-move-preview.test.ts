// Round 11.12: pointing at a hex shows what moving there would do (supply line, enemy reach, who gets cut off).
import { describe, expect, it } from 'vitest';
import { SCENARIOS } from '../src/ui/scenarios';
import { cloneState, moveUnit, newGame, nextPhase, reachableHexes } from '../src/engine/game';
import { type Hex, distance, hexKey } from '../src/engine/hex';
import { suppliedHexes } from '../src/engine/supply';
import type { Side } from '../src/engine/types';
import { enemyOf, liveUnits } from '../src/engine/world';
import type { UI } from '../src/ui/core';
import { canPreview, previewMove, previewSvg } from '../src/ui/move-preview';

const mem = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };

function setup(id: string, side: Side, seed = 11) {
  const world = SCENARIOS.find((s) => s.id === id)!.make();
  const game = newGame(world, seed, { side: enemyOf(side), difficulty: 'normal' });
  for (let i = 0; i < 20 && !(game.side === side && game.phase === 'move'); i++) nextPhase(world, game);
  const seen = new Set(game.units.map((u) => u.id));
  return { world, game, seen };
}
const keys = (world: any, game: any, id: string) => [...reachableHexes(world, game, game.units.find((u: any) => u.id === id)).keys()];
const toHex = (k: string) => k.split(',').map(Number) as Hex;

describe('the move preview', () => {
  it('shows the new supply line and the enemy units that could reach it there', () => {
    const { world, game, seen } = setup('sedan-1940', 'german');
    let withThreats = 0;
    for (const u of liveUnits(game, 'german').filter((x) => x.movesLeft > 0 && !world.rules.unitTypes[x.type].hq)) {
      for (const k of keys(world, game, u.id)) {
        const p = previewMove(world, game, u.id, toHex(k), seen);
        if (!p) continue;
        // Same answer as making the move for real.
        const st = cloneState(game);
        moveUnit(world, st, u.id, toHex(k));
        expect(p.supplied, `${u.id} ${k}`).toBe(suppliedHexes(world, st, 'german').has(k));
        if (p.supplied) expect(p.path.length).toBeGreaterThan(1);
        if (p.threats.length) withThreats++;
        for (const id of p.threats) expect(game.units.find((x) => x.id === id)!.side).toBe('allied');
      }
    }
    expect(withThreats).toBeGreaterThan(0);
  });

  it('says when a move cuts enemy units off, and agrees with the engine', () => {
    const { world, game, seen } = setup('france-1940', 'german');
    const p = previewMove(world, game, 'g-vii', [33, 40], seen)!;
    expect(p.cutsEnemy).toContain('a-mag3');
    const st = cloneState(game);
    const before = suppliedHexes(world, game, 'allied');
    moveUnit(world, st, 'g-vii', [33, 40]);
    const after = suppliedHexes(world, st, 'allied');
    const mag = game.units.find((u) => u.id === 'a-mag3')!;
    expect(before.has(hexKey(mag.hex)) && !after.has(hexKey(mag.hex))).toBe(true);
    const svg = previewSvg({ world, game } as unknown as UI, p);
    for (const c of ['mv-dest', 'supline ok pv', 'mv-cut']) expect(svg).toContain(`class="${c}"`);
    expect(svg).toContain('cut off');
  });

  it('warns when leaving a hex leaves a neighbour alone within the enemy\'s reach', () => {
    const { world, game, seen } = setup('sedan-1940', 'allied');
    let found = 0;
    for (const u of liveUnits(game, 'allied').filter((x) => x.movesLeft > 0 && !world.rules.unitTypes[x.type].hq)) {
      for (const k of keys(world, game, u.id)) {
        const p = previewMove(world, game, u.id, toHex(k), seen);
        if (!p?.exposes.length) continue;
        found++;
        for (const id of p.exposes) expect(distance(game.units.find((x) => x.id === id)!.hex, u.hex)).toBe(1);
      }
    }
    expect(found).toBeGreaterThan(0);
  });

  it('only previews moves the unit can make', () => {
    const { world, game } = setup('sedan-1940', 'german');
    const tank = liveUnits(game, 'german').find((u) => world.rules.unitTypes[u.type].exploits && u.movesLeft > 0)!;
    const hq = liveUnits(game, 'german').find((u) => world.rules.unitTypes[u.type].hq);
    const free = keys(world, game, tank.id).map(toHex).find((h) => !liveUnits(game).some((x) => hexKey(x.hex) === hexKey(h)))!;
    expect(canPreview(world, game, tank, free)).toBe(true);
    expect(canPreview(world, game, tank, tank.hex)).toBe(false); // its own hex
    if (hq) expect(canPreview(world, game, hq, free)).toBe(false); // headquarters have their own preview
    const foe = liveUnits(game, 'allied')[0];
    expect(canPreview(world, game, foe, free)).toBe(false); // not your unit
    game.phase = 'combat';
    expect(canPreview(world, game, tank, free)).toBe(false);
  });
});
