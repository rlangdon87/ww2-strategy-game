// The plan's three goals (round 11.17, commander play groundwork): always on screen at the start of the aim strip,
// as three numbered bullseyes (the next one to win in gold with its words), and marked on the map where each is won.
// Reads plan.goals = [{ text, place | null }] in battle order (history thread, PR 99; France campaign plans only).
// Commander play's map language: the bullseye is a goal; a star is kept for the main effort.
//
// A goal at a place the enemy holds at the start is won when you hold it; one at a place you hold at the start is
// kept while you hold it and lost when you don't. A goal with no place (e.g. "Knock Belgium out") has no marker and
// no tick until the battle says so.
import { type Hex, hexKey } from '../engine/hex';
import { planOf } from '../engine/plans';
import type { GameState, Side } from '../engine/types';
import type { World } from '../engine/world';
import { type UI, geo, viewer } from './core';
import { isGuided } from './guide';

export interface GoalDef { text: string; place: string | null }
export interface Goal {
  n: number; text: string; place: string | null; hex: Hex | null;
  kind: 'take' | 'hold' | 'open'; // take: the enemy held it at the start; hold: you did; open: no place
  status: 'won' | 'todo' | 'kept' | 'lost' | 'open';
  next: boolean; // the first goal still to win
}

export function goalsOf(world: World, game: GameState, side: Side): Goal[] {
  const defs = (planOf(world, game, side) as { goals?: GoalDef[] } | undefined)?.goals;
  if (!Array.isArray(defs) || !defs.length) return [];
  const out: Goal[] = defs.slice(0, 3).map((d, i) => {
    const p = d.place ? world.scenario.places.find((x) => x.name === d.place) : undefined;
    const hex = p?.hex ? ([...p.hex] as Hex) : null;
    if (!p || !hex) return { n: i + 1, text: d.text, place: d.place, hex: null, kind: 'open', status: 'open', next: false };
    const mine = game.owners[hexKey(hex)] === side;
    const kind = p.owner === side ? 'hold' : 'take';
    return { n: i + 1, text: d.text, place: p.name, hex, kind, status: kind === 'take' ? (mine ? 'won' : 'todo') : mine ? 'kept' : 'lost', next: false };
  });
  const next = out.find((g) => g.status === 'todo');
  if (next) next.next = true;
  return out;
}

export const goalsOn = (ui: UI) => !!ui.world && !!ui.game && !ui.game.gameOver && ui.overlay !== 'plan' && !isGuided(ui) && !ui.studyView;

const word = (g: Goal) => ({ won: 'won', todo: 'to win', kept: 'held', lost: 'lost', open: '' })[g.status];
const q = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

// At the start of the aim strip: ◎1 ◎2 ◎3, the next one to win with its words.
export function renderGoalChips(ui: UI): string {
  if (!goalsOn(ui)) return '';
  const world = ui.world!, game = ui.game!;
  const gs = goalsOf(world, game, viewer(game));
  if (!gs.length) return '';
  const chip = (g: Goal) => {
    const tip = `Goal ${g.n}: ${g.text}${g.place ? ` (${g.place})` : ''}${word(g) ? `, ${word(g)}` : ''}.${g.place ? ' Hover or tap to see it on the map.' : ''}`;
    return `<button class="goal-chip ${g.status}${g.next ? ' next' : ''}" ${g.place ? `data-action="hl-pin" data-key="place:${q(g.place)}" data-hl="place:${q(g.place)}"` : 'type="button"'} title="${q(tip)}" aria-label="${q(tip)}">${bullseye(g)}${g.next ? `<span class="goal-t">${q(g.text)}</span>` : ''}</button>`;
  };
  return `<span class="aim-goals" data-goals="${gs.length}">${gs.map(chip).join('')}</span><span class="aim-sep"></span>`;
}

// The chip's glyph: rings with the goal's number, a tick once won.
function bullseye(g: Goal): string {
  const mark = g.status === 'won' || g.status === 'kept' ? '<path class="gb-tick" d="M-2.6 0.2 L-0.8 2 L2.8 -2"/>' : `<text class="gb-n" y="0.4">${g.n}</text>`;
  return `<svg class="goal-b" viewBox="-7 -7 14 14" aria-hidden="true"><circle class="gb-o" r="6"/><circle class="gb-i" r="3.6"/>${mark}</svg>`;
}

// On the map, under the units: a bullseye round each goal's place, numbered, ticked once won.
export function renderGoalMarks(ui: UI): string {
  if (!goalsOn(ui)) return '';
  const world = ui.world!, game = ui.game!;
  const gs = goalsOf(world, game, viewer(game)).filter((g) => g.hex);
  if (!gs.length) return '';
  const g = geo(world);
  const out = gs.map((x) => {
    const [cx, cy] = g.center(x.hex!);
    const R = g.R, bx = cx - R * 0.78, by = cy - R * 0.78, br = R * 0.3;
    const mark = x.status === 'won' || x.status === 'kept'
      ? `<path class="goal-tick" d="M${(bx - br * 0.45).toFixed(2)} ${by.toFixed(2)} L${(bx - br * 0.1).toFixed(2)} ${(by + br * 0.4).toFixed(2)} L${(bx + br * 0.5).toFixed(2)} ${(by - br * 0.4).toFixed(2)}"/>`
      : `<text class="goal-n" x="${bx.toFixed(2)}" y="${(by + br * 0.38).toFixed(2)}" font-size="${(br * 1.15).toFixed(2)}">${x.n}</text>`;
    return `<g class="goal-mark ${x.status}${x.next ? ' next' : ''}"><title>Goal ${x.n}: ${q(x.text)} (${q(x.place!)}), ${word(x)}</title>`
      + `<circle class="goal-ring" cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" r="${(R * 1.02).toFixed(2)}"/>`
      + `<circle class="goal-ring in" cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" r="${(R * 0.72).toFixed(2)}"/>`
      + `<circle class="goal-badge" cx="${bx.toFixed(2)}" cy="${by.toFixed(2)}" r="${br.toFixed(2)}"/>${mark}</g>`;
  });
  return `<g class="goal-layer" pointer-events="none">${out.join('')}</g>`;
}
