// Economy layer step E2: economic cards. Dealing (window, condition, one answered per side a season), playing (orders,
// default, refusal), the three effect kinds, the computer's answers and the card preview.
import { describe, expect, it } from 'vitest';
import { planOrders } from '../../src/v2/ai';
import {
  cardIncome, cardsOnOffer, economicCards, economySeasonStart, lendLeaseBegun, occupiedShare, planCards, regionIndustry, relocatedIndustry, threatenedIndustry,
} from '../../src/v2/cards';
import { lifelines } from '../../src/v2/lifelines';
import { incomeFor, resourceAccess } from '../../src/v2/economy';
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

/** Economic cards dealt this season to one power (Germany unless named); crisis cards have their own tests. */
const ECONOMIC = new Set(economicCards.map((c) => c.id));
const offerIds = (s: CampaignState, nation = 'germany') => cardsOnOffer(world!, s, economicCards).filter((o) => o.nation === nation).map((o) => o.card.id);
const germanCards = (s: CampaignState) => (s.reports.at(-1)!.cards ?? []).filter((c) => c.nation === 'germany' && ECONOMIC.has(c.card));

describe.skipIf(!world)('economic cards (E2)', () => {
  const w = world!;

  it('deals only the card for Britain\'s gold at the start of the war', () => {
    const s = initialState(w.map, w.scenario, w.rules, 1);
    expect(offerIds(s)).toEqual([]);
    expect(offerIds(s, 'uk')).toEqual(['britains-gold']);
  });

  it('lists every card due, highest priority first; one is answered and the rest go as history did when their window closes', () => {
    const s = afterFrance(w);
    s.economy!.played['guarantee-romania'] = [{ turn: 3, nation: 'germany', option: 'b' }];
    expect(offerIds(s)).toEqual(['plunder-or-harness', 'stand-down-or-expand']);
    expect(cardsOnOffer(w, s, economicCards).filter((o) => o.nation === 'germany').map((o) => o.last)).toEqual([true, false]);
    const next = runSeason(w, s, {});
    // Left alone: the occupation goes as history did now; the army for the East stays on offer until spring 1941.
    expect(germanCards(next)).toEqual([{ card: 'plunder-or-harness', nation: 'germany', option: 'b' }]);
    expect(offerIds(next)).toEqual(['stand-down-or-expand']);
    const later = runSeason(w, next, { axis: { cards: { 'stand-down-or-expand': 'b' } } });
    expect(germanCards(later)[0]).toMatchObject({ card: 'stand-down-or-expand', option: 'b', chosen: true });
    expect(offerIds(later)).toEqual(['deliveries-to-stalin']);
  });

  it('plays a card left alone with its default in the last season of its window', () => {
    const s = afterFrance(w, 7);
    s.economy!.played['plunder-or-harness'] = [{ turn: 4, nation: 'germany', option: 'a' }];
    expect(cardsOnOffer(w, s).find((o) => o.card.id === 'stand-down-or-expand')!.last).toBe(true);
    const t = runSeason(w, s, {});
    expect(germanCards(t)).toEqual([{ card: 'stand-down-or-expand', nation: 'germany', option: 'a' }]);
  });

  it('closes the East card once its window passes or the Soviet Union is at war', () => {
    const s = afterFrance(w, 9);
    s.economy!.played['plunder-or-harness'] = [{ turn: 4, nation: 'germany', option: 'a' }];
    expect(offerIds(s)).toEqual([]);
    const t = afterFrance(w, 7);
    t.economy!.played['plunder-or-harness'] = [{ turn: 4, nation: 'germany', option: 'a' }];
    expect(offerIds(t)).toEqual(['stand-down-or-expand']);
    t.nations.ussr.alignment = 'allies';
    expect(offerIds(t)).toEqual([]);
  });

  it('plunder pays more now and runs down; harness pays less and grows', () => {
    const base = afterFrance(w);
    base.economy!.played['guarantee-romania'] = [{ turn: 3, nation: 'germany', option: 'b' }];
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
    s.economy!.played['guarantee-romania'] = [{ turn: 3, nation: 'germany', option: 'b' }];
    s.flags.pact = false; // no Soviet trade card this winter, to count this card alone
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
    s.economy!.played['guarantee-romania'] = [{ turn: 3, nation: 'germany', option: 'b' }];
    const east = ['warsaw', 'east_prussia', 'south_poland', 'west_poland'];
    const strength = (st: CampaignState, kind: string) => st.units.filter((u) => u.nation === 'germany' && u.kind === kind).reduce((t, u) => t + u.full, 0);
    const t = runSeason(w, s, { axis: { cards: { 'stand-down-or-expand': 'b' } } });
    const cardBuilds = t.builds.filter((b) => b.nation === 'germany' && east.includes(b.location));
    expect(cardBuilds.filter((b) => b.kind === 'infantry' && b.readyTurn === 6)).toHaveLength(2);
    expect(cardBuilds.filter((b) => b.kind === 'armour' && b.readyTurn === 7)).toHaveLength(2);
    const t2 = runSeason(w, runSeason(w, t, {}), {});
    expect(strength(t2, 'armour')).toBeGreaterThanOrEqual(strength(t, 'armour') + 2);
  });

  it('refuses a second card from the same side, and the wrong side answering', () => {
    const s = afterFrance(w);
    s.economy!.played['guarantee-romania'] = [{ turn: 3, nation: 'germany', option: 'b' }];
    const t = runSeason(w, s, {
      axis: { cards: { 'stand-down-or-expand': 'b', 'plunder-or-harness': 'a' } },
      allies: { cards: { 'plunder-or-harness': 'b' } },
    });
    const refused = t.reports.at(-1)!.rejected.filter((r) => r.startsWith('card '));
    expect(refused).toHaveLength(2);
    expect(refused.join(' ')).toContain('one card a season');
    // The first card in the game's order counts: the occupation, answered.
    expect(germanCards(t)).toEqual([{ card: 'plunder-or-harness', nation: 'germany', option: 'a', chosen: true }]);
  });

  it('the computer answers at most one card of its own, where it wants to change history, and both options happen', () => {
    const s = afterFrance(w);
    s.economy!.played['guarantee-romania'] = [{ turn: 3, nation: 'germany', option: 'b' }];
    expect(Object.keys(planCards(w, s, 'allies'))).not.toContain('plunder-or-harness');
    const picks = new Set<string>();
    for (let seed = 1; seed <= 40; seed++) {
      const cards = planCards(w, { ...s, seed, startSeed: seed }, 'axis');
      expect(Object.keys(cards).length).toBeLessThanOrEqual(1);
      for (const [id, option] of Object.entries(cards)) expect(option).not.toBe(economicCards.find((c) => c.id === id)!.default);
      picks.add(cards['plunder-or-harness'] ?? 'history');
    }
    expect([...picks].sort()).toEqual(['a', 'history']);
    // A forced option (the sims' duels) takes the side's card.
    expect(planCards(w, s, 'axis', economicCards, { 'stand-down-or-expand': 'b' })).toEqual({ 'stand-down-or-expand': 'b' });
  });

  it('deals Deliveries to Stalin each winter of the pact', () => {
    const s = initialState(w.map, w.scenario, w.rules, 1);
    s.turn = 2;
    expect(offerIds(s)).toEqual(['deliveries-to-stalin']);
    s.turn = 3;
    expect(offerIds(s)).not.toContain('deliveries-to-stalin');
    s.turn = 6;
    expect(offerIds(s)).toContain('deliveries-to-stalin');
    s.nations.ussr.alignment = 'allies';
    expect(offerIds(s)).not.toContain('deliveries-to-stalin');
  });

  it('delivering pays Germany 1 IP net and the Soviet Union 1 IP a season, until the year ends or war comes', () => {
    const s = initialState(w.map, w.scenario, w.rules, 1);
    s.turn = 2;
    const g = forecastIncome(w, s, 'germany').total;
    const u = forecastIncome(w, s, 'ussr').total;
    expect(previewCard(w, s, 'deliveries-to-stalin').find((p) => p.option === 'a')!.income).toEqual({ germany: 1, ussr: 1 });
    const t = runSeason(w, s, { axis: { cards: { 'deliveries-to-stalin': 'a' } } });
    expect(t.reports.at(-1)!.income.germany).toBe(g + 1);
    expect(t.reports.at(-1)!.income.ussr).toBe(u + 1);
    expect(cardIncome(t, 'ussr')).toBe(1);
    t.nations.ussr.alignment = 'allies';
    expect(cardIncome(t, 'ussr')).toBe(0);
    expect(cardIncome(t, 'germany')).toBe(0);
  });

  it('holding back risks a suspension: no trade, 3 IP a season lost and no Soviet oil until the year is out', () => {
    let suspended: CampaignState | null = null;
    for (let seed = 1; seed <= 30 && !suspended; seed++) {
      const s = initialState(w.map, w.scenario, w.rules, seed);
      s.turn = 2;
      const t = runSeason(w, s, { axis: { cards: { 'deliveries-to-stalin': 'b' } } });
      expect(cardIncome(t, 'germany')).toBe(3);
      for (let turn = 3; turn <= 5 && !suspended; turn++) {
        const x = structuredClone(t);
        x.turn = turn;
        const notes = economySeasonStart(w, x);
        if (notes.length) suspended = x;
      }
    }
    expect(suspended).not.toBeNull();
    const x = suspended!;
    expect(x.nations.germany.tradeWith).not.toContain('ussr');
    expect(cardIncome(x, 'germany')).toBe(-3);
    const soviet = lifelines(x, w.map, w.rules, w.scenario).find((l) => l.id === 'soviet_trade')!;
    expect(soviet.state).toBe('cut');
    expect(soviet.why).toMatch(/suspended/);
    x.turn = 6;
    economySeasonStart(w, x);
    expect(x.nations.germany.tradeWith).toContain('ussr');
  });

  it('guaranteeing Romania brings it into the Axis, German troops stiffening its army; Hungary still joins later', () => {
    const s = initialState(w.map, w.scenario, w.rules, 1);
    s.turn = 4;
    expect(offerIds(s)).toEqual(['guarantee-romania']);
    const romanian = (st: CampaignState) => st.units.filter((u) => u.nation === 'romania').reduce((t, u) => t + u.full, 0);
    const t = runSeason(w, s, { axis: { cards: { 'guarantee-romania': 'a' } } });
    expect(t.nations.romania.alignment).toBe('axis');
    expect(romanian(t)).toBe(romanian(s) + 2);
    expect(cardIncome(t, 'germany')).toBe(-1);
    const after = afterFrance(w, 5);
    after.nations.romania.alignment = 'axis';
    after.economy!.played['guarantee-romania'] = [{ turn: 4, nation: 'germany', option: 'a' }];
    const u = runSeason(w, after, {});
    expect(u.nations.hungary.alignment).toBe('axis');
  });

  it('staying out lets the Soviet Union take Romania in some campaigns, the season after', () => {
    let taken = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const s = initialState(w.map, w.scenario, w.rules, seed);
      s.turn = 4;
      const t = runSeason(w, s, { axis: { cards: { 'guarantee-romania': 'b' } } });
      expect(t.regions.romania.controller).toBe('romania');
      const x = structuredClone(t);
      economySeasonStart(w, x);
      if (x.regions.romania.controller === 'ussr') {
        taken += 1;
        expect(x.nations.romania.status).toBe('conquered');
      }
    }
    expect(taken).toBeGreaterThan(5);
    expect(taken).toBeLessThan(25);
  });

  it('starts Britain with gold and a hidden Lend-Lease season between winter 1940 and summer 1941', () => {
    const turns = new Set<number>();
    for (let seed = 1; seed <= 30; seed++) {
      const s = initialState(w.map, w.scenario, w.rules, seed);
      expect(s.economy!.gold).toEqual({ uk: 12 });
      turns.add(s.economy!.lendLeaseTurn!);
    }
    expect([...turns].sort()).toEqual([6, 7, 8]);
  });

  it('spending gold pays 3 IP now; imports drain the rest, and stop when it is gone until Lend-Lease', () => {
    const s = initialState(w.map, w.scenario, w.rules, 1);
    s.economy!.lendLeaseTurn = 8;
    const uk = forecastIncome(w, s, 'uk').total;
    expect(previewCard(w, s, 'britains-gold').find((p) => p.option === 'a')!.income).toEqual({ uk: 3 });
    const t = runSeason(w, s, { allies: { cards: { 'britains-gold': 'a' } } });
    expect(t.reports.at(-1)!.income.uk).toBe(uk + 3);
    expect(t.economy!.gold!.uk).toBe(12 - 3 - 1);
    t.economy!.gold!.uk = 0;
    t.turn = 5;
    const imports = (st: CampaignState) => forecastIncome(w, st, 'uk').lines.find((l) => l.id === 'imports')?.value ?? 0;
    expect(imports(t)).toBe(0);
    expect(offerIds(t)).not.toContain('britains-gold');
    t.turn = 8;
    expect(lendLeaseBegun(t)).toBe(true);
    expect(imports(t)).toBe(w.rules.shipping.importBonus.uk);
  });

  it('evacuating moves the two richest threatened Soviet regions east: nothing this season, three quarters from the Urals after', () => {
    const s = afterFrance(w, 8);
    s.nations.ussr.alignment = 'allies';
    s.nations.ussr.mobilisation = 'total';
    for (const r of ['east_poland', 'baltic_states']) s.regions[r].controller = 'germany';
    const threatened = threatenedIndustry(w, s, 'ussr');
    expect(threatened.length).toBeGreaterThanOrEqual(2);
    expect(offerIds(s, 'ussr')).toEqual(['evacuate-factories']);
    const [first, second] = threatened;
    const t = runSeason(w, s, { allies: { cards: { 'evacuate-factories': 'a' } } });
    expect(t.economy!.evacuated!.map((e) => e.region)).toEqual([first, second]);
    const lost = w.map.regions[first].industry + w.map.regions[second].industry;
    const x = structuredClone(t);
    x.turn = 8;
    expect(regionIndustry(w.map, x, first)).toBe(0);
    expect(relocatedIndustry(w.map, x, 'ussr')).toBe(0);
    x.turn = 9;
    expect(regionIndustry(w.map, x, first)).toBeCloseTo(w.map.regions[first].industry * 0.25);
    expect(relocatedIndustry(w.map, x, 'ussr')).toBeCloseTo(lost * 0.75);
    // The front can roll over them: the factories keep paying from the east.
    x.regions[first].controller = 'germany';
    expect(relocatedIndustry(w.map, x, 'ussr')).toBeCloseTo(lost * 0.75);
    expect(threatenedIndustry(w, x, 'ussr')).not.toContain(second);
  });

  it('cuts the ore only in winter, by 10%, when the Leads are mined and Norway is neutral', () => {
    const s = initialState(w.map, w.scenario, w.rules, 1);
    s.flags['leads-mined'] = true;
    s.turn = 3;
    expect(resourceAccess(s, w.map, w.scenario, 'germany').iron).toBe(true);
    s.turn = 6;
    expect(resourceAccess(s, w.map, w.scenario, 'germany').iron).toBe(false);
    const ore = lifelines(s, w.map, w.rules, w.scenario).find((l) => l.id === 'swedish_ore')!;
    expect(ore).toMatchObject({ state: 'cut', cutAt: 'north_norway' });
    expect(ore.why).toMatch(/mines/);
    const inc = incomeFor(s, w.map, w.rules, w.scenario, 'germany');
    expect(inc.ironPenalty).toBeCloseTo((inc.homeIndustry + inc.occupiedIndustry) * 0.1);
    s.regions.north_norway.controller = 'germany';
    s.regions.south_norway.controller = 'germany';
    expect(resourceAccess(s, w.map, w.scenario, 'germany').iron).toBe(true);
  });

  it('never cuts the summer ore by sea, whoever holds the Baltic', () => {
    const s = initialState(w.map, w.scenario, w.rules, 1);
    s.turn = 8;
    s.nations.ussr.alignment = 'allies';
    s.units.push({ id: 'redfleet', nation: 'ussr', kind: 'fleet', strength: 9, full: 9, location: 'baltic' });
    s.nations.germany.tradeWith.push('sweden');
    expect(resourceAccess(s, w.map, w.scenario, 'germany').iron).toBe(true);
  });

  it('securing Norway takes it with a third of the fleet and two armies; the Allies can then no longer mine', () => {
    const s = initialState(w.map, w.scenario, w.rules, 1);
    s.turn = 3;
    expect(offerIds(s)).toEqual(['narvik']);
    expect(offerIds(s, 'uk')).toContain('mine-the-leads');
    const fleet = (st: CampaignState) => st.units.filter((u) => u.nation === 'germany' && u.kind === 'fleet').reduce((t, u) => t + u.strength, 0);
    const t = runSeason(w, s, { axis: { cards: { narvik: 'a' } }, allies: { cards: { 'mine-the-leads': 'b' } } });
    expect(t.regions.north_norway.controller).toBe('germany');
    expect(t.nations.norway.status).toBe('conquered');
    expect(fleet(t)).toBeLessThan(fleet(s));
    expect(offerIds(t, 'uk')).not.toContain('mine-the-leads');
  });

  it('mining the Leads cuts the winter ore while Norway stays neutral, and Germany usually answers in Norway', () => {
    let answered = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const s = initialState(w.map, w.scenario, w.rules, seed);
      s.turn = 3;
      const t = runSeason(w, s, { axis: { cards: { narvik: 'b' } }, allies: { cards: { 'mine-the-leads': 'a' } } });
      expect(t.flags['leads-mined']).toBe(true);
      const x = structuredClone(t);
      economySeasonStart(w, x);
      if (x.regions.south_norway.controller === 'germany') answered += 1;
    }
    expect(answered).toBeGreaterThan(20);
    expect(answered).toBeLessThan(40);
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
