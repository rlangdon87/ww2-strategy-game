// History's verdict (fan features, batch 2): your battle set against 1940.
import { describe, expect, it } from 'vitest';
import { SCENARIOS } from '../src/ui/scenarios';
import { newGame } from '../src/engine/game';
import { hexKey } from '../src/engine/hex';
import type { GameState } from '../src/engine/types';
import type { World } from '../src/engine/world';
import type { UI } from '../src/ui/core';
import { noteTrail } from '../src/ui/core';
import { costOf, firstTaken, renderVerdict, turnSpan, verdictOf } from '../src/ui/verdict';
import { frontTurn, renderFront1940 } from '../src/ui/ghost-1940';

const mem = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k),
};

const base = SCENARIOS.find((s) => s.id === 'sedan-1940')!.make();
// A fixed 1940 record, so the tests don't depend on the scenario data.
const HISTORY = {
  taken: { Sedan: 1, Charleville: 2, Montcornet: 2, Stonne: 2, Laon: 3 },
  front: { 1: ['10,10', '11,10', '12,10', '30,30', '31,30'], 3: ['5,5', '6,5'] },
};
function worldWith(history: unknown): World {
  const scenario = { ...base.scenario } as typeof base.scenario & { history?: unknown };
  if (history) scenario.history = history; else delete scenario.history;
  return { ...base, scenario } as World;
}
const world = worldWith(HISTORY);

function gameOver(w: World, takes: Record<string, number>, opts: { ai?: boolean; lose?: string[]; turn?: number } = {}): GameState {
  const g = newGame(w, 1940, opts.ai === false ? undefined : { side: 'allied', difficulty: 'normal' }, { german: 'gq1', allied: 'aq1' });
  for (const p of w.scenario.places) {
    const t = takes[p.name];
    if (!t) continue;
    g.log.push({ turn: t, side: 'german', text: `Germany captures ${p.name}.` });
    g.owners[hexKey(p.hex!)] = opts.lose?.includes(p.name) ? 'allied' : 'german';
  }
  g.turn = opts.turn ?? 5;
  g.gameOver = true;
  return g;
}

describe("History's verdict", () => {
  it('reads the turn each place first fell from the log, and drops a first capture undone by the last-move rule', () => {
    const g = gameOver(world, { Sedan: 1, Laon: 5 });
    const laon = world.scenario.places.find((p) => p.name === 'Laon')!;
    g.log.push({ turn: 5, side: 'german', text: 'Laon was taken on the last move of the battle, with no chance for the enemy to answer, so it doesn\'t count.' });
    g.owners[hexKey(laon.hex!)] = 'allied';
    const first = firstTaken(world, g);
    expect(first.get('Sedan')).toBe(1);
    expect(first.has('Laon')).toBe(false);
  });

  it('counts places taken sooner, later, never, and beyond 1940, and leads with the biggest fact', () => {
    // Sedan on time, Montcornet a turn sooner, Laon a turn later, Charleville and Stonne never; Reims held out in 1940.
    const v = verdictOf(world, gameOver(world, { Sedan: 1, Montcornet: 1, Laon: 4, Reims: 4 }))!;
    expect(v.side).toBe('german');
    expect([v.due, v.took, v.sooner, v.later, v.missed]).toEqual([5, 3, 1, 1, 2]);
    expect(v.beyond).toEqual(['Reims']);
    // Pace in turns: +1 (Montcornet) -1 (Laon) -4 -4 (Charleville, Stonne never) +2 (Reims held two turns) = -6.
    expect(v.tone).toBe('bad');
    expect(v.headline).toBe('Behind 1940');
    // Behind, so it leads with the shortfall: the most valuable place that never fell (Stonne, worth 2).
    expect(v.line).toMatch(/^Stonne fell 15–17 May in 1940, but not to you, though you took Montcornet 3 days sooner\.$/);
  });

  it('says "ahead" when Germany beats the 1940 timetable', () => {
    const v = verdictOf(world, gameOver(world, { Sedan: 1, Charleville: 1, Montcornet: 1, Stonne: 2, Laon: 2 }))!;
    expect(v.tone).toBe('good');
    expect(v.headline).toBe('Ahead of 1940');
    expect(v.line).toMatch(/^You took (Charleville|Montcornet|Laon) 3 days sooner than in 1940\.$/);
  });

  it('turns it round for the Allied player, and says "Germany" in a two-player game', () => {
    const g = gameOver(world, { Sedan: 1 });
    g.ai = { side: 'german', difficulty: 'normal' } as GameState['ai'];
    const v = verdictOf(world, g)!;
    expect(v.side).toBe('allied');
    expect(v.tone).toBe('good');
    expect(v.headline).toBe('Better than 1940');
    expect(v.line).toMatch(/^You held Montcornet and Laon, which fell in 1940\.$/);
    const two = verdictOf(world, gameOver(world, { Sedan: 1, Montcornet: 1 }, { ai: false }))!;
    expect(two.you).toBe(false);
    expect(two.line).not.toMatch(/\byou\b/i);
  });

  it('draws a row per place with 1940 and your day, and nothing at all without 1940 data', () => {
    const ui = { world, game: gameOver(world, { Sedan: 1, Montcornet: 1 }, { lose: ['Montcornet'] }), trail: { 1: 1, 2: 3, 3: 4, 4: 5 } } as unknown as UI;
    const html = renderVerdict(ui);
    expect(html).toContain("History's verdict");
    expect((html.match(/class="vd-row"/g) ?? []).length).toBe(5);
    expect(html).toContain('vd-you german lost'); // Montcornet taken, then lost again
    expect(html).toContain('Score, turn by turn');
    const bare = worldWith(null);
    expect(verdictOf(bare, gameOver(bare, { Sedan: 1 }))).toBeNull();
    expect(renderVerdict({ ...ui, world: bare } as UI)).toBe('');
  });

  it('draws the 1940 front of the last turn played, split where the line jumps', () => {
    const g = gameOver(world, {}, { turn: 2 });
    expect(frontTurn(world, g)).toBe(1);
    const svg = renderFront1940({ world, game: g } as unknown as UI);
    expect((svg.match(/(?:d="| )M-?\d/g) ?? []).length).toBe(4); // two stretches, drawn twice (halo and dots)
    expect(frontTurn(world, gameOver(world, {}, { turn: 5 }))).toBe(3);
  });

  it('keeps the score of each turn and forgets turns undone by going back', () => {
    const g = gameOver(world, {});
    g.gameOver = false;
    const ui = { world, game: g } as unknown as UI;
    for (const t of [1, 2, 3]) { g.turn = t; noteTrail(ui); }
    expect(Object.keys(ui.trail!).map(Number)).toEqual([1, 2, 3]);
    g.turn = 2; noteTrail(ui);
    expect(Object.keys(ui.trail!).map(Number)).toEqual([1, 2]);
  });
});

describe('1940 dates as turn spans (history thread, round 11 historian)', () => {
  it('gives the days a turn covers, since history records the turn a place fell, not the day', () => {
    const w = base; // Sedan: 12, 15, 18, 21, 24 May, three days a turn
    expect(turnSpan(w, 1)).toBe('12–14 May');
    expect(turnSpan(w, 2)).toBe('15–17 May');
    expect(turnSpan(w, 5)).toBe('24–26 May'); // the last turn lasts as long as the one before
    const campaign = SCENARIOS.find((s) => s.id === 'france-1940')!.make();
    expect(turnSpan(campaign, 8)).toBe('31 May–2 Jun');
    const guided = SCENARIOS.find((s) => s.id === 'first-battle-1940')?.make();
    if (guided) expect(turnSpan(guided, 1)).toBe('13 May'); // one day a turn: just the day
  });
});

describe('the cost, against 1940 (history thread, PR 67)', () => {
  const camp = SCENARIOS.find((s) => s.id === 'france-1940')!.make();
  it('sets losses, surrenders and the Dunkirk evacuation beside 1940', () => {
    const g = newGame(camp, 1940, { side: 'allied', difficulty: 'normal' }, { german: camp.scenario.plans!.german[0].id, allied: camp.scenario.plans!.allied[0].id });
    g.stepsLost = { german: 9, allied: 31 };
    g.pocketed = { german: 0, allied: 2 };
    g.log.push({ turn: 3, side: 'german', text: 'The Netherlands surrenders. Germany gains 3 points.' });
    g.log.push({ turn: 7, side: 'allied', text: 'Evacuation from Dunkirk: BEF I taken off by sea (3 strength saved).' });
    g.log.push({ turn: 8, side: 'allied', text: 'Evacuation from Dunkirk: BEF II taken off by sea (2 strength saved).' });
    g.evacuatedSteps = 5;
    g.turn = 15; g.gameOver = true;
    const lines = costOf(camp, g);
    const by = (k: string) => lines.find((l) => l.kind === k || l.label === k)!;
    expect(by('losses').you).toBe('Germany lost 9 strength, the Allies 31 (2 units surrendered in pockets).');
    expect(by('losses').then).toMatch(/^Germany lost about 156,000 men/);
    expect(by('Netherlands').you).toBe(`Surrendered ${turnSpan(camp, 3)}.`);
    expect(by('Netherlands').then).toBe(`Surrendered ${turnSpan(camp, 2)}.`);
    expect(by('Belgium').you).toBe('Fought on to the end.');
    expect(by('sea').you).toBe('5 strength taken off, 28 May–2 Jun.');
    expect(by('sea').then).toBe('338,226 men taken off, 25 May–5 Jun.');
    const html = renderVerdict({ world: camp, game: g, trail: {} } as unknown as UI);
    expect(html).toContain('The cost, against 1940');
  });
  it('leaves the cost out without 1940 data', () => {
    const g = gameOver(worldWith(null), { Sedan: 1 });
    expect(costOf(worldWith(null), g)).toEqual([]);
  });
});
