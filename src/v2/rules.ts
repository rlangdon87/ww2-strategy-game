// Typed access to the v2 balance file (src/v2/data/v2-rules.json).
import rulesJson from './data/v2-rules.json';
import type { Mobilisation, ResultBand, UnitKind } from './types';

export interface Rules {
  campaign: { turns: number };
  mobilisation: Record<Mobilisation, { share: number; willCost?: number; willCostIfLosing?: number }>;
  occupiedIndustryShare: number;
  tributeShare: number;
  carryOverIP: boolean;
  costs: Record<UnitKind | 'fort' | 'repair', number>;
  buildDelay: Record<UnitKind | 'fort', number>;
  maxStrength: Record<UnitKind, number>;
  maxFortLevel: number;
  fortressStartLevel: number;
  movement: Record<UnitKind, number>;
  majorOffensives: { perSide: number; extra: { nation: string; from: string; count: number }[] };
  combat: {
    armourFactor: number;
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
  };
  supply: { attrition: number };
  resources: { ironCutIndustryFactor: number };
  shipping: { start: number; fullAt: number; halfAt: number; importBonus: Record<string, number> };
  victory: { drawMargin: number };
}

export const defaultRules = rulesJson as unknown as Rules;
