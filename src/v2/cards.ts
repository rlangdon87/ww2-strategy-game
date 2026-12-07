// Economic cards: the war's economic turning points as dated two-way choices (design:
// https://claude.ai/artifact/YNwHyP5mKXDM4AyCuuZ4pL). Data in data/economy-cards.json. A card is dealt at the start of
// a season, answered in that season's orders (one card a side), and played after mobilisation and before the season's
// events and income, so an income effect counts from the same season and a card can head off an event. The computer
// answers with the same cards (planCards).
import cardsJson from './data/economy-cards.json';
import crisisJson from './data/crisis-cards.json';
import { changeTrust } from './politics';
import { turnOf } from './calendar';
import { applyEventOutcome, conditionMet } from './events';
import { seasonOf } from './calendar';
import { hashRandom } from './random';
import type { Rules } from './rules';
import type { CampaignEvent, EventCondition } from './scenario';
import { landNeighbours } from './map';
import { enemyOf, landUnitsAt, sideOf } from './state';
import type { World } from './season';
import type { CampaignState, CardOptionId, EconomyState, LandKind, SeasonName, Side, StrategicMap, TradeAgreement } from './types';

export type CardEffect =
  | { kind: 'income'; nation: string; amount: number; seasons: number }
  | { kind: 'reinforce'; nation: string; unit: LandKind; count: number; delay: number; near: string[] }
  | { kind: 'demobilise'; nation: string; unit: LandKind; count: number }
  | {
    kind: 'agreement'; id: string; buyer: string; seller: string; imports: number; cost: number; sellerGain: number;
    seasons: number; suspendChance: number; shortage: number;
  }
  | { kind: 'event'; id: string; chance: number; delay: number; text: string; if?: EventCondition; then: CampaignEvent['then'] }
  | { kind: 'gold'; nation: string; amount: number }
  | { kind: 'fleetLosses'; nation: string; share: number }
  | { kind: 'noMajor'; nation: string; why: string }
  | { kind: 'evacuate'; nation: string; regions: number; share: number; leftBehind: number }
  | { kind: 'occupation'; of: string; share: number; step: number; min: number; max: number }
  /** Stalin's trust in the pact moves (the politics layer), if `if` holds. */
  | { kind: 'trust'; amount: number; why: string; if?: EventCondition };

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
  /** Crisis cards: the crisis this lever belongs to (each side may hold a lever on the same crisis). */
  crisis?: string;
  /** Crisis cards: who is who, in one line. */
  who?: string;
  repeat: 'once' | 'seasonal';
  /** Dealt ahead of other cards for the same power (default 0). */
  priority?: number;
  /** Dealt only in these seasons (default: any). */
  seasons?: SeasonName[];
  /** Dealt only while a power still has gold before Lend-Lease, or has industry the enemy threatens. */
  requires?: { goldBeforeLendLease?: string; threatenedIndustry?: string };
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
/** The politics layer's crisis cards (data/crisis-cards.json): same shape, one card per side's lever on a crisis. */
export const crisisCards: EconomicCard[] = (crisisJson as unknown as { cards: EconomicCard[] }).cards;
/** Every card the game deals: economic and crisis cards. */
export const allCards: EconomicCard[] = [...economicCards, ...crisisCards];

export interface CardOffer {
  card: EconomicCard;
  nation: string;
  side: Side;
  /**
   * The last season it can be answered: left unanswered, it plays its default (what really happened) this season.
   * A seasonal card, or a once card with no closing season, is always at its last chance.
   */
  last: boolean;
}

export function emptyEconomy(): EconomyState {
  return { played: {}, income: [], occupation: {} };
}

/** The campaign's economy state, created on first use (saves from before the economy layer have none). */
export function economyOf(state: CampaignState): EconomyState {
  state.economy ??= emptyEconomy();
  return state.economy;
}

function qualifies(world: World, state: CampaignState, card: EconomicCard): boolean {
  const n = state.nations[card.nation];
  if (!n?.major || n.status !== 'active' || sideOf(state, card.nation) === 'neutral') return false;
  if (card.from && state.turn < turnOf(card.from)) return false;
  if (card.to && state.turn > turnOf(card.to)) return false;
  if (card.seasons && !card.seasons.includes(seasonOf(state.turn).season)) return false;
  const played = state.economy?.played[card.id] ?? [];
  if (card.repeat === 'once' && played.length) return false;
  if (played.some((p) => p.turn === state.turn)) return false;
  const req = card.requires;
  if (req?.goldBeforeLendLease && (lendLeaseBegun(state) || (state.economy?.gold?.[req.goldBeforeLendLease] ?? 0) <= 0)) return false;
  if (req?.threatenedIndustry && !threatenedIndustry(world, state, req.threatenedIndustry).length) return false;
  return conditionMet(state, card.if);
}

function lastChance(state: CampaignState, card: EconomicCard): boolean {
  if (card.repeat === 'seasonal' || !card.to) return true;
  return state.turn >= turnOf(card.to);
}

/**
 * Cards due this season for every power at war, in the order the game lists them: the highest priority first, then
 * the one whose window closes first. Each side answers one of them; every other card goes as history did (its default)
 * when its window closes (see cardsToPlay).
 */
export function cardsOnOffer(world: World, state: CampaignState, list: EconomicCard[] = allCards): CardOffer[] {
  const deadline = (c: EconomicCard) => (c.repeat === 'seasonal' || !c.to ? state.turn : turnOf(c.to));
  return list
    .filter((card) => qualifies(world, state, card))
    .sort((x, y) => (y.priority ?? 0) - (x.priority ?? 0) || deadline(x) - deadline(y))
    .map((card) => ({ card, nation: card.nation, side: sideOf(state, card.nation) as Side, last: lastChance(state, card) }));
}

export interface CardPlay {
  offer: CardOffer;
  option: CardOptionId;
  /** Answered by its side this season (false: it went as history did). */
  chosen: boolean;
}

/**
 * The season's card step: each side's one answered card (the first in the offer's order, if a side sends more), then
 * every unanswered card at its last chance with its default. Returns the plays and the answers refused.
 */
export function cardsToPlay(offers: CardOffer[], answers: Partial<Record<Side, Record<string, CardOptionId>>>): { plays: CardPlay[]; refused: string[] } {
  const plays: CardPlay[] = [];
  const refused: string[] = [];
  const chosen = new Set<string>();
  for (const side of ['axis', 'allies'] as Side[]) {
    const wanted = answers[side] ?? {};
    for (const id of Object.keys(wanted)) {
      const offer = offers.find((o) => o.card.id === id);
      if (!offer || offer.side !== side) refused.push(`card ${id}: not dealt to you this season`);
    }
    const mine = offers.filter((o) => o.side === side && o.card.id in wanted && wanted[o.card.id] in o.card.options);
    if (mine[0]) {
      plays.push({ offer: mine[0], option: wanted[mine[0].card.id], chosen: true });
      chosen.add(mine[0].card.id);
    }
    for (const extra of mine.slice(1)) refused.push(`card ${extra.card.id}: one card a season (${mine[0].card.name} answered first)`);
  }
  for (const offer of offers) if (offer.last && !chosen.has(offer.card.id)) plays.push({ offer, option: offer.card.default, chosen: false });
  return { plays, refused };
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
  } else if (e.kind === 'agreement') {
    const list = (eco.agreements ??= []);
    // A new agreement replaces the last one between the same powers.
    for (const old of list.filter((a) => a.id === e.id && a.untilTurn >= state.turn)) endAgreement(state, old, state.turn - 1);
    list.push({
      id: e.id, card: card.id, buyer: e.buyer, seller: e.seller, imports: e.imports, cost: e.cost, sellerGain: e.sellerGain,
      suspendChance: e.suspendChance, shortage: e.shortage, fromTurn: state.turn, untilTurn: state.turn + e.seasons - 1,
    });
  } else if (e.kind === 'event') {
    if (e.delay <= 0) {
      if (conditionMet(state, e.if)) applyEventOutcome(state, map, e.then);
    } else {
      (eco.pending ??= []).push({ id: e.id, card: card.id, turn: state.turn + e.delay, chance: e.chance, text: e.text, if: e.if, then: e.then });
    }
  } else if (e.kind === 'fleetLosses') {
    // A share of every fleet's strength is lost, rounded to whole points, never below one point.
    for (const u of state.units.filter((x) => x.nation === e.nation && x.kind === 'fleet')) {
      const lost = Math.min(u.strength - 1, Math.round(u.strength * e.share));
      if (lost > 0) { u.strength -= lost; u.full -= lost; }
    }
  } else if (e.kind === 'trust') {
    if (conditionMet(state, e.if)) changeTrust(world, state, e.amount, e.why);
  } else if (e.kind === 'noMajor') {
    (eco.noMajor ??= []).push({ nation: e.nation, turn: state.turn, why: e.why });
  } else if (e.kind === 'gold') {
    const gold = (eco.gold ??= {});
    const amount = Math.min(e.amount, gold[e.nation] ?? 0);
    if (amount <= 0) return;
    gold[e.nation] -= amount;
    eco.income.push({ nation: e.nation, amount, fromTurn: state.turn, untilTurn: state.turn, card: card.id });
  } else if (e.kind === 'evacuate') {
    const list = (eco.evacuated ??= []);
    for (const region of threatenedIndustry(world, state, e.nation).slice(0, e.regions)) {
      list.push({ region, nation: e.nation, turn: state.turn, share: e.share, leftBehind: e.leftBehind, card: card.id });
    }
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
    const side = sideOf(state, e.nation);
    const where = e.near.find((r) => state.regions[r] && sideOf(state, state.regions[r].controller) === side) ?? state.nations[e.nation].capital;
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

/** Is a trade agreement in force this season: inside its dates, both powers still in the war, not at war with each other. */
export function agreementInForce(state: CampaignState, a: TradeAgreement): boolean {
  if (state.turn < a.fromTurn || state.turn > a.untilTurn) return false;
  const buyer = state.nations[a.buyer];
  const seller = state.nations[a.seller];
  if (buyer?.status !== 'active' || seller?.status !== 'active') return false;
  const side = sideOf(state, a.buyer);
  return side === 'neutral' || sideOf(state, a.seller) !== enemyOf(side);
}

/** What a trade agreement pays a nation this season. */
function agreementIncome(state: CampaignState, a: TradeAgreement, nationId: string): number {
  if (!agreementInForce(state, a)) return 0;
  if (a.buyer === nationId) return a.suspended ? -a.shortage : a.imports - a.cost;
  if (a.seller === nationId) return a.suspended ? 0 : a.sellerGain;
  return 0;
}

/** IP from economic cards a nation gets this season (negative for a cost). */
export function cardIncome(state: CampaignState, nationId: string): number {
  const income = (state.economy?.income ?? [])
    .filter((x) => x.nation === nationId && x.fromTurn <= state.turn && state.turn <= x.untilTurn)
    .reduce((t, x) => t + x.amount, 0);
  return income + (state.economy?.agreements ?? []).reduce((t, a) => t + agreementIncome(state, a, nationId), 0);
}

function endAgreement(state: CampaignState, a: TradeAgreement, lastTurn: number): void {
  a.untilTurn = Math.min(a.untilTurn, lastTurn);
  if (a.tradeCut) {
    const buyer = state.nations[a.buyer];
    if (buyer && !buyer.tradeWith.includes(a.seller)) buyer.tradeWith.push(a.seller);
    a.tradeCut = false;
  }
}

/** The suspended trade agreement between two powers this season, if there is one (for the lifelines view). */
export function suspendedAgreement(state: CampaignState, buyer: string, seller: string): TradeAgreement | undefined {
  return (state.economy?.agreements ?? []).find((a) => a.buyer === buyer && a.seller === seller && a.suspended && agreementInForce(state, a));
}

/**
 * Start of a season, after the scenario's events: cards' delayed events happen (or not, by their chance), expired
 * agreements give back the trade they cut, and a seller may suspend an agreement the buyer stalls on.
 * Returns lines for the season report.
 */
export function economySeasonStart(world: World, state: CampaignState): string[] {
  const eco = state.economy;
  if (!eco) return [];
  const notes: string[] = [];
  if (eco.lendLeaseTurn === state.turn) notes.push('The United States passes Lend-Lease: Britain no longer pays gold for its imports.');
  const due = (eco.pending ?? []).filter((p) => p.turn <= state.turn);
  eco.pending = (eco.pending ?? []).filter((p) => p.turn > state.turn);
  for (const p of due) {
    if (!conditionMet(state, p.if)) continue;
    if (hashRandom(state.seed, `event:${p.id}:${state.turn}`) >= p.chance) continue;
    applyEventOutcome(state, world.map, p.then);
    notes.push(p.text);
  }
  for (const a of eco.agreements ?? []) {
    if (a.tradeCut && (state.turn > a.untilTurn || !agreementInForce(state, a))) endAgreement(state, a, a.untilTurn);
    if (!agreementInForce(state, a) || a.suspended || a.suspendChance <= 0 || state.turn === a.fromTurn) continue;
    if (hashRandom(state.seed, `suspend:${a.id}:${state.turn}`) >= a.suspendChance) continue;
    a.suspended = true;
    const buyer = state.nations[a.buyer];
    if (buyer.tradeWith.includes(a.seller)) {
      buyer.tradeWith = buyer.tradeWith.filter((n) => n !== a.seller);
      a.tradeCut = true;
    }
    notes.push(`${state.nations[a.seller].name} suspends its deliveries to ${buyer.name}, which has fallen behind on its side of the trade.`);
  }
  return notes;
}

/** Share of an occupied region's industry its occupier draws, by the region's home nation. */
export function occupiedShare(state: CampaignState, rules: Rules, homeNation: string): number {
  return state.economy?.occupation[homeNation]?.share ?? rules.occupiedIndustryShare;
}

/**
 * End of season: plundered output runs down, harnessed output grows, and imports bought with gold before Lend-Lease
 * are paid for. Returns lines for the season report.
 */
export function economySeasonEnd(world: World, state: CampaignState): string[] {
  const eco = state.economy;
  if (!eco) return [];
  for (const o of Object.values(eco.occupation)) {
    o.share = Math.round(Math.min(o.max, Math.max(o.min, o.share + o.step)) * 100) / 100;
  }
  const notes: string[] = [];
  const g = world.rules.gold;
  if (g && eco.gold && !lendLeaseBegun(state)) {
    for (const [n, left] of Object.entries(eco.gold)) {
      if (left <= 0 || state.nations[n]?.status !== 'active') continue;
      eco.gold[n] = Math.max(0, left - g.importsCost);
      if (eco.gold[n] === 0) notes.push(`${state.nations[n].name} has spent the last of its gold: no more imports until Lend-Lease.`);
    }
  }
  return notes;
}

/** Why a power has no Major offensive this season because a card spent it, or undefined. */
export function majorSpent(state: CampaignState, nationId: string): string | undefined {
  return state.economy?.noMajor?.find((x) => x.nation === nationId && x.turn === state.turn)?.why;
}

/** Has Lend-Lease begun (imports no longer cost gold)? */
export function lendLeaseBegun(state: CampaignState): boolean {
  const t = state.economy?.lendLeaseTurn;
  return t !== undefined && state.turn >= t;
}

/** The season Lend-Lease begins in this campaign, drawn from its seed between the rules' two seasons. */
export function drawLendLease(rules: Rules, seed: number): number | undefined {
  if (!rules.gold) return undefined;
  const [a, b] = rules.gold.lendLease.map(turnOf);
  return a + Math.floor(hashRandom(seed, 'lend-lease') * (b - a + 1));
}

/** Does a power's gold buy its imports this season? (Always, without the gold rule or once Lend-Lease has begun.) */
export function importsPaid(state: CampaignState, nationId: string): boolean {
  const gold = state.economy?.gold?.[nationId];
  return gold === undefined || lendLeaseBegun(state) || gold > 0;
}

/**
 * A power's home regions with industry that the enemy can reach next season (enemy-held next door, or enemy armies
 * next door), richest first, leaving out those already evacuated.
 */
export function threatenedIndustry(world: World, state: CampaignState, nationId: string): string[] {
  const side = sideOf(state, nationId);
  if (side === 'neutral') return [];
  const enemy = enemyOf(side);
  const gone = new Set((state.economy?.evacuated ?? []).map((e) => e.region));
  const { map } = world;
  return map.regionIds
    .filter((id) => map.regions[id].nation === nationId && state.regions[id].controller === nationId && map.regions[id].industry > 0 && !gone.has(id))
    .filter((id) => landNeighbours(map, id).some((r) => sideOf(state, state.regions[r].controller) === enemy
      || landUnitsAt(state, r).some((u) => sideOf(state, u.nation) === enemy)))
    .sort((a, b) => map.regions[b].industry - map.regions[a].industry || a.localeCompare(b));
}

/** What a region's industry pays whoever holds it, after any evacuation (the map's figure otherwise). */
export function regionIndustry(map: StrategicMap, state: CampaignState, regionId: string): number {
  const base = map.regions[regionId].industry;
  const ev = state.economy?.evacuated?.find((e) => e.region === regionId);
  if (!ev) return base;
  return state.turn === ev.turn ? 0 : base * ev.leftBehind;
}

/** Industry a power draws from factories it moved east, from the season after they moved. */
export function relocatedIndustry(map: StrategicMap, state: CampaignState, nationId: string): number {
  return (state.economy?.evacuated ?? [])
    .filter((e) => e.nation === nationId && state.turn > e.turn)
    .reduce((t, e) => t + map.regions[e.region].industry * e.share, 0);
}

/**
 * The computer's card: for each card due, its own odds say which option it wants (drawn once a campaign for a once card,
 * every season for a seasonal one). It answers the first card, in the game's order, where that differs from what
 * really happened; every other card goes as history did. `forced` options (the sims' duels) are answered first.
 */
export function planCards(world: World, state: CampaignState, side: Side, list: EconomicCard[] = allCards, forced: Record<string, CardOptionId> = {}): Record<string, CardOptionId> {
  const mine = cardsOnOffer(world, state, list).filter((o) => o.side === side);
  const push = mine.find((o) => forced[o.card.id] && forced[o.card.id] !== o.card.default);
  if (push) return { [push.card.id]: forced[push.card.id] };
  for (const offer of mine) {
    if (forced[offer.card.id]) continue;
    const label = offer.card.repeat === 'seasonal' ? `card:${offer.card.id}:${state.turn}` : `card:${offer.card.id}`;
    const want: CardOptionId = hashRandom(offer.card.repeat === 'seasonal' ? state.seed : state.startSeed ?? state.seed, label) < offer.card.ai.a ? 'a' : 'b';
    if (want !== offer.card.default) return { [offer.card.id]: want };
  }
  return {};
}
