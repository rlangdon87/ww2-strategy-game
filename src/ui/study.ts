// "The move that would have won" (round 11.15): after a battle against the computer, the finder (src/analysis/, the
// winning-move thread; notes in designs/engine-api/winning-move.md) replays it to find the one change that would have
// turned it. The end screen says what it found; Show me plays the two lines on the map, with the change and as it went.
// A quick battle is studied by itself when the end screen opens (seconds); the campaign waits for a press (minutes).
import { studyBattle } from '../analysis/study';
import type { Line, LineStep, WinningMove } from '../analysis/winning-move';
import { cloneState, updateControl } from '../engine/game';
import { type Hex, hexKey } from '../engine/hex';
import type { GameState, Side } from '../engine/types';
import type { World } from '../engine/world';
import { fmtPts } from './clarity';
import { type UI, dateOf, geo, sideColor } from './core';
import { isGuided } from './guide';
import { turnSnaps } from './turns';

export const STUDY_KEY = 'ww2-study-v1';
const STUDIED = new Set(['sedan-1940', 'france-1940']);
const AUTO = new Set(['sedan-1940']);

export interface StudyState { key: string; status: 'running' | 'done' | 'failed'; done: number; estimate: number; result?: WinningMove }
export interface StudyView { line: 'with' | 'without'; i: number; real: GameState; views: Partial<Record<'with' | 'without', GameState[]>> }

// The finished game this study belongs to: a new game, or going back a turn and finishing again, is a new study.
export const gameKey = (world: World, game: GameState) => `${world.scenario.id}|${game.seed ?? 0}|${game.turn}|${game.log.length}`;

export function canStudy(ui: UI): boolean {
  const world = ui.world, game = ui.studyView?.real ?? ui.game;
  return !!world && !!game?.gameOver && !!game.ai && !isGuided(ui) && !world.scenario.script && STUDIED.has(world.scenario.id) && turnSnaps().length > 0;
}

// This game's study: the one running or done, or one saved earlier for the same finished game.
export function studyOf(ui: UI): StudyState | null {
  const world = ui.world!, game = ui.studyView?.real ?? ui.game!;
  const key = gameKey(world, game);
  if (ui.study?.key === key) return ui.study;
  try {
    const s = JSON.parse(localStorage.getItem(STUDY_KEY) ?? 'null') as { key: string; result: WinningMove } | null;
    if (s?.key === key && s.result?.verdict) return (ui.study = { key, status: 'done', done: 0, estimate: 0, result: s.result });
  } catch { /* unreadable: study again */ }
  return null;
}

// Progress and the answer patch the card in place, so the end screen keeps its scroll.
function patchCard(ui: UI) {
  const el = typeof document !== 'undefined' ? document.querySelector('.study-card') : null;
  if (el) el.outerHTML = renderStudyCard(ui);
}

export function startStudy(ui: UI) {
  const world = ui.world!, game = ui.game!;
  if (!canStudy(ui) || studyOf(ui)) return;
  const st: StudyState = { key: gameKey(world, game), status: 'running', done: 0, estimate: 0 };
  ui.study = st;
  const input = { scenarioId: world.scenario.id, turns: turnSnaps().map((s) => ({ turn: s.turn, game: s.game })), final: game };
  studyBattle(input, { world, onProgress: (done, estimate) => { st.done = done; st.estimate = estimate; if (ui.study === st) patchCard(ui); } })
    .then((r) => {
      st.status = 'done'; st.result = r;
      try { localStorage.setItem(STUDY_KEY, JSON.stringify({ key: st.key, result: r })); } catch { /* full: kept for this visit only */ }
    })
    .catch(() => { st.status = 'failed'; })
    .finally(() => { if (ui.study === st) patchCard(ui); });
}

export function maybeAutoStudy(ui: UI) {
  if (ui.world && AUTO.has(ui.world.scenario.id) && canStudy(ui) && !studyOf(ui)) startStudy(ui);
}

function heading(r: WinningMove): string {
  const could = r.robust === false ? 'could have' : 'would have';
  if (r.verdict === 'win') return r.actual.rank >= 3 ? `The move that ${could} won bigger` : `The move that ${could} won`;
  if (r.verdict === 'better') return `The move that ${could} done better`;
  return `The move that ${could} come closer`;
}

const slipped = (world: World, r: WinningMove) => (r.turning ? ` Your battle slipped away on turn ${r.turning} (${dateOf(world, r.turning)}).` : '');

export function renderStudyCard(ui: UI): string {
  if (!canStudy(ui)) return '';
  const world = ui.world!, st = studyOf(ui);
  const wrap = (body: string) => `<div class="study-card" data-panel="study" data-budget="45">${body}</div>`;
  if (!st) return wrap(`<div class="card-h">The move that would have won</div><p class="small">Replay your battle many times to find the one change that would have turned it. It takes a few minutes.</p><button data-action="study-start">Find it</button>`);
  if (st.status === 'running') {
    const pct = st.estimate ? Math.min(100, Math.round((st.done / st.estimate) * 100)) : 0;
    return wrap(`<div class="card-h">The move that would have won</div><p class="small">Replaying your battle to find the one change that would have turned it…</p><div class="study-bar" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><i style="width:${pct}%"></i></div><div class="small muted">${st.done} of about ${Math.max(st.estimate, st.done)} replays</div>`);
  }
  const r = st.result;
  if (st.status === 'failed' || !r) return wrap('<div class="card-h">The move that would have won</div><p class="small muted">The replays could not finish this time.</p>');
  if (r.verdict === 'none' || !r.move) return wrap(`<div class="card-h">The move that would have won</div><p class="small">No single change would have turned this battle.${slipped(world, r)}</p>`);
  return wrap(`<div class="card-h">${heading(r)}</div><div class="study-short">${r.short}</div><p class="small">${r.text.replace(/^Turn \d+ \([^)]*\):\s*/, '')} ${r.why}</p>${r.with ? '<button class="primary" data-action="study-show">Show me on the map ▸</button>' : ''}`);
}

// ---------- the replay on the map ----------

function lineOf(ui: UI, which: 'with' | 'without'): Line | undefined { return studyOf(ui)?.result?.[which]; }

// The map at each point of a line: the game at the start of that turn, with the line's units, places and ground.
function viewsOf(ui: UI, which: 'with' | 'without'): GameState[] {
  const v = ui.studyView!;
  if (v.views[which]) return v.views[which]!;
  const world = ui.world!, line = lineOf(ui, which)!;
  const snap = turnSnaps().find((s) => s.turn === line.from)?.game ?? v.real;
  const out: GameState[] = [];
  let prev = cloneState(snap);
  for (const step of [line.start, ...line.steps]) {
    const g = cloneState(prev);
    const at = new Map(step.units.map((u) => [u.id, u]));
    for (const u of g.units) {
      const s = at.get(u.id);
      if (s) { u.hex = [s.hex[0], s.hex[1]]; u.steps = s.steps; u.onMap = true; } else u.onMap = false;
      delete u.reserve;
    }
    for (const p of world.scenario.places) if (p.hex && step.owners[p.name]) g.owners[hexKey(p.hex)] = step.owners[p.name];
    updateControl(world, g);
    Object.assign(g, { turn: step.turn, side: step.side, gameOver: true, effects: [], arrows: [] });
    out.push(g);
    prev = g;
  }
  return (v.views[which] = out);
}

const stepOf = (ui: UI): LineStep | undefined => {
  const v = ui.studyView!, line = lineOf(ui, v.line);
  return line ? (v.i ? line.steps[v.i - 1] : line.start) : undefined;
};
const lastI = (ui: UI) => lineOf(ui, ui.studyView!.line)?.steps.length ?? 0;
function showView(ui: UI) { ui.game = viewsOf(ui, ui.studyView!.line)[ui.studyView!.i]; }

export function showStudy(ui: UI) {
  if (!studyOf(ui)?.result?.with) return;
  ui.studyView = { line: 'with', i: 0, real: ui.studyView?.real ?? ui.game!, views: {} };
  ui.reviewing = true;
  showView(ui);
  const mv = studyOf(ui)!.result!.move;
  if (mv?.hex) ui.centerOn = mv.hex;
}
export function studyStep(ui: UI, d: number) {
  const v = ui.studyView;
  if (!v) return;
  v.i = Math.max(0, Math.min(lastI(ui), v.i + d));
  showView(ui);
}
export function studyLine(ui: UI) {
  const v = ui.studyView;
  if (!v || !lineOf(ui, v.line === 'with' ? 'without' : 'with')) return;
  v.line = v.line === 'with' ? 'without' : 'with';
  v.i = Math.min(v.i, lastI(ui));
  showView(ui);
}
export function endStudy(ui: UI) {
  if (!ui.studyView) return;
  ui.game = ui.studyView.real;
  ui.studyView = null;
  ui.reviewing = false;
}

// The few log lines worth reading in a half-turn: places changing hands, units destroyed, surrenders, then attacks.
function headlines(lines: string[]): string[] {
  const rank = (t: string) => (/^Why|\(\+\d|\(−\d/.test(t) || t.length > 140 ? 9 : /captures|retakes|capture |retake |surrender/i.test(t) ? 0 : /destroyed|wiped out|eliminated/i.test(t) ? 1 : /attack|strike|crosses/i.test(t) ? 2 : 9);
  return lines.map((t, i) => ({ t, i, r: rank(t) })).filter((x) => x.r < 9).sort((a, b) => a.r - b.r || a.i - b.i).slice(0, 2).map((x) => x.t);
}

export function renderStudyBar(ui: UI): string {
  const world = ui.world!, v = ui.studyView!, st = studyOf(ui)!, r = st.result!, step = stepOf(ui)!;
  const line = lineOf(ui, v.line)!, other = lineOf(ui, v.line === 'with' ? 'without' : 'with');
  const n = lastI(ui), at = v.i === n;
  const side = world.scenario.sides[step.side].name;
  const title = v.line === 'with' ? `With the change · ${v.i ? `${side}, turn ${step.turn}` : `turn ${r.move!.turn}`}` : `As it went · ${v.i ? `${side}, turn ${step.turn}` : `turn ${line.from}`}`;
  let sub: string;
  if (!v.i) sub = v.line === 'with' ? `${r.text.replace(/^Turn \d+ \([^)]*\):\s*/, '')} ${headlines(step.log)[0] ?? ''}` : `The same turn without the change (${dateOf(world, line.from)}).`;
  else sub = `${dateOf(world, step.turn)}: ${headlines(step.log).join(' ') || 'No place changed hands.'} Score ${fmtPts(step.score)}.`;
  if (at) sub = `Played on: <b>${line.result.grade} (${fmtPts(line.result.score)})</b>${other ? ` instead of ${other.result.grade} (${fmtPts(other.result.score)})` : ''}. ${sub}`;
  return `<div class="actionbar study-bar-ab"><div class="ab-text"><div class="ab-title">${title}</div><div class="ab-sub">${sub}</div></div>
    <div class="ab-extras"><span class="ab-inline"><button class="ghost-btn" data-action="study-prev" ${v.i ? '' : 'disabled'}>◂ Back</button>${other ? `<button class="ghost-btn" data-action="study-line">${v.line === 'with' ? 'Show it as it went' : 'Show it with the change'}</button>` : ''}<button class="ghost-btn" data-action="study-done">Done</button></span><span class="more-wrap" hidden><button class="ghost-btn" data-action="more">More ▾</button><span class="more-menu" hidden></span></span></div>
    <button class="primary" data-action="${at ? 'study-done' : 'study-next'}">${at ? 'Back to the result' : 'Next ▸'}</button></div>`;
}

// On the map: the change at its turn (your orders' purple; dashed on the line without it: not done), the half-turn's
// moves and attacks, the enemy's hidden reserves that turn (blue), and at the end the places the change turned.
export function renderStudyLayer(ui: UI): string {
  const v = ui.studyView;
  if (!v || !ui.world || !ui.game) return '';
  const world = ui.world, game = ui.game, r = studyOf(ui)?.result, step = stepOf(ui);
  if (!r?.move || !step) return '';
  const g = geo(world), R = g.R, o: string[] = [];
  const c = (h: Hex) => g.center(h).map((n) => n.toFixed(1));
  const tag = (h: Hex, text: string, cls: string, dy = -1.15) => { const [x, y] = g.center(h); return `<text class="study-tag ${cls}" x="${x.toFixed(1)}" y="${(y + R * dy).toFixed(1)}" style="font-size:${(R * 0.42).toFixed(2)}px">${text}</text>`; };
  const mv = r.move;
  if (mv.hex && v.i === 0) {
    const [x, y] = c(mv.hex);
    o.push(`<circle class="study-change${v.line === 'without' ? ' not' : ''}" cx="${x}" cy="${y}" r="${(R * 0.95).toFixed(2)}"/>`);
    if (v.i === 0) o.push(tag(mv.hex, v.line === 'with' ? 'The change' : 'Not done', 'chg', -2.05)); // above the place name
  }
  if (v.i > 0) {
    for (const m of step.moves) {
      const u = game.units.find((x) => x.id === m.unitId);
      const [x1, y1] = c(m.from), [x2, y2] = c(m.to);
      o.push(`<line class="study-move" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${u ? sideColor(world, u.side) : '#475569'}" style="stroke-width:${(R * 0.14).toFixed(2)}px" marker-end="url(#study-head)"/>`);
    }
    for (const a of step.attacks) {
      const d = game.units.find((x) => x.id === a.defender);
      if (d?.onMap) { const [x, y] = c(d.hex); o.push(`<text class="study-atk" x="${x}" y="${(+y - R * 0.55).toFixed(1)}" style="font-size:${(R * 0.6).toFixed(2)}px">⚔</text>`); }
    }
  }
  const me: Side = r.side;
  for (const s of r.reserves) if (s.turn === step.turn && step.side === me && !s.spotted) { const [x, y] = c(s.hex); o.push(`<circle class="study-reserve" cx="${x}" cy="${y}" r="${(R * 0.85).toFixed(2)}"/>`); }
  if (v.i === lastI(ui)) for (const p of r.places) {
    const [x, y] = c(p.hex);
    const owner = v.line === 'with' ? p.with : p.without;
    const who = world.scenario.sides[owner].name;
    o.push(`<circle class="study-place" cx="${x}" cy="${y}" r="${(R * 1.05).toFixed(2)}" stroke="${sideColor(world, owner)}"/>`, tag(p.hex, `held by ${/s$/.test(who) ? 'the ' : ''}${who}`, 'plc', -1.75));
  }
  const head = '<defs><marker id="study-head" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="3.6" markerHeight="3.6" orient="auto"><path d="M0 0L10 5L0 10z" fill="#374151"/></marker></defs>';
  return o.length ? `<g class="study-layer" pointer-events="none">${head}${o.join('')}</g>` : '';
}
