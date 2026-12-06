import type { Hex } from './hex';

export type Side = 'german' | 'allied';
export type Phase = 'command' | 'move' | 'combat' | 'exploit';
export type CombatResult = 'AL' | 'NE' | 'DR' | 'DL' | 'DLR' | 'DB';

export interface TerrainRule {
  char: string;
  name: string;
  moveCost: number;
  defenseShift: number;
  blocksSight: boolean;
  color: string;
}

export interface UnitTypeRule {
  name: string;
  attackPerStep: number;
  defensePerStep: number;
  movement: number;
  maxSteps: number;
  exploits: boolean;
}

export interface Rules {
  terrain: Record<string, TerrainRule>;
  unitTypes: Record<string, UnitTypeRule>;
  quality: Record<string, number>;
  supply: {
    rangeHexes: number;
    outOfSupplyAttackMultiplier: number;
    outOfSupplyMovementMultiplier: number;
    turnsCutOffBeforeStepLoss: number;
    defenderOutOfSupplyShift: number;
  };
  movement: { exploitMovementMultiplier: number; leaveEnemyZoneExtraCost: number };
  combat: { columns: { label: string; minRatio: number }[]; table: CombatResult[][] };
  command: { maxBanked: number };
  initiatives: Initiative[];
}

export type InitiativeEffect = 'airStrike' | 'focus' | 'forcedMarch' | 'paratroopers' | 'digIn' | 'rail';
export type InitiativeTarget = 'enemyUnit' | 'ownUnit' | 'hex' | 'emptyHex' | 'none';

export interface Initiative {
  id: string;
  side: Side;
  name: string;
  description: string;
  cost: number;
  effect: InitiativeEffect;
  target: InitiativeTarget;
  stepLossChance?: number;
  bonus?: number;
  range?: number;
  oncePerGame?: boolean;
  unit?: { name: string; type: string; quality: string };
}

// A lasting result of an initiative. Each effect ends when its owner's next turn starts.
export interface Effect {
  kind: 'disrupt' | 'focus' | 'digIn' | 'forcedMarch' | 'rail';
  owner: Side;
  name: string;
  unitId?: string;
  hex?: Hex;
  bonus?: number;
}

export interface ScenarioUnit {
  id: string;
  name: string;
  side: Side;
  type: string;
  quality: string;
  hex: Hex;
  arrivesTurn?: number;
}

export interface Place {
  name: string;
  hex: Hex;
  vp: number;
  owner: Side;
}

export interface Scenario {
  id: string;
  name: string;
  description: string;
  turns: number;
  firstSide: Side;
  sides: Record<Side, { name: string; supplyEdge: 'east' | 'west' | 'north' | 'south'; color: string; goal: string }>;
  commandPoints: Record<Side, number>;
  map: string[];
  places: Place[];
  units: ScenarioUnit[];
  scoring: { germanVictoryAt: number; germanDecisiveAt: number; alliedVictoryAt: number; alliedDecisiveAt: number };
}

export interface Unit {
  id: string;
  name: string;
  side: Side;
  type: string;
  quality: string;
  hex: Hex;
  steps: number;
  onMap: boolean;
  arrivesTurn: number;
  movesLeft: number;
  hasAttacked: boolean;
  inSupply: boolean;
  turnsCutOff: number;
}

export interface LogEntry {
  turn: number;
  side: Side;
  text: string;
}

export interface GameState {
  scenarioId: string;
  turn: number;
  side: Side;
  phase: Phase;
  units: Unit[];
  owners: Record<string, Side>; // place hex key -> owner
  stepsLost: Record<Side, number>;
  log: LogEntry[];
  rngSeed: number;
  gameOver: boolean;
  commandPoints: Record<Side, number>;
  effects: Effect[];
  usedOnce: string[]; // ids of once-per-game initiatives already played
  playedThisTurn: string[]; // initiative ids played by the side whose turn it is
}
