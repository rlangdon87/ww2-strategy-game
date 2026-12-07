// The guided first battle's coach (screens lane): the beat data only uses words the runner knows,
// and the runner moves on exactly when a beat's action has happened.
import { describe, expect, it } from 'vitest';
import { GUIDED_ID, SCENARIOS } from '../src/ui/scenarios';
import { newGame, nextPhase } from '../src/engine/game';
import type { UI } from '../src/ui/core';
import { type GuideBeat, SPOT_WORDS, WAIT_WORDS, advanceGuide, beatNow, coachOn, guideBeats, isGuided, startGuide, waitMet } from '../src/ui/guide';

const entry = SCENARIOS.find((s) => s.id === GUIDED_ID);

function makeUi(): UI {
  const world = entry!.make();
  const game = newGame(world, 1940, { side: 'allied', difficulty: 'easy' }, { german: world.scenario.plans!.german[0].id, allied: 'auto' });
  return { world, game, overlay: null, aiReport: null, undo: [], group: new Set(), attackers: new Set(), ghosts: new Map(), selected: null, target: null, targeting: null, panels: true } as unknown as UI;
}

describe.skipIf(!entry)('guided first battle data', () => {
  it('is hidden from the battle picker and marked guided', () => {
    expect(entry!.hidden).toBe(true);
    const ui = makeUi();
    expect(isGuided(ui)).toBe(true);
    expect(guideBeats(ui)!.length).toBeGreaterThan(10);
  });

  it('uses only spot and wait words the runner knows', () => {
    const ui = makeUi();
    for (const b of guideBeats(ui)! as GuideBeat[]) {
      if (b.spot?.ui) expect(SPOT_WORDS, `${b.id} spot`).toContain(b.spot.ui);
      expect(WAIT_WORDS, `${b.id} wait`).toContain(b.wait.split(':')[0]);
      expect(b.say.length, `${b.id} says something`).toBeGreaterThan(3);
      // Show-only beats need a button to move on (spec rule 1).
      if (b.wait === 'next') expect(b.btn, `${b.id} button`).toBeTruthy();
      // Units and hexes the beats point at exist.
      if (b.spot?.unit) expect(ui.game!.units.some((u) => u.id === b.spot!.unit), `${b.id} unit`).toBe(true);
    }
  });
});

describe.skipIf(!entry)('the coach runner', () => {
  it('stays off until started, then waits on each beat', () => {
    const ui = makeUi();
    expect(coachOn(ui)).toBe(false);
    startGuide(ui);
    expect(coachOn(ui)).toBe(true);
    expect(beatNow(ui)!.wait).toBe('next');
    advanceGuide(ui);
    expect(ui.guide!.i).toBe(0); // nothing pressed yet
    ui.guide!.flags.next = true;
    advanceGuide(ui);
    expect(ui.guide!.i).toBe(1);
    expect(ui.guide!.flags.next).toBeUndefined(); // flags are per beat
  });

  it('knows when an action has happened', () => {
    const ui = makeUi();
    startGuide(ui);
    const g = ui.game!;
    const b = (wait: string): GuideBeat => ({ id: 't', say: 'test', wait });
    expect(waitMet(ui, b('phase:move'))).toBe(false);
    while (g.phase !== 'move') nextPhase(ui.world!, g);
    expect(waitMet(ui, b('phase:move'))).toBe(true);
    expect(waitMet(ui, b('select:g-t-gd'))).toBe(false);
    ui.selected = 'g-t-gd';
    expect(waitMet(ui, b('select:g-t-gd'))).toBe(true);
    ui.target = 'a-t-55di';
    ui.attackers = new Set(['g-t-1pz']);
    expect(waitMet(ui, b('untick:g-t-gd'))).toBe(true);
    expect(waitMet(ui, b('tick:g-t-gd'))).toBe(false);
    ui.attackers.add('g-t-gd');
    expect(waitMet(ui, b('tick:g-t-gd'))).toBe(true);
    expect(waitMet(ui, b('gameover'))).toBe(false);
  });

  it('readies the screen for the next beat: Orders open for an order, the unit selected for Hold', () => {
    const ui = makeUi();
    startGuide(ui);
    const beats = guideBeats(ui)!;
    const orderAt = beats.findIndex((x) => x.spot?.ui === 'order');
    ui.guide!.i = orderAt;
    ui.dock = null;
    advanceGuide(ui);
    expect(ui.dock).toBe('orders');
    const holdAt = beats.findIndex((x) => x.spot?.ui === 'hold');
    ui.guide!.i = holdAt;
    advanceGuide(ui);
    expect(ui.selected).toBe(beats[holdAt].spot!.unit);
  });

  it('switches off for good when the player leaves the guide', () => {
    const ui = makeUi();
    startGuide(ui);
    ui.guide!.off = true;
    expect(coachOn(ui)).toBe(false);
    expect(beatNow(ui)).toBeNull();
    expect(isGuided(ui)).toBe(true); // the trims stay on for the rest of the battle
  });
});
