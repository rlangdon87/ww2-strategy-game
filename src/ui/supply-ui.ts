// Supply on the map (fan features, batch 1). Three things, all from the engine's own supply trace:
// - the Supply button shows where your supply reaches (green edge; outside it is hatched),
// - while you plan a move: if moving the selected unit away would cut supply to others, those units get a
//   red scissors mark and the hexes that would still cut them get a red dashed edge (red = danger),
// - with Supply on, during your Move: gold scissors on hexes where one of your units would cut supply to
//   enemy units you can see (gold = act now). Hover one to light up the enemy units it would cut.
// The enemy spots take a few dozen supply traces, so they are worked out in small slices after the map is
// drawn and dropped into their own layer, never holding up a click.
import { reachableHexes } from '../engine/game';
import { type Hex, distance, hexKey } from '../engine/hex';
import { suppliedHexes } from '../engine/supply';
import type { GameState, Side, Unit } from '../engine/types';
import { type World, enemyOf, liveUnits, unitAt } from '../engine/world';
import { type UI, geo, hexPoints, supplied0, viewer, visibleIds } from './core';
import { firstUseOn, mapGlyph } from './glyphs';
import { edgeOf } from './hq';

const toHex = (k: string) => k.split(',').map(Number) as Hex;
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const OFF: Hex = [-99, -99];
const isHqU = (world: World, u: Unit) => !!world.rules.unitTypes[u.type]?.hq;
const stateKey = (game: GameState) => `${game.turn}|${game.side}|${game.phase}|${game.units.map((u) => (u.onMap && u.steps > 0 ? `${u.hex.join(',')}:${u.steps}:${u.movesLeft}` : '')).join(';')}`;

// ---------- your own supply while you plan a move ----------
export interface LeaveRisk { atRisk: Unit[]; cutHexes: Set<string>; partial?: boolean }
let leaveMemo: { key: string; res: LeaveRisk } | null = null;

// Who loses supply if this unit moves away, and which of its reachable hexes would still leave them cut.
// Moving onto a hex can only open supply (a friendly unit cancels an enemy zone there), never block it,
// so one trace with the unit lifted off the map answers most of it; the per-hex check runs only when needed.
export function leaveRisk(world: World, game: GameState, u: Unit): LeaveRisk {
  const key = `${stateKey(game)}|${u.id}`;
  if (leaveMemo?.key === key) return leaveMemo.res;
  const res: LeaveRisk = { atRisk: [], cutHexes: new Set() };
  if (!isHqU(world, u) && u.movesLeft > 0 && u.side === game.side) {
    const before = supplied0(world, game, u.side);
    const home = u.hex;
    try {
      const t0 = now();
      u.hex = OFF;
      const after = suppliedHexes(world, game, u.side);
      const traceMs = now() - t0;
      res.atRisk = liveUnits(game, u.side).filter((f) => f.id !== u.id && before.has(hexKey(f.hex)) && !after.has(hexKey(f.hex)));
      u.hex = home;
      const reach = res.atRisk.length ? [...reachableHexes(world, game, u).keys()] : [];
      // On a big map one trace can take 30 ms: then mark only the units at risk (hovering a hex still says).
      if (reach.length * traceMs > 150) res.partial = true;
      else if (reach.length) {
        for (const k of reach) {
          if (k === hexKey(home)) continue;
          u.hex = toHex(k);
          const s = suppliedHexes(world, game, u.side);
          if (res.atRisk.some((f) => !s.has(hexKey(f.hex)))) res.cutHexes.add(k);
        }
      }
    } finally { u.hex = home; }
  }
  leaveMemo = { key, res };
  return res;
}

// ---------- spots where you could cut the enemy's supply ----------
export interface CutSpot { hex: Hex; cut: Unit[]; by: Unit[]; worth: number }
interface SpotJob { key: string; done: boolean; spots: CutSpot[]; queue: { hex: Hex; by: Unit[] }[]; before: Set<string>; foes: Unit[] }
let job: SpotJob | null = null;

const spotKey = (game: GameState, seen: Set<string>) => `${stateKey(game)}|${[...seen].sort().join()}`;

// The candidates: empty hexes your movers can reach this phase, near an enemy unit you can see that has supply.
function startJob(world: World, game: GameState, me: Side, seen: Set<string>, key: string): SpotJob {
  const foeSide = enemyOf(me);
  const before = suppliedHexes(world, game, foeSide);
  const foes = liveUnits(game, foeSide).filter((e) => seen.has(e.id) && before.has(hexKey(e.hex)));
  const reachBy = new Map<string, Unit[]>();
  const movers = liveUnits(game, me).filter((u) => u.movesLeft > 0 && !isHqU(world, u) && world.rules.unitTypes[u.type].movement > 0 && !u.garrison);
  for (const u of movers) {
    for (const k of reachableHexes(world, game, u).keys()) {
      if (k === hexKey(u.hex) || unitAt(game, toHex(k))) continue;
      const list = reachBy.get(k) ?? [];
      list.push(u);
      reachBy.set(k, list);
    }
  }
  const near = (k: string) => Math.min(99, ...foes.map((e) => distance(toHex(k), e.hex)));
  const queue = [...reachBy.entries()].map(([k, by]) => ({ k, by, d: near(k) })).filter((c) => c.d >= 1 && c.d <= 3)
    .sort((a, b) => a.d - b.d).slice(0, 48).map((c) => ({ hex: toHex(c.k), by: c.by }));
  return { key, done: !foes.length || !queue.length, spots: [], queue, before, foes };
}

// Works through a slice of the candidates (about 12 ms), moving the first unit that can get there onto the
// hex and re-running the enemy's supply trace. Returns true when every candidate has been tried.
function runSlice(world: World, game: GameState, j: SpotJob): boolean {
  const t0 = now();
  const foeSide = j.foes[0]?.side;
  while (j.queue.length && now() - t0 < 12) {
    const c = j.queue.shift()!;
    const u = c.by[0];
    const home = u.hex;
    let after: Set<string>;
    try { u.hex = c.hex; after = suppliedHexes(world, game, foeSide); } finally { u.hex = home; }
    const cut = j.foes.filter((e) => !after.has(hexKey(e.hex)));
    if (cut.length) j.spots.push({ hex: c.hex, cut, by: c.by, worth: cut.reduce((s, e) => s + (isHqU(world, e) ? 3 : 1) + e.steps * 0.1, 0) });
  }
  if (!j.queue.length) {
    j.done = true;
    // Best few only: one mark for each set of enemy units cut (the first found is the nearest to them).
    const best: CutSpot[] = [];
    for (const s of j.spots.sort((a, b) => b.worth - a.worth)) {
      if (best.some((b) => s.cut.every((e) => b.cut.includes(e)))) continue;
      best.push(s);
      if (best.length >= 4) break;
    }
    j.spots = best;
  }
  return j.done;
}

// For tests and tools: every spot, worked out at once.
export function cutSpotsNow(world: World, game: GameState, me: Side, seen: Set<string>): CutSpot[] {
  const j = startJob(world, game, me, seen, 'now');
  while (!j.done) runSlice(world, game, j);
  return j.spots;
}

function spotsSvg(ui: UI, spots: CutSpot[]): string {
  const world = ui.world!, g = geo(world);
  const o: string[] = [];
  spots.forEach((s, i) => {
    const [x, y] = g.center(s.hex);
    const ids = s.cut.map((e) => e.id).join(',');
    const names = s.cut.map((e) => e.name).join(', ');
    const tip = `Put a unit here to cut supply to ${names}. Can get there: ${s.by.slice(0, 3).map((u) => u.name).join(', ')}${s.by.length > 3 ? '…' : ''}.`;
    const label = i === 0 && firstUseOn('cut-spot') ? `<text class="cut-fu" x="${x}" y="${(y + g.R * 0.95).toFixed(2)}">cut supply</text>` : '';
    o.push(`<g class="cut-spot" data-hl="cut:${s.hex.join(',')}|${ids}" data-hex="${s.hex.join(',')}"><title>${tip}</title><polygon points="${hexPoints(x, y, g.R * 0.8)}"/><circle cx="${x}" cy="${y}" r="${(g.R * 0.5).toFixed(2)}"/>${mapGlyph('cut', x, y, g.R * 0.62)}${s.cut.length > 1 ? `<text class="cut-n" x="${(x + g.R * 0.42).toFixed(2)}" y="${(y - g.R * 0.3).toFixed(2)}">${s.cut.length}</text>` : ''}${label}</g>`);
  });
  return o.join('');
}

// Draws what is ready now; when the enemy spots are still being worked out, carries on in the background
// and fills #cut-layer when done (if the board hasn't changed meanwhile).
function cutLayer(ui: UI): string {
  const world = ui.world!, game = ui.game!, me = viewer(game);
  if (!ui.showSupply || game.side !== me || (game.phase !== 'move' && game.phase !== 'exploit') || game.gameOver || ui.replay || ui.film) return '<g id="cut-layer"></g>';
  const seen = visibleIds(ui);
  const key = spotKey(game, seen);
  if (job?.key !== key) {
    job = startJob(world, game, me, seen, key);
    if (!job.done) {
      const j = job;
      const step = () => {
        if (job !== j || ui.game !== game) return;
        if (spotKey(game, visibleIds(ui)) !== j.key) return;
        if (!runSlice(world, game, j)) { setTimeout(step, 0); return; }
        const el = typeof document !== 'undefined' ? document.getElementById('cut-layer') : null;
        if (el) el.innerHTML = spotsSvg(ui, j.spots);
      };
      setTimeout(step, 30);
    }
  }
  return `<g id="cut-layer">${job.done ? spotsSvg(ui, job.spots) : ''}</g>`;
}

// ---------- the layer ----------
export function renderSupplyLayer(ui: UI, sel: Unit | undefined): string {
  const world = ui.world, game = ui.game;
  if (!world || !game) return '';
  const g = geo(world), me = viewer(game);
  const o: string[] = [];
  if (ui.showSupply) {
    const mine = supplied0(world, game, me);
    const e = edgeOf(world, mine, [Math.floor(world.cols / 2), Math.floor(world.rows / 2)], 999);
    if (e.d) o.push(`<path class="sup-edge" d="${e.d}"/>`);
  }
  if (sel && sel.side === me && game.side === me && (game.phase === 'move' || game.phase === 'exploit') && sel.movesLeft > 0) {
    const r = leaveRisk(world, game, sel);
    for (const k of r.cutHexes) {
      const [x, y] = g.center(toHex(k));
      o.push(`<polygon class="cuts" points="${hexPoints(x, y, g.R * 0.72)}"/>`);
    }
    for (const f of r.atRisk) {
      const [x, y] = g.center(f.hex);
      o.push(`<g class="cut-risk"><title>${f.name} loses supply if ${sel.name} moves away${r.cutHexes.size ? ' (orange-edged hexes still cut it)' : r.partial ? ' (hover a hex to check a move)' : ''}</title><circle cx="${(x - g.R * 0.55).toFixed(2)}" cy="${(y - g.R * 0.55).toFixed(2)}" r="${(g.R * 0.3).toFixed(2)}"/>${mapGlyph('cut', x - g.R * 0.55, y - g.R * 0.55, g.R * 0.38)}</g>`);
    }
  }
  o.push(cutLayer(ui));
  return `<g class="supply-layer">${o.join('')}</g>`;
}
