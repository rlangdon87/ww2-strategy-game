// The aim, the general's advice and the score as pictures (round 10.5c, M2). The aim strip is icons: target place,
// date, points and an on/off-track pill (tick or cross), then the general's advice as up to 3 numbered steps.
// Hover or tap any of them and the map lights up (focus.ts). The victory tug meter replaces the score sentence.
import { capSteps, score, stepPoints, tempoInReach } from '../engine/game';
import { distance, hexKey } from '../engine/hex';
import { moveMod, planOf } from '../engine/plans';
import { type World, enemyOf, liveUnits } from '../engine/world';
import type { GameState, Side } from '../engine/types';
import { type UI, dateOf, sideColor, sideName, marks, marksNote, viewer, visibleIds } from './core';
import { firstUse, generalChip, ic } from './glyphs';
import { currentAdvice } from './focus';
import { aimOf } from './panels';
import { objPlaces, objText, objVerb } from './screens';
import { challengeGoal } from './challenge';
import { danger } from './map';
import { fmtPts } from './clarity';
import { isGuided } from './guide';
import { shortName } from './combat-ui';
import { phaseTip } from './tips';
import { lastDay } from './verdict';
import { renderGoalChips } from './goals';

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
    ? `<b>${a.places}</b><span class="chip-d">${ic('clock', 12)}${a.when === 'end' ? 'end' : a.when}</span><span class="chip-p">${a.pts}</span>${statusPill(game.turn === 1 && a.status === 'off' ? 'todo' : a.status, a.left)}`
    : `<span class="aim-goal">${world.scenario.sides[me].goal.split(/[.:]/)[0]}</span>`;
  const main = `<button class="aim-main" data-action="hl-pin" data-key="aim" data-hl="aim" title="${q(`${a.label ? `${a.label}: ${a.goal}.` : a.goal}${why} Hover or tap to see it on the map.`)}">${ic('aim', 16, 'gold')}${firstUse('aim', 'aim')}${body}</button>`;
  const who = plan?.advisor ? plan.advisor.split(',')[0].split(' ').pop() : '';
  const stepHtml = steps.length
    ? `<span class="aim-sep"></span><span class="aim-steps">${generalChip(plan?.advisor)}${steps.map((s, i) => `${i ? '<span class="aim-gt">›</span>' : ''}<button class="aim-step" data-action="hl-pin" data-key="step:${s.n}" data-hl="step:${s.n}" title="${q(`${s.label}: ${tip!.text}`)}"><span class="n">${s.n}</span>${ic(s.icon, 13)}<span class="lbl">${s.label}</span></button>`).join('')}</span>`
    : '';
  const bubble = tip ? `<button class="aim-tip" data-action="dock" data-card="advice" title="${q(`${who ? `${who}: ` : ''}${tip.text}`)}">${ic('bubble', 15)}</button>` : '';
  const goals = renderGoalChips(ui); // round 11.17: the plan's three goals lead the strip
  return `<div class="aimstrip ${busy ? 'narrow' : ''}${goals ? ' has-goals' : ''}" data-budget="32" data-panel="aim" data-hl-group="advice">${goals}${main}${busy ? '' : stepHtml}${bubble}</div>`;
}

// The victory tug meter: one bar with 0 in the middle. The rope is pulled from the centre toward whoever is ahead
// (Allied blue to the left, German grey to the right), the knob carries the score, and a gold notch marks the score
// you need. It slides and pulses when the score moves, and rings a bell when a city changes hands (see noteTug).
export function tugRange(world: World, game?: GameState | null) {
  const s = marks(world, game);
  const m = Math.max(4, Math.ceil(Math.max(Math.abs(s.germanVictoryAt), Math.abs(s.alliedVictoryAt)) * 1.2));
  return { lo: -m, hi: m, a: s.alliedVictoryAt, g: s.germanVictoryAt };
}
export const tugPct = (world: World, v: number, game?: GameState | null) => { const r = tugRange(world, game); return Math.max(3, Math.min(97, ((v - r.lo) / (r.hi - r.lo)) * 100)); };

let lastTug: { key: string; total: number; owners: string } | null = null;
// Where the marker was last drawn, so the new one can slide from there. Returns the start percentage and whether
// a city changed hands since (for the pulse and the bell).
export function noteTug(world: World, game: GameState): { from: number; moved: boolean; flipped: boolean } {
  const total = score(world, game).total;
  const owners = world.scenario.places.map((p) => game.owners[hexKey(p.hex!)]).join('');
  const key = world.scenario.id;
  const prev = lastTug && lastTug.key === key ? lastTug : null;
  lastTug = { key, total, owners };
  if (!prev) return { from: tugPct(world, total, game), moved: false, flipped: false };
  return { from: tugPct(world, prev.total, game), moved: prev.total !== total, flipped: prev.owners !== owners };
}

const fillOf = (p: number) => `left:${Math.min(50, p).toFixed(1)}%;width:${Math.abs(p - 50).toFixed(1)}%`;

export function renderTug(ui: UI, from: number, pulse: boolean): string {
  const world = ui.world!, game = ui.game!;
  const sc = score(world, game);
  const r = tugRange(world, game);
  const me = viewer(game);
  const now = tugPct(world, sc.total, game);
  const pts = fmtPts(sc.total);
  // The notch marks the score you need. Its words sit inside the bar, on the side away from the winning end, and
  // move out of the knob's way after drawing (layoutTugGoal); gold caps keep the notch in sight under the knob.
  const goal = me === 'german' ? r.g : r.a;
  const notch = tugPct(world, goal, game);
  const winWord = me === 'german' ? `win +${r.g}` : `win ≤ ${r.a === 0 ? '0' : fmtPts(r.a)}`;
  const labelLeft = me === 'german'; // words to the left of a German notch, to the right of an Allied one
  const goalPos = labelLeft ? `right:${(100 - notch + 2).toFixed(1)}%` : `left:${(notch + 2).toFixed(1)}%`;
  const short = me === 'german' ? `+${r.g}` : r.a === 0 ? '0' : fmtPts(r.a);
  const ahead = sc.total > 0 ? 'g' : sc.total < 0 ? 'a' : '';
  return `<button class="goalbar tug${pulse ? ' pulse' : ''}" data-action="score" title="Score now ${pts} (${sc.grade}). You need ${me === 'german' ? `+${goal} or more` : `${fmtPts(goal)} or less`} after turn ${world.scenario.turns}: Germany wins at +${r.g}, the Allies at ${fmtPts(r.a)} or less. ${marksNote(world, game)} ${projectText(world, game, ui.trail, false)} Click for the breakdown." data-budget="10" data-panel="tug">
    <span class="tug-side a">${sideName(world, 'allied')}</span>
    <span class="tug-track">
      <span class="tug-fill ${ahead}" style="${fillOf(from)}" data-to="${fillOf(now)}"></span>
      <span class="tug-mid"></span>
      <span class="tug-notch" style="left:${notch.toFixed(1)}%"></span>
      <span class="tug-goal" style="${goalPos}" data-notch="${notch.toFixed(1)}" data-side="${labelLeft ? 'l' : 'r'}" data-short="${short}">${winWord}</span>
      <span class="tug-mark" style="left:${from.toFixed(1)}%" data-to="${now.toFixed(1)}">${firstUse('tug', 'you')}<b>${pts}</b></span>
      <span class="tug-cap" style="left:${notch.toFixed(1)}%"></span>
    </span>
    <span class="tug-side g">${sideName(world, 'german')}</span>
  </button>`;
}

// After the screen is drawn: slide the marker from its old spot to the new one.
export function animateTug(root: HTMLElement): void {
  const m = root.querySelector('.tug-mark') as HTMLElement | null;
  const f = root.querySelector('.tug-fill') as HTMLElement | null;
  if (!m?.dataset.to) return;
  // The knob stays inside the bar at any score (round 13 bug tester: past the bar's range it ran over "Germany").
  const t = root.querySelector('.tug-track') as HTMLElement | null;
  const inBar = (p: number) => {
    const tw = t?.clientWidth ?? 0, edge = tw ? ((m.offsetWidth / 2 + 2) / tw) * 100 : 0;
    return edge > 0 && edge < 50 ? Math.min(100 - edge, Math.max(edge, p)) : p;
  };
  const to = inBar(Number(m.dataset.to)).toFixed(1);
  const from = inBar(parseFloat(m.style.left));
  if (Number.isFinite(from)) m.style.left = `${from.toFixed(1)}%`;
  layoutTugGoal(root, Number(to));
  if (m.style.left === `${to}%`) return;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    m.style.left = `${to}%`;
    if (f?.dataset.to) f.setAttribute('style', f.dataset.to);
  }));
}

// The target's words must never sit under the knob. Measured where the knob will end up: if the full words would
// touch it, the number alone goes on the notch's far side (past the knob if need be); if even that has no room,
// only the notch and its caps show, and the tooltip says the rest.
function layoutTugGoal(root: HTMLElement, to: number): void {
  const t = root.querySelector('.tug-track') as HTMLElement | null;
  const g = root.querySelector('.tug-goal') as HTMLElement | null;
  const m = root.querySelector('.tug-mark') as HTMLElement | null;
  if (!t || !g || !m) return;
  const tw = t.clientWidth, pw = m.offsetWidth;
  if (!tw || !pw) return;
  const k0 = (tw * to) / 100 - pw / 2 - 4, k1 = (tw * to) / 100 + pw / 2 + 4; // the knob, with a little air
  const n = (tw * Number(g.dataset.notch)) / 100;
  const left = g.dataset.side === 'l';
  const gw = g.offsetWidth;
  const g0 = left ? n - 6 - gw : n + 6, g1 = g0 + gw;
  if (g1 < k0 || g0 > k1) return; // clear of the knob
  g.textContent = g.dataset.short ?? '';
  g.classList.add('far');
  const sw = g.offsetWidth;
  // The far side: past the notch, and past the knob if it reaches over.
  const x = left ? Math.max(n + 5, k1) : Math.min(n - 5, k0) - sw;
  if (x < 4 || x + sw > tw - 4) { g.style.visibility = 'hidden'; return; }
  g.style.left = `${x}px`;
  g.style.right = 'auto';
}

// The projected final score: the pace of the last (up to) three finished turns, carried on to the end. The game
// starts at 0, and ui.trail holds the score last seen in each turn. Null on turn 1 or with no trail (an old save).
export function projectScore(world: World, game: GameState, trail: Record<number, number> | undefined): { at: number; need: number; ok: boolean; gap: number } | null {
  const T = game.turn;
  if (T < 2 || !trail || game.gameOver) return null;
  const done = (k: number) => (k === 0 ? 0 : trail[k]);
  const last = T - 1;
  if (done(last) === undefined) return null;
  let from = Math.max(0, T - 4);
  while (from < last && done(from) === undefined) from++;
  if (from >= last) return null;
  const pace = (done(last)! - done(from)!) / (last - from);
  const now = score(world, game).total;
  const at = Math.round(now + pace * Math.max(0, world.scenario.turns - T + 1));
  const s = marks(world, game);
  const ger = viewer(game) === 'german';
  const need = ger ? s.germanVictoryAt : s.alliedVictoryAt;
  const gap = ger ? need - at : at - need; // points short of a win (0 or less: on course)
  return { at, need, ok: gap <= 0, gap };
}

// What it takes to win from here, as a to-do (round 13: "about +16 by the end, on course" on turn 2 misled a newcomer
// who then drew): "Need +3 in 4 turns: Stonne +1, Montcornet +2, or destroy 4 more enemy steps." The nearest places
// the enemy holds (with any tempo bonus still open) come first, then enemy strength to destroy.
export function needToDo(world: World, game: GameState, me: Side): { gap: number; text: string } | null {
  if (game.gameOver) return null;
  const s = marks(world, game);
  const now = score(world, game).total;
  const ger = me === 'german';
  const need = ger ? s.germanVictoryAt : s.alliedVictoryAt;
  const gap = ger ? need - now : now - need;
  if (gap <= 0) return { gap, text: ger ? `Enough to win now (${fmtPts(now)}, need +${need}): hold on to it to the end.` : `Winning now: keep Germany at ${fmtPts(need)} or less to the end.` };
  const left = Math.max(1, world.scenario.turns - game.turn + 1);
  // Units that can go and take places this turn (not ones the opening holds in place, like Army Group C at Metz).
  const mine = liveUnits(game, me).filter((u) => { const t = world.rules.unitTypes[u.type]; return t.attackPerStep > 0 && t.movement > 0 && !t.hq && !moveMod(world, game, u).frozen; });
  // Turns away for the fastest unit (a panzer corps 10 hexes off is nearer than a foot corps 4 hexes off).
  const near = (h: [number, number]) => Math.min(99, ...mine.map((u) => Math.ceil(distance(u.hex, h) / Math.max(1, world.rules.unitTypes[u.type].movement))));
  const goals = new Set(((planOf(world, game, me) as { goals?: { place?: string | null }[] } | undefined)?.goals ?? []).map((x) => x.place).filter(Boolean));
  // Worth = points per turn away, a plan goal counting half again: near and rich first, the plan's places ahead.
  const places = world.scenario.places.filter((p) => p.hex && game.owners[hexKey(p.hex)] !== me)
    .map((p) => ({ name: p.name, d: near(p.hex!), v: p.vp + (ger && p.early && game.turn <= p.early.by && !game.early?.includes(p.name) ? p.early.vp : 0) }))
    .filter((p) => p.v > 0 && p.d <= Math.min(left, 3)) // the next three turns: what to do now, not the whole war
    .map((p) => ({ ...p, w: (p.v / (p.d + 1)) * (goals.has(p.name) ? 1.5 : 1) }))
    .sort((a, b) => b.w - a.w || a.d - b.d);
  const pick: typeof places = [];
  for (const p of places) { if (pick.reduce((t, x) => t + x.v, 0) >= gap || pick.length >= 3) break; pick.push(p); }
  pick.sort((a, b) => a.d - b.d || b.v - a.v);
  // Enemy steps to destroy for a share of the gap (full points up to the cap, then half); 0 = out of reach.
  const stepsFor = (want: number) => {
    const lost = { ...game.stepsLost };
    const pts = () => (ger ? stepPoints(world, { ...game, stepsLost: lost } as GameState) : capSteps(world, lost.german));
    const base = pts();
    let k = 0;
    while (k < 16 && pts() - base < want) { k++; if (ger) lost.allied++; else lost.german++; }
    return pts() - base >= want ? k : 0;
  };
  const steps = (k: number) => `${k} more enemy step${k > 1 ? 's' : ''}`;
  const hits = stepsFor(gap);
  const routes = pick.map((p) => `${p.name} ${fmtPts(ger ? p.v : -p.v)}`);
  const and = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : xs[0] ?? '');
  const short = gap - pick.reduce((t, x) => t + x.v, 0);
  const take = `${ger ? 'take' : 'retake'} ${and(routes)}`;
  let list: string;
  if (!routes.length) list = hits ? `destroy ${steps(hits)}` : 'take cities and destroy enemy units';
  else if (short <= 0) list = hits ? `${take}, or destroy ${steps(hits)}` : take;
  else {
    // The places alone fall short: say what makes up the rest, so the list never reads as alternatives.
    const rest = stepsFor(short);
    list = rest ? `${take}, and destroy ${steps(rest)}${hits ? ` (or ${hits} alone)` : ''}` : `${take}, and destroy enemy units`;
  }
  return { gap, text: `Need ${ger ? '+' : '−'}${gap} in ${left} turn${left > 1 ? 's' : ''}: ${list}.` };
}

// The to-do in words, for the Since card, the score and the goal panels (the name stays for its callers).
export function projectText(world: World, game: GameState, _trail?: Record<number, number>, html = true): string {
  const n = needToDo(world, game, viewer(game));
  if (!n) return '';
  return html ? `<span class="${n.gap <= 0 ? 'ok' : 'warn'}">${n.text}</span>` : n.text;
}

// The Advice panel: the general's steps as icon rows (hover = on the map), a few hints read from the battle,
// and his own words behind a fold.
export function renderAdvice(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  if (game.gameOver || ui.overlay === 'plan' || ui.tutorial !== null) return '';
  const me = viewer(game);
  const { plan, tip, steps } = currentAdvice(world, game, me);
  if (!plan?.advisor) return '';
  // Each step names the units to use, so the advice is a move, not just a direction.
  const who = (ids: string[]) => ids.map((id) => game.units.find((u) => u.id === id && u.onMap)).filter((u): u is NonNullable<typeof u> => !!u).slice(0, 2).map((u) => shortName(u.name)).join(', ');
  const rows: string[] = steps.map((s) => `<button class="adv-row" data-action="hl-pin" data-key="step:${s.n}" data-hl="step:${s.n}"><span class="n">${s.n}</span>${ic(s.icon, 15)}<span>${s.label}</span>${who(s.units) ? `<span class="adv-who">${who(s.units)}</span>` : ''}</button>`);
  const next = phaseTip(ui);
  if (next) rows.unshift(`<button class="adv-row hint tip" data-action="tip" data-key="${next.key}" data-hl="${next.key}" ${next.foe ? `data-foe="${next.foe}"` : `data-unit="${next.unit ?? ''}"`} title="One good move now. Hover to see it on the map, click to ${next.foe ? 'plan the attack' : 'pick the unit'}.">${ic(next.foe ? 'sword' : 'advance', 15)}<span>Now: ${next.text}</span></button>`);
  const seen = visibleIds(ui);
  const cut = liveUnits(game, enemyOf(me)).filter((u) => seen.has(u.id) && !u.inSupply && world.rules.unitTypes[u.type].movement > 0);
  if (cut.length) rows.push(`<button class="adv-row hint" data-action="hl-pin" data-key="units:${cut.map((u) => u.id).join(',')}" data-hl="units:${cut.map((u) => u.id).join(',')}" title="Enemy units cut off from supply. Keep them surrounded and they surrender: that pays a bonus.">${ic('cut', 15)}<span>${cut.length} enemy cut off</span></button>`);
  for (const o of game.objectives ?? []) if (o.side === me && !o.done && o.atEndOfTurn === game.turn) rows.push(`<button class="adv-row hint" data-action="hl-pin" data-key="place:${o.hold[0]}" data-hl="place:${o.hold[0]}" title="${q(`"${o.label}" is due at the end of this turn: ${objVerb(o)} ${objPlaces(o)}.`)}">${ic('clock', 15)}<span>${o.hold[0]} due now</span></button>`);
  const open = me === 'german' ? world.scenario.places.filter((p) => p.early && game.turn <= p.early.by && !game.early?.includes(p.name) && tempoInReach(world, game, p.name)).sort((a, b) => a.early!.by - b.early!.by) : [];
  if (open[0]) rows.push(`<button class="adv-row hint" data-action="hl-pin" data-key="place:${open[0].name}" data-hl="place:${open[0].name}" title="Tempo bonus: take ${open[0].name} by ${lastDay(world, open[0].early!.by)} for ${fmtPts(open[0].early!.vp)}, kept for good.">${ic('clock', 15)}<span>${open[0].name} by ${lastDay(world, open[0].early!.by)} ${fmtPts(open[0].early!.vp)}</span></button>`);
  const risk = liveUnits(game, me).filter((u) => danger(world, game, u));
  if (risk.length) rows.push(`<button class="adv-row hint bad" data-action="hl-pin" data-key="units:${risk.map((u) => u.id).join(',')}" data-hl="units:${risk.map((u) => u.id).join(',')}" title="Your units in danger (red dot): pull back or put a friend beside them.">${ic('warn', 15)}<span>${risk.length} in danger</span></button>`);
  if (!tip && rows.length === 0) return '';
  return `<div class="card advice-card" data-budget="20" data-panel="advice"><div class="card-h">Advice ${generalChip(plan.advisor)}</div>
    <div class="adv-rows">${rows.slice(0, 6).join('')}</div>
    ${tip ? `<details class="adv-words"><summary class="small">${ic('bubble', 12)} his words</summary><div class="small advice-tip">“${tip.text}”</div></details>` : ''}</div>`;
}

// The Goal panel: your plan's aim as chips (hover = on the map), other goals, and the enemy's plan as a "?" card.
export function renderGoal(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  const s = marks(world, game);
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
    <div class="goal-win">${ic('aim', 14, 'gold')} Win: <b>${winLine}</b> <span class="muted">after ${lastDay(world, world.scenario.turns)}</span></div>
    ${challengeGoal(ui)}
    ${projectText(world, game, ui.trail) ? `<div class="goal-proj" title="What it takes to win from here: the nearest places you could take, or enemy strength to destroy.">${ic('clock', 13)}<span>${projectText(world, game, ui.trail)}</span></div>` : ''}
    ${mine && ui.overlay !== 'plan' ? `<button class="goal-row" data-action="hl-pin" data-key="aim" data-hl="aim" title="${q(`Your plan: ${mine.name}. ${a.label}: ${a.goal}.`)}"><span class="gname">${ic('flag', 12)} ${mine.name}</span>${a.places ? `<b>${a.places}</b><span class="chip-d">${ic('clock', 11)}${a.when === 'end' ? 'end' : a.when}</span><span class="chip-p">${a.pts}</span>${statusPill(game.turn === 1 && a.status === 'off' ? 'todo' : a.status, a.left)}` : ''}</button>` : ''}
    ${extra.map((o) => `<button class="goal-row" data-action="hl-pin" data-key="place:${o.hold[0]}" data-hl="place:${o.hold[0]}" title="${q(`${o.source}: ${objText(world, o)}`)}">${ic('clock', 13)}<span>${objPlaces(o, '+')}</span><span class="chip-p">${fmtPts(o.points)}</span>${o.done ? statusPill(o.done === 'won' ? 'done' : 'missed') : ''}</button>`).join('')}
    ${enemyCard}</div>`;
}

