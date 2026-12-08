// The enemy-turn film (round 11.16, commander play groundwork): after the computer's turn, what you could see of it
// plays on the map as one short film, sector by sector, before the Since card opens. Units slide from where they
// stood, attacks flash on your units, your units fall back or fade, and places it took pulse. Quiet sectors are not
// visited: moves with no fight near them all play together first, and the camera only moves when a sector is off
// screen. At most 20 seconds. Skip, Escape or a click on the map ends it; Watch again on the Since card plays it again
// until you act. Menu turns it off (it starts off when the device asks for reduced motion). Commander play's Watch
// step will play both sides' turns through the same film.
//
// Timing is fixed when the film is built: each moving unit gets one slide per move (nested groups, so the slides add
// up), each with a start in ms from the film's start. The map draws them with a negative animation-delay measured
// from that start, so a redraw part way through (a hover, a zoom) carries on where it was instead of starting again.
import { type Hex, distance, hexKey } from '../engine/hex';
import type { GameState, Side } from '../engine/types';
import { type World, enemyOf, placeAt } from '../engine/world';
import { atTown } from './clarity';
import { shortName } from './combat-ui';
import { type Report, type UI, PAD, dateOf, geo, mapMargins, sideColor, viewer } from './core';
import { isGuided } from './guide';

export const FILM_KEY = 'ww2-film';
export const FILM_MAX = 20000; // ms: the whole film, at most
const OPEN = 500, LEAD = 450, STAG = 170, MOVE = 650, ATK = 900, HIT = 450, BACK = 500, TAKE = 900, TAIL = 350, END = 300;
const NEAR = 3; // hexes: events this close are one sector

export interface FilmSeg { start: number; dur: number; dx: number; dy: number } // offset = where it came from, in map units
export interface FilmMark { kind: 'atk' | 'take'; hex: Hex; start: number; dur: number }
export interface FilmGone { id: string; hex: Hex; start: number; dur: number }
export interface FilmBeat { start: number; end: number; hexes: Hex[]; title: string; text: string }
// own: the film of the watcher's own turn (commander play: what the staff did), not the enemy's.
export interface Film { t0: number; total: number; date: string; beats: FilmBeat[]; segs: Record<string, FilmSeg[]>; marks: FilmMark[]; gone: FilmGone[]; shown: number; own?: boolean }

// ---------- on or off ----------

export function filmPref(): boolean {
  try {
    const v = localStorage.getItem(FILM_KEY);
    if (v) return v !== 'off';
  } catch { /* blocked */ }
  return !(typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
}
export function setFilmPref(on: boolean) { try { localStorage.setItem(FILM_KEY, on ? 'on' : 'off'); } catch { /* blocked */ } }

// The guided battles keep their own step-by-step replay, which the coach talks through.
export const filmAllowed = (ui: UI) => !!ui.game && !!ui.game.ai && !isGuided(ui) && !ui.studyView;

// ---------- building the film ----------

type Ev =
  | { kind: 'move'; at: number; hex: Hex; id: string; from: Hex; to: Hex }
  | { kind: 'atk'; at: number; hex: Hex; defender: string; attackers: string[]; last: boolean };

// Built from the computer's report and the game after its turn. me: the side watching. seen: enemy units it can see
// now (moves of units out of sight are not shown). Null when there is nothing to watch.
// own (commander play): the report is the watcher's own turn, played by the staff: its moves, its attacks on the
// enemy, the places it took. rep.snap then holds the enemy's units and the owners as they were before the turn.
export function buildFilm(world: World, game: GameState, rep: Report, me: Side, seen: Set<string>, own = false): Film | null {
  const g = geo(world);
  const snap = rep.snap;
  const was = new Map((snap?.units ?? []).map((u) => [u.id, u]));
  const log = game.log.slice(rep.logFrom);
  const evs: Ev[] = [];
  // The engine numbers every move and attack in the order it made them (n, AI PR 104): play in that order. Reports
  // saved before that carry only the screen's own log positions (at), so they keep the old ordering.
  const byN = rep.moves.every((m) => m.n !== undefined) && (rep.attacks ?? []).every((a) => a.n !== undefined);
  for (const m of rep.moves) {
    if (!seen.has(m.unitId) || hexKey(m.from) === hexKey(m.to)) continue;
    evs.push({ kind: 'move', at: byN ? m.n! : m.at ?? 1e6, hex: m.to, id: m.unitId, from: m.from, to: m.to });
  }
  // Attacks on your units, each at the log line that tells it (several on one unit: its lines in order).
  const used = new Set<number>();
  const hits = new Map<string, number>();
  for (const a of rep.attacks ?? []) {
    const d = game.units.find((u) => u.id === a.defender);
    if (!d || (own ? d.side === me : d.side !== me)) continue;
    let at = a.n ?? 0;
    if (!byN) {
      const i = log.findIndex((l, k) => !used.has(k) && (own ? l.side === me : l.side !== me) && l.text.includes(d.name));
      if (i >= 0) used.add(i);
      const after = Math.max(-1, ...evs.filter((e) => e.kind === 'move' && a.attackers.includes(e.id)).map((e) => e.at));
      at = i >= 0 ? i : after + 0.25;
    }
    evs.push({ kind: 'atk', at, hex: was.get(d.id)?.hex ?? d.hex, defender: d.id, attackers: a.attackers, last: false });
    hits.set(d.id, (hits.get(d.id) ?? 0) + 1);
  }
  if (!evs.length) return null;
  evs.sort((x, y) => x.at - y.at);
  const seenHits = new Map<string, number>();
  for (const e of evs) if (e.kind === 'atk') { const n = (seenHits.get(e.defender) ?? 0) + 1; seenHits.set(e.defender, n); e.last = n === hits.get(e.defender); }

  // Places you held before the turn that the enemy holds now (your own turn: places you took from the enemy).
  const lost = Object.entries(snap?.owners ?? {}).filter(([k, s]) => own ? s !== me && game.owners[k] === me : s === me && game.owners[k] && game.owners[k] !== me)
    .map(([k]) => k.split(',').map(Number) as Hex).filter((h) => placeAt(world, h));

  // Sectors: events within NEAR hexes of each other, and every move of one unit, go together.
  const parent = evs.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const join = (i: number, j: number) => { parent[find(i)] = find(j); };
  for (let i = 0; i < evs.length; i++) for (let j = i + 1; j < evs.length; j++) {
    const a = evs[i], b = evs[j];
    if (distance(a.hex, b.hex) <= NEAR || (a.kind === 'move' && b.kind === 'move' && a.id === b.id)) join(i, j);
  }
  const groups = new Map<number, Ev[]>();
  evs.forEach((e, i) => { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r)!.push(e); });
  // A sector is loud when it fights, takes a place, or comes up against the other side (your own turn: the enemy you see).
  const mineNow = game.units.filter((u) => u.onMap && (own ? u.side !== me && seen.has(u.id) : u.side === me));
  const loud = (es: Ev[]) => es.some((e) => e.kind === 'atk' || lost.some((h) => distance(h, e.hex) === 0) || mineNow.some((u) => distance(u.hex, e.hex) <= 1));
  const sectors = [...groups.values()].sort((a, b) => a[0].at - b[0].at);
  const quiet = sectors.filter((s) => !loud(s)).flat().sort((a, b) => a.at - b.at);
  const busy = sectors.filter(loud);

  const segs: Record<string, FilmSeg[]> = {};
  const marks: FilmMark[] = [];
  const gone: FilmGone[] = [];
  const beats: FilmBeat[] = [];
  const free = new Map<string, number>();
  const told = new Set<string>();
  const slide = (id: string, from: Hex, to: Hex, start: number, dur: number) => {
    const [x1, y1] = g.center(from), [x2, y2] = g.center(to);
    (segs[id] ??= []).push({ start, dur, dx: x1 - x2, dy: y1 - y2 });
  };
  const nUnits = (es: Ev[]) => new Set(es.filter((e) => e.kind === 'move').map((e) => (e as { id: string }).id)).size;
  const moved = (n: number) => (n ? own ? `${n} of your units move${n > 1 ? '' : 's'}` : `${n} enemy unit${n > 1 ? 's' : ''} move${n > 1 ? '' : 's'}` : '');
  let t = OPEN;

  // Moves away from any fight: all at once, where they are, no camera move.
  if (quiet.length) {
    let end = t;
    quiet.forEach((e, i) => {
      if (e.kind !== 'move') return;
      const s = Math.max(t + Math.min(i, 12) * 40, free.get(e.id) ?? 0);
      slide(e.id, e.from, e.to, s, MOVE);
      free.set(e.id, s + MOVE);
      end = Math.max(end, s + MOVE);
    });
    beats.push({ start: t, end: end + TAIL, hexes: [], title: busy.length ? 'Away from the fighting' : own ? 'Your moves' : 'Enemy moves', text: moved(nUnits(quiet)) });
    t = end + TAIL;
  }

  for (const es of busy) {
    const start = t;
    let c = t + LEAD, end = c;
    const words: string[] = [];
    const hexes: Hex[] = [];
    for (const e of es) {
      if (e.kind === 'move') {
        const s = Math.max(c, free.get(e.id) ?? 0);
        slide(e.id, e.from, e.to, s, MOVE);
        free.set(e.id, s + MOVE);
        hexes.push(e.from, e.to);
        c = s + STAG;
        end = Math.max(end, s + MOVE);
        if (lost.some((h) => distance(h, e.to) === 0)) marks.push({ kind: 'take', hex: e.to, start: s + MOVE, dur: TAKE });
        continue;
      }
      const s = Math.max(c, ...e.attackers.map((id) => free.get(id) ?? 0));
      marks.push({ kind: 'atk', hex: e.hex, start: s, dur: ATK });
      hexes.push(e.hex);
      c = s + ATK * 0.7;
      end = Math.max(end, s + ATK);
      if (!e.last) continue;
      // What the attacks did to your unit, shown with the last one.
      const d = game.units.find((u) => u.id === e.defender)!, before = was.get(e.defender);
      const name = shortName(d.name.replace(/\s*\(.*$/, ''));
      if (!d.onMap) { gone.push({ id: d.id, hex: e.hex, start: s + HIT, dur: BACK }); words.push(`${name} destroyed`); }
      else if (hexKey(d.hex) !== hexKey(e.hex)) { slide(d.id, e.hex, d.hex, s + HIT, BACK); free.set(d.id, s + HIT + BACK); hexes.push(d.hex); words.push(`${name} falls back`); }
      else if (before && d.steps < before.steps) words.push(`${name} hit`);
      else words.push(`${name} holds`);
    }
    // Places lost here (each told once). One with no move into it (taken by an advance after combat) pulses at the
    // end of the sector.
    const here = lost.filter((h) => !told.has(hexKey(h)) && es.some((e) => distance(e.hex, h) <= 1));
    for (const h of here) {
      told.add(hexKey(h));
      if (marks.some((m) => m.kind === 'take' && hexKey(m.hex) === hexKey(h))) continue;
      marks.push({ kind: 'take', hex: h, start: end, dur: TAKE });
      end += TAKE * 0.6;
    }
    const took = here.map((h) => `${placeAt(world, h)!.name} ${own ? 'taken' : 'lost'}`);
    const all = [...took, ...words, moved(nUnits(es))].filter(Boolean); // what it cost you first
    const where = atTown(world, (es.find((e) => e.kind === 'atk') ?? es[es.length - 1]).hex); // named for its first fight
    beats.push({ start, end: end + TAIL, hexes, title: where[0].toUpperCase() + where.slice(1), text: all.length > 3 ? `${all.slice(0, 3).join(' · ')} · +${all.length - 3} more` : all.join(' · ') });
    t = end + TAIL;
  }
  if (!beats.length) return null;
  let total = t + END;
  // Never longer than FILM_MAX: a long turn plays faster.
  if (total > FILM_MAX) {
    const f = FILM_MAX / total;
    for (const list of Object.values(segs)) for (const s of list) { s.start *= f; s.dur *= f; }
    for (const m of marks) { m.start *= f; m.dur *= f; }
    for (const x of gone) { x.start *= f; x.dur *= f; }
    for (const b of beats) { b.start *= f; b.end *= f; }
    total = FILM_MAX;
  }
  // Your own turn is over by the time it plays (the enemy is to move), so its date is the turn just played.
  return { t0: 0, total, date: dateOf(world, own && game.side !== me ? game.turn - (world.scenario.firstSide === me ? 0 : 1) : game.turn), beats, segs, marks, gone, shown: -1, ...(own ? { own: true } : {}) };
}

// ---------- playing it ----------

let timer: ReturnType<typeof setInterval> | null = null;
const stopTimer = () => { if (timer) clearInterval(timer); timer = null; };
export const filmElapsed = (f: Film) => Date.now() - f.t0;

// Starts the film of the last enemy turn. onEnd redraws the screen when it finishes by itself.
export function startFilm(ui: UI, rep: Report, seen: Set<string>, onEnd: () => void, own = false): boolean {
  stopTimer();
  ui.film = null;
  const world = ui.world, game = ui.game;
  if (!world || !game || !filmAllowed(ui)) return false;
  const f = buildFilm(world, game, rep, viewer(game), seen, own);
  if (!f) return false;
  f.t0 = Date.now();
  ui.film = f;
  timer = setInterval(() => {
    if (ui.film !== f) { stopTimer(); return; }
    const e = filmElapsed(f);
    if (e >= f.total) { endFilm(ui); onEnd(); return; }
    const i = Math.max(0, f.beats.findIndex((b) => e < b.end));
    if (i !== f.shown) { f.shown = i; patchBar(ui, f); pan(ui, f.beats[i]); }
  }, 100);
  return true;
}

export function endFilm(ui: UI) { stopTimer(); ui.film = null; }

// The camera goes to a sector when part of it is off screen (or under the panels and the film bar), or far from the
// middle of the screen.
function pan(ui: UI, b: FilmBeat | undefined) {
  const wrap = ui.root.querySelector('.mapwrap') as HTMLElement | null;
  if (!b?.hexes.length || !wrap || !ui.world) return;
  const g = geo(ui.world), z = ui.zoom, m = mapMargins(ui);
  const pts = b.hexes.map((h) => g.center(h)).map(([x, y]) => [(x + PAD) * z, (y + PAD) * z]);
  const x0 = Math.min(...pts.map((p) => p[0])) - g.R * z, x1 = Math.max(...pts.map((p) => p[0])) + g.R * z;
  const y0 = Math.min(...pts.map((p) => p[1])) - g.R * z, y1 = Math.max(...pts.map((p) => p[1])) + g.R * z;
  const vx0 = wrap.scrollLeft + m.l, vx1 = wrap.scrollLeft + wrap.clientWidth - m.r;
  const vy0 = wrap.scrollTop + m.t, vy1 = wrap.scrollTop + wrap.clientHeight - m.b - 70; // the film bar
  // Stay put when the sector is on screen and its middle is near the middle of the screen.
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, w = vx1 - vx0, h = vy1 - vy0;
  const centred = Math.abs(cx - (vx0 + vx1) / 2) < w * 0.25 && Math.abs(cy - (vy0 + vy1) / 2) < h * 0.3;
  if (x0 >= vx0 && x1 <= vx1 && y0 >= vy0 && y1 <= vy1 && centred) return;
  const left = (x0 + x1) / 2 - m.l - (wrap.clientWidth - m.l - m.r) / 2;
  const top = (y0 + y1) / 2 - m.t - (wrap.clientHeight - m.t - m.b - 70) / 2;
  wrap.scrollTo({ left, top, behavior: 'smooth' });
}

// The caption changes in place, so the film never redraws the screen to move on.
function patchBar(ui: UI, f: Film) {
  const bar = ui.root.querySelector('.film-bar');
  if (!bar) return;
  const b = f.beats[f.shown];
  const t = bar.querySelector('.fm-title'), x = bar.querySelector('.fm-text');
  if (t) t.textContent = b?.title ?? '';
  if (x) x.textContent = b?.text ?? '';
  bar.querySelectorAll('.fm-dot').forEach((d, i) => d.classList.toggle('on', i <= f.shown));
}

export function renderFilmBar(ui: UI): string {
  const f = ui.film;
  if (!f) return '';
  const i = Math.max(0, f.shown), b = f.beats[i], e = filmElapsed(f);
  const dots = f.beats.length > 1 ? `<span class="fm-dots" aria-hidden="true">${f.beats.map((_, k) => `<i class="fm-dot${k <= i ? ' on' : ''}"></i>`).join('')}</span>` : '';
  return `<div class="film-bar card" role="status" aria-live="polite">
    <div class="fm-cap"><div class="card-h">${f.own ? "Your staff's turn" : 'Enemy turn'} · ${f.date}</div><b class="fm-title">${b?.title ?? ''}</b> <span class="fm-text">${b?.text ?? ''}</span></div>
    ${dots}<button data-action="film-skip">Skip ▸▸</button>
    <div class="fm-prog" style="animation-duration:${Math.round(f.total)}ms;animation-delay:${-Math.round(e)}ms"></div>
  </div>`;
}

// ---------- on the map ----------

const timing = (start: number, dur: number, e: number) => `animation-delay:${Math.round(start - e)}ms;animation-duration:${Math.round(dur)}ms`;

// A unit that moves in the film: its drawing inside one sliding group per move.
export function filmWrap(ui: UI, id: string, svg: string): string {
  const f = ui.film, list = f?.segs[id];
  if (!f || !list?.length) return svg;
  const e = filmElapsed(f);
  return list.reduce((inner, s) => `<g class="film-mv" style="--dx:${s.dx.toFixed(2)}px;--dy:${s.dy.toFixed(2)}px;${timing(s.start, s.dur, e)}">${inner}</g>`, svg);
}

// Your units the enemy destroyed, still standing until their moment, then fading (drawUnit draws one at a hex).
export function renderFilmGone(ui: UI, drawUnit: (id: string, hex: Hex) => string): string {
  const f = ui.film;
  if (!f?.gone.length) return '';
  const e = filmElapsed(f);
  return f.gone.map((x) => `<g class="film-gone" style="${timing(x.start, x.dur, e)}">${drawUnit(x.id, x.hex)}</g>`).join('');
}

// Attack flashes and places taken, over the units.
export function renderFilmLayer(ui: UI): string {
  const f = ui.film, world = ui.world, game = ui.game;
  if (!f || !world || !game) return '';
  const g = geo(world), e = filmElapsed(f);
  const foe = sideColor(world, f.own ? viewer(game) : enemyOf(viewer(game))); // who took the place
  const out = f.marks.map((m) => {
    const [x, y] = g.center(m.hex);
    if (m.kind === 'atk') return `<g class="film-atk" style="${timing(m.start, m.dur, e)}"><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(g.R * 0.95).toFixed(1)}"/><text x="${x.toFixed(1)}" y="${(y - g.R * 0.15).toFixed(1)}">⚔</text></g>`;
    return `<g class="film-take" style="${timing(m.start, m.dur, e)}"><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(g.R * 1.1).toFixed(1)}" stroke="${foe}"/></g>`;
  });
  return `<g class="film-layer" pointer-events="none">${out.join('')}</g>`;
}
