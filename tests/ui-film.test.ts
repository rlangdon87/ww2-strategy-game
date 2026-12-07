// Round 11.16 (commander play groundwork): the enemy-turn film. What you saw of the computer's turn plays on the map,
// sector by sector, in 20 seconds or less; quiet moves play together with no camera move.
import { describe, expect, it } from 'vitest';
import { SCENARIOS } from '../src/ui/scenarios';
import { newGame } from '../src/engine/game';
import { type Hex, distance, hexKey } from '../src/engine/hex';
import type { GameState, Unit } from '../src/engine/types';
import type { World } from '../src/engine/world';
import { type Report, type UI, geo } from '../src/ui/core';
import { FILM_KEY, FILM_MAX, buildFilm, filmPref, filmWrap, renderFilmGone, renderFilmLayer, setFilmPref } from '../src/ui/film';
import { buildReplay } from '../src/ui/clarity';

const mem = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };

const world = SCENARIOS.find((s) => s.id === 'sedan-1940')!.make() as World;
const g = geo(world);

// You play Germany; the computer plays the Allies.
function setup() {
  const game = newGame(world, 1940, { side: 'allied', difficulty: 'normal' }, { german: 'gq1', allied: 'aq1' }) as GameState;
  const mine = game.units.filter((u) => u.onMap && u.side === 'german' && !world.rules.unitTypes[u.type].hq);
  const foes = game.units.filter((u) => u.onMap && u.side === 'allied' && !world.rules.unitTypes[u.type].hq);
  const snap = { side: 'german', turn: 1, total: 0, rows: [], owners: { ...game.owners },
    units: mine.map((u) => ({ id: u.id, name: u.name, type: u.type, hex: [...u.hex] as Hex, steps: u.steps, alone: false, inSupply: true })) };
  const rep = { moves: [], attacks: [], logFrom: game.log.length, snap } as unknown as Report;
  return { game, mine, foes, rep };
}
const step = (h: Hex, dc: number, dr = 0): Hex => [h[0] + dc, h[1] + dr];
function move(rep: Report, u: Unit, to: Hex, at: number) {
  rep.moves.push({ unitId: u.id, from: [...u.hex] as Hex, to, at });
  u.hex = to;
}

describe('the enemy-turn film', () => {
  it('slides each seen move from where the unit stood, and flashes the attack on your unit', () => {
    const { game, mine, foes, rep } = setup();
    const target = mine[0], attacker = foes[0];
    const from = [...attacker.hex] as Hex, to = step(target.hex, 1);
    move(rep, attacker, to, -0.5); // as the screen notes it: moved before log line 0 was written
    game.log.push({ turn: 1, side: 'allied', text: `${attacker.name} attacks ${target.name}. It is destroyed.` });
    rep.attacks.push({ defender: target.id, attackers: [attacker.id], style: 'hasty', inFocus: false, rushed: false });
    const at = [...target.hex] as Hex;
    target.onMap = false;
    const f = buildFilm(world, game, rep, 'german', new Set([attacker.id]))!;
    expect(f).toBeTruthy();
    expect(f.total).toBeLessThanOrEqual(FILM_MAX);
    const seg = f.segs[attacker.id];
    expect(seg).toHaveLength(1);
    const [x1, y1] = g.center(from), [x2, y2] = g.center(to);
    expect(seg[0].dx).toBeCloseTo(x1 - x2);
    expect(seg[0].dy).toBeCloseTo(y1 - y2);
    const atk = f.marks.find((m) => m.kind === 'atk')!;
    expect(hexKey(atk.hex)).toBe(hexKey(at));
    expect(atk.start).toBeGreaterThanOrEqual(seg[0].start + seg[0].dur); // the attack waits for the attacker to arrive
    expect(f.gone.map((x) => x.id)).toEqual([target.id]);
    const beat = f.beats.find((b) => b.hexes.length)!;
    expect(beat.title).toMatch(/^(At|Near) /);
    expect(beat.text).toContain('destroyed');
  });

  it('shows your unit falling back, and leaves out moves you could not see', () => {
    const { game, mine, foes, rep } = setup();
    const target = mine[0], attacker = foes[0], hidden = foes[1];
    move(rep, attacker, step(target.hex, 1), -0.5);
    move(rep, hidden, step(hidden.hex, 0, 1), -0.5);
    game.log.push({ turn: 1, side: 'allied', text: `${attacker.name} attacks ${target.name}, which falls back.` });
    rep.attacks.push({ defender: target.id, attackers: [attacker.id], style: 'hasty', inFocus: false, rushed: false });
    target.hex = step(target.hex, -1);
    const f = buildFilm(world, game, rep, 'german', new Set([attacker.id]))!;
    expect(f.segs[hidden.id]).toBeUndefined();
    expect(f.segs[target.id]).toHaveLength(1); // your unit slides back after the attack
    expect(f.beats.some((b) => /falls back/.test(b.text))).toBe(true);
  });

  it('plays moves far from any fight together first, without moving the camera', () => {
    const { game, mine, foes, rep } = setup();
    const far = foes.filter((u) => mine.every((m) => distance(m.hex, u.hex) > 5)).slice(0, 2);
    expect(far.length).toBe(2);
    far.forEach((u, i) => move(rep, u, step(u.hex, 0, 1), i + 0.5));
    const f = buildFilm(world, game, rep, 'german', new Set(far.map((u) => u.id)))!;
    expect(f.beats).toHaveLength(1);
    expect(f.beats[0].hexes).toEqual([]);
    expect(f.beats[0].text).toBe('2 enemy units move');
  });

  it('never runs longer than 20 seconds, and nothing to show means no film', () => {
    const { game, foes, rep } = setup();
    expect(buildFilm(world, game, rep, 'german', new Set())).toBeNull();
    let k = 0;
    for (const u of foes) for (let i = 0; i < 4; i++) move(rep, u, step(u.hex, i % 2 ? 1 : -1), k++);
    const f = buildFilm(world, game, rep, 'german', new Set(foes.map((u) => u.id)))!;
    expect(f.total).toBeLessThanOrEqual(FILM_MAX);
    expect(Math.max(...Object.values(f.segs).flat().map((s) => s.start + s.dur))).toBeLessThanOrEqual(FILM_MAX);
  });

  it('nests one sliding group per move, timed from the start of the film', () => {
    const { game, mine, foes, rep } = setup();
    const u = foes[0];
    move(rep, u, step(mine[0].hex, 2), 0.5);
    move(rep, u, step(mine[0].hex, 1), 3.5);
    const f = buildFilm(world, game, rep, 'german', new Set([u.id]))!;
    f.t0 = Date.now() - 1000;
    const ui = { world, game, film: f } as unknown as UI;
    const svg = filmWrap(ui, u.id, '<g class="unit"></g>');
    expect(svg.match(/class="film-mv"/g)).toHaveLength(2);
    expect(svg).toMatch(/animation-delay:-?\d+ms/);
    expect(filmWrap(ui, 'nobody', '<g/>')).toBe('<g/>');
    expect(renderFilmLayer(ui)).toContain('film-layer');
    expect(renderFilmGone(ui, () => '<g/>')).toBe('');
  });

  it("plays in the engine's own order (n), and older reports by their log positions", () => {
    const { game, mine, foes, rep } = setup();
    const [x, y] = foes;
    rep.moves.push({ unitId: x.id, from: [...x.hex] as Hex, to: step(mine[0].hex, 1), at: 0, n: 1 });
    rep.moves.push({ unitId: y.id, from: [...y.hex] as Hex, to: step(mine[0].hex, 0, 1), at: 3, n: 0 });
    x.hex = step(mine[0].hex, 1); y.hex = step(mine[0].hex, 0, 1);
    const seen = new Set([x.id, y.id]);
    const f = buildFilm(world, game, rep, 'german', seen)!;
    expect(f.segs[y.id][0].start).toBeLessThan(f.segs[x.id][0].start); // n: y moved first
    delete rep.moves[1].n; // a report saved before the engine numbered its moves
    const old = buildFilm(world, game, rep, 'german', seen)!;
    expect(old.segs[x.id][0].start).toBeLessThan(old.segs[y.id][0].start); // at: x first
  });

  it("puts a move after the log lines written before it in the step replay (the engine's at)", () => {
    const { game, mine, foes, rep } = setup();
    const u = foes[0];
    game.log.push({ turn: 1, side: 'allied', text: `${mine[0].name} is hit by artillery.` });
    const to = step(mine[0].hex, 2);
    game.log.push({ turn: 1, side: 'allied', text: `${mine[0].name} holds.` });
    const steps = (m: Report['moves'][number]) => buildReplay(world, game, 'german', rep.logFrom, [m], new Set([u.id]), rep.snap)
      .map((s) => (s.from ? 'move' : 'log'));
    expect(steps({ unitId: u.id, from: [...u.hex] as Hex, to, at: 1, n: 0 })).toEqual(['log', 'move', 'log']); // after line 0, before line 1
    expect(steps({ unitId: u.id, from: [...u.hex] as Hex, to, at: -0.5 })).toEqual(['move', 'log', 'log']); // older saves
  });

  it('is on unless turned off in the Menu', () => {
    mem.delete(FILM_KEY);
    expect(filmPref()).toBe(true);
    setFilmPref(false);
    expect(filmPref()).toBe(false);
    setFilmPref(true);
    expect(filmPref()).toBe(true);
  });
});
