// The real map under the battle and the land around it (shaded relief and land cover from open data, built by
// tools/build_atlas_base.py), and who holds what laid over it as a soft colour layer: the same colours inside the
// hexes (live control) and outside them (each country's side on 10 May 1940), so battle and beyond read as one map.
import detailJson from '../data/europe-detail.json';
import type { GameState } from '../engine/types';
import type { World } from '../engine/world';
import { geo } from './core';
import { SIDE_COLORS } from './europe-map';

// The base images' extents in map km (the battle box is 0..width, 0..height): a coarse outer tier, and a finer
// inner tier over the battle whose edge is feathered into it.
export const ATLAS = { x0: -330, y0: -330, x1: 695, y1: 758 };
const INNER = { x0: -20, y0: -20, x1: 385, y1: 448 };
const BASE = {
  natural: [new URL('../../assets/map/atlas-natural.webp', import.meta.url).href, new URL('../../assets/map/atlas-natural-inner.webp', import.meta.url).href],
  paper: [new URL('../../assets/map/atlas-paper.webp', import.meta.url).href, new URL('../../assets/map/atlas-paper-inner.webp', import.meta.url).href],
};

export type Look = 'a' | 'b' | 'c' | 'd';
// The look Rob picked; ?look=a|b|c|d in the address shows the others for comparison.
export const DEFAULT_LOOK: Look = 'd';
export function atlasLook(): Look {
  const l = new URLSearchParams(location.search).get('look');
  return l === 'a' || l === 'b' || l === 'c' || l === 'd' ? l : DEFAULT_LOOK;
}

const D = detailJson as unknown as { sides: Record<string, string>; borders: string };
const CELL = 2.5; // km per cell of the colour layer
const GW = Math.round((ATLAS.x1 - ATLAS.x0) / CELL), GH = Math.round((ATLAS.y1 - ATLAS.y0) / CELL);
let paths: Record<string, Path2D> | null = null;

const imageAt = (cls: string, href: string, e: { x0: number; y0: number; x1: number; y1: number }) =>
  `<image class="${cls}" href="${href}" x="${e.x0}" y="${e.y0}" width="${e.x1 - e.x0}" height="${e.y1 - e.y0}" preserveAspectRatio="none" pointer-events="none"/>`;

export function atlasBase(look: Look): string {
  const [outer, inner] = look === 'b' ? BASE.paper : BASE.natural;
  return imageAt('atlas-base', outer, ATLAS) + imageAt('atlas-base inner', inner, INNER);
}

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

let cache: { key: string; url: string } | null = null;

// Each 2.5 km cell's country side (0 sea, 1 German, 2 Allied, 3 neutral or not in this war yet) and the battle hex
// it lies in (-1 outside the hexes). Worked out once per map; a turn only re-reads the hex control.
let base: { key: string; country: Uint8Array; hex: Int32Array } | null = null;

function baseGrid(world: World) {
  const key = `${world.cols}x${world.rows}`;
  if (base?.key === key) return base;
  const cv = document.createElement('canvas');
  cv.width = GW; cv.height = GH;
  const ctx = cv.getContext('2d', { willReadFrequently: true })!;
  ctx.setTransform(1 / CELL, 0, 0, 1 / CELL, -ATLAS.x0 / CELL, -ATLAS.y0 / CELL);
  paths ??= Object.fromEntries(Object.entries(D.sides).map(([k, d]) => [k, new Path2D(d)]));
  const paint: Record<string, string> = { axis: '#ff0000', occ: '#ff0000', allies: '#0000ff' };
  for (const [k, p] of Object.entries(paths)) { ctx.fillStyle = paint[k] ?? '#00ff00'; ctx.fill(p); }
  const px = ctx.getImageData(0, 0, GW, GH).data;
  const country = new Uint8Array(GW * GH), hex = new Int32Array(GW * GH).fill(-1);
  const g = geo(world), R = g.R, W = R * Math.sqrt(3), [ox, oy] = g.center([0, 0]);
  for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) {
    const n = j * GW + i, k = n * 4;
    if (px[k + 3] >= 100) country[n] = px[k] >= px[k + 1] && px[k] >= px[k + 2] ? 1 : px[k + 2] >= px[k + 1] ? 2 : 3;
    // The battle hex under the cell's middle (pointy-top, odd rows shifted right).
    const x = ATLAS.x0 + (i + 0.5) * CELL - ox, y = ATLAS.y0 + (j + 0.5) * CELL - oy;
    let q = (x / W) - y / (3 * R), r = (2 * y) / (3 * R), s3 = -q - r;
    let rq = Math.round(q), rr = Math.round(r); const rs = Math.round(s3);
    const dq = Math.abs(rq - q), dr = Math.abs(rr - r), ds = Math.abs(rs - s3);
    if (dq > dr && dq > ds) rq = -rr - rs; else if (dr > ds) rr = -rq - rs;
    const c = rq + (rr - (rr & 1)) / 2;
    if (c >= 0 && rr >= 0 && c < world.cols && rr < world.rows) hex[n] = rr * world.cols + c;
  }
  return (base = { key, country, hex });
}

// Who holds each cell now: the live hex control inside the battle, each country's side outside it.
function sideGrid(world: World, game: GameState): Uint8Array {
  const b = baseGrid(world), out = b.country.slice(), ctl = game.control ?? '';
  for (let n = 0; n < out.length; n++) {
    const h = b.hex[n];
    if (h < 0) continue;
    const ch = ctl[h];
    if (ch === 'g') out[n] = 1; else if (ch === 'a') out[n] = 2;
  }
  return out;
}

// Cells from the nearest border between two sides (fronts and land borders, not coasts), chamfer distance.
function borderDistance(side: Uint8Array): Float32Array {
  const d = new Float32Array(GW * GH).fill(1e6);
  for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
    const i = y * GW + x, s = side[i];
    if (!s) continue;
    const nb = [x > 0 ? side[i - 1] : 0, x < GW - 1 ? side[i + 1] : 0, y > 0 ? side[i - GW] : 0, y < GH - 1 ? side[i + GW] : 0];
    if (nb.some((n) => n && n !== s)) d[i] = 0;
  }
  const A = 1, B = Math.SQRT2;
  for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
    const i = y * GW + x;
    if (x > 0) d[i] = Math.min(d[i], d[i - 1] + A);
    if (y > 0) { d[i] = Math.min(d[i], d[i - GW] + A); if (x > 0) d[i] = Math.min(d[i], d[i - GW - 1] + B); if (x < GW - 1) d[i] = Math.min(d[i], d[i - GW + 1] + B); }
  }
  for (let y = GH - 1; y >= 0; y--) for (let x = GW - 1; x >= 0; x--) {
    const i = y * GW + x;
    if (x < GW - 1) d[i] = Math.min(d[i], d[i + 1] + A);
    if (y < GH - 1) { d[i] = Math.min(d[i], d[i + GW] + A); if (x < GW - 1) d[i] = Math.min(d[i], d[i + GW + 1] + B); if (x > 0) d[i] = Math.min(d[i], d[i + GW - 1] + B); }
  }
  return d;
}

// Box blur of premultiplied RGBA, radius r cells, separable, repeated for a near-Gaussian.
function blur(buf: Float32Array, r: number, passes: number) {
  const tmp = new Float32Array(buf.length);
  const n = 2 * r + 1;
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < GH; y++) for (let ch = 0; ch < 4; ch++) {
      let acc = 0;
      for (let x = -r; x <= r; x++) acc += buf[(y * GW + Math.min(GW - 1, Math.max(0, x))) * 4 + ch];
      for (let x = 0; x < GW; x++) {
        tmp[(y * GW + x) * 4 + ch] = acc / n;
        acc += buf[(y * GW + Math.min(GW - 1, x + r + 1)) * 4 + ch] - buf[(y * GW + Math.max(0, x - r)) * 4 + ch];
      }
    }
    for (let x = 0; x < GW; x++) for (let ch = 0; ch < 4; ch++) {
      let acc = 0;
      for (let y = -r; y <= r; y++) acc += tmp[(Math.min(GH - 1, Math.max(0, y)) * GW + x) * 4 + ch];
      for (let y = 0; y < GH; y++) {
        buf[(y * GW + x) * 4 + ch] = acc / n;
        acc += tmp[(Math.min(GH - 1, y + r + 1) * GW + x) * 4 + ch] - tmp[(Math.max(0, y - r) * GW + x) * 4 + ch];
      }
    }
  }
}

// Side colours per look (German, Allied). A takes the hue only, so it can be strong; B multiplies onto paper.
const INK: Record<Look, [string, string]> = { a: ['#6b6e75', '#4470b8'], b: ['#85827c', '#3f78d0'], c: [SIDE_COLORS.axis.fill[0], SIDE_COLORS.allies.fill[0]], d: ['#6b6e75', '#4470b8'] };

const STYLE: Record<Look, { alpha: (dKm: number) => number; blur: number }> = {
  // A: each side's colour soaks into the real map (hue only, the relief stays); the front is a soft blend.
  a: { alpha: () => 0.45, blur: 2 },
  // B: watercolour on a paper map: the colour pools darker along fronts and borders.
  b: { alpha: (d) => 0.36 + 0.24 * Math.exp(-d / 5), blur: 1 },
  // C: the colour glows from the fronts and borders and fades inland, so the real map shows through.
  c: { alpha: (d) => 0.09 + 0.5 * Math.exp(-d / 9), blur: 1 },
  // D, between A and C: a lighter version of A's colour everywhere, deepening towards the front.
  d: { alpha: (d) => 0.24 + 0.36 * Math.exp(-d / 10), blur: 2 },
};

export function atlasControl(world: World, game: GameState, look: Look): string {
  const key = `${look}|${world.scenario.id ?? ''}|${game.control ?? ''}`;
  if (cache?.key !== key) {
    const side = sideGrid(world, game);
    const dist = look === 'a' ? null : borderDistance(side);
    const st = STYLE[look];
    const cols: Record<number, number[]> = { 1: rgb(INK[look][0]), 2: rgb(INK[look][1]) };
    const buf = new Float32Array(GW * GH * 4);
    for (let i = 0; i < side.length; i++) {
      const s = side[i];
      if (s !== 1 && s !== 2) continue;
      const a = st.alpha(dist ? dist[i] * CELL : 0), c = cols[s];
      buf[i * 4] = c[0] * a; buf[i * 4 + 1] = c[1] * a; buf[i * 4 + 2] = c[2] * a; buf[i * 4 + 3] = a;
    }
    blur(buf, st.blur, 2);
    const cv = document.createElement('canvas');
    cv.width = GW; cv.height = GH;
    const ctx = cv.getContext('2d')!;
    const img = ctx.createImageData(GW, GH);
    for (let i = 0; i < GW * GH; i++) {
      const a = buf[i * 4 + 3];
      if (a <= 0.002) continue;
      img.data[i * 4] = buf[i * 4] / a; img.data[i * 4 + 1] = buf[i * 4 + 1] / a; img.data[i * 4 + 2] = buf[i * 4 + 2] / a; img.data[i * 4 + 3] = Math.round(a * 255);
    }
    ctx.putImageData(img, 0, 0);
    cache = { key, url: cv.toDataURL('image/png') };
  }
  const img = (cls: string) => `<image class="atlas-ctl ${cls}" href="${cache!.url}" x="${ATLAS.x0}" y="${ATLAS.y0}" width="${ATLAS.x1 - ATLAS.x0}" height="${ATLAS.y1 - ATLAS.y0}" preserveAspectRatio="none" pointer-events="none"/>`;
  return look === 'a' || look === 'd' ? img(`${look}-depth`) + img(look) : img(look);
}

export const atlasBorders = () => `<path class="atlas-border" d="${D.borders}"/>`;
