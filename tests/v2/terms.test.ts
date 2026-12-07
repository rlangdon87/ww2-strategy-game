// Politics step P4: terms. A power at resolve 0 asks for terms. Italy's armistice hands Libya and Albania to the enemy
// next door, and Germany takes over Italy if it has troops at hand; the Soviet Union's Brest-Litovsk peace cedes the
// Baltic states and the Ukraine to Germany. The war goes on.
import { describe, expect, it } from 'vitest';
import { incomeFor } from '../../src/v2/economy';
import { loadMap } from '../../src/v2/map';
import { termsAtRisk } from '../../src/v2/politics';
import { defaultRules } from '../../src/v2/rules';
import { start1939 } from '../../src/v2/scenario';
import { runSeason, type World } from '../../src/v2/season';
import { initialState } from '../../src/v2/setup';
import type { CampaignState } from '../../src/v2/types';
import { realRegionData } from './fixture';

const data = realRegionData();
const world: World | null = data ? { map: loadMap(data), rules: defaultRules, scenario: start1939 } : null;
const ITALY = ['north_italy', 'central_italy', 'south_italy', 'sicily'];

/** Winter 1940: France beaten, Italy and Greece at war, Italy's resolve spent; German troops in Austria unless told otherwise. */
function italyBeaten(w: World, germansNextDoor: boolean): CampaignState {
  const s = initialState(w.map, w.scenario, w.rules, 1);
  s.turn = 6;
  s.nations.france.status = 'surrendered';
  s.nations.france.alignment = 'neutral';
  s.nations.italy.alignment = 'axis';
  s.nations.greece.alignment = 'allies';
  s.nations.italy.will = 0;
  s.nations.italy.lastAttacker = 'uk';
  s.eventsFired.push('italy-joins');
  const german = s.units.find((u) => u.nation === 'germany' && u.kind === 'infantry')!;
  if (germansNextDoor) german.location = 'austria';
  else for (const u of s.units.filter((x) => x.nation === 'germany' && ['austria', 'south_germany', ...ITALY].includes(x.location))) u.location = 'berlin';
  return s;
}

describe.skipIf(!world)('terms (politics P4)', () => {
  const w = world!;

  it("Italy's armistice: the fleet leaves, Libya and Albania pass to the enemy next door, and German troops at hand take over Italy", () => {
    const s = italyBeaten(w, true);
    const next = runSeason(w, s, {});
    expect(next.nations.italy.status).toBe('surrendered');
    expect(next.regions.libya.controller).toBe('uk');
    expect(next.regions.albania.controller).toBe('greece');
    for (const r of ITALY) expect(next.regions[r].controller, r).toBe('germany');
    expect(next.units.some((u) => u.nation === 'italy')).toBe(false);
    expect(next.reports.at(-1)!.events.join(' ')).toContain('German troops pour into Italy');
    expect(next.over).toBe(false);
  });

  it('without German troops at hand, what is left of Italy leaves the war and pays tribute to the power that beat it', () => {
    const s = italyBeaten(w, false);
    const next = runSeason(w, s, {});
    for (const r of ITALY) expect(next.regions[r].controller, r).toBe('italy');
    expect(next.nations.italy.alignment).toBe('neutral');
    expect(next.reports.at(-1)!.events.join(' ')).toContain('what is left of Italy leaves the war');
    expect(incomeFor(next, w.map, w.rules, w.scenario, 'uk').tribute).toBeGreaterThan(0);
  });

  it("the Soviet Union's Brest-Litovsk peace: the Baltic states and the Ukraine go to Germany, and the rest leaves the war", () => {
    const s = initialState(w.map, w.scenario, w.rules, 1);
    s.turn = 9;
    s.nations.ussr.alignment = 'allies';
    s.nations.ussr.will = 0;
    s.nations.ussr.lastAttacker = 'germany';
    s.regions.baltic_states.controller = 'ussr';
    const next = runSeason(w, s, {});
    expect(next.nations.ussr.status).toBe('surrendered');
    for (const r of ['baltic_states', 'kiev', 'odessa']) expect(next.regions[r].controller, r).toBe('germany');
    for (const r of ['moscow', 'leningrad', 'caucasus']) expect(next.regions[r].controller, r).toBe('ussr');
    expect(next.reports.at(-1)!.events.join(' ')).toContain('Brest-Litovsk');
    expect(incomeFor(next, w.map, w.rules, w.scenario, 'germany').tribute).toBeGreaterThan(0);
    expect(next.over).toBe(false);
  });

  it('warns a season ahead which powers could ask for terms, with what they would give up', () => {
    const s = italyBeaten(w, true);
    s.nations.italy.will = 2;
    const risk = termsAtRisk(w, s);
    expect(risk.map((r) => r.nation)).toContain('italy');
    expect(risk.find((r) => r.nation === 'italy')!.terms).toContain('Libya and Albania');
    s.nations.italy.will = 5;
    expect(termsAtRisk(w, s).map((r) => r.nation)).not.toContain('italy');
  });
});
