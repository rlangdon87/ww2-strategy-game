// "They'll strike back" (Round 11.26, from Rob's own Easy game: he took Sedan and the Allies retook it every time,
// with nothing to warn him). When your unit has taken a city this turn and the enemy you can see could attack it next
// turn, one line by the city says so and what helps: a second unit beside it (or, if the city is empty, a unit in it).
// The line goes as soon as that is done, and at the end of your turn. Engine-lane ask, 2026-12-08.
import { supportFor } from '../engine/combat';
import { type Hex, hexKey, neighbors } from '../engine/hex';
import type { GameState, Side } from '../engine/types';
import { type World, unitAt } from '../engine/world';
import { type UI, geo, viewer, visibleIds } from './core';
import { dangerMap } from './danger';
import { isGuided } from './guide';
import { turnSnaps } from './turns';

export interface StrikeBack { hex: Hex; name: string; lines: [string, string] }

// The cities you took this turn (owned by someone else when it began) that the seen enemy can attack next turn,
// with nobody beside the unit in them. start: the owners when your turn began.
export function strikeBack(world: World, game: GameState, me: Side, start: Record<string, Side>, seen: Set<string>): StrikeBack[] {
  const danger = dangerMap(world, game, me, seen);
  const fighting = (h: Hex) => { const u = unitAt(game, h); const t = u && world.rules.unitTypes[u.type]; return !!u && u.side === me && !!t && !t.hq && t.attackPerStep > 0; };
  const support = world.scenario.guided ? 0 : world.rules.combat.supportShift ?? 0;
  const out: StrikeBack[] = [];
  for (const p of world.scenario.places) {
    if (!p.hex) continue;
    const k = hexKey(p.hex);
    if (start[k] === me || game.owners[k] !== me || !danger.get(k)) continue;
    const inIt = unitAt(game, p.hex);
    if (inIt && inIt.side === me) {
      // With the support rule (rules.combat.supportShift, engine PR 146) the line goes exactly when the engine counts a
      // supporter, and says what it is worth; without it, any fighting friend beside it will do.
      if (support ? supportFor(world, game, inIt) : neighbors(p.hex, world.cols, world.rows).some(fighting)) continue;
      out.push({ hex: p.hex, name: p.name, lines: ["They'll strike back here next turn:", support ? `put a unit beside it: ${support} step${support > 1 ? 's' : ''} harder to shift.` : 'put a second unit beside it.'] });
    } else out.push({ hex: p.hex, name: p.name, lines: ["They'll take it back next turn:", 'leave a unit in it.'] });
  }
  return out.slice(0, 3);
}

export function strikeBackNow(ui: UI): StrikeBack[] {
  const world = ui.world, game = ui.game;
  if (!world || !game || !game.ai || game.gameOver || ui.film || ui.replay || ui.studyView || isGuided(ui)) return [];
  const me = viewer(game);
  if (game.side !== me || (game.phase !== 'move' && game.phase !== 'combat' && game.phase !== 'exploit')) return [];
  const start = turnSnaps().find((s) => s.turn === game.turn)?.game.owners;
  return start ? strikeBack(world, game, me, start, visibleIds(ui)) : [];
}

const f2 = (n: number) => n.toFixed(2);
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

// One callout by each such city: red edge (the enemy's reach), two short lines. Above the city, or below it when
// that covers fewer units, with a notch pointing at the city.
export function renderStrikeBack(ui: UI): string {
  const list = strikeBackNow(ui);
  if (!list.length) return '';
  const world = ui.world!, game = ui.game!, g = geo(world), fs = 12 / ui.zoom;
  const centres = game.units.filter((u) => u.onMap).map((u) => ({ h: u.hex, c: g.center(u.hex) }));
  return `<g class="sb-layer" pointer-events="none">${list.map((s) => {
    const [x, y] = g.center(s.hex);
    const w = Math.max(...s.lines.map((l) => l.length)) * fs * 0.53 + fs * 1.2, h = fs * 2.7, x0 = x - w / 2, n = fs * 0.6;
    const covered = (y0: number) => centres.filter((u) => hexKey(u.h) !== hexKey(s.hex)
      && u.c[0] > x0 - g.R * 0.5 && u.c[0] < x0 + w + g.R * 0.5 && u.c[1] > y0 - g.R * 0.5 && u.c[1] < y0 + h + g.R * 0.5).length;
    const up = y - g.R * 1.25 - h, down = y + g.R * 1.25;
    const below = covered(down) < covered(up);
    const y0 = below ? down : up;
    // The notch: from the bottom edge pointing down (above), or from the top edge pointing up (below).
    const d = below
      ? `M${f2(x0)} ${f2(y0)}h${f2(w / 2 - fs * 0.5)}l${f2(fs * 0.5)} ${f2(-n)}l${f2(fs * 0.5)} ${f2(n)}h${f2(w / 2 - fs * 0.5)}v${f2(h)}h${f2(-w)}z`
      : `M${f2(x0)} ${f2(y0)}h${f2(w)}v${f2(h)}h${f2(-w / 2 + fs * 0.5)}l${f2(-fs * 0.5)} ${f2(n)}l${f2(-fs * 0.5)} ${f2(-n)}h${f2(-w / 2 + fs * 0.5)}z`;
    return `<g class="sb-tag${below ? ' below' : ''}"><path class="sb-bg" d="${d}" style="stroke-width:${f2(fs * 0.12)}px"/><text class="sb-t" x="${f2(x0 + fs * 0.6)}" y="${f2(y0 + fs * 1.15)}" style="font-size:${f2(fs)}px">${esc(s.lines[0])}</text><text class="sb-t b" x="${f2(x0 + fs * 0.6)}" y="${f2(y0 + fs * 2.25)}" style="font-size:${f2(fs)}px">${esc(s.lines[1])}</text><title>${esc(s.name)}: ${esc(s.lines.join(' '))}</title></g>`;
  }).join('')}</g>`;
}
