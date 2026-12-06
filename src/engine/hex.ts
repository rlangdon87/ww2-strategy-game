// Hex grid helpers. Positions are [column, row] on a pointy-top grid where odd rows are shifted right.

export type Hex = [number, number];

export const hexKey = (h: Hex): string => `${h[0]},${h[1]}`;
export const sameHex = (a: Hex, b: Hex): boolean => a[0] === b[0] && a[1] === b[1];

function toCube([col, row]: Hex): [number, number, number] {
  const x = col - (row - (row & 1)) / 2;
  const z = row;
  return [x, -x - z, z];
}

export function distance(a: Hex, b: Hex): number {
  const [ax, ay, az] = toCube(a);
  const [bx, by, bz] = toCube(b);
  return Math.max(Math.abs(ax - bx), Math.abs(ay - by), Math.abs(az - bz));
}

const EVEN_ROW_DIRS: Hex[] = [[1, 0], [0, -1], [-1, -1], [-1, 0], [-1, 1], [0, 1]];
const ODD_ROW_DIRS: Hex[] = [[1, 0], [1, -1], [0, -1], [-1, 0], [0, 1], [1, 1]];

export function neighbors([col, row]: Hex, cols: number, rows: number): Hex[] {
  const dirs = row & 1 ? ODD_ROW_DIRS : EVEN_ROW_DIRS;
  return dirs
    .map(([dc, dr]) => [col + dc, row + dr] as Hex)
    .filter(([c, r]) => c >= 0 && r >= 0 && c < cols && r < rows);
}

export function areAdjacent(a: Hex, b: Hex): boolean {
  return distance(a, b) === 1;
}
