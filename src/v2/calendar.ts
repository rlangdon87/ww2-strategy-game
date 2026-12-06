// The season calendar: turn 1 is autumn 1939, turn 10 is winter 1941.
// Winter belongs to the year it starts in (winter 1939 = Dec 1939 to Feb 1940).
import type { SeasonName } from './types';

const ORDER: SeasonName[] = ['autumn', 'winter', 'spring', 'summer'];
const START_YEAR = 1939;

export interface SeasonInfo {
  turn: number;
  season: SeasonName;
  year: number;
  /** e.g. "1940-summer", used for dates in data files. */
  key: string;
  /** e.g. "Summer 1940". */
  label: string;
}

export function seasonOf(turn: number): SeasonInfo {
  const i = turn - 1;
  const season = ORDER[i % 4];
  // autumn and winter share a year; spring and summer belong to the next one.
  const year = START_YEAR + Math.floor((i + 2) / 4);
  const label = `${season[0].toUpperCase()}${season.slice(1)} ${year}`;
  return { turn, season, year, key: `${year}-${season}`, label };
}

/** Turn number for a "1940-summer" style key. */
export function turnOf(key: string): number {
  const [y, s] = key.split('-');
  const idx = ORDER.indexOf(s as SeasonName);
  if (idx < 0 || Number.isNaN(Number(y))) throw new Error(`Bad season key: ${key}`);
  // autumn/winter of year Y are turns 1+4(Y-1939) and 2+4(Y-1939); spring/summer are 3+4(Y-1940), 4+4(Y-1940).
  const base = idx < 2 ? Number(y) - START_YEAR : Number(y) - START_YEAR - 1;
  return base * 4 + idx + 1;
}
