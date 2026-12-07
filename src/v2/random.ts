// Deterministic randomness that does not touch the campaign state, shared by the AI and the economic cards.

/** A small deterministic random number in [0, 1) for a campaign seed and a label. */
export function hashRandom(seed: number, label: string): number {
  let h = (seed ^ 0x9e3779b9) >>> 0;
  for (let i = 0; i < label.length; i++) h = Math.imul(h ^ label.charCodeAt(i), 0x01000193) >>> 0;
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b) >>> 0; h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35) >>> 0; h ^= h >>> 16;
  // `^=` leaves a signed 32-bit number; read it unsigned so the result is in [0, 1), not [-0.5, 0.5).
  return (h >>> 0) / 4294967296;
}
