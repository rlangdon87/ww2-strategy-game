// Typed access to scenario files such as src/v2/data/v2-start-1939.json.
import startJson from './data/v2-start-1939.json';

export interface MajorSetup {
  capital: string;
  mobilisation: string;
  will: number | null;
  capitalLostWill?: number;
  /** Share of every loss of will this power actually takes (default 1): a dictatorship's grip makes it slower to break. */
  willLossShare?: number;
  tradeWith?: string[];
}

export interface EventCondition {
  willAtMost?: Record<string, number>;
  status?: Record<string, 'active' | 'surrendered' | 'conquered'>;
  controls?: Record<string, string>;
  /** Nation id -> 'axis' | 'allies' | 'neutral'. */
  alignment?: Record<string, string>;
  flags?: Record<string, boolean>;
  /** Economic or crisis card -> the option that must have been picked at least once. */
  cardPlayed?: Record<string, 'a' | 'b'>;
  /** Stalin's trust in the pact (pips) at most / at least this (the politics layer; false without it). */
  trustAtMost?: number;
  trustAtLeast?: number;
  /** Neutral -> its lean at least / at most this many steps (+ Axis, - Allies); false once it has joined a side. */
  leanAtLeast?: Record<string, number>;
  leanAtMost?: Record<string, number>;
  anyOf?: EventCondition[];
}

export interface CampaignEvent {
  id: string;
  text: string;
  from?: string;
  to?: string;
  if?: EventCondition;
  /** Chance it happens each season it is due (default: certain). */
  chance?: number;
  /** With a chance: a failed roll ends it (a one-off moment such as a coup), instead of rolling again next season. */
  once?: boolean;
  /** The chance set by what the players did: the first entry whose condition holds replaces `chance` (crisis cards). */
  chances?: { if: EventCondition; chance: number }[];
  then: {
    join?: Record<string, 'axis' | 'allies'>;
    mobilise?: Record<string, string>;
    will?: Record<string, number>;
    flags?: Record<string, boolean>;
    /** Region id -> nation that takes it over without a fight (e.g. the Soviet Union and the Baltic states). */
    control?: Record<string, string>;
    /** Neutral -> steps its lean moves (+ toward the Axis, - toward the Allies). */
    lean?: Record<string, number>;
  };
}

/** A nation's terms when it surrenders. Its armies and fleets leave the war; regions it had taken go back. */
export interface SurrenderTerms {
  /** Home regions the enemy that beat it occupies (France's north and Atlantic coast). */
  occupy: string[];
  text: string;
  /** Regions that pass to the enemy next door: the enemy power with most troops beside it (Italy's Libya and Albania). */
  toEnemyNextDoor?: string[];
  /** Regions ceded outright to a power still fighting (the Soviet Union's Brest-Litovsk peace). */
  cede?: Record<string, string>;
  /** An ally that takes over the rest of its home regions if it has troops in or next to them (Germany in Italy). */
  occupiedBy?: { nation: string; text: string; /** When the ally cannot step in: the rest leaves the war. */ otherwise?: string };
}

/** A favour a leaning neutral gives the side it leans to, once it is `steps` steps that way. */
export interface LeanFavour {
  side: 'axis' | 'allies';
  steps: number;
  text: string;
  /** Season it starts counting from (e.g. Turkish chrome from late 1941). */
  from?: string;
  /** Extra IP each season for this power while the favour holds. */
  income?: { nation: string; ip: number };
}

/** Stalin's trust in the pact (src/v2/politics.ts): a fuse that German moves burn. */
export interface TrustSetup {
  /** The power whose trust it is, and the power it trusts. */
  nation: string;
  partner: string;
  pips: number;
  start: number;
  why: string;
  /** At this many pips or fewer he is worried: he sends `goods` IP more a season and readies his army. */
  lowAt: number;
  goods: number;
  /** Share of strength the worried power defends at in the season it is attacked (instead of rules.combat.surpriseDefence). */
  readyDefence: number;
  /** Worried and warned (the warning flag set by Warn Stalin), it defends at this share. */
  warnedDefence: number;
  warnedFlag: string;
  /** The partner's trade agreement with this power: while it is paid in full, nothing burns the fuse. */
  agreement: string;
  /** Each burns one pip, once, the first season its condition holds. */
  burns: { id: string; if: EventCondition; text: string }[];
}

/** A neutral on a lean (src/v2/politics.ts). */
export interface LeanSetup {
  /** -3 (Allied) to +3 (Axis). */
  start: number;
  /** What its start reflects, in words (shown until something moves it). */
  why: string;
  /** Track limits (default -3 and 3). */
  min?: number;
  max?: number;
  /** Steps at which it joins that side (default rules.politics.joinAt); null = never by its lean alone. */
  joinAt?: number | null;
  favours?: LeanFavour[];
}

export interface Scenario {
  id: string;
  name: string;
  initiative: 'axis' | 'allies';
  majors: Record<string, MajorSetup>;
  nationStatus?: Record<string, 'active' | 'surrendered' | 'conquered'>;
  alignment?: Record<string, string>;
  control: Record<string, string>;
  /** Fort levels that differ from the map's fortress flag (e.g. the Westwall in the south). */
  forts?: Record<string, number>;
  flags?: Record<string, boolean>;
  /** Will lost by a nation when the enemy takes a key region (region -> nation -> points), e.g. the Meuse crossings. */
  willHits?: Record<string, Record<string, number>>;
  /** What happens to regions when a nation surrenders (asks for terms). */
  surrender?: Record<string, SurrenderTerms>;
  /** [nation, kind, strength, location] */
  units: [string, string, number, string][];
  garrisonDefault: number;
  garrisons: Record<string, number>;
  resources: {
    oil: {
      needs: string[];
      regions: string[];
      /**
       * Oilfields enemy bombers can hit: the powers that bomb, the air strength needed and the range in land steps from
       * the air base. A field is bombed in a season when that much of their air sits within range of it, in regions
       * they hold, and the field is held by the other side. It then sends no oil that season.
       */
      bombing?: Record<string, { by: string[]; minAir: number; range: number }>;
    };
    iron: { needs: string[]; regions: string[]; winterRoute: string; summerRoute: string };
  };
  events: CampaignEvent[];
  /** The politics layer: neutrals that lean between the sides. */
  politics?: { leans: Record<string, LeanSetup>; trust?: TrustSetup };
  ai: {
    neutralTargets: Record<string, { from: string; nations: string[] }[]>;
    /** Doctrine: AI nations that sit tight until a season (the Phoney War). */
    noAttacksBefore?: Record<string, string>;
    /** War aims: targets held by these nations are worth `weight` times more to the attacker, from a season on. */
    goals?: Record<string, { from?: string; to?: string; nations: string[]; weight: number }[]>;
  };
  historicalAxisRegions1941: string[];
}

export const start1939 = startJson as unknown as Scenario;
