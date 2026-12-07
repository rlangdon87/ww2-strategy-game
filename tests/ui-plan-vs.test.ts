// Round 11.13: plan vs reality. Arrow orders as given, beside where the units really went, in Attack and Exploit.
import { describe, expect, it } from 'vitest';
import { SCENARIOS } from '../src/ui/scenarios';
import { newGame, nextPhase } from '../src/engine/game';
import { addArrow, cancelArrow, runArrowMoves, tidyArrows } from '../src/engine/arrows';
import { distance, hexKey } from '../src/engine/hex';
import { liveUnits } from '../src/engine/world';
import type { UI } from '../src/ui/core';
import { forgetPlan, notePlans, planOutcomes, planVsOn, renderPlanVs } from '../src/ui/plan-vs';

const mem = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };

function setup() {
  const world = SCENARIOS.find((s) => s.id === 'sedan-1940')!.make();
  const game = newGame(world, 5, { side: 'allied', difficulty: 'normal' });
  for (let i = 0; i < 20 && !(game.side === 'german' && game.phase === 'command'); i++) nextPhase(world, game);
  const ui = { world, game, overlay: null, replay: null } as unknown as UI;
  return { world, game, ui };
}
// The screen's own order of play: arrows noted, then they move (input.ts 'next').
function toMove(ui: UI) {
  const { world, game } = ui as any;
  nextPhase(world, game);
  tidyArrows(world, game);
  notePlans(ui);
  runArrowMoves(world, game);
}

describe('plan vs reality', () => {
  it('shows each arrow as given beside where its units went, in Attack', () => {
    const { world, game, ui } = setup();
    const tank = liveUnits(game, 'german').find((u) => world.rules.unitTypes[u.type].exploits)!;
    const from = [...tank.hex];
    const target: [number, number] = [tank.hex[0] - 6, tank.hex[1] + 1]; // west, toward the French rear
    const a = addArrow(world, game, 'german', [tank.id], target, 'bold')!;
    toMove(ui);
    expect(planVsOn(ui)).toBe(false); // not during Move: the live arrow shows
    nextPhase(world, game); // Attack
    expect(game.phase).toBe('combat');
    expect(planVsOn(ui)).toBe(true);
    const [r] = planOutcomes(ui);
    expect(r.plan.id).toBe(a.id);
    expect(r.plan.starts[tank.id]).toEqual(from);
    const moved = hexKey(game.units.find((u) => u.id === tank.id)!.hex) !== hexKey(from as any);
    expect(r.moved.length).toBe(moved ? 1 : 0);
    expect(r.left).toBe(distance(game.units.find((u) => u.id === tank.id)!.hex, target));
    expect(r.status).toBe(r.left === 0 ? 'there' : moved ? 'short' : 'stalled');
    const svg = renderPlanVs(ui);
    expect(svg).toContain('class="pvr-plan"');
    expect(svg).toContain('class="pvr-goal"');
    if (moved) expect(svg).toContain('class="pvr-done"');
  });

  it('drops a cancelled arrow, and is gone by the next turn', () => {
    const { world, game, ui } = setup();
    const [t1, t2] = liveUnits(game, 'german').filter((u) => world.rules.unitTypes[u.type].exploits);
    const a1 = addArrow(world, game, 'german', [t1.id], [t1.hex[0] - 5, t1.hex[1]], 'cautious')!;
    const a2 = addArrow(world, game, 'german', [t2.id], [t2.hex[0] - 5, t2.hex[1]], 'bold')!;
    toMove(ui);
    cancelArrow(world, game, a1.id);
    forgetPlan(ui, a1.id);
    nextPhase(world, game);
    expect(planOutcomes(ui).map((r) => r.plan.id)).toEqual([a2.id]);
    nextPhase(world, game); // Exploit: still shown
    expect(planVsOn(ui)).toBe(true);
    for (let i = 0; i < 20 && !(game.side === 'german' && game.phase === 'command' && game.turn > 1); i++) nextPhase(world, game);
    expect(planVsOn(ui)).toBe(false);
  });
});
