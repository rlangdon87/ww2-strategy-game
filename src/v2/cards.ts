// Economic cards: the war's economic turning points as dated two-way choices (design:
// https://claude.ai/artifact/YNwHyP5mKXDM4AyCuuZ4pL). Data in data/economy-cards.json. A card is dealt at the start of
// a season, answered in that season's orders, and played after mobilisation and before income, so an income effect
// counts from the same season. The computer answers with the same cards (planCards).
import cardsJson from './data/economy-cards.json';
import { turnOf } from './calendar';
import { conditionMet } from './events';
import { hashRandom } from './random';
import type { Rules } from './rules';
import type { EventCondition } from './scenario';
import { landNeighbours } from './map';
import { landUnitsAt, sideOf } from './state';
import type { World } from './season';
import type { CampaignState, CardOptionId, EconomyState, LandKind, Side } from './types';

export type CardEffect =
  | { kind: 'income'; nation: string; amount: number; seasons: number }
  | { kind: 'reinforce'; nation: string; unit: LandKind; count: number; delay: number; near: string[] }
  | { kind: 'demobilise'; nation: string; unit: LandKind; count: number }
  | { kind: 'occupation'; of: string; share: number; step: number; min: number; max: number };

export interface CardOption {
  label: string;
  text: string;
  effects: CardEffect[];
}

export interface EconomicCard {
  id: string;
  name: string;
  /** The power that decides. */
  nation: string;
  repeat: 'once' | 'seasonal';
  /** Dealt ahead of other cards for the same power (default 0). */
  priority?: number;
  from?: string;
  to?: string;
  if?: EventCondition;
  question: string;
  default: CardOptionId;
  options: Record<CardOptionId, CardOption>;
  /** The computer's chance of picking option a. */
  ai: { a: number };
  history: string;
  source: string;
}

export const economicCards: EconomicCard[] = (cardsJson as unknown as { cards: EconomicCard[] }).cards;

export interface CardOffer {
  card: EconomicCard;
  nation: string;
  side: Side;
}

export function emptyEconomy(): EconomyState {
  return { played: {}, income: [], occupation: {} };
}

/** The campaign's economy state, created on first use (saves from before the economy layer have none). */
export function economyOf(state: CampaignState): EconomyState {
  state.economy ??= emptyEconomy();
  return state.economy;
}

function qualifies(state: CampaignState, card: EconomicCard): boolean {
  const n = state.nations[card.nation];
  if (!n?.major || n.status !== 'active' || sideOf(state, card.nation) === 'neutral') return false;
  if (card.from && state.turn < turnOf(card.from)) return false;
  if (card.to && state.turn > turnOf(card.to)) return false;
  const played = state.economy?.played[card.id] ?? [];
  if (card.repeat === 'once' && played.length) return false;
  if (played.some((p) => p.turn === state.turn)) return false;
  return conditionMet(state, card.if);
}

/** Cards dealt this season: at most one per power, the highest priority, then the one whose window closes first. */
export function cardsOnOffer(state: CampaignState, list: EconomicCard[] = economicCards): CardOffer[] {
  const deadline = (c: EconomicCard) => (c.to ? turnOf(c.to) : Infinity);
  const before = (x: EconomicCard, y: EconomicCard) => (x.priority ?? 0) - (y.priority ?? 0) || deadline(y) - deadline(x);
  const best = new Map<string, EconomicCard>();
  for (const card of list) {
    if (!qualifies(state, card)) continue;
    const held = best.get(card.nation);
    if (!held || before(card, held) > 0) best.set(card.nation, card);
  }
  return [...best.values()].map((card) => ({ card, nation: card.nation, side: sideOf(state, card.nation) as Side }));
}

/** Plays one option of a card on the state. Returns the line for the season report. */
export function playCard(world: World, state: CampaignState, card: EconomicCard, option: CardOptionId): string {
  const eco = economyOf(state);
  (eco.played[card.id] ??= []).push({ turn: state.turn, nation: card.nation, option });
  for (const e of card.options[option].effects) applyEffect(world, state, eco, card, e);
  return `${state.nations[card.nation].name}: ${card.options[option].label} (${card.name}).`;
}

function applyEffect(world: World, state: CampaignState, eco: EconomyState, card: EconomicCard, e: CardEffect): void {
  const { rules, map } = world;
  if (e.kind === 'income') {
    eco.income.push({ nation: e.nation, amount: e.amount, fromTurn: state.turn, untilTurn: state.turn + e.seasons - 1, card: card.id });
  } else if (e.kind === 'occupation') {
    eco.occupation[e.of] = { share: e.share, step: e.step, min: e.min, max: e.max, card: card.id };
  } else if (e.kind === 'demobilise') {
    // Strength points go home from the biggest army groups away from the enemy first, never below one point.
    const side = sideOf(state, e.nation);
    const quiet = (loc: string) => !landNeighbours(map, loc).some((r) => landUnitsAt(state, r).some((u) => sideOf(state, u.nation) !== side && sideOf(state, u.nation) !== 'neutral'));
    for (let i = 0; i < e.count; i++) {
      const unit = state.units
        .filter((u) => u.nation === e.nation && u.kind === e.unit && u.full > 1)
        .sort((a, b) => Number(quiet(b.location)) - Number(quiet(a.location)) || b.full - a.full || a.id.localeCompare(b.id))[0];
      if (!unit) break;
      unit.full -= 1;
      unit.strength = Math.min(unit.strength, unit.full);
    }
  } else {
    const where = e.near.find((r) => state.regions[r]?.controller === e.nation) ?? state.nations[e.nation].capital;
    if (!where) return;
    for (let i = 0; i < e.count; i++) {
      // Fill the emptiest army group of that kind in the named regions; a new one forms if none has room.
      const queued = (id: string) => state.builds.filter((b) => b.target === id).length;
      const target = state.units
        .filter((u) => u.nation === e.nation && u.kind === e.unit && e.near.includes(u.location) && u.full + queued(u.id) < rules.maxStrength[u.kind])
        .sort((a, b) => a.full + queued(a.id) - (b.full + queued(b.id)) || a.id.localeCompare(b.id))[0];
      state.builds.push({ nation: e.nation, kind: e.unit, location: target?.location ?? where, target: target?.id, readyTurn: state.turn + e.delay });
    }
  }
}

/** IP from economic cards a nation gets this season (negative for a cost). */
export function cardIncome(state: CampaignState, nationId: string): number {
  return (state.economy?.income ?? [])
    .filter((x) => x.nation === nationId && x.fromTurn <= state.turn && state.turn <= x.untilTurn)
    .reduce((t, x) => t + x.amount, 0);
}

/** Share of an occupied region's industry its occupier draws, by the region's home nation. */
export function occupiedShare(state: CampaignState, rules: Rules, homeNation: string): number {
  return state.economy?.occupation[homeNation]?.share ?? rules.occupiedIndustryShare;
}

/** End of season: plundered output runs down, harnessed output grows. */
export function stepOccupation(state: CampaignState): void {
  for (const o of Object.values(state.economy?.occupation ?? {})) {
    o.share = Math.round(Math.min(o.max, Math.max(o.min, o.share + o.step)) * 100) / 100;
  }
}

/** The computer's answers to the cards it is dealt: each card's own odds, drawn from the seed. */
export function planCards(world: World, state: CampaignState, side: Side, list: EconomicCard[] = economicCards): Record<string, CardOptionId> {
  const out: Record<string, CardOptionId> = {};
  for (const offer of cardsOnOffer(state, list)) {
    if (offer.side !== side) continue;
    out[offer.card.id] = hashRandom(state.seed, `card:${offer.card.id}:${state.turn}`) < offer.card.ai.a ? 'a' : 'b';
  }
  return out;
}
