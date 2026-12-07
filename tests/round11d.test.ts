// Round 11d: what-if dials (fan feature 9) and enemy commanders with a style (fan feature 11).
import { describe, expect, it } from 'vitest';
import rulesJson from '../src/data/rules.json';
import mapJson from '../src/data/france-1940-map.json';
import campaignJson from '../src/data/france-1940.json';
import quickJson from '../src/data/sedan-1940.json';
import { runAiTurn } from '../src/engine/ai';
import { COMMANDER_STYLES, NEUTRAL_KNOBS, commanderOf, knobsOf } from '../src/engine/commanders';
import { newGame } from '../src/engine/game';
import { type Hex, distance, hexKey, neighbors } from '../src/engine/hex';
import { orderCost } from '../src/engine/initiatives';
import { moveMod, orderBlocked } from '../src/engine/plans';
import type { GameOptions, GameState, MapData, Rules, Scenario, Unit } from '../src/engine/types';
import { makeWorld, unitAt } from '../src/engine/world';

const W = (sc: unknown) => makeWorld(rulesJson as unknown as Rules, sc as Scenario, mapJson as unknown as MapData);
const campaign = W(campaignJson);
const quick = W(quickJson);
const U = (g: GameState, id: string): Unit => g.units.find((u) => u.id === id)!;
const ini = (id: string) => campaign.rules.initiatives.find((i) => i.id === id)!;
// The game without the parts that only say what was chosen (options and the opening log line).
const play = (w: typeof campaign, seed: number, options?: GameOptions, halfTurns = 2) => {
  const g = newGame(w, seed, undefined, { german: 'auto', allied: 'auto' }, options);
  for (let i = 0; i < halfTurns && !g.gameOver; i++) runAiTurn(w, g);
  return g;
};
const core = (g: GameState) => JSON.stringify({ ...g, options: undefined, log: g.log.filter((l) => !l.tag).map((l) => l.text) });

describe('what-if dials', () => {
  it('every what-if has an id, a name, a one-line text and effects, in both scenarios', () => {
    expect(campaign.scenario.whatIfs!.length).toBeGreaterThanOrEqual(4);
    expect(campaign.scenario.whatIfs!.length).toBeLessThanOrEqual(6);
    expect(quick.scenario.whatIfs!.length).toBeGreaterThanOrEqual(2);
    expect(quick.scenario.whatIfs!.length).toBeLessThanOrEqual(3);
    for (const w of [...campaign.scenario.whatIfs!, ...quick.scenario.whatIfs!]) {
      expect(w.id && w.name && w.text).toBeTruthy();
      expect(w.text.length).toBeLessThan(170);
      expect(w.text).not.toMatch(/\n/);
      expect(w.effects.length).toBeGreaterThan(0);
      expect(['german', 'allied']).toContain(w.side);
    }
  });

  it('each what-if changes the opening state, and is recorded in the options and the log', () => {
    for (const w of [campaign, quick]) {
      const base = newGame(w, 7);
      for (const wi of w.scenario.whatIfs!) {
        const g = newGame(w, 7, undefined, undefined, { whatIfs: [wi.id] });
        expect(core(g), wi.id).not.toBe(core(base));
        expect(g.options!.whatIfs).toEqual([wi.id]);
        expect(g.log.some((l) => l.text.includes(wi.name))).toBe(true);
      }
    }
  });

  it('Gamelin listens to Georges: the reserves arrive a turn earlier and Rail reserves is cheaper', () => {
    const base = newGame(campaign, 3), g = newGame(campaign, 3, undefined, undefined, { whatIfs: ['georges-reserve'] });
    for (const id of ['a-2dcr', 'a-4dcr', 'a-6a', 'a-6a-vii']) expect(U(g, id).arrivesTurn).toBe(U(base, id).arrivesTurn - 1);
    const s = { ...g, side: 'allied' as const };
    expect(orderCost(s, ini('rail'))).toBe(orderCost({ ...base, side: 'allied' }, ini('rail')) - 1);
  });

  it('Belgium lets the French in early: Belgians dug in, Allied infantry +1 movement on turns 1 and 2', () => {
    const g = newGame(campaign, 3, undefined, undefined, { whatIfs: ['belgium-early'] });
    const be = g.units.filter((u) => u.nation === 'be' && u.onMap);
    expect(be.length).toBeGreaterThan(3);
    for (const u of be) expect(g.effects.some((e) => e.kind === 'digIn' && e.unitId === u.id && e.untilTurn === 2)).toBe(true);
    expect(moveMod(campaign, g, U(g, 'a-bef1')).bonus).toBe(1);
    expect(moveMod(campaign, g, U(g, 'a-cc')).bonus).toBe(0); // motorised: not foot
    expect(moveMod(campaign, { ...g, turn: 3 }, U(g, 'a-bef1')).bonus).toBe(0);
  });

  it('Fog over the Meuse: no Stuka strike or Luftwaffe cover on turn 1 (quick battle: turns 1 and 2), then back', () => {
    for (const w of [campaign, quick]) {
      const g = newGame(w, 3, undefined, undefined, { whatIfs: ['grounded'] });
      const last = w === quick ? 2 : 1;
      expect(orderBlocked(g, ini('stuka'))).toBeTruthy();
      expect(orderBlocked(g, ini('luftwaffe-cover'))).toBeTruthy();
      expect(orderBlocked({ ...g, turn: last }, ini('stuka'))).toBeTruthy();
      expect(orderBlocked({ ...g, turn: last + 1 }, ini('stuka'))).toBeFalsy();
      expect(orderBlocked(newGame(w, 3), ini('stuka'))).toBeFalsy();
    }
  });

  it('The B1 bis are fuelled: the DCRs lose Fuel-hungry and keep Thick armour', () => {
    for (const w of [campaign, quick]) {
      const g = newGame(w, 3, undefined, undefined, { whatIfs: ['b1-fuelled'] });
      const dcrs = g.units.filter((u) => /dcr/.test(u.id));
      expect(dcrs.length).toBeGreaterThan(0);
      for (const u of dcrs) { expect(u.traits).not.toContain('fuelHungry'); expect(u.traits).toContain('thickArmour'); }
      expect(newGame(w, 3).units.find((u) => /dcr/.test(u.id))!.traits).toContain('fuelHungry');
    }
    // Quick battle: the DCRs also come up at full strength (3e DCR at once, 2e DCR when it arrives on turn 2).
    const g = newGame(quick, 3, undefined, undefined, { whatIfs: ['b1-fuelled'] });
    expect(U(g, 'a-3dcr').steps).toBe(3);
    expect(g.later!.some((l) => l.side === 'allied' && l.turn === 2)).toBe(true);
    expect(U(newGame(quick, 3), 'a-3dcr').steps).toBe(2);
  });

  it('No halt orders: the two halt cards never come up', () => {
    const g = newGame(campaign, 3, undefined, undefined, { whatIfs: ['no-halt'] });
    expect(g.cardsSeen).toEqual(expect.arrayContaining(['halt1', 'haltorder']));
    expect(newGame(campaign, 3).cardsSeen ?? []).not.toContain('halt1');
  });

  it('OKH releases its reserves: XL, XLIV and Totenkopf a turn earlier', () => {
    const base = newGame(campaign, 3), g = newGame(campaign, 3, undefined, undefined, { whatIfs: ['okh-reserves'] });
    for (const id of ['g-xl', 'g-xliv', 'g-xxxix']) expect(U(g, id).arrivesTurn).toBe(U(base, id).arrivesTurn - 1);
  });

  it('The bridging columns are up front (quick battle): Pontoon bridge is free on turns 1 and 2', () => {
    const g = newGame(quick, 3, undefined, { german: 'gq1' }, { whatIfs: ['bridging-ready'] });
    const s = { ...g, side: 'german' as const };
    expect(orderCost(s, ini('pontoon'))).toBe(0);
    expect(orderCost({ ...newGame(quick, 3, undefined, { german: 'gq1' }), side: 'german' }, ini('pontoon'))).toBeGreaterThan(0);
  });

  it('default games are unchanged: no what-ifs, an empty list or an unknown id play exactly the same', () => {
    for (const w of [campaign, quick]) {
      const a = play(w, 11), b = play(w, 11, { whatIfs: [] }), c = play(w, 11, { whatIfs: ['no-such-dial'] });
      expect(core(b)).toBe(core(a));
      expect(core(c)).toBe(core(a));
      expect(a.options!.whatIfs).toBeUndefined();
      expect(c.options!.whatIfs).toBeUndefined();
    }
  });
});

describe('enemy commanders', () => {
  it('each side of each scenario has a default commander with neutral strength knobs, and a second one with another style', () => {
    for (const w of [campaign, quick]) {
      for (const side of ['german', 'allied'] as const) {
        const def = w.scenario.sides[side].commander!;
        expect(def.name && def.signature.name && def.signature.text).toBeTruthy();
        // Round 12 AI: the default commanders play in a style of their own too (Rundstedt masses his tanks, Gamelin holds
        // his reserves), but their weights on aggression, caution and odds are the computer's own.
        const k = COMMANDER_STYLES[def.style];
        expect([k.aggression, k.caution, k.oddsShift, k.supplyRisk]).toEqual([NEUTRAL_KNOBS.aggression, NEUTRAL_KNOBS.caution, NEUTRAL_KNOBS.oddsShift, NEUTRAL_KNOBS.supplyRisk]);
        const list = w.scenario.commanders![side]!;
        expect(list[0].id).toBe(def.id);
        expect(list.length).toBeGreaterThanOrEqual(2);
        for (const c of list.slice(1)) expect(COMMANDER_STYLES[c.style]).not.toEqual(k);
      }
    }
    const g = newGame(campaign, 1);
    expect(commanderOf(campaign, g, 'german')!.id).toBe('rundstedt');
    expect(commanderOf(campaign, g, 'allied')!.id).toBe('gamelin');
    const h = newGame(campaign, 1, undefined, undefined, { commanders: { german: 'guderian', allied: 'nobody' } });
    expect(commanderOf(campaign, h, 'german')!.id).toBe('guderian');
    expect(commanderOf(campaign, h, 'allied')!.id).toBe('gamelin');
    expect(knobsOf(campaign, h, 'german').aggression).toBeGreaterThan(1);
  });

  it('choosing the default commanders by name plays exactly the default game', () => {
    for (const w of [campaign, quick]) {
      const a = play(w, 5, undefined, 4), b = play(w, 5, { commanders: { german: 'rundstedt', allied: 'gamelin' } }, 4);
      expect(core(b)).toBe(core(a));
    }
  });

  it('Guderian: once over the Meuse, the signature fires once, tagged in the log, with +1 movement for the tanks', () => {
    const g = newGame(campaign, 2, undefined, undefined, { commanders: { german: 'guderian' } });
    g.turn = 2;
    const sedan = campaign.scenario.places.find((p) => p.name === 'Sedan')!.hex!;
    g.owners[hexKey(sedan)] = 'german';
    runAiTurn(campaign, g);
    const tagged = g.log.filter((l) => l.tag === 'signature');
    expect(tagged).toHaveLength(1);
    expect(tagged[0]).toMatchObject({ side: 'german', commander: 'guderian', turn: 2 });
    const sig = campaign.scenario.commanders!.german!.find((c) => c.id === 'guderian')!.signature.name;
    expect(tagged[0].text).toContain(sig);
    expect(g.signatures).toEqual([{ side: 'german', commander: 'guderian', turn: 2 }]);
    expect(g.mods!.some((m) => m.kind === 'moveBonus' && m.label === sig && m.from === 2 && m.to === 2)).toBe(true);
    // Once per game.
    runAiTurn(campaign, g);
    runAiTurn(campaign, g);
    expect(g.log.filter((l) => l.tag === 'signature' && l.side === 'german')).toHaveLength(1);
  });

  it('Georges: a panzer unit cut off beside his armour makes Counterattack free that turn', () => {
    const g = newGame(quick, 4, undefined, undefined, { commanders: { allied: 'georges' } });
    expect(g.side).toBe('allied');
    const dcr = U(g, 'a-3dcr');
    expect(dcr.onMap).toBe(true);
    const pz = U(g, 'g-xix');
    const spot = neighbors(dcr.hex, quick.cols, quick.rows).find((h) => !unitAt(g, h) && !quick.terrain[h[1]][h[0]].match(/[SF]/)) as Hex;
    pz.hex = [...spot] as Hex;
    pz.inSupply = false;
    expect(distance(pz.hex, dcr.hex)).toBe(1);
    runAiTurn(quick, g);
    const tagged = g.log.find((l) => l.tag === 'signature');
    expect(tagged).toMatchObject({ side: 'allied', commander: 'georges', turn: 1 });
    expect(tagged!.text).toContain('Counterstroke');
    expect(g.mods!.some((m) => m.kind === 'freeOrder' && m.id === 'counter' && m.side === 'allied')).toBe(true);
  });

  it('Gamelin (default): the signature marks the turn the counter-plan starts, and changes nothing else', () => {
    const g = newGame(campaign, 6);
    g.side = 'allied'; g.turn = 4; g.phase = 'command';
    g.planRevealed = { german: true };
    const before = JSON.stringify(g.units.map((u) => u.id));
    runAiTurn(campaign, g);
    const tagged = g.log.filter((l) => l.tag === 'signature');
    expect(tagged).toHaveLength(1);
    expect(tagged[0]).toMatchObject({ side: 'allied', commander: 'gamelin', turn: 4 });
    expect(JSON.stringify(g.units.map((u) => u.id))).toBe(before);
    // Not before GQG's doubt has passed.
    const h = newGame(campaign, 6);
    h.side = 'allied'; h.turn = 3; h.phase = 'command'; h.planRevealed = { german: true };
    runAiTurn(campaign, h);
    expect(h.log.some((l) => l.tag === 'signature')).toBe(false);
  });
});

describe('weak plans (round 11d tuning)', () => {
  it('every German plan aim, route and leg names a real place and unit', () => {
    const places = new Set(campaign.scenario.places.map((p) => p.name));
    const ids = new Set(campaign.scenario.units.map((u) => u.id));
    for (const p of campaign.scenario.plans!.german) {
      for (const n of p.aiTargets ?? []) expect(places.has(n), `${p.id} aim ${n}`).toBe(true);
      for (const [id, n] of Object.entries(p.aiRoutes ?? {})) { expect(ids.has(id)).toBe(true); expect(places.has(n), `${p.id} route ${n}`).toBe(true); }
      for (const [id, legs] of Object.entries(p.aiLegs ?? {})) { expect(ids.has(id)).toBe(true); for (const n of legs) expect(places.has(n), `${p.id} leg ${n}`).toBe(true); }
    }
  });

  it('Sichelschnitt and Gelb I aim on to Dunkirk; Both doors is a reach goal by turn 7', () => {
    const g = (id: string) => campaign.scenario.plans!.german.find((p) => p.id === id)!;
    expect(g('g1').aiTargets).toContain('Dunkirk');
    expect(g('g2').aiTargets).toContain('Dunkirk');
    expect(g('g3').objective).toMatchObject({ label: 'Both doors', reach: true, atEndOfTurn: 7 });
  });

  it('Gelb I: from turn 7 Belgium gives up when Germany holds 2 of its cities', async () => {
    const { surrenderNeedDelta } = await import('../src/engine/plans');
    const g = newGame(campaign, 9, undefined, { german: 'g2', allied: 'a1' });
    expect(surrenderNeedDelta(g, 'be')).toBe(0);
    expect(g.later!.some((l) => l.side === 'german' && l.turn === 7)).toBe(true);
    const h = newGame(campaign, 9, undefined, { german: 'g1', allied: 'a1' });
    expect(h.later ?? []).toHaveLength(0);
  });
});
