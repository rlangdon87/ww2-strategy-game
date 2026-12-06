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
  impassable?: boolean;
}

export interface UnitTypeRule {
  name: string;
  attackPerStep: number;
  defensePerStep: number;
  movement: number;
  maxSteps: number;
  exploits: boolean;
  hq?: boolean; // headquarters: relays supply, and each one lost or cut off costs a command point
  armour?: boolean; // counts as tanks for combined arms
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
    depotAfterTurns?: number;
    surrenderAfterTurns?: number;
  };
  movement: { exploitMovementMultiplier: number; leaveEnemyZoneExtraCost: number };
  combat: { columns: { label: string; minRatio: number }[]; table: CombatResult[][]; combinedArmsShift?: number; reserveShift?: number; reserveRange?: number; maxPenaltyShift?: number };
  command: { maxBanked: number };
  river: { crossCost: number; attackShift: number; bridgedAttackShift: number; mechanizedNeedBridge: boolean };
  initiatives: Initiative[];
}

export type InitiativeEffect = 'airStrike' | 'focus' | 'forcedMarch' | 'paratroopers' | 'digIn' | 'rail' | 'buildBridge' | 'blowBridges' | 'fighterCover' | 'evacuate';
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
  interceptChance?: number; // fighterCover: chance an enemy air strike in range is turned back
}

// A lasting result of an initiative. Each effect ends when its owner's next turn starts.
export interface Effect {
  kind: 'disrupt' | 'focus' | 'digIn' | 'forcedMarch' | 'rail' | 'fighterCover';
  owner: Side;
  name: string;
  unitId?: string;
  hex?: Hex;
  bonus?: number;
  chance?: number;
}

export interface ScenarioUnit {
  id: string;
  name: string;
  side: Side;
  type: string;
  quality: string;
  hex?: Hex;
  at?: [number, number]; // longitude, latitude
  city?: string;
  steps?: number;
  arrivesTurn?: number;
  nation?: string;
}

export interface Place {
  name: string;
  hex?: Hex;
  vp: number;
  owner: Side;
  early?: { by: number; vp: number }; // tempo bonus: Germany holds it at the end of its turn `by` or sooner
}

export type Edge = 'east' | 'west' | 'north' | 'south';

export interface MapData {
  name: string;
  hexKm: number;
  cols: number;
  rows: number;
  bounds: { lonMin: number; lonMax: number; latMin: number; latMax: number; kmPerDegLon: number; kmPerDegLat: number };
  terrain: string[];
  country: string[];
  cities: { name: string; hex: [number, number] }[];
  riverEdges: [string, string][];
  bridges: string[];
  art: { land: string; borders: string; rivers: { name: string; d: string }[] };
}

export interface Scenario {
  id: string;
  name: string;
  description: string;
  turns: number;
  firstSide: Side;
  sides: Record<Side, { name: string; supplyEdge: Edge | Edge[]; supplyCities?: string[]; color: string; goal: string }>;
  supplyRange?: number;
  focus?: [number, number]; // longitude, latitude the map opens on
  commandPoints: Record<Side, number>;
  map?: string[]; // terrain rows, for scenarios with their own small map
  mapId?: string; // or the id of a shared map file
  dates?: string[]; // label for each turn
  places: Place[];
  units: ScenarioUnit[];
  disabledInitiatives?: string[]; // orders not available in this scenario
  ports?: string[]; // places the Allies can evacuate from
  surrender?: Surrender[];
  aiHints?: { alliedAdvance?: { places: string[]; untilTurn: number; radius: number } };
  scoring: { germanPointsPerAlliedStep?: number; maxStepPoints?: number; pocketBonus?: number; germanVictoryAt: number; germanDecisiveAt: number; alliedVictoryAt: number; alliedDecisiveAt: number };
}

export interface Surrender {
  nation: string;
  name: string;
  cities: string[]; // the country gives up when the Germans hold `need` of these
  need: number;
  vp: number; // points to Germany when it happens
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
  nation?: string;
  advanced?: boolean; // advanced after combat this turn (may still exploit)
  moved?: boolean; // moved or attacked during its side's current turn
  reserve?: boolean; // held back last turn: supports nearby defenders
  evacuated?: boolean;
  lostTurn?: number; // headquarters: turn it was found destroyed
  rebuilt?: boolean; // headquarters: already rebuilt once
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
  early?: string[]; // places Germany took ahead of schedule (bonus kept)
  pocketed?: Record<Side, number>; // units of each side that surrendered in a pocket
  log: LogEntry[];
  rngSeed: number;
  gameOver: boolean;
  commandPoints: Record<Side, number>;
  effects: Effect[];
  usedOnce: string[]; // ids of once-per-game initiatives already played
  playedThisTurn: string[]; // initiative ids played by the side whose turn it is
  bridgesBlown: string[];
  bridgesBuilt: string[];
  captured?: Record<string, number>; // place hex key -> turn it last changed hands
  control?: string;
  evacuatedSteps?: number;
  surrendered?: string[]; // nations out of the war
  armistice?: boolean; // France has asked for terms
  orderHeat?: Record<string, { level: number; turn: number }>; // repeated orders cost more
  aiPlan?: { target: string; since: number; dist?: number; failed?: string[] }; // the German computer's main objective
  aiMemory?: Record<string, { hex: Hex; turn: number }>; // computer's last sightings of enemy units
  ai?: { side: Side; difficulty: 'easy' | 'normal' | 'hard' }; // the computer plays this side // one char per hex (row * cols + col): g german, a allied, - none
}
