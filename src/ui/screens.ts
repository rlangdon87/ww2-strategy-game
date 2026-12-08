import { type CombatOutcome, RESULT_TEXT, attackStrength, defenseStrength, eligibleAttackers, previewCombat } from '../engine/combat';
import { readingLink } from './reading';
import {
  advanceAfterCombat, attack, availableInitiatives, cloneState, initiativeTargets, moveUnit, newGame, nextPhase,
  controlAt, orderCost, playInitiative, pontoonEdges, reachableHexes, score, stepPoints, visibleEnemies,
} from '../engine/game';
import { type Hex, distance, hexKey, neighbors, sameHex } from '../engine/hex';
import { unitMaxMoves } from '../engine/movement';
import { cutByMove, cutOffReason, depotHexes, supplyPath, suppliedHexes } from '../engine/supply';
import type { CardDef, GameState, Initiative, Objective, Place, Side, Unit } from '../engine/types';
import { cardDef, planOf, resolveCard } from '../engine/plans';
import {
  type World, edgeKey, enemyOf, hasEffect, liveUnits, lonLatToHex, placeAt, riverBetween, terrainAt, unbridgedRiver, unitAt,
} from '../engine/world';
import { type AiReport, autoMoveQuiet, moveGroup, quietUnits, runAiTurn } from '../engine/ai';
import { UNIT_ICONS } from './icons';
import { SCENARIOS, hasGuidedAllies, scenarioData } from './scenarios';
import europeJson from '../data/europe-context.json';

import { PHASES, UI, VERSION_LABEL, feedbackUrl, dateOf, half, humanSide, sideColor, sideName, marks, marksNote, goalOf, isKnownGame, viewer, visibleIds } from './core';
import { scoreRowHtml, scoreRows } from './panels';
import { retries, turnsBack } from './turns';
import { ic } from './glyphs';
import { renderVerdict, lastDay } from './verdict';
import { renderStudyCard } from './study';
import { renderMedalsEnd } from './medals';
import { renderBestUnit } from './service';
import { commanderCard, optionsLine, renderSetupExtras } from './options';
import { commanderAvailable } from './commander';
import { planSketch, sketchLegend } from './plan-sketch';
import { challengeBrief, challengeButton, challengeLinkRow, renderChallengeEnd, renderInvite } from './challenge';
// ---------- overlays ----------
// Commander play's front door (Round 11.27, Rob: "I don't see the commander play"): a card on the start screen that
// picks the France campaign as Germany with Command the front, so the setup below is ready to start.
const CMD_SCN = 'france-1940';
function commanderDoor(ui: UI): string {
  if (!commanderAvailable(scenarioData(CMD_SCN), 'german')) return '';
  const on = ui.pick.scn === CMD_SCN && ui.pick.side === 'german' && !!ui.pick.command;
  return `<button class="cmd-start ${on ? 'on' : ''}" data-action="pick-commander"><b>New: command the front</b><span>The 1940 campaign as Germany, at army level. Draw a few arrows (which army, where, how hard) and your staff moves the units. Each turn: plan, watch, debrief.</span></button>`;
}
export function renderStart(ui: UI, overlay: boolean): string {
  const resume = overlay && ui.game && !ui.game.gameOver;
  return `<div class="overlay ${overlay ? '' : 'solid'}"><div class="dialog start">
    <h2>Battle of France, 1940 <button class="link" data-action="fullscreen">${document.fullscreenElement ? '⤡ Exit full screen' : '⤢ Full screen'}</button></h2>
    <p class="muted">A turn-based strategy game on a real map of 1940. Command either side against the computer, or play a friend on one screen.</p>
    ${renderInvite(ui)}
    <button class="tut" data-action="tutorial"><b>New here? Play the guided first battle</b><span>A coach walks you through your first turn at Sedan, as Germany against an easy computer. About 5 minutes.</span></button>
    ${hasGuidedAllies() ? '<button class="link tut-2" data-action="tutorial-allies">Second lesson: hold Gembloux as the Allies (5 minutes) ▸</button>' : ''}
    ${commanderDoor(ui)}
    <div class="scn-grid">${SCENARIOS.filter((s) => !s.hidden).map((s) => `<button class="scn ${ui.pick.scn === s.id ? 'on' : ''}" data-action="pick" data-scn="${s.id}"><b>${s.title}</b><span>${s.blurb}</span><span class="muted">${s.length}</span></button>`).join('')}</div>
    ${ui.pick.scn ? `<div class="setup">
      <div><div class="card-h">Your side</div><div class="seg">
        ${([['german', 'Germany'], ['allied', 'Allies'], ['both', 'Two players']] as const).map(([v, l]) => `<button class="${ui.pick.side === v ? 'on' : ''}" data-action="pick-side" data-side="${v}">${l}</button>`).join('')}
      </div></div>
      ${ui.pick.side !== 'both' ? `<div><div class="card-h">Computer</div><div class="seg">
        ${([['easy', 'Easy'], ['normal', 'Normal'], ['hard', 'Hard']] as const).map(([v, l]) => `<button class="${ui.pick.difficulty === v ? 'on' : ''}" data-action="pick-diff" data-diff="${v}">${l}</button>`).join('')}
      </div></div>` : ''}
      ${renderSetupExtras(ui)}
      <button class="primary" data-action="begin">Start battle</button>
    </div>` : '<p class="small muted">Pick a battle to start.</p>'}
    <div class="row">${resume ? '<button data-action="close-overlay">Back to my game</button>' : ''}<button data-action="import">Load a saved game</button><button data-action="cabinet">${ic('star', 14)} Medals</button>${readingLink('')}<a class="feedback" href="${feedbackUrl(ui)}" target="_blank" rel="noopener">Send feedback</a></div>
    ${ui.notice && !ui.game ? `<p class="small"><b>${ui.notice}</b></p>` : ''}
    <div class="version">${VERSION_LABEL}</div>
    <input type="file" id="import-file" accept=".json" hidden />
  </div></div>`;
}

// An objective's places in words: "Sedan and Stonne", "Abbeville or Calais", "3 of Stonne, Laon and Reims".
// and: the word between the last two when all are needed ('and' in sentences, '+' on chips).
export function objPlaces(o: Objective, and = 'and'): string {
  const list = o.hold.length > 1 ? `${o.hold.slice(0, -1).join(', ')} ${o.any || o.count ? (o.count ? 'and' : 'or') : and} ${o.hold[o.hold.length - 1]}` : o.hold[0];
  return o.count && o.count < o.hold.length ? `${o.count} of ${list}` : list;
}
// Whether enough of an objective's places are held right now (all, any one, or at least count).
export function objMet(o: Objective, holds: (name: string) => boolean): boolean {
  const n = o.hold.filter(holds).length;
  return o.count ? n >= Math.min(o.count, o.hold.length) : o.any ? n > 0 : n === o.hold.length;
}
// "reach X by 15 May" for a reach objective (met the first turn it holds), "hold X at the end of turn 3" otherwise.
export function objVerb(o: Objective): string { return o.reach ? 'reach' : 'hold'; }

export function objText(world: World, o: Objective): string {
  const list = objPlaces(o);
  const when = o.reach
    ? (o.atEndOfTurn === 'end' ? 'by the end of the battle' : `by the end of turn ${o.atEndOfTurn} (${lastDay(world, o.atEndOfTurn)})`)
    : (o.atEndOfTurn === 'end' ? 'at the end of the battle' : `at the end of turn ${o.atEndOfTurn} (${lastDay(world, o.atEndOfTurn)})`);
  return `"${o.label}": ${objVerb(o)} ${list}${o.supplied ? ' with a unit in supply' : ''} ${when}${o.maxPocketed ? `, losing no more than ${o.maxPocketed.count} French or British unit in a pocket` : ''}: +${o.points} point${o.points > 1 ? 's' : ''}.`;
}

// Before turn 1: pick your secret opening plan. A side panel, so the map stays in sight: point at a plan and its
// arrows, goal and key moves are drawn on the map (plan-sketch.ts); pick it to review it there before you start.
export function renderPlanPick(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  const me = humanSide(game);
  const plans = world.scenario.plans?.[me] ?? [];
  const look = ui.planLook ? plans.find((p) => p.id === ui.planLook) : undefined;
  // A notice (a failed import, say) shows on the plan panel too: the bottom bar is hidden under it (round 13 bug tester).
  const chip = `<span class="side-chip" style="--side:${sideColor(world, me)}">You command ${sideName(world, me)} · ${dateOf(world, 1)}</span>${ui.notice ? `<p class="plan-notice" role="alert">${ui.notice}</p>` : ''}`;
  if (look) {
    const s = planSketch(world, game, look, me);
    return `<div class="overlay plan-side"><div class="dialog plans side review" data-plan-look="${look.id}">
      ${chip}
      <button class="link plan-back-top" data-action="plan-back">‹ All plans</button>
      <h2>${look.name}${look.historical ? ' <span class="badge">1940</span>' : ''}</h2>
      <p>${look.blurb}</p>
      ${sketchLegend(s)}
      <div class="plan-facts">
        <span class="pl"><i>You get</i> ${look.gain}</span>
        <span class="pl"><i>You give up</i> ${look.give}</span>
        <span class="pl"><i>Watch for</i> ${look.watch}</span>
        <span class="pl goal"><i>Secret goal</i> ${objText(world, look.objective)}</span>
        ${look.advisor ? `<span class="pl"><i>Advice from</i> ${look.advisor}</span>` : ''}
      </div>
      ${look.history ? `<p class="small muted">${look.history}</p>` : ''}
      <div class="plan-go"><button class="primary" data-action="confirm-plan" data-plan="${look.id}">Start with this plan</button><button data-action="plan-back">Back to the plans</button></div>
    </div></div>`;
  }
  return `<div class="overlay plan-side"><div class="dialog plans side">
    ${chip}
    <h2>${world.scenario.name}</h2>
    <p class="small">${world.scenario.description}</p>
    <p class="small"><b>Your goal:</b> ${goalOf(world, game, me)}</p>
    <h3>Pick your secret opening plan</h3>
    <p class="muted small">The enemy picks one too, without seeing yours${game.ai?.difficulty === 'easy' ? ' (on Easy the computer always plays what happened in 1940)' : ''}. Each plan gives a small advantage, has a weak spot, and adds a secret goal worth points. <b class="plan-hint"><span class="on-hover">Point at a plan to see it on the map.</span><span class="on-touch">Tap a plan to see it on the map.</span></b></p>
    <div class="plan-grid">${plans.map((p) => `<button class="plan" data-action="pick-plan" data-plan="${p.id}" data-hl="plan:${p.id}">
      <b>${p.name}${p.historical ? ' <span class="badge">1940</span>' : ''}</b>
      <span>${p.blurb}</span>
      <span class="pl"><i>You get</i> ${p.gain}</span>
      <span class="pl"><i>You give up</i> ${p.give}</span>
      <span class="pl goal"><i>Secret goal</i> ${objText(world, p.objective)}</span>
      <span class="plan-more">See it on the map ›</span>
    </button>`).join('')}</div>
    <p class="muted small plan-foe">The computer commands ${game.ai?.side === 'allied' ? 'the ' : ''}${sideName(world, enemyOf(me))} (${game.ai?.difficulty ?? 'normal'}).${game.ai?.side === world.scenario.firstSide ? ' It moves first.' : ''} Each turn: Orders, then Move, Attack and Exploit. <button class="link" data-action="howto">How to play</button></p>
    ${commanderCard(world, game)}${optionsLine(world, game)}
  </div></div>`;
}

// A turning point: one historical decision with two options, each with a clear cost.
export function renderCard(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  const c = cardDef(world, game.pendingCard!)!;
  return `<div class="overlay"><div class="dialog tcard">
    <span class="side-chip" style="--side:${sideColor(world, c.side)}">Turning point · ${dateOf(world, game.turn)}</span>
    <h2>${c.title}</h2>
    <p>${c.situation}</p>
    <p class="small muted">In 1940 this came on ${c.date}. In your battle it comes now.</p>
    <div class="tc-opts">${c.options.map((o, i) => `<button class="tc-opt" data-action="card-pick" data-opt="${i}"><b>${o.label}</b><span>${o.blurb}</span></button>`).join('')}</div>
    ${cardGlossary(world, c)}
    <p class="small muted">One of these is what happened in 1940; you'll see which after the battle.</p>
  </div></div>`;
}

// Plain words for the terms a card uses: each order it names, and what "better odds" means.
function cardGlossary(world: World, c: CardDef): string {
  const text = c.options.map((o) => o.blurb).join(' ');
  const lines: string[] = [];
  for (const ini of world.rules.initiatives) if (text.includes(ini.name)) lines.push(`<b>${ini.name}</b>: ${ini.description}`);
  if (/odds/.test(text)) lines.push('<b>Better odds</b>: each step moves an attack one column up the table, for example 2:1 becomes 3:1, so it wins noticeably more often. Worse odds work the other way.');
  if (/dig in/i.test(text)) lines.push('<b>Dig in</b>: dug-in units are harder to attack (odds one step worse for the attacker).');
  return lines.length ? `<div class="glossary small">${lines.map((l) => `<div>${l}</div>`).join('')}</div>` : '';
}

export function plansSummary(world: World, game: GameState): string {
  if (!game.plans) return '';
  const g = planOf(world, game, 'german'), a = planOf(world, game, 'allied');
  const cards = (game.cardChoices ?? []).map((ch) => {
    const c = cardDef(world, ch.id)!;
    const o = c.options[ch.option];
    const hist = c.options.find((x) => x.historical);
    return `<div class="log-line"><b>${c.title}</b> (${sideName(world, ch.side)}): ${o.label}. ${o.historical ? 'As in 1940.' : `In 1940: ${hist?.label ?? ''}.`} <span class="muted">${c.history ?? ''}</span></div>`;
  });
  return `<div class="card-h">The plans</div><div class="report">
    <div class="log-line"><b>Germany:</b> ${g?.name ?? '-'}${g?.historical ? ' (as in 1940)' : ''}. <b>Allies:</b> ${a?.name ?? '-'}${a?.historical ? ' (as in 1940)' : ''}.</div>
    ${cards.length ? cards.join('') : '<div class="log-line muted">No turning points came up.</div>'}</div>`;
}

export function renderBriefing(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  return `<div class="overlay"><div class="dialog">
    <span class="side-chip" style="--side:${sideColor(world, humanSide(game))}">You command ${game.ai ? sideName(world, humanSide(game)) : 'both sides'} · ${dateOf(world, 1)}</span>
    <h2>${world.scenario.name}</h2>
    <p>${world.scenario.description}</p>
    ${game.ai ? `<p><b>Your goal:</b> ${goalOf(world, game, humanSide(game))}</p>
    <p class="muted">The computer commands ${game.ai.side === 'allied' ? 'the ' : ''}${sideName(world, game.ai.side)} (${game.ai.difficulty}).${game.ai.side === world.scenario.firstSide ? ' It moves first.' : ''}</p>
    ${commanderCard(world, game)}`
    : `<p><b>Germany:</b> ${goalOf(world, game, 'german')}</p>
    <p><b>Allies:</b> ${goalOf(world, game, 'allied')}</p>`}
    ${optionsLine(world, game)}${challengeBrief(ui)}
    <p class="muted">Each turn: Orders, then Move, Attack and Exploit. Click a unit to start; the bar at the bottom always tells you what to do next.</p>
    <div class="row"><button class="primary" data-action="close-overlay">Start</button><button data-action="howto">How to play</button></div>
  </div></div>`;
}

export function renderHowTo(ui: UI): string {
  const world = ui.world;
  const sc = world ? marks(world, ui.game) : undefined;
  return `<div class="overlay"><div class="dialog wide howto">
    <button class="close-x" data-action="close-overlay" aria-label="Close">✕</button>
    <h2>How to play</h2>
    <h3>Each turn has four steps</h3>
    <ol>${PHASES.map((p) => `<li><b>${p.label}.</b> ${p.help}</li>`).join('')}</ol>
    <p class="muted small">The bar at the bottom of the screen always says what to do next. Click a unit to see its card beside it; hover over anything on the map for details. The tabs at the top left (Goal, Advice, Orders, Objectives) open one panel at a time.</p>
    <h3>Three things to know</h3>
    <ul>
      <li><b>Rivers.</b> Tanks and trucks can only cross a river, or attack across one, where there is a bridge. Germany can build pontoon bridges; the Allies can blow bridges up.</li>
      <li><b>Supply</b> (click any of your units to see its route as a dashed line).
        <ul>
          <li>Supply starts at your map edge and reaches a set number of steps (shown when you click a unit; enemy-held ground counts double). A city you have held for a turn, or a headquarters that is itself supplied, restarts the count, so a chain of cities and HQs carries supply forward.</li>
          <li>The route can't pass enemy units, or empty hexes next to an enemy unit. Your own unit standing in such a hex keeps it open. Enemy-held ground costs double.</li>
          <li>Keep it flowing: move HQs up about 3 hexes behind your tanks, keep cities on the route occupied, and follow tanks with infantry so nobody slips in behind. Pink move hexes are out of supply, and the game warns you when a move would cut other units off.</li>
          <li>Cut-off units (orange dot) have half attack and moves, lose a step after 2 turns and surrender after 3 (fortresses never surrender). Each unit that surrenders in a pocket gives the other side 2 bonus points on top of its strength, so encircling the enemy pays.</li>
        </ul></li>
      <li><b>Points.</b> ${sc ? `Germany scores for every city it holds and for Allied strength destroyed. The Allies score for German strength destroyed. Cities marked ⏱ pay a tempo bonus if Germany takes them by a set date, and that bonus is kept even if the city is lost later.${sc.maxStepPoints !== undefined ? ` Destroyed strength scores in full up to ${sc.maxStepPoints} steps per side here, then at half rate, so breaking through matters more than grinding.` : ''} After each enemy turn, the report shows what each side's turn did to the score. Cities taken on the very last move of the battle don't count, because the enemy has no chance to answer. Only the score after the last turn counts: Germany wins at +${sc.germanVictoryAt} or more, the Allies at ${sc.alliedVictoryAt >= 0 ? '+' : '−'}${Math.abs(sc.alliedVictoryAt)} or less.` : 'Germany scores for cities and destroyed strength; the Allies for destroyed German strength.'}</li>
    </ul>
    <h3>Attacking</h3>
    <p>Click an enemy outlined in red. The attack planner shows your strength against theirs (like 3:1) and every bonus and penalty before you commit. More strength means a better result.</p>
    <p><b>Known results</b> (the usual way to play): no die. The planner shows the one result your attack will have, on a track from Thrown back to Broken, and how much more strength reaches the next one. Only what the enemy hides can change it. Each headquarters in supply lets a side hide one reserve: a unit that holds still and backs up friends near it, joins the first attack that would succeed and takes the first loss. You see how many reserves the enemy has, not where; possible ones are ringed when you plan an attack. Air reconnaissance (Orders) or a probe finds them; an attack on a neighbour draws one out. Put your own units in reserve with Hold in reserve on the unit's plate (key R). A Broken defender can be pursued one hex further.</p>
    <p><b>Dice</b> (pick it on the start screen instead): each attack rolls a die. The planner shows the chance of each result, and better odds mean better results.</p>
    <p><b>Steady luck</b> (picked on the start screen, on for Easy): an attack where 4 or more of the 6 rolls do some good can't fail twice in a row. The planner says when it covers an attack.</p>
    <details><summary>More rules</summary>
    <ul>
      <li><b>Orders</b> cost command points: air strikes weaken a target, Schwerpunkt or Counterattack improves attacks around one spot, defenders can dig in. An order used turn after turn costs more (shown with ↑) until you rest it for a turn.</li>
      <li><b>Moving next to an enemy</b> stops a unit. You can move through your own units but not end on one.</li>
      <li><b>Exploit:</b> after attacks, tanks and motorised units that did not attack (or that advanced into a gap) move again at half speed.</li>
      <li><b>Encirclement:</b> cut-off units get an orange dashed ring. They lose a step after 2 turns and surrender after 3.</li>
      <li><b>Headquarters</b> (flag counters) are moving supply depots. Each one destroyed or cut off costs 1 command point every turn. A destroyed headquarters is rebuilt once, 2 turns later.</li>
      <li><b>Reserves:</b> a tank or motorised unit that stays still, in supply and away from the enemy, gets a light blue dot. Friendly units right next to it then defend at better odds.</li>
      <li><b>Out on a limb:</b> an orange dot means a unit has no friend within 2 hexes. Lone tanks deep in enemy ground are easy to surround, so bring infantry behind them.</li>
      <li><b>Combined arms:</b> attacks mixing tanks with infantry get better odds.</li>
      <li><b>Support:</b> a unit holding a city or town with a friendly fighting unit beside it is 1 step harder to shift. That goes for the enemy too, so attack the one standing alone.</li>
      <li><b>Air power:</b> fighter cover turns back half of the enemy air strikes within 3 hexes.</li>
      <li><b>Surrender:</b> the Netherlands and Belgium give up when enough of their cities fall. The Allies can evacuate units by sea from a port they hold.</li>
      <li><b>Terrain:</b> forests, hills, cities, polders and forts slow movement and protect defenders.</li>
      <li><b>Fog of war</b> hides enemy units until yours are close (forests hide them until you are next to them).</li>
    </ul></details>
    <h3>Controls</h3><p>Drag the map to move around, and use + and − to zoom; 🌍 shows all of Europe. Undo takes back a move unless it revealed enemy units.</p><p><b>Moving many units at once:</b> shift-click units to add them to a group, shift-drag a box around them, double-click a unit to pick its whole formation, or use All tanks / All infantry. Then click a hex and they all head there, or press Hold the line to spread them along the front.</p><p><b>Arrow orders:</b> with units selected, press <b>Bold arrow</b> or <b>Cautious arrow</b> and click a destination. The units then head there by themselves at the start of every movement phase until they arrive. <b>Bold</b>: tanks and motorised units get +1 movement, may stop next to the enemy, and Arrow attacks go in at 3:2 or better. <b>Cautious</b>: units never stop next to two or more enemy units, units that hold still dig in, and Arrow attacks go in only at 2:1 or better. In the Attack phase, press <b>Arrow attacks</b> to let them fight. Cancel an arrow from the Arrow orders panel.</p><h3>How a battle is fought</h3><p><b>Attack styles.</b> <b>Hasty</b> is the normal attack. <b>Prepared</b>: in the Attack step, open an attack and press <i>Prepare for next turn</i>; those units stand still, and next turn an attack on that hex that includes one of them is 1 step better, ignores thick armour and lights Support, but can't advance afterwards. The enemy sees the violet marker. <b>Probe</b>: a careful look with a unit of 2+ steps. 1 in 6 the prober loses a step, 1 in 6 the defender pulls back, and you learn its traits, its orders and whether a reserve waits beside it.</p><p><b>Stand fast.</b> Select one of your regular or veteran units and press <i>Order: stand fast</i>. If attacked, retreats become step losses and the attacker can't advance into its hex. Green troops can't stand fast, and each step lost scores for the enemy.</p><p><b>Combined arms.</b> The attack planner shows three slots: Tanks, Infantry and Support. Tanks with infantry: odds 1 step better. All three (Support comes from a German Stuka strike or a Prepared attack) break a Stand fast order. Tanks alone against forest, hills, city or polder: 1 step worse.</p><p><b>Traits and doctrine.</b> 🛡 Thick armour (French heavy tanks): Hasty attacks on it 1 step worse. ⛽ Fuel-hungry: can't attack after moving more than 2 hexes. 📡 Radio: no command delay. 💔 Brittle reservists: shaken (attacks 1 step better) when they or a neighbour are hit from the air, broken or destroyed. Allied units without radio that moved make rushed attacks (1 step worse), but French and British regulars that held still have fire plans (Hasty attacks on them 1 step worse) until an air strike disrupts them. Enemy traits and orders stay hidden until you probe, attack, or stand next to the unit for a turn. Chevrons on a counter show training: none green, one regular, two veteran.</p>
    <button class="primary" data-action="close-overlay">Back to the game</button>
  </div></div>`;
}

// The score story of the last round: what your turn earned, what the enemy's turn cost you.
export function recapHtml(world: World, game: GameState, rep: AiReport): string {
  const r = (rep as { recap?: { mine: string[]; enemy: string[]; from: number; to: number; prev: number } }).recap;
  if (!r) return '';
  const sign = (n: number) => `${n >= 0 ? '+' : '−'}${Math.abs(n)}`;
  const me = sideName(world, viewer(game)), them = sideName(world, enemyOf(viewer(game)));
  const good = viewer(game) === 'german' ? 'higher is better for you' : 'lower is better for you';
  return `<div class="recap"><div><b>Score now ${sign(r.to)}</b> <span class="muted">(${good}; it was ${sign(r.prev)} when your last turn began)</span></div>
    <div class="small">Your turn (${me}): ${r.mine.length ? r.mine.join(', ') : 'no change'}.</div>
    <div class="small">The ${them} turn: ${r.enemy.length ? r.enemy.join(', ') : 'no change'}.</div>${attacksRecap(game)}</div>`;
}

const KIND_NAME: Record<string, string> = {
  terrain: 'terrain', river: 'rivers', supply: 'enemy supply', air: 'air strikes', order: 'orders', plan: 'plans and cards',
  arms: 'combined arms', reserve: 'enemy reserves', support: 'units beside each other', trait: 'traits (armour, panic)', doctrine: 'doctrine (command delay, fire plans)', style: 'prepared attacks',
};
const luckWord = (luck: number, n: number) => !n ? '' : luck / n > 0.6 ? 'good' : luck / n < -0.6 ? 'bad' : 'about average';

// "Your 5 attacks this turn: +6 steps from combined arms and air, −4 from rivers and terrain. Luck: about average."
function attacksRecap(game: GameState): string {
  const f = game.fought?.[viewer(game)];
  const t = f?.turn[game.turn - 1];
  if (!t?.n) return '';
  return `<div class="small">Your ${t.n} attack${t.n > 1 ? 's' : ''} last turn: +${t.up} odds steps from what helped, −${t.down} from what hindered.${game.options?.combat === 'known' ? '' : ` Luck: ${luckWord(t.luck, t.n)}.`}</div>`;
}

// The end screen's "How you fought" panel.
function howYouFought(game: GameState): string {
  const f = game.fought?.[viewer(game)];
  if (!f?.n) return '';
  const kinds = Object.entries(f.kinds).filter(([, v]) => v);
  const best = kinds.filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1])[0];
  const worst = kinds.filter(([, v]) => v < 0).sort((a, b) => a[1] - b[1])[0];
  return `<div class="card-h">How you fought</div><p class="small">${f.n} attacks: ${f.hasty} hasty, ${f.prepared} prepared, ${f.probe} probes.
    ${best ? `What helped you most: ${KIND_NAME[best[0]] ?? best[0]} (+${best[1]} odds steps in all).` : ''}
    ${worst ? `What cost you most: ${KIND_NAME[worst[0]] ?? worst[0]} (−${-worst[1]}).` : ''}
    ${game.options?.combat === 'known' ? '' : `Your luck over the battle: ${luckWord(f.luck, f.n)}.`}</p>`;
}

// What the player may learn of the enemy's turn: log lines (through the fog) and the moves they could see.
function reportNews(ui: UI) {
  const game = ui.game!, rep = ui.aiReport!;
  const enemy = enemyOf(viewer(game));
  const seen = visibleIds(ui);
  const lines = game.log.slice(rep.logFrom).filter((l) => !/ begins\. /.test(l.text) && (l.side === enemy || /surrender|armistice|capture|retake/.test(l.text)));
  // Orders the enemy played are told by name only when they touch your units; everything else is hidden by fog.
  const myNames = game.units.filter((u) => u.side === viewer(game)).map((u) => u.name);
  const shown = lines.filter((l) => !ui.fog || /capture|retake|surrender|armistice|Evacuation|paratroop|Air Division|bridge|digs in|rail|Turning point|Intelligence|achieve|miss/i.test(l.text) || myNames.some((n) => l.text.includes(n)))
    // Their rolls: say whose luck it was.
    .map((l) => ({ ...l, text: l.text.replace(/a good roll\./, 'a good roll for them.').replace(/a bad roll\./, 'a bad roll for them.') }));
  const moved = rep.moves.filter((m) => seen.has(m.unitId)).length;
  return { shown, moved };
}

export function reportHasNews(ui: UI): boolean {
  if (!ui.aiReport) return false;
  const { shown, moved } = reportNews(ui);
  const r = (ui.aiReport as { recap?: { to: number; prev: number; enemy: string[] } }).recap;
  return shown.length > 0 || moved > 0 || !!r?.enemy.length;
}

// The enemy's turn, as a panel in the dock so it never covers the arrows it describes.
// The full enemy log (behind a link on the Since card): every line you may know, and the score story.
export function renderReport(ui: UI, inner = false): string {
  const world = ui.world!, game = ui.game!, rep = ui.aiReport;
  if (!rep) return '';
  const { shown, moved } = reportNews(ui);
  const step = ui.showStep ?? 0;
  return `<div class="${inner ? 'report-inner' : 'card report-card'}">${inner ? '' : '<div class="card-h">What the enemy did</div>'}
    <div class="small muted">${moved ? `${moved} enemy move${moved > 1 ? 's' : ''} you could see, marked with red arrows.` : 'You saw no enemy units move.'} Your turn: ${dateOf(world, game.turn)}.</div>
    ${moved && !inner ? `<button class="ghost-btn show-me" data-action="show-move">${step ? `Next move (${Math.min(step, moved)} of ${moved})` : 'Show me each move'}</button>` : ''}
    ${recapHtml(world, game, rep)}
    <div class="report">${shown.length ? shown.map((l) => `<div class="log-line">${l.text}</div>`).join('') : '<div class="log-line muted">No attacks on your units.</div>'}</div>
  </div>`;
}

export function renderHandoff(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  return `<div class="overlay solid"><div class="dialog">
    <span class="side-chip" style="--side:${sideColor(world, game.side)}">${sideName(world, game.side)}</span>
    <h2>${dateOf(world, game.turn)}: ${sideName(world, game.side)} to move</h2>
    <p>Pass the device to whoever plays ${sideName(world, game.side)}.</p>
    ${isKnownGame(game) ? `<p class="handoff-secret">${ic('eye', 14)} Each side's reserves, and what it has found, stay hidden from the other player. No peeking.</p>` : ''}
    <p class="muted">${goalOf(world, game, game.side)}</p>
    <button class="primary" data-action="close-overlay">I play ${sideName(world, game.side)}: start my turn</button>
  </div></div>`;
}

export function renderGameOver(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  const sc = score(world, game);
  const S = marks(world, game);
  const me = viewer(game);
  const germanWon = sc.total >= S.germanVictoryAt, alliedWon = sc.total <= S.alliedVictoryAt;
  let title = sc.grade;
  if (game.ai) {
    const won = me === 'german' ? germanWon : alliedWon;
    const lost = me === 'german' ? alliedWon : germanWon;
    title = won ? `Victory! ${sc.grade}` : lost ? `Defeat: ${sc.grade}` : 'Draw: neither side reached its goal';
  }
  if (game.armistice) title = me === 'german' || !game.ai ? 'France asks for an armistice: German victory' : 'Defeat: France asks for an armistice';
  const pts = (n: number) => `${n >= 0 ? '+' : '−'}${Math.abs(n)}`;
  const held = world.scenario.places.filter((p) => game.owners[hexKey(p.hex!)] === p.owner);
  const lastEnemy = ui.aiReport ? game.log.slice(ui.aiReport.logFrom).filter((l) => l.side !== me).slice(-6) : [];
  // Cities taken on the battle's last move that went back (the last-move rule), from the log.
  const reverted = game.log.filter((l) => /taken on the last move of the battle/.test(l.text)).map((l) => l.text);
  return `<div class="overlay"><div class="dialog wide">
    <h2>${title}</h2>
    <p>Germany finished on <b>${pts(sc.total)}</b>. Germany needed ${pts(S.germanVictoryAt)} or more to win; the Allies needed ${pts(S.alliedVictoryAt)} or less. <span class="muted small">${marksNote(world, game)}</span></p>
    ${renderChallengeEnd(ui)}
    ${renderStudyCard(ui)}
    ${renderVerdict(ui)}
    ${renderMedalsEnd(ui)}
    ${game.ai ? renderBestUnit(game, me) : (['german', 'allied'] as Side[]).map((sd) => renderBestUnit(game, sd, `Best ${sd === 'german' ? 'German' : 'Allied'} unit`)).join('')}
    <table class="obj summary">
      ${scoreRows(world, game).map((r) => scoreRowHtml(r, me)).join('')}
      <tr><td><b>Final score</b></td><td class="num"><b>${pts(sc.total)}</b></td><td></td></tr>
    </table>
    ${reverted.length ? `<p class="small"><b>Last-move rule:</b> ${reverted.join(' ')} A city taken on the very last move of the battle goes back to whoever held it before, because the other side has no chance to answer.</p>` : ''}
    <p class="small muted">Cities still in Allied hands: ${held.map((p) => p.name).join(', ') || 'none'}.</p>
    ${plansSummary(world, game)}
    ${howYouFought(game)}
    ${lastEnemy.length ? `<div class="card-h">The enemy's last turn</div><div class="report">${lastEnemy.map((l) => `<div class="log-line">${l.text}</div>`).join('')}</div>` : ''}
    ${retryRow(ui)}
    <div class="row"><button class="primary" data-action="new">Play again</button>${challengeButton(ui)}<button data-action="review">Look at the final map</button><a class="feedback" href="${feedbackUrl(ui)}" target="_blank" rel="noopener">Tell us what you thought</a></div>
    ${challengeLinkRow(ui)}
  </div></div>`;
}

// Try a turn again: one chip per turn the game kept, newest last. Games against the computer only.
function retryRow(ui: UI): string {
  const world = ui.world!, turns = turnsBack(ui);
  if (!turns.length) return '';
  const n = retries();
  return `<div class="retry-row" data-budget="14" data-panel="retry"><span>${ic('rewind', 15)} Try again from turn</span>${turns.map((t) => `<button class="tchip" data-action="back-to" data-turn="${t}" title="${dateOf(world, t)}">${t}</button>`).join('')}${n ? `<span class="muted small">went back ${n}×</span>` : ''}</div>`;
}
