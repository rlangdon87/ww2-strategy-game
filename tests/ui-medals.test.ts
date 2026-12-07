// Medals and challenges (fan features, batch 2).
import { beforeEach, describe, expect, it } from 'vitest';
import { SCENARIOS } from '../src/ui/scenarios';
import { newGame } from '../src/engine/game';
import { hexKey } from '../src/engine/hex';
import type { GameState, Side } from '../src/engine/types';
import { MEDALS_KEY, judge, loadMedals, medalCount, medalsFor, renderMedalsEnd } from '../src/ui/medals';
import type { UI } from '../src/ui/core';

const mem = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k),
};

const quick = SCENARIOS.find((s) => s.id === 'sedan-1940')!;
const world = quick.make();

// A finished battle: `takes` are the turns Germany took each place; `me` is the human's side.
function finished(takes: Record<string, number>, me: Side = 'german', opts: { seed?: number; diff?: 'easy' | 'normal' | 'hard'; ai?: boolean } = {}): GameState {
  const ai = opts.ai === false ? undefined : { side: (me === 'german' ? 'allied' : 'german') as Side, difficulty: opts.diff ?? 'normal' };
  const g = newGame(world, opts.seed ?? 7, ai, { german: 'gq1', allied: 'aq1' });
  for (const p of world.scenario.places) {
    const t = takes[p.name];
    if (!t) continue;
    g.log.push({ turn: t, side: 'german', text: `Germany captures ${p.name}.` });
    g.owners[hexKey(p.hex!)] = 'german';
  }
  g.turn = 5;
  g.gameOver = true;
  return g;
}
const ids = (r: ReturnType<typeof judge>) => r!.earned.map((m) => m.id).sort();

describe('medals', () => {
  beforeEach(() => mem.clear());

  it('every battle has general medals for both sides, plus its own challenges with dated conditions', () => {
    const list = medalsFor(world);
    expect(list.filter((m) => !m.scenario && m.side === 'german').map((m) => m.id)).toContain('win-german');
    expect(list.filter((m) => m.scenario === 'sedan-1940').length).toBeGreaterThanOrEqual(6);
    expect(list.find((m) => m.id === 'q-race')!.text).toBe(`Take Montcornet by ${world.scenario.dates![1]}.`);
    expect(new Set(list.map((m) => m.id)).size).toBe(list.length);
  });

  it('a decisive German win with Sedan on turn 1 earns the right medals, new the first time only', () => {
    // Round 11c moved the quick battle's decisive mark from +10 to +12, so the fixture also takes Stonne.
    const r = judge(world, finished({ Sedan: 1, Charleville: 1, Stonne: 3, Montcornet: 2, Laon: 3 }))!;
    expect(ids(r)).toEqual(['decisive-german', 'nob-german', 'q-meuse', 'q-race', 'win-german']);
    expect(r.fresh.size).toBe(5);
    expect(Object.keys(loadMedals()).length).toBe(5);
    expect(r.open.map((m) => m.id)).toContain('q-reims');
    // The same medals in a later battle are kept, but not new.
    const again = judge(world, finished({ Sedan: 1, Charleville: 1, Stonne: 3, Montcornet: 2, Laon: 3 }, 'german', { seed: 8 }))!;
    expect(again.fresh.size).toBe(0);
    expect(again.earned.length).toBe(5);
  });

  it('judges the Allied side by what it held', () => {
    const r = judge(world, finished({ Sedan: 3 }, 'allied'))!;
    expect(ids(r)).toEqual(expect.arrayContaining(['q-stonne', 'q-line', 'q-laon']));
    expect(r.earned.every((m) => m.side === 'allied')).toBe(true);
  });

  it('gives nothing in a two-player game, and says so by drawing nothing', () => {
    const g = finished({ Sedan: 1 }, 'german', { ai: false });
    expect(judge(world, g)).toBeNull();
    expect(renderMedalsEnd({ world, game: g } as unknown as UI)).toBe('');
    expect(mem.has(MEDALS_KEY)).toBe(false);
  });

  it('counts the cabinet across battles, with general medals kept per battle', () => {
    judge(world, finished({ Sedan: 1, Charleville: 1, Stonne: 3, Montcornet: 2, Laon: 3 }, 'german', { seed: 11 }));
    const c = medalCount(SCENARIOS.filter((s) => !s.hidden));
    expect(c.got).toBe(5);
    expect(c.all).toBe(SCENARIOS.filter((s) => !s.hidden).reduce((n, s) => n + medalsFor(s.make()).length, 0));
    expect(Object.keys(loadMedals())).toContain('sedan-1940:win-german');
  });
});
