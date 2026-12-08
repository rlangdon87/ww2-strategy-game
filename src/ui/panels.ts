import { cmdOn, cmdStage, cmdStepper, cmdTick, renderCmdBar, renderCmdCard, renderDebrief, renderPause } from './commander-ui';
import { commanderAvailable } from './commander';
import { renderNewBuild } from './update-check';
import { type CombatOutcome, type Modifier, RESULT_TEXT, attackStrength, canProbe, shortMod, defenseStrength, eligibleAttackers, knownForecast, previewCombat } from '../engine/combat';
import { TRAIT_TEXT, canDetach, rejoinTarget, wornOut, canPrepare, canStandFast, orderKnown, preparedBy, traitsKnown } from '../engine/tactics';
import {
  advanceAfterCombat, attack, capSteps, cutOffLimits, tempoInReach, availableInitiatives, cloneState, initiativeTargets, moveUnit, newGame, nextPhase,
  controlAt, orderCost, playInitiative, pontoonEdges, reachableHexes, score, stepPoints, visibleEnemies,
} from '../engine/game';
import { type Hex, distance, hexKey, neighbors, sameHex } from '../engine/hex';
import { unitMaxMoves } from '../engine/movement';
import { cutByMove, cutOffReason, depotHexes, supplyPath, suppliedHexes } from '../engine/supply';
import type { AttackStyle, GameState, Initiative, Objective, Place, Side, Unit } from '../engine/types';
import { cardDef, planOf, resolveCard } from '../engine/plans';
import {
  type World, edgeKey, enemyOf, hasEffect, liveUnits, lonLatToHex, placeAt, riverBetween, terrainAt, unbridgedRiver, unitAt,
} from '../engine/world';
import { type AiReport, autoMoveQuiet, moveGroup, quietUnits, runAiTurn } from '../engine/ai';
import { UNIT_ICONS } from './icons';
import { SCENARIOS, hasGuided, hasGuidedAllies, scenarioData } from './scenarios';
import europeJson from '../data/europe-context.json';

import { PAD, PHASES, UI, clampPan, VERSION_LABEL, feedbackUrl, dateOf, geo, half, mapMargins, nextLabel, report, save, sideColor, sideName, supplied0, unitNums, marks, marksNote, viewer, visibleIds, isPhone, isKnownGame, minZoom } from './core';
import {
  GLOSS, LESSON_TEXT, buildReplay, daysPerTurn, exposedUnits, exposureIfMoved, exposureText, fmtPts, forMe, gl, glossify, helpersFor, inTown,
  isHeld, nationWord, noteLessonShown, rollCall, stuckReason, threatsTo, townName,
} from './clarity';
import { sinceLive } from './overlay';
import { divisionsHtml, readingLink, showReading } from './reading';
import { canRestart, restartsAfterRecon, turnsBack } from './turns';
import { advanceGuide, afterRender as afterGuide, isGuided, renderGuideEnd } from './guide';
import { frontTurn, paceLine } from './ghost-1940';
import { maybeAutoStudy, renderStudyBar } from './study';
import { buildFilm, filmAllowed, filmPref, renderFilmBar } from './film';
import { renderCabinet } from './medals';
import { animateTug, noteTug, projectText, renderAdvice, renderAimStrip, renderGoal, renderTug } from './aim';
import { renderOrdersHand, freeOrders } from './orders';
import { renderPlanner, renderResult, shortName, typeIcon } from './combat-ui';
import { phaseTip, tipChip } from './tips';
import { dangerAt, dangerText } from './danger';
import { pennantFor } from './clock';
import { drawFocus } from './focus';
import { firstUseTurn, ic } from './glyphs';
import { type Bus, cueFrame, getBusVolume, getVolume, isMuted } from './sfx';
export { townName };
import { mouse, placeStatus } from './input';
import { INTENT } from '../engine/arrows';
import { danger, earlyOpen, movesNote, reachMark, renderEurope, renderMap, unitBadges } from './map';
import { serviceLine } from './service';
import { renderKey } from './key';
import { keepClear } from './keep-clear';
import { placePlanView, planBackdrop, planView } from './plan-sketch';
import { anyCoachSeen, coachFrame } from './known-coach';
import { signatureMoment } from './options';
import { renderHqNotes } from './hq-note';
import { frontAvailable, frontOn } from './front';
import { pursueCard, reserveButton, reserveLine, reservePill } from './known-ui';
import { objMet, objPlaces, objText, objVerb, renderBriefing, renderCard, renderGameOver, renderHandoff, renderHowTo, renderPlanPick, renderReport, renderStart } from './screens';
import { lastDay } from './verdict';
export { renderReport };
// ---------- guided first battle ----------
export interface CoachStep { title: string; text: string; done?: (g: GameState) => boolean; manual?: boolean; spot?: string }
export const COACH: CoachStep[] = [
  { title: 'Welcome, General', manual: true,
    text: 'It is 12 May 1940. Your panzers have come through the Ardennes forest and reached the Meuse river at Sedan. The French hold the far bank, and they move first each turn (red arrows on the map show what they just did). Your job: get across and drive west toward Montcornet and Laon. The score at the top shows how you are doing.' },
  { title: 'Step 1: Orders', spot: 'g-xix', done: (g) => g.bridgesBuilt.length > 0 || g.phase !== 'command',
    text: 'Each turn starts with orders, paid for with command points. Tanks cannot cross a river without a bridge, so tap the <b>Pontoon bridge</b> tile in the Orders panel, then click <b>XIX Panzer Corps</b> (the glowing counter on the Meuse).' },
  { title: 'Step 2: Finish orders', done: (g) => g.phase !== 'command',
    text: 'Good: engineers have bridged the river next to XIX Panzer. Now make your first attack a strong one: play <b>Stuka strike</b> on the French unit across the river from XIX Panzer (attacks on it get one step better odds, and it hits back at half strength), and <b>Schwerpunkt</b> on the same unit (free near Sedan this turn, for better odds). Then press <b>Next: Move</b> at the bottom.' },
  { title: 'Step 3: Move', spot: 'g-xix', done: (g) => g.units.some((u) => u.side === 'german' && u.moved),
    text: 'Click <b>XIX Panzer Corps</b>. The gold hexes show where it can go this turn. Gold hexes marked <b style="color:#b3261e">⚔</b> are next to a French unit it can attack, across your new bridge. Click one of those. Moving next to an enemy stops a unit.' },
  { title: 'Step 4: Line up', done: (g) => g.phase !== 'move',
    text: 'Attacking with several units at once gives better odds. Click another unit: gold hexes marked <b>⚔</b> are places it could attack from. If one can reach the same French unit, move it up. Tanks plus infantry or motorised troops together get a bonus. If none can reach, that is fine. Press <b>Next: Attack</b>.' },
  { title: 'Step 5: Attack', done: (g) => g.units.some((u) => u.side === 'german' && u.hasAttacked) || g.phase !== 'combat',
    text: 'Enemies outlined in <b style="color:#ff7a70">red</b> can be attacked. Click one: the planner shows the odds, every bonus and penalty, and the chance of each result. Untick units to keep them back. Then press <b>Attack</b>.' },
  { title: 'Step 6: Push on', done: (g) => g.phase !== 'combat',
    text: 'If the defender retreated you can advance into its hex: the result card says if your unit would be alone there. Make more attacks if the planner says <b>Good attack</b> (2:1 or better), then press <b>Next: Exploit</b>.' },
  { title: 'Step 7: Exploit', done: (g) => g.phase === 'command' && g.turn > 1,
    text: 'Tanks and motorised units that did not attack (or that advanced into a gap) can move again at half speed, to grab ground or close gaps. Watch your supply: units cut off from your lines get weaker. When you are done, press <b>End turn</b>.' },
  { title: 'Supply: keep your army fed', manual: true, spot: 'g-hq-kleist',
    text: 'Click your <b>headquarters</b> (the glowing flag counter). The <b>green line</b> shows how far supply reaches; units beyond it get an <b>orange dot</b>: half strength, and they lose strength after 2 turns. In the Move step, hover a gold hex: a <b>gold dashed line</b> shows where supply would reach if the HQ moved there. The <b>gold flag</b> marks the best spot, and <b>red hatching</b> is where the enemy can strike next turn. Each HQ also guards 1 command point: lose it and that point cracks.' },
  { title: 'You are on your own now', manual: true,
    text: 'The <b>Since your last turn</b> card shows what the French did and what it cost you, with numbered pins on the map. The strip at the top always shows your aim. A <b>red dot</b> on a unit means it could be destroyed next turn: pull it back or put a friend beside it. Keep a unit in every city you take, or the French walk back in. You need the score at the target shown at the top when turn 5 ends, and cities can be retaken, so hold what you take. Hover over anything for details, click the score for a breakdown, and open How to play any time. Play this battle to the end, or start a fresh one from Menu, New game. Good luck!' },
];

export function advanceCoach(ui: UI) {
  if (ui.tutorial === null || !ui.game) return;
  while (ui.tutorial < COACH.length && COACH[ui.tutorial].done?.(ui.game)) ui.tutorial++;
  if (ui.tutorial >= COACH.length) ui.tutorial = null;
}

export function renderCoach(ui: UI): string {
  if (ui.tutorial === null || !ui.game) return '';
  const step = COACH[ui.tutorial];
  const last = ui.tutorial === COACH.length - 1;
  // While the attack planner is open the coach folds to one line, so the planner's buttons stay in view.
  if (ui.target) return `<div class="card coach mini"><div class="card-h">Guided battle · ${ui.tutorial + 1} of ${COACH.length}</div><div class="small"><b>${step.title}</b> <span class="muted">· opens again when you close the planner</span></div></div>`;
  return `<div class="card coach"><div class="card-h">Guided battle · ${ui.tutorial + 1} of ${COACH.length} <button class="link" data-action="skip-tutorial">skip</button></div>
    <div class="coach-title">${step.title}</div><div class="small">${step.text}</div>
    ${step.manual ? `<button class="primary" data-action="${last ? 'skip-tutorial' : 'tutorial-next'}">${last ? 'Finish' : 'Next'}</button>` : ''}</div>`;
}

// Box select works where group moves do: your Move and Exploit steps.
const boxable = (ui: UI) => { const g = ui.game; return !!g && !g.gameOver && g.side === viewer(g) && (g.phase === 'move' || g.phase === 'exploit') && !ui.replay; };

// ---------- rendering ----------
export function render(ui: UI) {
  const wrapBefore = ui.root.querySelector('.mapwrap') as HTMLElement | null;
  if (wrapBefore && !ui.scroll) ui.scroll = { left: wrapBefore.scrollLeft, top: wrapBefore.scrollTop };
  if (!ui.world || !ui.game) {
    ui.root.innerHTML = renderStart(ui, false) + (ui.cabinet ? cabinetHtml() : '') + showReading(ui) + renderNewBuild();
    ui.root.classList.remove('guided', 'planning');
    cueFrame(null, null, null, true, false);
    return;
  }
  const { world, game } = ui;
  cmdTick(ui); // commander play: once your staff's film is over, the enemy moves
  if (game.gameOver && !ui.overlay && !ui.reviewing) maybeAutoStudy(ui); // a quick battle's study starts with the end screen
  advanceCoach(ui);
  advanceGuide(ui);
  firstUseTurn(`${world.scenario.id}|${game.turn}|${game.side}`);
  coachFrame();
  ui.root.classList.toggle('planning', ui.overlay === 'plan');
  planBackdrop(ui);
  const planFit = planView(ui); // round 11.11: the plan pick zooms the map to the plans' sketches
  if (planFit) ui.zoom = Math.max(planFit.zoom, minZoom(ui));
  const mapSvg = renderMap(ui);
  ui.root.innerHTML = `
    ${renderTopBar(ui)}
    <main class="stage ${ui.panels || (game?.phase === 'command' && game.side === viewer(game)) ? '' : 'nopanels'}">
      <div class="mapwrap${ui.boxMode ? ' boxing' : ''}">${mapSvg}</div>
      ${renderAimStrip(ui)}
      ${reservePill(ui)}
      <div class="left-col dock${(dockOpen(ui) && !ui.replay && !ui.film && !cmdStage(ui)) || (cmdStage(ui) === 'debrief' && !ui.film) ? ' has-open' : ''}${ui.sheetBig ? ' big' : ''}">${ui.film ? '' : cmdStage(ui) ? renderDebrief(ui) : renderDock(ui)}</div>
      <div class="right-col ${ui.lastOutcome || ui.target || ui.tutorial !== null || ui.scoreOpen || ui.cmd?.card || ui.cmd?.pause ? 'busy' : ''}">${renderCmdCard(ui)}${renderPause(ui)}${ui.scoreOpen ? renderScore(ui) : ''}${renderCoach(ui)}${ui.lastOutcome ? renderResult(ui) : ui.pursuer ? pursueCard(ui) : ''}${ui.target ? renderPlanner(ui) : ''}${ui.log ? renderLog(ui) : ''}</div>
      <div class="zoom">${boxable(ui) ? `<button data-action="box-mode" class="box-btn${ui.boxMode ? ' on' : ''}" aria-pressed="${ui.boxMode ? 'true' : 'false'}" title="Select several units: drag a box around them. Shortcut: hold Shift and drag. On a tablet: press and hold, then drag." aria-label="Box select">${ic('boxSelect', 20)}</button>` : ''}${ui.game && !ui.reviewing ? `<button data-action="supply" class="sup-btn${ui.showSupply ? ' on' : ''}" aria-pressed="${ui.showSupply ? 'true' : 'false'}" title="${ui.showSupply ? 'Hide supply' : 'Supply: where yours reaches, and where you could cut the enemy\'s'}" aria-label="Supply">${ic('supply', 20)}</button>` : ''}${ui.game && !ui.reviewing ? `<button data-action="danger" class="sup-btn dz-btn${ui.showDanger ? ' on' : ''}" aria-pressed="${ui.showDanger ? 'true' : 'false'}" title="${ui.showDanger ? 'Hide danger' : 'Danger: where the enemy units you can see could attack next turn'}" aria-label="Danger">${ic('warn', 20)}</button>` : ''}<button data-action="zoom-in" aria-label="Zoom in">+</button><button data-action="zoom-out" aria-label="Zoom out">&minus;</button>${frontAvailable(world) && !ui.reviewing ? `<button data-action="front" class="sup-btn front-btn${frontOn(ui) ? ' on' : ''}" aria-pressed="${frontOn(ui) ? 'true' : 'false'}" title="${frontOn(ui) ? 'Back to the corps' : 'Front view: your armies, not each corps'}" aria-label="Front view">${ic('flag', 20)}</button>` : ''}<button data-action="europe" class="panels-btn" title="See all of Europe" aria-label="Europe view">🌍</button><button data-action="panels" class="panels-btn" title="${ui.panels ? 'Hide the side panels to see more map' : 'Show the side panels'}" aria-label="${ui.panels ? 'Hide panels' : 'Show panels'}">${ui.panels ? '⇤⇥' : '☰'}</button></div>
      ${ui.key ? renderKey(ui, mapSvg) : '<button class="key-toggle" data-action="key">Key</button>'}
      <div class="status" id="status"></div>
      ${ui.toast ? `<div class="toast">${ui.toast}</div>` : ''}
      ${renderCmdBar(ui) ?? renderActionBar(ui)}
      ${ui.unitCard && !cmdStage(ui) ? `<div class="ucard">${ui.unitCard}</div>` : ''}
      ${ui.endCheck ? renderEndCheck(ui) : ''}
      ${ui.replay ? renderReplayBar(ui) : ''}
      ${renderFilmBar(ui)}
    </main>
    ${ui.overlay === 'start' ? renderStart(ui, true) : ''}
    ${ui.overlay === 'plan' ? renderPlanPick(ui) : ''}
    ${ui.overlay === 'briefing' ? renderBriefing(ui) : ''}
    ${!ui.overlay && !ui.film && (!cmdStage(ui) || cmdStage(ui) === 'plan') && game.pendingCard && game.side === viewer(game) && cardDef(world, game.pendingCard)?.side === viewer(game) && !game.gameOver && !cardHeld(ui) ? renderCard(ui) : ''}
    ${ui.overlay === 'howto' ? renderHowTo(ui) : ''}
    ${ui.cabinet ? cabinetHtml() : ''}
    ${showReading(ui)}
    ${ui.overlay === 'handoff' ? renderHandoff(ui) : ''}
    ${ui.aiQueued ? `<div class="overlay"><div class="dialog thinking"><span class="spinner"></span> The ${sideName(world, game.side)} are moving...</div></div>` : ''}
    ${ui.cmd?.running ? '<div class="overlay"><div class="dialog thinking"><span class="spinner"></span> Your staff is moving your armies...</div></div>' : ''}
    ${ui.europe ? renderEurope(ui) : ''}
    ${game.gameOver && !ui.overlay && !ui.reviewing ? (isGuided(ui) ? renderGuideEnd(ui) : renderGameOver(ui)) : ''}
    <div class="gd-layer"></div>
    <input type="file" id="import-file" accept=".json" hidden />${renderNewBuild()}`;
  const wrap = ui.root.querySelector('.mapwrap') as HTMLElement;
  if (ui.centerOn && !ui.overlay) {
    const m = mapMargins(ui);
    const [x, y] = geo(world).center(ui.centerOn);
    wrap.scrollLeft = (x + PAD) * ui.zoom - m.l - (wrap.clientWidth - m.l - m.r) / 2;
    wrap.scrollTop = (y + PAD) * ui.zoom - m.t - (wrap.clientHeight - m.t - m.b) / 2;
    ui.centerOn = null;
  } else if (ui.scroll) {
    wrap.scrollLeft = ui.scroll.left;
    wrap.scrollTop = ui.scroll.top;
  } else if (world.scenario.focus && world.map) {
    // Centre the battle in the open part of the screen, between the side panels.
    const m = mapMargins(ui);
    const [x, y] = geo(world).center(lonLatToHex(world.map, world.scenario.focus[0], world.scenario.focus[1]));
    wrap.scrollLeft = (x + PAD) * ui.zoom - m.l - (wrap.clientWidth - m.l - m.r) / 2;
    wrap.scrollTop = (y + PAD) * ui.zoom - m.t - (wrap.clientHeight - m.t - m.b) / 2;
  }
  ui.scroll = null;
  if (planFit) placePlanView(ui, wrap, planFit);
  clampPan(ui, wrap);
  wrap.addEventListener('scroll', () => clampPan(ui, wrap), { passive: true });
  fitActionBar();
  placeUnitCard(ui);
  keepClear(ui); // round 11.8: the selected unit and its target never sit under the HUD
  animateTug(ui.root);
  drawFocus(ui);
  cueFrame(world, game, viewer(game), ui.overlay === 'start' || ui.overlay === 'plan', !!game.ai);
  if (ui.unitCard) wrap.addEventListener('scroll', () => placeUnitCard(ui), { passive: true });
  renderStatus(ui);
  afterGuide(ui);
}

// The bottom bar's main button must always fit: extra buttons that don't fit beside the text move,
// last first, into the More menu.
export function fitActionBar(): void {
  const bar = document.querySelector('.actionbar') as HTMLElement | null;
  const inline = bar?.querySelector('.ab-inline') as HTMLElement | null;
  const wrap = bar?.querySelector('.more-wrap') as HTMLElement | null;
  const menu = bar?.querySelector('.more-menu') as HTMLElement | null;
  const text = bar?.querySelector('.ab-text') as HTMLElement | null;
  if (!bar || !inline || !wrap || !menu || !text) return;
  // Phones: every extra button, Undo too, goes behind More, so the text and the main button get the room.
  if (isPhone()) {
    const undo = bar.querySelector(':scope > [data-action="undo"]');
    for (const el of [...Array.from(inline.children), ...(undo ? [undo] : [])].reverse()) menu.insertBefore(el, menu.firstChild);
    wrap.hidden = !menu.children.length;
    return;
  }
  // A confirmation ("Press the button again to ...") gets more room, so it reads in full (round 13 UX).
  const minText = text.querySelector('.ab-sub b') ? Math.min(460, bar.clientWidth * 0.45) : Math.min(300, bar.clientWidth * 0.3);
  const tight = () => text.clientWidth < minText || bar.scrollWidth > bar.clientWidth + 1;
  while (inline.lastElementChild && tight()) {
    menu.insertBefore(inline.lastElementChild, menu.firstChild);
    wrap.hidden = false;
  }
}

// A turning-point card waits while the guided battle's coach shows a step with its own Next button.
export const cardHeld = (ui: UI) => ui.tutorial !== null && !!COACH[ui.tutorial]?.manual;

// ---------- aim strip ----------
// The plan's goal in the plan's own words, and whether it is on track right now.
export type Aim = { label: string; goal: string; status: '' | 'on' | 'off' | 'due' | 'done' | 'missed'; missing: string[]; left?: number; places?: string; when?: string; pts?: string };
export function aimOf(world: World, game: GameState, me: Side): Aim {
  const o = game.objectives?.find((x) => x.source === `plan:${me}`);
  if (!o) return { label: '', goal: world.scenario.sides[me].goal, status: '', missing: [] };
  const holds = (name: string) => {
    const p = world.scenario.places.find((x) => x.name === name);
    if (!p || game.owners[hexKey(p.hex!)] !== me) return false;
    if (!o.supplied) return true;
    const u = unitAt(game, p.hex!);
    return !!u && u.side === me && u.inSupply;
  };
  const missing = o.hold.filter((n) => !holds(n));
  const ok = objMet(o, holds);
  // A place you own but need a unit in (in supply) says so.
  const why = (n: string) => { const p = world.scenario.places.find((x) => x.name === n); return p && game.owners[hexKey(p.hex!)] === me ? `${n} (needs a unit in it, in supply)` : n; };
  const list = objPlaces(o, '+');
  const when = o.reach ? (o.atEndOfTurn === 'end' ? 'by the end' : `by ${lastDay(world, o.atEndOfTurn)}`) : o.atEndOfTurn === 'end' ? 'at the end' : `on ${lastDay(world, o.atEndOfTurn)}`;
  const left = typeof o.atEndOfTurn === 'number' ? o.atEndOfTurn - game.turn : world.scenario.turns - game.turn;
  // Not holding it yet is normal early on: only call it off track when the deadline is this turn or next.
  const status = o.done === 'won' ? 'done' : o.done === 'failed' ? 'missed' : ok ? 'on' : left <= 1 ? 'off' : 'due';
  return { left, places: list, when: o.atEndOfTurn === 'end' ? 'end' : lastDay(world, o.atEndOfTurn), pts: fmtPts(o.points), label: o.label, goal: `${objVerb(o)} ${list}${o.supplied ? ' (in supply)' : ''} ${when} (${fmtPts(o.points)})`, status, missing: (o.any || o.count) && ok ? [] : missing.map(why) };
}

// The unit card sits beside the selected counter: to its left, or to its right near the left edge.
export function placeUnitCard(ui: UI): void {
  const card = ui.root.querySelector('.ucard') as HTMLElement | null;
  const bar = ui.root.querySelector('.actionbar') as HTMLElement | null;
  const stage = ui.root.querySelector('.stage') as HTMLElement | null;
  if (!card || !stage || !bar) return;
  const b = bar.getBoundingClientRect(), st = stage.getBoundingClientRect();
  card.style.left = `${b.left - st.left}px`;
  card.style.bottom = `${st.bottom - b.top + 8}px`;
  // The dock panel ends above the plate, so the plate never covers its last lines.
  const dock = ui.root.querySelector('.left-col') as HTMLElement | null;
  if (dock) {
    const top = card.getBoundingClientRect().top, d = dock.getBoundingClientRect();
    const overlaps = d.left < card.getBoundingClientRect().right;
    dock.style.maxHeight = overlaps ? `${Math.max(140, top - d.top - 8)}px` : '';
  }
  // Once per selection: if any gold hex sits under the plate, pan the map up so it doesn't.
  const key = `${ui.selected}|${ui.game?.phase}|${ui.game?.turn}`;
  if (ui.plateFor === key) return;
  ui.plateFor = key;
  const c = card.getBoundingClientRect();
  const wrap = ui.root.querySelector('.mapwrap') as HTMLElement | null;
  let worst = 0;
  ui.root.querySelectorAll('polygon.reach, .unit .chip.sel').forEach((el) => {
    const r = el.getBoundingClientRect();
    if (r.right > c.left && r.left < c.right && r.bottom > c.top - 4) worst = Math.max(worst, r.bottom - c.top + 12);
  });
  if (wrap && worst > 0) wrap.scrollTop += worst;
}

const cabinetHtml = () => renderCabinet(SCENARIOS.filter((s) => !s.hidden).map((s) => ({ id: s.id, name: s.title, make: s.make })));

export function renderTopBar(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  const turns = world.scenario.turns;
  const arrivals = new Set(game.units.filter((u) => u.side === viewer(game) && !u.onMap && u.steps > 0).map((u) => u.arrivesTurn));
  const enemyArrivals = new Set(game.units.filter((u) => u.side !== viewer(game) && !u.onMap && u.steps > 0).map((u) => u.arrivesTurn));
  const from = Math.max(1, Math.min(game.turn - 1, turns - 5));
  const track = Array.from({ length: Math.min(6, turns) }, (_, i) => from + i).map((t) => {
    const cls = t === game.turn ? 'now' : t < game.turn ? 'past' : '';
    // Reinforcements: a small badge on the date, green + for yours, red ! for the enemy's.
    const tip = [arrivals.has(t) ? 'your reinforcements arrive' : '', enemyArrivals.has(t) ? 'enemy reinforcements expected' : ''].filter(Boolean).join('; ');
    const marks = `${arrivals.has(t) ? '<i class="mk own">+</i>' : ''}${enemyArrivals.has(t) ? '<i class="mk foe">!</i>' : ''}`;
    return `<span class="d ${cls}${marks ? ' has-mk' : ''}"${tip ? ` title="${dateOf(world, t)}: ${tip}"` : ''}>${dateOf(world, t)}${marks ? `<span class="mks">${marks}</span>` : ''}</span>`;
  }).join('');
  const idx = PHASES.findIndex((p) => p.id === game.phase);
  const tug = noteTug(world, game);
  // Three groups: where you are (battle, date, turn, step) on the left, the victory meter in the middle,
  // and the tools (full screen, How to play, Menu) on the right.
  return `<header class="topbar">
    <div class="tb-left">
      <h1>${world.scenario.name}</h1>
      <div class="track">${track}<span class="turn-of"><span class="tl">turn </span>${game.turn}/${turns}</span></div>
      ${cmdStepper(ui) ?? `<span class="phase-pill" title="${PHASES[idx].help}">${idx + 1}/4 ${PHASES[idx].label}</span>
      <ol class="stepper">${PHASES.map((p, i) => `<li class="${i < idx ? 'done' : i === idx ? 'now' : ''}" title="${p.help}"><span>${i + 1}</span>${p.label}</li>`).join('')}</ol>`}
    </div>
    <div class="tb-mid">${renderTug(ui, tug.from, tug.moved || tug.flipped)}</div>
    <div class="tb-right">
    <button class="ghost icon-btn" data-action="fullscreen" aria-label="${document.fullscreenElement ? 'Leave full screen' : 'Full screen'}" title="${document.fullscreenElement ? 'Leave full screen (Esc)' : 'Full screen'}">${ic(document.fullscreenElement ? 'shrink' : 'expand', 17)}</button>
    <button class="ghost howto-btn" data-action="howto">How to play</button>
    <div class="menu-wrap">
      <button class="ghost menu-btn ${ui.menu ? 'on' : ''}" data-action="menu" aria-label="Menu" aria-expanded="${ui.menu ? 'true' : 'false'}">${ic('menu', 16)}<span>Menu</span></button>
      ${ui.menu ? `<div class="menu">
        ${turnsMenu(ui)}
        ${commanderAvailable(scenarioData('france-1940'), 'german') && !cmdOn(ui) ? '<button class="menu-cmd" data-action="menu-commander">New: command the front</button>' : ''}
        <button data-action="howto">How to play</button>
        ${hasGuided() ? '<button data-action="tutorial">Play the guided battle</button>' : ''}
        ${hasGuidedAllies() ? '<button data-action="tutorial-allies">Guided battle: the Allies</button>' : ''}
        ${anyCoachSeen() ? '<button data-action="coach-reset">Show the coach\'s tips again</button>' : ''}
        <button data-action="cabinet">Medals</button>
        ${readingLink('')}
        <button data-action="log">${ui.log ? 'Hide' : 'Show'} battle log</button>
        <button data-action="supply">${ui.showSupply ? 'Hide' : 'Show'} supply</button>
        <button data-action="danger">${ui.showDanger ? 'Hide' : 'Show'} danger</button>
        ${ui.aiReport ? '<button data-action="show-report">What the enemy did last turn</button>' : ''}
        <button data-action="fog">Fog of war: ${ui.fog ? 'on' : 'off'}</button>
        <button data-action="film-toggle">Enemy turn film: ${filmPref() ? 'on' : 'off'}</button>
        ${soundMenu()}
        <button data-action="export">Export save</button>
        <button data-action="import">Import save</button>
        <div class="menu-version">${VERSION_LABEL}</div>
        <div class="menu-credit">Map: ESA WorldCover 2021 (CC BY 4.0), Tilezen terrain tiles, Natural Earth</div>
        <a class="menu-link" href="${feedbackUrl(ui)}" target="_blank" rel="noopener">Send feedback or report a bug</a>
        <button data-action="new" class="${ui.confirmNew ? 'danger' : ''}">${ui.confirmNew ? 'Click again to quit this game' : 'New game'}</button>
      </div>` : ''}
    </div>
    </div>
  </header>`;
}

// Sound: mute and overall volume, then one slider each for effects, music and background noise (0 = off).
// All remembered by the sound manager.
function soundMenu(): string {
  const m = isMuted();
  const row = (bus: Bus, label: string, hint: string) => `<label class="snd-row" title="${hint}"><span>${label}</span><input type="range" min="0" max="100" step="5" value="${Math.round(getBusVolume(bus) * 100)}" data-sound="${bus}" aria-label="${label} volume" ${m ? 'disabled' : ''}/></label>`;
  return `<div class="menu-sound">
    <div class="snd-main"><button class="ghost-btn" data-action="mute" aria-label="${m ? 'Sound off: turn it on' : 'Sound on: mute it'}" title="${m ? 'Sound is off' : 'Sound is on'}">${m ? '🔇' : '🔊'}</button><input type="range" min="0" max="100" step="5" value="${Math.round(getVolume() * 100)}" data-sound="volume" aria-label="Volume" ${m ? 'disabled' : ''}/></div>
    ${row('sfx', 'Effects', 'Clicks, orders, combat and bells')}
    ${row('music', 'Music', 'The main theme on the start screen')}
    ${row('ambience', 'Background', 'Distant guns, radio and engines on a loop during battle')}
  </div>`;
}

// Restart this turn, or go back to the start of an earlier one. A second click confirms.
function turnsMenu(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  const earlier = turnsBack(ui).filter((t) => t < game.turn);
  const ask = ui.confirmBack;
  const restart = canRestart(ui)
    ? `<button data-action="restart-turn" class="${ask === game.turn ? 'danger' : ''}"${restartsAfterRecon(ui) ? ' title="Starts again from just after your air reconnaissance: what it found stays found."' : ''}>${ic('retry', 15)} ${ask === game.turn ? `Click again to restart turn ${game.turn}` : 'Restart this turn'}</button>` : '';
  const back = earlier.length && !game.gameOver
    ? `<div class="menu-back"><span>${ic('rewind', 15)} Back to turn</span>${earlier.map((t) => `<button class="tchip ${ask === t ? 'danger' : ''}" data-action="back-to" data-turn="${t}" title="${dateOf(world, t)}${ask === t ? ': click again to go back' : ''}">${ask === t ? `${t}?` : t}</button>`).join('')}</div>` : '';
  return restart || back ? `<div class="menu-turns">${restart}${back}</div>` : '';
}

// Where the score comes from, and what pace the player needs. Each row has a key so turns can be compared.
export type ScoreRow = [string, number, string];
export function scoreRows(world: World, game: GameState): ScoreRow[] {
  const sc = marks(world, game);
  const rows: ScoreRow[] = [];
  const taken = world.scenario.places.filter((p) => game.owners[hexKey(p.hex!)] !== p.owner);
  for (const p of taken) rows.push([`${p.name} ${game.owners[hexKey(p.hex!)] === 'german' ? 'held by Germany' : 'retaken by the Allies'}`, game.owners[hexKey(p.hex!)] === 'german' ? p.vp : -p.vp, `place:${p.name}`]);
  for (const p of world.scenario.places) if (p.early && game.early?.includes(p.name)) rows.push([`${p.name} taken ahead of schedule (tempo bonus, kept)`, p.early.vp, `early:${p.name}`]);
  const sp = stepPoints(world, game);
  const capped = sc.maxStepPoints !== undefined && game.stepsLost.allied > sc.maxStepPoints;
  rows.push([`Allied strength destroyed: ${game.stepsLost.allied} step${game.stepsLost.allied === 1 ? '' : 's'}${capped ? ` (full points up to ${sc.maxStepPoints}, then half: breakthroughs matter more)` : ''}`, sp, 'steps:a']);
  const gp = capSteps(world, game.stepsLost.german);
  rows.push([`German strength destroyed: ${game.stepsLost.german} step${game.stepsLost.german === 1 ? '' : 's'}${sc.maxStepPoints !== undefined && game.stepsLost.german > sc.maxStepPoints ? ` (full points up to ${sc.maxStepPoints}, then half)` : ''}`, -gp, 'steps:g']);
  if (game.evacuatedSteps) rows.push([`Allied strength evacuated by sea: ${game.evacuatedSteps}`, -Math.floor(game.evacuatedSteps / 2), 'evac']);
  const pb = sc.pocketBonus ?? 2;
  if (game.pocketed?.allied) rows.push([`Allied units surrendered in pockets: ${game.pocketed.allied} (bonus)`, game.pocketed.allied * pb, 'pocket:a']);
  if (game.pocketed?.german) rows.push([`German units surrendered in pockets: ${game.pocketed.german} (bonus)`, -game.pocketed.german * pb, 'pocket:g']);
  for (const s2 of world.scenario.surrender ?? []) if (game.surrendered?.includes(s2.nation)) rows.push([`${s2.name ?? s2.nation} surrendered`, s2.vp, `surr:${s2.nation}`]);
  // Plan goals say whose secret goal they were, so a surprise line is never a puzzle.
  (game.bonus ?? []).forEach((b, i) => {
    const goal = game.objectives?.some((o) => o.label === b.label && o.source === `plan:${b.side}`);
    rows.push([`${b.label} (${sideName(world, b.side)}${goal ? ' secret goal' : ''})`, b.side === 'german' ? b.points : -b.points, `bonus:${i}`]);
  });
  return rows;
}

// What changed in the score between two moments, in plain words: "Sedan held by Germany +1".
export function scoreDiff(before: ScoreRow[], after: ScoreRow[]): string[] {
  const b = new Map(before.map((r) => [r[2], r])), a = new Map(after.map((r) => [r[2], r]));
  const out: string[] = [];
  const short = (key: string, label: string) => key.startsWith('steps:') ? (key === 'steps:a' ? 'Allied strength destroyed' : 'German strength destroyed')
    : key.startsWith('pocket:') ? (key === 'pocket:a' ? 'Allied units surrendered in a pocket' : 'German units surrendered in a pocket') : label.replace(/ \(.*\)$/, '');
  for (const key of new Set([...b.keys(), ...a.keys()])) {
    const d = (a.get(key)?.[1] ?? 0) - (b.get(key)?.[1] ?? 0);
    if (!d) continue;
    const label = a.get(key)?.[0] ?? (key.startsWith('place:') ? `${key.slice(6)} back in its owner's hands` : b.get(key)![0]);
    out.push(`${short(key, label)} ${d > 0 ? '+' : '−'}${Math.abs(d)}`);
  }
  return out;
}

// A score line with its sign, and in words whether it is good or bad for you (the score itself is German-signed).
export function scoreRowHtml([t, v]: ScoreRow, me: Side): string {
  const mine = forMe(me, v);
  return `<tr><td>${t}</td><td class="num">${v >= 0 ? '+' : '−'}${Math.abs(v)}</td><td class="fy-cell">${v ? `<span class="fy ${mine > 0 ? 'good' : 'bad'}">${mine > 0 ? 'good' : 'bad'} for you</span>` : ''}</td></tr>`;
}

export function renderScore(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  const sc = score(world, game), s = marks(world, game);
  return `<div class="card"><div class="card-h">Score ${sc.total >= 0 ? '+' : ''}${sc.total} <button class="link" data-action="score">close</button></div>
    <table class="obj">${scoreRows(world, game).map((r) => scoreRowHtml(r, viewer(game))).join('')}</table>
    ${projectText(world, game, ui.trail) ? `<div class="small"><b>${projectText(world, game, ui.trail)}</b></div>` : ''}
    <div class="small muted">Germany wins at +${s.germanVictoryAt} or more, the Allies at ${fmtPts(s.alliedVictoryAt)} or less, counted after turn ${world.scenario.turns}. ${marksNote(world, game)}</div></div>`;
}

// Side cards fold away outside the Orders step so they cover less map; a click opens or closes them for good.
// One dock, one panel open at a time. It opens by itself on the goal at the start of the battle and on
// Orders in your own Orders step; otherwise it stays closed until you open a tab.
export function dockOpen(ui: UI): string | null {
  const game = ui.game!;
  if (ui.targeting) return 'orders';
  const key = `${game.turn}-${game.side}-${game.phase}`;
  if (ui.dockFor !== key) { ui.dockFor = key; ui.dock = undefined; }
  if (ui.dock !== undefined) return ui.dock;
  if (game.phase === 'command' && game.side === viewer(game) && !isPhone()) return 'orders';
  return null;
}
export const cardOpen = (ui: UI, k: string) => dockOpen(ui) === k;

export function foldCard(_ui: UI, _k: string, title: string, body: string): string {
  return `<div class="card"><div class="card-h">${title}</div>${body}</div>`;
}

const DOCK_TABS: [string, string][] = [['report', 'Since last turn'], ['units', 'Units'], ['goal', 'Goal'], ['advice', 'Advice'], ['orders', 'Orders'], ['arrows', 'Arrows'], ['obj', 'Objectives']];

export function renderDock(ui: UI): string {
  const game = ui.game!;
  const live = game.side === viewer(game) && !game.gameOver;
  const rc = live && game.phase !== 'command' ? rollCall(ui.world!, game, viewer(game), visibleIds(ui), ui.hold, false) : null;
  const bodies: Record<string, string> = { report: ui.aiReport && game.side === viewer(game) ? renderSince(ui) : '', units: live ? 'x' : '', goal: renderGoal(ui), advice: renderAdvice(ui), orders: renderOrdersHand(ui), arrows: renderArrows(ui), obj: renderObjectives(ui) };
  const open = dockOpen(ui);
  if (open === 'units' && live) bodies.units = renderRollCall(ui);
  const tabs = DOCK_TABS.filter(([k]) => bodies[k]);
  const badge = (k: string) => k === 'orders' && game.phase === 'command' && game.side === viewer(game) ? ` <span class="cp-n">${game.commandPoints[viewer(game)]}</span>${freeOrders(ui).length ? ' <span class="ot-free tab-free" title="A free order is waiting: play it from Orders">FREE</span>' : ''}`
    : k === 'units' && rc?.toAct.length ? ` <span class="cp-n">${rc.toAct.length}</span>` : '';
  // While the replay plays, the panels step aside so the map is clear.
  // Phones: one "Panels" chip; an open panel becomes a bottom sheet with a handle (40% or 85% high) and a close button.
  const first = tabs.find(([k]) => k === 'report') ?? tabs.find(([k]) => k === (game.phase === 'command' ? 'orders' : 'units')) ?? tabs.find(([k]) => k === 'goal') ?? tabs[0];
  const sheetTop = `<div class="sheet-top"><button class="sheet-handle" data-action="sheet-size" aria-label="${ui.sheetBig ? 'Make the panel shorter' : 'Make the panel taller'}"><i></i></button>${open ? `<button class="sheet-x" data-action="dock" data-card="${open}" aria-label="Close the panel">✕</button>` : ''}</div>`;
  const total = (game.phase === 'command' && game.side === viewer(game) ? game.commandPoints[viewer(game)] : rc?.toAct.length) || 0;
  return `${first ? `<button class="dock-tab panels-chip" data-action="dock" data-card="${first[0]}" title="Open the panels">Panels${total ? ` <span class="cp-n">${total}</span>` : ''}</button>` : ''}${sheetTop}<div class="dock-tabs">${tabs.map(([k, label]) => `<button class="dock-tab ${open === k ? 'on' : ''}" data-action="dock" data-card="${k}" title="${open === k ? 'Close' : 'Open'} ${label.toLowerCase()}">${label}${badge(k)}</button>`).join('')}</div>
    ${open && bodies[open] && !ui.replay ? bodies[open] : ''}`;
}

export function renderObjectives(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  const places = [...world.scenario.places].sort((a, b) => b.vp - a.vp);
  return foldCard(ui, 'obj', 'Objectives', `
    <table class="obj">${places.map((p) => {
      const owner = game.owners[hexKey(p.hex!)];
      return `<tr><td>${p.name}${earlyOpen(world, game, p) ? ` <span class="muted" title="Tempo bonus: Germany gets +${p.early!.vp} more, kept for good, if it holds ${p.name} at the end of its turn by ${lastDay(world, p.early!.by)}.">⏱ +${p.early!.vp} by ${lastDay(world, p.early!.by)}</span>` : game.early?.includes(p.name) ? ' <span class="muted">⏱ bonus won</span>' : ''}</td><td class="num">${p.vp}</td><td><i class="dot" style="background:${sideColor(world, owner)}"></i>${sideName(world, owner)}</td></tr>`;
    }).join('')}</table>
    <div class="small muted">Strength destroyed: Allied ${game.stepsLost.allied}, German ${game.stepsLost.german}.${game.evacuatedSteps ? ` Evacuated by sea: ${game.evacuatedSteps} Allied strength (+${Math.floor(game.evacuatedSteps / 2)} Allies).` : ''}</div>
    ${(world.scenario.surrender ?? []).map((s) => {
      const out = game.surrendered?.includes(s.nation);
      const held = s.cities.filter((n) => { const p = world.scenario.places.find((x) => x.name === n); return p && game.owners[hexKey(p.hex!)] === 'german'; }).length;
      return `<div class="small ${out ? '' : 'muted'}">${s.name}: ${out ? `<b>surrendered</b> (+${s.vp} Germany)` : `surrenders if Germany holds ${s.need} of ${s.cities.join(', ')} (${held} now)`}</div>`;
    }).join('')}
    ${world.scenario.places.some((p) => p.name === 'Paris') ? '<div class="small muted">France asks for an armistice if Germany holds Paris and has enough points to win.</div>' : ''}`);
}

// The Attack bar names only what the selected unit can do (round 13 bug tester: it said "click an enemy outlined in
// red" for a unit that couldn't attack, and the click then planned an attack with another unit).
export function combatTip(world: World, game: GameState, sel: Unit, seen: Set<string>): string {
  const foes = liveUnits(game, enemyOf(sel.side)).filter((e) => seen.has(e.id));
  if (foes.some((e) => eligibleAttackers(world, game, e).some((a) => a.id === sel.id))) return 'click an enemy outlined in red to attack';
  const t = world.rules.unitTypes[sel.type];
  const why = t.hq || t.attackPerStep <= 0 ? 'it has no attack' : sel.garrison ? "garrisons don't attack"
    : !foes.some((e) => distance(e.hex, sel.hex) === 1) ? 'no enemy beside it' : 'not from here this turn';
  const others = foes.some((e) => eligibleAttackers(world, game, e).length);
  return `can't attack: ${why}${others ? '. Red outlines: targets for your other units' : ''}`;
}

export function renderActionBar(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  const sel = ui.selected ? game.units.find((u) => u.id === ui.selected && u.onMap) : undefined;
  let icon = '', title = '', text = '', sfBtn = '';
  ui.unitCard = '';
  if (sel) {
    const n = unitNums(world, game, sel);
    const type = world.rules.unitTypes[sel.type];
    icon = `<span class="ab-icon" style="background:${sideColor(world, sel.side)}"><svg width="22" height="22" viewBox="0 0 24 24" color="#fff">${UNIT_ICONS[sel.type] ?? ''}</svg></span>`;
    title = sel.name;
    const fx = game.effects.filter((e) => e.unitId === sel.id).map((e) => ({ disrupt: 'disrupted by air (yellow dot): half attack', digIn: 'dug in', rail: 'can move by rail', focus: '', forcedMarch: '', fighterCover: 'centre of fighter cover', shaken: 'shaken: attacks on it are 1 step better' })[e.kind]);
    const supply = sel.inSupply ? `${type.name}, ${sel.quality}, strength ${sel.steps} of ${type.maxSteps}, in supply (green dashed line: its supply route; supply reaches ${world.rules.supply.rangeHexes} steps from your map edge, held cities and HQs)`
      : `<b class="warn">Out of supply</b> (orange dot): half attack and moves${sel.turnsCutOff ? `, cut off ${sel.turnsCutOff} turn(s), loses a step at ${cutOffLimits(world, sel).stepLossAt}${cutOffLimits(world, sel).air ? ' (air supply)' : ''}` : ''}. ${sel.side === viewer(game) ? cutOffReason(world, game, sel.side, sel.hex).text : ''}`;
    const reachNow = (game.phase === 'move' || game.phase === 'exploit') && sel.movesLeft > 0 ? reachableHexes(world, game, sel) : new Map();
    const canHit = [...reachNow.values()].some(({ hex }) => reachMark(world, game, sel, hex, visibleIds(ui)) === 'attack')
      || liveUnits(game, enemyOf(sel.side)).some((e) => visibleIds(ui).has(e.id) && distance(e.hex, sel.hex) === 1);
    const far = reachNow.size && !canHit && liveUnits(game, enemyOf(sel.side)).some((e) => visibleIds(ui).has(e.id) && distance(e.hex, sel.hex) <= 6)
      ? ` It can't reach a hex next to an enemy this turn: forests and hills cost 2 moves, crossing a river costs extra${type.exploits ? ' (and tanks need a bridge)' : ''}. Move it closer for next turn.` : '';
    const mineSel = sel.side === viewer(game) && game.side === sel.side;
    const preparing = sel.preparing && sel.preparing.turn === game.turn;
    const tip = game.gameOver ? 'the battle is over' : !mineSel ? 'enemy unit' : preparing ? 'preparing an attack for next turn' : game.phase === 'move' || game.phase === 'exploit'
      ? (sel.movesLeft ? 'click a gold hex to move' : 'finished moving')
      : game.phase === 'combat' ? (sel.hasAttacked ? 'already attacked' : combatTip(world, game, sel, visibleIds(ui))) : 'orders step: units move next';
    title = `${sel.name}: ${tip}`;
    // Everything else goes in a small card beside the counter.
    // The unit plate: four short lines in a fixed spot above the bottom bar, never over the map's gold hexes.
    const worn = wornOut(world, sel) ? '⚠ Worn out: attack ×0.75 until a quiet turn in supply' : '';
    const extra = worn || (sel.garrison ? "Garrison: holds ground, can't attack" : '') || (sel.wear ? `Wear ${sel.wear} of ${world.rules.tactics?.wearLimit ?? 3}: a quiet turn in supply refits it` : '');
    const note = extra || (!sel.inSupply ? '' : fx.filter(Boolean)[0] ?? (far && !(mineSel && game.phase === 'move') ? "Can't reach an enemy this turn" : ''));
    // The roll call's reason for this unit, its traits with what they do, and why an order is unavailable.
    const rcEntry = mineSel && !game.gameOver ? rollCall(world, game, sel.side, visibleIds(ui), ui.hold, sel.id).operations[0].entries.find((e) => e.unit.id === sel.id) : undefined;
    const known = traitsKnown(game, viewer(game), sel);
    const hqLines = type.hq ? `<div class="uc-hq">${ic('supply', 14)}${sel.inSupply ? 'Restarts supply here' : 'Cut off: restarts no supply'}</div>
      <div class="uc-hq${sel.inSupply ? '' : ' lost'}">${ic(sel.inSupply ? 'hqPip' : 'crackedPip', 14)}${sel.inSupply ? 'Guards 1 command point' : '1 command point lost each turn'}</div>` : '';
    const traits = type.hq ? hqLines : known ? (sel.traits ?? []).map((t) => `<div class="uc-trait">${TRAIT_TEXT[t].icon} <b>${TRAIT_TEXT[t].name}</b>: ${TRAIT_SHORT[t]}</div>`).join('') : '<div class="uc-trait muted">Traits unknown: probe it, attack it, or stay beside it for a turn.</div>';
    const off: string[] = [];
    if (mineSel && type.attackPerStep > 0 && !type.hq && type.movement > 0 && !canStandFast(sel)) off.push(sel.garrison ? "Stand fast: garrisons can't" : "Stand fast: green troops can't");
    if (mineSel && game.phase === 'combat' && type.attackPerStep > 0 && sel.steps < 2) off.push('Probe: needs 2 or more steps');
    ui.unitCard = `<div class="ucard-h">${sel.name} <span class="muted">${type.name.toLowerCase()} · ${sel.quality} · ${sel.steps}/${type.maxSteps}${sel.garrison ? ' · garrison' : ''}${sel.blooded ? ' · blooded' : ''}</span></div>
      ${divisionsHtml(world, sel)}
      <div class="ucard-n"><span><b>${n.a}</b> attack</span><span><b>${n.d}</b> defence</span><span><b>${n.m}</b> moves <i>${movesNote(world, game, sel, n.m)}</i></span></div>
      ${rcEntry && rcEntry.reason ? `<div class="uc-reason ${rcEntry.warn ? 'warn' : ''}">${{ act: '▸', hold: '✋', done: '✓', idle: '·' }[rcEntry.status]} ${rcEntry.reason}</div>` : ''}
      ${traits}
      ${serviceLine(game, sel, viewer(game))}
      ${reserveLine(world, game, sel)}
      ${off.length ? `<div class="uc-off muted">${off.join(' · ')}</div>` : ''}
      <div class="uc-line">${sel.inSupply ? `<span class="ok">In supply</span>${type.exploits && !type.hq ? '<span class="muted"> · needs bridges to cross rivers</span>' : ''}` : `<b class="warn">Out of supply</b>${sel.turnsCutOff ? `, cut off ${sel.turnsCutOff} turn${sel.turnsCutOff > 1 ? 's' : ''}` : ''}: half attack and moves`}</div>
      <div class="uc-hover muted" data-note="${note.replace(/"/g, '&quot;')}">${note}</div>`;
    sfBtn = sel.side === viewer(game) && game.side === sel.side && world.rules.unitTypes[sel.type].movement > 0 && !world.rules.unitTypes[sel.type].hq && world.rules.unitTypes[sel.type].attackPerStep > 0
      ? (canStandFast(sel)
        ? `<button class="ghost-btn sf-btn ${sel.defenceOrder === 'standFast' ? 'on' : ''}" data-action="stand-fast" data-unit="${sel.id}" title="Stand fast: if attacked, it loses steps instead of retreating and the attacker can't advance into its hex. Full combined arms ignores it. Each step lost scores for the enemy.">${sel.defenceOrder === 'standFast' ? '🧱 Standing fast' : 'Stand fast'}</button>`
        : `<button class="ghost-btn sf-btn" disabled title="${sel.garrison ? "Garrisons can't be ordered to stand fast." : "Green troops can't be ordered to stand fast."}">Stand fast</button>`)
      : '';
  } else if (ui.arrowMode) {
    title = `${INTENT[ui.arrowMode].label} arrow order: click its destination`;
    text = `${INTENT[ui.arrowMode].text} The units carry the order out every turn until they arrive or you cancel it.`;
  } else if (ui.group.size) {
    title = `${ui.group.size} unit${ui.group.size > 1 ? 's' : ''} selected`;
    text = 'Click a gold hex: they all head there together, leaders in front.';
  } else {
    const p = PHASES.find((x) => x.id === game.phase)!;
    title = `${p.label}: ${dateOf(world, game.turn)}`;
    text = hint(ui);
  }
  const live = game.side === viewer(game) && !game.gameOver;
  // The move that would have won, played on the map (round 11.15).
  if (ui.studyView) return renderStudyBar(ui);
  // The final map after the battle: look only. No live-turn buttons, and a way back to the result.
  if (game.gameOver) {
    return `<div class="actionbar"><div class="ab-text"><div class="ab-title">The battle is over: the final map</div><div class="ab-sub">${frontTurn(world, game) !== null ? `<span class="f40-key"></span> Grey dots: the real front on ${dateOf(world, frontTurn(world, game)!)} 1940.` : 'Drag and zoom to look around. Nothing can move any more.'}</div></div>
      <button class="primary" data-action="review-end">Show the result</button></div>`;
  }
  // Extra buttons: as many as fit beside the text; the rest go in a More menu, so the main button always fits.
  const extras: string[] = [];
  const rc = live && game.phase !== 'command' ? rollCall(world, game, viewer(game), visibleIds(ui), ui.hold, false) : null;
  if (rc?.toAct.length && !ui.arrowMode) extras.push(`<button class="ghost-btn" data-action="next-unit" title="Jump to the next unit still to act (Tab)">Next unit ▸</button>`);
  if (sel && live && sel.side === viewer(game) && rc) {
    const e = rc.operations[0].entries.find((x) => x.unit.id === sel.id);
    if (e && (e.status === 'act' || e.status === 'hold')) extras.push(`<button class="ghost-btn ${e.status === 'hold' ? 'on' : ''}" data-action="hold" data-unit="${sel.id}" title="Hold: it counts as done until it moves, so nothing nags about it">${e.status === 'hold' ? '✋ Holding' : 'Hold'}</button>`);
  }
  if (sfBtn) extras.push(sfBtn);
  // The reserve button lives on the unit plate; phones squeeze the plate, so it stays on the bar there.
  if (sel && live && isPhone()) { const rb = reserveButton(world, game, sel); if (rb) extras.push(rb); }
  if (sel && canDetach(world, game, sel) && sel.side === viewer(game)) extras.push(`<button class="ghost-btn" data-action="detach" title="Leave 1 step of ${sel.name} on an empty hex next to it, to hold ground (a captured city, a bridge). The garrison can't attack and can rejoin later.">Detach garrison</button>`);
  if (sel && sel.garrison && sel.side === viewer(game) && rejoinTarget(world, game, sel)) extras.push(`<button class="ghost-btn" data-action="rejoin" title="Merge this garrison back into ${rejoinTarget(world, game, sel)!.name} next to it.">Rejoin</button>`);
  extras.push(...arrowButtons(ui, sel));
  if (ui.group.size) extras.push('<button class="ghost-btn" data-action="group-hold" title="Units in cities, dug in or already at the front stay put. The rest move up to fill gaps just behind the front, in supply, out of reach of enemy units, never crossing a river toward the enemy.">Hold the line</button>', '<button class="ghost-btn" data-action="group-clear">Clear</button>');
  if ((game.phase === 'move' || game.phase === 'exploit') && !sel && !ui.group.size && live) extras.push('<button class="ghost-btn" data-action="group-type" data-kind="tanks" title="Select every tank and motorised unit on screen that can still move. Zoom or scroll to choose which front. Then click a hex to send them all there.">Tanks on screen</button>', '<button class="ghost-btn" data-action="group-type" data-kind="foot" title="Select every infantry unit on screen that can still move. Zoom or scroll to choose which front. Then click a hex to send them, or Hold the line.">Infantry on screen</button>');
  if ((game.phase === 'move' || game.phase === 'exploit') && !sel && !ui.group.size && live) { const n = quietUnits(world, game).length; if (n) extras.push(`<button class="ghost-btn" data-action="auto" title="The computer brings up your infantry that is more than 2 hexes behind the front and spreads it along the line. Tanks and headquarters are left to you. You can undo it.">Bring up ${n} rear unit${n > 1 ? 's' : ''}</button>`); }
  const primaryText = ui.confirmSkip === 'idle' ? 'Finish moving' : ui.confirmSkip === 'cp' ? 'Continue anyway' : ui.confirmSkip ? (game.phase === 'combat' ? 'Skip attacking' : 'Skip moving') : nextLabel(game);
  return `<div class="actionbar">
    ${icon}<div class="ab-text"><div class="ab-title">${title}</div>${ui.notice || text ? `<div class="ab-sub" title="${(`${ui.notice ?? ''} ${text}`).replace(/<[^>]+>/g, '').replace(/"/g, '&quot;')}">${ui.notice ? `<b>${ui.notice}</b> ` : ''}<span data-budget="12" data-panel="bar">${text}</span></div>` : ''}</div>
    <div class="ab-extras"><span class="ab-inline">${extras.join('')}</span><span class="more-wrap" hidden><button class="ghost-btn" data-action="more" aria-expanded="${ui.moreOpen ? 'true' : 'false'}">More ▾</button><span class="more-menu" ${ui.moreOpen ? '' : 'hidden'}></span></span></div>
    ${ui.undo.length ? `<button data-action="undo" title="${ui.undoWhat?.[ui.undo.length - 1] ? `Undo: ${ui.undoWhat[ui.undo.length - 1]}` : 'Undo the last action'}">Undo</button>` : ''}
    <button class="primary ${game.phase === 'exploit' && !ui.confirmSkip ? 'end-turn' : ''}" data-action="next" title="${game.phase === 'exploit' ? 'End your turn: the enemy moves next' : 'Go on to the next step of your turn'}">${primaryText}</button>
  </div>`;
}

// Arrow order buttons: give one to the selection, cancel picking, or carry out the ones you have.
function arrowButtons(ui: UI, sel: Unit | undefined): string[] {
  const world = ui.world!, game = ui.game!;
  if (game.side !== viewer(game) || game.gameOver) return [];
  if (ui.arrowMode) return ['<button class="ghost-btn" data-action="arrow-cancel">Cancel arrow</button>'];
  const mine = (game.arrows ?? []).filter((a) => a.side === game.side);
  const canOrder = game.phase !== 'combat' && (ui.group.size > 0 || (sel && sel.side === game.side && world.rules.unitTypes[sel.type].movement > 0));
  const out: string[] = [];
  if (canOrder) out.push(`<button class="ghost-btn bold" data-action="arrow-mode" data-intent="bold" title="Bold: ${INTENT.bold.text}">➚ Bold arrow</button>`, `<button class="ghost-btn cautious" data-action="arrow-mode" data-intent="cautious" title="Cautious: ${INTENT.cautious.text}">➚ Cautious arrow</button>`);
  if (!sel && !ui.group.size && (game.phase === 'move' || game.phase === 'exploit') && mine.some((a) => a.unitIds.some((id) => (game.units.find((u) => u.id === id)?.movesLeft ?? 0) > 0)))
    out.push('<button class="ghost-btn" data-action="arrow-run" title="Units under arrow orders move toward their destinations, in their Bold or Cautious style.">Carry out arrows</button>');
  if (!sel && game.phase === 'combat' && mine.length && !ui.target)
    out.push(`<button class="ghost-btn" data-action="arrow-attack" title="Arrow units attack enemies next to them where the odds meet their intent: Bold at ${INTENT.bold.minColumn} or better, Cautious at ${INTENT.cautious.minColumn} or better.">Arrow attacks</button>`);
  return out;
}

// Your arrow orders, each with its style and a way to cancel it.
export function renderArrows(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  const mine = (game.arrows ?? []).filter((a) => a.side === viewer(game) && a.unitIds.some((id) => game.units.some((u) => u.id === id && u.onMap && u.steps > 0)));
  if (!mine.length || game.gameOver) return '';
  return foldCard(ui, 'arrows', `Arrow orders (${mine.length})`, mine.map((a) => {
    const units = a.unitIds.map((id) => game.units.find((u) => u.id === id && u.onMap)).filter((u): u is Unit => !!u);
    return `<div class="small arrow-row" title="${INTENT[a.intent].text}"><span><span class="tag ${a.intent}">${INTENT[a.intent].label}</span> to ${townName(world, a.target)}: ${units.map((u) => u.name).join(', ')}${a.stalled ? ` <span class="stall">· stalled: ${a.stalled}</span>` : ''}</span>${game.side === viewer(game) ? `<button class="link" data-action="arrow-delete" data-arrow="${a.id}">Cancel</button>` : ''}</div>`;
  }).join('') + `<div class="small muted">Arrows move at the start of each movement phase. Bold: ${INTENT.bold.text} Cautious: ${INTENT.cautious.text}</div>`);
}

// The bottom bar's one short instruction, plus status chips: units still to act, in danger, out of supply.
// When nothing can reach or attack the enemy, a "stuck" chip says why in a few words; tap it for the full reason.
export function hint(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  const mine = liveUnits(game, viewer(game));
  const seen = visibleIds(ui);
  const chip = (cls: string, icon: string, label: string, tip: string, action = '') => `<span class="ab-chip ${cls}"${action ? ` data-action="${action}" role="button" tabindex="0"` : ''} title="${tip.replace(/<[^>]+>/g, '').replace(/"/g, '&quot;')}">${ic(icon, 12)}${label}</span>`;
  if (game.phase === 'command') {
    const days = daysPerTurn(world);
    let once = '';
    try { if (days && localStorage.getItem('ww2-days-seen') !== '1') { if (game.turn >= 3) localStorage.setItem('ww2-days-seen', '1'); else once = ` ${chip('', 'clock', `${days} day${days === 1 ? '' : 's'} a turn`, `Each turn covers about ${days === 1 ? 'a day' : `${days} days`}.`)}`; } } catch { /* blocked */ }
    return `Play an order, or save ${gl('points', 'cp')}.${once}`;
  }
  const stuck = game.side === viewer(game) && (game.phase === 'move' || game.phase === 'combat') ? stuckReason(world, game, viewer(game), seen) : '';
  const stuckChip = stuck ? chip('bad stuck', 'wall', stuckShort(stuck), stuck, 'stuck-why') : '';
  if (game.phase === 'move' || game.phase === 'exploit') {
    const rc = rollCall(world, game, viewer(game), seen, ui.hold, false);
    const n = rc.toAct.length;
    const risk = mine.filter((u) => danger(world, game, u)).length;
    const cut = mine.filter((u) => !u.inSupply).length;
    const tip = phaseTip(ui);
    // From turn 2 a named move replaces the how-to line (turn 1 shows both).
    const say = tip && game.turn > 1 ? tipChip(tip) : `${game.phase === 'move' ? 'Click a unit, then a gold hex.' : 'Tanks that did not attack move again.'}${tip ? ` ${tipChip(tip)}` : ''}`;
    return `${stuckChip || say} ${n ? chip('act', 'advance', `${n} to act`, `${n} unit${n > 1 ? 's' : ''} still to act. Tab: next unit.`) : chip('good', 'check', 'all acted', 'All your units have acted.')}${risk ? chip('bad', 'warn', `${risk}`, `${risk} unit${risk > 1 ? 's are' : ' is'} in danger (red ${game.phase === 'exploit' ? 'ring' : 'dot'})`) : ''}${cut ? chip('bad', 'cut', `${cut}`, `${cut} unit${cut > 1 ? 's are' : ' is'} out of supply (orange dot): click one to see why`) : ''}`;
  }
  if (stuckChip) return stuckChip;
  const t = liveUnits(game, enemyOf(viewer(game))).filter((e) => seen.has(e.id) && eligibleAttackers(world, game, e).length).length;
  const best = t ? phaseTip(ui) : null;
  return t ? `${best && game.turn > 1 ? tipChip(best, 'Best') : 'Click a red-outlined enemy to attack.'} ${chip('act', 'sword', `${t} in reach`, `${t} enemy unit${t > 1 ? 's are' : ' is'} in reach`)}${best && game.turn === 1 ? ` ${tipChip(best, 'Best')}` : ''}` : 'No enemy units are in reach.';
}

// The stuck reason in a few words (the full sentence is the chip's tooltip, and shows on tap).
function stuckShort(long: string): string {
  const river = long.match(/(?:cross|attack across) the (.+?) without a bridge/);
  if (river) return `no bridge over the ${river[1]}`;
  if (/too far/.test(long)) return 'enemy too far: move up';
  if (/none of your units is next to an enemy/.test(long)) return 'nobody next to the enemy';
  if (/has attacked or is preparing/.test(long)) return 'all attacks done';
  return 'no attack possible';
}

export function renderStatus(ui: UI) {
  const el = ui.root.querySelector('#status');
  if (!el || !ui.world || !ui.game) return;
  const h = ui.hoverHex;
  // Only show the tooltip while the pointer is really over a map hex (not a panel that appeared under it).
  const under = mouse.x >= 0 ? document.elementFromPoint(mouse.x, mouse.y) : null;
  if (!h || !under || !under.closest('[data-hex]') || under.closest('.card, .actionbar, .dialog')) { el.textContent = ''; el.classList.remove('on'); return; }
  const world = ui.world, game = ui.game;
  // At most three short lines: what it is, what it costs (or the one warning that matters), who holds it.
  const t = terrainAt(world, h);
  const place = placeAt(world, h);
  const u = unitAt(game, h);
  // The unit being planned against: the planner already says it all, so no box over the map repeats it (round 11
  // UX review: a stale hover box stayed beside the planner).
  if (u && ui.target === u.id) { el.textContent = ''; el.classList.remove('on'); return; }
  const seenU = u && visibleIds(ui).has(u.id) ? u : undefined;
  const rivers = new Set<string>();
  let open = 0;
  for (const n of neighbors(h, world.cols, world.rows)) {
    const r = riverBetween(world, h, n);
    if (r) { rivers.add(r); if (unbridgedRiver(world, game, h, n)) open++; }
  }
  const terrainLine = `${t.name}: costs ${t.moveCost} to enter${t.defenseShift ? `, defender +${t.defenseShift}` : ''}${rivers.size ? ` · river ${[...rivers][0]}${open ? ' (no bridge)' : ' (bridged)'}` : ''}`;
  let what = terrainLine;
  if (seenU) { const n = unitNums(world, game, seenU); what = `${seenU.name}: attack ${n.a} · defence ${n.d} · moves ${n.m}`; }
  else if (place) what = `${place.name}: ${place.vp} point${place.vp === 1 ? '' : 's'}`; // deadlines: the pennant line below
  let middle = seenU || place ? terrainLine : '';
  // Before a move: say what happens if the selected unit goes here (the most serious warning only).
  const sel = ui.selected ? game.units.find((x) => x.id === ui.selected) : undefined;
  if (sel && !u && (game.phase === 'move' || game.phase === 'exploit') && sel.movesLeft > 0 && reachableHexes(world, game, sel).has(hexKey(h))) {
    const warns: string[] = [];
    const cut = cutByMove(world, game, sel.id, h);
    if (cut.length) warns.push(`⚠ Cuts supply to ${cut.slice(0, 2).join(', ')}${cut.length > 2 ? ` +${cut.length - 2}` : ''}`);
    const home = sel.hex;
    sel.hex = h;
    const risk = danger(world, game, sel);
    sel.hex = home;
    if (risk) warns.push('⚠ In danger here');
    if (supplied0(world, game, sel.side).has(hexKey(h)) === false) warns.push('⚠ Out of supply here: half attack and moves');
    const foes = liveUnits(game, enemyOf(sel.side)).filter((e) => visibleIds(ui).has(e.id) && distance(e.hex, h) === 1);
    if (foes.length) {
      const blocked = world.rules.unitTypes[sel.type].exploits && foes.every((e) => unbridgedRiver(world, game, h, e.hex));
      warns.push(blocked ? '⚠ Could NOT attack from here: river, no bridge' : 'Next to the enemy: can attack from here');
    }
    if (warns.length) middle = warns[0];
  }
  // The danger layer (or the selected unit's gold hexes): how many seen enemy units can hit this hex next turn.
  const dz = !seenU || seenU.side === viewer(game) ? dangerAt(ui, h) : null;
  if (dz && (!middle.startsWith('⚠') || middle === '⚠ In danger here')) middle = `⚠ ${middle === '⚠ In danger here' ? 'In danger: ' : ''}${dangerText(dz)}`;
  if (seenU && game.phase === 'combat' && seenU.side !== viewer(game)) {
    const att = eligibleAttackers(world, game, seenU);
    if (att.length) {
      // Known results: the one result in words, never odds or rolls (round 11 review).
      const kf = isKnownGame(game) ? knownForecast(world, att, seenU, game, { viewer: viewer(game) }) : undefined;
      if (kf) middle = `Attack: ${kf.word}. Click to plan it.`;
      else {
        const p = previewCombat(world, att, seenU, game);
        const good = p.outcomes.filter((o) => o.result !== 'AL' && o.result !== 'NE').reduce((s, o) => s + o.chance, 0);
        middle = `Attack at ${p.columnLabel}: works ${good} in 6. Click to plan it.`;
      }
    }
  }
  const ctl = controlAt(world, game, h);
  const pen = place && !seenU ? pennantFor(world, game, place) : null;
  const parts = [what, pen ? `${pen.state === 'open' ? '⏱' : pen.state === 'met' ? '✓' : '✗'} ${pen.title}` : '', middle, ctl ? `Held by ${sideName(world, ctl)}` : ''].filter(Boolean);
  // With a unit selected, the hover note goes into the plate's last line instead of a box over the map.
  const plateLine = ui.root.querySelector('.ucard .uc-hover') as HTMLElement | null;
  if (plateLine) {
    const bits = middle.startsWith('⚠') ? [middle] : [seenU && seenU.id === ui.selected ? '' : what, middle].filter(Boolean);
    if (bits.length) plateLine.textContent = bits.join(' · ').slice(0, 90);
    else plateLine.innerHTML = plateLine.dataset.note ?? '';
    el.textContent = ''; el.classList.remove('on');
    return;
  }
  el.textContent = parts.join('\n');
  placeStatus(el as HTMLElement);
  el.classList.add('on');
}

// What each trait does, in a few words for the unit plate.
const TRAIT_SHORT: Record<string, string> = {
  thickArmour: 'Hasty attacks on it are 1 step worse',
  fuelHungry: "can't attack after moving more than 2 hexes",
  radio: 'no command delay: attacks right after moving',
  brittle: 'shaken when hit from the air, or when a neighbour breaks',
};

// The Stuka's real price now (it costs more after recent use), for the planner's Support hint.
export function stukaNote(world: World, game: GameState): string {
  const ini = world.rules.initiatives.find((i) => i.effect === 'airStrike' && i.side === 'german');
  if (!ini) return 'an air strike first';
  if (ini.oncePerGame && game.usedOnce.includes(ini.id)) return `${ini.name} is used up`;
  const c = orderCost(game, ini);
  return `a ${ini.name} on it in the Orders step first (${c} point${c === 1 ? '' : 's'} now)`;
}

// Known results: a probe never costs or wins a step, so its line says so.
export const styleText = (st: AttackStyle, known: boolean): string => known && st === 'probe'
  ? 'Probe: a careful look with no losses. Shows its traits, orders and any reserve beside it. Uses the attackers\' attack this turn.' : STYLE_TEXT[st];
export const STYLE_TEXT: Record<AttackStyle, string> = {
  hasty: 'Hasty: attack now. Attackers can advance and exploit.',
  prepared: 'Prepared: 1 step better and ignores thick armour, but no advance or exploit afterwards.',
  probe: 'Probe: a careful look. 1 in 6 the prober loses a step, 1 in 6 the defender pulls back. Shows its traits, orders and reserve.',
};

// Odds steps as a chip: +1 green, −1 red.
export const shiftChip = (n: number) => n ? `<b class="chip ${n > 0 ? 'up' : 'down'}">${n > 0 ? '+' : '−'}${Math.abs(n)}</b>` : '';
export const sortedMods = (mods: Modifier[]) =>
  [...mods].sort((a, b) => Math.abs(b.shift) - Math.abs(a.shift) || Number(b.chosen) - Number(a.chosen));

// What a side knows of a unit's character: training chevrons, traits (if known) and its defence order.
export function traitLine(game: GameState, u: Unit, me: Side): string {
  const parts: string[] = [];
  if (!traitsKnown(game, me, u)) parts.push('<span class="muted" title="Probe it, attack it, or stay next to it for a whole turn to find out.">traits unknown</span>');
  else for (const t of u.traits ?? []) parts.push(`<span class="trait" title="${TRAIT_TEXT[t].text}">${TRAIT_TEXT[t].icon} ${TRAIT_TEXT[t].name}</span>`);
  if (u.defenceOrder === 'standFast' && canStandFast(u) && orderKnown(game, me, u)) parts.push('<span class="trait" title="Stand fast: retreats become step losses; full combined arms ignores it.">🧱 Stand fast</span>');
  if (u.preparing && u.preparing.turn >= game.turn - 1) parts.push('<span class="trait" title="Getting ready for a Prepared attack next turn: 1 step better and ignores thick armour.">🎯 Preparing</span>');
  return parts.join(' ');
}

export function oddsInWords(world: World, p: ReturnType<typeof previewCombat>, known = false): string {
  const raw = world.rules.combat.columns[p.baseColumn].label;
  const a = half(p.attack), d = half(p.defense);
  // Shown strengths are rounded, so give the exact ratio too: 15.5 against 4.5 is 3.4 to 1, which is the 3:1 column.
  const ratio = p.defense > 0 ? ` (exactly ${(p.attack / p.defense).toFixed(1)} to 1)` : '';
  if (p.column === p.baseColumn) return `Strength ${a} against ${d}${ratio}: ${known ? `a ${raw} attack` : `odds ${raw}`}.`;
  return `Strength ${a} against ${d}${ratio} is ${raw}; the bonuses and penalties (see why) make it ${p.columnLabel} (${p.column > p.baseColumn ? 'better' : 'worse'}).`;
}

export function cantJoinReason(world: World, game: GameState, u: Unit, target: Unit): string {
  const t = world.rules.unitTypes[u.type];
  if (t.attackPerStep === 0) return 'only defends';
  if (u.preparing && u.preparing.turn === game.turn) return 'preparing an attack for next turn';
  if (u.hasAttacked) return 'already attacked this turn';
  if (unbridgedRiver(world, game, u.hex, target.hex)) return `can't attack across the ${riverBetween(world, u.hex, target.hex)} without a bridge`;
  return "can't join";
}

// One tip a turn on the player's own attacks, when a single choice would have moved the odds.
export function battleTip(ui: UI, o: CombatOutcome): string {
  const game = ui.game!;
  if (game.ai?.difficulty === 'hard' || ui.tipTurn === game.turn || o.style === 'probe') return '';
  const m = o.preview.modifiers;
  const has = (re: RegExp) => m.some((x) => x.shift < 0 && re.test(x.text));
  let tip = '';
  if (has(/thick armour/)) tip = 'A Prepared attack ignores thick armour and is 1 step better: in the Attack step, press Prepare for next turn.';
  else if (has(/fire plan/)) tip = game.side === 'german' ? 'A Stuka strike on it first cancels its fire plan (and lights Support).' : 'An attack after it has moved, or a Prepared one, avoids its fire plan.';
  else if (has(/Tanks alone/)) tip = 'Add infantry to the attack to remove the tanks-alone penalty.';
  else if (has(/Command delay/)) tip = 'Units that attack without moving first, or that prepared a turn ahead, avoid command delay.';
  else if (has(/reserve/)) tip = 'Attack a unit with no reserve beside it, or probe first to see where the reserves are.';
  if (tip) ui.tipTurn = game.turn;
  return tip;
}

export function renderLog(ui: UI): string {
  const game = ui.game!;
  return `<div class="card log"><div class="card-h">Battle log</div>${[...game.log].reverse().slice(0, 60).map((l) => `<div class="log-line"><span class="muted">T${l.turn}</span> ${l.text}</div>`).join('')}</div>`;
}

// ---------- clarity layer (round 10.5) ----------

// Since your last turn: the score change, at most three numbered lines (pinned on the map), a lesson, and the replay.
export function renderSince(ui: UI): string {
  const world = ui.world!, game = ui.game!, rep = report(ui);
  const s = rep?.since;
  if (!rep || !s || s.turn !== game.turn) return renderReport(ui);
  const S = marks(world, game);
  const ger = s.side === 'german';
  const scoreWord = ger ? `Score ${fmtPts(s.total)}` : `Germany ${fmtPts(s.total)}`;
  const change = s.delta ? `, ${s.delta > 0 ? 'up' : 'down'} ${Math.abs(s.delta)}` : ', no change';
  const tone = s.mine > 0 ? 'good' : s.mine < 0 ? 'bad' : '';
  const need = ger ? `you need +${S.germanVictoryAt} when turn ${world.scenario.turns} ends` : `keep Germany at ${fmtPts(S.alliedVictoryAt)} or less`;
  if (s.quiet) return `<div class="card since"><div class="card-h">Since your last turn${s.fromDate ? ` · ${s.fromDate} → ${s.toDate}` : ''}</div><div class="small">A quiet enemy turn: no enemy moves seen, and the score did not change (${scoreWord}).</div>${renderHqNotes(world, game, rep.logFrom, viewer(game))}${since1940(ui)}</div>`;
  if (s.lesson && !(s as { noted?: boolean }).noted) { noteLessonShown(s.lesson); (s as { noted?: boolean }).noted = true; }
  const steps = buildReplay(world, game, s.side, rep.logFrom, rep.moves, visibleIds(ui), rep.snap);
  // The enemy-turn film can play again until you act (round 11.16).
  const film = filmAllowed(ui) && game.phase === 'command' && !ui.undo.length && !!buildFilm(world, game, rep, s.side, visibleIds(ui));
  return `<div class="card since"><div class="card-h">Since your last turn${s.fromDate ? ` · ${s.fromDate} → ${s.toDate}` : ` · ${s.toDate}`}</div>
    <div class="since-score"><b>${scoreWord}${change}</b>${tone ? ` <span class="fy ${tone}">${tone === 'good' ? 'good' : 'bad'} for you</span>` : ''}${isGuided(ui) ? '' : `<div class="small muted">in the enemy's turn · ${need}</div>`}${projectText(world, game, ui.trail) ? `<div class="small since-proj">${projectText(world, game, ui.trail)}</div>` : ''}${since1940(ui)}</div>
    ${signatureMoment(world, game, rep.logFrom)}
    ${renderHqNotes(world, game, rep.logFrom, viewer(game))}
    <ol class="since-lines">${s.lines.map((l) => `<li class="${l.tone}">${l.n ? `<span class="pin-n ${l.tone}">${l.n}</span>` : '<span class="pin-n none">·</span>'}<div><b>${l.title}</b>${l.text ? ` · ${glossify(l.text)}` : ''}</div>${l.cost ? `<span class="cost-n ${l.cost < 0 ? 'bad' : 'good'}">${fmtPts(l.cost)}</span>` : ''}</li>`).join('')}</ol>
    ${s.extra.length ? `<div class="small muted">Also: ${s.extra.join('; ')}.</div>` : ''}
    ${s.lesson ? `<div class="lesson">💡 <b>Lesson:</b> ${LESSON_TEXT[s.lesson]} <span class="muted">(This fades once you have avoided it twice.)</span></div>` : ''}
    <div class="row">${film ? '<button class="primary" data-action="film-again">▶ Watch again</button>' : ''}${steps.length ? `<button${film ? '' : ' class="primary"'} data-action="replay">${film ? `Step by step (${steps.length})` : `▶ Replay on the map (${steps.length} step${steps.length > 1 ? 's' : ''})`}</button>` : ''}<button data-action="since-ok">Got it</button></div>
    <button class="link" data-action="full-log">${ui.fullLog ? 'Hide the full enemy log ▴' : 'Full enemy log ▸'}</button>
    ${ui.fullLog ? renderReport(ui, true) : ''}
  </div>`;
}

// Germany's pace against 1940 (round 11.14), keyed to the grey dots of the 1940 front on the map.
function since1940(ui: UI): string {
  if (isGuided(ui)) return '';
  const p = paceLine(ui.world!, ui.game!);
  return p ? `<div class="small since-1940${p.tone ? ` ${p.tone}` : ''}"><span class="f40-key" aria-hidden="true"></span>${p.text}</div>` : '';
}

// The replay bar: one step at a time, with a one-line cause and effect.
export function renderReplayBar(ui: UI): string {
  const world = ui.world!, game = ui.game!, r = ui.replay!;
  const st = r.steps[r.i];
  if (!st) return '';
  return `<div class="replay-bar card">
    <div class="rp-cap"><div class="card-h">Enemy turn · ${dateOf(world, game.turn)} · ${r.i + 1} of ${r.steps.length}</div><b>${st.title}</b>${st.caption ? `<div class="small">${glossify(st.caption)}</div>` : ''}</div>
    <div class="rp-btns"><button data-action="replay-prev" aria-label="Previous step" ${r.i === 0 ? 'disabled' : ''}>◀</button><button class="primary" data-action="replay-play" aria-label="${r.playing ? 'Pause' : 'Play'}">${r.playing ? '❚❚' : '▶'}</button><button data-action="replay-next" aria-label="Next step" ${r.i >= r.steps.length - 1 ? 'disabled' : ''}>▶|</button><button data-action="replay-end">Back to my turn</button></div>
  </div>`;
}

// Roll call: every unit of yours, still to act (▸) or done (✓), with a one-line reason. Hold marks a unit as done.
export function renderRollCall(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  const me = viewer(game);
  const rc = rollCall(world, game, me, visibleIds(ui), ui.hold);
  const phase = PHASES.find((p) => p.id === game.phase)!;
  // One line per unit: its icon and short name, then a status icon (to act, alone or cut off, held, done).
  // The reason shows on hover, and under the row for the selected unit.
  const status = (e: (typeof rc.operations)[number]['entries'][number]) => {
    if (e.warn && (e.status === 'act' || e.status === 'hold')) return ic(e.unit.inSupply ? 'warn' : 'cut', 14, 'st-warn', e.unit.inSupply ? 'alone: enemy can reach it' : 'out of supply');
    return { act: ic('advance', 14, 'st-act', 'still to act'), hold: ic('hand', 14, 'st-hold', 'held'), done: ic('check', 14, 'st-done', 'done'), idle: '<span class="st-idle">·</span>' }[e.status];
  };
  const row = (e: (typeof rc.operations)[number]['entries'][number]) => {
    const sel = ui.selected === e.unit.id;
    const why = `${e.unit.name}: ${e.reason}`.replace(/"/g, '&quot;');
    return `<div class="rc-row ${e.status} ${e.warn ? 'warn' : ''} ${sel ? 'sel' : ''} ${ui.group.has(e.unit.id) ? 'ingroup' : ''}" data-hl="units:${e.unit.id}" title="${why}">
      <button class="rc-unit" data-action="focus-unit" data-unit="${e.unit.id}">${typeIcon(e.unit.type, 15)}<b>${shortName(e.unit.name)}</b></button>
      <span class="rc-st">${status(e)}</span>
      ${e.status === 'act' || e.status === 'hold' ? `<button class="rc-hold ${e.status === 'hold' ? 'on' : ''}" data-action="hold" data-unit="${e.unit.id}" aria-label="${e.status === 'hold' ? 'Unhold' : 'Hold'}" title="${e.status === 'hold' ? 'Held: counts as done until it moves. Tap to let it count as still to act.' : 'Hold: count it as done until it moves, so nothing nags about it'}">${ic('hand', 13)}</button>` : '<span></span>'}
      ${sel && e.reason ? `<div class="rc-why">${e.reason}</div>` : ''}</div>`;
  };
  const ops = rc.operations.map((op) => {
    const active = op.entries.filter((e) => e.status === 'act' || e.status === 'hold');
    const rest = op.entries.filter((e) => e.status === 'done' || e.status === 'idle');
    return `<div class="rc-op">${rc.operations.length > 1 ? `<div class="rc-op-h">${op.name}</div>` : ''}${active.map(row).join('')}
      ${rest.length ? `<details class="rc-rest" ${active.length ? '' : 'open'}><summary class="small muted">${ic('check', 12)} ${rest.length} done</summary>${rest.map(row).join('')}</details>` : ''}</div>`;
  }).join('');
  return `<div class="card rollcall" data-budget="50" data-panel="rollcall"><div class="card-h">Roll call <span class="muted">${phase.label} · ${dateOf(world, game.turn)}</span>${game.phase === 'command' ? '' : `<span class="rc-count" title="${rc.toAct.length} of ${rc.total} units still to act">${ic('advance', 12)}${rc.toAct.length}/${rc.total}</span>`}</div>
    ${game.phase === 'command' ? '<div class="rc-sum muted">Units act from the Move step.</div>' : ''}
    ${ui.group.size ? `<div class="rc-group">${ic('boxSelect', 14)}<b>${ui.group.size} selected</b><button class="link" data-action="group-clear">Clear</button></div>` : ''}
    ${ops}
    ${rc.toAct.length ? '<div class="row"><button class="primary" data-action="next-unit">Next unit ▸ <span class="kbd">Tab</span></button></div>' : ''}</div>`;
}

// Objectives of yours that fall due at the end of this turn and are not held right now.
function dueNotHeld(world: World, game: GameState, me: Side) {
  const out: { label: string; missing: string[]; points: number }[] = [];
  for (const o of game.objectives ?? []) {
    if (o.side !== me || o.done || o.atEndOfTurn !== game.turn) continue;
    const held = (n: string) => { const p = world.scenario.places.find((x) => x.name === n); if (!p || game.owners[hexKey(p.hex!)] !== me) return false; if (!o.supplied) return true; const u = unitAt(game, p.hex!); return !!u && u.side === me && u.inSupply; };
    const missing = o.hold.filter((n) => !held(n));
    if (!objMet(o, held)) out.push({ label: o.label, missing, points: o.points });
  }
  return out;
}

export function endCheckItems(ui: UI) {
  const world = ui.world!, game = ui.game!;
  const me = viewer(game), seen = visibleIds(ui);
  const exposed = exposedUnits(world, game, me, seen).filter((x) => !isHeld(ui.hold, game, x.unit));
  const goals = dueNotHeld(world, game, me);
  const toAct = rollCall(world, game, me, seen, ui.hold, false).toAct;
  return { exposed, goals, toAct, any: exposed.length + goals.length + toAct.length > 0 };
}

// Before you end the turn: only what needs you. Each line can show the unit or step to the next one.
export function renderEndCheck(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  const me = viewer(game);
  const it = endCheckItems(ui);
  const a = aimOf(world, game, me);
  const lines: string[] = [];
  if (a.label && (a.status === 'on' || a.status === 'off')) lines.push(`<li class="${a.status === 'on' ? 'ec-ok' : 'ec-dot'}"><b>${a.label}</b> · your aim is ${a.status === 'on' ? 'on track' : `off track${a.missing.length ? `: ${a.missing.join(', ')} not held` : ''}`}.</li>`);
  for (const ex of it.exposed.slice(0, 3)) {
    const help = helpersFor(world, game, ex.unit.hex, me);
    lines.push(`<li class="ec-danger"><b>${ex.unit.name} is alone ${inTown(world, ex.unit.hex)}.</b> ${ex.threats.length} ${nationWord(world, ex.threats[0].side)} unit${ex.threats.length > 1 ? 's' : ''} can reach it next turn.${help.length ? ` ${help.slice(0, 2).map((h) => h.name).join(' or ')} can still reach it.` : ' Nothing of yours can reach it now: pull it back if it can still move.'} <button class="link" data-action="focus-unit" data-unit="${ex.unit.id}">Show ▸</button></li>`);
  }
  if (it.exposed.length > 3) lines.push(`<li class="ec-danger">${it.exposed.length - 3} more units are alone and in danger (red rings).</li>`);
  for (const g of it.goals) {
    const p = world.scenario.places.find((x) => x.name === g.missing[0]);
    lines.push(`<li class="ec-dot"><b>"${g.label}" is due now:</b> ${g.missing.join(', ')} not held (${fmtPts(g.points)} if it were). ${p ? `<button class="link" data-action="focus-hex" data-hex="${p.hex![0]},${p.hex![1]}">Show ▸</button>` : ''}</li>`);
  }
  if (it.toAct.length) lines.push(`<li class="ec-dot"><b>${it.toAct.length} unit${it.toAct.length > 1 ? 's' : ''} can still move:</b> ${it.toAct.slice(0, 3).map((e) => e.unit.name).join(', ')}${it.toAct.length > 3 ? '…' : ''}. <button class="link" data-action="next-unit">Next unit ▸</button></li>`);
  return `<div class="card endcheck"><div class="card-h">Before you end ${dateOf(world, game.turn)}</div>
    ${it.any ? `<ul class="ec-lines">${lines.join('')}</ul>` : '<div class="small">All clear now.</div>'}
    <div class="row">${it.any ? '<button class="primary" data-action="end-back">Go back</button><button data-action="end-anyway">End turn anyway</button>' : '<button class="primary" data-action="end-anyway">End turn</button><button data-action="end-back">Go back</button>'}</div>
    <div class="small muted">Shown only when something needs you. Hold a unit in the roll call to stop it counting.</div></div>`;
}

// Plain words for an odds factor, for the planner and the result card.
// Hover help for a planner factor: what it is and how to change it (path to 10: "hover help on every planner
// modifier"). The engine's own text often already says how to beat it, in brackets; then only the what is added.
const MOD_HELP: Record<string, string> = {
  terrain: 'Ground favours the defender. Attack it on open ground, or go round.',
  river: 'Rivers favour the defender. Cross at a bridge or build a pontoon (Orders), or attack from the same bank.',
  supply: 'A unit cut off from its supply roads is weaker. Get behind it to cut them.',
  air: 'Air support. Play an air strike (Orders) before you attack.',
  order: 'An order you played this turn (Orders step).',
  plan: 'From your secret plan or a turning-point card.',
  arms: 'Tanks and infantry attacking together do better; tanks alone in towns, forests and hills do worse.',
  reserve: 'A reserve beside the defender joins an attack that would succeed and takes the first loss. Air reconnaissance or a probe finds it.',
  support: 'A defender holding a city or town with a friendly fighting unit beside it is harder to shift. Attack a unit standing alone.',
  trait: 'Something about this unit: its armour or morale.',
  doctrine: 'How the armies fought in 1940: German radios against Allied command delay and fire plans.',
  style: 'A Prepared attack is declared a turn ahead and hits harder.',
  cap: 'However much stacks up, an attack moves only a few steps either way.',
  note: 'Already counted in the strength numbers.',
};
export function modHelp(m: Modifier): string {
  const own = /\([^)]*\)\s*$/.test(m.text);
  const step = m.shift ? ` Each + or − is one step on the result.` : '';
  return own && m.kind !== 'cap' ? `${step.trim()}` : `${MOD_HELP[m.kind] ?? ''}${step}`.trim();
}
export const modTitle = (m: Modifier): string => `${plainMod(m)}.${modHelp(m) ? ` ${modHelp(m)}` : ''}`.replace(/\.\./g, '.').replace(/"/g, '&quot;');

export function plainMod(m: Modifier): string {
  const cap = m.text.match(/^(Penalties|Bonuses) capped: at most (\d+) steps (worse|better) in total \((\d+) ignored\)/);
  if (cap) return cap[1] === 'Penalties'
    ? `Penalties capped: however much is against an attack, the odds never get more than ${cap[2]} steps worse. ${cap[4]} penalty step${cap[4] === '1' ? '' : 's'} did not count, which helps you.`
    : `Bonuses capped: the odds never get more than ${cap[2]} steps better. ${cap[4]} bonus step${cap[4] === '1' ? '' : 's'} did not count.`;
  return m.text.replace(/: odds (\d+) steps? (better|worse)/, '').replace(/^./, (c) => c.toUpperCase());
}
