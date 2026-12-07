// The aim, the general's advice and the score as pictures (round 10.5c, M2). The aim strip is icons: target place,
// date, points and an on/off-track pill (tick or cross), then the general's advice as up to 3 numbered steps.
// Hover or tap any of them and the map lights up (focus.ts). The victory tug meter replaces the score sentence.
import { score, tempoInReach } from '../engine/game';
import { hexKey } from '../engine/hex';
import { planOf } from '../engine/plans';
import { type World, enemyOf, liveUnits } from '../engine/world';
import type { GameState } from '../engine/types';
import { type UI, dateOf, sideColor, sideName, viewer, visibleIds } from './core';
import { firstUse, generalChip, ic } from './glyphs';
import { currentAdvice } from './focus';
import { aimOf } from './panels';
import { objText } from './screens';
import { danger } from './map';
import { fmtPts } from './clarity';
import { isGuided } from './guide';

const q = (s: string) => s.replace(/"/g, '&quot;').replace(/<[^>]+>/g, '');

// The on/off-track pill: a tick or a cross as well as the colour, so it never relies on colour alone.
export function statusPill(status: string, left?: number): string {
  switch (status) {
    case 'on': return `<span class="pill ok">${ic('check', 11)}on track</span>`;
    case 'done': return `<span class="pill ok">${ic('check', 11)}done</span>`;
    case 'off': return `<span class="pill off">${ic('cross', 11)}off track</span>`;
    case 'todo': return `<span class="pill todo">○ to do</span>`; // the guided battle's first turn: never "off track" before it had a chance
    case 'missed': return `<span class="pill off">${ic('cross', 11)}missed</span>`;
    case 'due': return `<span class="pill due">${ic('clock', 11)}${left} turn${left === 1 ? '' : 's'}</span>`;
    default: return '';
  }
}

export function renderAimStrip(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  if (game.gameOver || ui.overlay === 'plan' || window.innerWidth < 900) return '';
  const me = viewer(game);
  const a = aimOf(world, game, me);
  const { plan, tip, steps } = ui.tutorial === null ? currentAdvice(world, game, me) : { plan: undefined, tip: undefined, steps: [] };
  const busy = !!(ui.lastOutcome || ui.target || ui.tutorial !== null || ui.scoreOpen);
  const why = (a.status === 'off' || a.status === 'due') && a.missing.length ? ` Not held yet: ${a.missing.join(', ')}.` : '';
  const body = a.places
    ? `<b>${a.places}</b><span class="chip-d">${ic('clock', 12)}${a.when === 'end' ? 'end' : a.when}</span><span class="chip-p">${a.pts}</span>${statusPill(isGuided(ui) && game.turn === 1 && a.status === 'off' ? 'todo' : a.status, a.left)}`
    : `<span class="aim-goal">${world.scenario.sides[me].goal.split(/[.:]/)[0]}</span>`;
  const main = `<button class="aim-main" data-action="hl-pin" data-key="aim" data-hl="aim" title="${q(`${a.label ? `${a.label}: ${a.goal}.` : a.goal}${why} Hover or tap to see it on the map.`)}">${ic('aim', 16, 'gold')}${firstUse('aim', 'aim')}${body}</button>`;
  const who = plan?.advisor ? plan.advisor.split(',')[0].split(' ').pop() : '';
  const stepHtml = steps.length
    ? `<span class="aim-sep"></span><span class="aim-steps">${generalChip(plan?.advisor)}${steps.map((s, i) => `${i ? '<span class="aim-gt">›</span>' : ''}<button class="aim-step" data-action="hl-pin" data-key="step:${s.n}" data-hl="step:${s.n}" title="${q(`${s.label}: ${tip!.text}`)}"><span class="n">${s.n}</span>${ic(s.icon, 13)}<span class="lbl">${s.label}</span></button>`).join('')}</span>`
    : '';
  const bubble = tip ? `<button class="aim-tip" data-action="dock" data-card="advice" title="${q(`${who ? `${who}: ` : ''}${tip.text}`)}">${ic('bubble', 15)}</button>` : '';
  return `<div class="aimstrip ${busy ? 'narrow' : ''}" data-budget="32" data-panel="aim" data-hl-group="advice">${main}${busy ? '' : stepHtml}${bubble}</div>`;
}

// The victory tug meter: Allied win / draw / German win zones, with "you are here". It slides and pulses when
// the score moves, and rings a bell when a city changes hands (see noteTug).
export function tugRange(world: World) {
  const s = world.scenario.scoring as World['scenario']['scoring'] & { germanDecisiveAt?: number; alliedDecisiveAt?: number };
  const gap = Math.max(4, s.germanVictoryAt - s.alliedVictoryAt);
  const lo = Math.min(s.alliedDecisiveAt ?? s.alliedVictoryAt - gap, s.alliedVictoryAt - 2);
  const hi = Math.max(s.germanDecisiveAt ?? s.germanVictoryAt + gap, s.germanVictoryAt + 2);
  return { lo, hi, a: s.alliedVictoryAt, g: s.germanVictoryAt };
}
export const tugPct = (world: World, v: number) => { const r = tugRange(world); return Math.max(1.5, Math.min(98.5, ((v - r.lo) / (r.hi - r.lo)) * 100)); };

let lastTug: { key: string; total: number; owners: string } | null = null;
// Where the marker was last drawn, so the new one can slide from there. Returns the start percentage and whether
// a city changed hands since (for the pulse and the bell).
export function noteTug(world: World, game: GameState): { from: number; moved: boolean; flipped: boolean } {
  const total = score(world, game).total;
  const owners = world.scenario.places.map((p) => game.owners[hexKey(p.hex!)]).join('');
  const key = world.scenario.id;
  const prev = lastTug && lastTug.key === key ? lastTug : null;
  lastTug = { key, total, owners };
  if (!prev) return { from: tugPct(world, total), moved: false, flipped: false };
  return { from: tugPct(world, prev.total), moved: prev.total !== total, flipped: prev.owners !== owners };
}

export function renderTug(ui: UI, from: number, pulse: boolean): string {
  const world = ui.world!, game = ui.game!;
  const sc = score(world, game);
  const r = tugRange(world);
  const me = viewer(game);
  const pa = tugPct(world, r.a), pg = tugPct(world, r.g), now = tugPct(world, sc.total);
  const pts = fmtPts(sc.total);
  // The notch marks the score you need: Germany at the right-hand zone's edge, the Allies at the left-hand one's.
  const goal = me === 'german' ? r.g : r.a;
  const notch = me === 'german' ? pg : pa;
  const winWord = me === 'german' ? `win ≥ +${r.g}` : `win ≤ ${r.a === 0 ? '0' : fmtPts(r.a)}`;
  const close = Math.abs(now - notch) < 16;
  return `<button class="goalbar tug${pulse ? ' pulse' : ''}" data-action="score" title="Score now ${pts} (${sc.grade}). You need ${me === 'german' ? `+${goal} or more` : `${fmtPts(goal)} or less`} after turn ${world.scenario.turns}: Germany wins at +${r.g}, the Allies at ${fmtPts(r.a)}. Click for the breakdown." data-budget="10" data-panel="tug">
    <span class="tug-side a" style="--side:${sideColor(world, 'allied')}">${sideName(world, 'allied')}</span>
    <span class="tug-track">
      <span class="tz a" style="width:${pa}%;--side:${sideColor(world, 'allied')}"></span>
      <span class="tz d" style="left:${pa}%;width:${pg - pa}%"></span>
      <span class="tz g" style="left:${pg}%;width:${100 - pg}%;--side:${sideColor(world, 'german')}"></span>
      <span class="tug-notch" style="left:${notch}%">${close ? '' : `<span class="tug-goal">${winWord}</span>`}</span>
      <span class="tug-mark" style="left:${from}%" data-to="${now}"><span class="tug-now">${firstUse('tug', 'you')} ${pts}${close ? ` <span class="tug-goal-in">· ${winWord}</span>` : ''}</span></span>
    </span>
    <span class="tug-side g" style="--side:${sideColor(world, 'german')}">${sideName(world, 'german')}</span>
  </button>`;
}

// After the screen is drawn: slide the marker from its old spot to the new one.
export function animateTug(root: HTMLElement): void {
  const m = root.querySelector('.tug-mark') as HTMLElement | null;
  if (!m?.dataset.to) return;
  const to = m.dataset.to;
  if (m.style.left === `${to}%`) return;
  requestAnimationFrame(() => requestAnimationFrame(() => { m.style.left = `${to}%`; }));
}

// The Advice panel: the general's steps as icon rows (hover = on the map), a few hints read from the battle,
// and his own words behind a fold.
export function renderAdvice(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  if (game.gameOver || ui.overlay === 'plan' || ui.tutorial !== null) return '';
  const me = viewer(game);
  const { plan, tip, steps } = currentAdvice(world, game, me);
  if (!plan?.advisor) return '';
  const rows: string[] = steps.map((s) => `<button class="adv-row" data-action="hl-pin" data-key="step:${s.n}" data-hl="step:${s.n}"><span class="n">${s.n}</span>${ic(s.icon, 15)}<span>${s.label}</span></button>`);
  const seen = visibleIds(ui);
  const cut = liveUnits(game, enemyOf(me)).filter((u) => seen.has(u.id) && !u.inSupply && world.rules.unitTypes[u.type].movement > 0);
  if (cut.length) rows.push(`<button class="adv-row hint" data-action="hl-pin" data-key="units:${cut.map((u) => u.id).join(',')}" data-hl="units:${cut.map((u) => u.id).join(',')}" title="Enemy units cut off from supply. Keep them surrounded and they surrender: that pays a bonus.">${ic('cut', 15)}<span>${cut.length} enemy cut off</span></button>`);
  for (const o of game.objectives ?? []) if (o.side === me && !o.done && o.atEndOfTurn === game.turn) rows.push(`<button class="adv-row hint" data-action="hl-pin" data-key="place:${o.hold[0]}" data-hl="place:${o.hold[0]}" title="${q(`"${o.label}" is due at the end of this turn: hold ${o.hold.join(o.any ? ' or ' : ' and ')}.`)}">${ic('clock', 15)}<span>${o.hold[0]} due now</span></button>`);
  const open = me === 'german' ? world.scenario.places.filter((p) => p.early && game.turn <= p.early.by && !game.early?.includes(p.name) && tempoInReach(world, game, p.name)).sort((a, b) => a.early!.by - b.early!.by) : [];
  if (open[0]) rows.push(`<button class="adv-row hint" data-action="hl-pin" data-key="place:${open[0].name}" data-hl="place:${open[0].name}" title="Tempo bonus: take ${open[0].name} by ${dateOf(world, open[0].early!.by)} for ${fmtPts(open[0].early!.vp)}, kept for good.">${ic('clock', 15)}<span>${open[0].name} by ${dateOf(world, open[0].early!.by)} ${fmtPts(open[0].early!.vp)}</span></button>`);
  const risk = liveUnits(game, me).filter((u) => danger(world, game, u));
  if (risk.length) rows.push(`<button class="adv-row hint bad" data-action="hl-pin" data-key="units:${risk.map((u) => u.id).join(',')}" data-hl="units:${risk.map((u) => u.id).join(',')}" title="Your units in danger (purple dot): pull back or put a friend beside them.">${ic('warn', 15)}<span>${risk.length} in danger</span></button>`);
  if (!tip && rows.length === 0) return '';
  return `<div class="card advice-card" data-budget="20" data-panel="advice"><div class="card-h">Advice ${generalChip(plan.advisor)}</div>
    <div class="adv-rows">${rows.slice(0, 6).join('')}</div>
    ${tip ? `<details class="adv-words"><summary class="small">${ic('bubble', 12)} his words</summary><div class="small advice-tip">“${tip.text}”</div></details>` : ''}</div>`;
}

// The Goal panel: your plan's aim as chips (hover = on the map), other goals, and the enemy's plan as a "?" card.
export function renderGoal(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  const s = world.scenario.scoring;
  const me = viewer(game), them = enemyOf(me);
  const mine = planOf(world, game, me), theirs = planOf(world, game, them);
  const a = aimOf(world, game, me);
  const extra = (game.objectives ?? []).filter((o) => o.side === me && !o.source.startsWith('plan:'));
  const winLine = me === 'german' ? `+${s.germanVictoryAt} or more` : `${fmtPts(s.alliedVictoryAt)} or less`;
  const theirObj = game.objectives?.find((x) => x.source === `plan:${them}`);
  const enemyCard = theirs
    ? game.planRevealed?.[them]
      ? `<div class="enemy-plan" title="${q(theirs.blurb)}">${ic('eye', 14)}<b>${theirs.name}</b></div>`
      : `<div class="enemy-plan unknown" title="${q(`One of: ${(world.scenario.plans?.[them] ?? []).map((p) => p.name).join(', ')}. You'll see it when its goal is met, missed or spotted.`)}"><span class="q">?</span><span>Enemy plan${theirObj && !theirObj.done ? ` · due ${theirObj.atEndOfTurn === 'end' ? 'end' : dateOf(world, theirObj.atEndOfTurn)} · ${fmtPts(me === 'german' ? -theirObj.points : theirObj.points)}` : ''}</span></div>`
    : '';
  return `<div class="card goal-card" data-budget="40" data-panel="goal"><div class="card-h">Goal <span class="info" title="${q(world.scenario.sides[me].goal)}">${ic('info', 13)}</span></div>
    <div class="goal-win">${ic('aim', 14, 'gold')} Win: <b>${winLine}</b> <span class="muted">after ${dateOf(world, world.scenario.turns)}</span></div>
    ${mine && ui.overlay !== 'plan' ? `<button class="goal-row" data-action="hl-pin" data-key="aim" data-hl="aim" title="${q(`Your plan: ${mine.name}. ${a.label}: ${a.goal}.`)}"><span class="gname">${ic('flag', 12)} ${mine.name}</span>${a.places ? `<b>${a.places}</b><span class="chip-d">${ic('clock', 11)}${a.when === 'end' ? 'end' : a.when}</span><span class="chip-p">${a.pts}</span>${statusPill(a.status, a.left)}` : ''}</button>` : ''}
    ${extra.map((o) => `<button class="goal-row" data-action="hl-pin" data-key="place:${o.hold[0]}" data-hl="place:${o.hold[0]}" title="${q(`${o.source}: ${objText(world, o)}`)}">${ic('clock', 13)}<span>${o.hold.join(o.any ? ' or ' : ' + ')}</span><span class="chip-p">${fmtPts(o.points)}</span>${o.done ? statusPill(o.done === 'won' ? 'done' : 'missed') : ''}</button>`).join('')}
    ${enemyCard}</div>`;
}

