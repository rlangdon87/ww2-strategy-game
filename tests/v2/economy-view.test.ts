// Economy layer step E1: the lifelines, the income forecast and the race against 1941 are views, so they must agree
// with the rules the season loop applies. Checked on hand-set cases and across AI-vs-AI campaigns on the real map.
import { describe, expect, it } from 'vitest';
import { planNeutralOrders, planOrders } from '../../src/v2/ai';
import { incomeFor, resourceAccess } from '../../src/v2/economy';
import { cardsOnOffer } from '../../src/v2/cards';
import { forecastIncome, historyRace, mobilisationOptions, previewCard } from '../../src/v2/forecast';
import { blockade, lifelineDefs, lifelines, type LifelineStatus } from '../../src/v2/lifelines';
import { loadMap } from '../../src/v2/map';
import { defaultRules } from '../../src/v2/rules';
import { start1939 } from '../../src/v2/scenario';
import { runSeason, type World } from '../../src/v2/season';
import { initialState } from '../../src/v2/setup';
import { activeMajors } from '../../src/v2/state';
import type { CampaignState, Mobilisation } from '../../src/v2/types';
import { realRegionData } from './fixture';

const data = realRegionData();
const world: World | null = data ? { map: loadMap(data), rules: defaultRules, scenario: start1939 } : null;
const LEVELS: Mobilisation[] = ['peace', 'war', 'total'];

const byId = (s: CampaignState, w: World) => Object.fromEntries(lifelines(s, w.map, w.rules, w.scenario).map((l) => [l.id, l])) as Record<string, LifelineStatus>;
const clone = (s: CampaignState): CampaignState => structuredClone(s);

/** Every check that ties a view to the rules, for one state. Returns how many checks ran. */
function checkState(w: World, s: CampaignState): number {
  let checks = 0;
  const lines = byId(s, w);
  const germanyFighting = s.nations.germany.status === 'active' && s.nations.germany.alignment === 'axis';
  if (germanyFighting) {
    const res = resourceAccess(s, w.map, w.scenario, 'germany');
    expect(lines.swedish_ore.state === 'cut', `ore, turn ${s.turn}`).toBe(!res.iron);
    const oil = [lines.romanian_oil, lines.soviet_trade].filter((l) => l.nation === 'germany');
    if (oil.length === 2) expect(oil.some((l) => l.state !== 'cut'), `oil, turn ${s.turn}`).toBe(res.oil);
    checks += 2;
  }
  if (s.nations.uk.status === 'active') {
    expect(lines.atlantic_convoys.state === 'cut').toBe(s.shipping < w.rules.shipping.halfAt);
    checks += 1;
  }
  for (const l of Object.values(lines)) {
    if (l.state === 'cut') expect(l.cutAt, l.id).toBeTruthy();
    if (l.state !== 'cut') expect(l.cutAt, l.id).toBeUndefined();
    expect(l.why.length, l.id).toBeGreaterThan(0);
  }
  for (const id of activeMajors(s)) {
    for (const level of LEVELS) {
      const f = forecastIncome(w, s, id, level);
      // A switch to total war pays half its gain in the first season (totalSince = this season).
      const switching = level === 'total' && s.nations[id].mobilisation !== 'total';
      const totalSince = switching ? s.turn : s.nations[id].totalSince;
      const view = { ...s, nations: { ...s.nations, [id]: { ...s.nations[id], mobilisation: level, totalSince } } };
      expect(f.total, `${id} ${level} turn ${s.turn}`).toBe(incomeFor(view, w.map, w.rules, w.scenario, id).total);
      expect(f.lines.reduce((t, l) => t + l.value, 0), `${id} ${level} lines`).toBe(f.total);
      checks += 2;
    }
  }
  return checks;
}

describe.skipIf(!world)('economy view (E1)', () => {
  const w = world!;

  it('reads the 1939 start: ore by the Baltic, oil from Romania and Stalin, U-boats on the convoys, the blockade on', () => {
    const s = initialState(w.map, w.scenario, w.rules, 1);
    const l = byId(s, w);
    expect(lifelineDefs.map((d) => d.id)).toEqual(['swedish_ore', 'romanian_oil', 'soviet_trade', 'atlantic_convoys']);
    expect(l.swedish_ore).toMatchObject({ state: 'flowing', nation: 'germany', side: 'axis' });
    expect(l.swedish_ore.path).toContain('baltic');
    expect(l.romanian_oil.state).not.toBe('cut');
    expect(l.soviet_trade.state).not.toBe('cut');
    expect(l.soviet_trade.why).toMatch(/sells its oil/);
    expect(l.atlantic_convoys.nation).toBe('uk');
    expect(blockade(s)).toMatchObject({ active: true, by: 'uk', against: 'axis' });
    checkState(w, s);
  });

  it('cuts the winter ore at Narvik when the Allies hold northern Norway', () => {
    const s = clone(initialState(w.map, w.scenario, w.rules, 1));
    s.turn = 2; // winter 1939-40
    expect(byId(s, w).swedish_ore.path).toContain('north_norway');
    s.regions.north_norway.controller = 'uk';
    const ore = byId(s, w).swedish_ore;
    expect(ore).toMatchObject({ state: 'cut', cutAt: 'north_norway' });
    expect(resourceAccess(s, w.map, w.scenario, 'germany').iron).toBe(false);
    const f = forecastIncome(w, s, 'germany');
    expect(f.lines.find((x) => x.id === 'iron')!.value).toBeLessThan(0);
    checkState(w, s);
  });

  it('cuts Romanian oil when Romania falls to a power that will not sell, and Soviet oil when Stalin stops trading', () => {
    const s = clone(initialState(w.map, w.scenario, w.rules, 1));
    s.regions.romania.controller = 'uk';
    expect(byId(s, w).romanian_oil).toMatchObject({ state: 'cut', cutAt: 'romania' });
    s.nations.germany.tradeWith = s.nations.germany.tradeWith.filter((n) => n !== 'ussr');
    expect(byId(s, w).soviet_trade).toMatchObject({ state: 'cut', cutAt: 'caucasus' });
    expect(resourceAccess(s, w.map, w.scenario, 'germany').oil).toBe(false);
    checkState(w, s);
  });

  it('halves, then cuts, the convoys as the shipping track falls', () => {
    const s = clone(initialState(w.map, w.scenario, w.rules, 1));
    s.shipping = w.rules.shipping.halfAt;
    expect(byId(s, w).atlantic_convoys.state).toBe('threatened');
    expect(forecastIncome(w, s, 'uk').lines.find((x) => x.id === 'imports')!.value).toBe(Math.floor(w.rules.shipping.importBonus.uk / 2));
    s.shipping = w.rules.shipping.halfAt - 1;
    expect(byId(s, w).atlantic_convoys).toMatchObject({ state: 'cut', cutAt: 'atlantic' });
    expect(forecastIncome(w, s, 'uk').lines.find((x) => x.id === 'imports')).toBeUndefined();
  });

  it('shows the three mobilisation levels: no peace at war, total war ramps up and locks until a victory', () => {
    const s = clone(initialState(w.map, w.scenario, w.rules, 1));
    const total = w.rules.mobilisation.total;
    const opts = mobilisationOptions(w, s, 'germany');
    expect(opts.map((o) => o.level)).toEqual(LEVELS);
    expect(opts.find((o) => o.current)!.change).toBe(0);
    expect(opts[0].total).toBeLessThan(opts[1].total);
    expect(opts[1].total).toBeLessThan(opts[2].total);
    // Germany is at war: peace is gone.
    expect(opts[0].allowed).toBe(false);
    expect(opts[0].why).toContain('peace');
    // Total war: half the gain in the first season, all of it after; resolve paid once on the switch.
    expect(opts[2].later).toBeGreaterThan(opts[2].total);
    expect(opts[2].total - opts[1].total).toBeLessThan(opts[2].later - opts[1].total);
    expect(opts[2].willCostOnSwitch).toBe(total.willCostOnSwitch);
    expect(opts[2].lostMajorExtraWill).toBe(total.lostMajorExtraWill);
    expect(opts[1].willCostOnSwitch).toBe(0);
    // Italy is neutral: every level is open.
    expect(mobilisationOptions(w, s, 'italy').every((o) => o.allowed)).toBe(true);
    s.nations.germany.mobilisation = 'total';
    s.nations.germany.totalSince = 1;
    s.flags['won:germany'] = false;
    const locked = mobilisationOptions(w, s, 'germany');
    expect(locked.filter((o) => !o.allowed).map((o) => o.level)).toEqual(['peace', 'war']);
    expect(locked[2].willCostOnSwitch).toBe(0);
    s.flags['won:germany'] = true;
    expect(mobilisationOptions(w, s, 'germany').filter((o) => !o.allowed).map((o) => o.level)).toEqual(['peace']);
  });

  it('puts the Axis far behind 1941 at the start, with ten seasons to go', () => {
    const r = historyRace(w, initialState(w.map, w.scenario, w.rules, 1));
    expect(r.verdict).toBe('behind');
    expect(r.seasonsLeft).toBe(w.rules.campaign.turns);
    expect(r.missing).toContain('paris');
    expect(r.historical - r.axisIndustry).toBe(-r.gap);
  });

  it('agrees with the rules across AI-vs-AI campaigns: lifelines, forecasts, income paid and the final verdict', () => {
    let checks = 0;
    let paid = 0;
    let matched = 0;
    const cuts: Record<string, number> = {};
    for (let seed = 1; seed <= 12; seed++) {
      let s = initialState(w.map, w.scenario, w.rules, seed);
      while (!s.over) {
        checks += checkState(w, s);
        for (const l of lifelines(s, w.map, w.rules, w.scenario)) if (l.state === 'cut') cuts[l.id] = (cuts[l.id] ?? 0) + 1;
        const orders = { axis: planOrders(w, s, 'axis'), allies: planOrders(w, s, 'allies'), neutral: planNeutralOrders(w, s) };
        const forecast: Record<string, number> = {};
        for (const id of activeMajors(s)) {
          const side = s.nations[id].alignment as 'axis' | 'allies';
          forecast[id] = forecastIncome(w, s, id, orders[side]?.mobilisation?.[id]).total;
        }
        // Cards played this season change it too: the card preview says by how much.
        for (const { card, side } of cardsOnOffer(w, s)) {
          const picked = orders[side]?.cards?.[card.id] ?? card.default;
          for (const [id, d] of Object.entries(previewCard(w, s, card.id).find((p) => p.option === picked)!.income)) forecast[id] += d;
        }
        const next = runSeason(w, s, orders);
        // Events come before income, so a season with a war declared or a region changing hands can differ.
        for (const [id, got] of Object.entries(next.reports.at(-1)!.income)) {
          if (!(id in forecast)) continue;
          paid += 1;
          if (got === forecast[id]) matched += 1;
        }
        s = next;
      }
      const r = historyRace(w, s);
      expect(r.axisIndustry).toBe(s.result!.axisIndustry);
      expect(r.historical).toBe(s.result!.historicalAxisIndustry);
      if (s.result!.reason.startsWith('Winter 1941')) {
        expect({ ahead: 'axis', behind: 'allies', level: 'draw' }[r.verdict]).toBe(s.result!.winner);
      }
    }
    console.log(`economy view: ${checks} checks; forecast = income paid in ${matched}/${paid} seasons; seasons cut: ${JSON.stringify(cuts)}`);
    expect(matched / paid).toBeGreaterThan(0.85);
  });
});
