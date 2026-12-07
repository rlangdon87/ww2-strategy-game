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
  anyOf?: EventCondition[];
}

export interface CampaignEvent {
  id: string;
  text: string;
  from?: string;
  to?: string;
  if?: EventCondition;
  then: {
    join?: Record<string, 'axis' | 'allies'>;
    mobilise?: Record<string, string>;
    will?: Record<string, number>;
    flags?: Record<string, boolean>;
    /** Region id -> nation that takes it over without a fight (e.g. the Soviet Union and the Baltic states). */
    control?: Record<string, string>;
  };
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
  /** What happens to regions when a nation surrenders. */
  surrender?: Record<string, { occupy: string[]; text: string }>;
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
