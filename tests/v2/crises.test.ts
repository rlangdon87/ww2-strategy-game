// Politics step P3b: crisis cards. Each crisis plays as history did unless a side spends its one card of the season on
// a lever: Dowding's fighters, Mussolini's war on Greece, Molotov in Berlin, Spain's price, the Belgrade pact and the
// warning to Stalin. When both sides pull on the same crisis, both levers apply.
import { describe, expect, it } from 'vitest';
import { cardsOnOffer, crisisCards, economicCards } from '../../src/v2/cards';
import { conditionMet, eventChance } from '../../src/v2/events';
import { loadMap } from '../../src/v2/map';
import { surpriseDefence } from '../../src/v2/politics';
import { defaultRules } from '../../src/v2/rules';
import { start1939, type CampaignEvent } from '../../src/v2/scenario';
import { runSeason, type World } from '../../src/v2/season';
import { initialState } from '../../src/v2/setup';
import type { CampaignState } from '../../src/v2/types';
import { realRegionData } from './fixture';

const data = realRegionData();
const world: World | null = data ? { map: loadMap(data), rules: defaultRules, scenario: start1939 } : null;
const event = (id: string): CampaignEvent => start1939.events.find((e) => e.id === id)!;

/** A season from autumn 1940 on (turn 5), France beaten some time ago, Italy in the war, the pact holding. */
function afterFrance(w: World, turn = 5): CampaignState {
  const s = initialState(w.map, w.scenario, w.rules, 1);
  s.turn = turn;
  s.nations.france.status = 'surrendered';
  s.nations.france.alignment = 'neutral';
  s.nations.italy.alignment = 'axis';
  s.eventsFired.push('italy-joins', 'france-falls-neutrals', 'danube-joins');
  s.politics!.lean.spain = 2;
  return s;
}

const airStrength = (s: CampaignState, nation: string) => s.units.filter((u) => u.nation === nation && u.kind === 'air').reduce((t, u) => t + u.full, 0);
const ids = (s: CampaignState) => (s.reports.at(-1)!.cards ?? []).map((c) => `${c.card}:${c.option}`);

describe.skipIf(!world)('crisis cards (politics P3b)', () => {
  const w = world!;

  it('every crisis card says who is who, what happened and where that comes from, and sits above the economic cards', () => {
    for (const c of crisisCards) {
      expect(c.crisis, c.id).toBeTruthy();
      expect(c.who, c.id).toBeTruthy();
      expect(c.history.length, c.id).toBeGreaterThan(40);
      expect(c.source, c.id).toBeTruthy();
      expect((c.priority ?? 0) > Math.max(...economicCards.map((e) => e.priority ?? 0)), c.id).toBe(true);
      expect(c.options.a.text && c.options.b.text, c.id).toBeTruthy();
    }
    const offers = cardsOnOffer(w, afterFrance(w)).filter((o) => o.side === 'axis').map((o) => o.card.id);
    expect(offers.slice(0, 3).sort()).toEqual(['molotov-berlin', 'rein-in-mussolini', 'spain-price']);
    expect(offers).toContain('stand-down-or-expand');
  });

  it("Dowding's fighters: sending them stiffens France by 1 resolve and costs Britain 2 points of air strength", () => {
    const s = initialState(w.map, w.scenario, w.rules, 1);
    s.turn = 3;
    const kept = runSeason(w, s, {});
    const sent = runSeason(w, s, { allies: { cards: { 'dowding-fighters': 'a' } } });
    expect(sent.nations.france.will! - kept.nations.france.will!).toBe(1);
    expect(airStrength(kept, 'uk') - airStrength(sent, 'uk')).toBe(2);
  });

  it("Mussolini's parallel war: reined in, he never invades Greece, and Italy loses face", () => {
    const s = afterFrance(w);
    const next = runSeason(w, s, { axis: { cards: { 'rein-in-mussolini': 'a' } } });
    expect(next.flags['mussolini-reined']).toBe(true);
    expect(next.nations.italy.will!).toBeLessThan(s.nations.italy.will!);
    expect(next.nations.greece.alignment).toBe('neutral');
    expect(conditionMet(next, event('mussolini-greece').if)).toBe(false);
    expect(cardsOnOffer(w, next).some((o) => o.card.id === 'rein-in-mussolini')).toBe(false);
  });

  it("Molotov in Berlin: accepting Stalin's price refills his trust, brings Soviet goods, and keeps Bulgaria and Finland out of the Axis", () => {
    const s = afterFrance(w);
    s.politics!.trust!.pips = 1;
    s.economy!.played['guarantee-romania'] = [{ turn: 4, nation: 'germany', option: 'b' }]; // no other burn this season
    const next = runSeason(w, s, { axis: { cards: { 'molotov-berlin': 'a' } } });
    expect(next.politics!.trust!.pips).toBe(3);
    expect(next.flags['molotov-deal']).toBe(true);
    expect(next.economy!.agreements!.find((a) => a.id === 'molotov-goods')).toMatchObject({ buyer: 'germany', seller: 'ussr', imports: 2 });
    const spring = structuredClone(next);
    spring.turn = 7;
    expect(conditionMet(spring, event('bulgaria-joins').if)).toBe(false);
    spring.nations.ussr.alignment = 'allies';
    expect(conditionMet(spring, event('finland-joins').if)).toBe(false);
  });

  it("Spain's price: paid, Spain joins the Axis at once and Britain loses resolve; Germany pays 2 IP a season for six seasons", () => {
    const s = afterFrance(w);
    const next = runSeason(w, s, { axis: { cards: { 'spain-price': 'a' } } });
    expect(next.nations.spain.alignment).toBe('axis');
    expect(next.nations.uk.will!).toBeLessThan(s.nations.uk.will!);
    expect(next.economy!.income.filter((x) => x.card === 'spain-price')).toEqual([
      { nation: 'germany', amount: -2, fromTurn: 5, untilTurn: 10, card: 'spain-price' },
    ]);
  });

  it("Spain's price against Keep Spain fed in the same season: both apply, so Franco takes the money and waits until Spain leans fully to the Axis again", () => {
    const s = afterFrance(w);
    const next = runSeason(w, s, { axis: { cards: { 'spain-price': 'a' } }, allies: { cards: { 'feed-spain': 'a' } } });
    expect(ids(next)).toEqual(expect.arrayContaining(['spain-price:a', 'feed-spain:a']));
    expect(next.nations.spain.alignment).toBe('neutral');
    expect(next.politics!.lean.spain).toBe(1);
    expect(next.flags['franco-paid']).toBe(true);
    next.politics!.lean.spain = 2;
    expect(runSeason(w, next, {}).nations.spain.alignment).toBe('axis');
  });

  it('the Belgrade pact: courting the generals makes a coup unlikely, backing it makes it certain, and both together leave it at history', () => {
    const coup = event('belgrade-coup');
    const s = afterFrance(w, 7);
    expect(eventChance(s, coup)).toBe(0.6);
    s.flags['generals-courted'] = true;
    expect(eventChance(s, coup)).toBe(0.2);
    s.flags['coup-backed'] = true;
    expect(eventChance(s, coup)).toBe(0.6);
    delete s.flags['generals-courted'];
    expect(eventChance(s, coup)).toBe(1);

    const t = afterFrance(w, 7);
    t.nations.bulgaria.alignment = 'axis';
    const next = runSeason(w, t, { allies: { cards: { 'back-coup': 'a' } } });
    expect(next.nations.yugoslavia.alignment).toBe('allies');
  });

  it('Warn Stalin: a worried Stalin readies the Red Army fully; a trusting one calls it a provocation and trusts the pact more', () => {
    const s = initialState(w.map, w.scenario, w.rules, 1);
    s.turn = 7;
    s.politics!.trust!.pips = 1;
    const worried = runSeason(w, s, { allies: { cards: { 'warn-stalin': 'a' } } });
    expect(worried.flags['stalin-warned']).toBe(true);
    expect(surpriseDefence(w, worried, 'ussr')).toBe(1);

    s.politics!.trust!.pips = 2;
    const trusting = runSeason(w, s, { allies: { cards: { 'warn-stalin': 'a' } } });
    expect(trusting.flags['stalin-warned']).toBeUndefined();
    expect(trusting.politics!.trust!.pips).toBe(3);
    expect(surpriseDefence(w, trusting, 'ussr')).toBe(0.5);
  });

  it('left alone, every crisis goes as history did: no lever is pulled', () => {
    const s = afterFrance(w, 6);
    const next = runSeason(w, s, {});
    expect(next.flags['molotov-refused']).toBe(true);
    for (const flag of ['mussolini-reined', 'molotov-deal', 'franco-paid', 'generals-courted', 'coup-backed']) expect(next.flags[flag], flag).toBeUndefined();
    expect(next.nations.spain.alignment).toBe('neutral');
  });

  it("reads a neutral's lean and Stalin's trust in conditions, which fail once the neutral has joined or without the politics layer", () => {
    const s = afterFrance(w);
    expect(conditionMet(s, { leanAtLeast: { spain: 2 } })).toBe(true);
    expect(conditionMet(s, { leanAtMost: { spain: 1 } })).toBe(false);
    s.nations.spain.alignment = 'axis';
    expect(conditionMet(s, { leanAtLeast: { spain: 2 } })).toBe(false);
    expect(conditionMet(s, { trustAtLeast: 3, trustAtMost: 3 })).toBe(true);
    delete s.politics;
    expect(conditionMet(s, { trustAtMost: 3 })).toBe(false);
  });
});
