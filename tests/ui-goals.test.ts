// Round 11.17 (commander play groundwork): the plan's three goals, at the start of the aim strip and round their
// places on the map. A goal at an enemy place is won when you hold it; one at your own place is kept or lost.
import { describe, expect, it } from 'vitest';
import { SCENARIOS } from '../src/ui/scenarios';
import { newGame } from '../src/engine/game';
import { hexKey } from '../src/engine/hex';
import type { GameState } from '../src/engine/types';
import type { World } from '../src/engine/world';
import type { UI } from '../src/ui/core';
import { goalsOf, renderGoalChips, renderGoalMarks } from '../src/ui/goals';

const mem = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
(globalThis as any).window = { innerWidth: 1440 };

const france = SCENARIOS.find((s) => s.id === 'france-1940')!.make() as World;
const sedan = SCENARIOS.find((s) => s.id === 'sedan-1940')!.make() as World;
const game = (world: World, plans: { german: string; allied: string }, side: 'german' | 'allied' = 'german') =>
  newGame(world, 1940, { side: side === 'german' ? 'allied' : 'german', difficulty: 'normal' }, plans) as GameState;
const take = (world: World, g: GameState, place: string, side: 'german' | 'allied') => { g.owners[hexKey(world.scenario.places.find((p) => p.name === place)!.hex!)] = side; };
const uiOf = (world: World, g: GameState) => ({ world, game: g, overlay: null, tutorial: null } as unknown as UI);

describe("the plan's three goals", () => {
  it('lists them in battle order, the first still to win marked next, and ticks one once you hold its place', () => {
    const g = game(france, { german: 'g1', allied: 'a1' });
    let gs = goalsOf(france, g, 'german');
    expect(gs.map((x) => x.place)).toEqual(['Sedan', 'Abbeville', 'Dunkirk']);
    expect(gs.map((x) => x.status)).toEqual(['todo', 'todo', 'todo']);
    expect(gs.map((x) => x.next)).toEqual([true, false, false]);
    take(france, g, 'Sedan', 'german');
    gs = goalsOf(france, g, 'german');
    expect(gs[0].status).toBe('won');
    expect(gs[1].next).toBe(true);
  });

  it('keeps a goal at your own place while you hold it, and loses it when you do not', () => {
    const g = game(france, { german: 'g1', allied: 'a1' }, 'allied');
    expect(goalsOf(france, g, 'allied')[0]).toMatchObject({ place: 'Brussels', kind: 'hold', status: 'kept' });
    take(france, g, 'Brussels', 'german');
    expect(goalsOf(france, g, 'allied')[0].status).toBe('lost');
  });

  it('gives a goal with no place no marker', () => {
    const g = game(france, { german: 'g2', allied: 'a1' });
    const gs = goalsOf(france, g, 'german');
    expect(gs[2]).toMatchObject({ text: 'Knock Belgium out', hex: null, status: 'open' });
    expect(renderGoalMarks(uiOf(france, g)).match(/class="goal-mark/g)).toHaveLength(2);
  });

  it('draws numbered bullseyes on the map and the next goal in words in the aim strip', () => {
    const g = game(france, { german: 'g1', allied: 'a1' });
    take(france, g, 'Sedan', 'german');
    const marks = renderGoalMarks(uiOf(france, g));
    expect(marks).toContain('class="goal-mark won"');
    expect(marks).toContain('class="goal-mark todo next"');
    expect(marks).toMatch(/class="goal-n"[^>]*>2</);
    const chips = renderGoalChips(uiOf(france, g));
    expect(chips.match(/class="goal-chip/g)).toHaveLength(3);
    expect(chips).toContain('<span class="goal-t">Reach the sea</span>');
    expect(chips).toContain('data-hl="place:Abbeville"');
  });

  it('shows nothing for a plan without goals (the quick battles)', () => {
    const g = game(sedan, { german: 'gq1', allied: 'aq1' });
    expect(goalsOf(sedan, g, 'german')).toEqual([]);
    expect(renderGoalChips(uiOf(sedan, g))).toBe('');
    expect(renderGoalMarks(uiOf(sedan, g))).toBe('');
  });
});
