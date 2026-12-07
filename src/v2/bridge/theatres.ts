// Battle theatres: which Major offensives open a zoom-in battle, and which army groups take part.
// Design: https://claude.ai/artifact/F9nW9hVD3u6QqL1NSzqSe9
import theatreData from '../data/theatres.json';
import { turnOf } from '../calendar';
import { isLand, regionSide, sideOf } from '../state';
import type { World } from '../season';
import type { BattleRequest, CampaignState, SeasonName, Side, Unit } from '../types';

export type BattleSide = 'german' | 'allied';

export interface Theatre {
  id: string;
  name: string;
  /** Battle template id (see bridge/battles.ts). */
  battle: string;
  attacker: string;
  defender: string;
  regions: string[];
  staging: string[];
  airFrom?: Partial<Record<Side, string[]>>;
  from: string;
  to: string;
  requires: { active?: string[]; notHeldByAttacker?: string[] };
  /** Battle nation code -> campaign nation. */
  nations: Record<string, string>;
  /** Battle side -> campaign side. */
  sides: Record<BattleSide, Side>;
  baseline: Record<string, number>;
  airBaseline: Record<Side, number>;
  /** Added to strength and baseline before dividing, so small armies don't swing wildly. */
  scaleSmoothing?: number;
  scaleLimits: [number, number];
  /** Defender's will moves the armistice line by pointsPerWill per point from baseline, within range. */
  will: { nation: string; baseline: number; pointsPerWill: number; range: [number, number] };
  /**
   * Share of the points of cities the attacker already holds when the battle starts that count toward its score (the
   * battle's score only counts cities taken during it). Lowers every score line by that many points.
   */
  bankedShare?: number;
  /** Combat mode for computer-played battles and the outcome tables: the battle game's default ('known' from round 11.1). */
  combat?: 'dice' | 'known';
  /** Computer settings per battle side for computer-played battles and the outcome tables. */
  computer: Record<BattleSide, 'easy' | 'normal' | 'hard'>;
  oilShort?: { mechMove: number };
  keyPlaces: Record<string, string[]>;
  pockets: { unitsPerWill: number; maxWill: number };
  /** With an armistice: who sails home, and what share of their troops still fighting in supply gets away too. */
  shipHome?: { nation: string; to: string; survivorsShare?: number };
  /** [day, month] each season's battle starts. */
  startDates: Record<SeasonName, [number, number]>;
  turnDays: number;
}

export const theatres: Theatre[] = (theatreData as unknown as { theatres: Theatre[] }).theatres;

/** The theatre a Major offensive opens, or null when it is fought with the quick dice roll. */
export function theatreFor(state: CampaignState, req: BattleRequest, list: Theatre[] = theatres): Theatre | null {
  for (const th of list) {
    if (req.nation !== th.attacker || !th.regions.includes(req.target)) continue;
    if (state.turn < turnOf(th.from) || state.turn > turnOf(th.to)) continue;
    if ((th.requires.active ?? []).some((n) => state.nations[n]?.status !== 'active')) continue;
    if ((th.requires.notHeldByAttacker ?? []).some((r) => regionSide(state, r) === req.side)) continue;
    return th;
  }
  return null;
}

export interface TheatreForces {
  /** Land army groups per side that take part. */
  land: Record<Side, Unit[]>;
  /** Air units per side within reach. */
  air: Record<Side, Unit[]>;
  /** Campaign land strength per nation (only nations the battle knows). */
  strength: Record<string, number>;
}

/** Army groups that fight in the theatre: the attacker's in the staging regions and its held theatre regions,
 *  the defenders' in the theatre regions (including neutrals that the battle invades). */
export function theatreForces(world: World, state: CampaignState, th: Theatre, attackerSide: Side): TheatreForces {
  const known = new Set(Object.values(th.nations));
  const defSide: Side = attackerSide === 'axis' ? 'allies' : 'axis';
  const land: Record<Side, Unit[]> = { axis: [], allies: [] };
  const air: Record<Side, Unit[]> = { axis: [], allies: [] };
  const strength: Record<string, number> = {};
  const attackerGround = new Set([...th.staging, ...th.regions.filter((r) => regionSide(state, r) === attackerSide)]);
  const defenderGround = new Set(th.regions.filter((r) => regionSide(state, r) !== attackerSide));
  const airGround: Record<Side, Set<string>> = {
    [attackerSide]: new Set([...attackerGround, ...(th.airFrom?.[attackerSide] ?? [])]),
    [defSide]: new Set([...defenderGround, ...(th.airFrom?.[defSide] ?? [])]),
  } as Record<Side, Set<string>>;
  for (const u of state.units) {
    if (!known.has(u.nation) || u.strength <= 0 || !(u.location in world.map.regions)) continue;
    const al = sideOf(state, u.nation);
    if (u.kind === 'air') {
      const side = al === 'neutral' ? defSide : al;
      if (airGround[side].has(u.location)) air[side].push(u);
      continue;
    }
    if (!isLand(u)) continue;
    if (al === attackerSide && attackerGround.has(u.location)) land[attackerSide].push(u);
    else if (al !== attackerSide && defenderGround.has(u.location)) land[defSide].push(u);
    else continue;
    strength[u.nation] = (strength[u.nation] ?? 0) + u.strength;
  }
  return { land, air, strength };
}
