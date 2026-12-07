// Politics step P1: neutrals on a lean. Wins nearby, neighbours falling and armies on the border pull a neutral one
// step a season; at the end of its track it joins; favours pay while it leans; dated events (Mussolini's war on Greece,
// the Belgrade pact) play history out by default.
import { describe, expect, it } from 'vitest';
import { incomeFor } from '../../src/v2/economy';
import { forecastIncome } from '../../src/v2/forecast';
import { loadMap } from '../../src/v2/map';
import { leanPushes, politicsSeasonEnd, politicsView } from '../../src/v2/politics';
import { defaultRules } from '../../src/v2/rules';
import { start1939, type Scenario } from '../../src/v2/scenario';
import { runSeason, type World } from '../../src/v2/season';
import { initialState } from '../../src/v2/setup';
import type { BattleReport, CampaignState, SeasonReport } from '../../src/v2/types';
import { realRegionData } from './fixture';

const data = realRegionData();
const world: World | null = data ? { map: loadMap(data), rules: defaultRules, scenario: start1939 } : null;

function report(turn: number, battles: Partial<BattleReport>[] = []): SeasonReport {
  return {
    turn, label: '', income: {}, spent: {}, events: [], rejected: [], will: {}, resources: {},
    battles: battles.map((b) => ({
      attacker: 'germany', defender: 'france', from: '', target: '', major: true, attack: 1, defence: 1, band: 'win',
      captured: [], attackerLosses: 0, defenderLosses: 0, notes: [], ...b,
    })),
  };
}

/** Summer 1941: France beaten, Italy and the Balkans in the Axis, the Soviet Union at war. */
function summer1941(w: World): CampaignState {
  const s = initialState(w.map, w.scenario, w.rules, 1);
  s.turn = 8;
  s.nations.france.status = 'surrendered';
  s.nations.france.alignment = 'neutral';
  for (const n of ['italy', 'hungary', 'romania', 'bulgaria']) s.nations[n].alignment = 'axis';
  s.nations.ussr.alignment = 'allies';
  return s;
}

describe.skipIf(!world)('neutrals on a lean (politics P1)', () => {
  const w = world!;

  it('starts the four leaning neutrals where 1939 left them, with the reason', () => {
    const s = initialState(w.map, w.scenario, w.rules, 1);
    expect(s.politics?.lean).toEqual({ spain: 1, turkey: -1, yugoslavia: 0, greece: -1 });
    const view = politicsView(w, s);
    const spain = view.find((v) => v.id === 'spain')!;
    expect(spain.label).toBe('Leans to the Axis');
    expect(spain.why).toContain('Civil War');
    expect(spain.joinAt).toBeNull();
    // One step toward the Allies would bring Spanish trade with Britain.
    expect(view.find((v) => v.id === 'greece')!.toward).toBe('allies');
  });

  it('moves one step toward the winner of a Major offensive nearby, never more than one step a season', () => {
    const s = summer1941(w);
    // Two German wins next to Turkey (Greece and the Caucasus) still move it one step.
    const r = report(8, [{ target: 'greece', defender: 'greece' }, { target: 'caucasus', defender: 'ussr' }]);
    expect(leanPushes(w, s, r, 'turkey').filter((x) => x.side === 'axis').length).toBeGreaterThanOrEqual(2);
    const notes = politicsSeasonEnd(w, s, r);
    expect(s.politics!.lean.turkey).toBe(0);
    expect(notes.join(' ')).toContain('Turkey leans toward the Axis');
    expect(s.politics!.why.turkey).toBe("Germany's victory in Greece");
    // A lost offensive or a minor attack pulls nobody.
    const t = summer1941(w);
    politicsSeasonEnd(w, t, report(8, [{ target: 'greece', band: 'loss' }, { target: 'caucasus', major: false }]));
    expect(t.politics!.lean.turkey).toBe(-1);
  });

  it('pulls a neutral toward the side whose armies mass three to one on its border, at most once a year', () => {
    const s = summer1941(w);
    const own = s.units.filter((u) => u.nation === 'yugoslavia').reduce((t, u) => t + u.strength, 0);
    s.units.push({ id: 'massed', nation: 'germany', kind: 'infantry', strength: 3 * own, location: 'austria' } as never);
    expect(leanPushes(w, s, undefined, 'yugoslavia').some((x) => x.border && x.side === 'axis')).toBe(true);
    politicsSeasonEnd(w, s, report(8));
    expect(s.politics!.lean.yugoslavia).toBe(1);
    expect(s.politics!.why.yugoslavia).toBe('Axis armies massed on the border');
    s.turn = 9;
    politicsSeasonEnd(w, s, report(9));
    expect(s.politics!.lean.yugoslavia).toBe(1);
    s.turn = 12;
    expect(leanPushes(w, s, undefined, 'yugoslavia').some((x) => x.border)).toBe(true);
  });

  it('joins a side at the end of its track, and resolve moves for both sides', () => {
    const s = summer1941(w);
    s.politics!.lean.turkey = 2;
    const willBefore = { germany: s.nations.germany.will!, italy: s.nations.italy.will!, uk: s.nations.uk.will! };
    const notes = politicsSeasonEnd(w, s, report(8, [{ target: 'greece', defender: 'greece' }]));
    expect(s.nations.turkey.alignment).toBe('axis');
    expect(notes).toContain('Turkey joins the Axis.');
    expect(s.nations.italy.will).toBe(willBefore.italy + 1);
    // Britain loses a point; Germany's resolve was already at its cap or rises.
    expect(s.nations.uk.will).toBe(willBefore.uk - 1);
    expect(s.nations.germany.will).toBeGreaterThanOrEqual(willBefore.germany);
    expect(politicsView(w, s).find((v) => v.id === 'turkey')!.label).toBe('Joined the Axis');
  });

  it('never brings Spain in by its lean: its track stops one short', () => {
    const s = summer1941(w);
    s.politics!.lean.spain = 2;
    politicsSeasonEnd(w, s, report(8, [{ target: 'france_south', defender: 'uk' }]));
    expect(s.politics!.lean.spain).toBe(2);
    expect(s.nations.spain.alignment).toBe('neutral');
    expect(politicsView(w, s).find((v) => v.id === 'spain')!.next.axis).toBeUndefined();
  });

  it('pays favours while a neutral leans far enough, from their season on, and shows them in the forecast', () => {
    const s = summer1941(w);
    s.politics!.lean.turkey = 1;
    expect(incomeFor(s, w.map, w.rules, w.scenario, 'germany').neutrals).toBe(0); // chrome only from late 1941
    s.turn = 9;
    expect(incomeFor(s, w.map, w.rules, w.scenario, 'germany').neutrals).toBe(1);
    expect(forecastIncome(w, s, 'germany').lines.find((l) => l.id === 'neutrals')?.value).toBe(1);
    s.politics!.lean.spain = -1;
    expect(incomeFor(s, w.map, w.rules, w.scenario, 'uk').neutrals).toBe(1);
    // A neutral in the war gives no favours.
    s.nations.turkey.alignment = 'axis';
    expect(incomeFor(s, w.map, w.rules, w.scenario, 'germany').neutrals).toBe(0);
  });

  it('nudges Spain and Turkey when France is beaten', () => {
    const s = initialState(w.map, w.scenario, w.rules, 1);
    s.turn = 4;
    s.nations.france.status = 'surrendered';
    s.nations.france.alignment = 'neutral';
    const next = runSeason(w, s, {});
    expect(next.politics!.lean.spain).toBe(2);
    expect(next.politics!.lean.turkey).toBe(0);
    expect(next.politics!.why.spain).toContain('non-belligerence');
  });

  it('plays the Belgrade pact as history: a coup with its chance, rolled once, else Yugoslavia signs', () => {
    const coup = (chance: number): Scenario => ({
      ...w.scenario,
      events: w.scenario.events.map((e) => (e.id === 'belgrade-coup' ? { ...e, chance } : e)),
    });
    const s = summer1941(w);
    s.turn = 7;
    const a = runSeason({ ...w, scenario: coup(1) }, s, {});
    expect(a.nations.yugoslavia.alignment).toBe('allies');
    const b = runSeason({ ...w, scenario: coup(0) }, s, {});
    expect(b.nations.yugoslavia.alignment).toBe('axis');
    expect(b.eventsFired).toEqual(expect.arrayContaining(['belgrade-coup', 'belgrade-pact']));
    // Over many campaigns the coup comes about six times in ten.
    let coups = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const t = summer1941(w);
      t.turn = 7;
      t.seed = seed;
      if (runSeason(w, t, {}).nations.yugoslavia.alignment === 'allies') coups += 1;
    }
    expect(coups / 200).toBeGreaterThan(0.45);
    expect(coups / 200).toBeLessThan(0.75);
  });

  it('lets Mussolini invade Greece in the autumn of 1940 or the next seasons, but only once Italy is at war', () => {
    const s = initialState(w.map, w.scenario, w.rules, 1);
    s.turn = 5;
    expect(runSeason(w, s, {}).nations.greece.alignment).toBe('neutral');
    let wars = 0;
    for (let seed = 1; seed <= 100; seed++) {
      const t = initialState(w.map, w.scenario, w.rules, seed);
      t.turn = 5;
      t.nations.italy.alignment = 'axis';
      t.nations.italy.mobilisation = 'war';
      if (runSeason(w, t, {}).nations.greece.alignment === 'allies') wars += 1;
    }
    expect(wars).toBeGreaterThan(25);
    expect(wars).toBeLessThan(65);
  });
});
