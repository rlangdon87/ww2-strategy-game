// Danger layer (fan feature S1, "enemy intent"): every hex the enemy units you can see could attack next turn,
// hatched red in three strengths by how many of them can reach it. A map button turns it on for the whole map;
// while you move a unit it shows by itself on the unit's gold hexes, so an exposed destination reads before the
// click. Hidden enemies (fog) never count. It reuses the red danger dots' check (threatsTo), so they agree.
import { attackStrength } from '../engine/combat';
import { reachableHexes } from '../engine/game';
import { type Hex, distance, hexKey } from '../engine/hex';
import type { GameState, Side, Unit } from '../engine/types';
import { type World, enemyOf, liveUnits, terrainAt } from '../engine/world';
import { type UI, geo, hexPoints, viewer, visibleIds } from './core';
import { threatsTo } from './clarity';

export interface Danger { n: number; att: number }

const toHex = (k: string) => k.split(',').map(Number) as Hex;
let memo: { key: string; map: Map<string, Danger> } | null = null;

// Hexes the seen enemy can attack next turn: count of units and their summed attack.
export function dangerMap(world: World, game: GameState, side: Side, seen: Set<string>): Map<string, Danger> {
  const key = `${game.turn}|${game.phase}|${game.side}|${side}|${game.bridgesBuilt.join()}|${game.bridgesBlown.join()}|${[...seen].join()}|${game.units.map((u) => (u.onMap ? `${u.id}@${u.hex}:${u.steps}` : '')).join(';')}`;
  if (memo?.key === key) return memo.map;
  const foes = liveUnits(game, enemyOf(side)).filter((e) => {
    const t = world.rules.unitTypes[e.type];
    return e.onMap && seen.has(e.id) && !t.hq && t.attackPerStep > 0 && !e.garrison;
  });
  const map = new Map<string, Danger>();
  if (foes.length) {
    // Only hexes within reach of some seen enemy: (its movement + 1) of it.
    for (let r = 0; r < world.rows; r++) for (let c = 0; c < world.cols; c++) {
      const h: Hex = [c, r];
      if (terrainAt(world, h).impassable) continue;
      if (!foes.some((e) => distance(e.hex, h) <= world.rules.unitTypes[e.type].movement + 1)) continue;
      const t = threatsTo(world, game, h, side, seen);
      if (t.length) map.set(hexKey(h), { n: t.length, att: t.reduce((s, e) => s + attackStrength(world, e, game), 0) });
    }
  }
  memo = { key, map };
  return map;
}

// "2 enemy units can attack here next turn (attack 14)".
export function dangerText(d: Danger): string {
  const att = Number.isInteger(d.att) ? `${d.att}` : d.att.toFixed(1);
  return `${d.n} enemy unit${d.n > 1 ? 's' : ''} can attack here next turn (attack ${att})`;
}

// The danger at a hex, if the layer or the selected unit's reach is showing it.
export function dangerAt(ui: UI, h: Hex): Danger | null {
  const world = ui.world, game = ui.game;
  if (!world || !game || game.gameOver || ui.replay || ui.film) return null;
  const me = viewer(game);
  if (game.side !== me) return null;
  const shown = shownKeys(ui);
  if (!shown) return null;
  const k = hexKey(h);
  if (shown !== 'all' && !shown.has(k)) return null;
  return dangerMap(world, game, me, visibleIds(ui)).get(k) ?? null;
}

// Which hexes show: every one with the layer on, else the gold hexes of a selected unit that can still move.
function shownKeys(ui: UI): 'all' | Set<string> | null {
  const game = ui.game!, world = ui.world!;
  if (ui.showDanger) return 'all';
  const sel = ui.selected ? game.units.find((u) => u.id === ui.selected && u.onMap) : undefined;
  if (!sel || sel.side !== viewer(game) || sel.movesLeft <= 0 || (game.phase !== 'move' && game.phase !== 'exploit')) return null;
  if (world.rules.unitTypes[sel.type].hq) return null;
  return new Set(reachableHexes(world, game, sel as Unit).keys());
}

// Red hatch, denser with more enemy units able to reach the hex. The Key draws its swatch with the same pattern.
export const dangerPatternDef = (t: 1 | 2 | 3, id = `dz${t}`): string => `<pattern id="${id}" width="${[6, 4.5, 3.4][t - 1]}" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)"><line x1="0" y1="0" x2="0" y2="6" stroke="rgba(190,40,30,${[0.45, 0.58, 0.7][t - 1]})" stroke-width="${[1.2, 1.4, 1.6][t - 1]}"/></pattern>`;

export function renderDangerLayer(ui: UI): string {
  const world = ui.world, game = ui.game;
  if (!world || !game || game.gameOver || ui.replay || ui.film || ui.reviewing) return '';
  const me = viewer(game);
  if (game.side !== me) return '';
  const shown = shownKeys(ui);
  if (!shown) return '';
  const g = geo(world);
  const map = dangerMap(world, game, me, visibleIds(ui));
  const o: string[] = ['<defs>', ...([1, 2, 3] as const).map((t) => dangerPatternDef(t)), '</defs>'];
  for (const [k, d] of map) {
    if (shown !== 'all' && !shown.has(k)) continue;
    const [x, y] = g.center(toHex(k));
    const tier = Math.min(3, d.n);
    o.push(`<polygon class="dz t${tier}" points="${hexPoints(x, y, g.R * 0.98)}" fill="url(#dz${tier})"/>`);
  }
  return `<g class="danger-layer" pointer-events="none">${o.join('')}</g>`;
}
