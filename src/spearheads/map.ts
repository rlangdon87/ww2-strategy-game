// The Spearheads prototype's map: a plain drawn map of northern France and Belgium (1440 x 900 map units)
// with a hidden hex grid under it. Players never see the grid; it only decides where things can go.

export const MAP_W = 1440;
export const MAP_H = 900;
export const R = 15; // hex radius in map units
export const HW = Math.sqrt(3) * R; // hex width (pointy top)
export const RH = 1.5 * R; // row height
export const COLS = Math.ceil(MAP_W / HW) + 1;
export const ROWS = Math.ceil(MAP_H / RH) + 1;

export type Cell = number; // index = r * COLS + c

export const cellOf = (c: number, r: number): Cell => r * COLS + c;
export const colOf = (k: Cell) => k % COLS;
export const rowOf = (k: Cell) => Math.floor(k / COLS);
export const inGrid = (c: number, r: number) => c >= 0 && r >= 0 && c < COLS && r < ROWS;

export function center(k: Cell): [number, number] {
  const c = colOf(k), r = rowOf(k);
  return [c * HW + (r & 1 ? HW / 2 : 0), r * RH];
}

export function hexPoints(k: Cell, shrink = 0): string {
  const [x, y] = center(k);
  const pts: string[] = [];
  for (let i = 0; i < 6; i++) {
    const a = Math.PI / 180 * (60 * i - 30);
    pts.push(`${(x + (R - shrink) * Math.cos(a)).toFixed(1)},${(y + (R - shrink) * Math.sin(a)).toFixed(1)}`);
  }
  return pts.join(' ');
}

export function neighbours(k: Cell): Cell[] {
  const c = colOf(k), r = rowOf(k);
  const odd = r & 1;
  const d = odd
    ? [[1, 0], [-1, 0], [0, -1], [1, -1], [0, 1], [1, 1]]
    : [[1, 0], [-1, 0], [-1, -1], [0, -1], [-1, 1], [0, 1]];
  const out: Cell[] = [];
  for (const [dc, dr] of d) if (inGrid(c + dc, r + dr)) out.push(cellOf(c + dc, r + dr));
  return out;
}

/** Nearest cell to a map point. */
export function cellAt(x: number, y: number): Cell {
  let r = Math.round(y / RH);
  r = Math.max(0, Math.min(ROWS - 1, r));
  let best = 0, bd = Infinity;
  for (let rr = r - 1; rr <= r + 1; rr++) {
    if (rr < 0 || rr >= ROWS) continue;
    const c0 = Math.round((x - (rr & 1 ? HW / 2 : 0)) / HW);
    for (let cc = c0 - 1; cc <= c0 + 1; cc++) {
      if (!inGrid(cc, rr)) continue;
      const k = cellOf(cc, rr), [cx, cy] = center(k), d = (cx - x) ** 2 + (cy - y) ** 2;
      if (d < bd) { bd = d; best = k; }
    }
  }
  return best;
}

export function dist(a: Cell, b: Cell): number {
  const ax = colOf(a) - (rowOf(a) - (rowOf(a) & 1)) / 2, az = rowOf(a);
  const bx = colOf(b) - (rowOf(b) - (rowOf(b) & 1)) / 2, bz = rowOf(b);
  const dx = ax - bx, dz = az - bz, dy = -dx - dz;
  return Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz));
}

// The sea (the Channel and North Sea) as a polygon in map units; England sits inside it and counts as sea.
export const SEA: [number, number][] = [
  [-400, -300], [620, -300], [615, 0], [598, 55], [548, 118], [505, 160], [420, 200], [330, 243], [248, 268],
  [208, 300], [200, 380], [212, 440], [214, 466], [180, 520], [128, 562], [60, 600], [-400, 640],
];
export const ENGLAND: [number, number][] = [[-400, -300], [262, -300], [252, 40], [232, 120], [160, 170], [-400, 200]];
// The German border (dashed on the map); everything east of it is German ground.
export const BORDER: [number, number][] = [[905, -100], [885, 200], [872, 300], [882, 420], [952, 520], [1002, 600], [982, 720], [1100, 1000]];
export const RIVERS: [number, number][][] = [
  [[770, 300], [748, 350], [735, 385], [732, 423], [722, 470], [708, 520], [702, 574], [716, 602], [742, 628], [762, 662]], // Meuse
  [[214, 463], [262, 482], [300, 505], [330, 517], [380, 530], [430, 540], [470, 536], [520, 530], [562, 518], [604, 498]], // Somme
  [[610, 238], [570, 296], [522, 356], [474, 418]], // Scheldt
];
export const FOREST: [number, number][] = [[760, 430], [800, 402], [870, 410], [902, 452], [918, 500], [900, 560], [850, 572], [800, 580], [760, 560], [745, 520], [738, 480]];

export interface City { name: string; x: number; y: number; big?: boolean }
export const CITIES: City[] = [
  { name: 'Dunkirk', x: 318, y: 262 }, { name: 'Calais', x: 262, y: 284 }, { name: 'Boulogne', x: 224, y: 318 },
  { name: 'Lille', x: 443, y: 348 }, { name: 'Brussels', x: 630, y: 292, big: true }, { name: 'Antwerp', x: 644, y: 197 },
  { name: 'Ghent', x: 536, y: 238 }, { name: 'Arras', x: 403, y: 423 }, { name: 'Cambrai', x: 461, y: 442 },
  { name: 'Amiens', x: 328, y: 517 }, { name: 'Abbeville', x: 236, y: 468 }, { name: 'St-Quentin', x: 472, y: 536 },
  { name: 'Laon', x: 524, y: 593 }, { name: 'Montcornet', x: 580, y: 575 }, { name: 'Sedan', x: 702, y: 574 },
  { name: 'Dinant', x: 732, y: 423 }, { name: 'Namur', x: 731, y: 386 }, { name: 'Liège', x: 817, y: 348 },
  { name: 'Reims', x: 589, y: 668 }, { name: 'Paris', x: 306, y: 762, big: true }, { name: 'Maastricht', x: 852, y: 292 },
];
export const city = (name: string): City => {
  const c = CITIES.find((x) => x.name === name);
  if (!c) throw new Error(`no city ${name}`);
  return c;
};
export const cityCell = (name: string): Cell => { const c = city(name); return cellAt(c.x, c.y); };

function inside(poly: [number, number][], x: number, y: number): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

/** Border x at a given y (linear between the border's points). */
function borderX(y: number): number {
  for (let i = 0; i < BORDER.length - 1; i++) {
    const [x1, y1] = BORDER[i], [x2, y2] = BORDER[i + 1];
    if (y >= y1 && y <= y2) return x1 + ((x2 - x1) * (y - y1)) / (y2 - y1);
  }
  return BORDER[BORDER.length - 1][0];
}

export const N = COLS * ROWS;
/** land[k]: true for ground (not sea). */
export const land: boolean[] = [];
/** germany[k]: true east of the border. */
export const germany: boolean[] = [];
/** coast[k]: land cells next to the sea (a ring here can be evacuated by sea). */
export const coast: boolean[] = [];
for (let k = 0; k < N; k++) {
  const [x, y] = center(k);
  land[k] = !inside(SEA, x, y) && x > -10 && y > -10 && x < MAP_W + 10 && y < MAP_H + 10;
  germany[k] = land[k] && x > borderX(y);
}
for (let k = 0; k < N; k++) coast[k] = land[k] && neighbours(k).some((n) => !land[n]) && center(k)[0] < 700;

/** Safety for the Allies: the open south of France, where trapped armies would escape to. */
export const safety: boolean[] = [];
for (let k = 0; k < N; k++) { const [x, y] = center(k); safety[k] = land[k] && !germany[k] && y > 640 && x < 900; }
