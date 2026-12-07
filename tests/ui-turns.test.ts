// Restart this turn / go back to an earlier turn (fan features, batch 1).
import { beforeEach, describe, expect, it } from 'vitest';
import { SCENARIOS } from '../src/ui/scenarios';
import { newGame, nextPhase } from '../src/engine/game';
import type { UI } from '../src/ui/core';
import { TURNS_KEY, canRestart, clearTurns, goBackTo, loadTurns, noteTurnStart, pinTurnStart, restartsAfterRecon, retries, turnsBack } from '../src/ui/turns';

const mem = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k),
};

const world = SCENARIOS.find((s) => s.id === 'sedan-1940')!.make();
function makeUi(): UI {
  const game = newGame(world, 3324921, { side: 'allied', difficulty: 'normal' }, { german: 'gq1', allied: 'aq1' });
  while (!(game.side === 'german' && game.phase === 'command')) nextPhase(world, game); // the computer's Allies may go first
  return { world, game, overlay: null, aiReport: null, undo: [], group: new Set(), attackers: new Set(), ghosts: new Map() } as unknown as UI;
}
// Play on to the start of the human's (German) next turn.
function toNextTurn(ui: UI) {
  const g = ui.game!, t = g.turn;
  while (!(g.turn > t && g.side === 'german' && g.phase === 'command')) nextPhase(world, g);
}

describe('turn snapshots', () => {
  beforeEach(() => { mem.clear(); clearTurns(); });

  it('keeps a copy at the start of each of your turns, once', () => {
    const ui = makeUi();
    expect(ui.game!.side).toBe('german');
    expect(ui.game!.phase).toBe('command');
    noteTurnStart(ui);
    noteTurnStart(ui);
    expect(turnsBack(ui)).toEqual([1]);
    expect(canRestart(ui)).toBe(true);
    nextPhase(world, ui.game!); // into Move: no new copy
    noteTurnStart(ui);
    toNextTurn(ui);
    noteTurnStart(ui);
    expect(turnsBack(ui)).toEqual([1, 2]);
  });

  it('restarting puts the game back and forgets later turns', () => {
    const ui = makeUi();
    noteTurnStart(ui);
    const startUnits = JSON.stringify(ui.game!.units);
    toNextTurn(ui);
    noteTurnStart(ui);
    toNextTurn(ui);
    noteTurnStart(ui);
    expect(turnsBack(ui)).toEqual([1, 2, 3]);
    expect(goBackTo(ui, 1)).toBe(true);
    expect(ui.game!.turn).toBe(1);
    expect(JSON.stringify(ui.game!.units)).toBe(startUnits);
    expect(turnsBack(ui)).toEqual([1]);
    expect(retries()).toBe(1);
  });

  it('never keeps copies in a two-player game or during the plan pick', () => {
    const ui = makeUi();
    ui.overlay = 'plan';
    noteTurnStart(ui);
    expect(turnsBack(ui)).toEqual([]);
    ui.overlay = null;
    delete (ui.game as any).ai;
    noteTurnStart(ui);
    expect(turnsBack(ui)).toEqual([]);
  });

  it('reloads only the copies of the game that was loaded', () => {
    const ui = makeUi();
    noteTurnStart(ui);
    expect(mem.has(TURNS_KEY)).toBe(true);
    loadTurns('sedan-1940', ui.game);
    expect(turnsBack(ui)).toEqual([1]);
    loadTurns('campaign-1940', ui.game);
    expect(turnsBack(ui)).toEqual([]);
  });
});

describe('air reconnaissance and restart (round 12)', () => {
  beforeEach(() => { mem.clear(); clearTurns(); });

  it('after recon, Restart this turn starts from just after it: what it found stays found', () => {
    const ui = makeUi();
    noteTurnStart(ui);
    const foe = ui.game!.units.find((u) => u.side === 'allied' && u.onMap)!;
    expect(restartsAfterRecon(ui)).toBe(false);
    foe.reserveSpotted = true; // what the recon found
    pinTurnStart(ui);
    expect(restartsAfterRecon(ui)).toBe(true);
    ui.game!.units.find((u) => u.id === foe.id)!.reserveSpotted = false;
    expect(goBackTo(ui, ui.game!.turn)).toBe(true);
    expect(ui.game!.units.find((u) => u.id === foe.id)!.reserveSpotted).toBe(true);
  });
});
