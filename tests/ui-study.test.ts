// Round 11.15: "the move that would have won" on the end screen, and its replay on the map (study.ts).
import { beforeEach, describe, expect, it } from 'vitest';
import { SCENARIOS } from '../src/ui/scenarios';
import { cloneState, newGame } from '../src/engine/game';
import { hexKey } from '../src/engine/hex';
import type { GameState } from '../src/engine/types';
import type { World } from '../src/engine/world';
import type { LineStep, WinningMove } from '../src/analysis/winning-move';
import { SAVE_KEY, type UI, save } from '../src/ui/core';
import { TURNS_KEY, loadTurns } from '../src/ui/turns';
import { STUDY_KEY, canStudy, endStudy, gameKey, renderStudyBar, renderStudyCard, renderStudyLayer, showStudy, studyLine, studyOf, studyStep } from '../src/ui/study';

const mem = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };

const entry = (id: string) => SCENARIOS.find((s) => s.id === id)!;
const world: World = entry('sedan-1940').make();
const sedan = world.scenario.places.find((p) => p.name === 'Sedan')!;

function setup(w: World = world) {
  mem.clear();
  const start = newGame(w, 7, { side: 'allied', difficulty: 'normal' });
  const final = cloneState(start);
  final.turn = w.scenario.turns; final.gameOver = true;
  final.log.push({ turn: 5, side: 'german', text: 'The battle is over.' });
  mem.set(TURNS_KEY, JSON.stringify({ scenarioId: w.scenario.id, snaps: [{ turn: 1, game: start, aiReport: null }], retries: 0 }));
  loadTurns(w.scenario.id, final);
  const ui = { world: w, game: final, study: null, studyView: null, reviewing: false, overlay: null, undo: [] } as unknown as UI;
  return { ui, start, final };
}

// A made-up result: on turn 1 the change moves one German unit; with it Germany ends up holding Sedan.
function result(start: GameState): WinningMove {
  const ger = start.units.find((u) => u.side === 'german' && u.onMap)!;
  const at = (moved: boolean): LineStep['units'] => start.units.filter((u) => u.onMap).map((u) => ({ id: u.id, hex: u.id === ger.id && moved ? sedan.hex! : u.hex, steps: u.steps }));
  const step = (moved: boolean, owner: 'german' | 'allied'): LineStep => ({
    turn: 1, side: 'german', moves: moved ? [{ unitId: ger.id, from: ger.hex, to: sedan.hex! }] : [], attacks: [],
    log: moved ? [`Germany captures Sedan.`, 'Why: Defender disrupted by air attack (+1), Combined arms (+1).'] : [], units: at(moved), owners: { Sedan: owner }, score: moved ? 4 : 0,
  });
  return {
    verdict: 'win', side: 'german',
    move: { kind: 'move', turn: 1, side: 'german', unitIds: [ger.id], hex: sedan.hex! },
    text: `Turn 1 (12 May): ${ger.name} takes Sedan first thing.`, short: 'Take Sedan on turn 1', why: 'With it, Germany holds Sedan.',
    actual: { score: -1, grade: 'Allied victory', rank: 1 },
    with: { from: 1, start: step(false, 'allied'), steps: [step(true, 'german')], result: { score: 10, grade: 'German victory', rank: 3 } },
    without: { from: 1, start: step(false, 'allied'), steps: [step(false, 'allied')], result: { score: -1, grade: 'Allied victory', rank: 1 } },
    places: [{ name: 'Sedan', hex: sedan.hex!, with: 'german', without: 'allied' }],
    steps: { with: { german: 0, allied: 1 }, without: { german: 1, allied: 0 } }, reserves: [], turning: 1, robust: true, studied: { turns: [1], tries: 3, ms: 10 },
  };
}

describe('the move that would have won: the end screen', () => {
  beforeEach(() => mem.clear());

  it('studies finished games against the computer, with the turns kept, not guided battles', () => {
    const { ui } = setup();
    expect(canStudy(ui)).toBe(true);
    expect(canStudy({ ...ui, game: { ...ui.game!, gameOver: false } } as UI)).toBe(false);
    expect(canStudy({ ...ui, game: { ...ui.game!, ai: undefined } } as UI)).toBe(false);
    expect(canStudy({ ...ui, world: { ...world, scenario: { ...world.scenario, guided: true } } } as UI)).toBe(false);
  });

  it('shows progress while it runs, then the change with a Show me button; a saved answer is read back', () => {
    const { ui, start, final } = setup();
    ui.study = { key: gameKey(world, final), status: 'running', done: 6, estimate: 20 };
    expect(renderStudyCard(ui)).toMatch(/role="progressbar" aria-valuenow="30"/);
    expect(renderStudyCard(ui)).toContain('6 of about 20 replays');
    mem.set(STUDY_KEY, JSON.stringify({ key: gameKey(world, final), result: result(start) }));
    ui.study = null;
    const html = renderStudyCard(ui);
    expect(studyOf(ui)?.status).toBe('done');
    expect(html).toContain('The move that would have won');
    expect(html).toContain('Take Sedan on turn 1');
    expect(html).not.toContain('Turn 1 (12 May):'); // the headline already gives the turn
    expect(html).toContain('data-action="study-show"');
    // Robust false: "could have"; nothing found: says so, no button.
    ui.study!.result = { ...result(start), robust: false };
    expect(renderStudyCard(ui)).toContain('The move that could have won');
    ui.study!.result = { ...result(start), verdict: 'none', move: undefined };
    expect(renderStudyCard(ui)).toContain('No single change would have turned this battle');
    expect(renderStudyCard(ui)).toContain('slipped away on turn 1');
    expect(renderStudyCard(ui)).not.toContain('study-show');
  });

  it('waits for a press in the campaign (it takes minutes there)', () => {
    const france = entry('france-1940').make();
    const { ui } = setup(france);
    expect(renderStudyCard(ui)).toContain('data-action="study-start"');
  });
});

describe('the move that would have won: the replay on the map', () => {
  it('plays the line with the change, then as it went, and gives the real game back', () => {
    const { ui, start, final } = setup();
    ui.study = { key: gameKey(world, final), status: 'done', done: 3, estimate: 3, result: result(start) };
    showStudy(ui);
    expect(ui.studyView).toBeTruthy();
    expect(ui.game).not.toBe(final);
    expect(renderStudyLayer(ui)).toContain('class="study-change"'); // the change, at its turn
    expect(renderStudyBar(ui)).toContain('takes Sedan first thing');
    const ger = result(start).move!.unitIds![0];
    studyStep(ui, 1);
    expect(ui.game!.units.find((u) => u.id === ger)!.hex).toEqual(sedan.hex);
    expect(ui.game!.owners[hexKey(sedan.hex!)]).toBe('german');
    const bar = renderStudyBar(ui);
    expect(bar).toContain('Played on: <b>German victory (+10)</b> instead of Allied victory (−1)');
    expect(bar).toContain('Germany captures Sedan.');
    expect(bar).not.toContain('Why:'); // the combat detail stays out of the caption
    expect(bar).toContain('data-action="study-done"');
    expect(renderStudyLayer(ui)).toMatch(/class="study-place"[^>]*>.*held by Germany/);
    studyLine(ui);
    expect(ui.studyView!.line).toBe('without');
    expect(ui.game!.owners[hexKey(sedan.hex!)]).toBe('allied');
    expect(renderStudyLayer(ui)).toContain('held by the Allies');
    // A save during the replay would store the view: it is skipped.
    mem.delete(SAVE_KEY);
    save(ui);
    expect(mem.has(SAVE_KEY)).toBe(false);
    endStudy(ui);
    expect(ui.game).toBe(final);
    expect(ui.studyView).toBeNull();
    expect(ui.reviewing).toBe(false);
  });
});
