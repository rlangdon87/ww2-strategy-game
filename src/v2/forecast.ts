// What the economy will give next season, before the player commits: the income forecast line by line, the three
// mobilisation levels side by side, and the race against the Axis of December 1941. A view for the economy layer of the
// Europe map (design: https://claude.ai/artifact/YNwHyP5mKXDM4AyCuuZ4pL). E1 changes no rule: every number here comes
// from the same functions the season loop uses (economy.ts incomeFor, season.ts industryOfSide).
import { economicCards, playCard } from './cards';
import { canChangeMobilisation, incomeFor } from './economy';
import { industryOfSide, type World } from './season';
import { activeMajors, regionSide } from './state';
import type { CampaignState, CardOptionId, Mobilisation } from './types';

export interface ForecastLine {
  id: 'home' | 'occupied' | 'iron' | 'imports' | 'tribute' | 'neutrals' | 'cards';
  label: string;
  /** Industry points, after the mobilisation share. Negative for a loss. */
  value: number;
}

export interface IncomeForecast {
  nation: string;
  mobilisation: Mobilisation;
  /** Non-zero lines only; they add up to `total` exactly. */
  lines: ForecastLine[];
  total: number;
  /** The bank once this income arrives (unspent points carry over). */
  bankAfter: number;
  /** The same total in infantry armies, the unit the map counts in. */
  armies: number;
}

const LEVELS: Mobilisation[] = ['peace', 'war', 'total'];

/** The coming season's income for a major power, at its current mobilisation or at the one given. Ignores this
 *  season's events (they are not known in advance). A switch to total war pays only part of its gain in the first
 *  season; `ramped` asks for the season after, when it pays in full. */
export function forecastIncome(world: World, state: CampaignState, nationId: string, mobilisation?: Mobilisation, ramped = false): IncomeForecast {
  const { map, rules, scenario } = world;
  const nation = state.nations[nationId];
  const level = mobilisation ?? nation.mobilisation;
  const switching = level === 'total' && nation.mobilisation !== 'total';
  const totalSince = switching ? state.turn - (ramped ? 1 : 0) : ramped ? undefined : nation.totalSince;
  const view: CampaignState = level === nation.mobilisation && totalSince === nation.totalSince
    ? state
    : { ...state, nations: { ...state.nations, [nationId]: { ...nation, mobilisation: level, totalSince } } };
  const inc = incomeFor(view, map, rules, scenario, nationId);

  // Split the rounded base over home, occupied and the iron loss; the rounding remainder goes to home.
  const occupied = Math.round(inc.occupiedIndustry * inc.share);
  const iron = -Math.round(inc.ironPenalty * inc.share);
  const home = inc.base - occupied - iron;
  const lines: ForecastLine[] = [
    { id: 'home' as const, label: 'Home industry', value: home },
    { id: 'occupied' as const, label: 'Occupied lands', value: occupied },
    { id: 'iron' as const, label: 'Swedish ore cut', value: iron },
    { id: 'imports' as const, label: 'Imports by sea', value: inc.imports },
    { id: 'tribute' as const, label: 'Tribute from the beaten', value: inc.tribute },
    { id: 'neutrals' as const, label: 'Neutrals leaning your way', value: inc.neutrals },
    { id: 'cards' as const, label: 'Economic cards', value: inc.cards },
  ].filter((l) => l.value !== 0);

  return {
    nation: nationId,
    mobilisation: level,
    lines,
    total: inc.total,
    bankAfter: (rules.carryOverIP ? nation.bank : 0) + inc.total,
    armies: Math.floor(inc.total / rules.costs.infantry),
  };
}

export interface MobilisationOption {
  level: Mobilisation;
  current: boolean;
  /** False when the rules forbid the change this season (total war steps down only after a victory). */
  allowed: boolean;
  why?: string;
  total: number;
  /** Against the current level's total. */
  change: number;
  /** The season after, once total war pays in full (the same as total at the other levels). */
  later: number;
  /** National will lost each season at this level, and the extra loss while losing without a victory. */
  willCost: number;
  willCostIfLosing: number;
  /** Will lost once on moving up to this level (0 if already there). */
  willCostOnSwitch: number;
  /** Extra will lost for every Major offensive lost at this level. */
  lostMajorExtraWill: number;
}

/** The three mobilisation levels for a major power, with what each gives next season and what it costs. */
export function mobilisationOptions(world: World, state: CampaignState, nationId: string): MobilisationOption[] {
  const nation = state.nations[nationId];
  const now = forecastIncome(world, state, nationId).total;
  const won = !!state.flags[`won:${nationId}`];
  const atWar = nation.alignment !== 'neutral';
  return LEVELS.map((level) => {
    const allowed = canChangeMobilisation(nation.mobilisation, level, won, atWar);
    const m = world.rules.mobilisation[level];
    const total = forecastIncome(world, state, nationId, level).total;
    const why = level === 'peace' && atWar ? 'At war: peace is no longer a choice' : 'Total war can only be stepped down after a victory';
    return {
      level,
      current: level === nation.mobilisation,
      allowed,
      ...(allowed ? {} : { why }),
      total,
      change: total - now,
      later: level === 'total' ? forecastIncome(world, state, nationId, level, true).total : total,
      willCost: m.willCost ?? 0,
      willCostIfLosing: m.willCostIfLosing ?? 0,
      willCostOnSwitch: level === nation.mobilisation ? 0 : m.willCostOnSwitch ?? 0,
      lostMajorExtraWill: m.lostMajorExtraWill ?? 0,
    };
  });
}

export interface HistoryRace {
  /** Industry the Axis holds now, and what it held in December 1941. */
  axisIndustry: number;
  historical: number;
  /** Axis minus history. */
  gap: number;
  /** As the campaign would end if it ended now: ahead wins for the Axis, behind for the Allies, level is a draw. */
  verdict: 'ahead' | 'level' | 'behind';
  /** Seasons still to play, the coming one included. */
  seasonsLeft: number;
  /** Regions the Axis held in December 1941 but does not hold now, richest first. */
  missing: string[];
  /** Industrial regions the Axis holds now that it never held in 1941, richest first. */
  beyond: string[];
}

/** The race bar at the top of the Europe map: the Axis against its own history. */
export function historyRace(world: World, state: CampaignState): HistoryRace {
  const { map, rules, scenario } = world;
  const axisIndustry = industryOfSide(state, map, 'axis');
  const hist = new Set(scenario.historicalAxisRegions1941);
  const industry = (id: string) => map.regions[id]?.industry ?? 0;
  const historical = [...hist].reduce((t, r) => t + industry(r), 0);
  const gap = axisIndustry - historical;
  const margin = rules.victory.drawMargin;
  const richest = (a: string, b: string) => industry(b) - industry(a) || a.localeCompare(b);
  return {
    axisIndustry,
    historical,
    gap,
    verdict: gap > margin ? 'ahead' : gap < -margin ? 'behind' : 'level',
    seasonsLeft: Math.max(0, rules.campaign.turns - state.turn + 1),
    missing: [...hist].filter((r) => map.regions[r] && regionSide(state, r) !== 'axis' && industry(r) > 0).sort(richest),
    beyond: map.regionIds.filter((r) => !hist.has(r) && regionSide(state, r) === 'axis' && industry(r) > 0).sort(richest),
  };
}

export interface CardPreview {
  option: CardOptionId;
  label: string;
  text: string;
  /** Change to this season's income for every power it touches (both sides), in IP. */
  income: Record<string, number>;
}

/** What each option of an economic card does to this season's income, for the card pop-up. */
export function previewCard(world: World, state: CampaignState, cardId: string): CardPreview[] {
  const card = economicCards.find((c) => c.id === cardId);
  if (!card) return [];
  const majors = activeMajors(state);
  const base = Object.fromEntries(majors.map((n) => [n, forecastIncome(world, state, n).total]));
  return (['a', 'b'] as CardOptionId[]).map((option) => {
    const after = structuredClone(state);
    playCard(world, after, card, option);
    const income: Record<string, number> = {};
    for (const n of majors) {
      const d = forecastIncome(world, after, n).total - base[n];
      if (d !== 0) income[n] = d;
    }
    return { option, label: card.options[option].label, text: card.options[option].text, income };
  });
}
