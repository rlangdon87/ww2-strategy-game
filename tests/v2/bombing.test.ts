// Contested lifelines (economy step E3): British bombers in range of Ploiesti stop Romania's oil for the season, the oil
// line shows it, and the computer sends bombers to a base in range and values taking that base.
import { describe, expect, it } from 'vitest';
import { planOrders } from '../../src/v2/ai';
import { oilBombing, resourceAccess } from '../../src/v2/economy';
import { lifelines, type LifelineStatus } from '../../src/v2/lifelines';
import { loadMap } from '../../src/v2/map';
import { defaultRules } from '../../src/v2/rules';
import { start1939 } from '../../src/v2/scenario';
import type { World } from '../../src/v2/season';
import { initialState } from '../../src/v2/setup';
import type { CampaignState } from '../../src/v2/types';
import { realRegionData } from './fixture';

const data = realRegionData();
const world: World | null = data ? { map: loadMap(data), rules: defaultRules, scenario: start1939 } : null;

/** Winter 1940: France beaten, Romania in the Axis, Greece at war on the Allied side, Stalin still delivering. */
function balkans(w: World): CampaignState {
  const s = initialState(w.map, w.scenario, w.rules, 1);
  s.turn = 6;
  s.nations.france.status = 'surrendered';
  s.nations.france.alignment = 'neutral';
  s.nations.romania.alignment = 'axis';
  s.nations.greece.alignment = 'allies';
  s.nations.italy.alignment = 'axis';
  return s;
}

function ukAir(s: CampaignState, location: string, strength: number): void {
  const u = s.units.find((x) => x.nation === 'uk' && x.kind === 'air')!;
  u.location = location;
  u.strength = strength;
}

const oilLine = (w: World, s: CampaignState) =>
  lifelines(s, w.map, w.rules, w.scenario).find((l) => l.id === 'romanian_oil') as LifelineStatus;

describe.skipIf(!world)('bombers on Ploiesti', () => {
  const w = world!;

  it('stops Romania\'s oil while enough British air sits in range, in ground the Allies hold', () => {
    const s = balkans(w);
    ukAir(s, 'greece', 2);
    expect(oilBombing(s, w.map, w.scenario, 'romania')).toEqual({ strength: 2, bases: ['greece'], bombed: true });
    // Stalin's oil still flows, so Germany has oil; Italy depends on Romania alone.
    expect(resourceAccess(s, w.map, w.scenario, 'germany').oil).toBe(true);
    expect(resourceAccess(s, w.map, w.scenario, 'italy').oil).toBe(false);
    s.nations.germany.tradeWith = s.nations.germany.tradeWith.filter((t) => t !== 'ussr');
    expect(resourceAccess(s, w.map, w.scenario, 'germany').oil).toBe(false);
    const line = oilLine(w, s);
    expect(line.state).toBe('cut');
    expect(line.cutAt).toBe('greece');
    expect(line.why).toContain('British bombers from Greece');
  });

  it('needs the strength, the range and an enemy-held field', () => {
    const s = balkans(w);
    ukAir(s, 'greece', 1);
    expect(oilBombing(s, w.map, w.scenario, 'romania').bombed).toBe(false);
    ukAir(s, 'egypt', 3);
    expect(oilBombing(s, w.map, w.scenario, 'romania').bombed).toBe(false);
    ukAir(s, 'greece', 3);
    s.nations.romania.alignment = 'neutral';
    expect(oilBombing(s, w.map, w.scenario, 'romania').bombed).toBe(false);
  });

  it('shows the threat a season ahead: bombers that could fly to a base in range turn the line amber', () => {
    const s = balkans(w);
    ukAir(s, 'egypt', 3);
    const line = oilLine(w, s);
    expect(line.state).toBe('threatened');
    expect(line.threats).toContain('egypt');
    expect(line.why).toContain('British bombers at Egypt');
  });

  it('sends the computer\'s bombers to a base in range', () => {
    const s = balkans(w);
    ukAir(s, 'egypt', 3);
    const air = s.units.find((x) => x.nation === 'uk' && x.kind === 'air')!;
    const orders = planOrders(w, s, 'allies');
    expect(orders.moves?.find((m) => m.unit === air.id)?.to).toBe('greece');
  });
});
