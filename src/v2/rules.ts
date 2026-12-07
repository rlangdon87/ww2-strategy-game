// Typed access to the v2 balance file (src/v2/data/v2-rules.json).
import rulesJson from './data/v2-rules.json';
import type { Mobilisation, ResultBand, SeasonName, UnitKind } from './types';

export interface Rules {
  campaign: { turns: number };
  mobilisation: Record<Mobilisation, {
    share: number;
    /** Will lost every season at this level, and every season a power at war loses ground without a win. */
    willCost?: number;
    willCostIfLosing?: number;
    /** Will lost once, on moving up to this level. */
    willCostOnSwitch?: number;
    /** The first season at this level pays only this share of the gain over war (total war is a ramped bet). */
    firstSeasonGain?: number;
    /** Extra will a power at this level loses for every Major offensive it loses, attacking or defending. */
    lostMajorExtraWill?: number;
  }>;
  occupiedIndustryShare: number;
  tributeShare: number;
  carryOverIP: boolean;
  costs: Record<UnitKind | 'fort' | 'repair', number>;
  buildDelay: Record<UnitKind | 'fort', number>;
  maxStrength: Record<UnitKind, number>;
  maxFortLevel: number;
  fortressStartLevel: number;
  movement: Record<UnitKind, number> & {
    /** Regions a land unit may travel by rail away from the front (0 = no rail moves). */
    rail?: number;
    /** Land units each side may move by sea in a season. */
    seaLift?: number;
  };
  majorOffensives: { perSide: number; extra: { nation: string; from: string; to?: string; count: number }[] };
  combat: {
    armourFactor: number;
    /** Armour quality that differs by nation (German panzer doctrine in 1939-41). */
    armourFactorByNation?: Record<string, number>;
    airSupportPerStrength: number;
    terrainDefence: Record<string, number>;
    fortDefencePerLevel: number;
    outOfSupplyFactor: number;
    noOilFactor: number;
    noise: number;
    bandThresholds: { decisiveWin: number; win: number; loss: number };
    losses: Record<ResultBand, { attacker: number; defender: number }>;
    willLoss: Record<ResultBand, { attacker: number; defender: number }>;
    encircledWillLoss: number;
    /** Defence multiplier for a country attacked in the season it is dragged into the war. */
    surpriseDefence?: number;
  };
  weather?: {
    harsh: { nations: string[]; usedToIt: string[]; attack: Partial<Record<SeasonName, number>> };
    mild: { attack: Partial<Record<SeasonName, number>> };
  };
  /** How the baseline computer opponent weighs its choices. */
  ai?: AiKnobs;
  supply: { attrition: number };
  resources: { ironCutIndustryFactor: number };
  shipping: { start: number; fullAt: number; halfAt: number; importBonus: Record<string, number> };
  victory: { drawMargin: number };
  /**
   * Britain's gold before Lend-Lease (economy layer): the reserve each power starts with, the gold its imports cost each
   * season until Lend-Lease begins (no gold left, no imports), and the seasons Lend-Lease can begin in (one is drawn
   * from the campaign seed and kept hidden).
   */
  gold?: { reserve: Record<string, number>; importsCost: number; lendLease: [string, string] };
  /** Where new army groups and air fleets may form: home regions only, or any region the power holds in supply. */
  newUnitsAt?: 'home' | 'held';
  /**
   * Neutrals on a lean (src/v2/politics.ts): a Major offensive won within `winRange` regions, a neighbour falling, or
   * `borderRatio` times the neutral's own strength on its border (once every `borderEvery` seasons) pulls it a step;
   * at most `maxStep` steps a season; it joins at `joinAt`; resolve moves by `joinWill` when one enters the war.
   */
  politics?: { winRange: number; borderRatio: number; borderEvery: number; joinAt: number; maxStep: number; joinWill: { friend: number; enemy: number }; termsWarnAt?: number };
}

export interface AiKnobs {
  /** Lowest chance of at least a win for which it launches a Major offensive. */
  majorMinWin: number;
  /** Lowest chance of a win for a minor attack (minor attacks risk losses for small gains). */
  minorMinWin: number;
  /** Random spread on how much it values each target (0.25 = plus or minus 25%), so campaigns differ. */
  jitter: number;
  /** Share of the enemy's next-door strength a front region keeps when troops leave it for an offensive. */
  holdRatio: number;
  /** A threatened capital is held at least this strongly against the enemy next door (1 = as strong as them). */
  capitalHold: number;
  /** Value of taking an enemy capital, on top of its Industry. */
  capitalValue: number;
  /** Value of each point of national will a Major offensive knocks off a power that tracks will. */
  willValue: number;
  /** Value of taking a resource region the attacker needs. */
  resourceValue: number;
  /** Value of one strength point, for weighing the losses an attack is likely to cost both sides. */
  strengthValue: number;
  /** One armour point in every N strength points it buys (when it has oil). */
  armourEvery: Record<string, number>;
  /** Seasons ahead of a planned invasion that armies start gathering on that border. */
  stagingLead: number;
  /** New army groups it raises at the capital in one season (the rest of the money waits). */
  newUnitsPerSeason: number;
  /**
   * Season-to-season wobble (plus or minus) on how bold each side is, so no two campaigns run the same.
   * Without it every campaign follows one path and a tiny change to a knob can flip the whole war.
   */
  moodSwing?: { holdRatio: number; majorMinWin: number };
  /** When the computer takes a power to total war: from this season, with this chance each season it is at war. */
  totalWar?: Record<string, { from: string; chance: number; minWill?: number }>;
}

export const defaultRules = rulesJson as unknown as Rules;
