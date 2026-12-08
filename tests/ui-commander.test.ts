// Commander play on screen (Round 11.25): the 1940 plan as operations, the next stage once a place falls, the
// debrief, and the film of your own turn.
import { describe, expect, it } from 'vitest';
import rulesJson from '../src/data/rules.json';
import mapJson from '../src/data/france-1940-map.json';
import campaignJson from '../src/data/france-1940.json';
import quickJson from '../src/data/sedan-1940.json';
import { runAiTurn } from '../src/engine/ai';
import { runStaffTurn } from '../src/engine/ai-staff';
import { newGame } from '../src/engine/game';
import { hexKey } from '../src/engine/hex';
import type { MapData, Rules, Scenario } from '../src/engine/types';
import { liveUnits, makeWorld } from '../src/engine/world';
import { advanceStages, commanderAvailable, commanderGame, opsFromPlan, opsOf, commanderPlans } from '../src/ui/commander';
import { buildDebrief, opForArmy } from '../src/ui/commander-ui';
import { buildFilm } from '../src/ui/film';
import type { Report } from '../src/ui/core';

const world = makeWorld(rulesJson as unknown as Rules, campaignJson as unknown as Scenario, mapJson as unknown as MapData);
const start = (seed = 1) => {
  const g = newGame(world, seed, { side: 'allied', difficulty: 'normal' }, { german: 'g1', allied: 'auto' }, { combat: 'known' });
  g.ops = opsFromPlan(world, g, 'german');
  return g;
};
const placeHex = (n: string) => world.scenario.places.find((p) => p.name === n)!.hex!;

describe('commander play: the plan as operations', () => {
  it('offers the 1940 plan first, then Gelb I and Two thrusts', () => {
    const plans = commanderPlans(world.scenario, 'german');
    expect(plans[0].historical).toBe(true);
    expect(plans.map((p) => p.name)).toEqual(expect.arrayContaining(['Sichelschnitt', 'Gelb I', 'Two thrusts']));
    expect(commanderPlans(world.scenario, 'allied')).toEqual([]);
  });

  it('is offered for the France campaign as Germany only', () => {
    expect(commanderAvailable(campaignJson as unknown as Scenario, 'german')).toBe(true);
    expect(commanderAvailable(campaignJson as unknown as Scenario, 'allied')).toBe(false);
    expect(commanderAvailable(quickJson as unknown as Scenario, 'german')).toBe(false); // the quick battle stays hands-on
  });

  it('draws Sichelschnitt with Kleist as the main effort, and keeps every German unit in one operation', () => {
    const g = start();
    const ops = opsOf(g, 'german');
    expect(commanderGame(g, 'german')).toBe(true);
    const kleist = ops.find((o) => o.army === 'de-kleist')!;
    expect(kleist).toMatchObject({ job: 'breakthrough', target: 'Sedan', main: true });
    expect(kleist.next?.[0]).toMatchObject({ target: 'Abbeville' });
    expect(ops.filter((o) => o.main)).toHaveLength(1);
    // The plan as written (AI PR 145 made hold and pin do what they say): 6th Army pins Brussels, 16th Army holds.
    expect(ops.find((o) => o.army === 'de-6a')).toMatchObject({ job: 'pin', target: 'Brussels' });
    expect(ops.find((o) => o.army === 'de-16a')).toMatchObject({ job: 'hold' });
    const ids = ops.flatMap((o) => o.unitIds);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(ids)).toEqual(new Set(world.scenario.units.filter((u) => u.side === 'german').map((u) => u.id)));
    // Headquarters never sit in "other tanks".
    expect(ops.find((o) => o.id === 'op-tanks')?.unitIds.some((id) => id.includes('-hq-'))).toBeFalsy();
  });

  it('moves an army on to its next stage once its place is ours, and a finished one follows up', () => {
    const g = start();
    g.owners[hexKey(placeHex('Sedan'))] = 'german';
    g.owners[hexKey(placeHex('Rotterdam'))] = 'german';
    const said = advanceStages(world, g, 'german');
    const ops = opsOf(g, 'german');
    expect(ops.find((o) => o.army === 'de-kleist')).toMatchObject({ job: 'take', target: 'Abbeville', name: 'Race to the sea' });
    expect(ops.find((o) => o.army === 'de-18a')).toMatchObject({ job: 'take', target: 'auto' });
    expect(said.join(' ')).toMatch(/Sedan is ours/);
    expect(said.join(' ')).toMatch(/Rotterdam is ours/);
  });

  it('gives an army inside "everyone else" its own operation when you pick it', () => {
    const g = start();
    // 12th Army is in no Sichelschnitt operation, so it starts in "everyone else".
    expect(opsOf(g, 'german').find((o) => o.id === 'op-rest')!.unitIds).toContain('g-iii');
    const op = opForArmy(world, g, 'german', 'de-12a')!;
    expect(op).toMatchObject({ id: 'op-de-12a', target: 'auto', army: 'de-12a' });
    const ids = opsOf(g, 'german').flatMap((o) => o.unitIds);
    expect(new Set(ids).size).toBe(ids.length);
    expect(opsOf(g, 'german').find((o) => o.id === 'op-rest')!.unitIds).not.toContain('g-iii');
  });
});

describe('commander play: a turn', () => {
  it('debriefs each operation with a reason, the losses and the score', () => {
    const g = start(2);
    const steps = (s: 'german' | 'allied') => g.units.filter((u) => u.side === s && u.steps > 0 && (u.onMap || u.arrivesTurn > g.turn)).reduce((t, u) => t + u.steps, 0);
    const before = { turn: g.turn, steps: { german: steps('german'), allied: steps('allied') }, owners: { ...g.owners }, total: 0 };
    runStaffTurn(world, g, 'german', g.ops!);
    runAiTurn(world, g, 'normal');
    const d = buildDebrief(world, g, 'german', before, advanceStages(world, g, 'german'));
    expect(d.lines.length).toBe(opsOf(g, 'german').length);
    for (const l of d.lines) expect(l.text.length).toBeGreaterThan(5);
    expect(d.lost.allied).toBeGreaterThan(0); // the first day always costs the Allies something
    expect(d.lines.some((l) => /No units left/.test(l.text))).toBe(false); // "other tanks" waiting for SS-Totenkopf says so
    expect(d.date).toBe(world.scenario.dates![0]);
  });

  it("films your staff's own turn: your moves, your attacks on the enemy", () => {
    const g = start(3);
    const snap = { side: 'allied' as const, turn: 1, total: 0, rows: [], owners: { ...g.owners }, units: liveUnits(g, 'allied').map((u) => ({ id: u.id, name: u.name, type: u.type, hex: [...u.hex] as [number, number], steps: u.steps, inSupply: true, alone: false })) };
    const rep = runStaffTurn(world, g, 'german', g.ops!) as unknown as Report;
    rep.snap = snap;
    const seen = new Set(g.units.map((u) => u.id));
    const f = buildFilm(world, g, rep, 'german', seen, true)!;
    expect(f.own).toBe(true);
    expect(f.beats.length).toBeGreaterThan(0);
    expect(f.beats.map((b) => `${b.title} ${b.text}`).join(' ')).toMatch(/of your units move/);
    expect(f.beats.map((b) => b.text).join(' ')).not.toMatch(/enemy unit/);
    // Only your units move, and enemy units your attacks pushed back.
    const before = new Map(snap.units.map((u) => [u.id, hexKey(u.hex)]));
    expect(Object.keys(f.segs).every((id) => { const u = g.units.find((x) => x.id === id)!; return u.side === 'german' || before.get(id) !== hexKey(u.hex); })).toBe(true);
    expect(f.date).toBe(world.scenario.dates![0]);
  }, 30000);
});
