// Rail and sea moves, weather, surprise, scripted politics and will hits, on the small test map.
import { describe, expect, it } from 'vitest';
import { weatherFactor, bandChances } from '../../src/v2/combat';
import { overlandReach, seaReach } from '../../src/v2/movement';
import { runSeason, type World } from '../../src/v2/season';
import { miniScenario, miniState, miniWorld, steadyRules } from './fixture';
import type { Rules } from '../../src/v2/rules';

const withRules = (patch: (r: Rules) => void): World => {
  const rules: Rules = structuredClone(steadyRules);
  patch(rules);
  return miniWorld(rules);
};

describe('v2 movement', () => {
  it('ships a land unit between friendly ports, within the season sea-lift limit', () => {
    const world = withRules((r) => { r.movement.seaLift = 1; });
    const s0 = miniState(world);
    s0.units.push({ id: 'b1', nation: 'uk', kind: 'infantry', strength: 2, full: 2, location: 'london' });
    s0.units.push({ id: 'b2', nation: 'uk', kind: 'infantry', strength: 2, full: 2, location: 'london' });
    const s1 = runSeason(world, s0, { allies: { moves: [{ unit: 'b1', to: 'paris' }, { unit: 'b2', to: 'paris' }] } });
    expect(s1.units.find((u) => u.id === 'b1')!.location).toBe('paris');
    expect(s1.units.find((u) => u.id === 'b2')!.location).toBe('london');
    expect(s1.reports[0].rejected.some((r) => r.includes('b2'))).toBe(true);
  });

  it('cannot sail through a sea zone the enemy fleet dominates', () => {
    const world = withRules((r) => { r.movement.seaLift = 2; });
    const s0 = miniState(world);
    s0.units.push({ id: 'k1', nation: 'germany', kind: 'fleet', strength: 5, full: 5, location: 'channel' });
    expect(seaReach(s0, world.map, 'allies', 'london').has('paris')).toBe(false);
  });

  it('moves troops by rail away from the front, but not through a region that touches the enemy', () => {
    const world = withRules((r) => { r.movement.rail = 3; });
    const s0 = miniState(world);
    s0.regions.ore.controller = 'germany';
    s0.regions.narvik.controller = 'germany';
    const inf = s0.units.find((u) => u.nation === 'germany' && u.location === 'berlin')!;
    const reach = overlandReach(s0, world.map, world.rules, 'axis', inf);
    expect(reach.has('narvik')).toBe(true); // berlin -> ore -> narvik, two regions for an infantry army group
    expect(reach.has('ruhr')).toBe(true); // it may stop in a front region
    const noRail = overlandReach(s0, world.map, { ...world.rules, movement: { ...world.rules.movement, rail: 0 } }, 'axis', inf);
    expect(noRail.has('narvik')).toBe(false);
  });
});

describe('v2 weather and surprise', () => {
  it('blunts attacks into the Soviet Union in mud and snow, but not for the Red Army itself', () => {
    const r = steadyRules;
    expect(weatherFactor(r, 'summer', 'ussr', 'germany')).toBe(1);
    expect(weatherFactor(r, 'winter', 'ussr', 'germany')).toBe(r.weather!.harsh.attack.winter);
    expect(weatherFactor(r, 'winter', 'ussr', 'ussr')).toBe(r.weather!.mild.attack.winter);
    expect(weatherFactor(r, 'winter', 'france', 'germany')).toBe(r.weather!.mild.attack.winter);
  });

  it('catches an invaded neutral by surprise in the season it is attacked', () => {
    const world = miniWorld();
    const s0 = miniState(world);
    const units = s0.units.filter((u) => u.nation === 'germany' && u.location === 'ruhr').map((u) => u.id);
    const s1 = runSeason(world, s0, { axis: { attacks: [{ from: 'ruhr', target: 'belgium', units, major: true }] } });
    // Belgium: garrison 2, fortress level 2 (x1.5), surprised (x surpriseDefence).
    expect(s1.reports[0].battles[0].defence).toBeCloseTo(2 * 1.5 * world.rules.combat.surpriseDefence!, 1);
  });

  it('gives band chances that add up to one', () => {
    const p = bandChances(10, 7, steadyRules);
    expect(p.decisiveWin + p.win + p.loss + p.decisiveLoss).toBeCloseTo(1, 6);
    const q = bandChances(10, 7, { ...steadyRules, combat: { ...steadyRules.combat, noise: 0.65 } });
    expect(q.win).toBeGreaterThan(0);
    expect(q.loss).toBeGreaterThan(0);
  });
});

describe('v2 scripted politics and will hits', () => {
  it('fires events on alignment and flag conditions, and hands over regions without a fight', () => {
    const scenario = structuredClone(miniScenario);
    scenario.flags = { pact: true };
    scenario.events = [{
      id: 'take-ore', text: 'Germany occupies the ore fields.',
      if: { flags: { pact: true }, alignment: { sweden: 'neutral' } },
      then: { control: { ore: 'germany' } },
    }];
    const world: World = { ...miniWorld(), scenario };
    const s1 = runSeason(world, miniState(world), {});
    expect(s1.regions.ore.controller).toBe('germany');
    expect(s1.units.some((u) => u.location === 'ore' && u.nation === 'sweden')).toBe(false);
    expect(s1.reports[0].events).toContain('Germany occupies the ore fields.');
  });

  it('costs a nation will when the enemy takes one of its key regions', () => {
    const scenario = structuredClone(miniScenario);
    scenario.willHits = { south: { france: 2 } };
    const world: World = { ...miniWorld(), scenario };
    const s0 = miniState(world);
    s0.regions.paris.controller = 'germany';
    s0.units = s0.units.filter((u) => u.location !== 'paris');
    s0.units.push({ id: 'g9', nation: 'germany', kind: 'infantry', strength: 8, full: 8, location: 'paris' });
    const s1 = runSeason(world, s0, { axis: { attacks: [{ from: 'paris', target: 'south', units: ['g9'], major: false }] } });
    expect(s1.reports[0].battles[0].notes.some((n) => n.includes('loses heart'))).toBe(true);
    expect(s1.nations.france.will).toBeLessThanOrEqual(5 - 2);
  });
});
