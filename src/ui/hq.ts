// Headquarters on the map (round 10.5c part 2, design M3). Select an HQ and the map shows where its supply reaches
// now; hover a hex it can move to and a dashed line shows where supply would reach from there, with ticks on the
// places and units it would bring into supply. Red hatching marks where the enemy can strike next turn, and a gold
// flag marks the best spot: in supply, out of enemy reach, about 3 hexes behind the lead tanks.
// Rules (engine): an HQ in supply is a moving depot; each HQ destroyed or cut off costs 1 command point a turn.
import { commandIncome, reachableHexes } from '../engine/game';
import { type Hex, distance, hexKey, neighbors, sameHex } from '../engine/hex';
import { suppliedHexes } from '../engine/supply';
import type { GameState, Side, Unit } from '../engine/types';
import { type World, liveUnits, terrainAt } from '../engine/world';
import { threatsTo } from './clarity';
import { type UI, geo, hexPoints, supplied0, viewer, visibleIds } from './core';
import { firstUseOn, ic, mapGlyph } from './glyphs';

const toHex = (k: string) => k.split(',').map(Number) as Hex;
export const isHq = (world: World, u: Unit | undefined): u is Unit => !!u && !!world.rules.unitTypes[u.type]?.hq;
const stateKey = (game: GameState) => `${game.turn}|${game.side}|${game.phase}|${game.units.map((u) => `${u.hex.join(',')}:${u.steps}:${u.movesLeft}:${u.inSupply ? 1 : 0}`).join(';')}`;

// The outline of a set of hexes, kept to hexes within r of a point, plus the spot nearest that point (for a label).
export function edgeOf(world: World, set: Set<string>, at: Hex, r: number): { d: string; label?: [number, number] } {
  const g = geo(world);
  const [ax, ay] = g.center(at);
  const d: string[] = [];
  let best = Infinity, label: [number, number] | undefined;
  for (const k of set) {
    const h = toHex(k);
    if (distance(h, at) > r) continue;
    const [x, y] = g.center(h);
    for (const n of neighbors(h, world.cols, world.rows)) {
      if (set.has(hexKey(n)) || terrainAt(world, n).impassable) continue;
      const [x2, y2] = g.center(n);
      const mx = (x + x2) / 2, my = (y + y2) / 2, dx = x2 - x, dy = y2 - y, L = Math.hypot(dx, dy);
      const px = (-dy / L) * g.R * 0.5, py = (dx / L) * g.R * 0.5;
      d.push(`M${(mx + px).toFixed(2)} ${(my + py).toFixed(2)}L${(mx - px).toFixed(2)} ${(my - py).toFixed(2)}`);
      const dist = Math.hypot(mx - ax, my - ay);
      if (dist < best) { best = dist; label = [mx, my]; }
    }
  }
  return { d: d.join(''), label };
}

export interface HqMove { to: Hex; set: Set<string>; cutOff: boolean; threatened: boolean; gainedPlaces: Hex[]; gainedUnits: Unit[]; lostUnits: Unit[] }

let moveCache: { key: string; map: Map<string, HqMove> } | null = null;

// What supply would look like with this HQ standing on another hex (the engine's own supply trace, run as if moved).
export function hqIfMoved(world: World, game: GameState, hq: Unit, to: Hex, seen: Set<string>): HqMove {
  const key = `${stateKey(game)}|${hq.id}`;
  if (moveCache?.key !== key) moveCache = { key, map: new Map() };
  const hit = moveCache.map.get(hexKey(to));
  if (hit) return hit;
  const side = hq.side;
  const now = supplied0(world, game, side);
  const from = hq.hex, was = hq.inSupply;
  let set: Set<string>;
  let cutOff = false;
  try {
    hq.hex = [...to] as Hex;
    hq.inSupply = true;
    set = suppliedHexes(world, game, side);
    // An HQ that would itself be out of supply relays nothing.
    if (!set.has(hexKey(to))) { cutOff = true; hq.inSupply = false; set = suppliedHexes(world, game, side); }
  } finally {
    hq.hex = from; hq.inSupply = was;
  }
  const mine = liveUnits(game, side).filter((u) => u.id !== hq.id && u.onMap);
  const r: HqMove = {
    to, set, cutOff,
    threatened: threatsTo(world, game, to, side, seen).length > 0,
    gainedPlaces: world.scenario.places.filter((p) => p.hex && !now.has(hexKey(p.hex)) && set.has(hexKey(p.hex))).map((p) => p.hex!),
    gainedUnits: mine.filter((u) => !now.has(hexKey(u.hex)) && set.has(hexKey(u.hex))),
    lostUnits: mine.filter((u) => now.has(hexKey(u.hex)) && !set.has(hexKey(u.hex))),
  };
  moveCache.map.set(hexKey(to), r);
  return r;
}

export const hqCanMove = (game: GameState, hq: Unit) => game.side === hq.side && game.phase === 'move' && hq.movesLeft > 0 && !hq.moved;

// Hexes the HQ can move to this turn that the enemy could strike next turn.
export function hqHaze(world: World, game: GameState, hq: Unit, seen: Set<string>): Hex[] {
  const hexes = [hq.hex, ...[...reachableHexes(world, game, hq).keys()].map(toHex)];
  return hexes.filter((h) => threatsTo(world, game, h, hq.side, seen).length > 0);
}

let bestCache: { key: string; hex: Hex | null } | null = null;

// The general's pick: in supply, out of next-turn enemy reach, about 3 hexes behind the lead tanks, and keeping the
// most fighting units in supply.
export function hqBest(world: World, game: GameState, hq: Unit, seen: Set<string>): Hex | null {
  const key = `${stateKey(game)}|${hq.id}`;
  if (bestCache?.key === key) return bestCache.hex;
  const side = hq.side;
  const now = supplied0(world, game, side);
  const type = (u: Unit) => world.rules.unitTypes[u.type];
  const fighters = liveUnits(game, side).filter((u) => u.onMap && !type(u).hq && type(u).attackPerStep > 0);
  const tanks = fighters.filter((u) => type(u).exploits);
  const lead = tanks.length ? tanks : fighters;
  const band = (h: Hex) => Math.abs(Math.min(...lead.map((u) => distance(u.hex, h))) - 3);
  const cands = [hq.hex, ...[...reachableHexes(world, game, hq).keys()].map(toHex)]
    .filter((h) => now.has(hexKey(h)) && !threatsTo(world, game, h, side, seen).length)
    .sort((a, b) => band(a) - band(b) || distance(a, hq.hex) - distance(b, hq.hex))
    .slice(0, 8);
  const inSupply = (h: Hex) => { const m = hqIfMoved(world, game, hq, h, seen); return m.cutOff ? -1 : fighters.filter((u) => m.set.has(hexKey(u.hex))).length; };
  let hex: Hex | null = null, score = -Infinity;
  for (const h of cands) {
    const s = inSupply(h) * 10 - band(h) * 3;
    if (s > score) { score = s; hex = h; }
  }
  bestCache = { key, hex };
  return hex;
}

// Drawn with the map while one of your HQs is selected: supply edge now, threat haze, the best spot.
export function renderHqLayer(ui: UI, hq: Unit | undefined): string {
  const world = ui.world!, game = ui.game!;
  if (!isHq(world, hq) || !hq.onMap || hq.side !== viewer(game)) return '';
  const g = geo(world);
  const seen = visibleIds(ui);
  const o: string[] = ['<defs><pattern id="hq-haze" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="5" stroke="rgba(179,38,30,.55)" stroke-width="1.6"/></pattern></defs>'];
  const range = world.rules.supply.rangeHexes;
  const move = hqCanMove(game, hq);
  if (move) for (const h of hqHaze(world, game, hq, seen)) { const [x, y] = g.center(h); o.push(`<polygon class="hq-haze" points="${hexPoints(x, y, g.R)}"/>`); }
  const now = edgeOf(world, supplied0(world, game, hq.side), hq.hex, range);
  if (now.d) o.push(`<path class="hq-edge now" d="${now.d}"/>`);
  if (now.label && firstUseOn('hq-now')) o.push(mapLabel(now.label[0], now.label[1], 'supply now', 'now', g.R));
  const best = move ? hqBest(world, game, hq, seen) : null;
  if (best && !sameHex(best, hq.hex)) {
    const [x, y] = g.center(best);
    o.push(`<g class="hq-best"><polygon points="${hexPoints(x, y, g.R * 0.9)}"/>${mapGlyph('flag', x, y, g.R * 0.9)}<title>Best spot for this HQ: in supply, out of enemy reach, about 3 hexes behind the tanks</title></g>`);
  }
  return `<g class="hq-layer" pointer-events="none">${o.join('')}</g>`;
}

function mapLabel(x: number, y: number, text: string, cls: string, R: number): string {
  const w = text.length * R * 0.3 + R * 0.5;
  return `<g class="hq-label ${cls}"><rect x="${(x - w / 2).toFixed(2)}" y="${(y - R * 0.32).toFixed(2)}" width="${w.toFixed(2)}" height="${(R * 0.64).toFixed(2)}" rx="${(R * 0.32).toFixed(2)}"/><text x="${x.toFixed(2)}" y="${(y + R * 0.17).toFixed(2)}" style="font-size:${(R * 0.44).toFixed(2)}px">${text}</text></g>`;
}

// Hovering a hex the selected HQ can move to: where supply would reach from there (drawn in the highlight layer).
export function hqMoveSvg(ui: UI, hq: Unit, to: Hex): string {
  const world = ui.world!, game = ui.game!;
  const g = geo(world);
  const m = hqIfMoved(world, game, hq, to, visibleIds(ui));
  const o: string[] = [];
  const [tx, ty] = g.center(to);
  o.push(`<polygon class="hq-to" points="${hexPoints(tx, ty, g.R * 0.9)}"/>${mapGlyph('flag', tx, ty, g.R * 0.8, 'hq-to-flag')}`);
  const edge = edgeOf(world, m.set, to, world.rules.supply.rangeHexes);
  if (edge.d) o.push(`<path class="hq-edge moved" d="${edge.d}"/>`);
  if (edge.label && firstUseOn('hq-moved')) o.push(mapLabel(edge.label[0], edge.label[1], 'if moved', 'moved', g.R));
  const tick = (h: Hex, good: boolean) => {
    const [x, y] = g.center(h);
    const cx = x + g.R * 0.55, cy = y - g.R * 0.55;
    return `<g class="hq-tick ${good ? 'good' : 'bad'}"><circle cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" r="${(g.R * 0.34).toFixed(2)}"/>${mapGlyph(good ? 'check' : 'cross', cx, cy, g.R * 0.42)}</g>`;
  };
  for (const h of m.gainedPlaces) o.push(tick(h, true));
  for (const u of m.gainedUnits) if (!m.gainedPlaces.some((p) => sameHex(p, u.hex))) o.push(tick(u.hex, true));
  for (const u of m.lostUnits) o.push(tick(u.hex, false));
  if (m.cutOff || m.threatened) {
    const [x, y] = g.center(to);
    o.push(`<polygon class="hq-haze strong" points="${hexPoints(x, y, g.R)}"/>`);
    const w = g.R * 3.4, by = y + g.R * 1.15;
    o.push(`<g class="hq-warn"><rect x="${(x - w / 2).toFixed(2)}" y="${(by - g.R * 0.36).toFixed(2)}" width="${w.toFixed(2)}" height="${(g.R * 0.72).toFixed(2)}" rx="${(g.R * 0.36).toFixed(2)}"/>${mapGlyph('crackedPip', x - w / 2 + g.R * 0.42, by, g.R * 0.5)}<text x="${(x + g.R * 0.2).toFixed(2)}" y="${(by + g.R * 0.17).toFixed(2)}" style="font-size:${(g.R * 0.42).toFixed(2)}px">${m.cutOff ? 'cut off: −1 point' : 'if here: −1 point'}</text></g>`);
  }
  return o.join('');
}

// The command points a side earns each turn, as pips: one flag pip per headquarters (cracked if it is lost or cut
// off), plain pips for the rest. Hovering a flag pip lights its HQ on the map; selecting the HQ lights its pip.
export function hqPips(ui: UI, side: Side): string {
  const world = ui.world!, game = ui.game!;
  const inc = commandIncome(world, game, side);
  const hqs = game.units.filter((u) => u.side === side && isHq(world, u) && u.arrivesTurn <= game.turn);
  const plain = Math.max(0, inc.base - hqs.length) + Math.max(0, inc.extra);
  const pips: string[] = [];
  for (let k = 0; k < plain; k++) pips.push(ic('pip', 11, 'on'));
  for (const h of hqs.slice(0, inc.base)) {
    const lost = !h.onMap || !h.inSupply;
    const tip = lost ? `${h.name} is ${h.onMap ? 'cut off' : 'lost'}: 1 point less each turn` : `Guarded by ${h.name}: lose or cut it off and this point is gone`;
    pips.push(`<span class="hq-pip${lost ? ' lost' : ''}${ui.selected === h.id ? ' glow' : ''}"${h.onMap ? ` data-hl="units:${h.id}"` : ''} title="${tip}">${ic(lost ? 'crackedPip' : 'hqPip', 13)}</span>`);
  }
  return `<span class="cp-income" title="Each turn: +${inc.points} command points">+${pips.join('')}</span>`;
}
