// The battle bridge: a Major offensive into France becomes a France 1940 battle set up from the Europe map,
// and the battle's result comes back onto the map. Uses the real region data and the real France scenario.
import { describe, expect, it } from 'vitest';
import rulesJson from '../../src/data/rules.json';
import france1940 from '../../src/data/france-1940.json';
import { battleTemplates, playBattle, startBattle, finishBattle } from '../../src/v2/bridge/battles';
import { bandFor } from '../../src/v2/bridge/result';
import { scaleNation, turnDates } from '../../src/v2/bridge/setup';
import { theatreFor, theatres } from '../../src/v2/bridge/theatres';
import { isWin } from '../../src/v2/combat';
import { hexKey } from '../../src/engine/hex';
import type { Rules as BattleRules, Scenario as BattleScenario } from '../../src/engine/types';
import { loadMap } from '../../src/v2/map';
import { defaultRules } from '../../src/v2/rules';
import { start1939 } from '../../src/v2/scenario';
import { runSeason, type World } from '../../src/v2/season';
import { initialState } from '../../src/v2/setup';
import type { BattleOutcome, BattleRequest, CampaignState } from '../../src/v2/types';
import { realRegionData } from './fixture';

const data = realRegionData()!;
const world: World = { map: loadMap(data), rules: defaultRules, scenario: start1939 };
const th = theatres.find((t) => t.id === 'france-1940')!;
const battleRules = rulesJson as unknown as BattleRules;
const template = france1940 as unknown as BattleScenario;
const SPRING_1940 = 3;
const WINTER_1940 = 6;

/** Spring 1940 with exactly the given strength in the theatre (land) and air on each side. */
function staged(strength: Record<string, number>, air = { axis: 5, allies: 5 }, turn = SPRING_1940): CampaignState {
  const s = initialState(world.map, world.scenario, world.rules, 7);
  s.turn = turn;
  const ground = new Set([...th.regions, ...th.staging, 'southeast_england']);
  const known = new Set(Object.values(th.nations));
  s.units = s.units.filter((u) => !(ground.has(u.location) && known.has(u.nation)));
  const where: Record<string, string> = { germany: 'rhineland', france: 'france_east', uk: 'france_north', belgium: 'belgium', netherlands: 'netherlands' };
  let id = 0;
  for (const [nation, str] of Object.entries(strength)) {
    if (str > 0) s.units.push({ id: `t${id++}`, nation, kind: 'infantry', strength: str, full: str, location: where[nation] });
  }
  s.units.push({ id: `t${id++}`, nation: 'germany', kind: 'air', strength: air.axis, full: air.axis, location: 'rhineland' });
  s.units.push({ id: `t${id++}`, nation: 'france', kind: 'air', strength: air.allies, full: air.allies, location: 'france_north' });
  return s;
}
const BASE = { germany: 27, france: 22, uk: 2, belgium: 3, netherlands: 2 };
const req = (s: CampaignState, target = 'france_east'): BattleRequest => ({
  side: 'axis', nation: 'germany', from: 'rhineland', target, units: s.units.filter((u) => u.nation === 'germany' && u.location === 'rhineland' && u.kind !== 'air').map((u) => u.id),
});
const steps = (sc: BattleScenario, side: 'german' | 'allied') =>
  sc.units.filter((u) => u.side === side).reduce((t, u) => t + (u.steps ?? battleRules.unitTypes[u.type].maxSteps), 0);

describe('battle theatres', () => {
  it('opens the France battle for a German Major into France or the Low Countries from spring 1940', () => {
    const s = staged(BASE);
    expect(theatreFor(s, req(s))?.id).toBe('france-1940');
    expect(theatreFor(s, req(s, 'belgium'))?.id).toBe('france-1940');
    expect(theatreFor(s, req(s, 'rhineland'))).toBeNull();
    expect(theatreFor(s, { ...req(s), nation: 'italy' })).toBeNull();
    const early = structuredClone(s);
    early.turn = 2;
    expect(theatreFor(early, req(early))).toBeNull();
    const parisLost = structuredClone(s);
    parisLost.regions.paris.controller = 'germany';
    expect(theatreFor(parisLost, req(parisLost))).toBeNull();
  });
});

describe('from the map into the battle', () => {
  it('at historical strength the battle is the 10 May 1940 setup', () => {
    const s = staged(BASE);
    const { setup } = startBattle(world, s, th, req(s));
    expect(Object.values(setup.scale).every((x) => x === 1)).toBe(true);
    expect(steps(setup.scenario, 'german')).toBe(steps(template, 'german'));
    expect(steps(setup.scenario, 'allied')).toBe(steps(template, 'allied'));
    expect(setup.scenario.commandPoints).toEqual(template.commandPoints);
    expect(setup.scenario.scoring.germanVictoryAt).toBe(template.scoring.germanVictoryAt);
    expect(setup.scenario.dates?.[0]).toBe('10 May');
    expect(setup.scenario.dates?.at(-1)).toBe('21 Jun');
    expect(setup.scenario.places.every((p) => p.owner === template.places.find((q) => q.name === p.name)!.owner)).toBe(true);
    expect(setup.units.length).toBeGreaterThan(0);
  });

  it('a conquered Belgium has no army, no surrender rule, and its cities start German', () => {
    const s = staged({ ...BASE, belgium: 0 });
    s.nations.belgium.status = 'conquered';
    s.regions.belgium.controller = 'germany';
    const { setup } = startBattle(world, s, th, req(s, 'france_north'));
    expect(setup.scenario.units.some((u) => u.nation === 'be')).toBe(false);
    expect(setup.scenario.surrender?.some((x) => x.nation === 'be')).toBe(false);
    for (const name of th.keyPlaces.belgium) expect(setup.scenario.places.find((p) => p.name === name)!.owner).toBe('german');
  });

  it('no British army groups in France means no BEF; air superiority adds an order per turn', () => {
    const s = staged({ ...BASE, uk: 0 }, { axis: 12, allies: 2 });
    const { setup } = startBattle(world, s, th, req(s));
    expect(setup.scenario.units.some((u) => u.nation === 'uk')).toBe(false);
    expect(setup.scenario.commandPoints.german).toBe(template.commandPoints.german + 1);
    expect(setup.scenario.commandPoints.allied).toBe(template.commandPoints.allied - 1);
  });

  it('low French will brings the armistice closer; a winter battle has winter dates and weaker attackers', () => {
    const s = staged(BASE, undefined, WINTER_1940);
    s.nations.france.will = 2;
    const { setup } = startBattle(world, s, th, req(s));
    expect(setup.scenario.scoring.germanVictoryAt).toBe(template.scoring.germanVictoryAt - 3 * th.will.pointsPerWill);
    expect(setup.scenario.dates?.[0]).toBe('10 Jan');
    expect(setup.scale.de).toBeLessThan(1);
    expect(setup.scenario.name).toContain('Winter 1940');
  });

  it('cuts reserves first and never headquarters; adds reserve divisions arriving on turns 2 to 4', () => {
    const smaller = scaleNation(template.units, 'fr', 0.75, battleRules);
    const hqBefore = template.units.filter((u) => u.nation === 'fr' && u.type === 'hq').length;
    expect(smaller.filter((u) => u.nation === 'fr' && u.type === 'hq').length).toBe(hqBefore);
    const total = (list: typeof template.units) => list.filter((u) => u.nation === 'fr').reduce((t, u) => t + (u.steps ?? battleRules.unitTypes[u.type].maxSteps), 0);
    expect(total(smaller)).toBe(Math.round(total(template.units) * 0.75));
    const reserveSteps = (list: typeof template.units) => list.filter((u) => u.nation === 'fr' && (u.arrivesTurn ?? 1) > 1).reduce((t, u) => t + (u.steps ?? battleRules.unitTypes[u.type].maxSteps), 0);
    const frontSteps = (list: typeof template.units) => total(list) - reserveSteps(list);
    expect(frontSteps(smaller)).toBe(frontSteps(template.units));

    const bigger = scaleNation(template.units, 'de', 1.25, battleRules);
    const extra = bigger.filter((u) => u.id.includes('+r'));
    expect(extra.length).toBeGreaterThan(0);
    expect(extra.every((u) => (u.arrivesTurn ?? 1) >= 2 && (u.arrivesTurn ?? 1) <= 4)).toBe(true);
    const de = (list: typeof template.units) => list.filter((u) => u.nation === 'de').reduce((t, u) => t + (u.steps ?? battleRules.unitTypes[u.type].maxSteps), 0);
    expect(de(bigger)).toBe(Math.round(de(template.units) * 1.25));
  });

  it('writes turn dates across month ends', () => {
    expect(turnDates(28, 1, 1941, 3, 3)).toEqual(['28 Jan', '31 Jan', '3 Feb']);
  });
});

describe('from the battle back to the map', () => {
  it('maps the verdict to result bands for either attacker', () => {
    expect(bandFor('Decisive German victory', 'german')).toBe('decisiveWin');
    expect(bandFor('German victory', 'german')).toBe('win');
    expect(bandFor('Draw', 'german')).toBe('loss');
    expect(bandFor('Decisive Allied victory', 'german')).toBe('decisiveLoss');
    expect(bandFor('Allied victory', 'allied')).toBe('win');
    expect(bandFor('Draw', 'allied')).toBe('loss');
  });

  it('reads regions from key cities, losses from steps, and an armistice as France giving up', () => {
    const s = staged(BASE);
    const r = req(s);
    const { setup, world: bw, state: bs } = startBattle(world, s, th, r);
    for (const name of [...th.keyPlaces.paris, ...th.keyPlaces.france_north]) {
      const p = bw.scenario.places.find((x) => x.name === name)!;
      bs.owners[hexKey(p.hex!)] = 'german';
    }
    bs.armistice = true;
    bs.gameOver = true;
    const french = bs.units.filter((u) => u.nation === 'fr' && u.onMap);
    // Destroyed units count as steps lost, as in play (the score reads stepsLost).
    for (const u of french.slice(0, 8)) { bs.stepsLost.allied += u.steps; u.steps = 0; u.onMap = false; }
    bs.pocketedIds = french.slice(0, 8).map((u) => u.id);
    const british = bs.units.filter((u) => u.nation === 'uk' && u.onMap);
    british[0].evacuated = true;
    british[0].onMap = false;
    for (const u of british.slice(1)) { bs.stepsLost.allied += u.steps; u.steps = 0; u.onMap = false; }
    const out = finishBattle(world, s, th, r, setup, bw, bs, 'computer');
    expect(out.captured.map((c) => c.region)).toEqual(['france_north', 'paris']);
    expect(out.captured.every((c) => c.by === 'axis')).toBe(true);
    expect(isWin(out.band)).toBe(true);
    expect(out.surrendered).toEqual(['france']);
    expect(out.shipHome).toEqual([th.shipHome]);
    expect(out.remaining.france).toBeLessThan(1);
    expect(out.remaining.uk).toBeGreaterThan(0);
    expect(out.remaining.uk).toBeLessThan(1);
    expect(out.pocketWill.france).toBe(2);
    expect(out.invaded).toEqual(expect.arrayContaining(['netherlands', 'belgium']));
  });
});

describe('the season loop with the bridge', () => {
  const outcome = (o: Partial<BattleOutcome>): BattleOutcome => ({
    band: 'win', invaded: [], captured: [], units: [], remaining: {}, pocketWill: {}, shipHome: [], surrendered: [],
    attack: 76, defence: 137, notes: ['test battle'], source: 'computer', ...o,
  });
  const attackOrders = (s: CampaignState) => ({ axis: { attacks: [{ from: 'rhineland', target: 'france_east', units: req(s).units, major: true }] } });

  it('puts captures and losses from the battle onto the map instead of the dice', () => {
    const s0 = staged(BASE);
    const units = s0.units.filter((u) => u.kind !== 'air' && ['rhineland', 'france_east'].includes(u.location)).map((u) => u.id);
    const w: World = { ...world, battle: () => outcome({ captured: [{ region: 'france_east', by: 'axis' }], units, remaining: { germany: 0.5, france: 0.5 } }) };
    const s1 = runSeason(w, s0, attackOrders(s0));
    expect(s1.regions.france_east.controller).toBe('germany');
    const battle = s1.reports[0].battles.find((b) => b.target === 'france_east')!;
    expect(battle.source).toBe('computer');
    expect(battle.band).toBe('win');
    const german = s1.units.find((u) => u.id === req(s0).units[0])!;
    expect(german.location).toBe('france_east');
    expect(german.strength).toBeLessThanOrEqual(Math.round(27 * 0.5));
  });

  it('an armistice ends France and brings the British home first', () => {
    const s0 = staged(BASE);
    const units = s0.units.filter((u) => u.kind !== 'air').map((u) => u.id);
    const w: World = {
      ...world,
      battle: () => outcome({
        band: 'decisiveWin', invaded: ['belgium', 'netherlands'], units, remaining: { germany: 0.8, france: 0.4, uk: 0.5 },
        captured: [{ region: 'france_north', by: 'axis' }, { region: 'paris', by: 'axis' }],
        surrendered: ['france'], shipHome: [{ nation: 'uk', to: 'southeast_england' }],
      }),
    };
    const s1 = runSeason(w, s0, attackOrders(s0));
    expect(s1.nations.france.status).toBe('surrendered');
    expect(s1.nations.belgium.alignment).toBe('allies');
    const bef = s1.units.find((u) => u.nation === 'uk' && u.kind === 'infantry' && u.strength === 1);
    expect(bef?.location).toBe('southeast_england');
  });

  it('dice still decide offensives outside a theatre (resolver returns null)', () => {
    const s0 = staged(BASE);
    const w: World = { ...world, battle: () => null };
    const s1 = runSeason(w, s0, attackOrders(s0));
    expect(s1.reports[0].battles.find((b) => b.target === 'france_east')?.source).toBeUndefined();
  });
});

describe('a real computer-played France battle', () => {
  it('plays to the end and returns a sensible outcome', () => {
    const s = staged(BASE);
    const played = playBattle(world, s, th, req(s));
    expect(played.state.gameOver).toBe(true);
    expect(['decisiveWin', 'win', 'loss', 'decisiveLoss']).toContain(played.outcome.band);
    for (const v of Object.values(played.outcome.remaining)) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
    expect(played.outcome.attack).toBe(steps(battleTemplates['france-1940'].scenario, 'german'));
    expect(played.outcome.units.length).toBeGreaterThan(0);
  }, 120_000);
});
