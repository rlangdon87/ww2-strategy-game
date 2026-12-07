// Balance guard for the v2 campaign: AI-vs-AI runs on the real Europe map must stay plausible and varied.
// Wide bands on purpose: this catches a change that breaks the war (France never falls, one side always
// wins), not normal tuning. Full numbers: npx vite-node tools/v2/sims.ts (see src/v2/BALANCE.md).
// The France offensive is auto-resolved from the outcome table, as in the real game; the second guard keeps the old
// dice path honest too.
import { describe, expect, it } from 'vitest';
import { autoResolve } from '../../src/v2/bridge/outcomes';
import { playCampaign } from '../../src/v2/headless';
import { loadMap } from '../../src/v2/map';
import { defaultRules } from '../../src/v2/rules';
import { start1939 } from '../../src/v2/scenario';
import { planNeutralOrders } from '../../src/v2/ai';
import { initialState } from '../../src/v2/setup';
import type { World } from '../../src/v2/season';
import { realRegionData } from './fixture';

const data = realRegionData();
const world: World | null = data ? { map: loadMap(data), rules: defaultRules, scenario: start1939, battle: autoResolve() } : null;

describe.skipIf(!world)('v2 balance guard', () => {
  const w = world!;

  it('neutral great powers arm while they wait', () => {
    const s = initialState(w.map, w.scenario, w.rules, 1);
    s.nations.ussr.lastIncome = 13;
    s.nations.italy.lastIncome = 2;
    const nations = new Set((planNeutralOrders(w, s).purchases ?? []).map((p) => p.nation));
    expect(nations.has('ussr')).toBe(true);
  });

  it.each([['outcome table', true], ['dice', false]])('keeps AI-vs-AI campaigns plausible and varied (%s)', (name, table) => {
    const N = 60;
    const w = table ? world! : { ...world!, battle: undefined };
    const winners = { axis: 0, allies: 0, draw: 0 };
    let franceBy1941 = 0;
    let franceEver = 0;
    let ussrAtWar = 0;
    const stories = new Set<string>();
    for (let seed = 1; seed <= N; seed++) {
      const s = playCampaign(w, { seed });
      winners[s.result!.winner] += 1;
      const fell = s.reports.findIndex((r) => r.events.some((e) => e.includes('armistice')));
      if (fell >= 0) franceEver += 1;
      if (fell >= 0 && fell + 1 <= 6) franceBy1941 += 1;
      if (s.nations.ussr.alignment === 'allies' || s.nations.ussr.status !== 'active') ussrAtWar += 1;
      stories.add(`${s.result!.winner}:${fell}`);
    }
    console.log(`v2 balance guard (${name}), ${N} campaigns: Axis ${winners.axis}, Allies ${winners.allies}, draw ${winners.draw}; `
      + `France falls in 1940 in ${franceBy1941}, ever in ${franceEver}; USSR at war in ${ussrAtWar}`);
    expect(franceBy1941 / N).toBeGreaterThanOrEqual(0.5);
    expect(franceEver / N).toBeGreaterThanOrEqual(0.8);
    expect(ussrAtWar / N).toBeGreaterThanOrEqual(0.7);
    expect(winners.axis / N).toBeGreaterThanOrEqual(0.15);
    expect(winners.axis / N).toBeLessThanOrEqual(0.6);
    expect(winners.allies / N).toBeGreaterThanOrEqual(0.15);
    expect(winners.allies / N).toBeLessThanOrEqual(0.6);
    expect(stories.size).toBeGreaterThanOrEqual(6);
  }, 60_000);
});
