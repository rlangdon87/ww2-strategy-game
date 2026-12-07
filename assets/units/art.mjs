// Unit art source: every silhouette in the game, hand-drawn on a 24 x 24 grid.
// Conventions: facing RIGHT (east), feet / tracks on the ground line y = 22, nothing thinner than 1.4 units
// (a unit is about 0.7 px at the default zoom, so anything thinner disappears).
// Each figure has three layers:
//   body   - filled shapes; drawn as one union (outline pass first, then fill), so overlaps never show seams.
//   detail - small shapes drawn on top: ink on figurines, cut out (tile colour) on tiles. Optional at small sizes.
//   accent - shapes drawn in the nation's accent colour on figurines (flags), white on tiles.
// Germans face west in the game: mirror with scale(-1 1) around x = 12. Nothing here is mirrored.

// ---------- tiny path helpers (absolute coordinates only) ----------
const f = (n) => +n.toFixed(2);
export const circle = (cx, cy, r) => `M${f(cx - r)} ${f(cy)}A${f(r)} ${f(r)} 0 1 0 ${f(cx + r)} ${f(cy)}A${f(r)} ${f(r)} 0 1 0 ${f(cx - r)} ${f(cy)}Z`;
export const rrect = (x, y, w, h, r = 0) => {
  r = Math.min(r, w / 2, h / 2);
  if (!r) return `M${f(x)} ${f(y)}H${f(x + w)}V${f(y + h)}H${f(x)}Z`;
  return `M${f(x + r)} ${f(y)}H${f(x + w - r)}Q${f(x + w)} ${f(y)} ${f(x + w)} ${f(y + r)}V${f(y + h - r)}Q${f(x + w)} ${f(y + h)} ${f(x + w - r)} ${f(y + h)}H${f(x + r)}Q${f(x)} ${f(y + h)} ${f(x)} ${f(y + h - r)}V${f(y + r)}Q${f(x)} ${f(y)} ${f(x + r)} ${f(y)}Z`;
};
// A straight bar of width w from (x1,y1) to (x2,y2): rifles, barrels, rigging lines.
export const bar = (x1, y1, x2, y2, w) => {
  const dx = x2 - x1, dy = y2 - y1, l = Math.hypot(dx, dy), px = (-dy / l) * (w / 2), py = (dx / l) * (w / 2);
  return `M${f(x1 + px)} ${f(y1 + py)}L${f(x2 + px)} ${f(y2 + py)}L${f(x2 - px)} ${f(y2 - py)}L${f(x1 - px)} ${f(y1 - py)}Z`;
};
// Move and scale a path written with M L Q C A H V Z (absolute only).
export function xform(d, ox, oy, s = 1) {
  const out = [];
  const re = /([MLQCAHVZ])([^MLQCAHVZ]*)/g;
  let m;
  while ((m = re.exec(d))) {
    const c = m[1], n = m[2].trim() ? m[2].trim().split(/[\s,]+/).map(Number) : [];
    if (c === 'Z') { out.push('Z'); continue; }
    if (c === 'H') { out.push('H' + n.map((v) => f(ox + v * s)).join(' ')); continue; }
    if (c === 'V') { out.push('V' + n.map((v) => f(oy + v * s)).join(' ')); continue; }
    if (c === 'A') {
      const r = [];
      for (let i = 0; i < n.length; i += 7) r.push(f(n[i] * s), f(n[i + 1] * s), n[i + 2], n[i + 3], n[i + 4], f(ox + n[i + 5] * s), f(oy + n[i + 6] * s));
      out.push('A' + r.join(' ')); continue;
    }
    out.push(c + n.map((v, i) => f(i % 2 ? oy + v * s : ox + v * s)).join(' '));
  }
  return out.join('');
}

// ---------- helmets, drawn round a head of radius 2.1 centred on (0,0) ----------
const HELMET = {
  // M35 Stahlhelm: dome, short peak at the front, flared skirt down the back of the neck.
  de: ['M-2.9 0.6L-2.6 -1.4Q-2.2 -3.5 0.1 -3.6Q2.4 -3.6 2.8 -1.4L3.0 -0.5L3.7 -0.2L2.4 0.1L-1.7 -0.1L-3.3 1.6Z'],
  // Adrian: rounded dome, crest on top, brim front and back.
  fr: ['M-2.4 -0.6Q-2.4 -3.3 0 -3.3Q2.4 -3.3 2.4 -0.6Z', 'M-0.9 -3.0Q0 -4.9 0.9 -3.0Z', rrect(-3.7, -0.9, 7.6, 1.2, 0.6)],
  // Brodie: shallow dish on a wide flat brim.
  uk: ['M-2.2 -1.0Q0 -3.9 2.2 -1.0Z', rrect(-4.3, -1.3, 8.6, 1.3, 0.65)],
  // Belgian Adrian M1931: Adrian shape, lower crest, longer front peak.
  be: ['M-2.4 -0.6Q-2.4 -3.3 0 -3.3Q2.4 -3.3 2.4 -0.6Z', 'M-0.8 -3.1Q0 -4.3 0.8 -3.1Z', 'M-3.2 -0.9H2.6L4.4 0.1V0.4H-3.2Z'],
  // Dutch M1928: tall round bowl with a brim sloping down all round.
  nl: ['M-2.4 -0.4Q-2.6 -4.0 0 -4.0Q2.6 -4.0 2.4 -0.4Z', 'M-3.6 0.6L-2.4 -0.8H2.4L3.6 0.6Z'],
  // Fallschirmjager: rimless, close-fitting.
  deAir: ['M-2.4 0.4Q-2.6 -3.2 0 -3.2Q2.6 -3.2 2.4 0.4Z'],
};
const helmet = (n, cx, cy, s = 1) => (HELMET[n] ?? HELMET.fr).map((d) => xform(d, cx, cy, s));
const head = (n, cx, cy, s = 1) => [circle(cx, cy, 2.1 * s), ...helmet(n, cx, cy, s)];

// ---------- figures ----------
function infantry(n) {
  return {
    body: [
      ...head(n, 11.6, 7.4),
      // pack on the back
      rrect(6.9, 10.0, 2.6, 4.8, 0.8),
      // torso
      'M9.0 9.6Q11.6 8.8 14.2 9.6L14.8 15.8H8.6Z',
      // legs mid-stride
      'M8.7 15.2H14.7L16.5 21.0Q16.7 22.0 15.8 22.0H14.1L11.9 17.8L9.8 22.0H8.1Q7.3 22.0 7.5 21.0Z',
      // forearm out to the rifle
      bar(13.4, 10.4, 15.6, 13.8, 1.8),
      // rifle at the port: stock then barrel
      bar(14.3, 19.6, 15.0, 16.0, 1.9), bar(14.6, 17.4, 18.0, 2.2, 1.4),
    ],
  };
}

function cavalry(n) {
  return {
    body: [
      // horse: barrel, neck, head, legs, tail
      'M3.6 15.0Q3.4 11.2 7.4 10.8L15.0 10.6Q16.6 10.4 17.4 8.6L18.8 5.6Q19.6 4.4 20.8 5.0L23.0 8.6Q23.3 9.8 22.1 9.8L20.6 9.6L19.2 12.8Q18.8 15.6 16.2 15.8H5.6Q3.7 15.8 3.6 15.0Z',
      'M19.6 5.4L20.0 3.2L21.0 5.2Z',
      bar(5.4, 14.6, 4.2, 21.6, 1.6), bar(7.6, 14.6, 8.6, 21.6, 1.6),
      bar(15.0, 14.6, 17.0, 21.4, 1.6), bar(17.0, 14.4, 20.2, 20.0, 1.6),
      'M4.4 11.6Q1.2 12.2 1.4 17.6H2.8Q2.8 14.2 4.8 13.6Z',
      // rider
      ...head(n, 11.4, 3.6, 0.85),
      'M9.4 10.8L10.0 5.6Q11.4 5.0 12.8 5.6L13.6 10.8Z',
      bar(11.6, 9.4, 12.4, 14.4, 1.8),
      bar(12.6, 6.4, 16.0, 9.0, 1.5),
      // carbine slung across the back
      bar(7.6, 9.6, 12.4, 4.4, 1.2),
    ],
  };
}

function airborne(n) {
  const h = n === 'de' ? 'deAir' : n;
  return {
    body: [
      // canopy with a scalloped hem
      'M2.4 8.8Q12 -2.6 21.6 8.8Q19.2 7.4 16.8 8.8Q14.4 7.4 12.0 8.8Q9.6 7.4 7.2 8.8Q4.8 7.4 2.4 8.8Z',
      // rigging
      bar(3.0, 8.4, 11.0, 13.8, 0.9), bar(21.0, 8.4, 13.0, 13.8, 0.9), bar(9.4, 8.4, 11.4, 13.4, 0.8), bar(14.6, 8.4, 12.6, 13.4, 0.8),
      // trooper hanging in the harness
      ...head(h, 12.0, 13.2, 0.75),
      'M10.5 14.6Q12 14.0 13.5 14.6L13.8 19.0L13.0 22.4H11.8L12.0 19.8L11.3 22.4H10.2L10.2 19.0Z',
      bar(10.6, 15.0, 9.6, 12.4, 1.2), bar(13.4, 15.0, 14.4, 12.4, 1.2),
    ],
  };
}

const TANK = {
  // Panzer III / IV: low boxy hull, sloped glacis, central turret with cupola at the back, long gun.
  de: {
    body: [rrect(1.4, 16.0, 20.2, 5.8, 2.9), 'M2.4 16.4L3.4 12.4H16.8L21.4 15.0V16.4Z', 'M7.4 12.6L8.2 8.6H15.2L16.0 12.6Z',
      rrect(8.4, 6.8, 3.0, 2.4, 0.8), rrect(15.4, 9.6, 7.4, 1.6, 0.6)],
    detail: [4.6, 8.2, 11.8, 15.4, 19.0].map((x) => circle(x, 18.9, 1.25)),
  },
  // Char B1 bis: tall hull wrapped in tracks, small turret on top, 75 mm gun low in the hull front.
  fr: {
    body: ['M1.4 19.4Q1.4 13.8 4.2 12.4H18.4Q21.8 13.2 22.6 17.6Q22.8 21.8 19.6 21.8H4.0Q1.4 21.8 1.4 19.4Z', 'M4.8 12.6L5.8 10.4H16.8L18.4 12.6Z',
      'M9.0 10.6L9.6 6.6H14.6L15.2 10.6Z', rrect(14.8, 7.6, 4.0, 1.4, 0.5), rrect(18.0, 14.2, 4.8, 1.8, 0.6)],
    detail: [4.4, 7.4, 10.4, 13.4, 16.4, 19.4].map((x) => circle(x, 19.4, 1.05)),
  },
  // Matilda II: long armoured skirts with mud chutes, small rounded turret, short gun.
  uk: {
    body: ['M1.6 20.0V15.2Q2.0 13.4 4.0 13.2H19.2L22.2 15.6V20.0Q22.2 21.8 20.6 21.8H3.2Q1.6 21.8 1.6 20.0Z', 'M4.4 13.4L5.4 11.4H18.4L20.0 13.4Z',
      'M8.4 11.6Q8.4 7.8 12.2 7.6Q15.6 7.8 15.8 11.6Z', rrect(15.4, 8.8, 5.6, 1.5, 0.6)],
    detail: [5.2, 9.0, 12.8, 16.6].map((x) => rrect(x, 16.0, 2.0, 2.6, 0.6)),
  },
  // Light tank (T-15 / ACG-1 class): short hull, small turret, short gun.
  be: {
    body: [rrect(2.8, 16.2, 17.8, 5.6, 2.8), 'M3.6 16.6L4.6 13.2H16.4L20.2 15.6V16.6Z', 'M7.8 13.4L8.6 9.6H14.0L14.6 13.4Z', rrect(14.2, 10.8, 6.0, 1.5, 0.6)],
    detail: [6.0, 9.6, 13.2, 16.8].map((x) => circle(x, 19.0, 1.2)),
  },
  // Landsverk M36 armoured car: wheeled, slab-sided, turret.
  nl: {
    body: ['M1.8 17.4L2.8 12.8L6.8 11.4H18.4L21.8 13.6L22.0 17.4Z', 'M8.4 11.6L9.0 8.0H14.6L15.2 11.6Z', rrect(14.8, 9.2, 6.4, 1.5, 0.6),
      circle(6.2, 18.8, 3.0), circle(17.6, 18.8, 3.0)],
    detail: [circle(6.2, 18.8, 1.1), circle(17.6, 18.8, 1.1), rrect(4.0, 13.6, 3.0, 1.4, 0.5)],
  },
};

const TRUCK = {
  body: ['M1.4 16.0V9.4Q1.4 7.4 3.4 7.4H12.0Q13.8 7.4 13.8 9.4V16.0Z', 'M13.2 16.0V9.4H16.9L18.6 12.4L21.8 13.0L22.4 16.0Z',
    rrect(1.0, 15.2, 21.6, 1.8, 0.6), circle(5.6, 18.8, 2.8), circle(17.8, 18.8, 2.8)],
  detail: [circle(5.6, 18.8, 1.0), circle(17.8, 18.8, 1.0), 'M14.4 10.4H16.4L17.4 12.4H14.4Z'],
};
const MOTOR = {
  // SdKfz 251 half-track: angled armoured body, front wheel, tracked rear, MG shield.
  de: {
    body: ['M1.6 16.8V11.4L3.0 10.2H13.6L15.0 11.2L19.0 12.4L22.0 15.0V16.8Z', rrect(1.6, 16.0, 13.8, 5.8, 2.9), circle(19.2, 19.2, 2.6),
      rrect(10.8, 7.6, 1.8, 3.2, 0.5), rrect(12.0, 8.2, 4.0, 1.0, 0.4)],
    detail: [4.4, 7.8, 11.2].map((x) => circle(x, 18.9, 1.2)).concat([circle(19.2, 19.2, 1.0)]),
  },
  fr: TRUCK,
  // Universal carrier: low open tracked hull with two Brodie helmets showing and a Bren at the front.
  uk: {
    body: ['M1.4 18.0V14.6L3.0 13.0H17.6L21.8 14.8L22.4 18.0Z', rrect(1.4, 16.6, 21.0, 5.2, 2.6),
      ...head('uk', 8.0, 11.4, 0.8), ...head('uk', 13.4, 11.4, 0.8), rrect(16.8, 11.6, 5.2, 1.2, 0.5)],
    detail: [5.0, 9.2, 13.4, 17.6].map((x) => circle(x, 19.2, 1.2)),
  },
  be: TRUCK,
  nl: TRUCK,
};

// Field tent and a swallow-tailed pennant on a pole.
const HQ = {
  body: ['M2.0 21.8L9.4 10.4L16.8 21.8Z', rrect(16.6, 2.0, 1.6, 20.0, 0.8)],
  detail: ['M8.2 21.8L9.4 15.6L10.6 21.8Z'],
  accent: ['M18.0 2.4H23.4L21.4 5.2L23.4 8.0H18.0Z'],
};

// Concrete casemate with an observation cupola; firing slits as details.
const FORTRESS = {
  body: ['M1.0 21.8L2.4 14.6Q3.0 13.0 4.8 13.0H19.4Q21.0 13.0 21.6 14.6L23.0 21.8Z', 'M11.8 13.2Q11.8 7.6 16.4 7.6Q21.0 7.6 21.0 13.2Z', rrect(0.4, 15.6, 3.6, 1.4, 0.5)],
  detail: [rrect(4.4, 16.0, 6.2, 1.8, 0.6), rrect(14.0, 10.0, 5.4, 1.2, 0.5)],
};

// Field gun with shield, barrel raised, split trail on the ground behind.
const ARTILLERY = {
  body: ['M10.0 16.0L1.2 21.0Q1.0 22.0 2.2 22.0H3.2L10.8 18.0Z', 'M7.2 15.8L7.8 9.4L13.4 8.0L13.2 15.0Z',
    bar(9.6, 13.2, 16.0, 10.6, 2.6), bar(10.4, 11.8, 22.6, 6.6, 1.6), circle(10.4, 17.6, 4.3)],
  detail: [circle(10.4, 17.6, 1.3)],
};

export const TYPES = ['infantry', 'motorized', 'armor', 'cavalry', 'artillery', 'airborne', 'hq', 'fortress'];
export const TYPE_NAMES = { infantry: 'Infantry', motorized: 'Motorised', armor: 'Armour', cavalry: 'Cavalry', artillery: 'Artillery', airborne: 'Airborne', hq: 'Headquarters', fortress: 'Fortress' };
export const NATIONS = ['de', 'fr', 'uk', 'be', 'nl'];
export const NATION_NAMES = { de: 'German', fr: 'French', uk: 'British', be: 'Belgian', nl: 'Dutch' };
export const SIDE_OF = { de: 'german', fr: 'allied', uk: 'allied', be: 'allied', nl: 'allied' };

export function figure(type, n) {
  const fig = type === 'infantry' ? infantry(n) : type === 'cavalry' ? cavalry(n) : type === 'airborne' ? airborne(n)
    : type === 'armor' ? TANK[n] : type === 'motorized' ? MOTOR[n] : type === 'hq' ? HQ : type === 'fortress' ? FORTRESS : ARTILLERY;
  return { body: fig.body, detail: fig.detail ?? [], accent: fig.accent ?? [] };
}

// ---------- colours ----------
// Side colours for bases and tiles. German is a dark panzer grey (not grey-green) so it holds up on forest.
export const SIDE = {
  german: { base: '#3d434a', dark: '#22262a', rim: '#79828b', tileTop: '#5a626b', tileBottom: '#2c3136' },
  allied: { base: '#24508f', dark: '#163563', rim: '#5a89cc', tileTop: '#3e70b8', tileBottom: '#1b3f77' },
};
// Figure paint per nation: light highlight to mid tone. Ink outline is the same for everyone.
export const PAINT = {
  de: { hi: '#d3d9de', mid: '#7d878f' }, // field grey / panzer grey
  fr: { hi: '#f0e3ad', mid: '#b39448' }, // 1940 French khaki ('moutarde'); horizon blue was 1914-18. Blue stays on bases and tiles.
  uk: { hi: '#efe3bb', mid: '#a68d55' }, // khaki
  be: { hi: '#e7e0bd', mid: '#8f8a5b' }, // Belgian olive khaki
  nl: { hi: '#e2ead6', mid: '#7f9171' }, // Dutch grey-green
};
export const INK = '#14171b';
export const TILE_SILHOUETTE = '#f8f5ec';
// Accent (pennants) and the nation mark shown on tiles and nameplates.
export const ACCENT = { de: '#c62828', fr: '#1f4fb4', uk: '#c8102e', be: '#f2c500', nl: '#f07c00' };

// National marks in a box of radius 1 centred on (0,0): roundels and crosses as used on 1940 vehicles and aircraft.
export const MARK = {
  de: `<path d="M-.36-1H.36V-.36H1V.36H.36V1H-.36V.36H-1V-.36H-.36Z" fill="#fff"/><path d="M-.2-.82H.2V-.2H.82V.2H.2V.82H-.2V.2H-.82V-.2H-.2Z" fill="#111"/>`,
  fr: `<circle r="1" fill="#d22630"/><circle r=".66" fill="#fff"/><circle r=".33" fill="#1f4fb4"/>`,
  uk: `<circle r="1" fill="#1f3c88"/><circle r=".66" fill="#fff"/><circle r=".33" fill="#c8102e"/>`,
  be: `<circle r="1" fill="#e2262c"/><circle r=".66" fill="#f7cd1f"/><circle r=".33" fill="#111"/>`,
  nl: `<path d="M0 -1L.95 .72H-.95Z" fill="#111"/><path d="M0 -.62L.62 .5H-.62Z" fill="#f07c00"/>`,
};
