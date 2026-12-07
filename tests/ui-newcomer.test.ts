// The newcomer's "8" and "9" lists (round 10.6 review): dice words you can trust, plain order tiles, greyed
// attackers with a reason, one named move with its hexes lit, and a projected final score.
import { describe, expect, it } from 'vitest';
import { SCENARIOS } from '../src/ui/scenarios';
import { newGame, nextPhase, pontoonEdges } from '../src/engine/game';
import { hexKey } from '../src/engine/hex';
import { cantJoinShort, rollSplit, verdictWords } from '../src/ui/combat-ui';
import { effectLine } from '../src/ui/orders';
import { bankOf, bridgeTip } from '../src/ui/tips';
import { projectScore } from '../src/ui/aim';

const world = SCENARIOS.find((s) => s.id === 'sedan-1940')!.make();
const p = (faces: string[]) => ({ faces }) as never;
const plain = (html: string) => html.replace(/<[^>]+>/g, '');

describe('dice words', () => {
  it('counts only rolls that take the hex as taking it', () => {
    expect(rollSplit(p(['AL', 'NE', 'DL', 'DR', 'DLR', 'DB']))).toEqual({ take: 3, hurt: 1, fail: 2 });
  });
  it('counts a loss that wipes the defender out as taking the hex', () => {
    expect(rollSplit(p(['DL', 'DL', 'DL2', 'DR', 'DR', 'DR']), 1)).toEqual({ take: 6, hurt: 0, fail: 0 });
    expect(rollSplit(p(['DL', 'DL', 'DL2', 'DR', 'DR', 'DR']), 2)).toEqual({ take: 4, hurt: 2, fail: 0 });
  });
  it('says "Sure win" only when every roll takes the hex', () => {
    expect(verdictWords(6, 6)).toMatchObject({ word: 'Sure win', text: 'every roll takes the hex' });
    const five = verdictWords(6, 5);
    expect(five.word).toBe('Good');
    expect(five.text).toBe('5 in 6 take the hex, 1 only hurts it');
    expect(verdictWords(2, 1)).toMatchObject({ word: 'Long shot', text: '1 in 6 takes the hex, 1 only hurts it, 4 fail' });
  });
});

describe('plain words', () => {
  it('gives the reason a unit cannot join in a word or two', () => {
    expect(cantJoinShort("can't attack across the Meuse without a bridge")).toBe('no bridge');
    expect(cantJoinShort('has already attacked this turn')).toBe('attacked');
    expect(cantJoinShort('only defends')).toBe('defends only');
  });
  it('writes the air strike tile in words, matching what it does', () => {
    const stuka = world.rules.initiatives.find((i) => i.effect === 'airStrike' && i.side === 'german')!;
    const line = plain(effectLine(stuka));
    expect(line).toMatch(/^1 enemy: odds \+1, half attack/);
    expect(line).not.toMatch(/[◎⊘⊠½⅓]/);
  });
});

describe('a named move: over the bridge', () => {
  function bridgehead() {
    const s = newGame(world, 3324921, { side: 'allied', difficulty: 'normal' }, { german: 'gq1', allied: 'aq1' });
    while (s.side !== 'german') nextPhase(world, s);
    return s;
  }
  it('counts the bank in steps, so it never creeps round the end of a river', () => {
    const bank = bankOf(world, [25, 33], 4);
    expect(bank.has('25,34')).toBe(false); // across the Semois
    expect(bank.has('24,33')).toBe(true);
  });
  it('sends infantry over a bridge to the panzers on the far bank', () => {
    const s = bridgehead();
    s.bridgesBlown = [...world.bridges]; // only the pontoon stands
    s.bridgesBuilt.push(...pontoonEdges(world, s, [25, 34]));
    nextPhase(world, s);
    s.units.find((u) => u.id === 'g-xviii')!.hex = [25, 33];
    const tip = bridgeTip(world, s, 'german')!;
    expect(tip.unit.id).toBe('g-xviii');
    expect(bankOf(world, tip.hex, 3).has(hexKey([25, 34]))).toBe(true); // XIX's side of the river
  });
  it('says nothing when every bridge is down (infantry could wade, but that is not "over the bridge")', () => {
    const s = bridgehead();
    s.bridgesBlown = [...world.bridges];
    nextPhase(world, s);
    s.units.find((u) => u.id === 'g-xviii')!.hex = [25, 33];
    expect(bridgeTip(world, s, 'german')).toBeNull();
  });
});

describe('projected final score', () => {
  it('carries the pace of the last turns on to the end', () => {
    const s = newGame(world, 1, { side: 'allied', difficulty: 'normal' });
    expect(projectScore(world, s, {})).toBeNull(); // turn 1: too early to judge
    s.turn = 3;
    const pr = projectScore(world, s, { 1: 1, 2: 2 })!; // +1 a turn from 0, score now 0
    expect(pr.at).toBe(world.scenario.turns - 2);
    expect(pr.ok).toBe(pr.at >= world.scenario.scoring.germanVictoryAt);
  });
  it('has nothing to say without a trail (an old save)', () => {
    const s = newGame(world, 1, { side: 'allied', difficulty: 'normal' });
    s.turn = 4;
    expect(projectScore(world, s, {})).toBeNull();
  });
});
