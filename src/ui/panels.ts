import { type CombatOutcome, RESULT_TEXT, attackStrength, defenseStrength, eligibleAttackers, previewCombat } from '../engine/combat';
import {
  advanceAfterCombat, attack, capSteps, tempoInReach, availableInitiatives, cloneState, initiativeTargets, moveUnit, newGame, nextPhase,
  controlAt, orderCost, playInitiative, pontoonEdges, reachableHexes, score, stepPoints, visibleEnemies,
} from '../engine/game';
import { type Hex, distance, hexKey, neighbors, sameHex } from '../engine/hex';
import { unitMaxMoves } from '../engine/movement';
import { cutByMove, cutOffReason, depotHexes, supplyPath, suppliedHexes } from '../engine/supply';
import type { GameState, Initiative, Objective, Place, Side, Unit } from '../engine/types';
import { cardDef, planOf, resolveCard } from '../engine/plans';
import {
  type World, edgeKey, enemyOf, hasEffect, liveUnits, lonLatToHex, placeAt, riverBetween, terrainAt, unbridgedRiver, unitAt,
} from '../engine/world';
import { type AiReport, autoMoveQuiet, moveGroup, quietUnits, runAiTurn } from '../engine/ai';
import { UNIT_ICONS } from './icons';
import { SCENARIOS } from './scenarios';
import europeJson from '../data/europe-context.json';

import { PAD, PHASES, UI, VERSION_LABEL, feedbackUrl, dateOf, geo, half, mapMargins, nextLabel, save, sideColor, sideName, supplied0, unitNums, viewer, visibleIds } from './core';
import { mouse, placeStatus } from './input';
import { INTENT } from '../engine/arrows';
import { danger, earlyOpen, hqNote, movesNote, reachMark, renderEurope, renderMap, unitBadges } from './map';
import { objText, renderBriefing, renderCard, renderGameOver, renderHandoff, renderHowTo, renderPlanPick, renderReport, renderStart } from './screens';
// ---------- guided first battle ----------
export interface CoachStep { title: string; text: string; done?: (g: GameState) => boolean; manual?: boolean; spot?: string }
export const COACH: CoachStep[] = [
  { title: 'Welcome, General', manual: true,
    text: 'It is 12 May 1940. Your panzers have come through the Ardennes forest and reached the Meuse river at Sedan. The French hold the far bank, and they move first each turn (red arrows on the map show what they just did). Your job: get across and drive west toward Montcornet and Laon. The score at the top shows how you are doing.' },
  { title: 'Step 1: Orders', spot: 'g-xix', done: (g) => g.bridgesBuilt.length > 0 || g.phase !== 'command',
    text: 'Each turn starts with orders, paid for with command points. Tanks cannot cross a river without a bridge, so find <b>Pontoon bridge</b> in the Orders panel, press <b>Choose target</b>, then click <b>XIX Panzer Corps</b> (the glowing counter on the Meuse).' },
  { title: 'Step 2: Finish orders', done: (g) => g.phase !== 'command',
    text: 'Good: engineers have bridged the river next to XIX Panzer. Now make your first attack a strong one: play <b>Stuka strike</b> on the French unit across the river from XIX Panzer (it halves that unit\'s defence), and <b>Schwerpunkt</b> on the same unit (free near Sedan this turn, for better odds). Then press <b>Done with orders</b> at the bottom.' },
  { title: 'Step 3: Move', spot: 'g-xix', done: (g) => g.units.some((u) => u.side === 'german' && u.moved),
    text: 'Click <b>XIX Panzer Corps</b>. The gold hexes show where it can go this turn. Gold hexes marked <b style="color:#b3261e">⚔</b> are next to a French unit it can attack, across your new bridge. Click one of those. Moving next to an enemy stops a unit.' },
  { title: 'Step 4: Line up', done: (g) => g.phase !== 'move',
    text: 'Attacking with several units at once gives better odds. Click another unit: gold hexes marked <b>⚔</b> are places it could attack from. If one can reach the same French unit, move it up. Tanks plus infantry or motorised troops together get a bonus. If none can reach, that is fine. Press <b>Done moving</b>.' },
  { title: 'Step 5: Attack', done: (g) => g.units.some((u) => u.side === 'german' && u.hasAttacked) || g.phase !== 'combat',
    text: 'Enemies outlined in <b style="color:#ff7a70">red</b> can be attacked. Click one: the planner shows the odds, every bonus and penalty, and the chance of each result. Untick units to keep them back. Then press <b>Attack</b>.' },
  { title: 'Step 6: Push on', done: (g) => g.phase !== 'combat',
    text: 'If the defender retreated you can advance into its hex. Make more attacks if the planner says <b>Good attack</b> (2:1 or better), then press <b>Done attacking</b>.' },
  { title: 'Step 7: Exploit', done: (g) => g.phase === 'command' && g.turn > 1,
    text: 'Tanks and motorised units that did not attack (or that advanced into a gap) can move again at half speed, to grab ground or close gaps. Watch your supply: units cut off from your lines get weaker. When you are done, press <b>End turn</b>.' },
  { title: 'Supply: keep your army fed', manual: true,
    text: 'Click any of your units: a <b>green dashed line</b> shows where its supply comes from. Supply starts at your map edge and reaches 14 steps (enemy-held ground counts double); a city you have held for a turn, or a headquarters (flag counter), restarts the count. Enemy units, and empty hexes next to them, break the line. A unit cut off gets a <b>red dot</b>: half strength, and it loses strength after 2 turns. So move your HQs up behind the tanks and keep infantry on the road behind them. A <b>purple dot</b> means a unit is in danger of being destroyed next turn.' },
  { title: 'You are on your own now', manual: true,
    text: 'The report shows what the French did and what it did to the score. A <b>purple dot</b> on a unit means it could be destroyed next turn: pull it back or put a friend beside it. Keep a unit in every city you take, or the French walk back in. You need the score at the target shown at the top when turn 5 ends, and cities can be retaken, so hold what you take. Hover over anything for details, click the score for a breakdown, and open How to play any time. Play this battle to the end, or start a fresh one from Menu, New game. Good luck!' },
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
  return `<div class="card coach"><div class="card-h">Guided battle · ${ui.tutorial + 1} of ${COACH.length} <button class="link" data-action="skip-tutorial">skip</button></div>
    <div class="coach-title">${step.title}</div><div class="small">${step.text}</div>
    ${step.manual ? `<button class="primary" data-action="${last ? 'skip-tutorial' : 'tutorial-next'}">${last ? 'Finish' : 'Next'}</button>` : ''}</div>`;
}

// ---------- rendering ----------
export function render(ui: UI) {
  const wrapBefore = ui.root.querySelector('.mapwrap') as HTMLElement | null;
  if (wrapBefore && !ui.scroll) ui.scroll = { left: wrapBefore.scrollLeft, top: wrapBefore.scrollTop };
  if (!ui.world || !ui.game) {
    ui.root.innerHTML = renderStart(ui, false);
    return;
  }
  const { world, game } = ui;
  advanceCoach(ui);
  ui.root.innerHTML = `
    ${renderTopBar(ui)}
    <main class="stage ${ui.panels || (game?.phase === 'command' && game.side === viewer(game)) ? '' : 'nopanels'}">
      <div class="mapwrap">${renderMap(ui)}</div>
      <div class="left-col dock">${renderDock(ui)}</div>
      <div class="right-col ${ui.lastOutcome || ui.target || ui.tutorial !== null || ui.scoreOpen ? 'busy' : ''}">${ui.scoreOpen ? renderScore(ui) : ''}${renderCoach(ui)}${ui.lastOutcome ? renderOutcome(ui) : ''}${ui.target ? renderAttackPlanner(ui) : ''}${ui.log ? renderLog(ui) : ''}</div>
      <div class="zoom"><button data-action="zoom-in" aria-label="Zoom in">+</button><button data-action="zoom-out" aria-label="Zoom out">&minus;</button><button data-action="europe" class="panels-btn" title="See all of Europe" aria-label="Europe view">🌍</button><button data-action="panels" class="panels-btn" title="${ui.panels ? 'Hide the side panels to see more map' : 'Show the side panels'}" aria-label="${ui.panels ? 'Hide panels' : 'Show panels'}">${ui.panels ? '⇤⇥' : '☰'}</button></div>
      ${ui.key ? renderKey(ui) : '<button class="key-toggle" data-action="key">Key</button>'}
      <div class="status" id="status"></div>
      ${ui.toast ? `<div class="toast">${ui.toast}</div>` : ''}
      ${renderActionBar(ui)}
      ${ui.unitCard ? `<div class="ucard">${ui.unitCard}</div>` : ''}
    </main>
    ${ui.overlay === 'start' ? renderStart(ui, true) : ''}
    ${ui.overlay === 'plan' ? renderPlanPick(ui) : ''}
    ${ui.overlay === 'briefing' ? renderBriefing(ui) : ''}
    ${!ui.overlay && game.pendingCard && game.side === viewer(game) && cardDef(world, game.pendingCard)?.side === viewer(game) && !game.gameOver ? renderCard(ui) : ''}
    ${ui.overlay === 'howto' ? renderHowTo(ui) : ''}
    ${ui.overlay === 'handoff' ? renderHandoff(ui) : ''}
    ${ui.overlay === 'report' ? renderReport(ui) : ''}
    ${ui.aiQueued ? `<div class="overlay"><div class="dialog thinking"><span class="spinner"></span> The ${sideName(world, game.side)} are moving...</div></div>` : ''}
    ${ui.europe ? renderEurope(ui) : ''}
    ${game.gameOver && !ui.overlay && !ui.reviewing ? renderGameOver(ui) : ''}
    <input type="file" id="import-file" accept=".json" hidden />`;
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
  placeUnitCard(ui);
  if (ui.unitCard) wrap.addEventListener('scroll', () => placeUnitCard(ui), { passive: true });
  renderStatus(ui);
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

export function renderTopBar(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  const sc = score(world, game);
  const need = world.scenario.scoring.germanVictoryAt;
  const pct = Math.max(0, Math.min(100, (sc.total / need) * 100));
  const turns = world.scenario.turns;
  const arrivals = new Set(game.units.filter((u) => u.side === viewer(game) && !u.onMap && u.steps > 0).map((u) => u.arrivesTurn));
  const enemyArrivals = new Set(game.units.filter((u) => u.side !== viewer(game) && !u.onMap && u.steps > 0).map((u) => u.arrivesTurn));
  const from = Math.max(1, Math.min(game.turn - 1, turns - 5));
  const track = Array.from({ length: Math.min(6, turns) }, (_, i) => from + i).map((t) => {
    const cls = t === game.turn ? 'now' : t < game.turn ? 'past' : '';
    const marks = `${arrivals.has(t) ? '<i class="mk own" title="Your reinforcements arrive"></i>' : ''}${enemyArrivals.has(t) ? '<i class="mk foe" title="Enemy reinforcements expected"></i>' : ''}`;
    return `<span class="d ${cls}">${dateOf(world, t)}${marks}</span>`;
  }).join('');
  const idx = PHASES.findIndex((p) => p.id === game.phase);
  const pts = `${sc.total >= 0 ? '+' : ''}${sc.total}`;
  const goalText = viewer(game) === 'german'
    ? `Score ${pts} · you need +${need} when turn ${turns} ends`
    : `Germany ${pts} · hold it to +${world.scenario.scoring.alliedVictoryAt} or less by turn ${turns}`;
  return `<header class="topbar">
    <h1>${world.scenario.name}</h1>
    <div class="track">${track}<span class="muted">· turn ${game.turn} of ${turns}</span></div>
    <ol class="stepper">${PHASES.map((p, i) => `<li class="${i < idx ? 'done' : i === idx ? 'now' : ''}" title="${p.help}"><span>${i + 1}</span>${p.label}</li>`).join('')}</ol>
    <button class="goalbar" data-action="score" title="Click for the score breakdown. Now: ${sc.grade}.">
      <span class="side-chip" style="--side:${sideColor(world, viewer(game))}">${sideName(world, viewer(game))}</span>
      <span>${goalText}</span>
      <span class="bar"><span style="width:${pct}%"></span></span>
      <span class="why">${ui.scoreOpen ? '▴' : '▾'}</span>
    </button>
    <button class="ghost" data-action="fullscreen" title="${document.fullscreenElement ? 'Leave full screen (Esc)' : 'Fill the whole screen'}">${document.fullscreenElement ? '⤡' : '⤢'}</button>
    <button class="ghost" data-action="howto">How to play</button>
    <div class="menu-wrap">
      <button class="ghost" data-action="menu" aria-label="Menu">Menu</button>
      ${ui.menu ? `<div class="menu">
        <button data-action="log">${ui.log ? 'Hide' : 'Show'} battle log</button>
        <button data-action="supply">${ui.showSupply ? 'Hide' : 'Show'} supply</button>
        ${ui.aiReport ? '<button data-action="show-report">What the enemy did last turn</button>' : ''}
        <button data-action="fog">Fog of war: ${ui.fog ? 'on' : 'off'}</button>
        <button data-action="export">Export save</button>
        <button data-action="import">Import save</button>
        <div class="menu-version">${VERSION_LABEL}</div>
        <a class="menu-link" href="${feedbackUrl(ui)}" target="_blank" rel="noopener">Send feedback or report a bug</a>
        <button data-action="new" class="${ui.confirmNew ? 'danger' : ''}">${ui.confirmNew ? 'Click again to quit this game' : 'New game'}</button>
      </div>` : ''}
    </div>
  </header>`;
}

// Where the score comes from, and what pace the player needs. Each row has a key so turns can be compared.
export type ScoreRow = [string, number, string];
export function scoreRows(world: World, game: GameState): ScoreRow[] {
  const sc = world.scenario.scoring;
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
  (game.bonus ?? []).forEach((b, i) => rows.push([`${b.label} (${sideName(world, b.side)})`, b.side === 'german' ? b.points : -b.points, `bonus:${i}`]));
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

export function renderScore(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  const sc = score(world, game), s = world.scenario.scoring;
  const left = Math.max(0, world.scenario.turns - game.turn + 1);
  const ger = viewer(game) === 'german';
  const gap = ger ? s.germanVictoryAt - sc.total : sc.total - s.alliedVictoryAt;
  const pace = gap <= 0
    ? (ger ? `You are on course to win. Hold on to what you have: cities can be retaken.` : `You are on course to win. Keep Germany at +${s.alliedVictoryAt} or less.`)
    : (ger ? `You need ${gap} more point${gap > 1 ? 's' : ''} in ${left} turn${left > 1 ? 's' : ''}: about ${Math.ceil(gap / Math.max(1, left))} a turn. Cities are the fastest way.`
           : `Germany is ${gap} point${gap > 1 ? 's' : ''} over your limit. Retake cities or destroy German units.`);
  return `<div class="card"><div class="card-h">Score ${sc.total >= 0 ? '+' : ''}${sc.total} <button class="link" data-action="score">close</button></div>
    <table class="obj">${scoreRows(world, game).map(([t, v]) => `<tr><td>${t}</td><td class="num">${v >= 0 ? '+' : '−'}${Math.abs(v)}</td></tr>`).join('')}</table>
    <div class="small"><b>${pace}</b></div>
    <div class="small muted">Germany wins at +${s.germanVictoryAt} or more, the Allies at +${s.alliedVictoryAt} or less, counted after turn ${world.scenario.turns}.</div></div>`;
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
  if (game.phase === 'command' && game.side === viewer(game)) return game.turn === 1 && ui.tutorial === null ? 'goal' : 'orders';
  return null;
}
export const cardOpen = (ui: UI, k: string) => dockOpen(ui) === k;

export function foldCard(_ui: UI, _k: string, title: string, body: string): string {
  return `<div class="card"><div class="card-h">${title}</div>${body}</div>`;
}

const DOCK_TABS: [string, string][] = [['goal', 'Goal'], ['advice', 'Advice'], ['orders', 'Orders'], ['arrows', 'Arrows'], ['obj', 'Objectives']];

export function renderDock(ui: UI): string {
  const bodies: Record<string, string> = { goal: renderGoal(ui), advice: renderAdvice(ui), orders: renderOrders(ui), arrows: renderArrows(ui), obj: renderObjectives(ui) };
  const open = dockOpen(ui);
  const tabs = DOCK_TABS.filter(([k]) => bodies[k]);
  return `<div class="dock-tabs">${tabs.map(([k, label]) => `<button class="dock-tab ${open === k ? 'on' : ''}" data-action="dock" data-card="${k}" title="${open === k ? 'Close' : 'Open'} ${label.toLowerCase()}">${label}${k === 'orders' && ui.game!.phase === 'command' && ui.game!.side === viewer(ui.game!) ? ` <span class="cp-n">${ui.game!.commandPoints[viewer(ui.game!)]}</span>` : ''}</button>`).join('')}</div>
    ${open && bodies[open] ? bodies[open] : ''}`;
}

// Advice from a general: the plan's tip for this turn, plus a few hints read from the battle itself.
export function renderAdvice(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  if (game.gameOver || ui.overlay === 'plan' || ui.tutorial !== null) return '';
  const me = viewer(game), plan = planOf(world, game, me);
  if (!plan?.advisor) return '';
  const tip = plan.advice?.find((a) => a.from <= game.turn && game.turn <= a.to);
  const hints: string[] = [];
  const seen = visibleIds(ui);
  // Pockets: enemy units already cut off can be made to surrender.
  const cut = liveUnits(game, enemyOf(me)).filter((u) => seen.has(u.id) && !u.inSupply && world.rules.unitTypes[u.type].movement > 0);
  if (cut.length) hints.push(`${cut.length === 1 ? `${cut[0].name} is` : `${cut.length} enemy units are`} cut off (red dot). Keep ${cut.length === 1 ? 'it' : 'them'} surrounded and ${cut.length === 1 ? 'it' : 'they'} will surrender: that pays a bonus.`);
  // Goals falling due this turn.
  for (const o of game.objectives ?? []) if (o.side === me && !o.done && o.atEndOfTurn === game.turn) hints.push(`"${o.label}" is due at the end of this turn: hold ${o.hold.join(o.any ? ' or ' : ' and ')}.`);
  // Tempo bonuses still open.
  const open = me === 'german' ? world.scenario.places.filter((p) => p.early && game.turn <= p.early.by && !game.early?.includes(p.name) && tempoInReach(world, game, p.name)).sort((a, b) => a.early!.by - b.early!.by) : [];
  if (open[0]) hints.push(`Take ${open[0].name} by ${dateOf(world, open[0].early!.by)} for a +${open[0].early!.vp} tempo bonus.`);
  // Your own units at risk.
  const risk = liveUnits(game, me).filter((u) => danger(world, game, u)).length;
  if (risk) hints.push(`${risk} of your units ${risk === 1 ? 'is' : 'are'} in danger (purple dot). Pull back or put a friend beside ${risk === 1 ? 'it' : 'them'}.`);
  if (!tip && !hints.length) return '';
  return foldCard(ui, 'advice', 'General\'s advice', `<div class="small advice"><div class="muted">${plan.advisor}</div>
    ${tip ? `<div class="advice-tip">“${tip.text}”</div>` : ''}
    ${hints.slice(0, 3).map((h) => `<div class="plan-line">• ${h}</div>`).join('')}</div>`);
}

// What you know about the enemy's secret goal before it's revealed: its size and when it falls due.
function theirObjHint(world: World, game: GameState, them: Side): string {
  const o = game.objectives?.find((x) => x.source === `plan:${them}`);
  if (!o || o.done) return '';
  const when = o.atEndOfTurn === 'end' ? 'at the end of the battle' : `at the end of turn ${o.atEndOfTurn}`;
  return `Their secret goal: hold some places ${when}, worth ${o.points}. You'll see it when it's met, missed or spotted on the map.`;
}

export function renderGoal(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  const s = world.scenario.scoring;
  const me = viewer(game), them = enemyOf(me);
  const mine = planOf(world, game, me), theirs = planOf(world, game, them);
  const myObj = game.objectives?.find((o) => o.source === `plan:${me}`);
  const extra = (game.objectives ?? []).filter((o) => o.side === me && !o.source.startsWith('plan:'));
  const planHtml = mine && ui.overlay !== 'plan' ? `<div class="small plan-line">🔒 <b>Your plan: ${mine.name}.</b> ${myObj ? `${objText(world, myObj)}${myObj.done ? (myObj.done === 'won' ? ' <b>Done.</b>' : ' <span class="warn">Missed.</span>') : ''}` : ''}</div>
    ${extra.map((o) => `<div class="small plan-line">⏳ ${o.source}: ${objText(world, o)}${o.done ? (o.done === 'won' ? ' <b>Done.</b>' : ' Missed.') : ''}</div>`).join('')}
    <div class="small muted">Enemy plan: ${theirs ? (game.planRevealed?.[them] ? `<b>${theirs.name}</b>. ${theirs.blurb}` : `unknown (${(world.scenario.plans?.[them] ?? []).map((p) => p.name).join(', ')}). ${theirObjHint(world, game, them)}`) : 'none'}</div>` : '';
  return foldCard(ui, 'goal', 'Your goal', `<div class="small">${world.scenario.sides[viewer(game)].goal}</div>
    ${planHtml}
    <div class="small muted">Germany wins at +${s.germanVictoryAt} or more, the Allies at +${s.alliedVictoryAt} or less; anything in between is a draw. Losing your own units costs points too.</div>`);
}

export function renderOrders(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  if (game.gameOver) return '';
  if (ui.targeting) {
    const t = world.rules.initiatives.find((i) => i.id === ui.targeting)!;
    return `<div class="card hot"><div class="card-h">${t.name}: pick a target</div><div class="small">${t.description}</div>
      <div class="small muted">Click a purple hex on the map.</div><button data-action="cancel-target">Cancel</button></div>`;
  }
  const mine = game.effects.filter((e) => e.owner === viewer(game));
  if (game.phase !== 'command') {
    const pont = viewer(game) === 'german' ? game.bridgesBuilt.length : 0;
    // Plan and turning-point effects running now (both sides': they change the odds you face too).
    const live = new Map<string, number>();
    for (const m of game.mods ?? []) if (m.from <= game.turn && game.turn <= m.to && m.to < 99) live.set(`${m.label} (${sideName(world, m.side)})`, Math.max(live.get(`${m.label} (${sideName(world, m.side)})`) ?? 0, m.to));
    if (!mine.length && !pont && !live.size) return '';
    return `<div class="card"><div class="card-h">Orders in effect</div>${mine.map((e) => `<div class="small">${e.name}${e.unitId ? `: ${game.units.find((u) => u.id === e.unitId)?.name ?? ''}` : ''}</div>`).join('')}${pont ? `<div class="small">Pontoon bridges: ${pont} (black bars on rivers)</div>` : ''}${[...live].map(([l, to]) => `<div class="small muted">${l}${to > game.turn ? `, until ${dateOf(world, to)}` : ', this turn'}</div>`).join('')}</div>`;
  }
  if (game.side !== viewer(game)) return '';
  const list = availableInitiatives(world, game);
  const cp = game.commandPoints[viewer(game)];
  return `<div class="card"><div class="card-h">Orders <span class="cp">${Array.from({ length: world.rules.command.maxBanked }, (_, i) => `<i class="${i < cp ? 'on' : ''}"></i>`).join('')} ${cp} point${cp === 1 ? '' : 's'}</span></div>
    ${list.map(({ initiative: i, canPlay, reason }) => canPlay
      ? `<div class="order" data-ini="${i.id}"><div class="order-h"><b>${i.name}</b>${costChip(game, i)}</div><div class="small muted">${i.description}</div>
         <button data-action="play">${i.target === 'none' ? 'Play' : 'Choose target'}</button></div>`
      : `<div class="order off" title="${reason}"><div class="order-h"><span>${i.name} <em>· ${(reason ?? '').toLowerCase()}</em></span>${costChip(game, i)}</div></div>`).join('')}
  </div>`;
}

export function costChip(game: GameState, i: Initiative): string {
  const c = orderCost(game, i);
  const why = (game.mods ?? []).filter((m) => (m.kind === 'freeOrder' || m.kind === 'orderCost') && m.id === i.id && m.side === i.side && m.from <= game.turn && game.turn <= m.to);
  if (c < i.cost + (game.orderHeat?.[i.id]?.level ?? 0) && why.length) {
    const area = why.find((m) => m.at) ? ' (only in the area your plan or card names; elsewhere it costs the normal price)' : '';
    return `<span class="cost down" title="${why.map((m) => m.label).join(', ')}: ${c === 0 ? 'free' : 'cheaper'} this turn${area}">${c === 0 ? 'free' : `${c}↓`}${area ? ' in area' : ''}</span>`;
  }
  return c > i.cost
    ? `<span class="cost up" title="Used recently: costs ${c - i.cost} more until you rest it for a turn">${c}↑</span>`
    : `<span class="cost">${c}</span>`;
}

export function renderObjectives(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  const places = [...world.scenario.places].sort((a, b) => b.vp - a.vp);
  return foldCard(ui, 'obj', 'Objectives', `
    <table class="obj">${places.map((p) => {
      const owner = game.owners[hexKey(p.hex!)];
      return `<tr><td>${p.name}${earlyOpen(world, game, p) ? ` <span class="muted" title="Tempo bonus: Germany gets +${p.early!.vp} more, kept for good, if it holds ${p.name} at the end of its turn by ${dateOf(world, p.early!.by)}.">⏱ +${p.early!.vp} by ${dateOf(world, p.early!.by)}</span>` : game.early?.includes(p.name) ? ' <span class="muted">⏱ bonus won</span>' : ''}</td><td class="num">${p.vp}</td><td><i class="dot" style="background:${sideColor(world, owner)}"></i>${sideName(world, owner)}</td></tr>`;
    }).join('')}</table>
    <div class="small muted">Strength destroyed: Allied ${game.stepsLost.allied}, German ${game.stepsLost.german}.${game.evacuatedSteps ? ` Evacuated by sea: ${game.evacuatedSteps} Allied strength (+${Math.floor(game.evacuatedSteps / 2)} Allies).` : ''}</div>
    ${(world.scenario.surrender ?? []).map((s) => {
      const out = game.surrendered?.includes(s.nation);
      const held = s.cities.filter((n) => { const p = world.scenario.places.find((x) => x.name === n); return p && game.owners[hexKey(p.hex!)] === 'german'; }).length;
      return `<div class="small ${out ? '' : 'muted'}">${s.name}: ${out ? `<b>surrendered</b> (+${s.vp} Germany)` : `surrenders if Germany holds ${s.need} of ${s.cities.join(', ')} (${held} now)`}</div>`;
    }).join('')}
    ${world.scenario.places.some((p) => p.name === 'Paris') ? '<div class="small muted">France asks for an armistice if Germany holds Paris and has enough points to win.</div>' : ''}`);
}

export function renderActionBar(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  const sel = ui.selected ? game.units.find((u) => u.id === ui.selected && u.onMap) : undefined;
  let icon = '', title = '', text = '';
  ui.unitCard = '';
  if (sel) {
    const n = unitNums(world, game, sel);
    const type = world.rules.unitTypes[sel.type];
    icon = `<span class="ab-icon" style="background:${sideColor(world, sel.side)}"><svg width="22" height="22" viewBox="0 0 24 24" color="#fff">${UNIT_ICONS[sel.type] ?? ''}</svg></span>`;
    title = sel.name;
    const fx = game.effects.filter((e) => e.unitId === sel.id).map((e) => ({ disrupt: 'disrupted by air (yellow dot): half attack', digIn: 'dug in', rail: 'can move by rail', focus: '', forcedMarch: '', fighterCover: 'centre of fighter cover' })[e.kind]);
    const supply = sel.inSupply ? `${type.name}, ${sel.quality}, strength ${sel.steps} of ${type.maxSteps}, in supply (green dashed line: its supply route; supply reaches ${world.rules.supply.rangeHexes} steps from your map edge, held cities and HQs)`
      : `<b class="warn">Out of supply</b> (red dot): half attack and moves${sel.turnsCutOff ? `, cut off ${sel.turnsCutOff} turn(s), loses a step at ${world.rules.supply.turnsCutOffBeforeStepLoss}` : ''}. ${sel.side === viewer(game) ? cutOffReason(world, game, sel.side, sel.hex).text : ''}`;
    const reachNow = (game.phase === 'move' || game.phase === 'exploit') && sel.movesLeft > 0 ? reachableHexes(world, game, sel) : new Map();
    const canHit = [...reachNow.values()].some(({ hex }) => reachMark(world, game, sel, hex, visibleIds(ui)) === 'attack')
      || liveUnits(game, enemyOf(sel.side)).some((e) => visibleIds(ui).has(e.id) && distance(e.hex, sel.hex) === 1);
    const far = reachNow.size && !canHit && liveUnits(game, enemyOf(sel.side)).some((e) => visibleIds(ui).has(e.id) && distance(e.hex, sel.hex) <= 6)
      ? ` It can't reach a hex next to an enemy this turn: forests and hills cost 2 moves, crossing a river costs extra${type.exploits ? ' (and tanks need a bridge)' : ''}. Move it closer for next turn.` : '';
    const mineSel = sel.side === viewer(game) && game.side === sel.side;
    const tip = !mineSel ? 'enemy unit' : game.phase === 'move' || game.phase === 'exploit'
      ? (sel.movesLeft ? 'click a gold hex to move' : 'finished moving')
      : game.phase === 'combat' ? (sel.hasAttacked ? 'already attacked' : 'click an enemy outlined in red to attack') : 'orders step: units move next';
    title = `${sel.name}: ${tip}`;
    // Everything else goes in a small card beside the counter.
    // The unit plate: four short lines in a fixed spot above the bottom bar, never over the map's gold hexes.
    const note = !sel.inSupply ? '' : fx.filter(Boolean)[0] ?? (far ? "Can't reach an enemy this turn" : hqNote(world, sel) ? 'Headquarters: a moving supply depot' : '');
    ui.unitCard = `<div class="ucard-h">${sel.name} <span class="muted">${type.name.toLowerCase()} · ${sel.quality} · ${sel.steps}/${type.maxSteps}</span></div>
      <div class="ucard-n"><span><b>${n.a}</b> attack</span><span><b>${n.d}</b> defence</span><span><b>${n.m}</b> moves <i>${movesNote(world, game, sel, n.m)}</i></span></div>
      <div class="uc-line">${sel.inSupply ? `<span class="ok">In supply</span>${type.exploits && !type.hq ? '<span class="muted"> · needs bridges to cross rivers</span>' : ''}` : `<b class="warn">Out of supply</b>${sel.turnsCutOff ? `, cut off ${sel.turnsCutOff} turn${sel.turnsCutOff > 1 ? 's' : ''}` : ''}: half attack and moves`}</div>
      <div class="uc-hover muted" data-note="${note.replace(/"/g, '&quot;')}">${note}</div>`;
  } else if (ui.arrowMode) {
    title = `${INTENT[ui.arrowMode].label} arrow order: click its destination`;
    text = `${INTENT[ui.arrowMode].text} The units carry the order out every turn until they arrive or you cancel it.`;
  } else if (ui.group.size) {
    title = `${ui.group.size} unit${ui.group.size > 1 ? 's' : ''} selected`;
    text = 'Gold hexes show where at least one of them can go. Click a hex and they all head there together, leaders in front. Or press Hold the line: units in cities, dug in or already at the front stay put, and the rest move up behind the line without crossing rivers toward the enemy. Shift-click a unit to add or remove it.';
  } else {
    const p = PHASES.find((x) => x.id === game.phase)!;
    title = `${p.label}: ${dateOf(world, game.turn)}`;
    text = hint(ui);
  }
  return `<div class="actionbar">
    ${icon}<div class="ab-text"><div class="ab-title">${title}</div>${ui.notice || text ? `<div class="ab-sub" title="${(`${ui.notice ?? ''} ${text}`).replace(/<[^>]+>/g, '').replace(/"/g, '&quot;')}">${ui.notice ? `<b>${ui.notice}</b> ` : ''}${text}</div>` : ''}</div>
    ${arrowButtons(ui, sel)}
    ${ui.group.size ? '<button class="ghost-btn" data-action="group-hold" title="Units in cities, dug in or already at the front stay put. The rest move up to fill gaps just behind the front, in supply, out of reach of enemy units, never crossing a river toward the enemy.">Hold the line</button><button class="ghost-btn" data-action="group-clear">Clear</button>' : ''}
    ${(game.phase === 'move' || game.phase === 'exploit') && !sel && !ui.group.size && game.side === viewer(game) ? `<span class="selbtns"><button class="ghost-btn" data-action="group-type" data-kind="tanks" title="Select every tank and motorised unit on screen that can still move. Zoom or scroll to choose which front. Then click a hex to send them all there.">Tanks on screen</button><button class="ghost-btn" data-action="group-type" data-kind="foot" title="Select every infantry unit on screen that can still move. Zoom or scroll to choose which front. Then click a hex to send them, or Hold the line.">Infantry on screen</button></span>` : ''}
    ${(game.phase === 'move' || game.phase === 'exploit') && !sel && !ui.group.size ? (() => { const n = quietUnits(world, game).length; return n ? `<button class="ghost-btn" data-action="auto" title="The computer brings up your infantry that is more than 2 hexes behind the front and spreads it along the line. Tanks and headquarters are left to you. You can undo it.">Bring up ${n} rear unit${n > 1 ? 's' : ''}</button>` : ''; })() : ''}
    ${ui.undo.length ? '<button data-action="undo">Undo</button>' : ''}
    <button class="primary" data-action="next" ${game.gameOver ? 'disabled' : ''}>${ui.confirmSkip === 'idle' ? 'Finish moving' : ui.confirmSkip === 'cp' ? 'Continue anyway' : ui.confirmSkip ? (game.phase === 'combat' ? 'Skip attacking' : 'Skip moving') : nextLabel(game)}</button>
  </div>`;
}

// Arrow order buttons: give one to the selection, cancel picking, or carry out the ones you have.
function arrowButtons(ui: UI, sel: Unit | undefined): string {
  const world = ui.world!, game = ui.game!;
  if (game.side !== viewer(game) || game.gameOver) return '';
  if (ui.arrowMode) return '<button class="ghost-btn" data-action="arrow-cancel">Cancel arrow</button>';
  const mine = (game.arrows ?? []).filter((a) => a.side === game.side);
  const canOrder = game.phase !== 'combat' && (ui.group.size > 0 || (sel && sel.side === game.side && world.rules.unitTypes[sel.type].movement > 0));
  const out: string[] = [];
  if (canOrder) out.push(`<button class="ghost-btn bold" data-action="arrow-mode" data-intent="bold" title="Bold: ${INTENT.bold.text}">➚ Bold arrow</button><button class="ghost-btn cautious" data-action="arrow-mode" data-intent="cautious" title="Cautious: ${INTENT.cautious.text}">➚ Cautious arrow</button>`);
  if (!sel && !ui.group.size && (game.phase === 'move' || game.phase === 'exploit') && mine.some((a) => a.unitIds.some((id) => (game.units.find((u) => u.id === id)?.movesLeft ?? 0) > 0)))
    out.push('<button class="ghost-btn" data-action="arrow-run" title="Units under arrow orders move toward their destinations, in their Bold or Cautious style.">Carry out arrows</button>');
  if (!sel && game.phase === 'combat' && mine.length && !ui.target)
    out.push(`<button class="ghost-btn" data-action="arrow-attack" title="Arrow units attack enemies next to them where the odds meet their intent: Bold at ${INTENT.bold.minColumn} or better, Cautious at ${INTENT.cautious.minColumn} or better.">Arrow attacks</button>`);
  return out.join('');
}

// A place name for any hex: the scenario place there, else the nearest named town ("near Dinant").
export function townName(world: World, hex: Hex): string {
  const p = placeAt(world, hex);
  if (p) return p.name;
  const towns = [...world.scenario.places.map((x) => ({ name: x.name, hex: x.hex! })), ...((world.map as any)?.cities ?? []) as { name: string; hex: Hex }[]];
  const best = towns.filter((t) => t.hex).sort((x, y) => distance(x.hex, hex) - distance(y.hex, hex))[0];
  return best ? (distance(best.hex, hex) === 0 ? best.name : `near ${best.name}`) : `hex ${hex[0]},${hex[1]}`;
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

export function hint(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  const mine = liveUnits(game, viewer(game));
  if (game.phase === 'command') { const cp = game.commandPoints[viewer(game)]; return `${PHASES[0].help} You have ${cp} point${cp === 1 ? '' : 's'}.`; }
  if (game.phase === 'move' || game.phase === 'exploit') {
    const n = mine.filter((u) => u.movesLeft > 0).length;
    const risk = mine.filter((u) => danger(world, game, u)).length;
    const cut = mine.filter((u) => !u.inSupply).length;
    const warn = `${risk ? ` ⚠ ${risk} unit${risk > 1 ? 's are' : ' is'} in danger (purple dot).` : ''}${cut ? ` ⚠ ${cut} unit${cut > 1 ? 's are' : ' is'} out of supply (red dot): click one to see why.` : ''}`;
    return (n ? `${PHASES.find((p) => p.id === game.phase)!.help} ${n} of your units can still move.` : 'All your units have moved.') + warn;
  }
  const t = liveUnits(game, enemyOf(viewer(game))).filter((e) => visibleIds(ui).has(e.id) && eligibleAttackers(world, game, e).length).length;
  return t ? `${PHASES[2].help} ${t} enemy unit${t > 1 ? 's are' : ' is'} in reach.` : 'No enemy units are in reach.';
}

export function renderStatus(ui: UI) {
  const el = ui.root.querySelector('#status');
  if (!el || !ui.world || !ui.game) return;
  const h = ui.hoverHex;
  // Only show the tooltip while the pointer is really over a map hex (not a panel that appeared under it).
  const under = mouse.x >= 0 ? document.elementFromPoint(mouse.x, mouse.y) : null;
  if (!h || !under || !under.closest('[data-hex]') || under.closest('.card, .actionbar, .dialog')) { el.textContent = ''; el.classList.remove('on'); return; }
  const world = ui.world, game = ui.game;
  const t = terrainAt(world, h);
  const parts = [`${t.name}: costs ${t.moveCost} to enter${t.defenseShift ? `, defender +${t.defenseShift}` : ''}`];
  const place = placeAt(world, h);
  if (place) parts.unshift(`${place.name}: worth ${place.vp} point${place.vp === 1 ? '' : 's'} to Germany if German-held when the game ends. Now ${sideName(world, game.owners[hexKey(place.hex!)])}.${earlyOpen(world, game, place) ? ` ⏱ Tempo bonus: +${place.early!.vp} more, kept for good, if Germany holds it at the end of its turn by ${dateOf(world, place.early!.by)}.` : ''}`);
  const rivers = new Set<string>();
  let open = 0;
  for (const n of neighbors(h, world.cols, world.rows)) {
    const r = riverBetween(world, h, n);
    if (r) { rivers.add(r); if (unbridgedRiver(world, game, h, n)) open++; }
  }
  if (rivers.size) parts.push(`River ${[...rivers].join(' and river ')}: ${open ? `${open} edge${open > 1 ? 's' : ''} of this hex with no bridge` : 'bridged here'}`);
  const u = unitAt(game, h);
  if (u && visibleIds(ui).has(u.id) && !(u.id === ui.selected && ui.root.querySelector('.ucard .uc-hover'))) {
    const n = unitNums(world, game, u);
    parts.unshift(`${u.name}: attack ${n.a}, defence ${n.d}, moves ${n.m} (${movesNote(world, game, u, n.m)})${unitBadges(world, game, u).map((b) => ` · ${b.text.split('.')[0]}`).join('')}`);
  }
  if (place && depotHexes(world, game, game.owners[hexKey(place.hex!)]).has(hexKey(place.hex!))) parts.push(`supply depot for ${sideName(world, game.owners[hexKey(place.hex!)])}`);
  // Before a move: say what happens if the selected unit goes here.
  const sel = ui.selected ? game.units.find((x) => x.id === ui.selected) : undefined;
  if (sel && !u && (game.phase === 'move' || game.phase === 'exploit') && sel.movesLeft > 0 && reachableHexes(world, game, sel).has(hexKey(h))) {
    const foes = liveUnits(game, enemyOf(sel.side)).filter((e) => visibleIds(ui).has(e.id) && distance(e.hex, h) === 1);
    if (foes.length) {
      const blocked = world.rules.unitTypes[sel.type].exploits && foes.every((e) => unbridgedRiver(world, game, h, e.hex));
      parts.unshift(blocked ? `⚠ From here ${sel.name} could NOT attack: river with no bridge.` : `Moving here puts ${sel.name} next to the enemy: its move ends there, and it can attack in the Attack step.`);
    }
    if (supplied0(world, game, sel.side).has(hexKey(h)) === false) parts.unshift(`⚠ Out of supply here: half attack and moves.`);
    const home = sel.hex;
    sel.hex = h;
    const risk = danger(world, game, sel);
    sel.hex = home;
    if (risk) parts.unshift(`⚠ In danger here${risk}.`);
    const cut = cutByMove(world, game, sel.id, h);
    if (cut.length) parts.unshift(`⚠ Moving here cuts supply to ${cut.slice(0, 3).join(', ')}${cut.length > 3 ? ` and ${cut.length - 3} more` : ''}.`);
  }
  const ctl = controlAt(world, game, h);
  if (ctl) parts.push(`held by ${sideName(world, ctl)}`);
  if (u && game.phase === 'combat' && u.side !== viewer(game) && visibleIds(ui).has(u.id)) {
    const att = eligibleAttackers(world, game, u);
    if (att.length) {
      const p = previewCombat(world, att, u, game);
      const good = p.outcomes.filter((o) => o.result !== 'AL' && o.result !== 'NE').reduce((s, o) => s + o.chance, 0);
      parts.push(`attack at ${p.columnLabel}, ${good} in 6 chance of success`);
    }
  }
  // With a unit selected, the hover note goes into the plate's last line instead of a box over the map.
  const plateLine = ui.root.querySelector('.ucard .uc-hover') as HTMLElement | null;
  if (plateLine) {
    const warn = parts.find((p) => p.startsWith('⚠'));
    plateLine.textContent = (warn ?? (parts.join(' · ') || plateLine.dataset.note || '')).slice(0, 90);
    el.textContent = ''; el.classList.remove('on');
    return;
  }
  el.textContent = parts.join('\n');
  placeStatus(el as HTMLElement);
  el.classList.add('on');
}

export function renderAttackPlanner(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  const target = game.units.find((u) => u.id === ui.target)!;
  const eligible = eligibleAttackers(world, game, target);
  const chosen = eligible.filter((u) => ui.attackers.has(u.id));
  const p = chosen.length ? previewCombat(world, chosen, target, game) : null;
  return `<div class="card planner"><div class="card-h">Attack ${target.name}</div>
    <div class="small muted">Choose which adjacent units join in.</div>
    ${eligible.map((u) => `<label class="check"><input type="checkbox" data-attacker="${u.id}" ${ui.attackers.has(u.id) ? 'checked' : ''}/> ${u.name} <span class="muted">${half(attackStrength(world, u, game))}</span></label>`).join('')}
    ${liveUnits(game, game.side).filter((u) => distance(u.hex, target.hex) === 1 && !eligible.includes(u)).map((u) => `<div class="check off small muted">${u.name}: ${cantJoinReason(world, game, u, target)}</div>`).join('')}
    ${p ? `${verdict(p)}<div class="odds"><span class="big">${p.columnLabel}</span><span class="muted small">${oddsInWords(world, p)}</span></div>
      ${p.modifiers.length ? `<details class="mods-d"><summary class="small">Why these odds (${p.modifiers.length})</summary><ul class="mods">${p.modifiers.map((m) => `<li>${m.text}</li>`).join('')}</ul></details>` : ''}
      <div class="outcomes">${p.outcomes.map((o) => `<div class="outcome ${o.result === 'AL' || o.result === 'NE' ? 'bad' : 'good'}"><i style="width:${(o.chance / 6) * 100}%"></i><span>${RESULT_TEXT[o.result]}</span><b>${o.chance} in 6</b></div>`).join('')}</div>
      <div class="row"><button class="primary" data-action="attack">Attack</button><button data-action="cancel-attack">Cancel</button></div>`
      : '<button data-action="cancel-attack">Cancel</button>'}
  </div>`;
}

// "Strength 11 against 3 is 3:1; the city and river make it 3:2."
// A plain verdict on an attack: the chance of a good result and of losing strength.
export function verdict(p: ReturnType<typeof previewCombat>): string {
  const good = p.outcomes.filter((o) => o.result !== 'AL' && o.result !== 'NE').reduce((s2, o) => s2 + o.chance, 0);
  const loss = p.outcomes.filter((o) => o.result === 'AL').reduce((s2, o) => s2 + o.chance, 0);
  const [cls, word, why] = good >= 5 && loss === 0 ? ['good', 'Good attack', 'it will almost surely work']
    : good >= 4 ? ['good', 'Good attack', `it works ${good} times in 6`]
    : good >= 3 ? ['risky', 'Risky', `it works ${good} times in 6${loss ? `, and ${loss} in 6 you lose strength` : ''}`]
    : ['bad', 'Bad odds', `it works only ${good} in 6${loss ? `, and ${loss} in 6 you lose strength` : ''}. Add units, play an order, or pick a weaker target`];
  return `<div class="verdict ${cls}"><b>${word}</b>: ${why}.</div>`;
}

export function oddsInWords(world: World, p: ReturnType<typeof previewCombat>): string {
  const raw = world.rules.combat.columns[p.baseColumn].label;
  const a = half(p.attack), d = half(p.defense);
  // Shown strengths are rounded, so give the exact ratio too: 15.5 against 4.5 is 3.4 to 1, which is the 3:1 column.
  const ratio = p.defense > 0 ? ` (exactly ${(p.attack / p.defense).toFixed(1)} to 1)` : '';
  if (p.column === p.baseColumn) return `Strength ${a} against ${d}${ratio}: odds ${raw}.`;
  return `Strength ${a} against ${d}${ratio} is ${raw}; the bonuses and penalties (see why) make it ${p.columnLabel} (${p.column > p.baseColumn ? 'better' : 'worse'}).`;
}

export function cantJoinReason(world: World, game: GameState, u: Unit, target: Unit): string {
  const t = world.rules.unitTypes[u.type];
  if (t.attackPerStep === 0) return 'only defends';
  if (u.hasAttacked) return 'already attacked this turn';
  if (unbridgedRiver(world, game, u.hex, target.hex)) return `can't attack across the ${riverBetween(world, u.hex, target.hex)} without a bridge`;
  return "can't join";
}

export function renderOutcome(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  const o = ui.lastOutcome!;
  const adv = o.hexVacated
    ? game.units.filter((u) => o.attackerIds.includes(u.id) && u.onMap && distance(u.hex, o.hexVacated!) === 1 && world.rules.unitTypes[u.type].movement > 0
      && !(world.rules.unitTypes[u.type].exploits && unbridgedRiver(world, game, u.hex, o.hexVacated!)))
    : [];
  return `<div class="card result ${o.result === 'AL' || o.result === 'NE' ? 'bad' : 'good'}">
    <div class="card-h">Rolled ${o.roll}: ${RESULT_TEXT[o.result]}</div><div class="small muted">${o.text}</div>
    ${adv.length ? `<div class="small">The hex is empty. Advance into it?</div>${adv.map((u) => `<button data-action="advance" data-unit="${u.id}">Advance with ${u.name}</button>`).join('')}` : ''}
    <button data-action="dismiss">${adv.length ? 'Stay put' : 'OK'}</button></div>`;
}

export function renderLog(ui: UI): string {
  const game = ui.game!;
  return `<div class="card log"><div class="card-h">Battle log</div>${[...game.log].reverse().slice(0, 60).map((l) => `<div class="log-line"><span class="muted">T${l.turn}</span> ${l.text}</div>`).join('')}</div>`;
}

export function renderKey(ui: UI): string {
  const world = ui.world!;
  return `<div class="key card"><div class="card-h">Key <button class="link" data-action="key" aria-label="Hide key">hide</button></div>
    <div class="small"><i class="sw" style="background:${sideColor(world, 'german')}"></i>German · <i class="sw" style="background:${sideColor(world, 'allied')}"></i>Allied</div>
    <div class="small"><b>Counter number</b>: attack strength (in italics for units that only defend). White dots underneath: strength left. A tick in the corner: done for this step. A red dashed edge: disrupted by air. Hover any unit for defence, moves and details.</div>
    <div class="small"><i class="ln front"></i>Front line · <i class="tint" style="background:${sideColor(world, 'german')}"></i>German-held ground</div>
    <div class="small"><i class="ln river"></i>River · <i class="ln bridge"></i>Bridge · <i class="ln pontoon"></i>Pontoon</div>
    <div class="small">Gold: can move · Pink gold: can move but out of supply there · ⚔ on a gold hex: can attack from there · Blue ⊘: enemy across a river with no bridge (red river edges: tanks can't cross) · Red outline: can attack · Purple: order target</div>
    <div class="small"><i class="supply-sw"></i>Pink hexes (Menu, Show supply): outside your supply</div>
    <div class="small">Dots: <i class="bd" style="background:#d9534f"></i>out of supply (orange dashed ring: encircled) <i class="bd" style="background:#8d6e4f"></i>dug in <i class="bd" style="background:#14b8a6"></i>can move by rail <i class="bd" style="background:#5bc0eb"></i>in reserve <i class="bd" style="background:#f08a24"></i>out on a limb <i class="bd" style="background:#6a1b9a"></i>in danger</div>
    <div class="small">Dashed circle: fighter cover · Faded "?" counter: enemy last seen there</div></div>`;
}
