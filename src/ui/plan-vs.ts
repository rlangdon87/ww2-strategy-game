// Plan vs reality (round 11.13). Your arrow orders are noted as the turn's moves begin (and when you give one mid-turn):
// where each unit stood and where the arrow points. For the rest of your turn (Attack and Exploit) the map shows the
// plan as a dashed, hollow purple line to a hollow ring (dashed = not yet, in the map language) beside what really
// happened: a solid purple trail from where each unit started to where it is now, and at the target one word:
// "there", "N to go" or "stalled". It replaces the live arrow for those phases, so the two never overlap.
import { type Hex, distance, hexKey } from '../engine/hex';
import type { Intent, Side } from '../engine/types';
import { type UI, geo, viewer } from './core';

export interface PlannedArrow { id: string; target: Hex; intent: Intent; starts: Record<string, Hex> }
export interface PlanVs { turn: number; side: Side; arrows: PlannedArrow[] }

// Notes every arrow of the side to move not noted yet this turn, with where its units stand now.
export function notePlans(ui: UI): void {
  const game = ui.game;
  if (!game || game.side !== viewer(game)) return;
  if (!ui.planVs || ui.planVs.turn !== game.turn || ui.planVs.side !== game.side) ui.planVs = { turn: game.turn, side: game.side, arrows: [] };
  for (const a of game.arrows ?? []) {
    if (a.side !== game.side || ui.planVs.arrows.some((p) => p.id === a.id)) continue;
    const starts: Record<string, Hex> = {};
    for (const id of a.unitIds) { const u = game.units.find((x) => x.id === id && x.onMap); if (u) starts[id] = [u.hex[0], u.hex[1]]; }
    if (Object.keys(starts).length) ui.planVs.arrows.push({ id: a.id, target: [a.target[0], a.target[1]], intent: a.intent, starts });
  }
}

export function forgetPlan(ui: UI, id: string): void {
  if (ui.planVs) ui.planVs.arrows = ui.planVs.arrows.filter((p) => p.id !== id);
}

// Shown in your Attack and Exploit phases, for the turn the plans were noted.
export function planVsOn(ui: UI): boolean {
  const game = ui.game;
  return !!game && !!ui.planVs && !game.gameOver && ui.planVs.turn === game.turn && ui.planVs.side === game.side
    && game.side === viewer(game) && (game.phase === 'combat' || game.phase === 'exploit') && !ui.replay && !ui.film;
}

export interface PlanOutcome { plan: PlannedArrow; moved: { id: string; from: Hex; to: Hex }[]; left: number; status: 'there' | 'short' | 'stalled' }

// What became of each noted arrow: its units' trails, and how far is left.
export function planOutcomes(ui: UI): PlanOutcome[] {
  const game = ui.game!;
  const out: PlanOutcome[] = [];
  for (const p of ui.planVs?.arrows ?? []) {
    const now = Object.keys(p.starts).map((id) => game.units.find((u) => u.id === id && u.onMap && u.steps > 0)).filter((u): u is NonNullable<typeof u> => !!u);
    const live = game.arrows?.some((a) => a.id === p.id);
    const left = now.length ? Math.min(...now.map((u) => distance(u.hex, p.target))) : 99;
    const startLeft = Math.min(...Object.values(p.starts).map((h) => distance(h, p.target)));
    // An arrow that is gone and not near its target was cancelled: nothing to compare.
    if (!live && left > 1) continue;
    const moved = now.filter((u) => hexKey(u.hex) !== hexKey(p.starts[u.id])).map((u) => ({ id: u.id, from: p.starts[u.id], to: [u.hex[0], u.hex[1]] as Hex }));
    const status = !live || left === 0 ? 'there' : left < startLeft ? 'short' : 'stalled';
    out.push({ plan: p, moved, left, status });
  }
  return out;
}

export function renderPlanVs(ui: UI): string {
  if (!planVsOn(ui)) return '';
  const world = ui.world!;
  const g = geo(world);
  const R = g.R;
  const o: string[] = [];
  for (const r of planOutcomes(ui)) {
    const starts = Object.values(r.plan.starts).map((h) => g.center(h));
    const x1 = starts.reduce((t, p) => t + p[0], 0) / starts.length, y1 = starts.reduce((t, p) => t + p[1], 0) / starts.length;
    const [x2, y2] = g.center(r.plan.target);
    const L = Math.hypot(x2 - x1, y2 - y1) || 1;
    // The plan: from where they started this turn to the target, dashed and hollow-ended.
    if (L > R) {
      const ex = x2 - ((x2 - x1) / L) * R * 0.6, ey = y2 - ((y2 - y1) / L) * R * 0.6;
      o.push(`<line class="pvr-plan" x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${ex.toFixed(1)}" y2="${ey.toFixed(1)}"/>`);
    }
    o.push(`<circle class="pvr-goal" cx="${x2.toFixed(1)}" cy="${y2.toFixed(1)}" r="${(R * 0.55).toFixed(2)}"/>`);
    // What happened: each unit's trail this turn.
    for (const m of r.moved) {
      const [a, b] = g.center(m.from), [c, d] = g.center(m.to);
      o.push(`<line class="pvr-done" x1="${a.toFixed(1)}" y1="${b.toFixed(1)}" x2="${c.toFixed(1)}" y2="${d.toFixed(1)}"/><circle class="pvr-from" cx="${a.toFixed(1)}" cy="${b.toFixed(1)}" r="${(R * 0.16).toFixed(2)}"/>`);
    }
    const word = r.status === 'there' ? 'there' : r.status === 'stalled' ? 'stalled' : `${r.left} to go`;
    const w = word.length * 1.35 + 2.4;
    o.push(`<g class="pvr-tag ${r.status}"><rect x="${(x2 - w / 2).toFixed(2)}" y="${(y2 - R - 3.2).toFixed(2)}" width="${w.toFixed(2)}" height="3.4" rx="1.7"/><text x="${x2.toFixed(2)}" y="${(y2 - R - 0.8).toFixed(2)}">${word}</text></g>`);
  }
  return o.length ? `<g class="pvr-layer" pointer-events="none">${o.join('')}</g>` : '';
}
