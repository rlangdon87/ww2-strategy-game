// The battle plan on the map (round 11.11). While you pick your secret opening plan, the plan is drawn over the map:
// a broad purple arrow for the main push, thinner ones for each corps' own route, darker ones for units the plan
// moves before turn 1, rings on the places of its secret goal and a mark where it digs in. Point at a plan to see it;
// pick it to review it on the map before you start. Purple is "your orders" in the map language
// (designs/visual-language/map-language.md): a plan is the first order you give.
// Everything comes from the plan's own data (setup, aiRoutes, aiLegs, aiTargets, objective, dig effects), so a new
// plan draws itself.
import { type Hex, distance, hexKey } from '../engine/hex';
import { placeHex } from '../engine/plans';
import type { GameState, PlanDef, Side } from '../engine/types';
import type { World } from '../engine/world';
import { type UI, PAD, dateOf, geo, hexPoints, humanSide, isPhone } from './core';
import { mapGlyph } from './glyphs';
import { lastDay } from './verdict';

export type SketchKind = 'axis' | 'route' | 'move';
export interface SketchArrow { from: Hex[]; to: Hex; kind: SketchKind }
export interface Sketch {
  arrows: SketchArrow[];
  goals: { hex: Hex; name: string }[];
  digs: Hex[];
  goal: string; // the secret goal's name ("Reach the sea")
  when: string; // "by 22 May", "at the end"
}

// The words for each mark, shared by the review panel's legend and the Key.
export const SKETCH_WORDS = {
  axis: 'Plan: main push',
  route: "Plan: a corps' route",
  move: 'Plan: moves before turn 1',
  goal: 'Plan: secret goal',
  dig: 'Plan: digs in here',
} as const;

const copy = (h: readonly number[]): Hex => [h[0], h[1]] as Hex;

export function planSketch(world: World, game: GameState, plan: PlanDef, side: Side): Sketch {
  const at = plan.setup?.at ?? {};
  const arrive = plan.setup?.arrive ?? {};
  const unit = (id: string) => game.units.find((u) => u.id === id);
  // Before turn 1 the game already stands as the default plan left it, so read the scenario's own start instead.
  const base = (id: string) => world.scenario.units.find((u) => u.id === id);
  const onAtStart = (id: string) => (arrive[id] ?? base(id)?.arrivesTurn ?? 1) <= 1;
  const baseHex = (id: string): Hex | undefined => { const b = base(id); return b?.hex && onAtStart(id) ? copy(b.hex) : undefined; };
  // Where a unit stands once this plan is in force: the plan's own spot, or the scenario's.
  const startOf = (id: string): Hex | undefined => (at[id] ? copy(at[id]) : baseHex(id));
  const arrows: SketchArrow[] = [];
  const seen = new Set<string>();
  const add = (from: Hex[], to: Hex | undefined, kind: SketchKind) => {
    if (!to || !from.length || from.every((h) => distance(h, to) < 2)) return;
    const k = `${from.map(hexKey).sort().join(';')}>${hexKey(to)}`;
    if (seen.has(k)) return;
    seen.add(k);
    arrows.push({ from, to, kind });
  };

  // 1. Units the plan places somewhere else before turn 1.
  for (const [id, h] of Object.entries(at)) {
    const b = baseHex(id);
    if (b && distance(b, h) >= 2) add([b], copy(h), 'move');
  }

  // 2. Each corps' own route, then its later legs (units heading for the same place from close by share one arrow).
  const routes = plan.aiRoutes ?? {};
  const groups = new Map<string, Hex[][]>();
  for (const [id, place] of Object.entries(routes)) {
    const s = startOf(id);
    if (!s) continue;
    const clusters = groups.get(place) ?? [];
    const near = clusters.find((c) => distance(c[0], s) <= 4);
    if (near) near.push(s); else clusters.push([s]);
    groups.set(place, clusters);
  }
  for (const [place, clusters] of groups) for (const c of clusters) add(c, placeHex(world, place), 'route');
  for (const [id, legs] of Object.entries(plan.aiLegs ?? {})) {
    let prev = routes[id] ? placeHex(world, routes[id]) : startOf(id);
    for (const leg of legs) {
      const h = placeHex(world, leg);
      if (prev && h) add([prev], h, 'route');
      prev = h ?? prev;
    }
  }

  // 3. The main push: where the tanks aim, in order. The first aim (and the goal places listed straight after it)
  // come from the tanks nearest them; each later aim follows on from the one before.
  const type = (id: string) => world.rules.unitTypes[unit(id)?.type ?? ''];
  const mine = game.units.filter((u) => u.side === side && startOf(u.id) && !type(u.id)?.hq && (type(u.id)?.movement ?? 0) > 0);
  const tanks = mine.filter((u) => type(u.id)?.exploits);
  const army = tanks.length ? tanks : mine;
  const armyNear = (h: Hex): Hex[] => {
    const by = army.map((u) => startOf(u.id)!).sort((a, b) => distance(a, h) - distance(b, h));
    if (!by.length) return [];
    const d0 = distance(by[0], h);
    return by.filter((x) => distance(x, h) <= d0 + 3).slice(0, 3);
  };
  const targets = (plan.aiTargets ?? []).filter((n) => placeHex(world, n));
  const routeTo = new Set(Object.values(routes));
  const goals = new Set(plan.objective.hold);
  const lead: string[] = [];
  targets.forEach((t, i) => {
    const h = placeHex(world, t)!;
    const isLead = !routeTo.has(t) && lead.length === i && (i === 0 || goals.has(t));
    if (isLead) lead.push(t);
    if (routeTo.has(t)) return; // its route arrow already shows it
    if (isLead) { add(armyNear(h), h, 'axis'); return; }
    const prev = lead.includes(targets[i - 1])
      ? lead.map((n) => placeHex(world, n)!).sort((a, b) => distance(a, h) - distance(b, h))[0]
      : placeHex(world, targets[i - 1]);
    if (prev) add([prev], h, 'axis');
  });

  // 4. The secret goal's places, and the units the plan digs in.
  const o = plan.objective;
  const goalList = o.hold.map((name) => ({ name, hex: placeHex(world, name) })).filter((x): x is { name: string; hex: Hex } => !!x.hex);
  const digs: Hex[] = [];
  for (const e of plan.effects ?? []) {
    if (e.kind !== 'dig') continue;
    for (const id of e.filter.ids ?? []) { const h = startOf(id); if (h && !digs.some((d) => hexKey(d) === hexKey(h))) digs.push(h); }
  }
  const when = o.atEndOfTurn === 'end' ? 'at the end' : `by ${lastDay(world, o.atEndOfTurn)}`;
  return { arrows, goals: goalList, digs, goal: o.label, when };
}

// Every hex a sketch touches: the map fits these into view.
export function sketchHexes(s: Sketch): Hex[] {
  return [...s.arrows.flatMap((a) => [...a.from, a.to]), ...s.goals.map((g) => g.hex), ...s.digs];
}

export function plansFor(ui: UI): PlanDef[] {
  const world = ui.world, game = ui.game;
  if (!world || !game) return [];
  return world.scenario.plans?.[humanSide(game)] ?? [];
}

export function sketchFor(ui: UI, id: string): Sketch | null {
  const plan = plansFor(ui).find((p) => p.id === id);
  return plan ? planSketch(ui.world!, ui.game!, plan, humanSide(ui.game!)) : null;
}

// Arrow sizes in map units (R = hex radius): width, head length in strokes, gap left before the target's centre.
const SIZE: Record<SketchKind, { w: number; head: number }> = { axis: { w: 0.85, head: 2.1 }, route: { w: 0.42, head: 2.8 }, move: { w: 0.3, head: 3.2 } };

// Arrow heads. The Key draws its swatches with its own copy (prefix 'k-plan').
export function sketchDefs(prefix = 'plan'): string {
  const m = (k: SketchKind, fill: string) => `<marker id="${prefix}-${k}" viewBox="0 0 10 10" refX="3" refY="5" markerWidth="${SIZE[k].head}" markerHeight="${SIZE[k].head}" orient="auto"><path d="M0 0L10 5L0 10z" fill="${fill}"/></marker>`;
  return `<defs>${m('axis', '#7c3aed')}${m('route', '#7c3aed')}${m('move', '#5b21b6')}</defs>`;
}

// A short arrow inside the -7..7 swatch box, as the legend and the Key draw it.
export function sketchSwatch(k: SketchKind, prefix = 'plan'): string {
  const R = 10 / Math.sqrt(3);
  const sw = R * SIZE[k].w * (k === 'axis' ? 0.6 : 1);
  return `${k === 'move' ? '<circle class="plan-from" cx="-5" cy="3.4" r="1.6" style="stroke-width:.6px"/>' : ''}<path class="plan-halo" d="M-6 4 Q-1 1 2 -1.5" style="stroke-width:${(sw + 1.2).toFixed(2)}px"/><path class="plan-arrow ${k}" d="M-6 4 Q-1 1 2 -1.5" style="stroke-width:${sw.toFixed(2)}px" marker-end="url(#${prefix}-${k})"/>`;
}
export const goalSwatch = (): string => `<polygon class="plan-goal" points="${hexPoints(0, 0, 5.2)}" style="stroke-width:.8px"/><g class="plan-flag"><circle cx="3" cy="-3" r="2.2"/>${mapGlyph('flag', 3, -3, 2.8)}</g>`;
export const digSwatch = (): string => `<g class="plan-dig"><circle cx="0" cy="0" r="2.6"/>${mapGlyph('dig', 0, 0, 3.4)}</g>`;

// The sketch as SVG, in map units. Pass the zoom so the goal's tag stays readable at any zoom.
export function sketchSvg(world: World, s: Sketch, zoom: number): string {
  const g = geo(world);
  const R = g.R;
  const o: string[] = [sketchDefs()];
  for (const goal of s.goals) {
    const [x, y] = g.center(goal.hex);
    o.push(`<polygon class="plan-goal" points="${hexPoints(x, y, R * 1.02)}" style="stroke-width:${(R * 0.16).toFixed(2)}px"/>`);
  }
  // Broad arrows first, so the thinner ones read on top of them.
  const order: SketchKind[] = ['axis', 'route', 'move'];
  for (const kind of order) for (const a of s.arrows.filter((x) => x.kind === kind)) {
    const pts = a.from.map((h) => g.center(h));
    const x1 = pts.reduce((t, p) => t + p[0], 0) / pts.length, y1 = pts.reduce((t, p) => t + p[1], 0) / pts.length;
    const [x2, y2] = g.center(a.to);
    const L = Math.hypot(x2 - x1, y2 - y1) || 1;
    const sw = R * SIZE[kind].w;
    // A gentle bend, always to the same side, like a campaign map's arrows.
    const bend = Math.min(L * 0.12, R * 3);
    const cx = (x1 + x2) / 2 + (-(y2 - y1) / L) * bend, cy = (y1 + y2) / 2 + ((x2 - x1) / L) * bend;
    // Stop short so the head's tip lands just off the target's centre (the head reaches 0.7 of its length past the end).
    const back = R * (kind === 'move' ? 0.2 : 0.55) + 0.7 * SIZE[kind].head * sw;
    const dx = x2 - cx, dy = y2 - cy, dl = Math.hypot(dx, dy) || 1;
    const ex = x2 - (dx / dl) * back, ey = y2 - (dy / dl) * back;
    const sx = x1 + ((cx - x1) / (Math.hypot(cx - x1, cy - y1) || 1)) * R * (kind === 'axis' ? 0.6 : 0.35);
    const sy = y1 + ((cy - y1) / (Math.hypot(cx - x1, cy - y1) || 1)) * R * (kind === 'axis' ? 0.6 : 0.35);
    const d = `M${sx.toFixed(1)} ${sy.toFixed(1)} Q${cx.toFixed(1)} ${cy.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`;
    o.push(`<path class="plan-halo" d="${d}" style="stroke-width:${(sw + R * 0.22).toFixed(2)}px"/>`);
    o.push(`<path class="plan-arrow ${kind}" d="${d}" style="stroke-width:${sw.toFixed(2)}px" marker-end="url(#plan-${kind})"/>`);
    if (kind === 'move') for (const [px, py] of pts) o.push(`<circle class="plan-from" cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="${(R * 0.22).toFixed(2)}" style="stroke-width:${(R * 0.1).toFixed(2)}px"/>`);
  }
  for (const h of s.digs) {
    const [x, y] = g.center(h);
    const bx = x - R * 0.62, by = y - R * 0.62;
    o.push(`<g class="plan-dig"><circle cx="${bx.toFixed(2)}" cy="${by.toFixed(2)}" r="${(R * 0.36).toFixed(2)}"/>${mapGlyph('dig', bx, by, R * 0.46)}</g>`);
  }
  for (const goal of s.goals) {
    const [x, y] = g.center(goal.hex);
    const bx = x + R * 0.66, by = y - R * 0.66;
    o.push(`<g class="plan-flag"><circle cx="${bx.toFixed(2)}" cy="${by.toFixed(2)}" r="${(R * 0.4).toFixed(2)}"/>${mapGlyph('flag', bx, by, R * 0.5)}</g>`);
  }
  // One tag above the topmost goal place, reading east from it (goals often sit on the map's west coast): the goal's
  // name and when it is due.
  if (s.goals.length) {
    const cs = s.goals.map((x) => g.center(x.hex));
    const [gx, gy] = cs.reduce((a, b) => (b[1] < a[1] ? b : a));
    const fs = Math.max(3.2, 12.5 / zoom);
    const text = `${s.goal} · ${s.when}`;
    const w = text.length * fs * 0.56 + fs * 1.2;
    const x0 = gx - R * 0.9, ty = gy - R * 1.3 - fs * 0.4;
    o.push(`<g class="plan-tag"><rect x="${x0.toFixed(2)}" y="${(ty - fs * 1.05).toFixed(2)}" width="${w.toFixed(2)}" height="${(fs * 1.5).toFixed(2)}" rx="${(fs * 0.4).toFixed(2)}"/><text x="${(x0 + w / 2).toFixed(2)}" y="${ty.toFixed(2)}" style="font-size:${fs.toFixed(2)}px">${text}</text></g>`);
  }
  return `<g class="plan-sketch" pointer-events="none">${o.join('')}</g>`;
}

// The plan being reviewed, drawn into the map itself (so the Key lists its marks).
export function renderPlanLayer(ui: UI): string {
  if (ui.overlay !== 'plan' || !ui.planLook) return '';
  const s = sketchFor(ui, ui.planLook);
  return s ? `<g class="plan-layer">${sketchSvg(ui.world!, s, ui.zoom)}</g>` : '';
}

// The legend in the review panel: one row per kind of mark this plan draws, with the map's own classes.
export function sketchLegend(s: Sketch): string {
  const rows: [string, string][] = [];
  for (const k of ['axis', 'route', 'move'] as SketchKind[]) if (s.arrows.some((a) => a.kind === k)) rows.push([sketchSwatch(k), SKETCH_WORDS[k]]);
  if (s.goals.length) rows.push([goalSwatch(), SKETCH_WORDS.goal]);
  if (s.digs.length) rows.push([digSwatch(), SKETCH_WORDS.dig]);
  if (!rows.length) return '';
  return `<div class="plan-legend">${rows.map(([sw, label]) => `<span class="pll"><svg viewBox="-7 -7 14 14" width="26" height="26" aria-hidden="true">${sw}</svg>${label.replace(/^Plan: /, '')}</span>`).join('')}</div>`;
}

// Before turn 1 the game behind the plan panel is only a backdrop (Start with this plan builds the real one), and
// newGame has already moved units for the default plans. Put every unit back where the scenario starts it, so the
// arrows start from the units you see; a plan under review moves its own units, so they stand where it puts them.
export function planBackdrop(ui: UI): void {
  if (ui.overlay !== 'plan' || !ui.world || !ui.game || ui.game.turn !== 1) return;
  const look = ui.planLook ? plansFor(ui).find((p) => p.id === ui.planLook) : undefined;
  const at = look?.setup?.at ?? {};
  for (const u of ui.game.units) {
    const b = ui.world.scenario.units.find((x) => x.id === u.id);
    const h = at[u.id] ?? b?.hex;
    if (h) u.hex = copy(h);
  }
}

// Where the map goes while plans are picked. The map itself steps aside for the panel (beside it on a wide screen,
// above it on a narrow one: .planning .mapwrap in the CSS), then zooms so the sketch (every plan's, or the one under
// review) fits. Run before the map is drawn; placePlanView scrolls once it is.
export interface PlanView { zoom: number; cx: number; cy: number }
export const PLAN_PANEL_W = () => Math.min(470, window.innerWidth * 0.42) + 32; // keep in step with the CSS
export const PLAN_SHEET_H = () => window.innerHeight * 0.55;
const narrowScreen = () => isPhone() || window.innerWidth < 900;
export function planView(ui: UI): PlanView | null {
  if (ui.overlay !== 'plan' || !ui.planFit || !ui.world || !ui.game) return null;
  const ids = ui.planFit === 'all' ? plansFor(ui).map((p) => p.id) : [ui.planFit];
  const hexes = ids.flatMap((id) => { const s = sketchFor(ui, id); return s ? sketchHexes(s) : []; });
  if (!hexes.length) return null;
  const g = geo(ui.world);
  const pts = hexes.map((h) => g.center(h));
  const x0 = Math.min(...pts.map((p) => p[0])) - g.R * 4, x1 = Math.max(...pts.map((p) => p[0])) + g.R * 3;
  const y0 = Math.min(...pts.map((p) => p[1])) - g.R * 4.5, y1 = Math.max(...pts.map((p) => p[1])) + g.R * 2.5; // room for the goal's tag
  const narrow = narrowScreen();
  const top = (ui.root.querySelector('.topbar') as HTMLElement | null)?.offsetHeight ?? 52;
  const availW = window.innerWidth - (narrow ? 0 : PLAN_PANEL_W()) - 70; // the zoom buttons on the right
  const availH = window.innerHeight - top - (narrow ? PLAN_SHEET_H() : 0) - 16;
  const zoom = Math.max(1.2, Math.min(4.5, availW / (x1 - x0), availH / (y1 - y0)));
  return { zoom, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
}

export function placePlanView(ui: UI, wrap: HTMLElement, v: PlanView): void {
  wrap.scrollLeft = (v.cx + PAD) * ui.zoom - (wrap.clientWidth - 60) / 2;
  wrap.scrollTop = (v.cy + PAD) * ui.zoom - wrap.clientHeight / 2;
  ui.planFit = null;
}
