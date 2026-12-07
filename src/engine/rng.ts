import type { GameState, Side } from './types';

// Small seeded random number generator so games can be saved and replayed exactly.
export function nextRandom(seed: number): { value: number; seed: number } {
  let t = (seed + 0x6d2b79f5) | 0;
  let r = Math.imul(t ^ (t >>> 15), 1 | t);
  r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
  const value = ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  return { value, seed: t };
}

// Separate luck streams (round 11b). Each side has its own streams, and each stream hands out draw 0, 1, 2 ... in
// turn, so a side's n-th attack gets the same die in two games with the same seed whatever the other side does.
// combat: attack dice. order: the dice of orders (air strike losses, fighter interceptions). ai: the computer's
// own choices (noise), one seed per turn.
export type LuckStream = 'combat' | 'order' | 'ai';

// A 32-bit hash of the seed, side, stream and draw number (FNV-1a, then one mixing step).
export function streamSeed(seed: number, side: Side, stream: LuckStream | string, n: number): number {
  const text = `${seed}|${side}|${stream}|${n}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return nextRandom(h | 0).seed;
}

// The next random number (0 to 1) for this side and stream. Games saved before round 11b have no state.seed:
// they keep the old single stream (state.rngSeed), so they play on exactly as before.
export function drawRandom(state: GameState, side: Side, stream: LuckStream): number {
  if (state.seed === undefined) {
    const r = nextRandom(state.rngSeed);
    state.rngSeed = r.seed;
    return r.value;
  }
  const key = `${side}:${stream}`;
  const counts = (state.rngCount ??= {});
  const n = counts[key] ?? 0;
  counts[key] = n + 1;
  return nextRandom(streamSeed(state.seed, side, stream, n)).value;
}

// Known-results games have no luck: an order's chance (an air strike's step loss, a fighter interception) adds up in
// a running total per side and kind, and the order "hits" each time the total reaches 1. The total starts at a half,
// so a 50% chance hits on the 1st, 3rd, 5th ... try and a 1-in-3 chance on the 2nd, 5th, 8th ...
export function knownChance(state: GameState, side: Side, kind: string, p: number): boolean {
  const acc = (state.knownAcc ??= {});
  const key = `${side}:${kind}`;
  const v = (acc[key] ?? 0.5) + p;
  const hit = v >= 1 - 1e-9;
  acc[key] = hit ? v - 1 : v;
  return hit;
}

// Whether the next try would hit (pure, for the planner and order tiles).
export function knownChanceNext(state: GameState, side: Side, kind: string, p: number): boolean {
  return (state.knownAcc?.[`${side}:${kind}`] ?? 0.5) + p >= 1 - 1e-9;
}
