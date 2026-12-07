// Shared types for the v2 grand-strategy layer (Europe 1939-41).
// Design: https://claude.ai/artifact/87ZuPBP2PZ42e3tuYQt6x9
// Everything here is plain data so a campaign can be saved as JSON and replayed exactly.

export type Side = 'axis' | 'allies';
export type Alignment = Side | 'neutral';
export type SeasonName = 'autumn' | 'winter' | 'spring' | 'summer';
export type Mobilisation = 'peace' | 'war' | 'total';
export type LandKind = 'infantry' | 'armour';
export type UnitKind = LandKind | 'air' | 'fleet' | 'uboat';
export type ResultBand = 'decisiveWin' | 'win' | 'loss' | 'decisiveLoss';

// ---------- The fixed map (from src/data/europe-regions.json) ----------

export interface RegionDef {
  id: string;
  name: string;
  /** Home nation in September 1939 (the JSON's `owner`). */
  nation: string;
  terrain: string;
  resource: string;
  fortress: boolean;
  industry: number;
  city?: string;
  /** Land neighbours. */
  land: string[];
  /** Short sea crossings that count as land moves (e.g. Sicily - Italy). */
  straits: string[];
  /** Sea zones on this region's coast. */
  sea: string[];
}

export interface SeaZoneDef {
  id: string;
  name: string;
  sea: string[];
  coast: string[];
}

export interface NationDef {
  id: string;
  name: string;
  side1939: Alignment;
}

export interface StrategicMap {
  regions: Record<string, RegionDef>;
  regionIds: string[];
  seaZones: Record<string, SeaZoneDef>;
  nations: Record<string, NationDef>;
}

// ---------- Campaign state (changes every season) ----------

export interface NationState {
  id: string;
  name: string;
  /** Major powers earn Industry points, build and fight; minors only defend. */
  major: boolean;
  alignment: Alignment;
  status: 'active' | 'surrendered' | 'conquered';
  capital?: string;
  mobilisation: Mobilisation;
  /** The season this power went to total war: its income climbs over two seasons (see rules.mobilisation.total). */
  totalSince?: number;
  /** National will 0-10, or null where it is not tracked yet. */
  will: number | null;
  /** Will lost when the capital falls (design: Paris -3). */
  capitalLostWill: number;
  /** Share of every loss of will it actually takes (absent = all of it). Will can then sit on halves. */
  willLossShare?: number;
  /** Unspent Industry points carried between seasons. */
  bank: number;
  /** Last season's income, for the briefing and the AI. */
  lastIncome: number;
  /** Nation that last took one of this nation's regions (the occupier if it surrenders). */
  lastAttacker?: string;
  /** Neutral nations this nation can trade with for oil or ore. */
  tradeWith: string[];
}

export interface RegionState {
  id: string;
  /** Nation that holds the region now. Owner (home nation) lives in the map. */
  controller: string;
  fortLevel: number;
}

export interface Unit {
  id: string;
  nation: string;
  kind: UnitKind;
  strength: number;
  /** Established strength; combat losses can be repaired back up to this. */
  full: number;
  /** A region id for land and air units, a sea-zone id for fleets and U-boats. */
  location: string;
}

export interface Build {
  nation: string;
  kind: UnitKind | 'fort';
  /** Region (or sea zone for fleets) where it appears. */
  location: string;
  /** Unit that gets the extra strength point, if any. */
  target?: string;
  readyTurn: number;
}

export interface OffensiveBan {
  nation: string;
  region: string;
  untilTurn: number;
}

export interface CampaignState {
  version: 1;
  /** 1 = autumn 1939 ... 10 = winter 1941. */
  turn: number;
  seed: number;
  /** The campaign's seed at the start (seed moves every season): draws made once a campaign use it. */
  startSeed?: number;
  nations: Record<string, NationState>;
  regions: Record<string, RegionState>;
  units: Unit[];
  builds: Build[];
  nextUnitId: number;
  /** Britain's Atlantic shipping track 0-10 (live from phase 3; fixed for now). */
  shipping: number;
  bans: OffensiveBan[];
  eventsFired: string[];
  flags: Record<string, boolean>;
  reports: SeasonReport[];
  over: boolean;
  result?: CampaignResult;
  /** The economy layer: economic cards played and what they keep doing. Absent in saves from before it. */
  economy?: EconomyState;
  /** The politics layer: neutrals' leans. Absent in saves from before it, or when the scenario has no leaning neutrals. */
  politics?: PoliticsState;
}

/** Neutrals on a lean (src/v2/politics.ts). */
export interface PoliticsState {
  /** Nation -> lean from -3 (Allied) to +3 (Axis). */
  lean: Record<string, number>;
  /** Nation -> the last thing that moved its lean, in words. */
  why: Record<string, string>;
  /** Nation -> the season armies on its border last pulled it (at most once a year). */
  pressed: Record<string, number>;
  /** Stalin's trust in the pact: pips left, what last moved it, and the burns already spent (with `deliveries:<turn>`
   *  for each year of on-time deliveries that softened one). */
  trust?: { pips: number; why: string; burned: string[] };
}

export type CardOptionId = 'a' | 'b';

export interface EconomyState {
  /** Economic cards played: card id -> each time it was played. */
  played: Record<string, { turn: number; nation: string; option: CardOptionId }[]>;
  /** Income changes in force: `amount` IP each season from `fromTurn` to `untilTurn`. */
  income: { nation: string; amount: number; fromTurn: number; untilTurn: number; card: string }[];
  /**
   * How an occupied nation's industry pays its occupier: the share of each occupied region's industry (the rules'
   * occupiedIndustryShare when absent), and how that share moves at the end of every season, between min and max.
   */
  occupation: Record<string, { share: number; step: number; min: number; max: number; card: string }>;
  /** Trade agreements (absent in saves from before they existed). */
  agreements?: TradeAgreement[];
  /** Events a card set off for a later season, which happen with their chance (absent in older saves). */
  pending?: PendingEvent[];
  /** Seasons a power spent its Major offensive on a card instead (Norway). */
  noMajor?: { nation: string; turn: number; why: string }[];
  /** Gold reserves before Lend-Lease, in IP (absent in older saves: no gold rule). */
  gold?: Record<string, number>;
  /** The season Lend-Lease begins, drawn at the start and not shown to the player. */
  lendLeaseTurn?: number;
  /** Factories moved east: the region pays nothing the season they move, `leftBehind` of its industry after that,
   *  and its nation draws `share` of the industry from the east from the next season on, wherever the front goes. */
  evacuated?: { region: string; nation: string; turn: number; share: number; leftBehind: number; card: string }[];
}

/**
 * A trade agreement from `fromTurn` to `untilTurn`: the buyer gets `imports` IP a season and pays `cost`, of which the
 * seller gets `sellerGain`. If the buyer stalls (`suspendChance` > 0), each season after the first the seller may
 * suspend it: no imports, `shortage` IP lost each season and no trade with the seller (so no oil from it) until it ends.
 * It ends early if the two go to war.
 */
export interface TradeAgreement {
  id: string;
  card: string;
  buyer: string;
  seller: string;
  imports: number;
  cost: number;
  sellerGain: number;
  suspendChance: number;
  shortage: number;
  fromTurn: number;
  untilTurn: number;
  suspended?: boolean;
  /** The seller was taken off the buyer's trading partners by the suspension, to be put back when it ends. */
  tradeCut?: boolean;
}

export interface PendingEvent {
  id: string;
  card: string;
  turn: number;
  chance: number;
  text: string;
  if?: import('./scenario').EventCondition;
  then: import('./scenario').CampaignEvent['then'];
}

export interface CampaignResult {
  winner: Side | 'draw';
  reason: string;
  axisIndustry: number;
  historicalAxisIndustry: number;
}

// ---------- Orders (what one side decides in a season) ----------

export interface Purchase {
  nation: string;
  kind: UnitKind | 'fort' | 'repair';
  /** Where a new unit or fort goes. */
  location?: string;
  /** Existing unit to strengthen or repair. */
  target?: string;
  /** Repair only: how many strength points. */
  amount?: number;
}

export interface Move {
  unit: string;
  to: string;
}

export interface Attack {
  from: string;
  target: string;
  units: string[];
  /** Major offensive: full result bands and will effects. Minor attacks are capped at a plain win. */
  major: boolean;
}

export interface SideOrders {
  mobilisation?: Record<string, Mobilisation>;
  /**
   * The side's one card this season: card id -> option picked (the first card in the offer's order counts if more are
   * sent). Every card left alone goes as history did (its default) when its window closes.
   */
  cards?: Record<string, CardOptionId>;
  purchases?: Purchase[];
  moves?: Move[];
  attacks?: Attack[];
}

// ---------- Reports ----------

export interface BattleReport {
  attacker: string;
  defender: string;
  from: string;
  target: string;
  major: boolean;
  attack: number;
  defence: number;
  band: ResultBand;
  captured: string[];
  attackerLosses: number;
  defenderLosses: number;
  notes: string[];
  /** How a zoom-in battle was decided; absent for the quick dice roll. */
  source?: BattleOutcome['source'];
}

export interface SeasonReport {
  turn: number;
  label: string;
  income: Record<string, number>;
  spent: Record<string, number>;
  battles: BattleReport[];
  events: string[];
  /** Orders that could not be carried out, with the reason. */
  rejected: string[];
  will: Record<string, number | null>;
  resources: Record<string, { oil: boolean; iron: boolean }>;
  /** Cards played this season: `chosen` when its side answered it, otherwise it went as history did. */
  cards?: { card: string; nation: string; option: CardOptionId; chosen?: boolean }[];
}

// ---------- Battle bridge (zoom-in battles) ----------
// Design: https://claude.ai/artifact/F9nW9hVD3u6QqL1NSzqSe9

/** A Major offensive about to be fought, offered to the battle bridge. */
export interface BattleRequest {
  side: Side;
  nation: string;
  from: string;
  target: string;
  /** Attacking army groups. */
  units: string[];
}

/** What a zoom-in battle did, in campaign terms: played by a person, by the computer, or drawn from a table. */
export interface BattleOutcome {
  /** Result band for the attacker. */
  band: ResultBand;
  /** Neutral nations dragged in by the battle (they join the defender's side first). */
  invaded: string[];
  /** Regions that change hands, in order. */
  captured: { region: string; by: Side }[];
  /** Army groups that took part: their strength is scaled by their nation's `remaining` share. */
  units: string[];
  /** Share of strength each nation keeps, 0-1. */
  remaining: Record<string, number>;
  /** Extra national will each nation loses for divisions lost in pockets. */
  pocketWill: Record<string, number>;
  /** Units of these nations that took part sail home before the map changes (Dunkirk). */
  shipHome: { nation: string; to: string }[];
  /** Nations that give up at once (France asking for an armistice). */
  surrendered: string[];
  /** Strength fielded in the battle, for the report. */
  attack: number;
  defence: number;
  notes: string[];
  source: 'played' | 'computer' | 'table';
}
