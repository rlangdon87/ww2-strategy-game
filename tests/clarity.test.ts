// The clarity layer's shared checks (round 10.5): UI-side helpers that only read the game.
import { describe, expect, it } from 'vitest';
import { SCENARIOS } from '../src/ui/scenarios';
import { newGame, nextPhase } from '../src/engine/game';
import { neighbors, sameHex } from '../src/engine/hex';
import type { GameState, Unit } from '../src/engine/types';
import { exposureOf, exposedUnits, rollCall, stuckReason, glossify, buildSince, snapSince, threatsTo } from '../src/ui/clarity';
import { unitAt } from '../src/engine/world';

const world = SCENARIOS.find((s) => s.id === 'sedan-1940')!.make();
const sedan = world.scenario.places.find((p) => p.name === 'Sedan')!.hex!;
const unit = (s: GameState, id: string): Unit => s.units.find((u) => u.id === id)!;

// XIX Panzer alone in Sedan with French units on four sides (the round 10 newcomer's turn 1).
function aloneInSedan(): GameState {
  const s = newGame(world, 3324921, { side: 'allied', difficulty: 'normal' });
  while (s.side !== 'german') nextPhase(world, s);
  nextPhase(world, s); // German move
  const xix = unit(s, 'g-xix');
  const blocker = unitAt(s, sedan);
  if (blocker) blocker.hex = [0, 0];
  xix.hex = [...sedan] as [number, number];
  const free = neighbors(sedan, world.cols, world.rows).filter((n) => !unitAt(s, n));
  const french = s.units.filter((u) => u.side === 'allied' && u.onMap && world.rules.unitTypes[u.type].attackPerStep > 0 && !world.rules.unitTypes[u.type].hq).slice(0, 4);
  french.forEach((f, i) => { f.hex = [...free[i]] as [number, number]; });
  // Other German units well away from Sedan.
  for (const g of s.units) if (g.side === 'german' && g.id !== 'g-xix') g.hex = [g.hex[0] + 30 > world.cols - 1 ? 1 : g.hex[0] + 30, 1];
  return s;
}

describe('shared exposed-unit check', () => {
  it('flags a unit alone with enemies that can reach it next turn', () => {
    const s = aloneInSedan();
    const ex = exposureOf(world, s, unit(s, 'g-xix'));
    expect(ex).not.toBeNull();
    expect(ex!.threats.length).toBeGreaterThanOrEqual(2);
    expect(exposedUnits(world, s, 'german').some((x) => x.unit.id === 'g-xix')).toBe(true);
  });
  it('does not flag it once a friend stands beside it', () => {
    const s = aloneInSedan();
    const friend = unit(s, 'g-vi');
    const spot = neighbors(sedan, world.cols, world.rows).find((n) => !unitAt(s, n))!;
    friend.hex = [...spot] as [number, number];
    expect(exposureOf(world, s, unit(s, 'g-xix'))).toBeNull();
  });
  it('only counts enemies the side can see', () => {
    const s = aloneInSedan();
    expect(threatsTo(world, s, sedan, 'german', new Set()).length).toBe(0);
  });
});

describe('roll call', () => {
  it('lists units still to act, and Hold counts a unit as done', () => {
    const s = aloneInSedan();
    const seen = new Set(s.units.map((u) => u.id));
    const rc = rollCall(world, s, 'german', seen, null);
    expect(rc.operations[0].id).toBe('none');
    const xix = rc.toAct.find((e) => e.unit.id === 'g-xix');
    expect(xix?.reason).toMatch(/alone/);
    const held = rollCall(world, s, 'german', seen, { turn: s.turn, side: 'german', at: { 'g-xix': `${sedan[0]},${sedan[1]}` } });
    expect(held.toAct.some((e) => e.unit.id === 'g-xix')).toBe(false);
  });
});

describe('since your last turn', () => {
  it('reports a unit lost while alone, with a pin, a ghost and a lesson', () => {
    const s = aloneInSedan();
    const rows: [string, number, string][] = [['German strength destroyed', 0, 'steps:g']];
    const snap = snapSince(world, s, 'german', rows, 0);
    const xix = unit(s, 'g-xix');
    xix.steps = 0; xix.onMap = false;
    const since = buildSince(world, s, snap, [['German strength destroyed', -3, 'steps:g']], -3, s.log.length, [], (t) => `T${t}`);
    const line = since.lines.find((l) => l.kind === 'destroyed');
    expect(line?.title).toMatch(/XIX Panzer Corps destroyed/);
    expect(line?.cost).toBe(-3);
    expect(line?.n).toBe(1);
    expect(since.ghosts.some((g) => g.destroyed && sameHex(g.hex, sedan))).toBe(true);
    expect(since.quiet).toBe(false);
  });
  it('reports an air strike that only disrupted, and an enemy attack that was beaten off', () => {
    const s = aloneInSedan();
    const rows: [string, number, string][] = [['Allied strength destroyed', 0, 'steps:a']];
    const snap = snapSince(world, s, 'german', rows, 0);
    const xix = unit(s, 'g-xix');
    const logFrom = s.log.length;
    s.effects.push({ kind: 'disrupt', owner: 'allied', name: 'Air strike', unitId: 'g-xix' });
    s.log.push({ turn: s.turn, side: 'allied', text: `Order: Air strike on ${xix.name}: disrupted.` } as GameState['log'][number]);
    s.log.push({ turn: s.turn, side: 'allied', text: 'Sedan holds: 3e DCR is thrown back and loses a step. Roll: 2, bad.' } as GameState['log'][number]);
    const since = buildSince(world, s, snap, [['Allied strength destroyed', 1, 'steps:a']], 1, logFrom, [], (t) => `T${t}`);
    const air = since.lines.find((l) => l.kind === 'disrupted');
    expect(air?.title).toBe(`Air strike on ${xix.name}`);
    expect(air?.text).toBe('half strength today');
    expect(air?.tone).toBe('bad');
    const held = since.lines.find((l) => l.kind === 'held');
    expect(held?.title).toMatch(/on Sedan$/);
    expect(held?.text).toBe('beaten off');
    expect(held?.cost).toBe(1); // the enemy's lost strength, carried here
    expect(since.lines.some((l) => /lost strength/.test(l.title))).toBe(false);
  });
});

describe('words', () => {
  it('wraps war words once, outside tags', () => {
    const out = glossify('Exploit lets tanks move. <b title="Exploit">Exploit</b> again.');
    expect(out.match(/abbr/g)?.length).toBe(2);
    expect(out).toContain('<b title="Exploit">');
  });
  it('says why nothing can attack', () => {
    const s = newGame(world, 7, { side: 'allied', difficulty: 'normal' });
    while (s.side !== 'german') nextPhase(world, s);
    expect(typeof stuckReason(world, s, 'german', new Set())).toBe('string');
  });
});
