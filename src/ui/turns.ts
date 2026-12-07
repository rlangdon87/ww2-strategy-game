// Restart this turn, or go back to the start of an earlier one (games against the computer only).
// The screen keeps a copy of the game at the start of each of your turns, in its own save slot,
// so the main save stays small. Going back keeps the dice as they were: the same moves in the
// same order give the same rolls, so a new plan is what changes the result (no fishing for luck).
import { cloneState } from '../engine/game';
import type { GameState } from '../engine/types';
import type { AiReport } from '../engine/ai';
import { enemyOf } from '../engine/world';
import type { UI } from './core';
import { quietFrame } from './sfx';

export interface TurnSnap { turn: number; game: GameState; aiReport: AiReport | null; after?: 'recon' }
interface TurnStore { scenarioId: string; snaps: TurnSnap[]; retries: number }

export const TURNS_KEY = 'ww2-turns-v1';
const MAX_SNAPS = 14; // more than the longest battle has turns

let store: TurnStore | null = null;

function write() {
  try {
    if (store) localStorage.setItem(TURNS_KEY, JSON.stringify(store));
    else localStorage.removeItem(TURNS_KEY);
  } catch { /* blocked or full: going back just isn't offered */ }
}

// A fresh game (or an imported save) starts with no earlier turns to go back to.
export function clearTurns() { store = null; write(); }

// On start-up: keep the saved turns only if they belong to the game that was loaded.
export function loadTurns(scenarioId: string | null, game: GameState | null) {
  store = null;
  if (!scenarioId || !game) return;
  try {
    const s = JSON.parse(localStorage.getItem(TURNS_KEY) ?? 'null') as TurnStore | null;
    if (s && s.scenarioId === scenarioId && Array.isArray(s.snaps) && s.snaps.every((x) => x && typeof x.turn === 'number' && x.turn <= game.turn && x.game?.units)) {
      store = { scenarioId, snaps: s.snaps, retries: Number(s.retries) || 0 };
    }
  } catch { /* unreadable: start without */ }
}

const isMyTurnStart = (ui: UI, g: GameState) =>
  !!g.ai && g.side === enemyOf(g.ai.side) && g.phase === 'command' && !g.gameOver && ui.overlay !== 'plan';

// Called on every save: the first save of each of your turns keeps a copy of how it began.
export function noteTurnStart(ui: UI) {
  const g = ui.game, w = ui.world;
  if (!g || !w || !isMyTurnStart(ui, g)) return;
  if (!store || store.scenarioId !== w.scenario.id) store = { scenarioId: w.scenario.id, snaps: [], retries: 0 };
  if (store.snaps.some((s) => s.turn === g.turn)) return;
  store.snaps.push({ turn: g.turn, game: cloneState(g), aiReport: ui.aiReport ? JSON.parse(JSON.stringify(ui.aiReport)) : null });
  store.snaps = store.snaps.slice(-MAX_SNAPS);
  write();
}

// Air reconnaissance can't be taken back: Restart this turn now starts from just after it, so the point stays
// spent and what it found stays found (round 12 bug: Restart refunded it and hid the reserve again).
export function pinTurnStart(ui: UI) {
  const g = ui.game, s = g ? store?.snaps.find((x) => x.turn === g.turn) : undefined;
  if (!g || !s) return;
  s.game = cloneState(g);
  s.after = 'recon';
  write();
}
export const restartsAfterRecon = (ui: UI) => !!store?.snaps.find((x) => x.turn === ui.game?.turn)?.after;

// The turns you can go back to, oldest first.
// The copies of the starts of your turns, oldest first (the move that would have won replays the battle from them).
export const turnSnaps = (): TurnSnap[] => store?.snaps ?? [];

export function turnsBack(ui: UI): number[] {
  const g = ui.game;
  if (!g?.ai || !store || store.scenarioId !== ui.world?.scenario.id) return [];
  return store.snaps.map((s) => s.turn).filter((t) => t <= g.turn);
}

// Restart is offered during your own turn, once the game has a copy of how it began.
export function canRestart(ui: UI): boolean {
  const g = ui.game;
  return !!g?.ai && !g.gameOver && g.side !== g.ai.side && turnsBack(ui).includes(g.turn);
}
export const retries = () => store?.retries ?? 0;

// Puts the game back to how the given turn began. Later turns are forgotten.
export function goBackTo(ui: UI, turn: number): boolean {
  const s = store?.snaps.find((x) => x.turn === turn);
  if (!s || !store) return false;
  store.snaps = store.snaps.filter((x) => x.turn <= turn);
  store.retries++;
  write();
  ui.game = cloneState(s.game);
  ui.aiReport = s.aiReport ? JSON.parse(JSON.stringify(s.aiReport)) : null;
  ui.undo = [];
  ui.undoWhat = [];
  ui.selected = null;
  ui.group.clear();
  ui.target = null;
  ui.attackers.clear();
  ui.lastOutcome = null;
  ui.targeting = null;
  ui.arrowMode = null;
  ui.hold = null;
  ui.ghosts.clear();
  ui.reviewing = false;
  ui.overlay = null;
  ui.endCheck = false;
  ui.confirmSkip = false;
  ui.confirmBack = null;
  ui.dock = 'orders';
  ui.toast = null;
  quietFrame(); // the map jumps back: no bells or alarms for that
  return true;
}
