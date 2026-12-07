import { describe, expect, it } from 'vitest';
import { seasonOf, turnOf } from '../../src/v2/calendar';
import { applyPurchase, deployBuilds, incomeFor, resourceAccess } from '../../src/v2/economy';
import { suppliedRegions } from '../../src/v2/supply';
import { miniState, miniWorld } from './fixture';

describe('v2 season calendar', () => {
  it('runs ten seasons from autumn 1939 to winter 1941', () => {
    expect(seasonOf(1).label).toBe('Autumn 1939');
    expect(seasonOf(2).label).toBe('Winter 1939');
    expect(seasonOf(3).label).toBe('Spring 1940');
    expect(seasonOf(4).key).toBe('1940-summer');
    expect(seasonOf(10).label).toBe('Winter 1941');
  });
  it('turns season keys back into turn numbers', () => {
    for (let t = 1; t <= 26; t++) expect(turnOf(seasonOf(t).key)).toBe(t);
    expect(() => turnOf('1940-monsoon')).toThrow();
  });
});

describe('v2 Industry-points economy', () => {
  it('earns industry held times the mobilisation share', () => {
    const world = miniWorld();
    const s = miniState(world);
    // Germany holds berlin 10 + ruhr 6 at war economy (35%).
    expect(incomeFor(s, world.map, world.rules, world.scenario, 'germany').total).toBe(Math.round(16 * 0.35));
    s.nations.germany.mobilisation = 'total';
    expect(incomeFor(s, world.map, world.rules, world.scenario, 'germany').total).toBe(Math.round(16 * 0.55));
    s.nations.germany.mobilisation = 'peace';
    expect(incomeFor(s, world.map, world.rules, world.scenario, 'germany').total).toBe(Math.round(16 * 0.15));
  });

  it('pays half the industry of occupied regions', () => {
    const world = miniWorld();
    const s = miniState(world);
    s.regions.belgium.controller = 'germany';
    const inc = incomeFor(s, world.map, world.rules, world.scenario, 'germany');
    expect(inc.occupiedIndustry).toBe(2);
    expect(inc.total).toBe(Math.round(18 * 0.35));
  });

  it('adds the British import bonus from the shipping track', () => {
    const world = miniWorld();
    const s = miniState(world);
    const base = Math.round(12 * 0.35);
    expect(incomeFor(s, world.map, world.rules, world.scenario, 'uk').total).toBe(base + 3);
    s.shipping = 5;
    expect(incomeFor(s, world.map, world.rules, world.scenario, 'uk').total).toBe(base + 1);
    s.shipping = 3;
    expect(incomeFor(s, world.map, world.rules, world.scenario, 'uk').total).toBe(base);
  });

  it('cuts German industry by a tenth in winter without Swedish ore: Narvik held by the enemy, or the Leads mined', () => {
    const world = miniWorld();
    const s = miniState(world);
    expect(resourceAccess(s, world.map, world.scenario, 'germany').iron).toBe(true);
    // Summer: the ore crosses the Baltic, out of the enemy's reach, whoever rules the North Sea.
    s.units.push({ id: 'rn', nation: 'uk', kind: 'fleet', strength: 4, full: 4, location: 'north_sea' });
    expect(resourceAccess(s, world.map, world.scenario, 'germany').iron).toBe(true);
    // Winter route through Narvik is open while Narvik is neutral, closed once the Allies hold it.
    s.turn = 2;
    expect(resourceAccess(s, world.map, world.scenario, 'germany').iron).toBe(true);
    s.regions.narvik.controller = 'uk';
    expect(resourceAccess(s, world.map, world.scenario, 'germany').iron).toBe(false);
    expect(incomeFor(s, world.map, world.rules, world.scenario, 'germany').total).toBe(Math.round(16 * 0.9 * 0.35));
    // Or closed by mines in neutral waters.
    s.regions.narvik.controller = 'sweden';
    expect(resourceAccess(s, world.map, world.scenario, 'germany').iron).toBe(true);
    s.flags['leads-mined'] = true;
    expect(resourceAccess(s, world.map, world.scenario, 'germany').iron).toBe(false);
  });

  it('charges for builds, delivers them after the build time, and repairs at once', () => {
    const world = miniWorld();
    const s = miniState(world);
    s.nations.germany.bank = 12;
    const inf = s.units.find((u) => u.nation === 'germany' && u.kind === 'infantry' && u.location === 'ruhr')!;
    const arm = s.units.find((u) => u.nation === 'germany' && u.kind === 'armour')!;
    expect(applyPurchase(s, world.map, world.rules, { nation: 'germany', kind: 'infantry', target: inf.id }).ok).toBe(true);
    expect(applyPurchase(s, world.map, world.rules, { nation: 'germany', kind: 'armour', target: arm.id }).ok).toBe(true);
    expect(s.nations.germany.bank).toBe(6);
    arm.strength = 1;
    expect(applyPurchase(s, world.map, world.rules, { nation: 'germany', kind: 'repair', target: arm.id }).ok).toBe(true);
    expect(arm.strength).toBe(3);
    expect(s.nations.germany.bank).toBe(4);
    expect(applyPurchase(s, world.map, world.rules, { nation: 'germany', kind: 'armour', location: 'berlin' }).ok).toBe(true);
    expect(applyPurchase(s, world.map, world.rules, { nation: 'germany', kind: 'infantry', location: 'berlin' }).reason).toBe('not enough IP');

    s.turn = 2;
    deployBuilds(s);
    expect(inf.strength).toBe(5); // infantry: 1 season
    expect(arm.full).toBe(3); // armour: 2 seasons
    s.turn = 3;
    deployBuilds(s);
    expect(arm.full).toBe(4);
    expect(s.units.filter((u) => u.nation === 'germany' && u.kind === 'armour')).toHaveLength(2);
    expect(s.builds).toHaveLength(0);
  });

  it('refuses builds in foreign or cut-off regions and past the size cap', () => {
    const world = miniWorld();
    const s = miniState(world);
    s.nations.france.bank = 50;
    expect(applyPurchase(s, world.map, world.rules, { nation: 'france', kind: 'infantry', location: 'ruhr' }).ok).toBe(false);
    // A French army group cut off in the Ruhr cannot be reinforced; the French homeland still can.
    s.regions.paris.controller = 'germany';
    s.regions.ruhr.controller = 'france';
    s.units.push({ id: 'f9', nation: 'france', kind: 'infantry', strength: 2, full: 2, location: 'ruhr' });
    expect(suppliedRegions(s, world.map, 'allies').has('ruhr')).toBe(false);
    expect(applyPurchase(s, world.map, world.rules, { nation: 'france', kind: 'infantry', target: 'f9' }).reason).toContain('out of supply');
    expect(applyPurchase(s, world.map, world.rules, { nation: 'france', kind: 'infantry', location: 'south' }).ok).toBe(true);
    s.regions.paris.controller = 'france';
    const u = s.units.find((x) => x.location === 'south')!;
    u.full = u.strength = 8;
    expect(applyPurchase(s, world.map, world.rules, { nation: 'france', kind: 'infantry', target: u.id }).ok).toBe(false);
    expect(applyPurchase(s, world.map, world.rules, { nation: 'germany', kind: 'infantry', location: 'berlin' }).ok).toBe(false);
  });

  it('supplies Britain by sea unless the enemy fleet dominates', () => {
    const world = miniWorld();
    const s = miniState(world);
    expect(suppliedRegions(s, world.map, 'allies').has('london')).toBe(true);
    // A cut-off allied outpost in Belgium is reached by sea through the North Sea.
    s.regions.belgium.controller = 'uk';
    expect(suppliedRegions(s, world.map, 'allies').has('belgium')).toBe(true);
    s.units.push({ id: 'km', nation: 'germany', kind: 'fleet', strength: 9, full: 9, location: 'north_sea' });
    s.units.push({ id: 'km2', nation: 'germany', kind: 'fleet', strength: 9, full: 9, location: 'channel' });
    s.regions.paris.controller = 'germany';
    expect(suppliedRegions(s, world.map, 'allies').has('belgium')).toBe(false);
  });
});
