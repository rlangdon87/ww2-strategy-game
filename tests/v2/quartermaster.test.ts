// Economy step E4, part 1: the quartermaster spends to a priority, places each strength point where it is needed and
// shows it as a ghost; every purchase it makes is one the rules accept; the computer spends through it.
import { describe, expect, it } from 'vitest';
import { planNeutralOrders, planOrders } from '../../src/v2/ai';
import { applyPurchase } from '../../src/v2/economy';
import { loadMap } from '../../src/v2/map';
import { PRIORITIES, frontRegions, placementOptions, quartermaster } from '../../src/v2/quartermaster';
import { defaultRules } from '../../src/v2/rules';
import { start1939 } from '../../src/v2/scenario';
import { runSeason, type World } from '../../src/v2/season';
import { initialState } from '../../src/v2/setup';
import { activeMajors, sideOf } from '../../src/v2/state';
import type { CampaignState } from '../../src/v2/types';
import { realRegionData } from './fixture';

const data = realRegionData();
const world: World | null = data ? { map: loadMap(data), rules: defaultRules, scenario: start1939 } : null;

/** Spring 1940 in a computer campaign, with money in Germany's bank. */
function spring1940(w: World): CampaignState {
  let s = initialState(w.map, w.scenario, w.rules, 3);
  while (s.turn < 3) s = runSeason(w, s, { axis: planOrders(w, s, 'axis'), allies: planOrders(w, s, 'allies'), neutral: planNeutralOrders(w, s) });
  s.nations.germany.bank = 30;
  return s;
}

describe.skipIf(!world)('the quartermaster', () => {
  const w = world!;
  const cost = (k: string) => (w.rules.costs as Record<string, number>)[k];

  it('refits first, spends no more than the budget, and gives every purchase a ghost', () => {
    const s = spring1940(w);
    const hurt = s.units.find((u) => u.nation === 'germany' && u.kind === 'infantry')!;
    hurt.strength = hurt.full - 2;
    for (const p of PRIORITIES) {
      const plan = quartermaster(w, s, 'germany', p);
      expect(plan.purchases[0], p).toMatchObject({ kind: 'repair' });
      expect(plan.ghosts.map((g) => g.purchase)).toEqual(plan.purchases);
      const spent = plan.ghosts.reduce((t, g) => t + g.cost, 0);
      expect(spent + plan.left, p).toBe(s.nations.germany.bank + s.nations.germany.lastIncome);
      // Money is left only when the units are full and the season's new army groups are raised.
      if (plan.left >= cost('infantry')) expect(plan.purchases.filter((x) => x.location && x.kind !== 'fort').length, p).toBe(w.rules.ai?.newUnitsPerSeason ?? 2);
      for (const g of plan.ghosts) expect(g.readyTurn).toBe(s.turn + (g.kind === 'repair' ? 0 : (w.rules.buildDelay as Record<string, number>)[g.kind]));
    }
    expect(quartermaster(w, s, 'germany', 'balanced', { refits: false }).purchases.some((p) => p.kind === 'repair')).toBe(false);
  });

  it('buys to the priority: panzers with oil, infantry and a fort for defence', () => {
    const s = spring1940(w);
    const kinds = (p: typeof PRIORITIES[number], budget = 40) => quartermaster(w, s, 'germany', p, { refits: false, budget }).purchases.map((x) => x.kind);
    const panzers = kinds('panzers');
    expect(panzers).toContain('armour');
    expect(panzers).toContain('air');
    expect(panzers.filter((k) => k === 'armour').length).toBeGreaterThan(kinds('balanced').filter((k) => k === 'armour').length);
    const defence = quartermaster(w, s, 'germany', 'defence', { refits: false, budget: 40 });
    expect(defence.purchases[0].kind).toBe('fort');
    expect(frontRegions(w, s, 'germany').has(defence.purchases[0].location!)).toBe(true);
    expect(defence.purchases.slice(1).every((p) => p.kind === 'infantry')).toBe(true);
    // No oil, no tanks.
    s.nations.germany.tradeWith = [];
    s.regions.romania.controller = 'ussr';
    expect(kinds('panzers')).not.toContain('armour');
  });

  it('puts reinforcements on front units first, smallest first', () => {
    const s = spring1940(w);
    const front = frontRegions(w, s, 'germany');
    const plan = quartermaster(w, s, 'germany', 'balanced', { refits: false });
    const first = plan.ghosts.find((g) => g.purchase.target);
    expect(first && front.has(first.location)).toBe(true);
  });

  it('only buys what the rules accept, for every power, priority and season of a computer campaign', () => {
    let s = initialState(w.map, w.scenario, w.rules, 5);
    let checked = 0;
    while (!s.over) {
      for (const nation of activeMajors(s)) {
        if (sideOf(s, nation) === 'neutral') continue;
        for (const p of PRIORITIES) {
          const trial: CampaignState = structuredClone(s);
          const plan = quartermaster(w, trial, nation, p);
          trial.nations[nation].bank = plan.ghosts.reduce((t, g) => t + g.cost, 0) + plan.left;
          for (const x of plan.purchases) {
            const r = applyPurchase(trial, w.map, w.rules, x);
            expect(r.ok, `${nation} ${p} turn ${s.turn}: ${JSON.stringify(x)} ${r.reason}`).toBe(true);
            checked += 1;
          }
        }
      }
      s = runSeason(w, s, { axis: planOrders(w, s, 'axis'), allies: planOrders(w, s, 'allies'), neutral: planNeutralOrders(w, s) });
    }
    expect(checked).toBeGreaterThan(100);
  });

  it('lists where a ghost can be moved: units with room, and regions held in supply (home regions only under the old rule)', () => {
    const s = spring1940(w);
    const opts = placementOptions(w, s, 'germany', 'infantry');
    const full = s.units.find((u) => u.nation === 'germany' && u.kind === 'infantry')!;
    full.full = w.rules.maxStrength.infantry;
    expect(placementOptions(w, s, 'germany', 'infantry').some((o) => o.target === full.id)).toBe(false);
    expect(opts.some((o) => o.location === 'berlin')).toBe(true);
    expect(opts.some((o) => o.location === 'warsaw')).toBe(true);
    const home = { ...w, rules: { ...w.rules, newUnitsAt: 'home' as const } };
    expect(placementOptions(home, s, 'germany', 'infantry').every((o) => o.target || w.map.regions[o.location!].nation === 'germany')).toBe(true);
  });

  it('forms new army groups at the front region that needs them most once the units there are full', () => {
    const s = spring1940(w);
    for (const u of s.units) if (u.nation === 'germany') u.full = w.rules.maxStrength[u.kind as 'infantry'] ?? u.full;
    const plan = quartermaster(w, s, 'germany', 'balanced', { refits: false });
    const fresh = plan.purchases.filter((p) => p.location);
    expect(fresh.length).toBeGreaterThan(0);
    expect(fresh.every((p) => frontRegions(w, s, 'germany').has(p.location!))).toBe(true);
    for (const p of fresh) expect(applyPurchase(structuredClone(s), w.map, w.rules, p).ok).toBe(true);
    // Under the home-only rule they form at the capital, and the rules refuse a new unit in occupied Poland.
    const home = { ...w, rules: { ...w.rules, newUnitsAt: 'home' as const } };
    expect(quartermaster(home, s, 'germany', 'balanced', { refits: false }).purchases.filter((p) => p.location).every((p) => p.location === 'berlin')).toBe(true);
    expect(applyPurchase(structuredClone(s), w.map, home.rules, { nation: 'germany', kind: 'infantry', location: 'warsaw' }).ok).toBe(false);
  });
});
