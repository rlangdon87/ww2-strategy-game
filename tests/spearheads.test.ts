// Spearheads prototype rules: rings, the three fates of a broken army, cut trails, the day clock.
import { describe, it, expect } from 'vitest';
import { newGame, planMove, doMove, rings, whoNext, digIn, setAir, alliedTurn, safeDist, safeAt, endDay, passDay, total, State } from '../src/spearheads/model';
import { BATTLES } from '../src/spearheads/battles';
import { playOut } from '../src/spearheads/bot';
import { cellAt, coast, dist } from '../src/spearheads/map';

const battle = (id: string) => BATTLES.find((b) => b.id === id)!;
function moveTo(s: State, gid: string, x: number, y: number) {
  const g = s.groups.find((q) => q.id === gid)!;
  const p = planMove(s, g, cellAt(x, y));
  expect(p, `plan ${gid} to ${x},${y}`).not.toBeNull();
  return doMove(s, p!);
}

describe('spearheads rules', () => {
  it('a trail from your ground to the sea traps the armies behind it', () => {
    const s = newGame(battle('ring'), 3);
    expect(rings(s)).toHaveLength(0);
    moveTo(s, 'g', 330, 520);
    moveTo(s, 'g', 205, 500);
    const g = s.groups[0];
    expect(coast[g.cell]).toBe(true);
    const r = rings(s);
    expect(r).toHaveLength(1);
    expect(r[0].armies.map((a) => a.id).sort()).toEqual(['a1', 'bef']);
    expect(total(s).trapped).toBe(8);
  });

  it('trapped armies surrender after two nights; the score counts them', () => {
    const s = newGame(battle('ring'), 3);
    moveTo(s, 'g', 330, 520); moveTo(s, 'g', 205, 500);
    passDay(s, 'de'); passDay(s, 'al'); endDay(s);
    passDay(s, 'de'); passDay(s, 'al'); endDay(s);
    expect(s.over).toBe(true);
    expect(s.score.rings).toBe(8);
  });

  it('a broken army hit again from behind surrenders (+4); from the front it is destroyed (+2)', () => {
    for (const want of ['surrender', 'destroyed'] as const) {
      const s = newGame(battle('finish'), 5);
      const a = s.armies.find((q) => q.id === 'a9')!;
      const g = s.groups.find((q) => q.id === 'g')!, r = s.groups.find((q) => q.id === 'r')!;
      // Break it with Guderian (strength 4 vs 3; the one reserve is too far to join).
      const p = planMove(s, g, a.cell)!;
      expect(p.odds!.you).toBeGreaterThan(p.odds!.them);
      doMove(s, p);
      expect(a.broken).toBe(true);
      expect(g.spent).toBe(true);
      expect(planMove(s, g, a.cell)).toBeNull(); // the breaker is spent
      // Reinhardt finishes it from a cell behind or in front.
      const d = safeDist(s);
      const around = [...Array(9000).keys()].filter((k) => dist(k, a.cell) === 1);
      const from = around.find((k) => (want === 'surrender' ? d[k] < d[a.cell] : d[k] >= d[a.cell]) && planMove(s, r, k));
      expect(from, want).toBeDefined();
      doMove(s, planMove(s, r, from!)!);
      const fin = planMove(s, r, a.cell);
      // Reinhardt may now be spent only if it attacked; it just moved, so it can still finish.
      expect(fin!.finish).toBe(want);
      doMove(s, fin!);
      expect(a.str).toBe(0);
      expect(want === 'surrender' ? s.score.surrendered : s.score.destroyed).toBe(want === 'surrender' ? 4 : 2);
      expect(s.held.has('St-Quentin')).toBe(true); // its city falls only now
    }
  });

  it('a broken army left alone recovers overnight and keeps its city', () => {
    const s = newGame(battle('finish'), 5);
    const a = s.armies.find((q) => q.id === 'a9')!;
    doMove(s, planMove(s, s.groups[0], a.cell)!);
    expect(s.held.has('St-Quentin')).toBe(false);
    passDay(s, 'de'); passDay(s, 'al'); endDay(s);
    expect(a.broken).toBe(false);
    expect(a.str).toBe(2);
  });

  it('air support adds 2 to the next attack only', () => {
    const s = newGame(battle('finish'), 5);
    const a = s.armies.find((q) => q.id === 'a9')!;
    const before = planMove(s, s.groups[0], a.cell)!.odds!.you;
    setAir(s, 'support');
    expect(planMove(s, s.groups[0], a.cell)!.odds!.you).toBe(before + 2);
    doMove(s, planMove(s, s.groups[0], a.cell)!);
    expect(s.air.used).toBe(true);
  });

  it('an Allied army cuts a stretched trail nearby; digging in re-opens it', () => {
    const s = newGame(battle('sedan'), 7);
    const g = s.groups.find((q) => q.id === 'g')!;
    // Drive deep west past the Sedan army, leaving a stretched trail beside it.
    moveTo(s, 'g', 640, 610);
    expect(safeAt(g, g.trail.length - 1)).toBe(false);
    let cut = false;
    for (let i = 0; i < 6 && !cut; i++) { s.hours.al = 0; alliedTurn(s); cut = g.cut !== null; for (const a of s.armies) a.acted = false; }
    expect(cut).toBe(true);
    expect(planMove(s, g, cellAt(560, 610))?.odds ?? null).toBeNull();
    s.hours.de = 0;
    expect(digIn(s, g)).toBe(true);
    expect(g.cut).toBeNull();
    expect(g.trail.every((_, i) => safeAt(g, i))).toBe(true);
  });

  it('whoever has spent fewer hours moves next', () => {
    const s = newGame(battle('sedan'), 1);
    expect(whoNext(s)).toBe('de');
    s.hours.de = 6; s.hours.al = 2;
    expect(whoNext(s)).toBe('al');
    s.hours.al = 6;
    expect(whoNext(s)).toBe('de'); // tie: you
  });

  it('a robot player can play every battle to the end', () => {
    for (const b of BATTLES) {
      const s = playOut(newGame(b, 11));
      expect(s.over, b.id).toBe(true);
      expect(total(s).all, b.id).toBeGreaterThan(0);
    }
  }, 120000);
});
