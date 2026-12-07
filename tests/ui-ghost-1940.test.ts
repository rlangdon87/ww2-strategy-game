// Round 11.14 (commander play groundwork): the real 1940 front as grey dots while you play, and the pace against 1940.
import { describe, expect, it } from 'vitest';
import { SCENARIOS } from '../src/ui/scenarios';
import { newGame } from '../src/engine/game';
import { hexKey } from '../src/engine/hex';
import type { GameState } from '../src/engine/types';
import type { World } from '../src/engine/world';
import type { UI } from '../src/ui/core';
import { endDay, frontRuns, frontTurn, ghostOn, paceLine, paceVs1940, renderFront1940 } from '../src/ui/ghost-1940';

const mem = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };

const base = SCENARIOS.find((s) => s.id === 'sedan-1940')!.make();
// A fixed 1940 record, so the tests don't depend on the scenario data.
const HISTORY = { taken: { Sedan: 1, Charleville: 2, Montcornet: 2, Stonne: 2, Laon: 3 }, front: { 1: ['10,10', '11,10', '12,10'], 2: ['8,10', '9,10'] } };
const world = { ...base, scenario: { ...base.scenario, history: HISTORY } } as World;

function game(turn: number, takes: Record<string, number> = {}, side: 'german' | 'allied' = 'german'): GameState {
  const g = newGame(world, 1940, { side: side === 'german' ? 'allied' : 'german', difficulty: 'normal' }, { german: 'gq1', allied: 'aq1' });
  for (const p of world.scenario.places) {
    if (!takes[p.name]) continue;
    g.log.push({ turn: takes[p.name], side: 'german', text: `Germany captures ${p.name}.` });
    g.owners[hexKey(p.hex!)] = 'german';
  }
  g.turn = turn;
  return g;
}

describe('the 1940 front while you play', () => {
  it("draws this turn's line as dots with the turn's last day, never dashes", () => {
    const g = game(1);
    expect(frontTurn(world, g)).toBe(1);
    expect(frontRuns(world, 1)).toHaveLength(1);
    const svg = renderFront1940({ world, game: g } as unknown as UI);
    expect(svg).toContain('class="front-1940"');
    expect(svg).toMatch(/stroke-dasharray:0 [\d.]+/); // dots: zero-length dashes with round caps
    expect(svg).toContain(`1940 · ${endDay(world, 1)}`);
    expect(endDay(world, 1)).toBe('14 May'); // the turn of 12-14 May
    expect(frontTurn(world, game(4))).toBe(2); // no line for turns 3-4: the last one known
  });

  it('stays off in the guided battles, while picking a plan and once the battle is over', () => {
    const ui = { world, game: game(1), overlay: null } as unknown as UI;
    expect(ghostOn(ui)).toBe(true);
    expect(ghostOn({ ...ui, overlay: 'plan' } as UI)).toBe(false);
    expect(ghostOn({ ...ui, game: { ...ui.game!, gameOver: true } } as UI)).toBe(false);
    const guided = { ...world, scenario: { ...world.scenario, guided: true } } as World;
    expect(ghostOn({ ...ui, world: guided } as UI)).toBe(false);
  });
});

describe('the pace against 1940', () => {
  it('compares the turns each place fell, here and in 1940', () => {
    expect(paceVs1940(world, game(2), 0)).toBeNull(); // nothing to compare before a turn is played
    expect(paceVs1940(world, game(2), 1)).toBe(-1); // Sedan fell on turn 1 in 1940, not here yet
    expect(paceVs1940(world, game(2, { Sedan: 1 }), 1)).toBe(0);
    expect(paceVs1940(world, game(3, { Sedan: 1, Laon: 2 }), 2)).toBe(-1); // Laon early, but three places due and not taken
    expect(paceVs1940(world, game(3, { Sedan: 1, Charleville: 1, Montcornet: 1, Stonne: 2, Laon: 2 }), 2)).toBe(1); // most a turn early
  });

  it('says it in days, in the viewer\'s words, good or bad for them', () => {
    expect(paceLine(world, game(2))).toEqual({ text: '3 days behind 1940', tone: 'bad' });
    expect(paceLine(world, game(2, { Sedan: 1 }))).toEqual({ text: "On 1940's pace", tone: '' });
    const allied = game(2, {}, 'allied');
    allied.side = 'allied';
    expect(paceLine(world, allied)).toEqual({ text: 'Germany is 3 days behind 1940', tone: 'good' });
  });
});
