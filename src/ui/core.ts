import { type CombatOutcome, RESULT_TEXT, attackStrength, defenseStrength, eligibleAttackers, previewCombat } from '../engine/combat';
import {
  advanceAfterCombat, attack, availableInitiatives, cloneState, initiativeTargets, moveUnit, newGame, nextPhase,
  controlAt, endPursuit, orderCost, playInitiative, pontoonEdges, reachableHexes, score, scoringFor, stepPoints, upgradeState, visibleEnemies,
} from '../engine/game';
import { type Hex, distance, hexKey, neighbors, sameHex } from '../engine/hex';
import { unitMaxMoves } from '../engine/movement';
import { cutByMove, cutOffReason, depotHexes, supplyPath, suppliedHexes } from '../engine/supply';
import type { CombatResult, Intent, GameState, Initiative, Objective, Place, Side, Unit } from '../engine/types';
import { cardDef, planOf, resolveCard } from '../engine/plans';
import {
  type World, edgeKey, enemyOf, hasEffect, liveUnits, lonLatToHex, placeAt, riverBetween, terrainAt, unbridgedRiver, unitAt,
} from '../engine/world';
import { type AiReport, autoMoveQuiet, moveGroup, quietUnits, runAiTurn } from '../engine/ai';
import { UNIT_ICONS } from './icons';
import { SCENARIOS } from './scenarios';
import { noteTurnStart } from './turns';
import type { PlanVs } from './plan-vs';
import europeJson from '../data/europe-context.json';

export const EUROPE = europeJson as { bounds: number[]; land: string; borders: string; bordersAll: string; countries: Record<string, string>; labels: { name: string; at: number[]; size: number }[]; cities: { name: string; at: number[] }[]; fronts: { name: string; when: string; at: number[] }[] };

export const SAVE_KEY = 'ww2-save-v2';
// Steady luck on the start screen: the player's pick, or on for Easy by default (the engine's default too).
export const steadyPick = (p: UI['pick']): boolean => p.steady ?? p.difficulty === 'easy';
// The scenario's scoring with this game's win marks (known-results games have their own: engine scoringFor).
export const marks = (world: World, game?: GameState | null) => ({ ...world.scenario.scoring, ...scoringFor(world, game ?? undefined) });
export const isKnownGame = (game?: GameState | null): boolean => game?.options?.combat === 'known';
// Why a known-results game's win targets differ from the dice ones (round 11 newcomer: "+8 Dice, +9 Known, nothing says why").
export function marksNote(world: World, game?: GameState | null): string {
  if (!isKnownGame(game)) return '';
  const S = world.scenario.scoring, M = marks(world, game);
  if (S.germanVictoryAt === M.germanVictoryAt && S.alliedVictoryAt === M.alliedVictoryAt) return '';
  const sign = (n: number) => `${n >= 0 ? '+' : '−'}${Math.abs(n)}`;
  return `Known results has its own win targets (with dice: Germany ${sign(S.germanVictoryAt)}, the Allies ${sign(S.alliedVictoryAt)}), set so each side wins about as often as with dice.`;
}
// A side's goal text with this game's win marks (known-results games move them; the text says the default ones).
export function goalOf(world: World, game: GameState | null | undefined, side: 'german' | 'allied'): string {
  const text = world.scenario.sides[side].goal ?? '';
  const S = world.scenario.scoring, M = marks(world, game);
  const sign = (n: number) => `${n >= 0 ? '+' : '−'}${Math.abs(n)}`;
  const [from, to] = side === 'german' ? [S.germanVictoryAt, M.germanVictoryAt] : [S.alliedVictoryAt, M.alliedVictoryAt];
  return from === to ? text : text.replace(`+${from}`, sign(to));
}
// Bump SAVE_VERSION when the shape of GameState changes; add a step to migrateGame for older saves.
export const SAVE_VERSION = 3;
export const GAME_VERSION = 'Round 11.29';
// Shown on the start screen, in the menu and in feedback: the round plus the build's commit and date.
export const BUILD = typeof __BUILD__ === 'string' ? __BUILD__ : 'dev';
export const VERSION_LABEL = `${GAME_VERSION} · build ${BUILD}`;
export let loadNotice: string | null = null;

// Brings an older saved game up to the current shape. Returns null if it can't be used.
export function migrateGame(game: any, v: number): GameState | null {
  if (!game || !Array.isArray(game.units) || !Array.isArray(game.effects) || !Array.isArray(game.bridgesBlown)) return null;
  if (v < 3) {
    // Before round 8: no opening plans or turning-point cards. Treat as the historical plans.
    // All of those fields are optional, so only clear any that have the wrong shape.
    for (const k of ['objectives', 'bonus', 'mods', 'later', 'cardsSeen', 'cardChoices', 'pocketedIds']) if (k in game && !Array.isArray(game[k])) delete game[k];
  }
  // Round 11b fields (service records, orders used, options): the engine fills in whatever an older save lacks.
  for (const k of ['unitStats', 'ordersUsed', 'options']) if (k in game && (typeof game[k] !== 'object' || Array.isArray(game[k]))) delete game[k];
  return upgradeState(game as GameState);
}

// Reads a save (local or exported file). Gives the scenario and the game, or a reason it can't be used.
export function readSave(raw: string): { entry: (typeof SCENARIOS)[number]; game: GameState; data: any } | { problem: string } {
  let data: any;
  try { data = JSON.parse(raw); } catch { return { problem: 'That file is not a saved game.' }; }
  const v = typeof data?.v === 'number' ? data.v : 2;
  if (v > SAVE_VERSION) return { problem: 'That save comes from a newer version of the game. Reload the page to get the latest version, then try again.' };
  const entry = SCENARIOS.find((s) => s.id === data?.scenarioId);
  if (!entry) return { problem: 'That save is for a battle this version does not have.' };
  const game = migrateGame(data.game, v);
  if (!game) return { problem: 'That save could not be read.' };
  return { entry, game, data };
}

// Opens a prefilled GitHub issue. Only game facts go in, nothing personal.
export function feedbackUrl(ui: UI): string {
  const g = ui.game, w = ui.world;
  const facts = [`Game version: ${VERSION_LABEL}`];
  if (w && g) {
    facts.push(`Battle: ${w.scenario.name}`, `Turn: ${g.turn} of ${w.scenario.turns}`, `My side: ${g.ai ? `${humanSide(g)} vs ${g.ai.difficulty} computer` : 'two players'}`,
      g.options?.combat === 'known' ? 'Combat: known results' : `Combat: dice, ${g.options?.steadyLuck ? 'steady' : 'plain'} luck`);
    if (g.gameOver) facts.push(`Finished: yes`);
  }
  // The playtest kit's questions, so friends answer on the same 1-10 scales as the reviewers.
  const qs = ['Ease (1-10): how easy was it to learn and play?', 'Fun (1-10): how much did you enjoy it?', 'Depth (1-10): did your choices matter?',
    'Computer opponent (1-10): how smart did it feel?', 'Overall (1-10):', 'What confused you most, and when?', 'Would you play again? What would make it a yes?', 'If you could change one thing, what would it be?'];
  const body = `${qs.map((q) => `**${q}**\n\n`).join('\n')}\n---\n${facts.join('\n')}`;
  return `https://github.com/rlangdon87/ww2-strategy-game/issues/new?title=${encodeURIComponent('Feedback: ')}&body=${encodeURIComponent(body)}`;
}

// planPick: exported on the plan screen, so an import reopens the plan pick (round 13 bug).
export function exportSave(world: World, game: GameState, planPick = false): string {
  return JSON.stringify({ v: SAVE_VERSION, version: GAME_VERSION, scenarioId: world.scenario.id, game, ...(planPick ? { planPick } : {}) });
}

export interface UI {
  root: HTMLElement;
  world: World | null;
  game: GameState | null;
  selected: string | null;
  target: string | null;
  attackers: Set<string>;
  attackStyle: import('../engine/types').AttackStyle | null; // null: the default (Prepared if ready, else Hasty)
  lastOutcome: (CombatOutcome & { attackerIds: string[]; tip?: string; at?: Hex; pts?: number; defId?: string; defSteps?: number; said?: CombatResult; reserveLost?: number }) | null;
  tipTurn?: number; // the turn a battle tip was last shown (one a turn)
  undo: GameState[];
  fog: boolean;
  showSupply: boolean;
  sheetBig?: boolean; // phone: the panel sheet pulled up to 85%
  showDanger?: boolean; // the danger layer (danger.ts): hexes the seen enemy can attack next turn
  overlay: 'start' | 'plan' | 'briefing' | 'howto' | 'handoff' | 'report' | null;
  // steady: undefined = the difficulty's default (on for Easy). combat: 'known' (default from Round 11.1) or 'dice'. whatIfs: ids on.
  // cmdr: the computer's commander id (default: the scenario's first).
  // command: play as commander (the staff fights your plan; commander-ui.ts), where the battle offers it.
  pick: { scn: string | null; side: Side | 'both'; difficulty: 'easy' | 'normal' | 'hard'; steady?: boolean; combat?: 'dice' | 'known'; whatIfs?: string[]; cmdr?: string; command?: boolean; cmdPlan?: string };
  aiReport: AiReport | null;
  aiQueued: boolean;
  reviewing: boolean;
  confirmSkip: boolean | 'idle' | 'cp' | 'danger';
  tutorial: number | null; // step of the guided first battle
  panels: boolean; // side panels shown
  scoreOpen: boolean;
  europe: boolean; // the Europe overview is open
  front?: boolean; // the front view: army tokens over the corps (front.ts; remembered in localStorage)
  cmd?: import('./commander-ui').CmdState; // commander play (Round 11.25): the card open, the pause, the debrief
  arrowMode: Intent | null; // picking the destination of a new arrow order
  group: Set<string>; // several of the player's units chosen together
  cards: Record<string, boolean>; // (unused since 9.6)
  dock?: string | null; // the open dock panel: undefined = automatic, null = closed
  dockFor?: string; // the turn/side/phase the dock choice belongs to
  ghosts: Map<string, { hex: Hex; turn: number }>; // where hidden enemy units were last seen
  menu: boolean;
  log: boolean;
  key: boolean;
  keyAll?: boolean; // the Key lists every mark, not only those on the map now
  targeting: string | null;
  notice: string | null;
  hoverHex: Hex | null;
  zoom: number;
  scroll: { left: number; top: number } | null;
  centerOn?: Hex | null; // centre the map here on the next render (start of a game)
  plateFor?: string; // the selection the plate last panned the map for
  nextAt?: number; // when Next was last pressed (double-click guard)
  unitCard?: string; // details of the selected unit, shown beside its counter
  detachMode?: string | null; // unit whose garrison is being placed
  toast?: string | null; // a one-line note that fades by itself
  showStep?: number; // which seen enemy move "Show me" is on
  showHex?: Hex | null; // hex highlighted by "Show me"
  confirmNew: boolean;
  // ---- clarity layer (round 10.5) ----
  hold?: import('./clarity').HoldState | null; // units told to hold this turn
  endCheck?: boolean; // the before-you-end card is open
  replay?: { steps: import('./clarity').ReplayStep[]; i: number; playing: boolean } | null; // replay on the map
  fullLog?: boolean; // the full enemy log is open under the Since card
  undoWhat?: string[]; // what each undo step takes back (same order as undo)
  clickGuard?: number; // map clicks are ignored until this time (after a card option, so a double-click can't fall through)
  moreOpen?: boolean; // the bottom bar's More menu is open
  // ---- show, don't tell (round 10.5c) ----
  hlHover?: string | null; // what the pointer is over that lights the map (focus.ts key)
  hlPin?: string | null; // a highlight pinned by a tap; tap again or Esc clears it
  planLook?: string | null; // round 11.11: the opening plan being reviewed on the map before you start with it
  planFit?: string | null; // fit the map to a plan's sketch ('all' = every plan's) on the next render
  planVs?: PlanVs | null; // round 11.13: this turn's arrow orders as given, for plan vs reality (plan-vs.ts)
  study?: import('./study').StudyState | null; // round 11.15: the move that would have won (study.ts)
  film?: import('./film').Film | null; // the enemy-turn film playing on the map (round 11.16)
  studyView?: import('./study').StudyView | null; // its replay on the map: ui.game is a view, the real game is kept here
  orderPin?: string | null; // the order tile tapped open in the Orders hand
  boxMode?: boolean; // the Select button: the next drag on the map draws a box instead of panning
  confirmBack?: number | null; // a turn to go back to, waiting for a second click to confirm
  guide?: import('./guide').GuideState | null; // the guided first battle's coach: which beat, and its flags
  trail?: Record<number, number>; // the score on each turn (the last seen in it), for History's verdict chart
  verdictAll?: boolean; // the verdict lists every place, not just the biggest prizes
  cabinet?: boolean; // the medals cabinet is open
  reading?: boolean; // the Further reading page is open (reading.ts)
  // ---- challenge a friend (round 10.9) ----
  invite?: import('./challenge').Challenge | null; // a challenge link opened on the start screen, not yet answered
  challenge?: import('./challenge').Challenge | null; // the challenge this game plays (kept with the save)
  challengeLink?: string | null; // the link just made on the end screen
  pursuer?: string | null; // known results: the unit that may pursue after a Broken result (gold hexes on the map)
  pursueFrom?: Hex | null; // the hex the pursuer advanced from (pursuit never goes back there)
}

// The enemy's turn as the screen keeps it: the computer's report plus the score story and the Since card.
export type Report = AiReport & {
  after?: [string, number, string][];
  recap?: { mine: string[]; enemy: string[]; from: number; mid: number; to: number; prev: number };
  moves: (AiReport['moves'][number] & { at?: number })[];
  snap?: import('./clarity').SinceSnap;
  since?: import('./clarity').Since;
};
export const report = (ui: UI) => ui.aiReport as Report | null;

// Every undo step remembers what it takes back, so Undo can say what it undid.
export function pushUndo(ui: UI, state: GameState, what: string) {
  ui.undoWhat = (ui.undoWhat ?? []).slice(0, ui.undo.length);
  while (ui.undoWhat.length < ui.undo.length) ui.undoWhat.unshift('');
  ui.undo.push(state);
  ui.undoWhat.push(what);
}
export function clearUndo(ui: UI) { ui.undo = []; ui.undoWhat = []; }

// ---------- geometry (kilometres) ----------
export function geo(world: World) {
  const km = world.map?.hexKm ?? 10;
  const R = km / Math.sqrt(3);
  const center = ([c, r]: Hex): [number, number] => [km * (c + 0.5 * (r & 1)) + km / 2, R + 1.5 * R * r];
  const width = km * (world.cols + 0.5);
  const height = 2 * R + 1.5 * R * (world.rows - 1);
  return { km, R, center, width, height };
}

export function hexPoints(cx: number, cy: number, r: number): string {
  let s = '';
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 180) * (60 * i - 30);
    s += `${(cx + r * Math.cos(a)).toFixed(2)},${(cy + r * Math.sin(a)).toFixed(2)} `;
  }
  return s;
}

// ---------- save / load ----------
export function save(ui: UI) {
  if (!ui.world || !ui.game || ui.studyView) return; // a replay of the move that would have won shows a view, not the game
  noteTurnStart(ui);
  noteTrail(ui);
  try { localStorage.setItem(SAVE_KEY, JSON.stringify({ v: SAVE_VERSION, version: GAME_VERSION, scenarioId: ui.world.scenario.id, game: ui.game, undo: ui.undo.slice(-5), lastOutcome: ui.lastOutcome, tutorial: ui.tutorial, aiReport: ui.aiReport, planPick: ui.overlay === 'plan', hold: ui.hold ?? null, guide: ui.guide ?? null, trail: ui.trail ?? {}, challenge: ui.challenge ?? null })); } catch { /* blocked */ }
}

// The score on each turn, for History's verdict: the last value seen while that turn was on. Going back a turn
// drops the turns after it, so the chart follows the game as it was really played.
// A phone (or a phone on its side): the map gets the screen, panels open as a bottom sheet (fan feature S2).
export const PHONE_QUERY = '(max-width: 600px), (max-height: 500px) and (orientation: landscape)';
export const isPhone = (): boolean => typeof window !== 'undefined' && !!window.matchMedia?.(PHONE_QUERY).matches;

export function noteTrail(ui: UI) {
  const { world, game } = ui;
  if (!world || !game) return;
  const t = (ui.trail ??= {});
  for (const k of Object.keys(t)) if (Number(k) > game.turn) delete t[Number(k)];
  t[game.turn] = score(world, game).total;
}

export function load(): { world: World; game: GameState; undo: GameState[]; lastOutcome: UI['lastOutcome']; tutorial: number | null; aiReport: AiReport | null; planPick: boolean; hold: UI['hold']; guide: UI['guide']; trail: Record<number, number>; challenge: UI['challenge'] } | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const r = readSave(raw);
    if ('problem' in r) {
      // Keep the old save in case a later version can read it, and start fresh.
      try { localStorage.setItem('ww2-save-old', raw); localStorage.removeItem(SAVE_KEY); } catch { /* blocked */ }
      loadNotice = 'Your saved game was from an older version of the game and could not be loaded, so a new game starts. Sorry about that!';
      return null;
    }
    const { undo, lastOutcome, tutorial, aiReport, planPick, hold, guide, trail, challenge } = r.data;
    const v = typeof r.data.v === 'number' ? r.data.v : 2;
    const undos = Array.isArray(undo) ? undo.map((g: any) => migrateGame(g, v)).filter((g: GameState | null): g is GameState => !!g) : [];
    return { world: r.entry.make(), game: r.game, undo: undos, lastOutcome: lastOutcome ?? null, tutorial: typeof tutorial === 'number' ? tutorial : null, aiReport: aiReport ?? null, planPick: planPick === true, hold: hold && typeof hold === 'object' && hold.at ? hold : null, guide: guide && typeof guide === 'object' && typeof guide.i === 'number' ? guide : null, trail: trail && typeof trail === 'object' ? trail : {}, challenge: challenge && typeof challenge === 'object' && typeof challenge.seed === 'number' && challenge.seed === r.game.seed ? challenge : null };
  } catch {
    return null;
  }
}

export function resetSelection(ui: UI) {
  ui.selected = null;
  ui.group.clear();
  ui.target = null;
  ui.attackers.clear();
  stopPursuit(ui);
}

// Ends a pursuit for good: off the screen and out of the saved game, so a reload doesn't bring it back (round 12 bug).
export function stopPursuit(ui: UI) {
  if (!ui.pursuer) return;
  ui.pursuer = null;
  if (ui.game?.pursuit) endPursuit(ui.game);
}

export function visibleIds(ui: UI): Set<string> {
  const { world, game } = ui;
  if (!world || !game) return new Set();
  if (!ui.fog || game.gameOver) return new Set(game.units.map((u) => u.id));
  const ids = visibleEnemies(world, game, viewer(game));
  for (const u of liveUnits(game, viewer(game))) ids.add(u.id);
  return ids;
}

// The map never shrinks smaller than the screen, so there is no empty space around it.
export function minZoom(ui: UI): number {
  const wrap = ui.root.querySelector('.mapwrap') as HTMLElement | null;
  if (!wrap || !ui.world) return 1.2;
  const g = geo(ui.world);
  return Math.max(1.2, wrap.clientWidth / (g.width + 2 * PAD), wrap.clientHeight / (g.height + 2 * PAD));
}

// Kilometres of Europe drawn around the battle map on every side, so the map never just stops.
export const PAD = 200;

// Room past the right and bottom edges, so the map scrolls out from under the right column and the bottom bar.
// It is part of the map picture (the land beyond carries on), not a pale band (round 13 bug tester).
export const EDGE_R = 120, EDGE_B = 140;

// The map never pans right off the battle: at least 40% of the view (or the whole battle, if smaller) always shows
// hexes, so you can't end up looking at Switzerland with nothing to bring you back (round 13 bug tester).
export function panLimits(ui: Pick<UI, 'world' | 'zoom'>, view: { w: number; h: number }): { x0: number; x1: number; y0: number; y1: number } | null {
  if (!ui.world) return null;
  const g = geo(ui.world), z = ui.zoom;
  const lim = (v: number, a: number, b: number) => { const k = Math.min(v * 0.4, b - a); return [a + k - v, b - k]; };
  const [x0, x1] = lim(view.w, PAD * z, (PAD + g.width) * z), [y0, y1] = lim(view.h, PAD * z, (PAD + g.height) * z);
  return { x0, x1, y0, y1 };
}
export function clampPan(ui: UI, wrap: HTMLElement): void {
  const l = panLimits(ui, { w: wrap.clientWidth, h: wrap.clientHeight });
  if (!l) return;
  const x = Math.min(Math.max(wrap.scrollLeft, l.x0), l.x1), y = Math.min(Math.max(wrap.scrollTop, l.y0), l.y1);
  if (Math.abs(x - wrap.scrollLeft) > 0.5) wrap.scrollLeft = x;
  if (Math.abs(y - wrap.scrollTop) > 0.5) wrap.scrollTop = y;
}

export function keepCenter(ui: UI, factor: number) {
  const wrap = ui.root.querySelector('.mapwrap') as HTMLElement | null;
  if (!wrap) return;
  const cx = wrap.scrollLeft + wrap.clientWidth / 2, cy = wrap.scrollTop + wrap.clientHeight / 2;
  ui.scroll = { left: cx * factor - wrap.clientWidth / 2, top: cy * factor - wrap.clientHeight / 2 };
}

// The part of the screen not covered by the side panels and the bottom bar.
export function mapMargins(ui: UI) {
  const narrow = window.innerWidth < 900;
  // The dock only covers the map when a panel is open in it.
  const dockOpen = ui.panels && ui.dock !== null && ui.game?.phase === 'command';
  return ui.panels && !narrow ? { l: dockOpen ? 300 : 0, r: 0, t: 60, b: 110 } : { l: 0, r: 0, t: 0, b: 110 };
}

// ---------- text helpers ----------
export const PHASES: { id: GameState['phase']; label: string; help: string }[] = [
  { id: 'command', label: 'Orders', help: 'Spend command points on orders that shape this turn, or save them.' },
  { id: 'move', label: 'Move', help: 'Click one of your units, then a gold hex. ⚔ marks hexes it could attack from; orange hexes would leave it cut off from supply. To move several at once, press the Select button (dashed square by the zoom buttons) and drag a box, or Shift-drag.' },
  { id: 'combat', label: 'Attack', help: 'Click an enemy outlined in red to plan an attack: the planner shows what it will do.' },
  { id: 'exploit', label: 'Exploit', help: 'Tanks and motorised units that did not attack, or that advanced into a gap they opened, move again at half speed.' },
];
export const nextLabel = (g: GameState) => ({ command: 'Next: Move ▸', move: 'Next: Attack ▸', combat: 'Next: Exploit ▸', exploit: 'End turn ▸' })[g.phase];
export const sideName = (w: World, s: Side) => w.scenario.sides[s].name;
export const humanSide = (g: GameState): Side => (g.ai ? enemyOf(g.ai.side) : g.side);
// Whose eyes the screen shows: the person's side against the computer, otherwise the side to move.
export const viewer = humanSide;
export const sideColor = (w: World, s: Side) => w.scenario.sides[s].color;
export const dateOf = (w: World, turn: number) => w.scenario.dates?.[turn - 1] ?? `Turn ${turn}`;

// Strengths to the nearest half, written 4½, so halved units show their true value.
export function half(x: number): string {
  const r = Math.round(x * 2) / 2;
  return r % 1 ? `${Math.floor(r) || ''}½` : String(r);
}

export const numsText = (n: { a: string; d: string; m: number }) => `${n.a}·${n.d}·${n.m}`;

export function unitNums(world: World, game: GameState, u: Unit) {
  return {
    a: half(attackStrength(world, u, game)),
    d: half(defenseStrength(world, u)),
    m: u.side === game.side && game.phase !== 'command' ? u.movesLeft : unitMaxMoves(world, u, { ...game, phase: 'move' }),
  };
}

export let supplyCache: { key: string; set: Set<string> } | null = null;
export function supplied0(world: World, game: GameState, side: Side): Set<string> {
  const key = `${side}|${game.turn}|${game.phase}|${game.units.map((u) => u.hex.join(',')).join(';')}`;
  if (supplyCache?.key !== key) supplyCache = { key, set: suppliedHexes(world, game, side) };
  return supplyCache.set;
}
