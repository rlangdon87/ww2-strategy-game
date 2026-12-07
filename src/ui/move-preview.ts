// Move preview (round 11.12). With one of your units selected in Move or Exploit, pointing at a hex it can reach
// shows what the move would do before you make it:
// - its supply line from there: green back to where supply comes from, or orange to where it breaks (✕),
// - the enemy units you can see that could reach it there next turn: red arrows (red = the enemy's reach),
// - enemy units the move would cut off, and your own units it would leave cut off: an orange ring (orange = cut off),
// - your own units it leaves alone with the enemy able to reach them: the red "in danger" ring.
// The engine does the work on a copy of the game (moveUnit is a pure state change; the engine thread keeps it so),
// then the supply traces run on the copy and are compared with the live game. Drawn into the hover layer only.
import { cloneState, moveUnit, reachableHexes } from '../engine/game';
import { type Hex, distance, hexKey } from '../engine/hex';
import { cutOffReason, supplyPath, suppliedHexes } from '../engine/supply';
import type { GameState, Side, Unit } from '../engine/types';
import { type World, enemyOf, liveUnits, unitAt } from '../engine/world';
import { type UI, geo, hexPoints, supplied0, viewer, visibleIds } from './core';
import { exposureOf, threatsTo } from './clarity';
import { leaveRisk } from './supply-ui';
import { shortName } from './units';

export interface MovePreview {
  unitId: string;
  to: Hex;
  supplied: boolean; // the unit would be in supply there
  path: Hex[]; // its supply line from there (to the source, or to where it breaks)
  block?: Hex; // where the line breaks, when cut off
  threats: string[]; // enemy units you can see that could attack it there next turn
  cutsEnemy: string[]; // enemy units (that you can see) the move would cut off
  cutsOwn: string[]; // your other units the move would leave cut off
  exposes: string[]; // your units next to where it stood, left alone with the enemy able to reach them
}

const isHqU = (world: World, u?: Unit) => !!u && !!world.rules.unitTypes[u.type]?.hq;
let foeMemo: { key: string; set: Set<string> } | null = null;
const memo = new Map<string, MovePreview | null>(); // this position's previews, by unit and hex
let memoState = '';
const stateKey = (game: GameState) => `${game.turn}|${game.side}|${game.phase}|${game.units.map((u) => (u.onMap ? `${u.hex.join(',')}:${u.steps}:${u.movesLeft}` : '')).join(';')}`;

// Whether pointing at this hex should preview a move of the selected unit.
export function canPreview(world: World, game: GameState, u: Unit | undefined, hex: Hex): boolean {
  if (!u || u.side !== game.side || u.movesLeft <= 0 || isHqU(world, u)) return false;
  if (game.phase !== 'move' && game.phase !== 'exploit') return false;
  if (unitAt(game, hex)) return false;
  return reachableHexes(world, game, u).has(hexKey(hex));
}

const memoKey = (game: GameState, unitId: string, to: Hex, seen: Set<string>) => {
  const sk = `${stateKey(game)}|${[...seen].sort().join()}`;
  if (sk !== memoState) { memo.clear(); memoState = sk; }
  return `${unitId}@${hexKey(to)}`;
};

// A supply trace takes up to ~25 ms on the big map, and a preview needs two or three. So the enemy's trace is
// skipped when no enemy unit you can see is near enough to be cut, and previewFor waits until the pointer rests.
export function previewMove(world: World, game: GameState, unitId: string, to: Hex, seen: Set<string>): MovePreview | null {
  const key = memoKey(game, unitId, to, seen);
  if (memo.has(key)) return memo.get(key)!;
  const u = game.units.find((x) => x.id === unitId && x.onMap);
  let res: MovePreview | null = null;
  if (u && canPreview(world, game, u, to)) {
    const me: Side = u.side, foe = enemyOf(me);
    const fk = `${stateKey(game)}|${foe}`;
    if (foeMemo?.key !== fk) foeMemo = { key: fk, set: suppliedHexes(world, game, foe) };
    const foeBefore = foeMemo.set;
    const ownBefore = supplied0(world, game, me);
    const st = cloneState(game);
    if (moveUnit(world, st, unitId, to)) {
      const moved = st.units.find((x) => x.id === unitId)!;
      // One trace for its own line: a line of one hex means no supply, unless that hex is itself a source.
      const line = supplyPath(world, st, me, to);
      const supplied = line.length > 1 || ownBefore.has(hexKey(to));
      const route = supplied ? { path: line, block: undefined as Hex | undefined } : cutOffReason(world, st, me, to);
      // Your other units: only those that lose supply when it leaves (supply-ui's leaveRisk, worked out once per
      // selection) can be cut, so the full trace runs only when there are some.
      const risk = leaveRisk(world, game, u);
      const ownAfter = risk.atRisk.length ? suppliedHexes(world, st, me) : ownBefore;
      const foesNear = liveUnits(st, foe).filter((e) => seen.has(e.id) && foeBefore.has(hexKey(e.hex)) && distance(e.hex, to) <= 4);
      const foeAfter = foesNear.length ? suppliedHexes(world, st, foe) : foeBefore;
      const cutsEnemy = liveUnits(st, foe).filter((e) => seen.has(e.id) && foeBefore.has(hexKey(e.hex)) && !foeAfter.has(hexKey(e.hex))).map((e) => e.id);
      const cutsOwn = liveUnits(st, me).filter((f) => f.id !== unitId && ownBefore.has(hexKey(f.hex)) && !ownAfter.has(hexKey(f.hex))).map((f) => f.id);
      const threats = threatsTo(world, st, to, me, seen).map((e) => e.id);
      // Neighbours of the hex it leaves: alone now, and the enemy can reach them?
      const exposes = liveUnits(st, me).filter((f) => f.id !== unitId && distance(f.hex, u.hex) === 1 && !isHqU(world, f)
        && !exposureOf(world, game, game.units.find((x) => x.id === f.id)!, seen) && !!exposureOf(world, st, f, seen)).map((f) => f.id);
      res = { unitId, to: [...moved.hex] as Hex, supplied, path: route.path, block: route.block, threats, cutsEnemy, cutsOwn, exposes };
    }
  }
  memo.set(key, res);
  return res;
}

// The focus key for the hover layer (focus.ts): 'mvp:<unit>@c,r'.
export const previewKey = (u: Unit, hex: Hex) => `mvp:${u.id}@${hex[0]},${hex[1]}`;

// For the hover layer: the preview if it is worked out already; otherwise it is worked out once the pointer has
// rested on the hex for a moment, and redraw() runs if the pointer is still there.
let pending: ReturnType<typeof setTimeout> | null = null;
export function previewFor(ui: UI, rest: string, redraw?: () => void): MovePreview | null {
  const world = ui.world, game = ui.game;
  if (!world || !game || game.side !== viewer(game)) return null;
  const [id, at] = rest.split('@');
  if (!id || !at) return null;
  const to = at.split(',').map(Number) as Hex, seen = visibleIds(ui);
  const key = memoKey(game, id, to, seen);
  if (memo.has(key) || !redraw) return previewMove(world, game, id, to, seen);
  if (pending) clearTimeout(pending);
  const want = `mvp:${rest}`;
  pending = setTimeout(() => {
    pending = null;
    if (ui.hlHover !== want || ui.game !== game) return;
    previewMove(world, game, id, to, seen);
    redraw();
  }, 70);
  return null;
}

// What the move does, in a few words (round 13 UX: the warning sat in the unit plate, 500 px from the pointer).
// Worst first; 'ok' when there is nothing to warn about.
export function previewWords(game: GameState, p: MovePreview): { level: 'ok' | 'warn' | 'bad'; text: string } {
  const nm = (id: string) => shortName(game.units.find((x) => x.id === id)?.name ?? '');
  const names = (ids: string[]) => (ids.length > 1 ? `${nm(ids[0])} +${ids.length - 1}` : nm(ids[0]));
  const bits: string[] = [];
  if (!p.supplied) bits.push('out of supply');
  if (p.threats.length) bits.push(`${p.threats.length} can hit it`);
  if (p.cutsOwn.length) bits.push(`cuts ${names(p.cutsOwn)} off`);
  if (p.exposes.length) bits.push(`leaves ${names(p.exposes)} alone`);
  const good = p.cutsEnemy.length ? `cuts off ${names(p.cutsEnemy)}` : '';
  if (!bits.length) return { level: 'ok', text: good ? `✓ ${good}` : '✓ safe, in supply' };
  return { level: !p.supplied || p.cutsOwn.length ? 'bad' : 'warn', text: `⚠ ${[...bits, good].filter(Boolean).join(' · ')}` };
}

// The words as a tag beside the hex being pointed at: to its right, or to its left near the map's right edge.
function previewTag(ui: UI, p: MovePreview, tx: number, ty: number): string {
  const world = ui.world!, game = ui.game!;
  const g = geo(world);
  const { level, text } = previewWords(game, p);
  const fs = Math.max(g.R * 0.36, 12 / ui.zoom), h = fs * 1.7, w = text.length * fs * 0.56 + fs * 1.2;
  const right = tx + g.R + w < g.width;
  const x0 = right ? tx + g.R * 0.95 : tx - g.R * 0.95 - w, y0 = ty - h / 2;
  return `<g class="mv-tag ${level}"><rect x="${x0.toFixed(2)}" y="${y0.toFixed(2)}" width="${w.toFixed(2)}" height="${h.toFixed(2)}" rx="${(h / 2).toFixed(2)}"/><text x="${(x0 + w / 2).toFixed(2)}" y="${(y0 + h * 0.68).toFixed(2)}" style="font-size:${fs.toFixed(2)}px">${text.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</text></g>`;
}

export function previewSvg(ui: UI, p: MovePreview): string {
  const world = ui.world!, game = ui.game!;
  const g = geo(world);
  const R = g.R;
  const at = (h: Hex) => g.center(h);
  const hexOf = (id: string) => game.units.find((x) => x.id === id)?.hex;
  const o: string[] = [];
  const [tx, ty] = at(p.to);
  o.push(`<polygon class="mv-dest" points="${hexPoints(tx, ty, R * 0.9)}"/>`);
  // Its supply line from the new hex.
  if (p.path.length > 1) {
    const pts = p.path.map((h) => at(h).map((v) => v.toFixed(1)).join(',')).join(' ');
    o.push(`<polyline class="supline ${p.supplied ? 'ok' : 'cut'} pv" points="${pts}"/>`);
    if (p.supplied) { const [ex, ey] = at(p.path[p.path.length - 1]); o.push(`<circle class="supsrc" cx="${ex}" cy="${ey}" r="1.6"/>`); }
  }
  if (p.block) { const [bx, by] = at(p.block); o.push(`<text class="supblock" x="${bx}" y="${by + 1.6}">✕</text>`); }
  // The enemy's reach: arrows from each enemy unit that could attack it there next turn.
  for (const id of p.threats) {
    const h = hexOf(id);
    if (!h) continue;
    const [x1, y1] = at(h);
    const L = Math.hypot(tx - x1, ty - y1) || 1;
    o.push(`<line class="threat" x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${(tx - ((tx - x1) / L) * R * 0.7).toFixed(1)}" y2="${(ty - ((ty - y1) / L) * R * 0.7).toFixed(1)}" marker-end="url(#mv-threat-head)"/>`);
  }
  // Cut off by this move: the enemy units it cuts, and your own it leaves without supply.
  const cutRing = (id: string, word: string) => {
    const h = hexOf(id);
    if (!h) return;
    const [x, y] = at(h);
    o.push(`<g class="mv-cut"><circle cx="${x}" cy="${y}" r="${(R * 0.95).toFixed(2)}"/><text x="${x}" y="${(y + R * 1.35).toFixed(2)}">${word}</text></g>`);
  };
  for (const id of p.cutsEnemy) cutRing(id, 'cut off');
  for (const id of p.cutsOwn) cutRing(id, 'loses supply');
  for (const id of p.exposes) {
    const h = hexOf(id);
    if (!h) continue;
    const [x, y] = at(h);
    o.push(`<g class="danger-ring"><circle cx="${x}" cy="${y}" r="${(R * 0.95).toFixed(2)}"/><text x="${x}" y="${(y + R * 1.35).toFixed(2)}">in danger</text></g>`);
  }
  o.push(previewTag(ui, p, tx, ty));
  return `<defs><marker id="mv-threat-head" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="4" markerHeight="4" orient="auto"><path d="M0 0L10 5L0 10z" fill="#c62828"/></marker></defs><g class="mv-preview">${o.join('')}</g>`;
}
