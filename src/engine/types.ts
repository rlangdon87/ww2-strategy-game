import type { Hex } from './hex';

export type Side = 'german' | 'allied';
export type Phase = 'command' | 'move' | 'combat' | 'exploit';
export type CombatResult = 'AL' | 'NE' | 'DR' | 'DL' | 'DLR' | 'DL2' | 'DB';
// Round 10: unit character and the way a fight is fought.
export type Trait = 'thickArmour' | 'fuelHungry' | 'radio' | 'brittle';
export type ArmsSlot = 'tanks' | 'infantry';
export type AttackStyle = 'hasty' | 'prepared' | 'probe';
export type DefenceOrder = 'normal' | 'standFast';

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
    airSupply?: Partial<Record<Side, number>>; // extra turns cut off before step loss and surrender, mech units only
    portRange?: number; // supply cities (ports) hand out supply this many hexes inland
    zoneBlocksOwnGround?: boolean; // false: an enemy zone does not block supply on ground this side has captured
    enemyGroundCost?: number; // supply trace cost of one hex of enemy-held ground (default 2)
    depotsLinkThroughOwnGround?: boolean; // true: a depot joined to the map edge by an unbroken band of this side's own ground works at any distance (lines of communication)
    linkedDepotRange?: number; // how far a depot reached only through such a band hands supply on (default: the full range)
  };
  movement: { exploitMovementMultiplier: number; leaveEnemyZoneExtraCost: number; exploitZocBreakout?: boolean; moveZocBreakout?: boolean; zocBreakoutCost?: number };
  combat: { columns: { label: string; minRatio: number }[]; table: CombatResult[][]; combinedArmsShift?: number; supportShift?: number; supportOnlyInCities?: boolean; reserveShift?: number; reserveRange?: number; maxPenaltyShift?: number; maxBonusShift?: number; known?: KnownRules };
  command: { maxBanked: number };
  tactics?: Record<string, unknown>;
  river: { crossCost: number; attackShift: number; bridgedAttackShift: number; mechanizedNeedBridge: boolean; pontoonReach?: number };
  initiatives: Initiative[];
}

export type InitiativeEffect = 'airStrike' | 'focus' | 'forcedMarch' | 'paratroopers' | 'digIn' | 'rail' | 'buildBridge' | 'blowBridges' | 'fighterCover' | 'evacuate' | 'recon';

// Combat mode (newGame options.combat): 'dice' (default) rolls a d6 on the odds column; 'known' fixes the result.
export type CombatMode = 'dice' | 'known';

// Rules for "known results, hidden reserves" (options.combat 'known'). See combat.ts and reserves.ts.
export interface KnownRules {
  table: [CombatResult, CombatResult][]; // per odds column: the result in the lower and upper half of the band
  softCapFrom: number; // attack bonuses (odds steps) past this many count half
  pursuitFrom: number; // known step (column * 2 + half, before clamping) from which a Broken result adds a hex of pursuit
  reserveReach: Record<Side, number>; // hexes from the reserve to the unit it backs up
  reserveDelay: Record<Side, number>; // enemy turns after it is set before the reserve can join
  reserveShift: number; // odds steps a reserve costs the attacker
  bigReserveShift: number; // ... when the reserve's defence strength is at least bigReserveAt
  bigReserveAt: number;
}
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
  turns?: [number, number]; // only playable on these turns
  zones?: { country: string; range: number }[]; // paratroopers: map countries it may drop in, each with its own range
  modes?: CombatMode[]; // only in these combat modes (default: all)
}

// A lasting result of an initiative. Each effect ends when its owner's next turn starts.
export interface Effect {
  kind: 'disrupt' | 'focus' | 'digIn' | 'forcedMarch' | 'rail' | 'fighterCover' | 'shaken';
  owner: Side;
  untilTurn?: number; // kept through this turn (timed effects from plans and cards)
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
  traits?: Trait[];
  arms?: ArmsSlot[]; // slots it lights by itself (a DLM lights both)
  army?: string; // commander play: the Formation id this unit belongs to
  divisions?: string[]; // text for screens only (history lane): the divisions inside a corps; newGame does not copy it
  reserve?: boolean; // known results: starts in reserve, ready on the first enemy turn (counts against the HQ cap)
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
  sides: Record<Side, { name: string; supplyEdge: Edge | Edge[]; supplyCities?: string[]; color: string; goal: string; commander?: Commander }>;
  commanders?: Partial<Record<Side, Commander[]>>; // round 11d: every commander the computer can play for a side (the default included)
  whatIfs?: WhatIf[]; // round 11d: optional what-if dials, chosen with newGame options.whatIfs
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
  plans?: Record<Side, PlanDef[]>; // secret opening plans, one picked per side before turn 1
  formations?: Formation[]; // commander play: armies and army groups (history lane)
  callDeck?: CallDef[]; // commander play: the "your call" decisions
  cards?: CardDef[]; // turning-point cards
  bridgesBlown?: string[]; // edge keys of bridges already down when the battle starts
  script?: ScenarioScript; // a guided battle: the computer's turns as written, and fixed dice
  guided?: boolean; // a guided (tutorial) battle
  combat?: CombatMode; // the battle's own combat setting (guided battles); newGame uses it when options set none
  startEffects?: PlanEffect[]; // applied once at the start, after the opening plans (v2 bridge)
  scoring: ScoringMarks & { germanPointsPerAlliedStep?: number; maxStepPoints?: number; pocketBonus?: number; known?: Partial<ScoringMarks> };
}

// Win marks. scoring.known overrides them in known-results games (game.ts scoringFor).
export interface ScoringMarks { germanVictoryAt: number; germanDecisiveAt: number; alliedVictoryAt: number; alliedDecisiveAt: number }

// ---------- round 11d: what-if dials and enemy commanders ----------
// A what-if: a change to the opening situation, off by default. side: the side it helps (for the dial card).
export interface WhatIf { id: string; name: string; text: string; side?: Side; effects: PlanEffect[] }
// The computer's commander. style names a knob set in ai.ts (COMMANDER_STYLES); signature is the move the log tags
// (LogEntry.tag 'signature') the turn it fires. Commanders change how the computer plays, not how strong it is.
export interface Commander { id: string; name: string; style: CommanderStyleId; blurb?: string; signature: { name: string; text: string } }
export type CommanderStyleId = 'methodical' | 'rigid' | 'bold' | 'counterpuncher';

// ---------- guided battles ----------
// Where a scripted step aims: a unit by id, or whatever unit stands in a place.
export interface ScriptTarget { unit?: string; place?: string }
export type ScriptStep =
  | { do: 'order'; id: string; target?: ScriptTarget | [number, number]; noLoss?: boolean }
  | { do: 'move'; unit: string; to: [number, number]; near?: string }
  | { do: 'attack'; units: string[]; target: ScriptTarget; style?: AttackStyle };
export interface ScriptRoll { turn: number; side: Side; target: string | ScriptTarget; roll: number }
export interface ScenarioScript {
  ai?: Record<string, ScriptStep[]>; // turn number -> the computer's steps that turn, in order
  rolls?: ScriptRoll[]; // the first attack matching turn, side and target uses this die
}

// ---------- opening plans and turning-point cards ----------
// An area: within `radius` hexes of any of the named places (scoring places or map cities).
export interface Area { near: string | string[]; radius: number }
// Which units an effect touches.
export interface UnitFilter { side?: Side; mech?: boolean; foot?: boolean; nation?: string; ids?: string[]; area?: Area; types?: string[] }
// Turn span: absolute turns (from/to) or a count of turns starting now (turns, default 1).
export interface Span { from?: number; to?: number; turns?: number; skip?: number } // skip: start that many turns from now
export type PlanEffect =
  | ({ kind: 'cp'; side?: Side; amount: number; when?: 'now' | 'nextTurn' })
  | ({ kind: 'cpBase'; side?: Side; amount: number } & Span)
  | ({ kind: 'orderCost'; id: string; side?: Side; delta: number; area?: Area } & Span)
  | ({ kind: 'freeOrder'; id: string; side?: Side; area?: Area } & Span)
  | ({ kind: 'blockOrder'; id: string; side?: Side } & Span)
  | ({ kind: 'dig'; filter: UnitFilter } & Span)
  | ({ kind: 'columnShift'; side?: Side; shift: number; area?: Area; attacker?: UnitFilter; defence?: boolean } & Span)
  | ({ kind: 'focusBonus'; side?: Side; shift: number } & Span)
  | ({ kind: 'freeze'; filter: UnitFilter; mayAttack?: boolean } & Span)
  | ({ kind: 'noAttack'; filter: UnitFilter } & Span)
  // Units in the filter may not enter, or attack into, the hexes of `area`; with `bank`, only the hexes of the area on
  // that place's side of that river (reached from it without crossing the river). E.g. no French units across the Meuse.
  | ({ kind: 'keepOut'; filter: UnitFilter; area: Area; bank?: { river: string | string[]; of: string | Hex } } & Span)
  | ({ kind: 'moveBonus'; filter: UnitFilter; amount: number } & Span)
  | { kind: 'steps'; filter: UnitFilter; delta: number; max?: number }
  | { kind: 'arrival'; ids: string[]; delta: number }
  | { kind: 'traits'; filter: UnitFilter; add?: Trait[]; remove?: Trait[] } // round 11d: change unit traits (what-ifs)
  | { kind: 'skipCards'; ids: string[] } // round 11d: these turning-point cards never come up
  | { kind: 'relocate'; id: string; near: 'frontArmour' }
  | { kind: 'surrenderNeed'; nation: string; delta: number }
  | { kind: 'surrenderNow'; nation: string }
  | { kind: 'surrenderBonus'; nation: string; points: number }
  | { kind: 'placeVp'; place: string; delta: number }
  | { kind: 'objective'; objective: Objective }
  | { kind: 'reveal'; side: Side }
  | { kind: 'aiAim'; places: string[]; turns: number } // the German computer drives on these places, in order, for this many turns
  | { kind: 'ifPlan'; side: Side; plans: string[]; then: PlanEffect[] }
  | { kind: 'later'; delay: number; effects: PlanEffect[] }; // applied at the start of that side's turn `delay` turns from now

export interface Objective {
  label: string;
  hold: string[]; // places to hold (all of them, or any if `any`)
  any?: boolean;
  count?: number; // hold at least this many of them (instead of all)
  atEndOfTurn: number | 'end';
  points: number;
  side?: Side; // who scores; defaults to the side whose plan or card it is
  maxPocketed?: { count: number; nations: string[] }; // and lose no more than this many units in pockets
  supplied?: boolean; // each place needs one of your units in it, in supply (an isolated drop doesn't count)
  reach?: boolean; // won the first time it holds at the end of any turn up to atEndOfTurn ("reach X by"), not only on that turn
}

export interface PlanDef {
  id: string;
  name: string;
  blurb: string; // one line: what the plan is
  gain: string; // You get
  give: string; // You give up
  watch: string; // Watch for
  historical?: boolean;
  setup?: { at?: Record<string, [number, number]>; arrive?: Record<string, number> }; // unit id -> hex; unit id -> turn
  effects?: PlanEffect[];
  objective: Objective;
  reveal?: { unitsNear?: { places: string[]; radius: number; mech?: boolean }; endOfTurn?: number };
  aiWeight: number;
  aiTargets?: string[]; // German computer: where the panzers aim first
  aiAimUntil?: number; // German computer: follows aiTargets in order up to this turn (default 6)
  aiRoutes?: Record<string, string>; // German computer: a unit's own first objective (unit id -> place)
  aiLegs?: Record<string, string[]>; // German computer: a unit's later objectives, in order, after its route (round 11d)
  aiAdvance?: { places: string[]; untilTurn: number; radius: number } | null; // Allied computer: forward move (null: none)
  advisor?: string; // the commander who gives this plan's advice
  advice?: { from: number; to: number; text: string }[]; // dated tips, shown in the General's advice panel
  history?: string;
  // Commander play (history lane, PR 99; text and data only until the staff reads them):
  plainName?: string; // the job and place in plain words ("Break through to the sea")
  codename?: string; // the historical name, shown under it ("Sichelschnitt")
  goals?: { text: string; place?: string }[]; // three goals in battle order (shown as stars)
  operations?: { name: string; job: string; place: string; army: string }[]; // the plan as default operations
}

// Commander play: a formation above the corps (army or army group), from the history lane.
export interface Formation {
  id: string;
  side: Side;
  level: 'army group' | 'army';
  name: string;
  plainName: string;
  commander?: string;
  trait?: string; // one trait; the staff maps it to a set of computer knobs
  request?: { text: string; date: string | null; voice?: string; call?: string }; // what this general may ask (call: callDeck id)
  parent?: string; // formation id of the army group above
  note?: string;
}

// Commander play: a "your call" decision (who decided it in 1940, when, and the two options).
export interface CallDef {
  id: string;
  side: Side;
  who: string;
  date: string;
  turn: number;
  title: string;
  options: { label: string; historical?: boolean }[];
  history: string;
  card?: string; // the turning-point card it matches
  request?: string; // the formation whose general asks it
  when?: CardWhen; // map trigger, in the same terms as a card's when
  whenText?: string;
}

// A data-driven card trigger (round 11b): every condition given must hold. Cards with a when need no code.
export interface CardWhen {
  germanNear?: { places: string[]; radius: number; armour?: boolean; mech?: boolean }; // a German unit (that moves) this close to any of them
  alliedNear?: { places: string[]; radius: number; armour?: boolean; mech?: boolean };
  germanHolds?: string[]; // Germany holds all of these places
  alliedHolds?: string[]; // the Allies hold all of these places
  unitOnMap?: string | string[]; // this unit (each of these units) is on the map
  notSurrendered?: string; // this nation is still in the war
  surrendered?: string; // this nation is out of the war
  turnFrom?: number; // only from this turn
  turnTo?: number; // only up to this turn
}

export interface CardOption { label: string; blurb: string; effects: PlanEffect[]; historical?: boolean; aiWeight?: number }
export interface CardDef {
  id: string;
  side: Side;
  title: string;
  date: string;
  window: [number, number];
  situation: string;
  options: [CardOption, CardOption];
  history?: string;
  when?: CardWhen; // fires when this holds (and the coded trigger, if the card has one)
}

// A timed rule change from a plan or card, kept in the game state.
export type Intent = 'bold' | 'cautious';
// An arrow order: these units head for the target, in the commander's chosen style, until they arrive.
export interface Arrow { id: string; side: Side; unitIds: string[]; target: Hex; intent: Intent; turn: number; stalled?: string }

export interface Mod {
  kind: 'orderCost' | 'freeOrder' | 'blockOrder' | 'cpBase' | 'columnShift' | 'focusBonus' | 'freeze' | 'noAttack' | 'keepOut' | 'moveBonus' | 'surrenderNeed' | 'surrenderBonus' | 'placeVp';
  side: Side;
  from: number;
  to: number;
  label: string;
  id?: string; // order id, place or nation
  amount?: number;
  at?: Hex[]; // area centres
  radius?: number;
  filter?: UnitFilter;
  defence?: boolean;
  mayAttack?: boolean;
  hexes?: string[]; // keepOut: the hex keys units may not enter or attack into
}

export interface Surrender {
  nation: string;
  name: string;
  cities: string[]; // the country gives up when the Germans hold `need` of these
  need: number;
  vp: number; // points to Germany when it happens
  notBefore?: number; // never before this turn (unless forced by a card)
  // Or: the Germans hold all of `cities` and have held a Channel port (`ports`) for `turns` turns: the army is cut off
  // from France (Belgium, 28 May 1940: three turns after the Germans reached the sea at Abbeville).
  cutOff?: { cities: string[]; ports: string[]; turns: number };
  // The map's country letter (map.country) for this nation: on surrender its ground passes to German control (supply only), except
  // hexes Allied units stand on (German units there are relieved: 7th Air Division at Rotterdam, 14 May 1940).
  ground?: string;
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
  traits?: Trait[];
  arms?: ArmsSlot[];
  defenceOrder?: DefenceOrder; // Stand fast: stays put and loses steps instead of retreating
  hexesMoved?: number; // hexes moved during its side's current turn (Fuel-hungry, command delay)
  heldLastTurn?: boolean; // did not move during its side's last turn (fire plans)
  preparing?: { hex: Hex; turn: number }; // declared a Prepared attack on this hex, on this turn
  wear?: number; // tanks and motorised: turns of attacking without a rest (worn out at the limit)
  blooded?: boolean; // already promoted once for winning against the odds
  garrison?: string; // a holding force detached from this unit: holds ground, can't attack
  lostTurn?: number; // headquarters: turn it was found destroyed
  rebuilt?: boolean; // headquarters: already rebuilt once
  standFastLoss?: string; // "turn-side" of the enemy turn in which Stand fast last cost it a step (loss cap)
  // Known-results mode: hidden reserve. reserveSet: the turn its owner put it in reserve (it holds still until
  // released or committed). reserveSpotted: the enemy has found it (air recon, a probe).
  reserveSet?: number;
  reserveSpotted?: boolean;
  reserveMoves?: number; // moves it had when put in reserve this turn (given back if released the same turn)
}

export interface LogEntry {
  turn: number;
  side: Side;
  text: string;
  tag?: 'signature' | 'reserve' | 'hq'; // round 11d: the computer commander's signature move fired (text names it); 'reserve': a hidden reserve joined a defence
  // With tag 'reserve': which reserve joined which defence, from where. hidden: the attacker had not spotted it.
  reserve?: { unitId: string; defenderId: string; from: Hex; at: Hex; hidden: boolean };
  commander?: string; // with tag 'signature': the commander's id
}

// A unit's service record (round 11b): attacks it took part in, how many hurt or moved the defender, the enemy steps
// those attacks cost (each attacker is credited with the whole attack), its own steps lost in combat, the places it
// captured (names, first capture each) and the rivers it crossed.
export interface UnitStats { attacks: number; wins: number; stepsDealt: number; stepsLost: number; cities: string[]; crossings: number }

// Game options chosen on the start screen (round 11b).
export interface GameOptions {
  steadyLuck?: boolean; // a side's attack at 4+ good results in 6 can't fail twice running (default: on for Easy)
  whatIfs?: string[]; // round 11d: ids of scenario.whatIfs in play (default none)
  commanders?: Partial<Record<Side, string>>; // round 11d: commander id per side (default scenario.sides[side].commander)
  combat?: CombatMode; // 'known': known results and hidden reserves (default 'dice')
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
  plans?: Partial<Record<Side, string>>; // each side's secret opening plan
  planRevealed?: Partial<Record<Side, boolean>>;
  objectives?: (Objective & { side: Side; source: string; done?: 'won' | 'failed' })[];
  bonus?: { side: Side; points: number; label: string }[]; // plan and card points
  mods?: Mod[];
  later?: { side: Side; turn: number; effects: PlanEffect[]; label: string }[];
  cardsSeen?: string[];
  cardChoices?: { id: string; side: Side; option: number; turn: number }[];
  pendingCard?: string; // a card waiting for the side to move to choose
  pocketedIds?: string[];
  arrows?: Arrow[];
  revealed?: string[]; // units whose traits the enemy has found out (probe, attack, a turn in contact)
  orderSeen?: string[]; // units whose defence order the enemy can see until their next turn
  arrowSeq?: number;
  // How each side fought: attacks by style, total luck (roll − 3.5), odds steps by kind of factor, and per turn.
  fought?: Partial<Record<Side, { hasty: number; prepared: number; probe: number; luck: number; n: number; kinds: Record<string, number>; turn: Record<number, { n: number; up: number; down: number; luck: number }> }>>;
  halfStartOwners?: Record<string, Side>; // place owners when the side to move began its turn (last-move rule)
  forceSurrender?: string[]; // nations a card makes give up at once
  aiMemory?: Record<string, { hex: Hex; turn: number }>; // computer's last sightings of enemy units
  ai?: { side: Side; difficulty: 'easy' | 'normal' | 'hard' }; // the computer plays this side
  // Round 11b.
  options?: GameOptions;
  seed?: number; // the game's seed: with it, luck comes from separate per-side streams (see rng.ts). Older saves have none.
  rngCount?: Record<string, number>; // draws taken so far from each stream ("german:combat" ...)
  // Commander play: the operations each side's staff runs, and the units held back as the staff reserve (not the hidden
  // reserves of reserves.ts). Set by the screens; the engine never sets them.
  ops?: Operation[];
  staffReserve?: Partial<Record<Side, string[]>>;
  hqDown?: string[]; // headquarters whose loss (destroyed or cut off) has been announced, so it is said once
  knownAcc?: Record<string, number>; // known results: running chance totals per side and kind (rng.ts knownChance)
  luckStreak?: Partial<Record<Side, number>>; // steady luck: good-odds attacks in a row that failed
  ordersUsed?: Record<string, number>; // initiative id -> times played this game
  scriptRolls?: number[]; // indexes of scenario.script.rolls already used
  signatures?: { side: Side; commander: string; turn: number }[]; // round 11d: signature moves that fired (once per game each)
  pursuit?: { hex: Hex; left: number; side: Side; turn: number; from?: Hex }; // known mode: a Broken result's pursuit, from the vacated hex
  aiAim?: { places: string[]; until: number }; // a card's order to the German computer (card effect aiAim)
  unitStats?: Record<string, UnitStats>; // unit id -> its service record (older saves: missing, read as {}) // one char per hex (row * cols + col): g german, a allied, - none
}

// Commander play ("Command the front"): an operation is a job, a target and how hard to push, run by the staff (ai-staff.ts).
export type OpJob = 'breakthrough' | 'pin' | 'take' | 'hold' | 'fallBack';
export type Push = 'careful' | 'steady' | 'allout';
// When it starts: now, or on a given turn (Rob 2026-12-07: no links between arrows).
export type OpWhen = { kind: 'now' } | { kind: 'turn'; turn: number };

export interface Operation {
  id: string;
  side: Side;
  job: OpJob;
  // A place name, a hex, or 'auto': the staff picks the target each turn (the computer's own plan, re-aimed as it goes).
  target: string | Hex | 'auto';
  unitIds: string[];
  push: Push;
  when?: OpWhen; // default: now
  until?: number; // last turn the operation runs; after it, its units hold
  support?: string[]; // order ids the staff may spend for it (not used yet)
  main?: boolean; // the side's main effort
  name?: string; // codename, text only
}
