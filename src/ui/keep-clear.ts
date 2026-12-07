// Round 11.8 ("nothing covered at 1440x900"): the selected unit, the attack target and the attackers never sit under
// the HUD. The planner opens on the right, so a target on the right half of the screen used to vanish under it; a
// unit near the top went under the aim strip or the reserve pill. When the selection or the target changes, the map
// scrolls once, by the least amount, so they sit in the open part of the screen. Scrolling by hand afterwards is
// never fought: nothing moves again until the selection or target changes.
import type { UI } from './core';

export interface Box { left: number; top: number; right: number; bottom: number }

// HUD pieces, by the edge they hang from. The unit plate and the replay bar sit on the bottom edge.
const EDGES: Record<'top' | 'left' | 'right' | 'bottom', string[]> = {
  top: ['.topbar', '.aimstrip', '.res-pill'],
  left: ['.left-col > *'],
  right: ['.right-col > *', '.zoom', '.key'],
  bottom: ['.actionbar', '.ucard', '.replay-bar'],
};
const GAP = 24;

const shown = (e: Element): boolean => {
  const r = e.getBoundingClientRect();
  if (!r.width || !r.height) return false;
  const cs = getComputedStyle(e);
  return cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) > 0.05;
};
const boxOf = (r: DOMRect | Box): Box => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
const overlap = (a: Box, b: Box): number => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));

export function hudBoxes(root: ParentNode = document): { edge: keyof typeof EDGES; box: Box }[] {
  return (Object.keys(EDGES) as (keyof typeof EDGES)[]).flatMap((edge) => EDGES[edge].flatMap((sel) => Array.from(root.querySelectorAll(sel)).filter(shown).map((e) => ({ edge, box: boxOf(e.getBoundingClientRect()) }))));
}

// Pure: how far to scroll (dx, dy) so every box in `things` clears the HUD, or null when nothing is covered.
// `view` is the map's visible area. The open area runs from the inner edge of each side's HUD to the other side's.
export function clearShift(things: Box[], hud: { edge: keyof typeof EDGES; box: Box }[], view: Box): { dx: number; dy: number } | null {
  if (!things.length || !things.some((t) => hud.some((h) => overlap(t, h.box) > 4))) return null;
  const all: Box = { left: Math.min(...things.map((t) => t.left)), top: Math.min(...things.map((t) => t.top)), right: Math.max(...things.map((t) => t.right)), bottom: Math.max(...things.map((t) => t.bottom)) };
  // A bottom piece (the plate) only counts if it is under the things; side pieces only if they share their rows.
  const rows = (b: Box) => b.bottom > all.top - 200 && b.top < all.bottom + 200;
  const cols = (b: Box) => b.right > all.left - 200 && b.left < all.right + 200;
  const free: Box = {
    left: Math.max(view.left, ...hud.filter((h) => h.edge === 'left' && rows(h.box)).map((h) => h.box.right)) + GAP,
    right: Math.min(view.right, ...hud.filter((h) => h.edge === 'right' && rows(h.box)).map((h) => h.box.left)) - GAP,
    top: Math.max(view.top, ...hud.filter((h) => h.edge === 'top').map((h) => h.box.bottom)) + GAP,
    bottom: Math.min(view.bottom, ...hud.filter((h) => h.edge === 'bottom' && cols(h.box)).map((h) => h.box.top)) - GAP,
  };
  const axis = (lo: number, hi: number, fLo: number, fHi: number) => {
    if (hi - lo > fHi - fLo) return (lo + hi) / 2 - (fLo + fHi) / 2; // too big to fit: centre it
    return lo < fLo ? lo - fLo : hi > fHi ? hi - fHi : 0;
  };
  const dx = axis(all.left, all.right, free.left, free.right), dy = axis(all.top, all.bottom, free.top, free.bottom);
  return dx || dy ? { dx: Math.round(dx), dy: Math.round(dy) } : null;
}

// Pure: how much of a box is out of view or under the HUD (0 to 1, roughly: HUD pieces can overlap each other).
export function hiddenShare(t: Box, hud: { box: Box }[], view: Box): number {
  const area = Math.max(1, (t.right - t.left) * (t.bottom - t.top));
  const inView = overlap(t, view);
  const covered = hud.reduce((s, h) => s + overlap(t, h.box), 0);
  return Math.min(1, (area - inView + covered) / area);
}

let keptFor = '';
export function keepClear(ui: UI): void {
  const game = ui.game;
  if (!game) return;
  const key = `${ui.selected ?? ''}|${ui.target ?? ''}|${game.phase}|${game.turn}`;
  if (key === keptFor) return;
  keptFor = key;
  if ((!ui.selected && !ui.target) || ui.replay || ui.film || ui.overlay) return;
  const wrap = document.querySelector('.mapwrap') as HTMLElement | null;
  if (!wrap) return;
  const ids = [ui.selected, ui.target, ...(ui.target ? [...(ui.attackers ?? [])] : [])].filter((x): x is string => !!x);
  const things = ids.flatMap((id) => {
    const u = game.units.find((x) => x.id === id && x.onMap);
    const el = u && (document.querySelector(`g.unit[data-hex="${u.hex[0]},${u.hex[1]}"] .ua-body`) ?? document.querySelector(`g.unit[data-hex="${u.hex[0]},${u.hex[1]}"]`));
    return el ? [boxOf(el.getBoundingClientRect())] : [];
  });
  const hud = hudBoxes(), view = boxOf(wrap.getBoundingClientRect());
  // Round 13 UX: picking a unit you can see never moves the map (coordinates you had just read went stale). The map
  // only moves for a unit that is a third or more off screen or under the HUD, or to keep an attack in view of the planner.
  if (!ui.target && things.every((t) => hiddenShare(t, hud, view) < 0.35)) return;
  const shift = clearShift(things, hud, view);
  if (!shift) return;
  wrap.scrollLeft += shift.dx;
  wrap.scrollTop += shift.dy;
}
