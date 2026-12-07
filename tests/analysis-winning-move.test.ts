// The winning-move finder (src/analysis): it finds a change that turns a lost quick battle, the result it claims
// replays exactly, its replays are deterministic, and the hidden-reserve list matches the saved turns.
import { describe, expect, it } from 'vitest';
import mapJson from '../src/data/france-1940-map.json';
import rulesJson from '../src/data/rules.json';
import quickJson from '../src/data/sedan-1940.json';
import { runAiTurn } from '../src/engine/ai';
import { cloneState, newGame } from '../src/engine/game';
import { reservesOf } from '../src/engine/reserves';
import type { MapData, Rules, Scenario, Side } from '../src/engine/types';
import { enemyOf, makeWorld } from '../src/engine/world';
import { type StudyInput, applyMove, candidateMoves, describeMove, findWinningMove, hiddenReserves, runJob } from '../src/analysis/winning-move';
import { studyBattle } from '../src/analysis/study';

const world = () => makeWorld(rulesJson as unknown as Rules, quickJson as unknown as Scenario, mapJson as unknown as MapData);

// A battle as the screens keep it: the computer at Easy stands in for the player, the enemy plays at Normal.
function play(seed: number, side: Side = 'allied'): StudyInput {
  const w = world();
  const s = newGame(w, seed * 7919 + 13, { side: enemyOf(side), difficulty: 'normal' }, { german: 'auto', allied: 'auto' }, { combat: 'known' });
  const turns: StudyInput['turns'] = [];
  while (!s.gameOver) {
    if (s.side === side && s.phase === 'command' && !turns.some((t) => t.turn === s.turn)) turns.push({ turn: s.turn, game: cloneState(s) });
    runAiTurn(w, s, s.side === side ? 'easy' : 'normal');
  }
  return { scenarioId: w.scenario.id, turns, final: s };
}

describe('winning-move finder', () => {
  const w = world();
  const input = play(7);
  const late = { ...input, turns: input.turns.filter((t) => t.turn >= 4) };

  it('offers sensible changes for a turn start, each one makeable', () => {
    const snap = input.turns.find((t) => t.turn === 4)!;
    const moves = candidateMoves(w, snap.game, 'allied', input.final, 8);
    expect(moves.length).toBeGreaterThan(2);
    for (const m of moves) {
      const d = describeMove(w, input, m);
      expect(d.text).toMatch(/^Turn 4 \(/);
      expect(d.short.length).toBeLessThan(40);
      if (m.kind !== 'card') expect(applyMove(w, cloneState(snap.game), m).ok, d.text).toBe(true);
    }
  });

  it('replays are deterministic', () => {
    const job = { id: 'x', turn: 5, horizon: 'end' as const };
    const a = runJob(w, input, job), b = runJob(w, input, job);
    expect(a.ok).toBe(true);
    expect(a.outcome).toEqual(b.outcome);
    expect(a.steps!.map((s) => s.units)).toEqual(b.steps!.map((s) => s.units));
  });

  it('finds the change that turns a lost battle, and what it claims replays true', () => {
    const r = findWinningMove(w, late, { plans: false, variants: 1 });
    expect(r.actual.rank).toBeLessThan(3);
    expect(['win', 'better']).toContain(r.verdict);
    expect(r.move?.turn).toBeGreaterThanOrEqual(4);
    expect(r.with!.result.rank).toBeGreaterThan(r.without!.result.rank);
    expect(r.with!.result.rank).toBeGreaterThan(r.actual.rank);
    // The claim, replayed from scratch.
    const again = runJob(w, late, { id: 'again', turn: r.move!.turn, move: r.move, horizon: 'end' });
    expect(again.outcome).toEqual(r.with!.result);
    expect(r.with!.steps.length).toBeGreaterThan(0);
    expect(r.why).toMatch(/^With it, /);
    expect(r.text).toMatch(/^Turn \d/);
  }, 120000);

  it('lists the enemy reserves the player faced, turn by turn', () => {
    const seen = hiddenReserves(w, input);
    for (const snap of input.turns) {
      const real = reservesOf(snap.game, 'german').map((u) => u.id).sort();
      expect(seen.filter((x) => x.turn === snap.turn).map((x) => x.unitId).sort()).toEqual(real);
    }
  });

  it('runs on this thread when there are no workers, with the same answer', async () => {
    const tiny = { ...input, turns: input.turns.filter((t) => t.turn === 5) };
    let ticks = 0;
    const a = await studyBattle(tiny, { workers: 0, world: w, options: { plans: false, variants: 0, perTurn: 2 }, onProgress: () => { ticks++; } });
    const b = findWinningMove(w, tiny, { plans: false, variants: 0, perTurn: 2 });
    expect(ticks).toBe(a.studied.tries);
    expect({ ...a, studied: 0 }).toEqual({ ...b, studied: 0 });
  }, 60000);
});
