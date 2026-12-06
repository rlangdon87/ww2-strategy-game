// Reference renderer for the zoom-hybrid unit look: a hex TILE when zoomed out, FIGURINES on a base with a
// nameplate when zoomed in. Pure functions that return SVG strings, so the game's map code can port them as is.
// Units: the map's own units (km). R = hex radius (pointy top, as in src/ui/core.ts hexPoints).
import { figure, SIDE, SIDE_OF, PAINT, INK, TILE_SILHOUETTE, ACCENT, MARK } from './art.mjs';

const f = (n) => +n.toFixed(2);
export const hexPoints = (cx, cy, r) => Array.from({ length: 6 }, (_, i) => {
  const a = (Math.PI / 180) * (60 * i - 30);
  return `${f(cx + r * Math.cos(a))},${f(cy + r * Math.sin(a))}`;
}).join(' ');

const mirror = (n) => SIDE_OF[n] === 'german';

// One figure, drawn in a size x size box whose bottom-centre sits on (x, y).
// paint: 'figurine' (nation paint + ink outline) or 'tile' (flat silhouette, details cut out in `cut`).
export function drawFigure(type, n, x, y, size, opts = {}) {
  const { paint = 'figurine', cut = '#000', grad = '', details = true, tilt = 0, outline = 2.4 } = opts;
  const fig = figure(type, n);
  const s = size / 24;
  const t = mirror(n)
    ? `translate(${f(x + size / 2)} ${f(y - size * 22 / 24)}) scale(${f(-s)} ${f(s)})`
    : `translate(${f(x - size / 2)} ${f(y - size * 22 / 24)}) scale(${f(s)})`;
  const rot = tilt ? `rotate(${mirror(n) ? -tilt : tilt} ${f(x)} ${f(y)}) ` : '';
  const body = fig.body.map((d) => `<path d="${d}"/>`).join('');
  if (paint === 'tile') {
    return `<g transform="${rot}${t}"><g fill="${TILE_SILHOUETTE}">${body}${fig.accent.map((d) => `<path d="${d}"/>`).join('')}</g>`
      + (details ? `<g fill="${cut}">${fig.detail.map((d) => `<path d="${d}"/>`).join('')}</g>` : '') + `</g>`;
  }
  return `<g transform="${rot}${t}">`
    + `<g fill="${INK}" stroke="${INK}" stroke-width="${outline}" stroke-linejoin="round">${body}${fig.accent.map((d) => `<path d="${d}"/>`).join('')}</g>`
    + `<g fill="${grad || PAINT[n].mid}">${body}</g>`
    + (fig.accent.length ? `<g fill="${ACCENT[n]}">${fig.accent.map((d) => `<path d="${d}"/>`).join('')}</g>` : '')
    + (details && fig.detail.length ? `<g fill="${INK}" opacity=".85">${fig.detail.map((d) => `<path d="${d}"/>`).join('')}</g>` : '')
    + `</g>`;
}

// Shared <defs>: one paint gradient per nation, one tile shade per side, and the "done" greyscale filter.
export function unitDefs(prefix = 'ua') {
  const g = Object.entries(PAINT).map(([n, p]) => `<linearGradient id="${prefix}-p-${n}" x1="0" y1="0" x2=".7" y2="1"><stop offset="0" stop-color="${p.hi}"/><stop offset=".5" stop-color="${p.mid}"/><stop offset="1" stop-color="${p.mid}"/></linearGradient>`).join('');
  const t = Object.entries(SIDE).map(([s, c]) => `<linearGradient id="${prefix}-t-${s}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.tileTop}"/><stop offset="1" stop-color="${c.tileBottom}"/></linearGradient>`).join('');
  return `<defs>${g}${t}<filter id="${prefix}-done"><feColorMatrix type="saturate" values=".12"/><feComponentTransfer><feFuncA type="linear" slope=".7"/></feComponentTransfer></filter></defs>`;
}

export function nationMark(n, x, y, r) {
  return `<g transform="translate(${f(x)} ${f(y)}) scale(${f(r)})"><circle r="1.22" fill="#fff" opacity=".95"/>${MARK[n]}</g>`;
}

// Zoomed out: the unit fills its hex. A big white silhouette, a nation mark at the top.
// u = { type, nation, steps, maxSteps }; st = { selected, spent, disrupted }
export function tile(u, x, y, R, st = {}, prefix = 'ua') {
  const side = SIDE_OF[u.nation], c = SIDE[side];
  const r = R * 0.93, sz = R * 1.4;
  const edge = st.selected ? '#f5b82e' : st.disrupted ? '#e8a317' : 'rgba(255,255,255,.9)';
  return `<g${st.spent ? ` filter="url(#${prefix}-done)"` : ''}>`
    + `<polygon points="${hexPoints(x, y, r + R * 0.04)}" fill="rgba(10,12,16,.55)"/>`
    + `<polygon points="${hexPoints(x, y, r)}" fill="url(#${prefix}-t-${side})" stroke="${edge}" stroke-width="${f(R * (st.selected ? 0.16 : 0.08))}"${st.disrupted ? ` stroke-dasharray="${f(R * 0.2)} ${f(R * 0.12)}"` : ''}/>`
    + drawFigure(u.type, u.nation, x, y + R * 0.7, sz, { paint: 'tile', cut: c.base })
    + nationMark(u.nation, x, y - r * 0.7, R * 0.12)
    + `</g>`;
}

const SHORT = (s) => {
  const t = s.replace(/\s*\(.*$/, '').replace('Panzergruppe', 'Pz Gp').replace('Panzer Corps', 'Pz').replace('Motorised', 'Mot')
    .replace(' Corps', '').replace(' Division', '').replace('French ', '').replace('British ', '').replace(' Army HQ', ' Army');
  return t.length > 11 ? t.slice(0, 10) + '.' : t;
};

// Zoomed in: figurines on a round base with a nameplate (big number = attack, short name).
// Close in (hex radius on screen >= CROWD_PX) there is one figure per strength step; nearer the switch zoom one
// big figure stands for the unit and strength shows as pips on the base, because three figures merge below that.
// HQ and fortress are always one big piece. st.zoom = the map's px per km (omit to always show every figure).
export const CROWD_PX = 26;
export function figurine(u, x, y, R, st = {}, prefix = 'ua') {
  const side = SIDE_OF[u.nation], c = SIDE[side], n = u.nation;
  const by = y + R * 0.36, rx = R * 0.76, ry = R * 0.27, h = R * 0.15;
  const single = u.type === 'hq' || u.type === 'fortress';
  const crowd = !single && (st.zoom === undefined || R * st.zoom >= CROWD_PX);
  const count = crowd ? Math.max(1, Math.min(3, u.steps)) : 1;
  const foot = u.type === 'infantry' || u.type === 'airborne' || u.type === 'cavalry';
  const sz = R * (count === 1 ? 1.32 : foot ? 1.08 : 0.92);
  const spots = count === 1 ? [[0, 0]] : count === 2 ? [[-0.27, -0.06], [0.27, 0.05]] : [[-0.38, -0.09], [0.38, -0.09], [0, 0.06]];
  const figs = spots.map(([dx, dy], i) => drawFigure(u.type, n, x + dx * R, by + dy * R, sz, {
    grad: `url(#${prefix}-p-${n})`, tilt: st.disrupted && i === spots.length - 1 && count > 1 ? 22 : 0, details: st.zoom === undefined || R * st.zoom >= 20,
  })).join('');
  const pips = !single && !crowd ? Array.from({ length: u.maxSteps }, (_, i) =>
    `<circle cx="${f(x + (i - (u.maxSteps - 1) / 2) * R * 0.26)}" cy="${f(by + h + R * 0.02)}" r="${f(R * 0.085)}" fill="${i < u.steps ? '#fff' : 'rgba(255,255,255,.3)'}" stroke="${c.dark}" stroke-width="${f(R * 0.03)}"/>`).join('') : '';
  const lost = crowd && u.maxSteps > count ? Array.from({ length: u.maxSteps - count }, (_, i) =>
    `<circle cx="${f(x + rx - R * 0.17 - i * R * 0.17)}" cy="${f(by + R * 0.03)}" r="${f(R * 0.06)}" fill="rgba(255,255,255,.4)"/>`).join('') : '';
  let plate = '';
  if (st.name !== undefined) {
    const name = SHORT(st.name), fs = R * 0.28, w = name.length * fs * 0.6 + fs * 2.6, px = x - w / 2, py = by + h + R * 0.14, ph = fs * 1.6;
    plate = `<g><rect x="${f(px)}" y="${f(py)}" width="${f(w)}" height="${f(ph)}" rx="${f(ph / 2)}" fill="rgba(20,22,26,.9)"/>`
      + `<rect x="${f(px + fs * 0.15)}" y="${f(py + fs * 0.15)}" width="${f(fs * 1.8)}" height="${f(ph - fs * 0.3)}" rx="${f((ph - fs * 0.3) / 2)}" fill="#f5c542"/>`
      + `<text x="${f(px + fs * 1.05)}" y="${f(py + ph * 0.73)}" font-size="${f(fs * 1.1)}" font-weight="800" fill="#111" text-anchor="middle" font-family="Inter, system-ui, sans-serif">${st.big ?? ''}</text>`
      + `<text x="${f(px + fs * 2.2)}" y="${f(py + ph * 0.72)}" font-size="${f(fs)}" font-weight="700" fill="#fff" font-family="Inter, system-ui, sans-serif">${name}</text></g>`;
  }
  return `<g${st.spent ? ` filter="url(#${prefix}-done)"` : ''}>`
    + `<ellipse cx="${f(x + R * 0.08)}" cy="${f(by + h + R * 0.12)}" rx="${f(rx + R * 0.08)}" ry="${f(ry + R * 0.07)}" fill="rgba(0,0,0,.3)"/>`
    + (st.selected ? `<ellipse cx="${f(x)}" cy="${f(by + h / 2)}" rx="${f(rx + R * 0.17)}" ry="${f(ry + R * 0.15)}" fill="none" stroke="#f5b82e" stroke-width="${f(R * 0.14)}"/>` : '')
    + (st.disrupted ? `<ellipse cx="${f(x)}" cy="${f(by + h / 2)}" rx="${f(rx + R * 0.17)}" ry="${f(ry + R * 0.15)}" fill="none" stroke="#e8a317" stroke-width="${f(R * 0.1)}" stroke-dasharray="${f(R * 0.17)} ${f(R * 0.1)}"/>` : '')
    + `<path d="M${f(x - rx)} ${f(by)}v${f(h)}a${f(rx)} ${f(ry)} 0 0 0 ${f(2 * rx)} 0v${f(-h)}Z" fill="${c.dark}"/>`
    + `<ellipse cx="${f(x)}" cy="${f(by)}" rx="${f(rx)}" ry="${f(ry)}" fill="${c.base}" stroke="${c.rim}" stroke-width="${f(R * 0.05)}"/>`
    + lost + figs + pips + plate + `</g>`;
}
