// Round 11.11: the opening plan drawn on the map while you pick it.
import { describe, expect, it } from 'vitest';
import { SCENARIOS } from '../src/ui/scenarios';
import { newGame } from '../src/engine/game';
import { distance, hexKey } from '../src/engine/hex';
import { placeHex } from '../src/engine/plans';
import type { Side } from '../src/engine/types';
import { SKETCH_WORDS, planSketch, sketchHexes, sketchLegend, sketchSvg } from '../src/ui/plan-sketch';

const setup = (id: string, side: Side) => {
  const world = SCENARIOS.find((s) => s.id === id)!.make();
  const game = newGame(world, 7, { side: side === 'german' ? 'allied' : 'german', difficulty: 'normal' });
  return { world, game };
};
const at = (world: ReturnType<typeof setup>['world'], name: string) => hexKey(placeHex(world, name)!);

describe('the plan sketch', () => {
  it('draws something for every plan a player can pick, inside the map', () => {
    for (const id of ['france-1940', 'sedan-1940']) for (const side of ['german', 'allied'] as Side[]) {
      const { world, game } = setup(id, side);
      for (const plan of world.scenario.plans?.[side] ?? []) {
        const s = planSketch(world, game, plan, side);
        expect(s.arrows.length + s.digs.length, `${id} ${plan.id}`).toBeGreaterThan(0);
        // The secret goal's places are ringed.
        expect(s.goals.map((g) => g.name).sort(), plan.id).toEqual([...plan.objective.hold].sort());
        for (const h of sketchHexes(s)) {
          expect(h[0] >= 0 && h[1] >= 0 && h[0] < world.cols && h[1] < world.rows, `${plan.id} ${h}`).toBe(true);
        }
      }
    }
  });

  it('Sichelschnitt: the panzers go for Sedan, then the main push runs on to the sea', () => {
    const { world, game } = setup('france-1940', 'german');
    const plan = world.scenario.plans!.german.find((p) => p.id === 'g1')!;
    const s = planSketch(world, game, plan, 'german');
    const routeTo = s.arrows.filter((a) => a.kind === 'route').map((a) => hexKey(a.to));
    expect(routeTo).toContain(at(world, 'Sedan'));
    expect(routeTo).toContain(at(world, 'Namur'));
    // Sedan -> Abbeville -> Dunkirk, each leg from the one before (not from Namur).
    const axis = s.arrows.filter((a) => a.kind === 'axis').map((a) => `${hexKey(a.from[0])}>${hexKey(a.to)}`);
    expect(axis).toEqual([`${at(world, 'Sedan')}>${at(world, 'Abbeville')}`, `${at(world, 'Abbeville')}>${at(world, 'Dunkirk')}`]);
    // Three corps heading for Sedan from close by share one arrow.
    expect(s.arrows.filter((a) => a.kind === 'route' && hexKey(a.to) === at(world, 'Sedan')).length).toBe(1);
  });

  it('Two thrusts: no main push across the front, each corps on its own route', () => {
    const { world, game } = setup('france-1940', 'german');
    const s = planSketch(world, game, world.scenario.plans!.german.find((p) => p.id === 'g3')!, 'german');
    expect(s.arrows.filter((a) => a.kind === 'axis')).toEqual([]);
    const legs = s.arrows.filter((a) => a.kind === 'route').map((a) => hexKey(a.to));
    for (const n of ['Sedan', 'Brussels', 'Laon', 'Abbeville', 'Lille']) expect(legs, n).toContain(at(world, n));
  });

  it('Two bridgeheads: both crossings come straight from the tanks', () => {
    const { world, game } = setup('sedan-1940', 'german');
    const s = planSketch(world, game, world.scenario.plans!.german.find((p) => p.id === 'gq2')!, 'german');
    const axis = s.arrows.filter((a) => a.kind === 'axis');
    const toChar = axis.find((a) => hexKey(a.to) === at(world, 'Charleville'))!;
    const toSedan = axis.find((a) => hexKey(a.to) === at(world, 'Sedan'))!;
    expect(toChar && toSedan).toBeTruthy();
    // Neither starts from the other place: they start where the tanks are.
    expect(toSedan.from.map(hexKey)).not.toContain(at(world, 'Charleville'));
    const tanks = world.scenario.units.filter((u) => u.side === 'german' && world.rules.unitTypes[u.type].exploits).map((u) => hexKey(u.hex!));
    for (const h of [...toChar.from, ...toSedan.from]) expect(tanks).toContain(hexKey(h));
  });

  it('Allied plans show the moves made before turn 1 and where units dig in', () => {
    const { world, game } = setup('france-1940', 'allied');
    const a1 = world.scenario.plans!.allied.find((p) => p.id === 'a1')!;
    const s = planSketch(world, game, a1, 'allied');
    const moves = s.arrows.filter((a) => a.kind === 'move');
    expect(moves.length).toBe(Object.keys(a1.setup!.at!).length);
    for (const m of moves) expect(distance(m.from[0], m.to)).toBeGreaterThanOrEqual(2);
    const a3 = world.scenario.plans!.allied.find((p) => p.id === 'a3')!;
    expect(planSketch(world, game, a3, 'allied').digs.length).toBe(5);
    const { world: w2, game: g2 } = setup('sedan-1940', 'allied');
    const aq1 = planSketch(w2, g2, w2.scenario.plans!.allied.find((p) => p.id === 'aq1')!, 'allied');
    expect(aq1.digs.length).toBe(4);
    expect(aq1.when).toMatch(/^by /);
  });

  it('draws with the Key\'s classes and labels the goal', () => {
    const { world, game } = setup('france-1940', 'german');
    const s = planSketch(world, game, world.scenario.plans!.german[0], 'german');
    const svg = sketchSvg(world, s, 3);
    for (const c of ['plan-arrow axis', 'plan-arrow route', 'plan-goal', 'plan-flag', 'plan-tag']) expect(svg).toContain(`class="${c}"`);
    expect(svg).toContain('Reach the sea');
    const legend = sketchLegend(s);
    for (const w of [SKETCH_WORDS.axis, SKETCH_WORDS.route, SKETCH_WORDS.goal]) expect(legend).toContain(w.replace('Plan: ', ''));
    expect(legend).not.toContain(SKETCH_WORDS.dig.replace('Plan: ', ''));
  });
});
