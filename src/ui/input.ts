import { cmdAction, cmdClickHex, cmdOpenArmy, cmdStage, go, setCmdHooks } from './commander-ui';
import { commanderAvailable, commanderPlans, opsFromPlan } from './commander';
import { checkForUpdate, dismissNewBuild, startUpdateChecks } from './update-check';
import { hqNotes } from './hq-note';
import { frontOn, openArmy, setFrontPref } from './front';
import { type CombatOutcome, RESULT_TEXT, attackStrength, defenseStrength, eligibleAttackers, knownForecast, previewCombat } from '../engine/combat';
import {
  advanceAfterCombat, attack, availableInitiatives, cloneState, initiativeTargets, moveUnit, newGame, nextPhase,
  controlAt, orderCost, playInitiative, pontoonEdges, pursueAfterCombat, reachableHexes, score, stepPoints, visibleEnemies,
} from '../engine/game';
import { reserveBlock, setReserve } from '../engine/reserves';
import { detachGarrison, markPreparing, rejoin } from '../engine/tactics';
import { type Hex, distance, hexKey, neighbors, sameHex } from '../engine/hex';
import { unitMaxMoves } from '../engine/movement';
import { cutByMove, cutOffReason, depotHexes, supplyPath, suppliedHexes } from '../engine/supply';
import type { GameState, Intent, Initiative, Objective, Place, Side, Unit } from '../engine/types';
import { cardDef, keptOut, planOf, resolveCard } from '../engine/plans';
import {
  type World, edgeKey, enemyOf, hasEffect, liveUnits, lonLatToHex, placeAt, riverBetween, terrainAt, unbridgedRiver, unitAt,
} from '../engine/world';
import { type AiReport, autoMoveQuiet, moveGroup, playerLevel, quietUnits, runAiTurn } from '../engine/ai';
import { UNIT_ICONS } from './icons';
import { addArrow, cancelArrow, runArrowAttacks, runArrowMoves, tidyArrows } from '../engine/arrows';
import { GUIDED_ALLIES_ID, GUIDED_ID, SCENARIOS, hasGuided, hasGuidedAllies } from './scenarios';
import europeJson from '../data/europe-context.json';

import { type Report, UI, clampPan, clearUndo, dateOf, humanSide, isKnownGame, isPhone, keepCenter, exportSave, load, loadNotice, minZoom, pushUndo, readSave, report, resetSelection, save, steadyPick, stopPursuit, viewer, visibleIds } from './core';
import { attackWarning, whyCantAttack } from './map';
import { ScoreRow, townName, cardHeld, cardOpen, endCheckItems, render, renderStatus, scoreDiff, scoreRows } from './panels';
import { buildReplay, buildSince, exposedUnits, forMe, isHeld, noteAvoided, rollCall, snapSince, threatsTo } from './clarity';
import { drawFocus } from './focus';
import { canPreview, previewKey } from './move-preview';
import { forgetPlan, notePlans } from './plan-vs';
import { endStudy, showStudy, startStudy, studyLine, studyStep } from './study';
import { endFilm, filmPref, setFilmPref, startFilm } from './film';
import { hqCanMove, isHq } from './hq';
import { isMuted, moveCue, orderCue, play, playReveal, quietFrame, setBusVolume, setMuted, setVolume } from './sfx';
import { canRestart, clearTurns, goBackTo, loadTurns, pinTurnStart, restartsAfterRecon, turnsBack } from './turns';
import { beatNow, guideClick, isGuided, startGuide } from './guide';
import { keepInvite, readInvite, shareChallenge } from './challenge';
import { pickOptions } from './options';
import { FLIP_HOLD, FLIP_TURN, pursuitTargets, restartFlip } from './known-ui';
import { type CoachStep, coachActed, markCoachSeen, resetCoach } from './known-coach';
import { freeOrders } from './orders';
// Two players on one device: a reloaded or imported game opens on the pass-the-device cover, so nobody sees the other
// side's plan, aim or reserves (round 13 bug).
const coverOnLoad = (g: GameState) => !g.ai && !g.gameOver;

export function startApp(root: HTMLElement): void {
  const saved = load();
  loadTurns(saved?.world.scenario.id ?? null, saved?.game ?? null);
  const ui: UI = {
    root, world: saved?.world ?? null, game: saved?.game ?? null, selected: null, target: null, attackers: new Set(), attackStyle: null,
    lastOutcome: saved?.lastOutcome ?? null, undo: saved?.undo ?? [], fog: true, showSupply: false, overlay: saved?.planPick ? 'plan' : saved ? (coverOnLoad(saved.game) ? 'handoff' : null) : 'start', menu: false, log: false,
    key: false, targeting: null, notice: loadNotice, hoverHex: null, zoom: (saved && SCENARIOS.find((s) => s.id === saved.world.scenario.id)?.zoom) || 3.2, scroll: null, confirmNew: false,
    hold: saved?.hold ?? null, guide: saved?.guide ?? null, trail: saved?.trail ?? {}, challenge: saved?.challenge ?? null, invite: readInvite(),
    planFit: saved?.planPick ? 'all' : null,
    pick: { scn: null, side: 'german', difficulty: 'normal' }, aiReport: saved?.aiReport ?? null, aiQueued: false, reviewing: false, tutorial: saved?.tutorial ?? null, confirmSkip: false, ghosts: new Map(), panels: localStorage.getItem('ww2-panels') !== 'off', scoreOpen: false, cards: {}, europe: false, group: new Set(), arrowMode: null,
  };
  // Commander play hands the enemy turn and the redraw back here.
  setCmdHooks({ queueAi, render });
  // A pursuit left open when the page closed comes back (the engine keeps state.pursuit; round 11 bug report).
  const pg = ui.game;
  if (pg?.pursuit && pg.phase === 'combat' && pg.side === viewer(pg)) {
    const p = pg.pursuit;
    ui.pursuer = pg.units.find((x) => x.onMap && x.side === p.side && x.hex[0] === p.hex[0] && x.hex[1] === p.hex[1])?.id ?? null;
    if (ui.pursuer && !pursuitTargets(ui).length) stopPursuit(ui);
  }
  // Someone opened a challenge link: the start screen shows it first, even over a game in progress.
  if (ui.invite) ui.overlay = 'start';
  // The guided battle's rails: a click off the coach's spot is refused (and the bubble says where to tap).
  root.addEventListener('click', (e) => {
    const r = guideClick(ui, e);
    if (r === 'flag' && !(e.target as Element).closest('[data-action]')) setTimeout(() => { save(ui); render(ui); });
  }, true);
  root.addEventListener('click', (e) => onClick(ui, e));
  root.addEventListener('change', (e) => onChange(ui, e));
  // Escape backs out of whatever is open: a picking mode, a help screen, the Europe view, then the selection.
  window.addEventListener('keydown', (e) => {
    // On a guided beat with rails, keys don't act (the coach asks for one tap at a time).
    if (beatNow(ui)?.rails && !e.ctrlKey && !e.metaKey) return;
    // Tab: jump to the next unit still to act.
    if (e.key === 'Tab' && !e.altKey && !e.ctrlKey && !e.metaKey && ui.game && !ui.overlay && !(e.target as Element)?.closest?.('input, textarea, select')) {
      const g = ui.game;
      if (g.side === viewer(g) && !g.gameOver && g.phase !== 'command') { e.preventDefault(); nextUnit(ui); save(ui); render(ui); }
      return;
    }
    // R: Hold in reserve / release for the selected unit (known results), so the keyboard reaches it too (Tab is taken).
    if ((e.key === 'r' || e.key === 'R') && !e.altKey && !e.ctrlKey && !e.metaKey && ui.game && !ui.overlay && !(e.target as Element)?.closest?.('input, textarea, select')) {
      const btn = ui.root.querySelector('.ucard [data-action="reserve"]:not([disabled]), .actionbar [data-action="reserve"]:not([disabled])');
      if (btn) { e.preventDefault(); handleAction(ui, 'reserve', btn); save(ui); render(ui); }
      return;
    }
    if (e.key !== 'Escape') return;
    if (ui.overlay === 'plan' && ui.planLook) { ui.planLook = null; ui.planFit = 'all'; }
    else if (ui.reading) { ui.reading = false; }
    else if (ui.cabinet) { ui.cabinet = false; }
    else if (ui.film) endFilm(ui);
    else if (ui.replay) { stopReplay(ui); }
    else if (ui.studyView) endStudy(ui);
    else if (ui.moreOpen) ui.moreOpen = false;
    else if (ui.endCheck) ui.endCheck = false;
    else if (ui.pursuer) { stopPursuit(ui); ui.notice = null; }
    else if (ui.detachMode) { ui.detachMode = null; ui.notice = null; }
    else if (ui.boxMode) { ui.boxMode = false; ui.notice = null; }
    else if (ui.arrowMode || ui.targeting) { ui.arrowMode = null; ui.targeting = null; ui.orderPin = null; }
    else if (ui.hlPin || ui.orderPin) { ui.hlPin = null; ui.orderPin = null; }
    else if (ui.overlay === 'howto' || ui.overlay === 'report') ui.overlay = null;
    else if (ui.europe) ui.europe = false;
    else if (ui.menu) ui.menu = false;
    else { resetSelection(ui); ui.notice = null; }
    render(ui);
  });
  root.addEventListener('mousedown', () => { root.querySelector('#status')?.classList.remove('on'); });
  root.addEventListener('mouseleave', () => { mouse = { x: -999, y: -999 }; ui.hoverHex = null; root.querySelector('#status')?.classList.remove('on'); });
  root.addEventListener('mousemove', (e) => {
    const el = root.querySelector('#status') as HTMLElement | null;
    if (!el) return;
    mouse = { x: e.clientX, y: e.clientY };
    // Never cover a panel or button with the map tooltip.
    if ((e.target as Element).closest('.card, .actionbar, .dialog, .zoom, .topbar')) { el.classList.remove('on'); return; }
    placeStatus(el);
  });
  root.addEventListener('mouseover', (e) => {
    const el = (e.target as Element).closest('[data-hex]');
    const hex = el ? (el.getAttribute('data-hex')!.split(',').map(Number) as Hex) : null;
    if ((hex && ui.hoverHex && sameHex(hex, ui.hoverHex)) || (!hex && !ui.hoverHex)) return;
    ui.hoverHex = hex;
    // A unit's full nameplate shows while the pointer is on it, raised above the other plates.
    root.querySelectorAll('.uplate.hov').forEach((p) => p.classList.remove('hov'));
    const plate = hex ? root.querySelector(`.uplate[data-hex="${hex.join(',')}"]`) : null;
    if (plate) { plate.classList.add('hov'); plate.parentNode!.appendChild(plate); }
    renderStatus(ui);
  });
  // Hover-to-map: anything marked data-hl lights the map; so does an enemy unit (odds) or an order's target.
  root.addEventListener('mouseover', (e) => {
    const key = hoverKey(ui, e.target as Element);
    if (key === (ui.hlHover ?? null)) return;
    ui.hlHover = key;
    drawFocus(ui);
  });
  root.addEventListener('mouseleave', () => { if (ui.hlHover) { ui.hlHover = null; drawFocus(ui); } });
  let sampleAt = 0;
  // The Menu's volume slider changes the setting as it moves, without redrawing the screen under the pointer.
  root.addEventListener('input', (e) => {
    const el = e.target as HTMLInputElement;
    if (el.dataset.sound === 'volume') setVolume(Number(el.value) / 100);
    else if (el.dataset.sound === 'sfx' || el.dataset.sound === 'music' || el.dataset.sound === 'ambience') {
      setBusVolume(el.dataset.sound, Number(el.value) / 100);
      // A short sample while the effects slider moves, so the level can be heard (at most 4 a second).
      if (el.dataset.sound === 'sfx' && Date.now() - sampleAt > 250) { sampleAt = Date.now(); play('select'); }
    }
  });
  setupPan(ui);
  // Re-draw when entering or leaving full screen, or when the window changes size, so the map fills it.
  document.addEventListener('fullscreenchange', () => { ui.zoom = Math.max(ui.zoom, minZoom(ui)); render(ui); });
  window.addEventListener('resize', () => { const z = minZoom(ui); if (ui.zoom < z) { ui.zoom = z; render(ui); } });
  render(ui);
  if (ui.game?.ai?.side === ui.game?.side && !ui.game?.gameOver && !ui.overlay) queueAi(ui);
  // For scripted checks only: ?debug in the address exposes the screen state.
  if (location.search.includes('debug')) (window as any).__ww2 = { ui, render: () => render(ui), moveUnit, attack, nextPhase, advanceAfterCombat, cloneState, checkForUpdate };
  startUpdateChecks(() => render(ui));
}

// Selects the next unit still to act (units near the enemy and in danger first) and centres the map on it.
export function nextUnit(ui: UI) {
  const world = ui.world!, game = ui.game!;
  const list = rollCall(world, game, viewer(game), visibleIds(ui), ui.hold, false).toAct;
  if (!list.length) { ui.notice = 'Every unit has acted or is on Hold.'; return; }
  const i = list.findIndex((e) => e.unit.id === ui.selected);
  const e = list[(i + 1) % list.length];
  ui.group.clear();
  ui.target = null;
  ui.selected = e.unit.id;
  ui.centerOn = e.unit.hex;
}

// What the pointer is over that should light the map: a [data-hl] element, an enemy unit in Move/Attack (odds if
// everyone who can reach it joins), or a target hex while an order is being aimed.
export function hoverKey(ui: UI, el: Element): string | null {
  const hl = el.closest('[data-hl]')?.getAttribute('data-hl');
  if (hl) return hl;
  const game = ui.game, world = ui.world;
  if (!game || !world || game.gameOver || game.side !== viewer(game) || ui.overlay || ui.replay || ui.film) return null;
  const hexEl = el.closest('[data-hex]');
  if (!hexEl) return null;
  const hex = hexEl.getAttribute('data-hex')!.split(',').map(Number) as Hex;
  if (ui.targeting) return `order:${ui.targeting}@${hex[0]},${hex[1]}`;
  if (game.phase !== 'move' && game.phase !== 'combat' && game.phase !== 'exploit') return null;
  if (ui.target || ui.lastOutcome) return null;
  const hq = ui.selected ? game.units.find((x) => x.id === ui.selected) : undefined;
  if (isHq(world, hq) && hq.side === game.side && hqCanMove(game, hq) && reachableHexes(world, game, hq).has(hexKey(hex))) return `hqmove:${hq.id}@${hex[0]},${hex[1]}`;
  // Round 11.12: any other unit of yours previews the move (supply line, enemy reach, who gets cut off).
  if (canPreview(world, game, hq, hex)) return previewKey(hq!, hex);
  const u = unitAt(game, hex);
  if (u && u.side !== viewer(game) && visibleIds(ui).has(u.id)) return `foe:${u.id}`;
  return null;
}

let replayTimer: ReturnType<typeof setInterval> | null = null;
function stopReplay(ui: UI) {
  if (replayTimer) clearInterval(replayTimer);
  replayTimer = null;
  ui.replay = null;
  ui.dock = 'report';
}
// A replay step comes on screen: your hidden reserve's step turns its "?" over again, with its sound.
function onReplayStep(ui: UI) {
  const s = ui.replay?.steps[ui.replay.i];
  if (s?.kind !== 'reserve') return;
  restartFlip(s);
  playReveal(true, FLIP_HOLD + FLIP_TURN / 3);
}
function playReplay(ui: UI) {
  if (replayTimer) clearInterval(replayTimer);
  replayTimer = setInterval(() => {
    const r = ui.replay;
    if (!r || !r.playing) { if (replayTimer) clearInterval(replayTimer); replayTimer = null; return; }
    if (r.i < r.steps.length - 1) { r.i++; ui.centerOn = r.steps[r.i].hex; onReplayStep(ui); }
    else { r.playing = false; if (replayTimer) clearInterval(replayTimer); replayTimer = null; }
    render(ui);
  }, 2800);
}

export let mouse = { x: -999, y: -999 };
export function placeStatus(el: HTMLElement) {
  // Keep clear of the right-hand panel when it is showing something (attack planner, coach, score).
  // Measured, not guessed: the right column's cards can be wider than 330 px.
  const col = document.querySelector('.right-col.busy') as HTMLElement | null;
  const cards = col ? Array.from(col.children).map((c) => c.getBoundingClientRect()).filter((r) => r.width > 0) : [];
  const right = cards.length ? window.innerWidth - Math.min(...cards.map((r) => r.left)) + 8 : 0;
  const w = el.offsetWidth || 380, h = el.offsetHeight || 50;
  const fits = mouse.x + 18 + w < window.innerWidth - right;
  const x = fits ? mouse.x + 18 : Math.max(8, mouse.x - 18 - w), y = mouse.y + 20 > window.innerHeight - 140 ? mouse.y - 110 : mouse.y + 20;
  // Round 11.8: never over the selected unit, the target or the attackers (g.unit.keep). Try the four corners
  // around the pointer, nearest first; if every one covers them, keep the usual spot.
  const keep = Array.from(document.querySelectorAll('g.unit.keep .ua-body')).map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0);
  const clear = (px: number, py: number) => px >= 8 && px + w <= window.innerWidth - right - 4 && py >= 56 && py + h <= window.innerHeight - 8
    && keep.every((r) => px + w <= r.left || px >= r.right || py + h <= r.top || py >= r.bottom);
  const spots: [number, number][] = [[x, y], [mouse.x + 18, mouse.y + 20], [mouse.x - 18 - w, mouse.y + 20], [mouse.x + 18, mouse.y - 20 - h], [mouse.x - 18 - w, mouse.y - 20 - h]];
  const [bx, by] = keep.length ? spots.find(([px, py]) => clear(px, py)) ?? [x, y] : [x, y];
  el.style.transform = `translate(${bx}px, ${by}px)`;
}

// Drag the map to pan; a short click still counts as a click.
// Box select: Shift-drag, or the Select button then drag, or on a tablet press and hold then drag. Every unit of
// yours inside the box that can still move joins the group (Move and Exploit steps).
export let dragged = false;
export function setupPan(ui: UI) {
  let start: { x: number; y: number; left: number; top: number } | null = null;
  let box: { x: number; y: number; el: HTMLElement } | null = null;
  let press: ReturnType<typeof setTimeout> | null = null;
  const canBox = () => { const g = ui.game; return !!g && !g.gameOver && g.side === viewer(g) && (g.phase === 'move' || g.phase === 'exploit') && !ui.overlay && !ui.replay; };
  const startBox = (x: number, y: number) => {
    const el = document.createElement('div');
    el.className = 'selbox';
    Object.assign(el.style, { left: `${x}px`, top: `${y}px`, width: '0px', height: '0px' });
    ui.root.appendChild(el);
    box = { x, y, el };
    start = null;
    dragged = false;
  };
  const stopPress = () => { if (press) clearTimeout(press); press = null; };
  ui.root.addEventListener('pointerdown', (e) => {
    const wrap = (e.target as Element).closest('.mapwrap') as HTMLElement | null;
    if (!wrap || e.button !== 0) return;
    if (canBox() && (e.shiftKey || ui.boxMode)) { startBox(e.clientX, e.clientY); return; }
    start = { x: e.clientX, y: e.clientY, left: wrap.scrollLeft, top: wrap.scrollTop };
    dragged = false;
    if (e.pointerType === 'touch' && canBox()) {
      const at = { x: e.clientX, y: e.clientY };
      press = setTimeout(() => { press = null; if (!dragged) { startBox(at.x, at.y); navigator.vibrate?.(15); } }, 450);
    }
  });
  // Wheel zoom (round 13 UX: the wheel only panned). A mouse wheel notch or a trackpad pinch (which the browser
  // sends as a wheel event with Ctrl) zooms about the pointer; a two-finger trackpad swipe still pans.
  let wheelZoom: { f: number; x: number; y: number } | null = null;
  ui.root.addEventListener('wheel', (e) => {
    const wrap = (e.target as Element).closest('.mapwrap') as HTMLElement | null;
    if (!wrap || !ui.game || ui.overlay) return;
    // The wheel and two-finger swipes scroll the map, as they always did (Rob: zooming on the wheel spoiled browsing
    // the map, and fast trackpad swipes looked like wheel notches). Pinch (ctrl+wheel, also Ctrl or Cmd with the wheel)
    // zooms about the pointer; so do the + and - buttons, about the centre.
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const f = e.deltaMode === 1 ? (e.deltaY < 0 ? 1.25 : 1 / 1.25) : Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * 0.01);
    const r = wrap.getBoundingClientRect();
    const queued = !!wheelZoom; // a frame is already queued: it takes the combined zoom
    wheelZoom = { f: (wheelZoom?.f ?? 1) * f, x: e.clientX - r.left, y: e.clientY - r.top };
    if (queued) return;
    requestAnimationFrame(() => {
      const w = ui.root.querySelector('.mapwrap') as HTMLElement | null, wz = wheelZoom;
      wheelZoom = null;
      if (!w || !wz) return;
      const z = Math.min(7, Math.max(minZoom(ui), ui.zoom * wz.f)), k = z / ui.zoom;
      if (Math.abs(k - 1) < 0.001) return;
      ui.scroll = { left: (w.scrollLeft + wz.x) * k - wz.x, top: (w.scrollTop + wz.y) * k - wz.y };
      ui.zoom = z;
      render(ui);
    });
  }, { passive: false });
  // While a box is being drawn with a finger, the page must not scroll.
  ui.root.addEventListener('touchmove', (e) => { if (box) e.preventDefault(); }, { passive: false });
  ui.root.addEventListener('contextmenu', (e) => { if (box || press) e.preventDefault(); });
  window.addEventListener('pointermove', (e) => {
    if (box) {
      const x = Math.min(box.x, e.clientX), y = Math.min(box.y, e.clientY), w = Math.abs(e.clientX - box.x), h = Math.abs(e.clientY - box.y);
      if (w + h > 8) dragged = true;
      Object.assign(box.el.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
      return;
    }
    if (!start) return;
    const wrap = ui.root.querySelector('.mapwrap') as HTMLElement | null;
    if (!wrap) return;
    const dx = e.clientX - start.x, dy = e.clientY - start.y;
    if (!dragged && Math.hypot(dx, dy) < 6) return;
    stopPress();
    dragged = true;
    wrap.scrollLeft = start.left - dx;
    wrap.scrollTop = start.top - dy;
    clampPan(ui, wrap);
  });
  window.addEventListener('pointercancel', () => { stopPress(); start = null; if (box) { box.el.remove(); box = null; } });
  window.addEventListener('pointerup', (e) => {
    stopPress();
    start = null;
    if (!box) return;
    const r = { x1: Math.min(box.x, e.clientX), y1: Math.min(box.y, e.clientY), x2: Math.max(box.x, e.clientX), y2: Math.max(box.y, e.clientY) };
    box.el.remove();
    box = null;
    const game = ui.game;
    if (!dragged || !game || !canBox()) return;
    const before = ui.group.size;
    ui.root.querySelectorAll('g.unit.mine').forEach((g) => {
      const b = g.getBoundingClientRect();
      const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
      if (cx < r.x1 || cx > r.x2 || cy < r.y1 || cy > r.y2) return;
      const hex = g.getAttribute('data-hex')!.split(',').map(Number) as Hex;
      const u = unitAt(game, hex);
      if (u && u.movesLeft > 0 && !ui.world!.rules.unitTypes[u.type].hq) ui.group.add(u.id);
    });
    if (ui.selected && ui.group.size) { ui.group.add(ui.selected); ui.selected = null; }
    ui.boxMode = false;
    const added = ui.group.size - before;
    ui.notice = added ? "Click a hex to move them together, or press Esc to clear." : 'No units of yours that can still move were inside the box.';
    if (added) play('select'); else play('denied');
    render(ui);
  });
}

export function startScenario(ui: UI, id: string, seed?: number, plan?: string) {
  endStudy(ui);
  ui.ghosts.clear();
  ui.tutorial = null;
  ui.challenge = null;
  ui.challengeLink = null;
  const entry = SCENARIOS.find((s) => s.id === id)!;
  ui.world = entry.make();
  const p = ui.pick;
  const aiSide: Side = p.side === 'german' ? 'allied' : 'german';
  // The player's plan is their pick; the computer picks its own in secret (always the historical one on Easy).
  const plans = plan && p.side !== 'both' ? { [p.side]: plan, [aiSide]: 'auto' } as Partial<Record<Side, string>> : undefined;
  ui.game = newGame(ui.world, seed, p.side === 'both' ? undefined : { side: aiSide, difficulty: p.difficulty }, plans, pickOptions(p));
  clearTurns();
  ui.trail = {};
  ui.verdictAll = false;
  ui.aiReport = null;
  ui.reviewing = false;
  ui.undo = [];
  ui.lastOutcome = null;
  ui.targeting = null;
  ui.scroll = null;
  ui.zoom = entry.zoom;
  resetSelection(ui);
  // The briefing sits on the plan screen; only games without plans (two players) show it on its own.
  ui.overlay = plan ? null : 'briefing';
  ui.centerOn = startView(ui.world, ui.game);
}

// Open on your own army: the middle of your tanks (or all your units), not the scenario's focus.
function startView(world: World, game: GameState): Hex | null {
  if (!game.ai) return null;
  const me = humanSide(game);
  const own = liveUnits(game, me).filter((u) => !world.rules.unitTypes[u.type].hq);
  const fast = own.filter((u) => world.rules.unitTypes[u.type].exploits);
  const pick = fast.length >= 2 ? fast : own;
  if (!pick.length) return null;
  // The thickest cluster: the unit with the most of the others within 5 hexes (the Ardennes, not Holland).
  const best = [...pick].sort((a, b) => pick.filter((u) => distance(u.hex, b.hex) <= 5).length - pick.filter((u) => distance(u.hex, a.hex) <= 5).length)[0];
  const near = pick.filter((u) => distance(u.hex, best.hex) <= 5);
  const c = near.reduce((a, u) => [a[0] + u.hex[0], a[1] + u.hex[1]], [0, 0]);
  return [Math.round(c[0] / near.length), Math.round(c[1] / near.length)];
}

export function onChange(ui: UI, e: Event) {
  const input = e.target as HTMLInputElement;
  if (input.dataset.attacker) {
    if (input.checked) ui.attackers.add(input.dataset.attacker);
    else ui.attackers.delete(input.dataset.attacker);
    render(ui);
  }
  if (input.id === 'import-file' && input.files?.[0]) {
    input.files[0].text().then((text) => {
      const r = readSave(text);
      if ('problem' in r) ui.notice = r.problem;
      else {
        ui.notice = null;
        ui.world = r.entry.make();
        ui.game = r.game;
        clearTurns();
        ui.trail = {};
        ui.undo = [];
        // Round 13 bugs: a save made on the plan screen reopens the plan pick, a two-player save lands on the cover,
        // and if it is the computer's turn the computer plays it (the human never gets its phases).
        const planPick = (r.data as { planPick?: unknown }).planPick === true;
        ui.overlay = planPick ? 'plan' : coverOnLoad(r.game) ? 'handoff' : null;
        ui.planFit = planPick ? 'all' : null;
        ui.aiReport = null;
        resetSelection(ui);
        save(ui);
        if (!ui.overlay && r.game.ai?.side === r.game.side && !r.game.gameOver) queueAi(ui);
      }
      render(ui);
    });
  }
}

export let lastClick: { key: string; t: number } | null = null;

export function onClick(ui: UI, e: MouseEvent) {
  const el = e.target as Element;
  const action = el.closest('[data-action]')?.getAttribute('data-action');
  if (action) {
    handleAction(ui, action, el);
    save(ui);
    render(ui);
    return;
  }
  const hexEl = el.closest('[data-hex]');
  if (!hexEl || dragged || !ui.world || !ui.game || ui.game.gameOver || ui.overlay) return;
  // Right after a turning-point choice, a second click of a double-click must not land on the map.
  if (ui.clickGuard && Date.now() < ui.clickGuard) return;
  if (ui.replay) return;
  if (ui.film) { endFilm(ui); render(ui); return; } // a click on the map ends the film, and does nothing else
  const hex = hexEl.getAttribute('data-hex')!.split(',').map(Number) as Hex;
  // A double-click is two clicks on the same hex in quick succession (the map redraws between them,
  // so the browser's own dblclick event never arrives).
  const now = Date.now(), key = hexKey(hex);
  const dbl = lastClick && lastClick.key === key && now - lastClick.t < 450;
  lastClick = dbl ? null : { key, t: now };
  if (dbl && !e.shiftKey) {
    const u = unitAt(ui.game, hex);
    if (u && u.side === ui.game.side && u.side === viewer(ui.game)) { selectFormation(ui, hex); return; }
  }
  if (e.shiftKey && groupToggle(ui, hex)) { render(ui); return; }
  clickHex(ui, hex);
  save(ui);
  render(ui);
}

// Shift-click one of your units to add it to (or take it out of) a group.
export function groupToggle(ui: UI, hex: Hex): boolean {
  const game = ui.game!;
  const u = unitAt(game, hex);
  if (!u || u.side !== game.side || u.side !== viewer(game) || (game.phase !== 'move' && game.phase !== 'exploit')) return false;
  if (ui.selected && ui.selected !== u.id) ui.group.add(ui.selected);
  ui.selected = null;
  if (ui.group.has(u.id)) ui.group.delete(u.id); else ui.group.add(u.id);
  return true;
}

// Double-click a unit: pick it and every unit of yours linked to it within 2 hexes, a whole formation.
// Your units that could attack a hex (or a unit next to it) this turn, judged before anyone has moved.
export function attackersInReach(world: World, game: GameState, target: Hex): string[] {
  const s = cloneState(game);
  s.phase = 'move';
  const out: string[] = [];
  const goals = [target, ...neighbors(target, world.cols, world.rows)].filter((h) => { const e = unitAt(s, h); return e && e.side !== s.side; });
  for (const u of liveUnits(s, s.side)) {
    const t = world.rules.unitTypes[u.type];
    if (t.hq || !t.attackPerStep || t.movement === 0) continue;
    u.movesLeft = unitMaxMoves(world, u, s);
    const spots = [u.hex, ...[...reachableHexes(world, s, u).values()].map((x) => x.hex)];
    const can = goals.some((g) => spots.some((h) => distance(h, g) === 1 && !(t.exploits && world.rules.river.mechanizedNeedBridge && unbridgedRiver(world, s, h, g))));
    if (can) out.push(u.name);
  }
  return out;
}

export function unitsOnScreen(ui: UI): Set<string> {
  const wrap = ui.root.querySelector('.mapwrap')?.getBoundingClientRect();
  const out = new Set<string>();
  if (!wrap) return out;
  ui.root.querySelectorAll('g.unit.mine').forEach((g) => {
    const b = g.getBoundingClientRect();
    const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
    if (cx >= wrap.left && cx <= wrap.right && cy >= wrap.top && cy <= wrap.bottom) out.add(g.getAttribute('data-hex')!);
  });
  return out;
}

export function selectFormation(ui: UI, hex: Hex) {
  const game = ui.game!;
  const start = unitAt(game, hex);
  if (!start || start.side !== game.side || start.side !== viewer(game) || (game.phase !== 'move' && game.phase !== 'exploit')) return;
  const mine = liveUnits(game, game.side).filter((u) => u.movesLeft > 0 && !ui.world!.rules.unitTypes[u.type].hq);
  const picked = new Set<string>([start.id]);
  const queue = [start];
  while (queue.length) {
    const u = queue.shift()!;
    for (const f of mine) if (!picked.has(f.id) && distance(f.hex, u.hex) <= 2) { picked.add(f.id); queue.push(f); }
  }
  ui.selected = null;
  ui.group = picked;
  render(ui);
}

export function handleAction(ui: UI, action: string, el: Element) {
  // Read data-* from the clicked element or the button around it (a click often lands on inner text).
  const attr = (n: string) => el.closest(`[data-${n}]`)?.getAttribute(`data-${n}`) ?? null;
  if (action !== 'new') ui.confirmNew = false;
  if (action !== 'restart-turn' && action !== 'back-to') ui.confirmBack = null;
  if (action !== 'menu' && action !== 'mute') ui.menu = false;
  if (action !== 'more') ui.moreOpen = false;
  // Anything but looking around ends the replay of the move that would have won, so it acts on the real game.
  if (ui.studyView && !/^(study-|menu$|mute$|more$|key|zoom-|fullscreen$|howto$|panels$)/.test(action)) endStudy(ui);
  // The same for the enemy-turn film: it only shows what already happened, so acting ends it.
  if (ui.film && !/^(film-|menu$|mute$|key|zoom-|fullscreen$|panels$)/.test(action)) endFilm(ui);
  const { world, game } = ui;
  if (action.startsWith('cmd-')) { cmdAction(ui, action, el); return; }
  switch (action) {
    case 'pick': {
      const scn = el.closest('[data-scn]')!.getAttribute('data-scn')!;
      if (scn !== ui.pick.scn) { ui.pick.whatIfs = []; ui.pick.cmdr = undefined; }
      ui.pick.scn = scn;
      return;
    }
    case 'pick-side': ui.pick.side = attr('side') as Side | 'both'; ui.pick.cmdr = undefined; return;
    // Commander play's front door (start screen card, or Menu over a game in progress): France campaign, Germany,
    // Command the front, ready to start. The start screen keeps "Back to my game".
    case 'reload-build': save(ui); location.reload(); return;
    case 'later-build': dismissNewBuild(); return;
    case 'pick-cmdplan': ui.pick.cmdPlan = attr('plan') ?? undefined; return;
    case 'pick-commander': case 'menu-commander':
      if (ui.pick.scn !== 'france-1940') { ui.pick.whatIfs = []; ui.pick.cmdr = undefined; }
      ui.pick.scn = 'france-1940'; ui.pick.side = 'german'; ui.pick.command = true;
      if (action === 'menu-commander') { ui.menu = false; ui.confirmNew = false; ui.overlay = 'start'; }
      return;
    case 'pick-command': ui.pick.command = attr('command') === 'on'; return;
    case 'pick-diff': ui.pick.difficulty = attr('diff') as 'easy' | 'normal' | 'hard'; return;
    case 'pick-luck': ui.pick.steady = attr('luck') === 'steady'; return;
    case 'pick-combat': ui.pick.combat = attr('combat') === 'known' ? 'known' : 'dice'; return;
    case 'pick-cmdr': ui.pick.cmdr = attr('cmdr') ?? undefined; return;
    case 'pick-whatif': {
      const id = attr('whatif');
      if (!id) return;
      const on = new Set(ui.pick.whatIfs ?? []);
      if (on.has(id)) on.delete(id); else on.add(id);
      ui.pick.whatIfs = [...on];
      return;
    }
    case 'accept-challenge': {
      const c = ui.invite;
      if (!c) return;
      ui.pick = { scn: c.scn, side: c.side, difficulty: c.diff, steady: c.steady, combat: c.combat ?? 'dice', whatIfs: c.whatIfs ? [...c.whatIfs] : [], cmdr: c.cmdr };
      startScenario(ui, c.scn, c.seed, c.plan);
      ui.challenge = c;
      ui.invite = null;
      keepInvite(null);
      ui.menu = false;
      ui.overlay = 'briefing';
      return;
    }
    case 'decline-challenge': ui.invite = null; keepInvite(null); return;
    case 'challenge': shareChallenge(ui).then(() => render(ui)); return;
    case 'begin':
      if (ui.pick.scn) {
        // Commander play starts on the plan picked in the setup (the 1940 plan by default, as the round-2 panel asked),
        // already drawn as operations. Only plans the staff plays about as well as the computer are offered.
        const entry = SCENARIOS.find((s) => s.id === ui.pick.scn);
        const scn = entry?.make().scenario;
        if (ui.pick.command && scn && commanderAvailable(scn, ui.pick.side)) {
          const offered = commanderPlans(scn, ui.pick.side);
          const plan = offered.find((p) => p.id === ui.pick.cmdPlan) ?? offered[0];
          startScenario(ui, ui.pick.scn, undefined, plan.id);
          ui.game!.ops = opsFromPlan(ui.world!, ui.game!, 'german');
          ui.cmd = {};
          ui.front = true;
          ui.notice = `Your staff has drawn ${plan.name} (${plan.plainName ?? plan.blurb}) as operations. Press Go to watch it run, or click an arrow to change it.`;
          if (ui.game?.ai?.side === ui.game?.side && !ui.aiQueued) queueAi(ui);
          return;
        }
        startScenario(ui, ui.pick.scn);
        if (ui.world?.scenario.plans && ui.pick.side !== 'both') { ui.overlay = 'plan'; ui.planLook = null; ui.planFit = 'all'; }
      }
      return;
    // Round 11.11: picking a plan first shows it on the map to review; Start with this plan begins the battle.
    case 'pick-plan': {
      const plan = attr('plan');
      if (!plan || !world || !game) return;
      ui.planLook = plan;
      ui.planFit = plan;
      ui.hlHover = null;
      return;
    }
    case 'plan-back': ui.planLook = null; ui.planFit = 'all'; return;
    case 'confirm-plan': {
      const plan = attr('plan');
      if (!plan || !world || !game) return;
      ui.planLook = null;
      // Rebuild the pick from the game itself, so this still works after a reload.
      // The options too (combat mode, luck, what-ifs, commander), as the game was set up.
      const o = game.options ?? {};
      ui.pick = { scn: world.scenario.id, side: game.ai ? humanSide(game) : 'both', difficulty: game.ai?.difficulty ?? ui.pick.difficulty, steady: !!o.steadyLuck,
        combat: o.combat ?? 'dice', whatIfs: o.whatIfs ? [...o.whatIfs] : [], cmdr: game.ai ? o.commanders?.[game.ai.side] : undefined };
      startScenario(ui, world.scenario.id, game.seed, plan);
      if (ui.game?.ai?.side === ui.game?.side && !ui.aiQueued) queueAi(ui);
      return;
    }
    case 'card-pick': {
      if (!game?.pendingCard) return;
      const opt = Number(attr('opt'));
      const c = cardDef(world!, game.pendingCard)!;
      ui.undo = [];
      const freeBefore = new Set(freeOrders(ui));
      resolveCard(world!, game, opt);
      ui.notice = `${c.title}: you chose "${c.options[opt].label}". ${c.options[opt].blurb}`;
      ui.clickGuard = Date.now() + 700;
      // Round 13: a card that makes an order free opens it, ready to play (it is not played by itself).
      const freed = freeOrders(ui).find((id) => !freeBefore.has(id));
      if (freed) {
        const ini = world!.rules.initiatives.find((i) => i.id === freed)!;
        ui.dockFor = `${game.turn}-${game.side}-${game.phase}`; ui.dock = 'orders'; ui.orderPin = freed;
        ui.notice = `${c.options[opt].label}: ${ini.name} is free this turn. It is open in Orders: play it now.`;
      }
      return;
    }
    case 'tutorial-allies': {
      // The second guided battle: Gembloux, as the Allies, with known results (the battle's own setting).
      if (!hasGuidedAllies()) return;
      const entry = SCENARIOS.find((x) => x.id === GUIDED_ALLIES_ID)!;
      const sc = entry.make().scenario as World['scenario'] & { combat?: 'known' | 'dice'; units: { id: string; reserve?: boolean }[] };
      const side = sc.firstSide ?? 'allied';
      ui.pick = { scn: GUIDED_ALLIES_ID, side, difficulty: 'easy', combat: sc.combat ?? 'known' };
      startScenario(ui, GUIDED_ALLIES_ID, 1940, sc.plans?.[side]?.[0]?.id);
      delete ui.pick.combat;
      // Units the battle puts in reserve from the start (until the engine reads unit.reserve itself).
      for (const d of sc.units) {
        const u = d.reserve ? ui.game?.units.find((x) => x.id === d.id) : undefined;
        if (u && u.reserveSet === undefined) u.reserveSet = 0;
      }
      startGuide(ui);
      ui.overlay = null;
      ui.menu = false;
      if (ui.game?.ai?.side === ui.game?.side) queueAi(ui);
      return;
    }
    case 'tutorial':
      // The guided first battle (when its data is in this build): a coach walks a newcomer through two days at Sedan.
      if (hasGuided()) {
        ui.pick = { scn: GUIDED_ID, side: 'german', difficulty: 'easy', combat: 'dice' }; // the guided battle teaches odds and rolls
        startScenario(ui, GUIDED_ID, 1940, SCENARIOS.find((x) => x.id === GUIDED_ID)?.make().scenario.plans?.german?.[0]?.id);
        delete ui.pick.combat; // the next New game starts in the default mode again (round 12 bug)
        startGuide(ui);
        ui.overlay = null;
        ui.menu = false;
        if (ui.game?.ai?.side === ui.game?.side) queueAi(ui);
        return;
      }
      ui.pick = { scn: 'sedan-1940', side: 'german', difficulty: 'easy', combat: 'dice' };
      startScenario(ui, 'sedan-1940', 1940); // the same opening every time
      delete ui.pick.combat;
      ui.tutorial = 0;
      ui.overlay = null;
      if (ui.game?.ai?.side === ui.game?.side) queueAi(ui);
      return;
    case 'skip-tutorial': ui.tutorial = null; return;
    case 'guide-next':
      if (!ui.guide) return;
      ui.guide.flags.next = true;
      // "Got it" in the coach's bubble does what the Since card's own Got it does: closes the card.
      if (beatNow(ui)?.wait === 'since:ok') { ui.guide.flags.sinceOk = true; ui.fullLog = false; ui.dock = game?.phase === 'command' ? 'orders' : null; }
      return;
    case 'guide-skip': if (ui.guide) ui.guide.asking = true; return;
    case 'guide-stay': if (ui.guide) ui.guide.asking = false; return;
    case 'guide-leave': if (ui.guide) { ui.guide.off = true; ui.guide.asking = false; } return;
    case 'guide-again': ui.overlay = null; handleAction(ui, world?.scenario.id === GUIDED_ALLIES_ID ? 'tutorial-allies' : 'tutorial', el); return;
    case 'guide-quick':
      // Straight to the quick battle's plan pick on Easy, as Germany (or the side the button names).
      ui.pick = { scn: 'sedan-1940', side: attr('side') === 'allied' ? 'allied' : 'german', difficulty: 'easy' };
      ui.guide = null;
      startScenario(ui, 'sedan-1940');
      ui.overlay = 'plan';
      ui.planLook = null;
      ui.planFit = 'all';
      return;
    case 'tutorial-next': if (ui.tutorial !== null) ui.tutorial++; return;
    case 'close-overlay':
      ui.overlay = null;
      if (game && game.ai?.side === game.side && game.phase === 'command' && !game.gameOver && !ui.aiQueued) queueAi(ui);
      return;
    case 'howto': ui.overlay = 'howto'; return;
    case 'review': ui.reviewing = true; resetSelection(ui); return;
    case 'review-end': ui.reviewing = false; return;
    // The move that would have won (round 11.15): start the study, play it on the map, step, switch lines, back.
    case 'study-start': startStudy(ui); return;
    case 'study-show': showStudy(ui); resetSelection(ui); return;
    case 'study-next': studyStep(ui, 1); return;
    case 'study-prev': studyStep(ui, -1); return;
    case 'study-line': studyLine(ui); return;
    case 'study-done': endStudy(ui); return;
    case 'verdict-all': ui.verdictAll = !ui.verdictAll; return;
    case 'cabinet': ui.cabinet = true; ui.menu = false; return;
    case 'close-cabinet': ui.cabinet = false; return;
    case 'reading': ui.reading = true; ui.menu = false; return;
    case 'close-reading': ui.reading = false; return;
    case 'more': ui.moreOpen = !ui.moreOpen; return;
    case 'full-log': ui.fullLog = !ui.fullLog; return;
    case 'since-ok': ui.fullLog = false; ui.dock = game?.phase === 'command' ? 'orders' : null; return;
    case 'replay': {
      const rep = report(ui);
      if (!world || !game || !rep?.since) return;
      const steps = buildReplay(world, game, viewer(game), rep.logFrom, rep.moves, visibleIds(ui), rep.snap);
      if (!steps.length) return;
      ui.replay = { steps, i: 0, playing: true };
      ui.centerOn = steps[0].hex;
      resetSelection(ui);
      onReplayStep(ui);
      playReplay(ui);
      return;
    }
    case 'replay-prev': case 'replay-next': {
      const r = ui.replay;
      if (!r) return;
      r.playing = false;
      const was = r.i;
      r.i = Math.max(0, Math.min(r.steps.length - 1, r.i + (action === 'replay-next' ? 1 : -1)));
      ui.centerOn = r.steps[r.i].hex;
      if (r.i !== was) onReplayStep(ui);
      return;
    }
    case 'replay-play': {
      const r = ui.replay;
      if (!r) return;
      r.playing = !r.playing;
      if (r.playing) { if (r.i >= r.steps.length - 1) { r.i = 0; onReplayStep(ui); } ui.centerOn = r.steps[r.i].hex; playReplay(ui); }
      return;
    }
    case 'replay-end': stopReplay(ui); return;
    case 'film-skip': endFilm(ui); return;
    case 'film-again': {
      const rep = report(ui);
      if (rep && game && !ui.undo.length) startFilm(ui, rep, visibleIds(ui), () => render(ui));
      return;
    }
    case 'film-toggle': setFilmPref(!filmPref()); if (!filmPref()) endFilm(ui); ui.menu = true; return;
    case 'focus-unit': {
      const u = game?.units.find((x) => x.id === attr('unit') && x.onMap);
      if (!u || !game) return;
      if (u.side === viewer(game) && game.side === viewer(game) && !game.gameOver) { ui.group.clear(); ui.target = null; ui.selected = u.id; }
      ui.centerOn = u.hex;
      return;
    }
    case 'tip': {
      // The action bar's suggested move (tips.ts): pick the unit and keep its arrow lit, or open the attack.
      if (!game || !world || game.side !== viewer(game) || game.gameOver) return;
      const foe = game.units.find((x) => x.id === attr('foe') && x.onMap);
      if (foe && game.phase === 'combat') {
        const eligible = eligibleAttackers(world, game, foe);
        if (eligible.length) { ui.target = foe.id; ui.attackers = new Set(eligible.map((u) => u.id)); ui.attackStyle = null; ui.lastOutcome = null; ui.centerOn = foe.hex; }
        return;
      }
      const u = game.units.find((x) => x.id === attr('unit') && x.onMap);
      if (!u) return;
      ui.group.clear(); ui.target = null; ui.selected = u.id; ui.centerOn = u.hex;
      ui.hlPin = attr('key') ?? null;
      return;
    }
    case 'focus-hex': { const h = attr('hex')?.split(',').map(Number) as Hex | undefined; if (h) { ui.centerOn = h; ui.showHex = h; } return; }
    case 'next-unit': if (game && world && game.side === viewer(game)) nextUnit(ui); return;
    case 'hold': {
      const u = game?.units.find((x) => x.id === attr('unit'));
      if (!u || !game) return;
      if (!ui.hold || ui.hold.turn !== game.turn || ui.hold.side !== game.side) ui.hold = { turn: game.turn, side: game.side, at: {} };
      if (isHeld(ui.hold, game, u)) delete ui.hold.at[u.id];
      else ui.hold.at[u.id] = hexKey(u.hex);
      return;
    }
    case 'end-back': ui.endCheck = false; return;
    case 'end-anyway': ui.endCheck = true; ui.nextAt = 0; handleAction(ui, 'next', el); return;
    case 'menu': ui.menu = !ui.menu; return;
    case 'mute': setMuted(!isMuted()); return;
    case 'hl-pin': { const k = attr('key'); ui.hlPin = k && ui.hlPin !== k ? k : null; return; }
    case 'order-tile': {
      const id = attr('ini');
      if (!id || !world || !game) return;
      if (ui.orderPin === id || ui.targeting === id) { ui.orderPin = null; ui.targeting = null; return; }
      ui.orderPin = id;
      ui.targeting = null;
      const st = availableInitiatives(world, game).find((x) => x.initiative.id === id);
      // An order with a target goes straight to picking it on the map; one without waits for its Play button.
      if (st?.canPlay && st.initiative.target !== 'none') { ui.targeting = id; resetSelection(ui); }
      return;
    }
    case 'toggle-attacker': {
      const id = attr('unit');
      if (!id) return;
      if (ui.attackers.has(id)) ui.attackers.delete(id); else ui.attackers.add(id);
      return;
    }
    case 'log': ui.log = !ui.log; return;
    case 'key': ui.key = !ui.key; return;
    case 'key-all': ui.keyAll = !ui.keyAll; return;
    case 'score': ui.scoreOpen = !ui.scoreOpen; break;
    case 'europe': ui.europe = !ui.europe; break;
    case 'show-report': ui.dock = 'report'; ui.menu = false; break;
    case 'show-move': {
      // Step through the enemy moves you saw, centring the map on each.
      const seen = visibleIds(ui);
      const moves = (ui.aiReport?.moves ?? []).filter((m) => seen.has(m.unitId));
      if (!moves.length) break;
      const i = (ui.showStep ?? 0) % moves.length;
      ui.centerOn = moves[i].to;
      ui.showHex = moves[i].to;
      ui.showStep = i + 1;
      break;
    }
    case 'dock': { const k = attr('card')!; ui.dock = cardOpen(ui, k) ? null : k; break; }
    case 'panels': ui.panels = !ui.panels; try { localStorage.setItem('ww2-panels', ui.panels ? 'on' : 'off'); } catch { /* blocked */ } break;
    case 'front': ui.front = !frontOn(ui); setFrontPref(ui.front); return;
    case 'front-army': { if (dragged) return; const id = attr('army'); if (id && !cmdOpenArmy(ui, id)) openArmy(ui, id); return; }
    case 'zoom-in': { const z = Math.min(7, ui.zoom * 1.25); keepCenter(ui, z / ui.zoom); ui.zoom = z; return; } // round 13: at the cap the factor is less than 1.25
    case 'zoom-out': { const z = Math.max(minZoom(ui), ui.zoom / 1.25); keepCenter(ui, z / ui.zoom); ui.zoom = z; return; }
    case 'new':
      if (!ui.confirmNew && game && !game.gameOver) { ui.confirmNew = true; ui.menu = true; return; }
      ui.overlay = 'start';
      return;
    case 'export': {
      if (!world || !game) return;
      const blob = new Blob([exportSave(world, game, ui.overlay === 'plan')], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${world.scenario.id}-turn${game.turn}.json`;
      a.click();
      return;
    }
    case 'import': (ui.root.querySelector('#import-file') as HTMLInputElement).click(); return;
    case 'fullscreen':
      if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
      else document.documentElement.requestFullscreen?.().catch(() => {});
      return;
    case 'fog': ui.fog = !ui.fog; return;
    case 'supply': ui.showSupply = !ui.showSupply; return;
    case 'danger': ui.showDanger = !ui.showDanger; return;
    case 'sheet-size': ui.sheetBig = !ui.sheetBig; break;
    case 'restart-turn':
    case 'back-to': {
      if (!world || !game) return;
      const t = action === 'restart-turn' ? game.turn : Number(attr('turn'));
      if (!turnsBack(ui).includes(t) || (action === 'restart-turn' && !canRestart(ui))) return;
      // In the middle of a game, a second click confirms; on the end screen one click is enough.
      if (!game.gameOver && ui.confirmBack !== t) { ui.confirmBack = t; ui.menu = true; return; }
      const afterRecon = action === 'restart-turn' && restartsAfterRecon(ui);
      if (goBackTo(ui, t)) {
        ui.notice = `${action === 'restart-turn' ? `Turn restarted${afterRecon ? ' from just after your air reconnaissance' : ''}` : `Back to turn ${t}`}: ${dateOf(world, t)}. Same moves, ${game.options?.combat === 'known' ? 'same results' : 'same dice'}, so try a new plan.`;
      }
      return;
    }
  }
  if (!world || !game) return;
  ui.notice = null;
  ui.toast = null;
  if (action !== 'show-move') ui.showHex = null;
  switch (action) {
    case 'next':
      // Commander play: the plan's button is Go (a shortcut for Next lands here too).
      if (cmdStage(ui) === 'plan') { go(ui); return; }
      if (cmdStage(ui)) return;
      // A double-click must not answer a "press again" warning it never let you read.
      if (Date.now() - (ui.nextAt ?? 0) < 600) return;
      ui.nextAt = Date.now();
      // The guided battle has no "press again" checks: the coach asks for each step itself.
      const guidedNow = isGuided(ui);
      // The first press with the enemy report still open just closes it, so a turn is never skipped by accident.
      if (ui.overlay === 'report') { ui.overlay = null; break; }
      // A turning point waiting for your choice must be answered first, never decided for you.
      if (game.pendingCard && cardDef(world!, game.pendingCard)?.side === game.side && game.side === viewer(game)) {
        ui.overlay = null;
        ui.notice = cardHeld(ui) ? 'A turning-point card is waiting: press Next in the coach box first, then choose on the card.' : 'Choose an option on the turning-point card first.';
        break;
      }
      if (game.phase === 'move' && !ui.confirmSkip && !guidedNow && !game.units.some((u) => u.side === game.side && u.moved)
        && liveUnits(game, game.side).some((u) => u.movesLeft > 0)) {
        ui.confirmSkip = true;
        ui.notice = "You haven't moved any units this turn. Press the button again to skip moving.";
        return;
      }
      if (game.phase === 'move' && !ui.confirmSkip && !guidedNow) {
        const idle = liveUnits(game, game.side).filter((u) => !u.moved && u.movesLeft > 0 && world.rules.unitTypes[u.type].movement > 0 && !world.rules.unitTypes[u.type].hq);
        const front = idle.filter((u) => liveUnits(game, enemyOf(game.side)).some((e) => visibleIds(ui).has(e.id) && distance(e.hex, u.hex) <= 4));
        if (front.length >= 3) {
          ui.confirmSkip = 'idle';
          ui.notice = `${front.length} of your units near the enemy haven't moved yet (${front.slice(0, 3).map((u) => u.name).join(', ')}${front.length > 3 ? '…' : ''}). Press the button again to finish moving anyway.`;
          return;
        }
      }
      if (game.phase === 'command' && !ui.confirmSkip && !guidedNow && game.commandPoints[game.side] >= world.rules.command.maxBanked
        && availableInitiatives(world, game).some((x) => x.canPlay)) {
        ui.confirmSkip = 'cp';
        ui.notice = `You have ${game.commandPoints[game.side]} command points, the most you can save: any you earn next turn are lost unless you spend some now. Press the button again to continue anyway.`;
        return;
      }
      if (game.phase === 'combat' && !ui.confirmSkip && !guidedNow && !game.units.some((u) => u.side === game.side && u.hasAttacked)
        && liveUnits(game, enemyOf(game.side)).some((e) => visibleIds(ui).has(e.id) && eligibleAttackers(world, game, e).length)) {
        ui.confirmSkip = true;
        const active = game.effects.some((x) => x.owner === game.side && (x.kind === 'focus' || x.kind === 'disrupt'));
        ui.notice = `You haven't attacked yet${active ? ', and your orders this turn are waiting to be used' : ''}. Enemies outlined in red can be attacked. Press the button again to skip attacking.`;
        return;
      }
      // Before you end: a short check, only when something needs you. Pressing End turn again ends it anyway.
      if (game.phase === 'exploit' && game.side === viewer(game) && !ui.endCheck && !guidedNow && endCheckItems(ui).any) {
        ui.endCheck = true;
        return;
      }
      if (game.phase === 'exploit' && game.side === viewer(game)) noteLessonsAvoided(ui);
      ui.endCheck = false;
      ui.confirmSkip = false;
      nextPhase(world, game);
      resetSelection(ui);
      ui.lastOutcome = null;
      ui.undo = [];
      ui.targeting = null;
      ui.arrowMode = null;
      // Arrow orders carry themselves out at the start of your movement and exploit phases.
      if ((game.phase === 'move' || game.phase === 'exploit') && game.side === viewer(game) && game.arrows?.some((a) => a.side === game.side)) {
        tidyArrows(world, game);
        if (game.phase === 'move') notePlans(ui); // round 11.13: the plan, before the moves (plan vs reality)
        const before = cloneState(game);
        const seenBefore = visibleIds(ui).size;
        const moves = runArrowMoves(world, game);
        if (moves.length) {
          ui.notice = `Arrow orders: ${moves.length} unit${moves.length > 1 ? 's' : ''} moved toward their destinations.`;
          if (visibleIds(ui).size === seenBefore) { pushUndo(ui, before, 'the arrow moves'); ui.notice += ' Undo if you want to move them yourself.'; }
        }
      }
      if (game.phase === 'command' && !game.gameOver) {
        if (game.ai?.side === game.side) queueAi(ui);
        // Two players on one device: a screen between turns whenever something is secret (fog, or Known results'
        // hidden reserves), so the next player never sees the last one's reserves and finds.
        else if (!game.ai && (ui.fog || isKnownGame(game))) ui.overlay = 'handoff';
      }
      break;
    case 'group-type': {
      const kind = attr('kind');
      ui.selected = null;
      const onScreen = unitsOnScreen(ui);
      ui.group = new Set(liveUnits(game, game.side).filter((u) => u.movesLeft > 0 && !world.rules.unitTypes[u.type].hq && onScreen.has(hexKey(u.hex))
        && (kind === 'tanks' ? world.rules.unitTypes[u.type].exploits : !world.rules.unitTypes[u.type].exploits)).map((u) => u.id));
      if (!ui.group.size) ui.notice = `No ${kind === 'tanks' ? 'tanks' : 'infantry'} on screen can still move.`;
      break;
    }
    case 'group-clear': ui.group.clear(); break;
    case 'stuck-why': ui.notice = el.getAttribute('title'); break;
    case 'box-mode':
      ui.boxMode = !ui.boxMode;
      ui.notice = ui.boxMode ? 'Drag a box around the units you want to move together.' : '';
      break;
    case 'arrow-mode': ui.arrowMode = (attr('intent') as Intent | null) ?? null; ui.targeting = null; break;
    case 'arrow-cancel': ui.arrowMode = null; break;
    case 'arrow-delete': { const id = attr('arrow'); if (id) { cancelArrow(world, game, id); forgetPlan(ui, id); ui.notice = 'Arrow order cancelled. Those units are yours to move again.'; } break; }
    case 'arrow-run': {
      pushUndo(ui, cloneState(game), 'the arrow moves');
      const seenBefore = visibleIds(ui).size;
      const moves = runArrowMoves(world, game);
      if (visibleIds(ui).size > seenBefore) ui.undo = [];
      if (!moves.length) ui.undo.pop();
      ui.notice = moves.length ? `Arrow orders: ${moves.length} unit${moves.length > 1 ? 's' : ''} moved.${ui.undo.length ? ' Undo if you don\'t like it.' : ''}` : 'No arrow unit could get closer this turn.';
      break;
    }
    case 'arrow-attack': {
      const fights = runArrowAttacks(world, game);
      ui.undo = [];
      ui.notice = fights.length ? `Arrow attacks: ${fights.map((f) => `${game.units.find((u) => u.id === f.defenderId)?.name}: ${f.outcome.text}`).join(' ')}` : 'No arrow attack met its intent: Bold needs 3:2, Cautious 2:1. Attack by hand if you want to.';
      break;
    }
    case 'group-hold': {
      pushUndo(ui, cloneState(game), 'Hold the line');
      const seenBefore = visibleIds(ui).size;
      const moves = autoMoveQuiet(world, game, 0, ui.group);
      ui.notice = moves.length ? `${moves.length} unit${moves.length > 1 ? 's' : ''} moved up to hold the line; the rest stay where they are. Undo if you don't like it.` : 'The group is already holding the line: units in cities, dug in or at the front stay put.';
      if (!moves.length) ui.undo.pop();
      else if (visibleIds(ui).size > seenBefore) { ui.undo = []; ui.notice = ui.notice.replace('Undo if you don\'t like it.', 'Enemy units were spotted, so this can\'t be undone.'); }
      ui.group.clear();
      break;
    }
    case 'auto': {
      pushUndo(ui, cloneState(game), 'bringing up the rear units');
      const seenBefore = visibleIds(ui).size;
      const moves = autoMoveQuiet(world, game);
      if (moves.length && visibleIds(ui).size > seenBefore) ui.undo = [];
      ui.notice = moves.length ? `Moved ${moves.length} unit${moves.length > 1 ? 's' : ''} up to fill the line behind the front. Undo if you don't like it.` : 'Nothing worth moving on the quiet fronts.';
      if (!moves.length) ui.undo.pop();
      resetSelection(ui);
      break;
    }
    case 'undo':
      if (ui.undo.length) {
        const what = ui.undoWhat?.[ui.undo.length - 1];
        ui.game = ui.undo.pop()!;
        ui.undoWhat = (ui.undoWhat ?? []).slice(0, ui.undo.length);
        quietFrame();
        ui.notice = what ? `Undid ${what}.` : 'Undid the last action.';
      }
      resetSelection(ui);
      break;
    case 'play': {
      const id = el.closest('[data-ini]')!.getAttribute('data-ini')!;
      const ini = world.rules.initiatives.find((i) => i.id === id)!;
      if (ini.target === 'none') { pushUndo(ui, cloneState(game), ini.name); const r = playInitiative(world, game, id); ui.notice = r.text; if (r.ok) { play(orderCue(`${ini.id} ${ini.name}`)); ui.orderPin = null; } else play('denied'); }
      else { ui.targeting = id; ui.orderPin = id; resetSelection(ui); }
      break;
    }
    case 'cancel-target': ui.targeting = null; ui.orderPin = null; break;
    case 'attack': {
      coachActed(); // the coach's line was read: doing the thing puts it away
      ui.confirmSkip = false;
      if (!ui.target) break;
      const ids = [...ui.attackers];
      const tgt = game.units.find((u) => u.id === ui.target);
      const at = tgt ? ([...tgt.hex] as Hex) : undefined;
      const before = score(world, game).total;
      const defSteps = tgt?.steps;
      // Known results: what the planner showed, so the result card can say when something hidden changed it.
      const atk = game.units.filter((u) => ids.includes(u.id));
      const said = tgt && isKnownGame(game) ? knownForecast(world, atk, tgt, game, { style: ui.attackStyle ?? undefined, viewer: viewer(game) })?.result : undefined;
      const stepsBefore = new Map(game.units.map((u) => [u.id, u.steps]));
      const out = attack(world, game, ids, ui.target, ui.attackStyle ?? undefined);
      ui.attackStyle = null;
      if (out) {
        ui.lastOutcome = { ...out, attackerIds: ids, at, pts: forMe(viewer(game), score(world, game).total - before), defId: tgt?.id, defSteps, ...(said ? { said } : {}) };
        // Known results: did a reserve that joined actually lose a step? (The card says "took the first loss" only then.)
        const rid = out.reserve?.joined ? out.reserve.unitId : undefined;
        const ru = rid ? game.units.find((u) => u.id === rid) : undefined;
        if (rid) ui.lastOutcome.reserveLost = (stepsBefore.get(rid) ?? 0) - (ru?.onMap ? ru.steps : 0);
        clearUndo(ui);
        ui.pursuer = null; // the attack itself set or cleared the saved pursuit
        // Known results: no dice. A reserve that joined is the moment: its sound as the "?" turns over, then the stamp.
        if (out.known) {
          if (out.reserve?.joined) playReveal(out.reserve.hidden, FLIP_HOLD + FLIP_TURN / 3);
          setTimeout(() => play('stamp'), out.reserve?.joined ? FLIP_HOLD + FLIP_TURN + 150 : 80);
        }
        else { play('dice'); setTimeout(() => play('stamp'), 700); }
      }
      ui.target = null;
      ui.attackers.clear();
      break;
    }
    case 'cancel-attack': ui.target = null; ui.attackers.clear(); ui.attackStyle = null; break;
    case 'detach': ui.detachMode = ui.selected; ui.notice = 'Click an empty hex next to the unit for its garrison.'; return;
    case 'rejoin': {
      const g = game.units.find((x) => x.id === ui.selected);
      const t = g ? rejoin(world, game, g) : undefined;
      if (t) { ui.notice = `The garrison rejoins ${t.name}.`; ui.selected = t.id; }
      break;
    }
    case 'reserve': {
      const u = game.units.find((x) => x.id === el.closest('[data-unit]')!.getAttribute('data-unit'));
      if (!u || u.side !== game.side) break;
      const on = u.reserveSet === undefined;
      const before = cloneState(game);
      if (setReserve(world, game, u.id, on)) {
        pushUndo(ui, before, `${on ? 'reserve order' : 'releasing the reserve'} on ${u.name}`);
        ui.notice = on ? `${u.name} is in reserve: it holds still and backs up friends near it ${game.side === 'german' ? 'from the next enemy turn' : 'from the second enemy turn'}. The enemy sees the unit, not the order.` : `${u.name} leaves reserve.`;
        play('select');
      } else { ui.notice = reserveBlock(world, game, u) ?? null; play('denied'); }
      break;
    }
    case 'stand-fast': {
      const u = game.units.find((x) => x.id === el.closest('[data-unit]')!.getAttribute('data-unit'));
      if (u && u.side === game.side) {
        // Its own undo step, so Undo takes back only this order and says so.
        pushUndo(ui, cloneState(game), `${u.defenceOrder === 'standFast' ? 'cancelling Stand fast' : 'Stand fast'} on ${u.name}`);
        u.defenceOrder = u.defenceOrder === 'standFast' ? 'normal' : 'standFast';
      }
      break;
    }
    case 'attack-style': ui.attackStyle = (el.closest('[data-style]')!.getAttribute('data-style') as UI['attackStyle']); break;
    case 'prepare': {
      if (!ui.target) break;
      const t = game.units.find((u) => u.id === ui.target)!;
      const done = game.units.filter((u) => ui.attackers.has(u.id) && markPreparing(world, game, u, t));
      if (done.length) {
        ui.notice = `${done.map((u) => u.name).join(' and ')} ${done.length > 1 ? 'are' : 'is'} preparing an attack on ${t.name}. Next turn, attack it with ${done.length > 1 ? 'one of them' : 'it'} for a Prepared attack: 1 step better and ignores thick armour. The enemy can see the marker.`;
        game.log.push({ turn: game.turn, side: game.side, text: `${done.map((u) => u.name).join(' and ')} ${done.length > 1 ? 'prepare' : 'prepares'} an attack on ${t.name}.` });
        ui.undo = [];
      }
      ui.target = null; ui.attackers.clear(); ui.attackStyle = null;
      break;
    }
    case 'advance': {
      const id = el.closest('[data-unit]')!.getAttribute('data-unit')!;
      const from = game.units.find((u) => u.id === id)?.hex;
      if (ui.lastOutcome?.hexVacated && advanceAfterCombat(world, game, id, ui.lastOutcome.hexVacated)) {
        // Known results: a Broken defender can be pursued a hex further (gold hexes on the map, the Pursue card).
        ui.pursuer = id;
        ui.pursueFrom = from ? ([...from] as Hex) : null;
        if (!pursuitTargets(ui).length) stopPursuit(ui);
      }
      ui.lastOutcome = null;
      break;
    }
    case 'dismiss': ui.lastOutcome = null; break;
    case 'coach-ok': markCoachSeen(attr('step') as CoachStep); break;
    case 'coach-reset': resetCoach(); ui.menu = false; ui.notice = "The coach's tips will show again."; break;
    case 'stop-pursuit': coachActed(); stopPursuit(ui); ui.notice = 'Pursuit over: the unit stays where it is.'; break;
  }
}

export function clickHex(ui: UI, hex: Hex) {
  ui.confirmSkip = false;
  // A new action: old messages go, so a stale warning never sits beside a working button.
  ui.notice = null;
  ui.moreOpen = false;
  const world = ui.world!, game = ui.game!;
  // Commander play: while planning, a click picks a city for the open card or opens a unit's operation.
  if (cmdClickHex(ui, hex)) return;
  if (cmdStage(ui)) return;
  // Phones: a tap on the map first closes the panel sheet, so the map is never hidden behind it.
  if (isPhone() && ui.dock) { ui.dock = null; ui.sheetBig = false; return; }
  const clicked = unitAt(game, hex);
  const visible = visibleIds(ui);
  if (game.side !== viewer(game) || game.gameOver) return;
  // Known results: pursuit after a Broken result. A click on a gold hex pursues; any other click ends it.
  if (ui.pursuer) {
    coachActed();
    const who = ui.pursuer;
    const ok = pursuitTargets(ui).some((h) => h[0] === hex[0] && h[1] === hex[1]);
    if (!ok) stopPursuit(ui);
    else {
      const from = game.units.find((u) => u.id === who)?.hex;
      pursueAfterCombat(world, game, who, hex);
      // Rarely a pursuit has more than one hex left: it carries on; otherwise it is over.
      ui.pursueFrom = from ? ([...from] as Hex) : null;
      if (!pursuitTargets(ui).length) stopPursuit(ui);
      play('move');
      return;
    }
  }
  if (ui.detachMode) {
    const u = game.units.find((x) => x.id === ui.detachMode);
    ui.detachMode = null;
    const before = cloneState(game);
    const g = u ? detachGarrison(world, game, u, hex) : null;
    if (!g) { ui.notice = 'A garrison goes on an empty hex next to the unit.'; return; }
    pushUndo(ui, before, `the garrison from ${u!.name}`);
    ui.notice = `${g.name} holds this hex with 1 step. It can't attack; move it next to its unit and press Rejoin to merge them again.`;
    game.log.push({ turn: game.turn, side: game.side, text: `${u!.name} leaves a garrison.` });
    return;
  }
  if (ui.arrowMode) {
    const ids = ui.group.size ? [...ui.group] : ui.selected ? [ui.selected] : [];
    // An arrow needs somewhere to go: the unit's own hex is refused, and arrow mode stays on.
    if (ids.some((id) => { const u = game.units.find((x) => x.id === id); return u && sameHex(u.hex, hex); })) {
      ui.notice = 'An arrow order needs a destination away from the unit: click another hex, or press Escape.';
      return;
    }
    const before = cloneState(game);
    const a = addArrow(world, game, game.side, ids, hex, ui.arrowMode);
    ui.arrowMode = null;
    if (!a) { ui.notice = 'Pick units first, then give the arrow order.'; return; }
    pushUndo(ui, before, 'the arrow order');
    if (game.phase === 'move' || game.phase === 'exploit') notePlans(ui); // given mid-turn: noted from here
    const where = townName(world, hex);
    let moved = 0;
    if (game.phase === 'move' || game.phase === 'exploit') {
      const seenBefore = visibleIds(ui).size;
      // Only the new arrow moves now.
      const others = (game.arrows ?? []).filter((x) => x.id !== a.id);
      game.arrows = [a];
      moved = runArrowMoves(world, game).length;
      game.arrows = [...others, a];
      if (visibleIds(ui).size > seenBefore) ui.undo = [];
    }
    ui.notice = `${a.intent === 'bold' ? 'Bold' : 'Cautious'} arrow order${where ? ` to ${where}` : ''} for ${a.unitIds.length} unit${a.unitIds.length > 1 ? 's' : ''}. They carry it out every turn until they arrive.${moved ? ` ${moved} moved now.` : ''}`;
    resetSelection(ui);
    return;
  }
  if (ui.targeting) {
    const before = cloneState(game);
    const ini = world.rules.initiatives.find((i) => i.id === ui.targeting)!;
    const r = playInitiative(world, game, ui.targeting, hex);
    if (r.ok) pushUndo(ui, before, ini.name);
    ui.notice = r.text;
    // Orders aimed at the enemy are only worth it if someone can attack there this turn: say who can.
    // Air reconnaissance showed something hidden: it can't be taken back (round 11 bug report).
    if (r.ok && r.revealed) { clearUndo(ui); pinTurnStart(ui); }
    if (r.ok && ini.effect !== 'recon' && (ini.target === 'enemyUnit' || ini.target === 'hex') && game.phase === 'command') {
      const who = attackersInReach(world, game, hex);
      ui.notice += who.length ? ` ${who.length} of your units can reach an attack there this turn: ${who.slice(0, 4).join(', ')}${who.length > 4 ? '…' : ''}.`
        : ' Warning: none of your units can reach an attack there this turn (rivers, forests or distance). Undo if you meant somewhere else.';
    }
    if (r.ok) { ui.targeting = null; ui.orderPin = null; play(orderCue(`${ini.id} ${ini.name}`)); } else play('denied');
    return;
  }
  if (game.phase === 'command') {
    if (clicked && clicked.side === game.side) ui.selected = clicked.id === ui.selected ? null : clicked.id;
    return;
  }
  if (game.phase === 'combat') {
    if (clicked && clicked.side === game.side) { ui.selected = clicked.id; return; }
    if (clicked && visible.has(clicked.id)) {
      const eligible = eligibleAttackers(world, game, clicked);
      if (eligible.length) {
        ui.target = clicked.id;
        ui.attackers = new Set(eligible.map((u) => u.id));
        ui.attackStyle = null;
        ui.lastOutcome = null;
      } else ui.notice = whyCantAttack(world, game, clicked);
    }
    return;
  }
  if (ui.group.size) {
    if (clicked && clicked.side === game.side) { ui.group.clear(); ui.selected = clicked.id; return; }
    const before = cloneState(game);
    const seenBefore = visibleIds(ui).size;
    const moves = moveGroup(world, game, [...ui.group], hex);
    if (moves.length) {
      pushUndo(ui, before, 'the group move');
      if (visibleIds(ui).size > seenBefore) ui.undo = [];
      const cut = liveUnits(game, game.side).filter((u) => !u.inSupply).length;
      const held = ui.group.size > 1 ? [...ui.group].map((id) => game.units.find((u) => u.id === id)!).filter((u) => u && placeAt(world, u.hex) && game.owners[hexKey(u.hex)] === game.side && !moves.some((m) => m.unitId === u.id)) : [];
      ui.notice = `${moves.length} of ${ui.group.size} units moved toward that hex${held.length ? ` (${held.map((u) => u.name).join(', ')} stayed to hold ${held.length > 1 ? 'their cities' : placeAt(world, held[0].hex)!.name}; select ${held.length > 1 ? 'one' : 'it'} alone to move ${held.length > 1 ? 'it' : 'it'})` : moves.length < ui.group.size ? ' (the rest could not get closer)' : ''}. Undo if you don't like it.${cut ? ' Check the red dots for supply.' : ''}`;
      if (!ui.undo.length) ui.notice = ui.notice.replace('Undo if you don\'t like it.', 'Enemy units were spotted, so this can\'t be undone.');
    } else ui.notice = 'None of the group could get closer to that hex this turn.';
    for (const id of [...ui.group]) if (!game.units.find((u) => u.id === id)?.movesLeft) ui.group.delete(id);
    return;
  }
  const sel = ui.selected ? game.units.find((u) => u.id === ui.selected) : undefined;
  if (clicked && clicked.side === game.side) {
    ui.selected = clicked.id === ui.selected ? null : clicked.id;
    if (ui.selected) play('select');
  } else if (sel && !clicked) {
    const before = cloneState(game);
    const seenBefore = visibleIds(ui).size;
    const cut = cutByMove(world, game, sel.id, hex);
    if (moveUnit(world, game, sel.id, hex)) {
      play(moveCue(world, sel.type));
      pushUndo(ui, before, `the move of ${sel.name}`);
      if (ui.hlPin?.startsWith(`mv:${sel.id}@`)) ui.hlPin = null; // the suggested move is made (or changed)
      const moved = game.units.find((u) => u.id === sel.id)!;
      if (moved.movesLeft === 0) ui.selected = null;
      const warn = attackWarning(world, game, moved);
      if (visibleIds(ui).size > seenBefore) {
        ui.undo = [];
        ui.notice = `You spotted enemy units, so this move can't be undone.${warn ? ` ${warn}` : ''}`;
      } else if (warn) ui.notice = warn;
      if (cut.length) ui.notice = `${ui.notice ? `${ui.notice} ` : ''}Careful: this move cut supply to ${cut.join(', ')}. Undo if you didn't mean it.`;
    } else if (sel.movesLeft > 0) {
      // Engine PR 127: some ground is closed to a side for a few turns (the French stay south of the Meuse at first).
      const shut = keptOut(world, game, sel, hex);
      ui.notice = shut ? `${sel.name} can't enter that ground before turn ${shut.to + 1}. Gold hexes show where it can go.`
        : `${sel.name} can't reach that hex this turn. Gold hexes show where it can go.`;
      play('denied');
    }
  } else {
    ui.selected = null;
  }
}

// At the end of your turn: each lesson already shown whose mistake you avoided this time counts toward fading it.
function noteLessonsAvoided(ui: UI) {
  const world = ui.world!, game = ui.game!;
  const me = viewer(game), seen = visibleIds(ui);
  const key = `${world.scenario.id}-${game.turn}-${me}`;
  if (!exposedUnits(world, game, me, seen).length) noteAvoided('alone', key);
  if (liveUnits(game, me).every((u) => u.inSupply)) noteAvoided('cutoff', key);
  const emptyRisk = world.scenario.places.some((p) => game.owners[hexKey(p.hex!)] === me && !unitAt(game, p.hex!) && threatsTo(world, game, p.hex!, me, seen).length);
  if (!emptyRisk) noteAvoided('emptyCity', key);
}

// The computer takes its turn after the screen has shown that it is thinking.
// after: commander play's debrief, once the enemy turn is in (before its film plays).
export function queueAi(ui: UI, after?: (rep: Report) => void) {
  ui.aiQueued = true;
  play('radio');
  setTimeout(() => {
    const { world, game } = ui;
    if (!world || !game || game.ai?.side !== game.side || game.gameOver) { ui.aiQueued = false; render(ui); return; }
    const prev = report(ui);
    const prevAfter = prev?.after ?? [];
    const before = scoreRows(world, game);
    const totalBefore = score(world, game).total;
    const me = humanSide(game);
    // Where your units stood before the enemy moved, for the Since card and its "was here" ghosts.
    const snap = snapSince(world, game, me, before, totalBefore);
    // The engine notes when each move and attack happened (at: log lines so far; n: order), for the film and replay.
    // Against a person the computer plays its level's settings for people (ai.ts VS_PLAYER: Easy Allies go easier).
    const rep = runAiTurn(world, game, game.ai.difficulty, playerLevel(game.ai.difficulty, game.side)) as Report;
    rep.after = scoreRows(world, game);
    rep.recap = { mine: scoreDiff(prevAfter, before), enemy: scoreDiff(before, rep.after), prev: prev?.recap?.to ?? 0,
      from: totalBefore, mid: totalBefore, to: score(world, game).total };
    ui.aiReport = rep;
    ui.aiQueued = false;
    clearUndo(ui);
    ui.overlay = null;
    ui.showStep = 0;
    ui.showHex = null;
    ui.endCheck = false;
    // One source of truth for the enemy turn: the Since card. A quiet turn gets one line that fades, no card.
    const seen = visibleIds(ui);
    rep.snap = snap;
    rep.since = buildSince(world, game, snap, rep.after, score(world, game).total, rep.logFrom, rep.moves.filter((m) => seen.has(m.unitId)), (t) => dateOf(world, t));
    if (!game.gameOver) {
      // A lost or regained headquarters is never quiet: the card says what it costs.
      if (rep.since.quiet && !hqNotes(world, game, rep.logFrom, me).length) ui.toast = `A quiet enemy turn: no enemy moves seen, and the score did not change. Your turn: ${dateOf(world, game.turn)}.`;
      else {
        ui.dockFor = `${game.turn}-${game.side}-${game.phase}`; ui.dock = 'report'; ui.fullLog = false;
        // Round 11.16: what you saw of the enemy turn plays on the map first; the Since card opens when it ends.
        if (filmPref()) startFilm(ui, rep, seen, () => render(ui));
      }
    }
    after?.(rep);
    save(ui);
    render(ui);
  }, 60);
}
