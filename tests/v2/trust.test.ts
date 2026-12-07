// Politics step P2: Stalin's trust in the pact. German moves burn a pip each, once; on-time deliveries keep him calm;
// a worried Stalin sends more goods and readies the Red Army, so Barbarossa loses some of its surprise.
import { describe, expect, it } from 'vitest';
import { conditionMet } from '../../src/v2/events';
import { incomeFor } from '../../src/v2/economy';
import { loadMap } from '../../src/v2/map';
import { changeTrust, surpriseDefence, trustSeasonEnd, trustView } from '../../src/v2/politics';
import { defaultRules } from '../../src/v2/rules';
import { start1939 } from '../../src/v2/scenario';
import { runSeason, type World } from '../../src/v2/season';
import { initialState } from '../../src/v2/setup';
import type { CampaignState, TradeAgreement } from '../../src/v2/types';
import { realRegionData } from './fixture';

const data = realRegionData();
const world: World | null = data ? { map: loadMap(data), rules: defaultRules, scenario: start1939 } : null;

/** Autumn 1940 with the pact holding and nothing yet burned. */
function autumn1940(w: World): CampaignState {
  const s = initialState(w.map, w.scenario, w.rules, 1);
  s.turn = 5;
  return s;
}

function deliveries(s: CampaignState, onTime: boolean): void {
  const a: TradeAgreement = {
    id: 'soviet-trade', card: 'deliveries-to-stalin', buyer: 'germany', seller: 'ussr', imports: 3, cost: onTime ? 2 : 0,
    sellerGain: onTime ? 1 : 0, suspendChance: onTime ? 0 : 0.35, shortage: onTime ? 0 : 3, fromTurn: 2, untilTurn: 9,
  };
  s.economy!.agreements = [a];
}

describe.skipIf(!world)("Stalin's trust (politics P2)", () => {
  const w = world!;

  it('starts full: Stalin trusts the pact and Barbarossa would keep its surprise', () => {
    const s = autumn1940(w);
    const v = trustView(w, s)!;
    expect(v).toMatchObject({ pips: 3, of: 3, label: 'Trusts the pact', live: true, calm: false });
    expect(surpriseDefence(w, s, 'ussr')).toBe(0.5);
  });

  it('burns one pip for each German move, once, at the end of the season it happens', () => {
    const s = autumn1940(w);
    s.flags['romania-guaranteed'] = true;
    const notes = trustSeasonEnd(w, s);
    expect(s.politics!.trust!.pips).toBe(2);
    expect(notes[0]).toContain("Stalin's trust in the pact falls to 2 of 3: German troops guard Romania's oilfields");
    expect(trustSeasonEnd(w, s)).toEqual([]);
    // Molotov's price unanswered and Bulgaria in the Axis the same season: two pips, and he starts to worry.
    s.flags['molotov-refused'] = true;
    s.nations.bulgaria.alignment = 'axis';
    const more = trustSeasonEnd(w, s);
    expect(s.politics!.trust!.pips).toBe(0);
    expect(more.join(' ')).toContain('quietly readies the Red Army');
    expect(trustView(w, s)!.label).toBe('Expects war');
  });

  it('lets the first blow of a year pass while Germany delivers on time, but only the first', () => {
    const s = autumn1940(w);
    deliveries(s, true);
    expect(trustView(w, s)!.calm).toBe(true);
    s.flags['romania-guaranteed'] = true;
    const notes = trustSeasonEnd(w, s);
    expect(s.politics!.trust!.pips).toBe(3);
    expect(notes[0]).toContain('Stalin lets it pass');
    expect(trustView(w, s)!.burns.find((b) => b.id === 'romania-guaranteed')!.spent).toBe(true);
    expect(trustView(w, s)!.calm).toBe(false);
    s.flags['molotov-refused'] = true;
    trustSeasonEnd(w, s);
    expect(s.politics!.trust!.pips).toBe(2);
    // Holding back gives no such cover.
    const t = autumn1940(w);
    deliveries(t, false);
    t.flags['romania-guaranteed'] = true;
    trustSeasonEnd(w, t);
    expect(t.politics!.trust!.pips).toBe(2);
  });

  it('reads cards played as a condition (armies gathered for the East)', () => {
    const s = autumn1940(w);
    expect(conditionMet(s, { cardPlayed: { 'stand-down-or-expand': 'b' } })).toBe(false);
    s.economy!.played['stand-down-or-expand'] = [{ turn: 4, nation: 'germany', option: 'b' }];
    expect(conditionMet(s, { cardPlayed: { 'stand-down-or-expand': 'b' } })).toBe(true);
    expect(conditionMet(s, { cardPlayed: { 'stand-down-or-expand': 'a' } })).toBe(false);
    trustSeasonEnd(w, s);
    expect(s.politics!.trust!.why).toBe('German armies gather in the East');
  });

  it('a worried Stalin sends Germany more goods, while the pact holds', () => {
    const s = autumn1940(w);
    const before = incomeFor(s, w.map, w.rules, w.scenario, 'germany').neutrals;
    changeTrust(w, s, -2, 'test');
    expect(incomeFor(s, w.map, w.rules, w.scenario, 'germany').neutrals).toBe(before + 1);
    s.flags.pact = false;
    expect(incomeFor(s, w.map, w.rules, w.scenario, 'germany').neutrals).toBe(before);
  });

  it('readies the Red Army: three-quarters strength when worried, full strength when worried and warned', () => {
    const s = autumn1940(w);
    s.flags['stalin-warned'] = true;
    expect(surpriseDefence(w, s, 'ussr')).toBe(0.5); // a warning to a trusting Stalin does nothing
    delete s.flags['stalin-warned'];
    changeTrust(w, s, -2, 'test');
    expect(surpriseDefence(w, s, 'ussr')).toBe(0.75);
    expect(surpriseDefence(w, s, 'yugoslavia')).toBe(0.5);
    changeTrust(w, s, -1, 'test');
    expect(surpriseDefence(w, s, 'ussr')).toBe(0.75);
    s.flags['stalin-warned'] = true;
    expect(surpriseDefence(w, s, 'ussr')).toBe(1);
    expect(trustView(w, s)!.effects.join(' ')).toContain('100% strength');
  });

  it("plays Molotov's visit as history once France is beaten: left alone, his price goes unanswered when the card closes, and the fuse burns", () => {
    const s = autumn1940(w);
    s.nations.france.status = 'surrendered';
    s.nations.france.alignment = 'neutral';
    const next = runSeason(w, s, {});
    expect(next.flags['molotov-refused']).toBeUndefined();
    const winter = runSeason(w, next, {});
    expect(winter.flags['molotov-refused']).toBe(true);
    expect(winter.politics!.trust!.burned).toContain('molotov-refused');
  });
});
