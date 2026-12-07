// Round 11.22, the bug tester's 9 list: the map can't be panned off the battle, and the Attack bar names only what
// the selected unit can do.
import { describe, expect, it } from 'vitest';
import { SCENARIOS } from '../src/ui/scenarios';
import { newGame } from '../src/engine/game';
import { distance } from '../src/engine/hex';
import type { GameState } from '../src/engine/types';
import type { World } from '../src/engine/world';
import { PAD, geo, panLimits } from '../src/ui/core';
import { combatTip } from '../src/ui/panels';

const mem = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };

const world = SCENARIOS.find((s) => s.id === 'sedan-1940')!.make() as World;
const fresh = () => newGame(world, 1940, { side: 'allied', difficulty: 'normal' }, { german: 'gq1', allied: 'aq1' }) as GameState;

describe('pan limits', () => {
  it('always leave 40% of the view on the battle at any zoom', () => {
    const g = geo(world);
    for (const zoom of [1.5, 3.2, 7]) {
      const view = { w: 1440, h: 900 };
      const l = panLimits({ world, zoom }, view)!;
      const a = PAD * zoom, b = (PAD + g.width) * zoom;
      // Scrolled as far right as allowed: the battle still fills 40% of the view (or all of the battle if smaller).
      const shown = (x: number) => Math.min(x + view.w, b) - Math.max(x, a);
      expect(shown(l.x1)).toBeCloseTo(Math.min(view.w * 0.4, b - a));
      expect(shown(l.x0)).toBeCloseTo(Math.min(view.w * 0.4, b - a));
      expect(l.x0).toBeLessThanOrEqual(l.x1);
      expect(l.y0).toBeLessThanOrEqual(l.y1);
    }
    expect(panLimits({ world: null, zoom: 3 }, { w: 100, h: 100 })).toBeNull();
  });
});

describe('the Attack bar', () => {
  it('tells a unit with no enemy beside it that it cannot attack', () => {
    const game = fresh();
    game.phase = 'combat';
    const foes = game.units.filter((u) => u.onMap && u.side === 'allied');
    const lone = game.units.find((u) => u.onMap && u.side === 'german' && !world.rules.unitTypes[u.type].hq && foes.every((f) => distance(f.hex, u.hex) > 1))!;
    const seen = new Set(foes.map((f) => f.id));
    expect(combatTip(world, game, lone, seen)).toMatch(/^can't attack: no enemy beside it/);
    const hq = game.units.find((u) => u.onMap && u.side === 'german' && world.rules.unitTypes[u.type].hq)!;
    expect(combatTip(world, game, hq, seen)).toMatch(/^can't attack: it has no attack/);
  });

  it('says click a red outline only for a unit that can attack one', () => {
    const game = fresh();
    game.phase = 'combat';
    const foe = game.units.find((u) => u.onMap && u.side === 'allied' && !world.rules.unitTypes[u.type].hq)!;
    const u = game.units.find((x) => x.onMap && x.side === 'german' && world.rules.unitTypes[x.type].attackPerStep > 0 && !world.rules.unitTypes[x.type].hq && !world.rules.unitTypes[x.type].exploits)!;
    const [c, r] = foe.hex;
    u.hex = [c + 1, r];
    expect(combatTip(world, game, u, new Set([foe.id]))).toBe('click an enemy outlined in red to attack');
    u.hasAttacked = true;
    expect(combatTip(world, game, u, new Set([foe.id]))).toMatch(/^can't attack/);
  });
});

describe('cut-off limits on the map (engine PR 129)', () => {
  it('count air supply for cut-off armour, and not for infantry', async () => {
    const { unitBadges } = await import('../src/ui/map');
    const { cutOffLimits } = await import('../src/engine/game');
    const game = fresh();
    const tank = game.units.find((u) => u.onMap && u.side === 'german' && world.rules.unitTypes[u.type].exploits)!;
    const foot = game.units.find((u) => u.onMap && u.side === 'german' && !world.rules.unitTypes[u.type].exploits && !world.rules.unitTypes[u.type].hq)!;
    for (const u of [tank, foot]) { u.inSupply = false; u.turnsCutOff = 1; }
    const say = (u: typeof tank) => unitBadges(world, game, u).map((b) => b.text).join(' ');
    const lim = cutOffLimits(world, tank);
    expect(say(tank)).toContain(`loses a step in ${Math.max(1, lim.stepLossAt - 1)} turn`);
    if (lim.air) expect(say(tank)).toMatch(/air supply: \d turns? longer/);
    expect(say(foot)).not.toMatch(/air supply/);
    expect(say(foot)).toContain(`loses a step in ${Math.max(1, cutOffLimits(world, foot).stepLossAt - 1)} turn`);
  });
});
