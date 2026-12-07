// Placeholder auto-resolve for strategic battles. The battle bridge will later swap this for
// outcome spreads drawn from AI-vs-AI runs of the zoom-in battles; the four result bands stay.
import type { Rules } from './rules';
import type { ResultBand, SeasonName, Unit } from './types';

export interface ForceInfo {
  units: Unit[];
  air: Unit[];
  supplied: boolean;
  oil: boolean;
}

export function forcePower(f: ForceInfo, rules: Rules): number {
  const c = rules.combat;
  let land = 0;
  for (const u of f.units) {
    if (u.kind === 'armour') land += u.strength * (c.armourFactorByNation?.[u.nation] ?? c.armourFactor) * (f.oil ? 1 : c.noOilFactor);
    else if (u.kind === 'infantry') land += u.strength;
  }
  let air = f.air.reduce((s, u) => s + u.strength, 0) * c.airSupportPerStrength * (f.oil ? 1 : c.noOilFactor);
  if (land === 0) air = 0; // air alone cannot take or hold ground
  const total = land + air;
  return f.supplied ? total : total * c.outOfSupplyFactor;
}

export function defenceMultiplier(terrain: string, fortLevel: number, rules: Rules): number {
  const c = rules.combat;
  return (c.terrainDefence[terrain] ?? 1) * (1 + c.fortDefencePerLevel * fortLevel);
}

/** Odds shown to the player before an attack: attack and defence totals. */
export function battleOdds(att: ForceInfo, def: ForceInfo, terrain: string, fortLevel: number, rules: Rules) {
  const attack = forcePower(att, rules);
  const defence = forcePower(def, rules) * defenceMultiplier(terrain, fortLevel, rules);
  return { attack, defence };
}

/**
 * Weather: attacks into harsh-climate countries (the Soviet Union, the north) lose punch in mud and snow,
 * and everywhere a little in winter. Armies at home in that climate (the Red Army, the Finns) are used to it.
 */
export function weatherFactor(rules: Rules, season: SeasonName, targetHome: string, attackerNation: string): number {
  const w = rules.weather;
  if (!w) return 1;
  if (w.harsh.nations.includes(targetHome) && !w.harsh.usedToIt.includes(attackerNation)) return w.harsh.attack[season] ?? 1;
  return w.mild.attack[season] ?? 1;
}

/** Chances of at least a win and of a decisive win, for the odds shown before an attack and for the AI. */
export function winChances(attack: number, defence: number, rules: Rules): { win: number; decisive: number } {
  if (attack <= 0) return { win: 0, decisive: 0 };
  if (defence <= 0) return { win: 1, decisive: 1 };
  const t = rules.combat.bandThresholds;
  const noise = rules.combat.noise;
  const base = Math.log2(attack / defence);
  const p = (threshold: number) => (noise <= 0 ? (base >= threshold ? 1 : 0) : Math.max(0, Math.min(1, (base + noise - threshold) / (2 * noise))));
  return { win: p(t.win), decisive: p(t.decisiveWin) };
}

/** Chance of each result band (sums to 1). */
export function bandChances(attack: number, defence: number, rules: Rules): Record<ResultBand, number> {
  const t = rules.combat.bandThresholds;
  const atLeast = (threshold: number) => {
    if (attack <= 0) return 0;
    if (defence <= 0) return 1;
    const base = Math.log2(attack / defence);
    const noise = rules.combat.noise;
    return noise <= 0 ? (base >= threshold ? 1 : 0) : Math.max(0, Math.min(1, (base + noise - threshold) / (2 * noise)));
  };
  const dw = atLeast(t.decisiveWin);
  const w = atLeast(t.win);
  const l = atLeast(t.loss);
  return { decisiveWin: dw, win: w - dw, loss: l - w, decisiveLoss: 1 - l };
}

/**
 * Picks the result band from the odds and one random number in [0, 1).
 * Score = log2(attack / defence) + noise, compared against the band thresholds.
 */
export function resultBand(attack: number, defence: number, random: number, rules: Rules): ResultBand {
  if (attack <= 0) return 'decisiveLoss';
  if (defence <= 0) return 'decisiveWin';
  const t = rules.combat.bandThresholds;
  const score = Math.log2(attack / defence) + (random * 2 - 1) * rules.combat.noise;
  if (score >= t.decisiveWin) return 'decisiveWin';
  if (score >= t.win) return 'win';
  if (score >= t.loss) return 'loss';
  return 'decisiveLoss';
}

export function isWin(band: ResultBand): boolean {
  return band === 'win' || band === 'decisiveWin';
}

/** Spread losses over units, biggest first, and return the points actually lost. */
export function applyLosses(units: Unit[], fraction: number, minimum: number): number {
  const total = units.reduce((s, u) => s + u.strength, 0);
  let toLose = Math.min(total, Math.max(minimum, Math.round(total * fraction)));
  const lost = toLose;
  const sorted = [...units].sort((a, b) => b.strength - a.strength);
  while (toLose > 0) {
    const u = sorted.find((x) => x.strength > 0);
    if (!u) break;
    u.strength -= 1;
    toLose -= 1;
    sorted.sort((a, b) => b.strength - a.strength);
  }
  return lost;
}
