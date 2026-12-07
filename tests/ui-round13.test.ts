// Round 13 screens fixes: an honest to-do instead of the pace projection, deadlines on the turn's last day, and
// pontoon bridges named from the viewer's side.
import { describe, expect, it } from 'vitest';
import { SCENARIOS } from '../src/ui/scenarios';
import { newGame, score } from '../src/engine/game';
import { hexKey } from '../src/engine/hex';
import type { GameState } from '../src/engine/types';
import type { World } from '../src/engine/world';
import { marks } from '../src/ui/core';
import { needToDo } from '../src/ui/aim';
import { lastDay } from '../src/ui/verdict';
import { pennantFor } from '../src/ui/clock';

const mem = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };

const sedan = SCENARIOS.find((s) => s.id === 'sedan-1940')!.make() as World;
const france = SCENARIOS.find((s) => s.id === 'france-1940')!.make() as World;
const game = (world: World, me: 'german' | 'allied', plans = { german: 'gq1', allied: 'aq1' }) =>
  newGame(world, 1940, { side: me === 'german' ? 'allied' : 'german', difficulty: 'normal' }, plans) as GameState;

describe('what it takes to win (round 13: the pace projection misled a newcomer)', () => {
  it('lists the nearest places and the enemy strength to destroy, for the whole gap', () => {
    const g = game(sedan, 'german');
    const n = needToDo(sedan, g, 'german')!;
    const need = marks(sedan, g).germanVictoryAt - score(sedan, g).total;
    expect(n.gap).toBe(need);
    expect(n.text).toMatch(new RegExp(`^Need \\+${need} in 5 turns: `));
    expect(n.text).toMatch(/: take [A-Z][a-z]+ \+\d/); // places in reach first
    expect(n.text).toMatch(/destroy \d+ more enemy steps?( \(or \d+ alone\))?\.$/);
  });

  it('adds up: when the places fall short, the steps make up the rest instead of reading as a choice', () => {
    const g = game(sedan, 'german');
    const n = needToDo(sedan, g, 'german')!;
    const m = n.text.match(/: take (.*?)(, or|, and) destroy (\d+)/);
    expect(m).toBeTruthy();
    const sum = [...m![1].matchAll(/\+(\d+)/g)].reduce((t, x) => t + Number(x[1]), 0);
    if (sum < n.gap) expect(m![2]).toBe(', and'); else expect(m![2]).toBe(', or');
  });

  it('says so when the score already wins, without promising anything', () => {
    const g = game(sedan, 'allied');
    const n = needToDo(sedan, g, 'allied')!;
    if (n.gap <= 0) expect(n.text).toMatch(/^Winning now: keep Germany at .* or less to the end\.$/);
    else expect(n.text).toMatch(/^Need −\d+ in \d+ turns?: /);
    for (const p of sedan.scenario.places) if (p.owner === 'allied') g.owners[hexKey(p.hex!)] = 'german';
    const lost = needToDo(sedan, g, 'allied')!;
    expect(lost.gap).toBeGreaterThan(0);
    expect(lost.text).toMatch(/^Need −\d+ in \d+ turns?: retake /);
  });
});

describe("deadlines on the turn's last day (historian, round 13)", () => {
  it('gives the last day of a turn', () => {
    expect(lastDay(sedan, 1)).toBe('14 May');
    expect(lastDay(sedan, 4)).toBe('23 May');
    expect(lastDay(france, 2)).toBe('15 May');
    expect(lastDay(france, 15)).toBe('23 Jun'); // the last turn lasts as long as the one before
  });

  it('puts the last day on the city clock pennants', () => {
    const g = newGame(sedan, 1940, undefined, { german: 'gq1', allied: 'aq1' }) as GameState; // two players: no medal dates
    const p = sedan.scenario.places.find((x) => x.early)!;
    const pen = pennantFor(sedan, g, p)!;
    expect(pen.text).toBe(`⏱${lastDay(sedan, p.early!.by)}`);
  });
});
