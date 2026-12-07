// Unit look D, the zoom hybrid (assets/units/README.md): a hex TILE when zoomed out, FIGURINES on a base with a
// nameplate when zoomed in. Ported from assets/units/render.mjs. Every figure is drawn once as a <symbol> in the
// map's <defs> and placed with <use>, so a map full of units stays cheap to draw.
// Map units are km and the zoom is px per km; R is the hex radius in km.
import art from '../../assets/units/unit-art.json';
import { hexPoints } from './core';

export const ZOOM_SWITCH = 2.6; // below it: tiles
export const CROWD_PX = 26; // hex radius on screen from which one figure per strength step is drawn
export const FADE_MS = 180; // crossfade between the looks when the zoom crosses a switch
const DETAIL_PX = 20; // small marks on figures only from this on-screen hex radius
const PLATE_MIN_PX = 9.5; // nameplate text never smaller than this on screen

export type Look = 'tile' | 'single' | 'crowd';
type Box = { x0: number; x1: number; y0: number; y1: number };
type Fig = { body: string[]; detail: string[]; accent: string[] };
const FIGS = art.figures as unknown as Record<string, Record<string, Fig>>;
const SIDE = art.colours.side as Record<string, { base: string; dark: string; rim: string; tileTop: string; tileBottom: string }>;
const PAINT = art.colours.paint as Record<string, { hi: string; mid: string }>;
const ACCENT = art.colours.accent as Record<string, string>;
const MARK = art.marks as Record<string, string>;
const INK = art.colours.ink, SILHOUETTE = art.colours.tileSilhouette;
const f = (n: number) => +n.toFixed(2);

export function lookFor(zoom: number, R: number): Look {
  if (zoom < ZOOM_SWITCH) return 'tile';
  return R * zoom >= CROWD_PX ? 'crowd' : 'single';
}

// Units with no nation (the test scenario) fall back to German or French by side.
export function artNation(nation: string | undefined, side: string): string {
  return nation && FIGS[nation] ? nation : side === 'german' ? 'de' : 'fr';
}
export function artType(type: string): string {
  return FIGS.de[type] ? type : 'infantry';
}
const sideOf = (n: string) => (art.sideOf as Record<string, string>)[n] ?? 'allied';
const mirrored = (n: string) => sideOf(n) === 'german';

// ---- crossfade state: which look was on screen, and when it last changed ----
let state: { key: unknown; look: Look; prev: Look | null; at: number } | null = null;
export function lookTransition(key: unknown, look: Look, now = performance.now()): { prev: Look | null; elapsed: number } {
  if (!state || state.key !== key) state = { key, look, prev: null, at: -1e9 };
  else if (state.look !== look) {
    // Turning back mid-fade: carry on from the opacity already reached instead of jumping.
    const left = state.prev === look ? FADE_MS - (now - state.at) : 0;
    state = { key, look, prev: state.look, at: left > 0 ? now - left : now };
  }
  const elapsed = now - state.at;
  return { prev: elapsed < FADE_MS ? state.prev : null, elapsed };
}

// ---- defs: paints, tile shades, the "done" filter and one symbol per figure that is on the map ----
// v: 'f' figurine with details, 'g' figurine without details (small on screen), 't' tile silhouette.
type Variant = 'f' | 'g' | 't';
const symCache = new Map<string, string>();
function symbol(v: Variant, n: string, t: string): string {
  const id = `ua-${v}-${n}-${t}`;
  let s = symCache.get(id);
  if (s) return s;
  const fig = FIGS[n][t];
  const p = (ds: string[]) => ds.map((d) => `<path d="${d}"/>`).join('');
  const body = p(fig.body), acc = p(fig.accent);
  let inner: string;
  if (v === 't') {
    inner = `<g fill="${SILHOUETTE}">${body}${acc}</g><g fill="${SIDE[sideOf(n)].base}">${p(fig.detail)}</g>`;
  } else {
    inner = `<g fill="${INK}" stroke="${INK}" stroke-width="${art.colours.outlineWidth}" stroke-linejoin="round">${body}${acc}</g>`
      + `<g fill="url(#ua-p-${n})">${body}</g>`
      + (fig.accent.length ? `<g fill="${ACCENT[n]}">${acc}</g>` : '')
      + (v === 'f' && fig.detail.length ? `<g fill="${INK}" opacity=".85">${p(fig.detail)}</g>` : '');
  }
  if (mirrored(n)) inner = `<g transform="matrix(-1 0 0 1 24 0)">${inner}</g>`;
  s = `<symbol id="${id}" viewBox="0 0 24 24" overflow="visible">${inner}</symbol>`;
  symCache.set(id, s);
  return s;
}

export function unitArtDefs(units: { nation: string; type: string }[], looks: Look[], zoom: number, R: number): string {
  const vs: Variant[] = [];
  if (looks.includes('tile')) vs.push('t');
  if (looks.some((l) => l !== 'tile')) vs.push(R * zoom >= DETAIL_PX ? 'f' : 'g');
  const seen = new Set<string>();
  const syms: string[] = [];
  for (const u of units) for (const v of vs) {
    const k = `${v}${u.nation}${u.type}`;
    if (seen.has(k)) continue;
    seen.add(k);
    syms.push(symbol(v, u.nation, u.type));
  }
  const paints = Object.entries(PAINT).map(([n, c]) => `<linearGradient id="ua-p-${n}" x1="0" y1="0" x2=".7" y2="1"><stop offset="0" stop-color="${c.hi}"/><stop offset=".5" stop-color="${c.mid}"/><stop offset="1" stop-color="${c.mid}"/></linearGradient>`).join('');
  const tiles = Object.entries(SIDE).map(([s, c]) => `<linearGradient id="ua-t-${s}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.tileTop}"/><stop offset="1" stop-color="${c.tileBottom}"/></linearGradient>`).join('');
  return `<defs>${paints}${tiles}<filter id="ua-done"><feColorMatrix type="saturate" values=".6"/><feComponentTransfer><feFuncA type="linear" slope=".62"/></feComponentTransfer></filter>${syms.join('')}</defs>`;
}

// ---- one unit ----
export type UnitView = {
  x: number; y: number; R: number; zoom: number;
  nation: string; type: string; // art codes (artNation / artType)
  steps: number; maxSteps: number;
  big: number; def: boolean; name: string;
  selected: boolean; spot: boolean; spent: boolean; disrupted: boolean; garrison: boolean; quality: string;
  badges: { color: string; text: string; hollow?: boolean }[]; disruptText: string;
};

const single = (t: string) => t === 'hq' || t === 'fortress';

// A figure in a size x size box whose bottom-centre (ground line) stands on (x, y).
function use(v: Variant, n: string, t: string, x: number, y: number, size: number, tilt = 0): string {
  const rot = tilt ? ` transform="rotate(${mirrored(n) ? -tilt : tilt} ${f(x)} ${f(y)})"` : '';
  return `<use href="#ua-${v}-${n}-${t}" x="${f(x - size / 2)}" y="${f(y - size * 22 / 24)}" width="${f(size)}" height="${f(size)}"${rot}/>`;
}

// Never smaller than px on screen.
const atLeast = (km: number, px: number, zoom: number) => Math.max(km, px / zoom);

function chevrons(q: string, x: number, y: number, s: number, backed: boolean): string {
  const n = q === 'veteran' ? 2 : q === 'regular' ? 1 : 0;
  if (!n) return '';
  const w = 1.4 * s, step = 0.9 * s;
  const lines = Array.from({ length: n }, (_, i) => `<polyline points="${f(x - w / 2)},${f(y + i * step + 0.3 * s)} ${f(x)},${f(y - 0.3 * s + i * step)} ${f(x + w / 2)},${f(y + i * step + 0.3 * s)}"/>`).join('');
  const back = backed ? `<rect x="${f(x - w / 2 - 0.45 * s)}" y="${f(y - 0.75 * s)}" width="${f(w + 0.9 * s)}" height="${f(1.15 * s + (n - 1) * step)}" rx="${f(0.45 * s)}"/>` : '';
  return `<g class="ua-chev">${back}<g fill="none" stroke="#fff" stroke-width="${f(0.38 * s)}" stroke-linecap="round" stroke-linejoin="round">${lines}</g><title>${q} training</title></g>`;
}

function tick(x: number, y: number, r: number): string {
  return `<g class="done-tick"><circle cx="${f(x)}" cy="${f(y)}" r="${f(r)}" stroke-width="${f(r * 0.26)}"/><path d="M${f(x - r * 0.48)} ${f(y)}l${f(r * 0.35)} ${f(r * 0.4)}l${f(r * 0.65)} ${f(-r * 0.78)}" stroke-width="${f(r * 0.3)}"/><title>Done for this step</title></g>`;
}

function badgeDots(v: UnitView, x: number, y0: number, r: number): string {
  return v.badges.map((b, i) => `<circle class="ua-badge" cx="${f(x)}" cy="${f(y0 + i * r * 2.3)}" r="${f(r)}" fill="${b.hollow ? '#fff' : b.color}" stroke="${b.hollow ? b.color : '#fff'}" stroke-width="${f(r * (b.hollow ? 0.55 : 0.32))}"><title>${b.text}</title></circle>`).join('');
}

function garrisonMark(x: number, y: number, r: number): string {
  return `<g class="ua-gar"><circle cx="${f(x)}" cy="${f(y)}" r="${f(r)}"/><text x="${f(x)}" y="${f(y + r * 0.42)}" font-size="${f(r * 1.25)}">G</text><title>Garrison: a detachment holding this place</title></g>`;
}

function strengthPips(x: number, y: number, r: number, gap: number, steps: number, max: number, edge: string): string {
  return Array.from({ length: max }, (_, i) =>
    `<circle cx="${f(x + (i - (max - 1) / 2) * gap)}" cy="${f(y)}" r="${f(r)}" fill="${i < steps ? '#fff' : 'rgba(255,255,255,.3)'}" stroke="${edge}" stroke-width="${f(r * 0.35)}"/>`).join('');
}

// The art for one look: tile or figurine, with the state rings and corner marks (tick, badges, chevrons, garrison).
export function unitArt(v: UnitView, look: Look): string {
  const { x, y, R, zoom, nation: n, type: t } = v;
  const side = sideOf(n), c = SIDE[side];
  const dot = atLeast(R * 0.13, 3.4, zoom), tk = atLeast(R * 0.2, 5.5, zoom), chev = atLeast(R * 0.2, 5, zoom);
  let body: string, marks: string;
  if (look === 'tile') {
    const r = R * 0.93, sz = R * 1.3;
    const edge = v.selected ? '#f5b82e' : v.disrupted ? '#64748b' : 'rgba(255,255,255,.9)';
    body = `<polygon points="${hexPoints(x, y, r + R * 0.05)}" fill="rgba(10,12,16,.55)"/>`
      + `<polygon class="ua-edge${v.spot ? ' spot' : ''}" points="${hexPoints(x, y, r)}" fill="url(#ua-t-${side})" stroke="${edge}" stroke-width="${f(R * (v.selected ? 0.17 : v.disrupted ? 0.13 : 0.08))}"${v.disrupted ? ` stroke-dasharray="${f(R * 0.22)} ${f(R * 0.12)}"` : ''}>${v.disrupted ? `<title>${v.disruptText}</title>` : ''}</polygon>`
      + use('t', n, t, x, y + R * 0.5, sz)
      + `<g transform="translate(${f(x)} ${f(y - r * 0.72)}) scale(${f(atLeast(R * 0.12, 2.6, zoom))})"><circle r="1.22" fill="#fff" opacity=".95"/>${MARK[n]}</g>`
      + (v.maxSteps > 1 ? strengthPips(x, y + R * 0.66, atLeast(R * 0.075, 1.6, zoom), atLeast(R * 0.22, 4.6, zoom), v.steps, v.maxSteps, c.dark) : '');
    marks = (v.spent ? tick(x + R * 0.56, y + R * 0.46, tk) : '')
      + badgeDots(v, x + R * 0.8, y - R * 0.28, dot)
      + chevrons(v.quality, x - R * 0.56, y - R * 0.42, chev, false)
      + (v.garrison ? garrisonMark(x - R * 0.56, y + R * 0.36, atLeast(R * 0.16, 4, zoom)) : '');
  } else {
    const by = y + R * 0.36, rx = R * 0.76, ry = R * 0.27, h = R * 0.15;
    const one = single(t);
    const crowd = look === 'crowd' && !one;
    const count = crowd ? Math.max(1, Math.min(3, v.steps)) : 1;
    const foot = t === 'infantry' || t === 'airborne' || t === 'cavalry';
    const sz = R * (count === 1 ? 1.32 : foot ? 1.08 : 0.92);
    const spots = count === 1 ? [[0, 0]] : count === 2 ? [[-0.27, -0.06], [0.27, 0.05]] : [[-0.38, -0.09], [0.38, -0.09], [0, 0.06]];
    const vr: Variant = R * zoom >= DETAIL_PX ? 'f' : 'g';
    const figs = spots.map(([dx, dy], i) => use(vr, n, t, x + dx * R, by + dy * R, sz, v.disrupted && count > 1 && i === spots.length - 1 ? 22 : 0)).join('');
    const lost = crowd && v.maxSteps > count ? Array.from({ length: v.maxSteps - count }, (_, i) =>
      `<circle cx="${f(x + rx - R * 0.17 - i * R * 0.17)}" cy="${f(by + R * 0.03)}" r="${f(R * 0.06)}" fill="rgba(255,255,255,.45)"/>`).join('') : '';
    const ring = (cls: string, stroke: string, w: number, dash = '') => `<ellipse class="${cls}" cx="${f(x)}" cy="${f(by + h / 2)}" rx="${f(rx + R * 0.17)}" ry="${f(ry + R * 0.15)}" fill="none" stroke="${stroke}" stroke-width="${f(w)}"${dash}/>`;
    body = `<ellipse cx="${f(x + R * 0.08)}" cy="${f(by + h + R * 0.12)}" rx="${f(rx + R * 0.08)}" ry="${f(ry + R * 0.07)}" fill="rgba(0,0,0,.3)"/>`
      + (v.selected || v.spot ? ring(`ua-sel${v.spot ? ' spot' : ''}`, '#f5b82e', R * 0.14) : '')
      + (v.disrupted ? ring('ua-dis', '#64748b', R * 0.11, ` stroke-dasharray="${f(R * 0.17)} ${f(R * 0.1)}"`).replace('/>', `><title>${v.disruptText}</title></ellipse>`) : '')
      + `<path d="M${f(x - rx)} ${f(by)}v${f(h)}a${f(rx)} ${f(ry)} 0 0 0 ${f(2 * rx)} 0v${f(-h)}Z" fill="${c.dark}"/>`
      + `<ellipse cx="${f(x)}" cy="${f(by)}" rx="${f(rx)}" ry="${f(ry)}" fill="${c.base}" stroke="${c.rim}" stroke-width="${f(R * 0.05)}"/>`
      + lost + figs;
    // Zoomed in, the done tick sits on the nameplate (unitPlate), clear of the clarity layer's pins.
    marks = badgeDots(v, x + R * 0.84, y - R * 0.4, dot)
      + chevrons(v.quality, x - R * 0.72, y - R * 0.66, chev, true)
      + (v.garrison ? garrisonMark(x - rx, by, atLeast(R * 0.17, 4.5, zoom)) : '');
  }
  return `<g class="ua-body"${v.spent ? ' filter="url(#ua-done)"' : ''}>${body}</g>${marks}`;
}

// The body's footprint, for keeping city tags off units.
export function unitBox(x: number, y: number, R: number, look: Look): Box {
  if (look === 'tile') return { x0: x - R * 0.85, x1: x + R * 0.85, y0: y - R * 0.95, y1: y + R * 0.95 };
  return { x0: x - R * 0.88, x1: x + R * 0.88, y0: y - R * 0.86, y1: y + R * 0.66 };
}

export const shortName = (s: string) => {
  const t = s.replace(/\s*\(.*$/, '').replace('Panzergruppe', 'Pz Gp').replace('Panzer Corps', 'Pz').replace('Motorised', 'Mot')
    .replace(' Corps', '').replace(' Division', '').replace('French ', '').replace('British ', '').replace(' Army HQ', ' Army');
  return t.length > 11 ? t.slice(0, 10) + '.' : t;
};
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

// Nameplate: the big number (attack; defence in grey italics for units that only defend), the short name, and
// strength pips when the figures do not already show strength. 'chip' is the compact form (number, pips).
export type Plate = { chip: Box | null; full: Box; svg: (mode: 'chip' | 'full' | 'hover') => string };
export function unitPlate(v: UnitView, look: Look, hex: string, mine: boolean): Plate {
  const { x, y, R, zoom } = v;
  if (look === 'tile') v = { ...v, spent: false }; // the tile has its own tick
  const fs = atLeast(R * 0.26, PLATE_MIN_PX, zoom), ph = fs * 1.6;
  const py = look === 'tile' ? y + R * 0.62 : y + R * 0.36 + R * 0.15 + R * 0.06;
  const pipsOn = v.maxSteps > 1 && (look !== 'crowd' || single(v.type));
  const pr = fs * 0.24, pg = fs * 0.62;
  const pipsW = pipsOn ? v.maxSteps * pg + fs * 0.2 : 0;
  const numW = fs * (String(v.big).length > 1 ? 2.2 : 1.8);
  const name = esc(shortName(v.name)), nameW = shortName(v.name).length * fs * 0.62;
  const c = SIDE[sideOf(v.nation)];
  const draw = (withName: boolean) => {
    const tickW = v.spent ? fs * 1.45 : 0;
    const w = fs * 0.3 + numW + (withName ? fs * 0.4 + nameW : 0) + pipsW + fs * (withName || pipsOn ? 0.55 : 0) + tickW;
    const px = x - w / 2;
    const nx = px + fs * 0.15 + numW / 2;
    let s = `<rect x="${f(px)}" y="${f(py)}" width="${f(w)}" height="${f(ph)}" rx="${f(ph / 2)}" fill="rgba(20,22,26,.92)" stroke="${c.rim}" stroke-width="${f(fs * 0.08)}"/>`
      + `<rect x="${f(px + fs * 0.15)}" y="${f(py + fs * 0.15)}" width="${f(numW)}" height="${f(ph - fs * 0.3)}" rx="${f((ph - fs * 0.3) / 2)}" fill="${v.def ? '#cfd4da' : '#f5c542'}"/>`
      + `<text class="ua-num${v.def ? ' def' : ''}" x="${f(nx)}" y="${f(py + ph * 0.74)}" font-size="${f(fs * 1.12)}">${v.big}</text>`;
    let cx = px + fs * 0.15 + numW + fs * 0.4;
    if (withName) { s += `<text class="ua-name" x="${f(cx)}" y="${f(py + ph * 0.72)}" font-size="${f(fs)}">${name}</text>`; cx += nameW + fs * 0.45; }
    else cx -= fs * 0.2;
    if (pipsOn) s += strengthPips(cx + pg / 2 + ((v.maxSteps - 1) * pg) / 2, py + ph / 2, pr, pg, v.steps, v.maxSteps, 'transparent');
    if (v.spent) s += tick(px + w - fs * 0.85, py + ph / 2, fs * 0.6);
    return { s, box: { x0: px, x1: px + w, y0: py, y1: py + ph } };
  };
  const full = draw(true), chip = look === 'tile' ? null : draw(false);
  return {
    chip: chip?.box ?? null, full: full.box,
    svg: (mode) => `<g class="uplate ${mode} ${mine ? 'mine' : 'foe'}" data-hex="${hex}">${chip ? `<g class="pchip">${chip.s}</g>` : ''}<g class="pfull">${full.s}</g></g>`,
  };
}

// Baseline for a label under a unit (the clarity layer's "in danger"), clear of its nameplate.
export function labelBelow(y: number, R: number, zoom: number): number {
  if (zoom < ZOOM_SWITCH) return y + R + 2.6;
  const fs = atLeast(R * 0.26, PLATE_MIN_PX, zoom);
  return y + R * 0.57 + fs * 1.6 + 2.4;
}

export const overlaps = (a: Box, b: Box) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
