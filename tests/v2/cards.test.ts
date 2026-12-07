// Economy layer step E2: economic cards. Dealing (window, condition, one per power a season), playing (orders,
// default, refusal), the three effect kinds, the computer's answers and the card preview.
import { describe, expect, it } from 'vitest';
import { planOrders } from '../../src/v2/ai';
import { cardIncome, cardsOnOffer, economicCards, occupiedShare, planCards } from '../../src/v2/cards';
import { incomeFor } from '../../src/v2/economy';
import { hashRandom } from '../../src/v2/random';
import { forecastIncome, previewCard } from '../../src/v2/forecast';
import { loadMap } from '../../src/v2/map';
import { defaultRules } from '../../src/v2/rules';
import { start1939 } from '../../src/v2/scenario';
import { runSeason, type World } from '../../src/v2/season';
import { initialState } from '../../src/v2/setup';
import type { CampaignState } from '../../src/v2/types';
import { realRegionData } from './fixture';

const data = realRegionData();
const world: World | null = data ? { map: loadMap(data), rules: defaultRules, scenario: start1939 } : null;
const OCCUPIED = ['france_north', 'paris', 'france_west', 'france_east'];

/** Summer 1940 (or the turn given), France beaten and occupied, the Soviet Union still neutral. */
function afterFrance(w: World, turn = 4): CampaignState {
  const s = initialState(w.map, w.scenario, w.rules, 3);
  s.turn = turn;
  s.nations.france.status = 'surrendered';
  s.nations.france.alignment = 'neutral';
  s.nations.france.lastAttacker = 'germany';
  s.units = s.units.filter((u) => u.nation !== 'france');
  for (const r of OCCUPIED) s.regions[r].controller = 'germany';
  return s;
}

const offerIds = (s: CampaignState) => cardsOnOffer(s).map((o) => o.card.id);

describe.skipIf(!world)('economic cards (E2)', () => {
  const w = world!;

  it('deals nothing at the start of the war', () => {
    expect(offerIds(initialState(w.map, w.scenario, w.rules, 1))).toEqual([]);
  });

  it('deals one card per power a season: the occupation first, then the army for the East', () => {
    const s = afterFrance(w);
    expect(offerIds(s)).toEqual(['plunder-or-harness']);
    const next = runSeason(w, s, {});
    expect(next.reports.at(-1)!.cards).toEqual([{ card: 'plunder-or-harness', nation: 'germany', option: 'b' }]);
    expect(offerIds(next)).toEqual(['stand-down-or-expand']);
    const later = runSeason(w, next, { axis: { cards: { 'stand-down-or-expand': 'b' } } });
    expect(later.reports.at(-1)!.cards![0].option).toBe('b');
    expect(offerIds(later)).toEqual([]);
  });

  it('closes the East card once its window passes or the Soviet Union is at war', () => {
    const s = afterFrance(w, 8);
    s.economy!.played['plunder-or-harness'] = [{ turn: 4, nation: 'germany', option: 'a' }];
    expect(offerIds(s)).toEqual([]);
    const t = afterFrance(w, 6);
    t.economy!.played['plunder-or-harness'] = [{ turn: 4, nation: 'germany', option: 'a' }];
    expect(offerIds(t)).toEqual(['stand-down-or-expand']);
    t.nations.ussr.alignment = 'allies';
    expect(offerIds(t)).toEqual([]);
  });

  it('plunder pays more now and runs down; harness pays less and grows', () => {
    const base = afterFrance(w);
    const before = incomeFor(base, w.map, w.rules, w.scenario, 'germany');
    const plunder = runSeason(w, base, { axis: { cards: { 'plunder-or-harness': 'a' } } });
    const harness = runSeason(w, base, { axis: { cards: { 'plunder-or-harness': 'b' } } });
    expect(plunder.reports.at(-1)!.income.germany).toBeGreaterThan(before.total);
    expect(harness.reports.at(-1)!.income.germany).toBeLessThan(before.total);
    expect(occupiedShare(plunder, w.rules, 'france')).toBeCloseTo(0.6);
    expect(occupiedShare(harness, w.rules, 'france')).toBeCloseTo(0.4);
    let p = plunder;
    let h = harness;
    for (let i = 0; i < 4; i++) {
      p = runSeason(w, p, {});
      h = runSeason(w, h, {});
    }
    expect(occupiedShare(p, w.rules, 'france')).toBeCloseTo(0.2);
    expect(occupiedShare(h, w.rules, 'france')).toBeCloseTo(0.7);
    // Other occupied nations keep the rules' share.
    expect(occupiedShare(p, w.rules, 'belgium')).toBe(w.rules.occupiedIndustryShare);
  });

  it('standing down sends four infantry points home for 2 IP a season over four seasons', () => {
    const s = afterFrance(w, 5);
    s.economy!.played['plunder-or-harness'] = [{ turn: 4, nation: 'germany', option: 'b' }];
    const before = forecastIncome(w, s, 'germany').total;
    const preview = previewCard(w, s, 'stand-down-or-expand');
    expect(preview.find((p) => p.option === 'a')!.income).toEqual({ germany: 2 });
    expect(preview.find((p) => p.option === 'b')!.income).toEqual({ germany: -3 });
    const infantry = (st: CampaignState) => st.units.filter((u) => u.nation === 'germany' && u.kind === 'infantry').reduce((t, u) => t + u.full, 0);
    const t0 = runSeason(w, s, { axis: { cards: { 'stand-down-or-expand': 'a' } } });
    const tB = runSeason(w, s, { axis: { cards: { 'stand-down-or-expand': 'b' } } });
    expect(t0.reports.at(-1)!.income.germany).toBe(before + 2);
    expect(infantry(t0)).toBeLessThan(infantry(tB));
    let t = t0;
    for (const turn of [6, 7, 8]) {
      expect(t.turn).toBe(turn);
      expect(cardIncome(t, 'germany')).toBe(2);
      t = runSeason(w, t, {});
    }
    expect(cardIncome(t, 'germany')).toBe(0);
  });

  it('expanding sends two armies next season and two panzer strength points the season after, to the East', () => {
    const s = afterFrance(w, 5);
    s.economy!.played['plunder-or-harness'] = [{ turn: 4, nation: 'germany', option: 'b' }];
    const east = ['warsaw', 'east_prussia', 'south_poland', 'west_poland'];
    const strength = (st: CampaignState, kind: string) => st.units.filter((u) => u.nation === 'germany' && u.kind === kind).reduce((t, u) => t + u.full, 0);
    const t = runSeason(w, s, { axis: { cards: { 'stand-down-or-expand': 'b' } } });
    const cardBuilds = t.builds.filter((b) => b.nation === 'germany' && east.includes(b.location));
    expect(cardBuilds.filter((b) => b.kind === 'infantry' && b.readyTurn === 6)).toHaveLength(2);
    expect(cardBuilds.filter((b) => b.kind === 'armour' && b.readyTurn === 7)).toHaveLength(2);
    const t2 = runSeason(w, runSeason(w, t, {}), {});
    expect(strength(t2, 'armour')).toBeGreaterThanOrEqual(strength(t, 'armour') + 2);
  });

  it('refuses a card that was not dealt, and the wrong side answering', () => {
    const s = afterFrance(w);
    const t = runSeason(w, s, { axis: { cards: { 'stand-down-or-expand': 'a' } }, allies: { cards: { 'plunder-or-harness': 'a' } } });
    expect(t.reports.at(-1)!.rejected.filter((r) => r.startsWith('card '))).toHaveLength(2);
    expect(t.reports.at(-1)!.cards).toEqual([{ card: 'plunder-or-harness', nation: 'germany', option: 'b' }]);
  });

  it('the computer answers its own cards, from the seed, and plays both options across campaigns', () => {
    const s = afterFrance(w);
    expect(Object.keys(planCards(w, s, 'allies'))).toEqual([]);
    expect(Object.keys(planOrders(w, s, 'axis').cards ?? {})).toEqual(['plunder-or-harness']);
    const picks = new Set<string>();
    for (let seed = 1; seed <= 40; seed++) picks.add(planCards(w, { ...s, seed }, 'axis')['plunder-or-harness']);
    expect([...picks].sort()).toEqual(['a', 'b']);
  });

  it('rolls the computer\'s dice between 0 and 1, evenly', () => {
    const xs = Array.from({ length: 4000 }, (_, i) => hashRandom(i * 2654435761, `card:x:${i % 10}`));
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...xs)).toBeLessThan(1);
    expect(xs.filter((x) => x < 0.5).length / xs.length).toBeCloseTo(0.5, 1);
  });

  it('keeps the card data complete', () => {
    for (const c of economicCards) {
      expect(c.options.a.effects.length + c.options.b.effects.length, c.id).toBeGreaterThan(0);
      expect(['a', 'b']).toContain(c.default);
      expect(c.ai.a).toBeGreaterThanOrEqual(0);
      expect(c.ai.a).toBeLessThanOrEqual(1);
      expect(c.history.length, c.id).toBeGreaterThan(20);
      expect(c.source.length, c.id).toBeGreaterThan(10);
    }
  });
});
