// Whole campaigns on the real Europe map, run headless by the baseline AI on both sides.
// Skipped until the region data (PR 7, src/data/europe-regions.json) is on the branch.
import { describe, expect, it } from 'vitest';
import { incomeFor } from '../../src/v2/economy';
import { playCampaign } from '../../src/v2/headless';
import { loadMap } from '../../src/v2/map';
import { defaultRules } from '../../src/v2/rules';
import { start1939 } from '../../src/v2/scenario';
import { initialState } from '../../src/v2/setup';
import { regionSide, sideOf } from '../../src/v2/state';
import { runSeason, type World } from '../../src/v2/season';
import { planOrders } from '../../src/v2/ai';
import { realRegionData } from './fixture';

const data = realRegionData();
const world: World | null = data ? { map: loadMap(data), rules: defaultRules, scenario: start1939 } : null;

describe.skipIf(!world)('v2 campaign on the Europe map', () => {
  const w = world!;

  it('sets up September 1939 with Poland divided and the design-doc incomes', () => {
    const s = initialState(w.map, w.scenario, w.rules, 1);
    expect(s.regions.warsaw.controller).toBe('germany');
    expect(s.regions.east_poland.controller).toBe('ussr');
    expect(s.nations.poland.status).toBe('conquered');
    const inc = (n: string) => incomeFor(s, w.map, w.rules, w.scenario, n).total;
    // Design doc: Germany 13 (+ half of occupied Poland), UK 10 + imports, France 7, Italy 2, USSR 13.
    expect(inc('germany')).toBe(15);
    expect(inc('uk')).toBe(13);
    expect(inc('france')).toBe(7);
    expect(inc('italy')).toBe(2);
    expect(inc('ussr')).toBe(13);
    // Every unit sits somewhere real, and every land unit stands on its own side's ground.
    for (const u of s.units) {
      expect(u.location in w.map.regions || u.location in w.map.seaZones).toBe(true);
      if (u.location in w.map.regions) expect(regionSide(s, u.location)).toBe(sideOf(s, u.nation));
    }
  });

  it('plays a full campaign with the AI on both sides, keeping the state consistent every season', () => {
    let s = initialState(w.map, w.scenario, w.rules, 7);
    for (let i = 0; i < w.rules.campaign.turns && !s.over; i++) {
      s = runSeason(w, s, { axis: planOrders(w, s, 'axis'), allies: planOrders(w, s, 'allies') });
      for (const u of s.units) {
        expect(u.strength).toBeGreaterThan(0);
        expect(u.strength).toBeLessThanOrEqual(u.full);
        if (u.location in w.map.regions && (u.kind === 'infantry' || u.kind === 'armour')) {
          expect(regionSide(s, u.location), `${u.id} ${u.nation} in ${u.location}`).toBe(sideOf(s, u.nation));
        }
      }
      for (const n of Object.values(s.nations)) expect(n.bank).toBeGreaterThanOrEqual(0);
      expect(new Set(s.units.map((u) => u.id)).size).toBe(s.units.length);
    }
    expect(s.over).toBe(true);
    expect(s.result).toBeDefined();
    expect(s.reports.length).toBeGreaterThan(0);
  });

  it('is deterministic for a seed and varies between seeds', () => {
    const a = playCampaign(w, { seed: 3 });
    const b = playCampaign(w, { seed: 3 });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    const outcomes = new Set(Array.from({ length: 6 }, (_, i) => JSON.stringify(playCampaign(w, { seed: 100 + i }).regions)));
    expect(outcomes.size).toBeGreaterThan(1);
  });

  it('prints a short AI-vs-AI summary across seeds', () => {
    const results: Record<string, number> = { axis: 0, allies: 0, draw: 0 };
    let franceFalls = 0;
    const N = 20;
    for (let seed = 1; seed <= N; seed++) {
      const s = playCampaign(w, { seed });
      results[s.result!.winner] += 1;
      if (s.nations.france.status !== 'active') franceFalls += 1;
    }
    console.log(`v2 baseline AI, ${N} campaigns: Axis ${results.axis}, Allies ${results.allies}, draw ${results.draw}; France falls in ${franceFalls}`);
    expect(results.axis + results.allies + results.draw).toBe(N);
  });
});
