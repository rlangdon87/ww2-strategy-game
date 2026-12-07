// The map beyond the battle, and the war in Europe.
// Beyond the hexes, real Europe carries on: countries in the Europe view's colours, dimmed as if a lamp lights only the
// battle, with the hexes fading out ring by ring instead of stopping at a hard box (Rob's pick, 7 Dec: "B, with the
// country colours matching"). The globe button opens the whole of Europe in the board-game style (Rob's pick, 6 Dec),
// with the live battle shown as a paper window glowing orange.
import detailJson from '../data/europe-detail.json';
import regionsJson from '../data/europe-regions.json';
import { controlAt } from '../engine/game';
import type { GameState } from '../engine/types';
import type { World } from '../engine/world';
import { EUROPE, dateOf, geo, sideColor } from './core';
import './europe-map.css';

const D = detailJson as {
  landNear: Record<string, string>; fade: { km: number; box: number[] }; lakes: string; borders: string;
  rivers: { name: string; rank: number; d: string }[];
  sides: Record<string, string>;
  cities: { name: string; at: number[]; pop: number; cap: boolean }[];
};
const REG = regionsJson as unknown as {
  nations: { id: string; name: string; side1939: string }[];
  regions: { id: string; name: string; owner: string; industry: number; resource: string; fortress: boolean; centroid: number[]; outline: string }[];
};

// Side colours, shared by the land beyond the battle and the Europe view so the two always agree.
// Each side has a main shade and a lighter one (neighbouring regions of one country alternate on the Europe view).
export const SIDE_COLORS: Record<string, { fill: [string, string]; label: string }> = {
  axis: { fill: ['#5d6168', '#6c7078'], label: 'Germany' },
  allies: { fill: ['#3f6fb5', '#5181c4'], label: 'Allies' },
  occ: { fill: ['#8c96a8', '#9aa4b6'], label: 'Occupied by Germany' },
  italy: { fill: ['#7f8a52', '#8f9a60'], label: 'Italy (neutral for now)' },
  ussr: { fill: ['#b2463d', '#c0564c'], label: 'Soviet Union (neutral for now)' },
  neutral: { fill: ['#d9cfb4', '#e3dac3'], label: 'Neutral' },
};
// Sides on 10 May 1940, by owner on the Europe map. The Low Countries are invaded that morning, so they fight with
// the Allies. tools/build_europe_detail.py uses the same sides for the land beyond the battle.
const SIDE_MAY40: Record<string, string> = {
  germany: 'axis', slovakia: 'axis', uk: 'allies', france: 'allies', belgium: 'allies', netherlands: 'allies', luxembourg: 'allies',
  norway: 'allies', poland: 'occ', denmark: 'occ', italy: 'italy', ussr: 'ussr',
};
const REGION_SIDE: Record<string, string> = { east_poland: 'ussr' };

// How far the drawing reaches past the battle (km), so the land never stops, even under the side panels.
const REACH = 450;
const SEA = '#b9d4df';
const KM_LON = 111.32 * Math.cos((50.5 * Math.PI) / 180);
// Longitude and latitude to the battle map's kilometres (the flat projection of tools/build_map.py).
const toKm = (lon: number, lat: number): [number, number] => [(lon - 1.55) * KM_LON, (52.45 - lat) * 111.2];
const inBox = (x: number, y: number, w: number, h: number, m = 4) => x > -m && x < w + m && y > -m && y < h + m;

// The outer edge of the hex grid as one closed zigzag path, traced once per map.
const outlines = new Map<string, string>();
export function gridOutline(world: World): string {
  const id = `${world.cols}x${world.rows}`;
  const hit = outlines.get(id);
  if (hit) return hit;
  const g = geo(world);
  const corner = (x: number, y: number, i: number): [number, number] => {
    const a = (Math.PI / 180) * (60 * i - 30);
    return [x + g.R * Math.cos(a), y + g.R * Math.sin(a)];
  };
  const k = (p: [number, number]) => `${p[0].toFixed(2)} ${p[1].toFixed(2)}`;
  // An edge shared by two hexes is inside the grid; an edge with one hex is on its rim.
  const uses = new Map<string, number>();
  const edges: [[number, number], [number, number]][] = [];
  for (let r = 0; r < world.rows; r++) for (let c = 0; c < world.cols; c++) {
    const [x, y] = g.center([c, r]);
    for (let i = 0; i < 6; i++) {
      const a = corner(x, y, i), b = corner(x, y, (i + 1) % 6);
      const mid = k([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
      uses.set(mid, (uses.get(mid) ?? 0) + 1);
      edges.push([a, b]);
    }
  }
  const next = new Map<string, string>();
  for (const [a, b] of edges) if (uses.get(k([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2])) === 1) next.set(k(a), k(b));
  const start = next.keys().next().value as string;
  const pts = [start];
  for (let cur = next.get(start); cur && cur !== start && pts.length <= next.size; cur = next.get(cur)) pts.push(cur);
  const d = `M${pts.join('L')}Z`;
  outlines.set(id, d);
  return d;
}

// Hex outlines just outside the grid, fainter ring by ring, so the hexes dissolve instead of stopping dead.
function ghostHexes(world: World, rings: number): string {
  const g = geo(world);
  const out: string[] = [];
  for (let ring = 1; ring <= rings; ring++) {
    let d = '';
    for (let r = -ring; r < world.rows + ring; r++) for (let c = -ring; c < world.cols + ring; c++) {
      const dc = c < 0 ? -c : c >= world.cols ? c - world.cols + 1 : 0;
      const dr = r < 0 ? -r : r >= world.rows ? r - world.rows + 1 : 0;
      if (Math.max(dc, dr) !== ring) continue;
      const x = g.km * (c + 0.5 * (((r % 2) + 2) % 2)) + g.km / 2, y = g.R + 1.5 * g.R * r;
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI / 180) * (60 * i - 30);
        d += `${i ? 'L' : 'M'}${(x + g.R * Math.cos(a)).toFixed(1)} ${(y + g.R * Math.sin(a)).toFixed(1)}`;
      }
      d += 'Z';
    }
    out.push(`<path class="bz-ghost" d="${d}" stroke-opacity="${[0, 0.45, 0.2][ring] ?? 0.1}"/>`);
  }
  return out.join('');
}

// A soft wash outside the battle, going from `from` opacity at its edge to `to` after `ramp` km: four side strips
// with linear gradients, four corners with radial ones, and a flat frame beyond. Smooth, and cheap to draw.
function wash(id: string, color: string, from: number, to: number, ramp: number, w: number, h: number): string {
  const F = ramp, B = REACH + 50;
  const mid = from + (to - from) * 0.3;
  const stops = `<stop offset="0" stop-color="${color}" stop-opacity="${from}"/><stop offset=".4" stop-color="${color}" stop-opacity="${mid.toFixed(3)}"/><stop offset="1" stop-color="${color}" stop-opacity="${to}"/>`;
  const lin = (n: string, x1: number, y1: number, x2: number, y2: number) => `<linearGradient id="${id}-${n}" gradientUnits="userSpaceOnUse" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">${stops}</linearGradient>`;
  const rad = (n: string, cx: number, cy: number) => `<radialGradient id="${id}-${n}" gradientUnits="userSpaceOnUse" cx="${cx}" cy="${cy}" r="${F}">${stops}</radialGradient>`;
  const rect = (n: string, x: number, y: number, ww: number, hh: number) => `<rect x="${x}" y="${y}" width="${ww}" height="${hh}" fill="url(#${id}-${n})"/>`;
  return `<defs>${lin('n', 0, 0, 0, -F)}${lin('s', 0, h, 0, h + F)}${lin('w', 0, 0, -F, 0)}${lin('e', w, 0, w + F, 0)}${rad('a', 0, 0)}${rad('b', w, 0)}${rad('c', 0, h)}${rad('d', w, h)}</defs>
    <g pointer-events="none">${rect('n', 0, -F, w, F)}${rect('s', 0, h, w, F)}${rect('w', -F, 0, F, h)}${rect('e', w, 0, F, h)}${rect('a', -F, -F, F, F)}${rect('b', w, -F, F, F)}${rect('c', -F, h, F, F)}${rect('d', w, h, F, F)}${to > 0 ? `<path fill-rule="evenodd" fill="${color}" fill-opacity="${to}" d="M${-B} ${-B}h${w + 2 * B}v${h + 2 * B}h${-(w + 2 * B)}z M${-F} ${-F}v${h + 2 * F}h${w + 2 * F}v${-(h + 2 * F)}z"/>` : ''}</g>`;
}

// The battle's paper carries on past its edge and gives way to the country colours over a few dozen km, so there is
// no seam. The land near the battle comes in nine pieces (the box, four side strips, four corners), each filled with
// its own paper gradient: the look of a soft mask without the cost of one.
function paperFade(): string {
  const F = D.fade.km, [, , w, h] = D.fade.box;
  const stops = '<stop offset="0" stop-color="#efe8d4"/><stop offset=".45" stop-color="#efe8d4" stop-opacity=".55"/><stop offset="1" stop-color="#efe8d4" stop-opacity="0"/>';
  const lin = (n: string, x1: number, y1: number, x2: number, y2: number) => `<linearGradient id="bz-f${n}" gradientUnits="userSpaceOnUse" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">${stops}</linearGradient>`;
  const rad = (n: string, cx: number, cy: number) => `<radialGradient id="bz-f${n}" gradientUnits="userSpaceOnUse" cx="${cx}" cy="${cy}" r="${F}">${stops}</radialGradient>`;
  const fills: Record<string, string> = { in: '#efe8d4', n: 'url(#bz-fn)', s: 'url(#bz-fs)', w: 'url(#bz-fw)', e: 'url(#bz-fe)', nw: 'url(#bz-fnw)', ne: 'url(#bz-fne)', sw: 'url(#bz-fsw)', se: 'url(#bz-fse)' };
  return `<defs>${lin('n', 0, 0, 0, -F)}${lin('s', 0, h, 0, h + F)}${lin('w', 0, 0, -F, 0)}${lin('e', w, 0, w + F, 0)}${rad('nw', 0, 0)}${rad('ne', w, 0)}${rad('sw', 0, h)}${rad('se', w, h)}</defs>
    <g pointer-events="none">${Object.entries(D.landNear).map(([k, d]) => `<path d="${d}" fill="${fills[k]}"/>`).join('')}</g>`;
}

// Big names near the battle, so the land just past the hexes always says where it is.
const NEAR_LABELS: [string, number, number, number][] = [
  ['GERMANY', 8.4, 50.55, 3], ['FRANCE', 2.6, 48.15, 3], ['ENGLAND', -1.3, 52.25, 2], ['SWITZERLAND', 8.4, 46.6, 2],
  ['North Sea', 2.6, 53.45, 0], ['English Channel', -0.9, 50.25, 0],
];
const CITY_1940: Record<string, string> = { København: 'Copenhagen', Gent: 'Ghent' };

function labels(w: number, h: number, z: number): string {
  const o: string[] = [];
  const placed: [number, number, number][] = [];
  for (const c of D.cities) {
    const [x, y] = c.at;
    if (inBox(x, y, w, h, 2)) continue;
    const name = CITY_1940[c.name] ?? c.name;
    const fs = c.cap ? Math.max(3.6, 12 / z) : c.pop > 1e6 ? Math.max(2.8, 10 / z) : Math.max(2.3, 9 / z);
    const wd = name.length * fs * 0.55;
    // A name that would run under the battle sits beside its dot instead, on the side away from the battle.
    const under = y > -fs && y < h + fs && Math.abs(x - (x < 0 ? 0 : w)) < wd / 2 + 1;
    if (under && x > 0 && x < w) continue;
    const side = under ? (x < 0 ? -1 : 1) : 0;
    const cx = x + side * wd / 2;
    if (placed.some(([px, py, pw]) => Math.abs(py - y) < fs * 2 && Math.abs(px - cx) < (pw + wd) / 2 + 2)) continue;
    placed.push([cx, y, wd]);
    const tx = side ? x + side * fs * 0.6 : x, ty = side ? y + fs * 0.35 : y + fs * 1.25;
    o.push(`<circle class="bz-dot" cx="${x}" cy="${y}" r="${(fs * (c.cap ? 0.32 : 0.26)).toFixed(2)}"/><text class="bz-city${c.cap ? ' cap' : ''}" style="font-size:${fs.toFixed(2)}px;stroke-width:${(fs * 0.3).toFixed(2)}px${side ? `;text-anchor:${side < 0 ? 'end' : 'start'}` : ''}" x="${tx.toFixed(1)}" y="${ty.toFixed(1)}">${name}</text>`);
  }
  const near = NEAR_LABELS.map(([name, lon, lat, size]) => ({ name, at: toKm(lon, lat), size }));
  const far = EUROPE.labels.filter((l) => l.size >= 2 && !near.some((n) => n.name.toUpperCase() === l.name.toUpperCase()) && Math.hypot(l.at[0] - w / 2, l.at[1] - h / 2) > 450);
  for (const l of [...near, ...far]) {
    if (inBox(l.at[0], l.at[1], w, h, 10)) continue;
    const fs = l.size === 0 ? Math.max(5, 13 / z) : Math.max(l.size >= 3 ? 9 : 6.5, (l.size >= 3 ? 22 : 16) / z);
    o.push(`<text class="bz-name${l.size === 0 ? ' sea' : ''}" style="font-size:${fs.toFixed(1)}px" x="${l.at[0].toFixed(0)}" y="${l.at[1].toFixed(0)}">${l.name}</text>`);
  }
  return `<g pointer-events="none">${o.join('')}</g>`;
}

// Real Europe around the battle, drawn under the hexes. `z` is the map zoom (screen pixels per km), for label sizes.
export function renderBeyond(world: World, w: number, h: number, z: number): string {
  return `<rect x="${-REACH}" y="${-REACH}" width="${w + 2 * REACH}" height="${h + 2 * REACH}" fill="${SEA}"/>
    <g class="bz-land" pointer-events="none">${Object.entries(D.sides).map(([k, d]) => `<path d="${d}" fill="${(SIDE_COLORS[k] ?? SIDE_COLORS.neutral).fill[0]}"/>`).join('')}
    <path class="bz-border" d="${D.borders}"/><path class="bz-lake" d="${D.lakes}"/>${D.rivers.map((r) => `<path class="bz-river r${r.rank}" d="${r.d}"/>`).join('')}</g>
    ${paperFade()}
    ${ghostHexes(world, 2)}
    ${wash('bz-lamp', '#1b2430', 0, 0.38, 90, w, h)}
    ${labels(w, h, z)}`;
}

// ---------- The war in Europe, board-game style ----------
const LBL: [string, number, number, number][] = [
  ['GREAT BRITAIN', -2.6, 52.7, 3], ['IRELAND', -8.0, 53.0, 2], ['FRANCE', 1.4, 46.4, 4], ['SPAIN', -3.7, 40.0, 4], ['PORTUGAL', -8.1, 39.6, 1],
  ['ITALY', 13.6, 42.4, 3], ['GERMANY', 11.2, 51.4, 4], ['DENMARK', 9.3, 56.1, 1], ['NORWAY', 9.0, 61.2, 2], ['SWEDEN', 15.0, 61.8, 2],
  ['FINLAND', 26.0, 63.0, 2], ['POLAND', 19.6, 52.3, 3], ['SOVIET UNION', 33.5, 55.2, 4], ['HUNGARY', 19.3, 47.1, 1], ['YUGOSLAVIA', 19.0, 44.2, 2],
  ['ROMANIA', 24.8, 45.8, 2], ['BULGARIA', 25.2, 42.7, 1], ['GREECE', 22.0, 39.4, 1], ['TURKEY', 33.0, 39.0, 3], ['SWITZ.', 8.1, 46.8, 0],
  ['BALTIC STATES', 24.6, 56.8, 1],
];
const SEAS: [string, number, number][] = [['Atlantic Ocean', -8.5, 47.5], ['North Sea', 3.5, 56.3], ['Baltic Sea', 18.5, 56.2], ['Mediterranean Sea', 5.0, 38.6], ['Black Sea', 34.0, 43.2], ['Norwegian Sea', 4.0, 63.6]];
const RESOURCE: Record<string, string> = { oil: '#111', iron: '#c0532e', coal: '#444' };

export function renderEurope(ui: { world: World | null; game: GameState | null }): string {
  const world = ui.world!, game = ui.game!, g = geo(world);
  const [x0, y0] = toKm(-19, 64.5), [x1, y1] = toKm(49, 34.5);
  const nat = new Map(REG.nations.map((n) => [n.id, n]));
  const shade = new Map<string, number>();
  const o: string[] = [`<rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" fill="#9fc3d9"/>`, `<path d="${EUROPE.land}" fill="${SIDE_COLORS.neutral.fill[0]}"/>`];
  for (const r of REG.regions) {
    const side = REGION_SIDE[r.id] ?? SIDE_MAY40[r.owner] ?? (nat.get(r.owner)?.side1939 === 'axis' ? 'axis' : 'neutral');
    const i = shade.get(r.owner) ?? 0;
    shade.set(r.owner, i + 1);
    o.push(`<path class="war-region" d="${r.outline}" fill="${SIDE_COLORS[side].fill[i % 2]}"><title>${r.name}</title></path>`);
  }
  // The battle: the real battlefield as a paper window, glowing orange, with German-held ground tinted.
  const outline = gridOutline(world);
  const held: string[] = [];
  for (let r = 0; r < world.rows; r++) for (let c = 0; c < world.cols; c++) {
    if (controlAt(world, game, [c, r]) !== 'german') continue;
    const [x, y] = g.center([c, r]);
    held.push(`M${(x - g.R).toFixed(0)} ${(y - g.R).toFixed(0)}h${(2 * g.R).toFixed(0)}v${(2 * g.R).toFixed(0)}h-${(2 * g.R).toFixed(0)}z`);
  }
  o.push(`<clipPath id="war-bx"><path d="${outline}"/></clipPath>`,
    `<path class="war-glow" d="${outline}"/>`,
    `<g clip-path="url(#war-bx)"><rect width="${g.width}" height="${g.height}" fill="${SEA}"/>${world.map ? `<path d="${world.map.art.land}" fill="#efe8d4" fill-rule="evenodd"/>` : ''}<path d="${held.join('')}" fill="${sideColor(world, 'german')}" fill-opacity=".45"/></g>`,
    `<path class="war-edge" d="${outline}"/>`);
  for (const r of REG.regions) {
    const [x, y] = r.centroid;
    if (x < x0 || y < y0 || x > x1 || y > y1 || inBox(x, y, g.width, g.height, 20)) continue; // the battle shows itself
    o.push(`<circle class="war-chip" cx="${x}" cy="${y}" r="34"/><text class="war-chip-n" x="${x}" y="${y + 13}">${r.industry}</text>`);
    if (RESOURCE[r.resource]) o.push(`<rect class="war-res" x="${x + 24}" y="${y - 50}" width="28" height="28" rx="6" fill="${RESOURCE[r.resource]}"/>`);
    if (r.fortress) o.push(`<path class="war-fort" d="M${x - 58} ${y - 46}l20 0 0 9 9 0 0 -9 9 0 0 26 -38 0Z"/>`);
  }
  for (const [n, lon, lat, s] of LBL) { const [x, y] = toKm(lon, lat); o.push(`<text class="war-lbl s${s}" x="${x.toFixed(0)}" y="${y.toFixed(0)}">${n}</text>`); }
  for (const [n, lon, lat] of SEAS) { const [x, y] = toKm(lon, lat); o.push(`<text class="war-sea" x="${x.toFixed(0)}" y="${y.toFixed(0)}">${n}</text>`); }
  // A banner over the battle (click it to go back), and the war's later battles as locked dashed pills.
  const bx = g.width / 2 + 170, by = -80, bw = Math.max(520, world.scenario.name.length * 36 + 80);
  o.push(`<g class="war-banner" data-action="europe"><rect x="${bx - bw / 2}" y="${by - 120}" width="${bw}" height="150" rx="26"/><text class="t" x="${bx}" y="${by - 52}">${world.scenario.name.toUpperCase()}</text><text class="s" x="${bx}" y="${by}">${dateOf(world, game.turn)} · playing now ▶</text></g>`);
  for (const f of EUROPE.fronts) {
    const [x, y] = f.at, pw = Math.max(300, f.name.length * 24 + 90);
    o.push(`<g class="war-pill"><rect x="${x - pw / 2}" y="${y - 46}" width="${pw}" height="92" rx="46"/><text class="n" x="${x}" y="${y + 2}">🔒 ${f.name}</text><text class="w" x="${x}" y="${y + 32}">${f.when} · coming later</text></g>`);
  }
  const legend = ['axis', 'allies', 'occ', 'ussr', 'italy', 'neutral'].map((k) => `<span><i style="background:${SIDE_COLORS[k].fill[0]}"></i>${SIDE_COLORS[k].label}</span>`).join('');
  return `<div class="overlay war" data-action="europe"><div class="war-wrap" data-action="noop">
    <div class="war-top"><b>Europe</b><span>${dateOf(world, game.turn)}</span><button class="link" data-action="europe">Back to the battle</button></div>
    <svg viewBox="${x0.toFixed(0)} ${y0.toFixed(0)} ${(x1 - x0).toFixed(0)} ${(y1 - y0).toFixed(0)}" preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg">${o.join('')}</svg>
    <div class="war-legend">${legend}<span><b class="chip">9</b>Industry</span><span><i class="glow"></i>This battle</span><span><i style="background:#111"></i>Oil</span><span><i style="background:#c0532e"></i>Iron</span><span><i style="background:#444"></i>Coal</span><span><i class="fort"></i>Fortress</span></div>
  </div></div>`;
}
