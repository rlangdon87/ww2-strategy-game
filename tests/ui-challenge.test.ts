// Round 10.9: challenge a friend, steady luck on screen, service records, reach/count goals, old saves upgraded.
import { describe, expect, it } from 'vitest';
import { SCENARIOS, GUIDED_ID } from '../src/ui/scenarios';
import { newGame } from '../src/engine/game';
import type { GameState, Objective } from '../src/engine/types';
import type { CombatPreview } from '../src/engine/combat';
import { type UI, migrateGame, steadyPick } from '../src/ui/core';
import { beats, challengeOf, challengeUrl, parseChallenge, renderChallengeEnd, renderInvite } from '../src/ui/challenge';
import { steadyFor, verdictChip } from '../src/ui/combat-ui';
import { bestUnit, renderBestUnit, serviceLine, serviceText } from '../src/ui/service';
import { objMet, objPlaces, objText } from '../src/ui/screens';

const mem = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k),
};

const quick = SCENARIOS.find((s) => s.id === 'sedan-1940')!;
const world = quick.make();
const gPlan = world.scenario.plans!.german[1].id;

const uiFor = (game: GameState, extra: Partial<UI> = {}) => ({ world, game, trail: {}, ...extra }) as unknown as UI;

describe('challenge a friend', () => {
  it('a link reads back as the same challenge', () => {
    const c = { scn: 'sedan-1940', side: 'german' as const, seed: 123456, plan: gPlan, diff: 'normal' as const, steady: true, vs: 9, trail: [2, null, 5, 7, 9], back: 1 };
    const url = challengeUrl(c, 'https://example.test/game/');
    expect(url.startsWith('https://example.test/game/?battle=sedan-1940')).toBe(true);
    expect(parseChallenge(new URL(url).search)).toEqual(c);
  });

  it('ignores broken or foreign links', () => {
    const ok = `battle=sedan-1940&side=german&seed=5&diff=easy&luck=plain&plan=${gPlan}`;
    expect(parseChallenge(`?${ok}`)).not.toBeNull();
    expect(parseChallenge(`?${ok.replace('sedan-1940', 'nowhere')}`)).toBeNull();
    expect(parseChallenge(`?${ok.replace('side=german', 'side=martian')}`)).toBeNull();
    expect(parseChallenge(`?${ok.replace('seed=5', 'seed=abc')}`)).toBeNull();
    expect(parseChallenge(`?${ok.replace(gPlan, 'no-such-plan')}`)).toBeNull();
    expect(parseChallenge(`?${ok.replace(`&plan=${gPlan}`, '')}`)).toBeNull(); // the battle has plans: one is needed
    expect(parseChallenge(`?${ok.replace('sedan-1940', GUIDED_ID)}`)).toBeNull(); // the guided battle is not a challenge
    expect(parseChallenge('?debug')).toBeNull();
  });

  it('the same seed and plan give the same computer plan and the same dice', () => {
    const a = newGame(world, 4242, { side: 'allied', difficulty: 'normal' }, { german: gPlan, allied: 'auto' }, { steadyLuck: false });
    const b = newGame(world, 4242, { side: 'allied', difficulty: 'normal' }, { german: gPlan, allied: 'auto' }, { steadyLuck: false });
    expect(a.plans).toEqual(b.plans);
    expect(a.seed).toBe(4242);
  });

  it('a finished game makes a challenge with its score and turns; the end screen compares', () => {
    const g = newGame(world, 77, { side: 'allied', difficulty: 'hard' }, { german: gPlan, allied: 'auto' }, { steadyLuck: true });
    g.gameOver = true;
    g.turn = world.scenario.turns;
    const ui = uiFor(g, { trail: { 1: 1, 2: 3 } });
    const c = challengeOf(ui)!;
    expect(c).toMatchObject({ scn: 'sedan-1940', side: 'german', seed: 77, plan: gPlan, diff: 'hard', steady: true });
    expect(c.trail![0]).toBe(1);
    expect(c.trail![c.trail!.length - 1]).toBe(c.vs);
    // Against a friend who scored more (better for Germany): the friend wins.
    ui.challenge = { ...c, vs: (c.vs ?? 0) + 3, trail: [2, 4, 6] };
    const html = renderChallengeEnd(ui);
    expect(html).toContain('Your friend wins by 3');
    expect(html).toContain('vs-chart');
  });

  it('two-player games and games without a seed make no challenge', () => {
    const hot = newGame(world, 5);
    expect(challengeOf(uiFor(hot))).toBeNull();
    const old = newGame(world, 5, { side: 'allied', difficulty: 'easy' });
    delete old.seed;
    expect(challengeOf(uiFor(old))).toBeNull();
  });

  it('the invite card names the battle, side, plan and score', () => {
    const c = parseChallenge(`?battle=sedan-1940&side=german&seed=5&diff=easy&luck=steady&plan=${gPlan}&vs=11`)!;
    const html = renderInvite({ invite: c } as unknown as UI);
    expect(html).toContain('as Germany against the easy computer');
    expect(html).toContain(world.scenario.plans!.german[1].name);
    expect(html).toContain('+11');
    expect(html).toContain('accept-challenge');
  });

  it('beats: Germany wants it high, the Allies low', () => {
    expect(beats('german', 5, 3)).toBe(true);
    expect(beats('allied', 5, 3)).toBe(false);
    expect(beats('allied', -1, 3)).toBe(true);
  });
});

describe('steady luck on screen', () => {
  const faces = ['NE', 'DR', 'DR', 'DL', 'DLR', 'DB'];
  const p = { faces, outcomes: faces.map((result) => ({ result, chance: 1 })), style: 'hasty' } as unknown as CombatPreview;
  it('defaults on for Easy only, unless picked', () => {
    expect(steadyPick({ scn: null, side: 'german', difficulty: 'easy' })).toBe(true);
    expect(steadyPick({ scn: null, side: 'german', difficulty: 'normal' })).toBe(false);
    expect(steadyPick({ scn: null, side: 'german', difficulty: 'hard', steady: true })).toBe(true);
  });
  it('says when an attack is covered, and when it cannot fail', () => {
    const g = newGame(world, 3, { side: 'allied', difficulty: 'easy' });
    expect(g.options?.steadyLuck).toBe(true);
    expect(steadyFor(p, g, 'german')).toEqual({ applies: true, sure: false });
    g.luckStreak = { german: 1 };
    expect(steadyFor(p, g, 'german')).toEqual({ applies: true, sure: true });
    expect(verdictChip(p, 4, true)).toContain('no roll fails');
    const plain = newGame(world, 3, { side: 'allied', difficulty: 'normal' });
    expect(steadyFor(p, plain, 'german').applies).toBe(false);
  });
});

describe('service records', () => {
  it('a line for the plate, only for your own units', () => {
    const g = newGame(world, 3, { side: 'allied', difficulty: 'normal' });
    const u = g.units.find((x) => x.side === 'german')!;
    expect(serviceLine(g, u, 'german')).toBe('');
    g.unitStats![u.id] = { attacks: 3, wins: 2, stepsDealt: 4, stepsLost: 1, cities: ['Sedan'], crossings: 1 };
    expect(serviceText(g.unitStats![u.id])).toBe('3 attacks, 2 won · took Sedan · crossed 1 river');
    expect(serviceLine(g, u, 'german')).toContain('Service: 3 attacks');
    expect(serviceLine(g, u, 'allied')).toBe('');
  });
  it('the best unit: enemy steps plus 2 a place, ties to fewer losses', () => {
    const g = newGame(world, 3, { side: 'allied', difficulty: 'normal' });
    const [a, b, c] = g.units.filter((x) => x.side === 'german');
    g.unitStats = {
      [a.id]: { attacks: 2, wins: 2, stepsDealt: 3, stepsLost: 2, cities: ['Sedan'], crossings: 0 }, // 5
      [b.id]: { attacks: 3, wins: 2, stepsDealt: 5, stepsLost: 1, cities: [], crossings: 1 }, // 5, fewer lost
      [c.id]: { attacks: 1, wins: 0, stepsDealt: 0, stepsLost: 1, cities: [], crossings: 0 }, // 0
    };
    expect(bestUnit(g, 'german')!.unit.id).toBe(b.id);
    expect(renderBestUnit(g, 'german')).toContain(b.name);
    expect(bestUnit(g, 'allied')).toBeNull();
  });
});

describe('goals that count or reach', () => {
  const o = (x: Partial<Objective>): Objective => ({ label: 'L', hold: ['Stonne', 'Laon', 'Reims'], atEndOfTurn: 3, points: 2, ...x });
  it('words them', () => {
    expect(objPlaces(o({ count: 2 }))).toBe('2 of Stonne, Laon and Reims');
    expect(objPlaces(o({ any: true }))).toBe('Stonne, Laon or Reims');
    expect(objText(world, o({ reach: true, any: true }))).toContain('reach Stonne, Laon or Reims by the end of turn 3');
    expect(objText(world, o({}))).toContain('hold Stonne, Laon and Reims at the end of turn 3');
  });
  it('counts them', () => {
    const held = (n: string) => n !== 'Reims';
    expect(objMet(o({ count: 2 }), held)).toBe(true);
    expect(objMet(o({ count: 3 }), held)).toBe(false);
    expect(objMet(o({}), held)).toBe(false);
    expect(objMet(o({ any: true }), () => false)).toBe(false);
  });
});

describe('old saves', () => {
  it('get the new fields filled in', () => {
    const g: any = JSON.parse(JSON.stringify(newGame(world, 3)));
    delete g.unitStats; delete g.ordersUsed; g.options = 'junk';
    const m = migrateGame(g, 3)!;
    expect(m.unitStats).toEqual({});
    expect(m.ordersUsed).toEqual({});
    expect(m.options).toEqual({});
  });
});
