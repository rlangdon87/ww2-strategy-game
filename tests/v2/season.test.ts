import { describe, expect, it } from 'vitest';
import { resultBand } from '../../src/v2/combat';
import { runSeason } from '../../src/v2/season';
import { mobilisationShare } from '../../src/v2/economy';
import { defaultRules } from '../../src/v2/rules';
import { miniState, miniWorld } from './fixture';

const ids = (s: ReturnType<typeof miniState>, nation: string, where: string) =>
  s.units.filter((u) => u.nation === nation && u.location === where && (u.kind === 'infantry' || u.kind === 'armour')).map((u) => u.id);

describe('v2 auto-resolve bands', () => {
  it('maps odds to the four result bands', () => {
    const r = { ...defaultRules, combat: { ...defaultRules.combat, noise: 0 } };
    expect(resultBand(8, 2, 0.5, r)).toBe('decisiveWin');
    expect(resultBand(3, 2, 0.5, r)).toBe('win');
    expect(resultBand(2, 2, 0.5, r)).toBe('loss');
    expect(resultBand(1, 4, 0.5, r)).toBe('decisiveLoss');
    expect(resultBand(1, 0, 0.5, r)).toBe('decisiveWin');
  });
});

describe('v2 season loop', () => {
  it('pays income, advances the season and leaves the input state alone', () => {
    const world = miniWorld();
    const s0 = miniState(world);
    const before = JSON.stringify(s0);
    const s1 = runSeason(world, s0, {});
    expect(JSON.stringify(s0)).toBe(before);
    expect(s1.turn).toBe(2);
    expect(s1.nations.germany.bank).toBe(6);
    expect(s1.reports[0].label).toBe('Autumn 1939');
  });

  it('brings an invaded neutral into the war and takes the region on a win', () => {
    const world = miniWorld();
    const s0 = miniState(world);
    const s1 = runSeason(world, s0, { axis: { attacks: [{ from: 'ruhr', target: 'belgium', units: ids(s0, 'germany', 'ruhr'), major: true }] } });
    const b = s1.reports[0].battles[0];
    expect(s1.nations.belgium.alignment).toBe('allies');
    expect(b.band).toBe('decisiveWin');
    expect(b.captured).toEqual(['belgium']);
    expect(s1.regions.belgium.controller).toBe('germany');
    expect(s1.units.filter((u) => u.nation === 'germany' && u.location === 'belgium')).toHaveLength(2);
    // With no region left, Belgium is conquered and its last army group is gone.
    expect(s1.nations.belgium.status).toBe('conquered');
    expect(s1.units.some((u) => u.nation === 'belgium')).toBe(false);
    expect(s1.regions.paris.controller).toBe('france');
  });

  it('exploits a decisive win into one weakly held neighbouring region', () => {
    const world = miniWorld();
    const s0 = miniState(world);
    s0.units = s0.units.filter((u) => !(u.nation === 'france' && u.location === 'paris'));
    s0.units.find((u) => u.nation === 'belgium')!.strength = 1;
    const s1 = runSeason(world, s0, { axis: { attacks: [{ from: 'ruhr', target: 'belgium', units: ids(s0, 'germany', 'ruhr'), major: true }] } });
    expect(s1.reports[0].battles[0].captured).toEqual(['belgium', 'paris']);
  });

  it('costs France will for a lost capital and makes it surrender at zero', () => {
    const world = miniWorld();
    const s0 = miniState(world);
    s0.nations.france.will = 3;
    s0.units = s0.units.filter((u) => !(u.nation === 'france' && u.location === 'paris'));
    // A minor attack, so a decisive result cannot also take the south.
    const s1 = runSeason(world, s0, { axis: { attacks: [{ from: 'ruhr', target: 'paris', units: ids(s0, 'germany', 'ruhr'), major: false }] } });
    expect(s1.reports[0].battles[0].notes).toContain('France loses its capital');
    expect(s1.nations.france.status).toBe('surrendered');
    expect(s1.nations.france.alignment).toBe('neutral');
    // The armistice: Paris stays occupied, the south becomes neutral Vichy ground.
    expect(s1.regions.paris.controller).toBe('germany');
    expect(s1.regions.south.controller).toBe('france');
    expect(s1.units.some((u) => u.nation === 'france')).toBe(false);
    expect(s1.reports[0].events).toContain('France signs an armistice.');
  });

  it('encircles army groups with no way out', () => {
    const world = miniWorld();
    const s0 = miniState(world);
    s0.regions.paris.controller = 'germany';
    s0.units = s0.units.filter((u) => u.location !== 'paris');
    s0.units.push({ id: 'g9', nation: 'germany', kind: 'infantry', strength: 8, full: 8, location: 'paris' });
    const s1 = runSeason(world, s0, { axis: { attacks: [{ from: 'paris', target: 'south', units: ['g9'], major: true }] } });
    const b = s1.reports[0].battles[0];
    expect(b.notes.some((n) => n.includes('encircled'))).toBe(true);
    expect(s1.units.some((u) => u.nation === 'france')).toBe(false);
  });

  it('allows one major offensive per side and turns extras into minor attacks', () => {
    const world = miniWorld();
    const s0 = miniState(world);
    const ruhr = ids(s0, 'germany', 'ruhr');
    s0.units.push({ id: 'g8', nation: 'germany', kind: 'infantry', strength: 2, full: 2, location: 'ruhr' });
    const s1 = runSeason(world, s0, {
      axis: {
        attacks: [
          { from: 'ruhr', target: 'paris', units: ruhr, major: true },
          { from: 'ruhr', target: 'belgium', units: ['g8'], major: true },
        ],
      },
    });
    expect(s1.reports[0].battles.map((b) => b.major)).toEqual([true, false]);
    expect(s1.reports[0].rejected.some((r) => r.includes('no major offensives left'))).toBe(true);
  });

  it('rejects illegal orders with a reason instead of failing', () => {
    const world = miniWorld();
    const s0 = miniState(world);
    const s1 = runSeason(world, s0, {
      axis: {
        moves: [{ unit: ids(s0, 'germany', 'berlin')[0], to: 'paris' }],
        attacks: [{ from: 'berlin', target: 'paris', units: ids(s0, 'germany', 'berlin'), major: true }],
        purchases: [{ nation: 'france', kind: 'infantry', location: 'paris' }],
      },
    });
    expect(s1.reports[0].rejected).toHaveLength(3);
    expect(s1.regions.paris.controller).toBe('france');
  });

  it('moves armour two regions through friendly ground, infantry one', () => {
    const world = miniWorld();
    const s0 = miniState(world);
    const arm = s0.units.find((u) => u.kind === 'armour')!;
    const inf = s0.units.find((u) => u.nation === 'germany' && u.location === 'berlin')!;
    s0.units.find((u) => u.nation === 'germany' && u.location === 'ruhr' && u.kind === 'infantry')!.location = 'berlin';
    const s1 = runSeason(world, s0, { axis: { moves: [{ unit: arm.id, to: 'berlin' }, { unit: inf.id, to: 'ruhr' }] } });
    expect(s1.units.find((u) => u.id === arm.id)!.location).toBe('berlin');
    expect(s1.units.find((u) => u.id === inf.id)!.location).toBe('ruhr');
  });

  it('blocks stepping down from total war without a victory, and peace once at war', () => {
    const world = miniWorld();
    const s0 = miniState(world);
    s0.nations.uk.mobilisation = 'total';
    const will = s0.nations.uk.will!;
    const s1 = runSeason(world, s0, { allies: { mobilisation: { uk: 'war' } } });
    expect(s1.nations.uk.mobilisation).toBe('total');
    expect(s1.nations.uk.will).toBe(will);
    expect(s1.reports[0].rejected[0]).toContain('total war');
    const s2 = runSeason(world, s1, { allies: { mobilisation: { france: 'peace' } } });
    expect(s2.nations.france.mobilisation).toBe('war');
    expect(s2.reports[1].rejected[0]).toContain('peace');
  });

  it('makes total war a ramped bet: resolve on the switch, half the gain at first, a lost Major costs more', () => {
    const world = miniWorld();
    const total = world.rules.mobilisation.total;
    const s0 = miniState(world);
    const will = s0.nations.uk.will!;
    const s1 = runSeason(world, s0, { allies: { mobilisation: { uk: 'total' } } });
    expect(s1.nations.uk.mobilisation).toBe('total');
    expect(s1.nations.uk.totalSince).toBe(1);
    expect(s1.nations.uk.will).toBe(will - total.willCostOnSwitch!);
    expect(s1.reports[0].events).toContain('UK goes over to total war.');
    // The first season pays half the gain over war; the next pays all of it.
    const war = world.rules.mobilisation.war.share;
    expect(mobilisationShare(s1, world.rules, 'uk')).toBe(total.share);
    const first = { ...s1, turn: 1 };
    expect(mobilisationShare(first, world.rules, 'uk')).toBeCloseTo(war + (total.share - war) * total.firstSeasonGain!);
  });

  it('replays exactly from the same seed', () => {
    const world = miniWorld(defaultRules);
    const orders = (s: ReturnType<typeof miniState>) => ({ axis: { attacks: [{ from: 'ruhr', target: 'paris', units: ids(s, 'germany', 'ruhr'), major: true }] } });
    const a0 = miniState(world, 42);
    const b0 = miniState(world, 42);
    expect(JSON.stringify(runSeason(world, a0, orders(a0)))).toBe(JSON.stringify(runSeason(world, b0, orders(b0))));
  });
});
