// Commander play on screen (first playable, Round 11.25): Plan, Watch, Debrief.
// Plan: your operations are purple arrows from army tokens to places (width and chevrons = how hard; a wall with
// teeth = hold; dashed = starts later). Click an arrow, its label or an army to open its card: job, how hard, when,
// main effort, hold back as the reserve; while the card is open a click on a city sends the army there. Go plays the
// turn. Watch: your staff's turn as a film, then the enemy's. A crisis can pause your turn once: carry on or throw in
// the reserve. Debrief: one line per operation (from the staff's own checks), losses, places, score. The plain logic
// is in commander.ts; the staff is src/engine/ai-staff.ts.
import { type StaffCrisis, type StaffNoteKind, type StaffReport, opActive, runStaffTurn, staffNotes } from '../engine/ai-staff';
import { score } from '../engine/game';
import { type Hex, distance, hexKey } from '../engine/hex';
import { cardDef } from '../engine/plans';
import type { GameState, OpJob, Push, Side, Unit } from '../engine/types';
import { type World, enemyOf, liveUnits, placeAt } from '../engine/world';
import type { SinceSnap } from './clarity';
import { type CmdOp, JOBS, JOB_WORDS, PUSHES, PUSH_WORDS, advanceStages, armyLabel, commanderGame, opsOf } from './commander';
import { type Report, type UI, clearUndo, dateOf, geo, humanSide, resetSelection, save, visibleIds } from './core';
import { filmPref, startFilm } from './film';
import { armyTokens } from './front';

// ---------- state ----------

export interface CmdBefore { turn: number; steps: Record<Side, number>; owners: Record<string, Side>; total: number }
export type Tone = 'good' | 'bad' | 'watch' | 'info';
export interface DebriefLine { opId: string; label: string; kind: StaffNoteKind; tone: Tone; text: string; hex?: Hex }
export interface Debrief { turn: number; date: string; lines: DebriefLine[]; stages: string[]; lost: Record<Side, number>; taken: string[]; lostPlaces: string[]; delta: number }
export interface CmdState {
  card?: string | null; // the operation whose card is open
  running?: boolean; // the staff is working out the turn
  pause?: { crisis: StaffCrisis; first: StaffReport } | null; // a crisis waiting for your call
  before?: CmdBefore | null; // the state when you pressed Go, for the debrief
  snap?: SinceSnap; // the enemy and the owners before your turn, for the film
  next?: 'enemy' | null; // the enemy turn is due once your film ends
  debrief?: Debrief | null;
  handsOn?: number; // the turn you play yourself, unit by unit
}

// input.ts registers these (it owns the enemy turn and the redraw), so this file needs no import back.
let hooks: { queueAi?: (ui: UI, after?: (rep: Report) => void) => void; render?: (ui: UI) => void } = {};
export function setCmdHooks(h: typeof hooks): void { hooks = h; }
const redraw = (ui: UI) => hooks.render?.(ui);

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const f2 = (n: number) => n.toFixed(2);

// ---------- where we are ----------

export const cmdOn = (ui: UI): boolean => !!ui.world && !!ui.game && !ui.studyView && commanderGame(ui.game, humanSide(ui.game)) && ui.cmd?.handsOn !== ui.game.turn;
export type CmdStage = 'plan' | 'watch' | 'pause' | 'debrief';
export function cmdStage(ui: UI): CmdStage | null {
  if (!cmdOn(ui)) return null;
  const game = ui.game!, me = humanSide(game), c = ui.cmd ?? {};
  if (game.gameOver) return null;
  if (c.pause) return 'pause';
  if (c.running || c.next || ui.aiQueued || ui.film || game.side !== me) return 'watch';
  if (c.debrief) return 'debrief';
  return game.phase === 'command' ? 'plan' : null; // a turn begun hands-on before a reload goes on hands-on
}

// Each redraw: once your film is over, the enemy moves.
export function cmdTick(ui: UI): void {
  const c = ui.cmd, game = ui.game;
  if (!c?.next || !game || ui.film || ui.aiQueued) return;
  c.next = null;
  if (game.ai?.side === game.side && !game.gameOver && hooks.queueAi) hooks.queueAi(ui, () => afterEnemy(ui));
  else afterEnemy(ui);
}

// ---------- the turn ----------

const stepsOf = (world: World, game: GameState): Record<Side, number> => {
  const s: Record<Side, number> = { german: 0, allied: 0 };
  for (const u of game.units) if (u.steps > 0 && (u.onMap || u.arrivesTurn > game.turn)) s[u.side] += u.steps;
  return s;
};
// The score from your side: Germany scores up, the Allies down.
const myScore = (world: World, game: GameState, me: Side) => (me === 'german' ? 1 : -1) * score(world, game).total;
const snapOf = (game: GameState, side: Side): SinceSnap => ({
  side, turn: game.turn, total: 0, rows: [], owners: { ...game.owners },
  units: liveUnits(game, side).map((u) => ({ id: u.id, name: u.name, type: u.type, hex: [...u.hex] as Hex, steps: u.steps, inSupply: u.inSupply, alone: false })),
});
const reserveOf = (game: GameState, me: Side) => (game.staffReserve?.[me] ?? []).filter((id) => game.units.some((u) => u.id === id && u.onMap && u.steps > 0));

export function go(ui: UI): void {
  const world = ui.world!, game = ui.game!, me = humanSide(game);
  if (cmdStage(ui) !== 'plan') return;
  if (game.pendingCard && cardDef(world, game.pendingCard)?.side === me) { ui.notice = 'Choose an option on the turning-point card first.'; return; }
  const c = (ui.cmd ??= {});
  c.card = null;
  c.debrief = null;
  c.before = { turn: game.turn, steps: stepsOf(world, game), owners: { ...game.owners }, total: myScore(world, game, me) };
  c.snap = snapOf(game, enemyOf(me));
  c.running = true;
  resetSelection(ui);
  setTimeout(() => { playMine(ui); }, 60);
}

// Plays your side's turn with the staff; answer: the call at a crisis pause.
export function playMine(ui: UI, answer?: 'carryOn' | 'commit'): void {
  const world = ui.world, game = ui.game, c = ui.cmd;
  if (!world || !game || !c) return;
  const me = humanSide(game);
  const reserve = reserveOf(game, me);
  let rep: StaffReport;
  try {
    rep = runStaffTurn(world, game, me, opsOf(game, me), reserve.length ? { reserve, crisis: answer ?? 'ask' } : {});
  } catch (e) {
    c.running = false;
    ui.notice = `Your staff could not play the turn (${(e as Error).message}). Try Hands-on for this turn.`;
    redraw(ui);
    return;
  }
  if (rep.paused && rep.pauses[0]) {
    c.running = false;
    c.pause = { crisis: rep.pauses[0], first: rep };
    ui.showHex = rep.pauses[0].hex;
    ui.centerOn = rep.pauses[0].hex;
    redraw(ui);
    return;
  }
  let full = rep as unknown as Report;
  if (answer && c.pause) {
    // The film plays the whole turn: what came before the pause, then what followed your call.
    const first = c.pause.first, n = c.pause.crisis.n;
    full = { ...rep, moves: [...first.moves.filter((m) => (m.n ?? 0) < n), ...rep.moves], attacks: [...first.attacks.filter((a) => (a.n ?? 0) < n), ...rep.attacks], logFrom: first.logFrom } as Report;
    if (answer === 'commit') joinReserve(game, me, c.pause.crisis);
    c.pause = null;
    ui.showHex = null;
  }
  full.snap = c.snap;
  c.running = false;
  c.next = 'enemy';
  clearUndo(ui);
  save(ui);
  if (filmPref()) startFilm(ui, full, visibleIds(ui), () => redraw(ui), true);
  redraw(ui); // no film: the enemy moves straight away (cmdTick)
}

// Reserve units thrown in join the operation they helped, and stop being the reserve.
function joinReserve(game: GameState, me: Side, cr: StaffCrisis): void {
  const ids = new Set(cr.reserve.map((r) => r.id));
  const res = game.staffReserve?.[me];
  if (res) game.staffReserve![me] = res.filter((id) => !ids.has(id));
  const ops = opsOf(game, me);
  const to = ops.find((o) => o.id === cr.opId);
  if (!to) return;
  for (const o of ops) if (o !== to) o.unitIds = o.unitIds.filter((id) => !ids.has(id));
  to.unitIds = [...new Set([...to.unitIds, ...ids])];
}

function afterEnemy(ui: UI): void {
  const world = ui.world, game = ui.game, c = ui.cmd;
  if (!world || !game || !c?.before) return;
  const me = humanSide(game);
  const stages = advanceStages(world, game, me);
  c.debrief = buildDebrief(world, game, me, c.before, stages);
  c.before = null;
  ui.dock = null; // the debrief takes the Since card's place
  ui.toast = null;
  save(ui);
}

const TONE: Record<StaffNoteKind, Tone> = { reached: 'good', pinning: 'good', onWay: 'watch', noSupply: 'bad', river: 'bad', heldUp: 'bad', worn: 'bad', gone: 'bad', waiting: 'info', finished: 'info', holding: 'info', choosing: 'info' };
export const opTitle = (op: CmdOp): string => `${op.main ? '★ ' : ''}${op.name ?? JOB_WORDS[op.job].label}`;

export function buildDebrief(world: World, game: GameState, me: Side, before: CmdBefore, stages: string[]): Debrief {
  const ops = opsOf(game, me);
  const lines = staffNotes(world, game, me, ops).map((n) => {
    const op = ops.find((o) => o.id === n.opId)!;
    // An operation whose units are all still to come is waiting for them, not wiped out.
    const coming = op.unitIds.map((id) => game.units.find((u) => u.id === id)).filter((u) => u && !u.onMap && u.steps > 0 && u.arrivesTurn > game.turn).map((u) => u!.arrivesTurn);
    if (n.kind === 'gone' && coming.length) return { opId: n.opId, label: opTitle(op), kind: 'waiting' as const, tone: 'info' as Tone, text: `Its units arrive from ${dateOf(world, Math.min(...coming))}.` };
    return { opId: n.opId, label: opTitle(op), kind: n.kind, tone: TONE[n.kind], text: n.text, ...(n.hex ? { hex: n.hex } : {}) };
  });
  const now = stepsOf(world, game);
  const name = (k: string) => placeAt(world, k.split(',').map(Number) as Hex)?.name;
  const keys = Object.keys(game.owners);
  const taken = keys.filter((k) => before.owners[k] !== me && game.owners[k] === me).map(name).filter((x): x is string => !!x);
  const lostPlaces = keys.filter((k) => before.owners[k] === me && game.owners[k] !== me).map(name).filter((x): x is string => !!x);
  return {
    turn: before.turn, date: dateOf(world, before.turn), lines, stages,
    lost: { german: Math.max(0, before.steps.german - now.german), allied: Math.max(0, before.steps.allied - now.allied) },
    taken, lostPlaces, delta: myScore(world, game, me) - before.total,
  };
}

// ---------- changing the plan ----------

const opById = (ui: UI, id: string | null | undefined) => (id ? opsOf(ui.game!, humanSide(ui.game!)).find((o) => o.id === id) : undefined);

// An army's operation: its own, or (an army inside "everyone else") a new one for it, aimed by the staff until you
// pick a place.
export function opForArmy(world: World, game: GameState, me: Side, army: string): CmdOp | undefined {
  const ops = opsOf(game, me);
  const own = ops.find((o) => o.army === army);
  if (own) return own;
  const ids = world.scenario.units.filter((u) => u.side === me && u.army === army).map((u) => u.id);
  if (!ids.length) return undefined;
  const f = world.scenario.formations?.find((x) => x.id === army);
  const op: CmdOp = { id: `op-${army}`, side: me, job: 'take', target: 'auto', unitIds: ids, push: 'steady', name: f?.plainName ?? f?.name ?? army, army };
  for (const o of ops) o.unitIds = o.unitIds.filter((id) => !ids.includes(id));
  game.ops = [...(game.ops ?? []).filter((o) => o.side !== me || o.unitIds.length), op];
  return op;
}

export function openCard(ui: UI, opId: string): void {
  const c = (ui.cmd ??= {});
  c.card = opId;
  ui.selected = null;
}

// A click on the map while planning: with a card open, a city sends the army there; otherwise a unit opens its
// operation's card. Returns true when it was handled.
export function cmdClickHex(ui: UI, hex: Hex): boolean {
  if (cmdStage(ui) !== 'plan') return false;
  const world = ui.world!, game = ui.game!, me = humanSide(game), c = (ui.cmd ??= {});
  const op = opById(ui, c.card);
  if (op) {
    const near = [hex, ...world.scenario.places.filter((p) => p.hex && distance(p.hex, hex) === 1).map((p) => p.hex!)];
    const place = near.map((h) => placeAt(world, h)).find((p) => !!p);
    if (!place) { ui.notice = 'Click a named city or town to send them there.'; return true; }
    op.target = place.name;
    if (op.job === 'hold') op.job = 'take'; // a place to go to is not a line to hold
    delete op.next; // the plan's later stages no longer follow from it
    ui.notice = `${armyLabel(world, op)}: ${JOB_WORDS[op.job].verb} ${place.name}.`;
    return true;
  }
  const u = game.units.find((x) => x.onMap && x.side === me && hexKey(x.hex) === hexKey(hex));
  const mine = u && opsOf(game, me).find((o) => o.unitIds.includes(u.id));
  if (mine) {
    const army = world.scenario.units.find((s) => s.id === u!.id)?.army;
    const to = (mine.id === 'op-rest' || mine.id === 'op-tanks') && army ? opForArmy(world, game, me, army) : mine;
    if (to) { openCard(ui, to.id); return true; }
  }
  c.card = null;
  return true;
}

export function cmdOpenArmy(ui: UI, army: string): boolean {
  if (cmdStage(ui) !== 'plan') return false;
  const op = opForArmy(ui.world!, ui.game!, humanSide(ui.game!), army);
  if (op) openCard(ui, op.id);
  return true;
}

export function cmdAction(ui: UI, action: string, el: Element): void {
  const attr = (n: string) => el.closest(`[data-${n}]`)?.getAttribute(`data-${n}`) ?? null;
  const world = ui.world, game = ui.game;
  if (!world || !game) return;
  const me = humanSide(game), c = (ui.cmd ??= {});
  const op = opById(ui, attr('op') ?? c.card);
  switch (action) {
    case 'cmd-op': if (op) openCard(ui, op.id); return;
    case 'cmd-close': c.card = null; ui.notice = null; return;
    case 'cmd-job': { const j = attr('job') as OpJob; if (op && JOBS.includes(j)) op.job = j; return; }
    case 'cmd-push': { const p = attr('push') as Push; if (op && PUSHES.includes(p)) op.push = p; return; }
    case 'cmd-when': {
      if (!op) return;
      const w = attr('when');
      op.when = w === 'now' || !w ? { kind: 'now' } : { kind: 'turn', turn: Number(w) };
      return;
    }
    case 'cmd-auto': if (op) { op.target = 'auto'; delete op.next; if (op.job === 'hold' || op.job === 'fallBack') op.job = 'take'; } return;
    case 'cmd-main': if (op) for (const o of opsOf(game, me)) o.main = o === op ? !op.main : false; return;
    case 'cmd-reserve': {
      if (!op) return;
      const ids = op.unitIds.filter((id) => game.units.some((u) => u.id === id && u.onMap && u.steps > 0 && !world.rules.unitTypes[u.type].hq));
      const isRes = ids.length > 0 && ids.every((id) => game.staffReserve?.[me]?.includes(id));
      game.staffReserve = { ...(game.staffReserve ?? {}), [me]: isRes ? [] : ids };
      ui.notice = isRes ? `${armyLabel(world, op)} is back in the plan.` : `${armyLabel(world, op)} is your reserve: it waits, and your staff asks you before throwing it in.`;
      return;
    }
    case 'cmd-go': go(ui); return;
    case 'cmd-hands-on':
      c.handsOn = game.turn;
      c.card = null;
      ui.front = false;
      ui.notice = 'Hands-on: play this turn yourself, unit by unit. Your staff takes over again next turn.';
      return;
    case 'cmd-plan': c.debrief = null; ui.front = true; ui.showHex = null; return;
    case 'cmd-line': {
      const h = attr('hex');
      if (h) { ui.centerOn = h.split(',').map(Number) as Hex; ui.showHex = ui.centerOn; }
      return;
    }
    case 'cmd-carry': if (c.pause) { c.running = true; setTimeout(() => playMine(ui, 'carryOn'), 60); } return;
    case 'cmd-commit': if (c.pause) { c.running = true; setTimeout(() => playMine(ui, 'commit'), 60); } return;
  }
}

// ---------- on the map ----------

const targetHex = (world: World, op: CmdOp): Hex | undefined =>
  op.target === 'auto' ? undefined : typeof op.target === 'string' ? world.scenario.places.find((p) => p.name === op.target)?.hex : op.target;

// Purple arrows from army tokens to their places. Width and chevrons: how hard (careful 1, steady 2, all-out 3).
export function renderCmdLayer(ui: UI): string {
  const st = cmdStage(ui);
  if (!st || st === 'watch' || ui.film) return '';
  const world = ui.world!, game = ui.game!, me = humanSide(game), g = geo(world), R = g.R;
  const seen = visibleIds(ui);
  const toks = armyTokens(world, game, me, seen, ui.zoom);
  const fs = Math.max(2.6, 12 / ui.zoom);
  const foes = liveUnits(game, enemyOf(me)).filter((u) => seen.has(u.id)).map((u) => g.center(u.hex));
  const res = new Set(game.staffReserve?.[me] ?? []);
  const arrows: string[] = [], tags: string[] = [];
  for (const op of opsOf(game, me)) {
    const tok = op.army ? toks.find((t) => t.id === op.army) : undefined;
    if (!tok) continue; // "everyone else" has no single place on the map: it is on the bar
    const sel = ui.cmd?.card === op.id ? ' sel' : '';
    const waiting = !opActive(world, game, op);
    if (op.unitIds.some((id) => res.has(id))) {
      tags.push(`<g class="op-reserve" data-action="cmd-op" data-op="${op.id}"><rect x="${f2(tok.x - tok.w / 2)}" y="${f2(tok.y - tok.h / 2 - fs * 1.5)}" width="${f2(fs * 4.6)}" height="${f2(fs * 1.25)}" rx="${f2(fs * 0.3)}"/><text x="${f2(tok.x - tok.w / 2 + fs * 0.4)}" y="${f2(tok.y - tok.h / 2 - fs * 0.55)}" style="font-size:${f2(fs * 0.8)}px">Reserve</text></g>`);
      continue;
    }
    if (op.job === 'hold') {
      // A wall with teeth on the army's enemy side.
      const near = foes.sort((a, b) => Math.hypot(a[0] - tok.x, a[1] - tok.y) - Math.hypot(b[0] - tok.x, b[1] - tok.y))[0];
      const [dx, dy] = near ? (() => { const L = Math.hypot(near[0] - tok.x, near[1] - tok.y) || 1; return [(near[0] - tok.x) / L, (near[1] - tok.y) / L]; })() : [0, 1];
      const cx = tok.x + dx * (tok.h * 0.5 + fs * 0.9), cy = tok.y + dy * (tok.h * 0.5 + fs * 0.9);
      const half = tok.w * 0.45, px = -dy, py = dx;
      const teeth = [-0.8, -0.4, 0, 0.4, 0.8].map((k) => { const bx = cx + px * half * k, by = cy + py * half * k; return `M${f2(bx - px * fs * 0.3)} ${f2(by - py * fs * 0.3)}L${f2(bx + dx * fs * 0.55)} ${f2(by + dy * fs * 0.55)}L${f2(bx + px * fs * 0.3)} ${f2(by + py * fs * 0.3)}Z`; }).join('');
      arrows.push(`<g class="op-hold${sel}" data-action="cmd-op" data-op="${op.id}"><line x1="${f2(cx - px * half)}" y1="${f2(cy - py * half)}" x2="${f2(cx + px * half)}" y2="${f2(cy + py * half)}" style="stroke-width:${f2(fs * 0.45)}px"/><path class="op-teeth" d="${teeth}"/><title>${esc(opTitle(op))}: hold the line. Click to change.</title></g>`);
      continue;
    }
    const tgt = targetHex(world, op);
    if (!tgt) {
      tags.push(`<g class="op-auto" data-action="cmd-op" data-op="${op.id}"><text x="${f2(tok.x)}" y="${f2(tok.y + tok.h / 2 + fs * 1.1)}" style="font-size:${f2(fs * 0.8)}px">staff picks the place</text></g>`);
      continue;
    }
    const [tx, ty] = g.center(tgt);
    const L = Math.hypot(tx - tok.x, ty - tok.y);
    if (L < R * 1.5) continue;
    const w = R * { careful: 0.22, steady: 0.34, allout: 0.5 }[op.push];
    const ux = (tx - tok.x) / L, uy = (ty - tok.y) / L;
    const x0 = tok.x + ux * tok.w * 0.35, y0 = tok.y + uy * tok.h * 0.5;
    const head = Math.max(w * 2.8, R * 0.8);
    const x2 = tx - ux * R * 0.75, y2 = ty - uy * R * 0.75; // the tip stops at the hex's edge
    // A gentle bend, the same way every time.
    const bend = Math.min(L * 0.12, R * 3);
    const cx = (x0 + x2) / 2 - uy * bend, cy = (y0 + y2) / 2 + ux * bend;
    const tdx = x2 - cx, tdy = y2 - cy, tl = Math.hypot(tdx, tdy) || 1, hx = tdx / tl, hy = tdy / tl;
    const bx = x2 - hx * head, by = y2 - hy * head;
    const at = (t: number): [number, number, number, number] => {
      const a = (1 - t) * (1 - t), b = 2 * (1 - t) * t, d = t * t;
      const px = a * x0 + b * cx + d * bx, py = a * y0 + b * cy + d * by;
      const vx = 2 * (1 - t) * (cx - x0) + 2 * t * (bx - cx), vy = 2 * (1 - t) * (cy - y0) + 2 * t * (by - cy), vl = Math.hypot(vx, vy) || 1;
      return [px, py, vx / vl, vy / vl];
    };
    const n = { careful: 1, steady: 2, allout: 3 }[op.push];
    const chev = op.job === 'pin' || op.job === 'fallBack' ? '' : Array.from({ length: n }, (_, i) => {
      const [px, py, vx, vy] = at(0.5);
      const ox = px + vx * w * 1.5 * (i - (n - 1) / 2), oy = py + vy * w * 1.5 * (i - (n - 1) / 2);
      const s = w * 0.85;
      return `M${f2(ox - vx * s * 0.6 - vy * s)} ${f2(oy - vy * s * 0.6 + vx * s)}L${f2(ox + vx * s * 0.4)} ${f2(oy + vy * s * 0.4)}L${f2(ox - vx * s * 0.6 + vy * s)} ${f2(oy - vy * s * 0.6 - vx * s)}`;
    }).join('');
    const tip = op.job === 'pin'
      ? `<line class="op-head" x1="${f2(x2 - hy * head * 0.6)}" y1="${f2(y2 + hx * head * 0.6)}" x2="${f2(x2 + hy * head * 0.6)}" y2="${f2(y2 - hx * head * 0.6)}" style="stroke-width:${f2(w * 1.1)}px"/>`
      : `<polygon class="op-head" points="${f2(x2)},${f2(y2)} ${f2(bx - hy * head * 0.55)},${f2(by + hx * head * 0.55)} ${f2(bx + hy * head * 0.55)},${f2(by - hx * head * 0.55)}"/>`;
    const dash = waiting ? ` stroke-dasharray="${f2(w * 2.2)} ${f2(w * 1.6)}"` : '';
    arrows.push(`<g class="op-arrow ${op.push}${waiting ? ' later' : ''}${sel}" data-action="cmd-op" data-op="${op.id}"><path class="op-shaft" d="M${f2(x0)} ${f2(y0)}Q${f2(cx)} ${f2(cy)} ${f2(bx)} ${f2(by)}" style="stroke-width:${f2(w)}px"${dash}/>${tip}${chev ? `<path class="op-chev" d="${chev}" style="stroke-width:${f2(w * 0.32)}px"/>` : ''}<title>${esc(opTitle(op))}. Click to change.</title></g>`);
    // The label beside the arrow, two thirds of the way along: the operation's name, then how hard and when.
    const [lx, ly] = at(0.68);
    const t1 = opTitle(op), t2 = `${JOB_WORDS[op.job].label} · ${op.job === 'pin' || op.job === 'fallBack' ? 'careful' : PUSH_WORDS[op.push].label.toLowerCase()}${waiting && op.when?.kind === 'turn' ? ` · from ${dateOf(world, op.when.turn)}` : ''}`;
    const lw = Math.max(t1.length * 0.56, t2.length * 0.5) * fs * 0.86 + fs * 1.1, lh = fs * 2.25;
    const lx0 = lx - lw / 2 - uy * fs * 1.2, ly0 = ly - lh / 2 + ux * fs * 1.2;
    tags.push(`<g class="op-label${sel}" data-action="cmd-op" data-op="${op.id}"><rect class="op-lbl-bg" x="${f2(lx0)}" y="${f2(ly0)}" width="${f2(lw)}" height="${f2(lh)}" rx="${f2(fs * 0.35)}"/><text class="op-lbl-t" x="${f2(lx0 + fs * 0.55)}" y="${f2(ly0 + fs * 0.98)}" style="font-size:${f2(fs * 0.86)}px">${esc(t1)}</text><text class="op-lbl-s" x="${f2(lx0 + fs * 0.55)}" y="${f2(ly0 + fs * 1.9)}" style="font-size:${f2(fs * 0.72)}px">${esc(t2)}</text></g>`);
  }
  if (!arrows.length && !tags.length) return '';
  return `<g class="op-layer">${arrows.join('')}${tags.join('')}</g>`;
}

// ---------- cards and bars ----------

const unitName = (game: GameState, id: string) => game.units.find((u) => u.id === id)?.name ?? id;

export function renderCmdCard(ui: UI): string {
  if (cmdStage(ui) !== 'plan') return '';
  const op = opById(ui, ui.cmd?.card);
  if (!op) return '';
  const world = ui.world!, game = ui.game!, me = humanSide(game);
  const f = op.army ? world.scenario.formations?.find((x) => x.id === op.army) : undefined;
  const units = op.unitIds.map((id) => game.units.find((u) => u.id === id)).filter((u): u is NonNullable<typeof u> => !!u && u.onMap && u.steps > 0);
  const later = op.unitIds.map((id) => game.units.find((u) => u.id === id)).filter((u): u is NonNullable<typeof u> => !!u && !u.onMap && u.steps > 0 && u.arrivesTurn > game.turn);
  const where = op.target === 'auto' ? 'The staff picks as it goes' : typeof op.target === 'string' ? op.target : placeAt(world, op.target)?.name ?? 'a spot on the map';
  const note = staffNotes(world, game, me, [op])[0];
  const careful = op.job === 'hold' || op.job === 'pin' || op.job === 'fallBack';
  const isRes = units.length > 0 && units.filter((u) => !world.rules.unitTypes[u.type].hq).every((u) => game.staffReserve?.[me]?.includes(u.id));
  const whenNow = !op.when || op.when.kind === 'now' || op.when.turn <= game.turn;
  const seg = (items: [string, string, string][], cur: string, action: string, key: string) =>
    `<div class="seg">${items.map(([v, l, tip]) => `<button class="${v === cur ? 'on' : ''}" data-action="${action}" data-${key}="${v}" data-op="${op.id}" title="${esc(tip)}">${l}</button>`).join('')}</div>`;
  const turns = world.scenario.turns;
  const whens: [string, string, string][] = [['now', 'Now', 'Starts this turn'], ...[1, 2].filter((k) => game.turn + k <= turns).map((k) => [String(game.turn + k), dateOf(world, game.turn + k), `Its units hold until ${dateOf(world, game.turn + k)}`] as [string, string, string])];
  return `<div class="card cmd-card" data-op="${op.id}">
    <div class="cc-h"><b>${esc(opTitle(op))}</b>${op.main ? ' <span class="badge">main effort</span>' : ''}</div>
    <div class="small muted">${esc(f?.plainName ?? armyLabel(world, op))}${f?.commander ? ` · ${esc(f.commander)}` : ''}${f?.trait ? ` · <i>${esc(f.trait)}</i>` : ''}</div>
    <div class="card-h">Where</div>
    <div class="cc-where"><b>${esc(where)}</b>${op.job === 'hold' ? '' : ' <span class="small muted">· click a city on the map to change it</span>'}</div>${op.target !== 'auto' ? `<div><button class="link" data-action="cmd-auto" data-op="${op.id}">Let the staff pick the place</button></div>` : ''}
    <div class="card-h">Job</div>${seg(JOBS.map((j) => [j, JOB_WORDS[j].label, JOB_WORDS[j].tip]), op.job, 'cmd-job', 'job')}
    <div class="small cc-tip">${JOB_WORDS[op.job].tip}</div>
    <div class="card-h">How hard</div>${careful ? `<div class="small cc-tip">${JOB_WORDS[op.job].label} always fights carefully, at good odds only.</div>` : `${seg(PUSHES.map((p) => [p, PUSH_WORDS[p].label, PUSH_WORDS[p].tip]), op.push, 'cmd-push', 'push')}<div class="small cc-tip">${PUSH_WORDS[op.push].tip}</div>`}
    <div class="card-h">When</div>${seg(whens, whenNow ? 'now' : String(op.when!.kind === 'turn' ? op.when!.turn : 'now'), 'cmd-when', 'when')}
    <div class="card-h">Forces</div><div class="cc-forces small">${units.map((u) => `<span class="cc-unit">${esc(u.name.replace(/\s*\(.*$/, ''))} <i>${u.steps}</i></span>`).join('')}${later.length ? `<span class="muted">Coming: ${later.map((u) => `${esc(u.name.replace(/\s*\(.*$/, ''))} (${dateOf(world, u.arrivesTurn)})`).join(', ')}</span>` : ''}</div>
    ${note ? `<div class="cc-note tone-${TONE[note.kind]}">${esc(note.text)}</div>` : ''}
    <div class="cc-row"><button class="ghost-btn${op.main ? ' on' : ''}" data-action="cmd-main" data-op="${op.id}" title="One operation is the main effort">${op.main ? '★ Main effort' : '☆ Make it the main effort'}</button><button class="ghost-btn${isRes ? ' on' : ''}" data-action="cmd-reserve" data-op="${op.id}" title="The reserve waits. If a crisis comes in reach, your staff stops and asks you whether to throw it in.">${isRes ? 'Reserve: release it' : 'Hold back as reserve'}</button></div>
    ${isRes ? reserveTip(world, units) : ''}
    <button class="primary cc-done" data-action="cmd-close">Done</button>
  </div>`;
}

// What this reserve can answer (AI PR 145): foot soldiers only reach a river crisis in time; tanks and motorised troops
// can also meet a hidden counter-attack. And a big reserve costs the attack a lot.
function reserveTip(world: World, units: Unit[]): string {
  const fighting = units.filter((u) => !world.rules.unitTypes[u.type].hq);
  const fast = fighting.filter((u) => world.rules.unitTypes[u.type].exploits);
  const tip = !fast.length ? 'Foot soldiers can only help at a river crossing. Tanks or motorised troops can also meet a counter-attack.'
    : fighting.length > 3 ? 'A big reserve slows the attack. A small army with tanks is usually enough.' : '';
  return tip ? `<div class="small cc-tip cc-res-tip">${tip}</div>` : '';
}

// The bottom bar while commanding. Null: the normal bar (hands-on, or no commander play).
export function renderCmdBar(ui: UI): string | null {
  const st = cmdStage(ui);
  if (!st) return null;
  const world = ui.world!, game = ui.game!, me = humanSide(game), c = ui.cmd ?? {};
  if (st === 'watch') return ui.film ? '' : `<div class="actionbar cmd-bar"><div class="ab-text"><div class="ab-title">Watch</div><div class="ab-sub">${c.running ? 'Your staff is moving your armies…' : 'The enemy is moving…'}</div></div></div>`;
  if (st === 'pause') return `<div class="actionbar cmd-bar"><div class="ab-text"><div class="ab-title">Your call</div><div class="ab-sub">Your staff has stopped the turn to ask you.</div></div></div>`;
  if (st === 'debrief') return `<div class="actionbar cmd-bar"><div class="ab-text"><div class="ab-title">Debrief · ${c.debrief!.date}</div><div class="ab-sub">What each operation did, and what stopped it. Click a line to see where.</div></div>
    <button class="primary" data-action="cmd-plan">Plan ${dateOf(world, game.turn)} ▸</button></div>`;
  const ops = opsOf(game, me);
  const res = reserveOf(game, me);
  const chips = ops.map((o) => `<button class="ghost-btn op-chip${c.card === o.id ? ' on' : ''}" data-action="cmd-op" data-op="${o.id}" title="${esc(opTitle(o))}">${esc(o.army ? armyLabel(world, o) : o.id === 'op-tanks' ? 'Other tanks' : 'Everyone else')}</button>`).join('');
  return `<div class="actionbar cmd-bar"><div class="ab-text"><div class="ab-title">Plan · ${dateOf(world, game.turn)}</div><div class="ab-sub">${ui.notice ? `<b>${ui.notice}</b>` : `Click an arrow or an army to change its operation, then press Go.${res.length ? ` Reserve: ${res.length} corps.` : ''}`}</div></div>
    <div class="ab-extras"><span class="ab-inline"><button class="ghost-btn" data-action="cmd-hands-on" title="Play this turn yourself, unit by unit. Your staff takes over again next turn.">Hands-on</button>${chips}</span><span class="more-wrap" hidden><button class="ghost-btn" data-action="more" aria-expanded="${ui.moreOpen ? 'true' : 'false'}">More ▾</button><span class="more-menu" ${ui.moreOpen ? '' : 'hidden'}></span></span></div>
    <button class="primary cmd-go" data-action="cmd-go" title="Your staff plays the turn, then the enemy moves">Go ▶</button></div>`;
}

export function renderDebrief(ui: UI): string {
  if (cmdStage(ui) !== 'debrief') return '';
  const game = ui.game!, me = humanSide(game), d = ui.cmd!.debrief!;
  const sign = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '±0');
  return `<div class="card cmd-debrief" role="status">
    <div class="card-h">${d.date} · what happened</div>
    ${d.stages.map((s) => `<div class="db-line stage">${esc(s)}</div>`).join('')}
    ${d.lines.map((l) => `<button class="db-line tone-${l.tone}" data-action="cmd-line" data-op="${l.opId}"${l.hex ? ` data-hex="${l.hex.join(',')}"` : ''}><i class="db-dot" aria-hidden="true"></i><span><b>${esc(l.label)}</b> ${esc(l.text)}</span></button>`).join('')}
    <div class="db-sum"><span class="db-them">Their losses ${d.lost[enemyOf(me)]}</span><span class="db-you">Yours ${d.lost[me]}</span><span class="db-score">Score ${sign(d.delta)}</span></div>
    ${d.taken.length ? `<div class="small">Taken: ${esc(d.taken.join(', '))}</div>` : ''}${d.lostPlaces.length ? `<div class="small warn">Lost: ${esc(d.lostPlaces.join(', '))}</div>` : ''}
  </div>`;
}

export function renderPause(ui: UI): string {
  if (cmdStage(ui) !== 'pause') return '';
  const world = ui.world!, game = ui.game!, cr = ui.cmd!.pause!.crisis;
  const names = cr.reserve.map((r) => unitName(game, r.id).replace(/\s*\(.*$/, ''));
  return `<div class="card cmd-pause" role="dialog" aria-label="Your call">
    <div class="card-h">Your call · ${dateOf(world, game.turn)}</div>
    <p><b>${esc(cr.text)}</b></p>
    <p class="small">Your reserve can reach it: ${esc(names.join(', '))}. Throw it in now, or keep it back and carry on.</p>
    <div class="cc-row"><button data-action="cmd-carry">Carry on</button><button class="primary" data-action="cmd-commit">Throw in the reserve</button></div>
  </div>`;
}

// The top bar's steps while commanding: Plan, Watch, Debrief.
export function cmdStepper(ui: UI): string | null {
  const st = cmdStage(ui);
  if (!st) return null;
  const i = st === 'plan' ? 0 : st === 'debrief' ? 2 : 1;
  const steps = [['Plan', 'Set your operations'], ['Watch', 'Your staff plays the turn, then the enemy'], ['Debrief', 'What happened, and why']];
  return `<span class="phase-pill">${i + 1}/3 ${steps[i][0]}</span><ol class="stepper cmd-steps">${steps.map(([l, h], k) => `<li class="${k < i ? 'done' : k === i ? 'now' : ''}" title="${h}"><span>${k + 1}</span>${l}</li>`).join('')}</ol>`;
}
