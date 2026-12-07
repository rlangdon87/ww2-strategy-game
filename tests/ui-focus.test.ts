// Show, don't tell (round 10.5c): the screen reads the general's advice into numbered map steps, and works out
// the odds on hover. UI-side helpers that only read the game.
import { describe, expect, it } from 'vitest';
import { SCENARIOS } from '../src/ui/scenarios';
import { newGame, nextPhase } from '../src/engine/game';
import { eligibleAttackers } from '../src/engine/combat';
import { distance } from '../src/engine/hex';
import { liveUnits } from '../src/engine/world';
import { adviceSteps, oddsIfAllJoin } from '../src/ui/focus';

const world = SCENARIOS.find((s) => s.id === 'sedan-1940')!.make();
const sedan = world.scenario.places.find((p) => p.name === 'Sedan')!.hex!;

function germanTurn(phases = 0) {
  const s = newGame(world, 3324921, { side: 'allied', difficulty: 'normal' }, { german: 'gq1', allied: 'aq1' });
  while (s.side !== 'german') nextPhase(world, s);
  for (let i = 0; i < phases; i++) nextPhase(world, s);
  return s;
}

describe('advice as numbered steps', () => {
  it('reads orders, places and the order of play from the text', () => {
    const s = germanTurn();
    const steps = adviceSteps(world, s, 'german', 'Every Stuka on Sedan. Strike the defenders there first, then attack with Schwerpunkt (free near Sedan).');
    expect(steps.map((x) => x.label)).toEqual(['Stukas', 'main effort', 'attack']);
    expect(steps.map((x) => x.n)).toEqual([1, 2, 3]);
    for (const st of steps) expect(st.hexes[0]).toEqual(sedan);
  });
  it('keeps at most three steps and puts orders first', () => {
    const s = germanTurn();
    const steps = adviceSteps(world, s, 'german', 'Cross at Sedan on 13 May: Pontoon bridge on XIX, Stuka strike on the Sedan defender, then attack and advance in.');
    expect(steps.length).toBe(3);
    expect(steps[0].icon).toBe('bridge');
    expect(steps[1].icon).toBe('plane');
    expect(steps[2].label).toBe('attack');
  });
  it('turns "hold X and Y" into one hold step over both places', () => {
    const s = germanTurn();
    const steps = adviceSteps(world, s, 'german', 'Hold both Sedan and Charleville, each with a unit in supply, at the end of 18 May.');
    const hold = steps.find((x) => x.icon === 'shield')!;
    expect(hold).toBeTruthy();
    expect(hold.hexes.length).toBe(2);
  });
  it('skips orders the side does not have', () => {
    const s = germanTurn();
    const steps = adviceSteps(world, s, 'allied', 'Blow the bridges (free this turn) and hold the riverbank at Sedan and Charleville.');
    expect(steps[0].label).toBe('blow bridges');
    expect(adviceSteps(world, s, 'german', 'Blow the bridges now.').length).toBe(0);
  });
});

describe('odds on hover', () => {
  it('in the Attack step, uses the units that can attack now', () => {
    const s = germanTurn(2);
    const foes = liveUnits(s, 'allied').filter((e) => eligibleAttackers(world, s, e).length);
    for (const e of foes) {
      const r = oddsIfAllJoin(world, s, e, 'german')!;
      expect(r.joiners.sort()).toEqual(eligibleAttackers(world, s, e).map((u) => u.id).sort());
    }
  });
  it('in the Move step, counts units that can still get beside it', () => {
    const s = germanTurn(1);
    const near = liveUnits(s, 'allied').filter((e) => liveUnits(s, 'german').some((g) => distance(g.hex, e.hex) <= 3));
    const any = near.map((e) => oddsIfAllJoin(world, s, e, 'german')).filter(Boolean);
    expect(any.length).toBeGreaterThan(0);
    for (const r of any) expect(r!.p.columnLabel).toMatch(/:/);
  });
});
