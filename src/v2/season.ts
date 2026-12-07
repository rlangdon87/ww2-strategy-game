// The season loop. One call plays one season (three months) for both sides:
//   1 events  2 mobilisation  3 income  4 new units arrive  5 spending
//   6 operations (initiative side first: moves, then attacks)  7 resolve (supply, will, surrender, victory)
// It never touches the UI, so whole campaigns can run headless in tests and sims.
import { nextRandom } from '../engine/rng';
import { seasonOf, turnOf } from './calendar';
import { applyLosses, battleOdds, defenceMultiplier, forcePower, isWin, resultBand, weatherFactor } from './combat';
import { applyPurchase, canChangeMobilisation, deployBuilds, incomeFor, resourceAccess } from './economy';
import { landNeighbours } from './map';
import { overlandReach, seaReach, zoneReach } from './movement';
import { activeMajors, enemyOf, heldRegions, isLand, landUnitsAt, regionSide, sideOf, unitById } from './state';
import { suppliedRegions } from './supply';
import type { Rules } from './rules';
import type { Scenario, SurrenderTerms } from './scenario';
import { applyEventOutcome, changeWill, conditionMet, eventChance } from './events';
import { politicsSeasonEnd, surpriseDefence } from './politics';
import { hashRandom } from './random';
import { cardsOnOffer, cardsToPlay, economySeasonEnd, economySeasonStart, majorSpent, playCard, type CardOffer } from './cards';
import type {
  Alignment, Attack, BattleOutcome, BattleReport, BattleRequest, CampaignState, Move, ResultBand, SeasonReport, Side, SideOrders, StrategicMap, Unit,
} from './types';

export interface World {
  map: StrategicMap;
  rules: Rules;
  scenario: Scenario;
  /** The battle bridge: fights a Major offensive as a zoom-in battle. Returns null to use the quick dice roll. */
  battle?: BattleResolver;
}

/** Called for every Major offensive. Must not change the state it is given. */
export type BattleResolver = (world: World, state: CampaignState, request: BattleRequest) => BattleOutcome | null;

/** Each side's orders. `neutral` is spending only, for major powers not yet at war (Italy, the Soviet Union). */
export type Orders = Partial<Record<Side | 'neutral', SideOrders>>;

/** Plays one season and returns the new state. The input state is not changed. */
export function runSeason(world: World, input: CampaignState, orders: Orders): CampaignState {
  if (input.over) return input;
  const state: CampaignState = structuredClone(input);
  const ctx = new SeasonContext(world, state);
  ctx.run(orders);
  return state;
}

class SeasonContext {
  readonly report: SeasonReport;
  /** Nations that won / lost a battle or a region this season. */
  private won = new Set<string>();
  private losing = new Set<string>();
  private acted = new Set<string>();
  /** Nations dragged into the war this season: caught by surprise. */
  private surprised = new Set<string>();

  constructor(private world: World, private state: CampaignState) {
    const info = seasonOf(state.turn);
    this.report = {
      turn: state.turn, label: info.label, income: {}, spent: {}, battles: [], events: [], rejected: [], will: {}, resources: {},
    };
  }

  private random(): number {
    const r = nextRandom(this.state.seed);
    this.state.seed = r.seed;
    return r.value;
  }

  run(orders: Orders): void {
    const { scenario } = this.world;
    // Cards are dealt and played on the state the players saw when they wrote their orders, before this season's
    // events, so a crisis card can head off the event it is about.
    const offers = cardsOnOffer(this.world, this.state);
    for (const side of ['axis', 'allies'] as Side[]) this.setMobilisation(side, orders[side]?.mobilisation);
    this.playCards(offers, orders);
    this.fireEvents();
    this.report.events.push(...economySeasonStart(this.world, this.state));
    this.collectIncome();
    this.report.events.push(...deployBuilds(this.state));
    for (const side of ['axis', 'allies'] as Side[]) this.spend(side, orders[side]);
    this.spend('neutral', orders.neutral);
    const first = scenario.initiative;
    for (const side of [first, enemyOf(first)]) {
      this.moveAll(side, orders[side]?.moves ?? []);
      this.attackAll(side, orders[side]?.attacks ?? []);
    }
    this.resolve();
    // Once the campaign is decided, nobody changes sides any more (the result counts the map as it stands).
    if (!this.state.over) this.report.events.push(...politicsSeasonEnd(this.world, this.state, this.report));
    this.report.events.push(...economySeasonEnd(this.world, this.state));
    this.state.reports.push(this.report);
    if (!this.state.over) this.state.turn += 1;
  }

  // ---------- 1 events ----------

  private fireEvents(): void {
    const s = this.state;
    for (const e of this.world.scenario.events) {
      if (s.eventsFired.includes(e.id)) continue;
      if (e.from && s.turn < turnOf(e.from)) continue;
      if (e.to && s.turn > turnOf(e.to)) continue;
      if (!conditionMet(s, e.if)) continue;
      const chance = eventChance(s, e);
      if (chance !== undefined && hashRandom(s.seed, `event:${e.id}:${s.turn}`) >= chance) {
        if (e.once) s.eventsFired.push(e.id);
        continue;
      }
      s.eventsFired.push(e.id);
      applyEventOutcome(s, this.world.map, e.then, e.text);
      this.report.events.push(e.text);
    }
  }

  // ---------- 2 mobilisation, 3 income, 5 spending ----------

  private setMobilisation(side: Side, wanted: SideOrders['mobilisation']): void {
    for (const [id, level] of Object.entries(wanted ?? {})) {
      const n = this.state.nations[id];
      if (!n?.major || sideOf(this.state, id) !== side) { this.reject(`${id}: not yours to mobilise`); continue; }
      if (!canChangeMobilisation(n.mobilisation, level, !!this.state.flags[`won:${id}`], n.alignment !== 'neutral')) {
        this.reject(level === 'peace' ? `${n.name} is at war: peace is no longer a choice` : `${n.name} can only step down from total war after a victory`);
        continue;
      }
      if (level !== n.mobilisation) {
        const cost = this.world.rules.mobilisation[level].willCostOnSwitch;
        if (cost && level === 'total') {
          this.changeWill(id, -cost);
          this.report.events.push(`${n.name} goes over to total war.`);
        }
        if (level === 'total') n.totalSince = this.state.turn;
      }
      n.mobilisation = level;
    }
  }

  /** One answered card a side; every other card goes as history did when its window closes. */
  private playCards(offers: CardOffer[], orders: Orders): void {
    const { plays, refused } = cardsToPlay(offers, { axis: orders.axis?.cards, allies: orders.allies?.cards });
    for (const r of refused) this.reject(r);
    for (const { offer: { card }, option, chosen } of plays) {
      if (this.state.nations[card.nation].status !== 'active') continue;
      this.report.events.push(playCard(this.world, this.state, card, option));
      (this.report.cards ??= []).push({ card: card.id, nation: card.nation, option, ...(chosen ? { chosen } : {}) });
    }
  }

  private collectIncome(): void {
    const { map, rules, scenario } = this.world;
    for (const id of activeMajors(this.state)) {
      const n = this.state.nations[id];
      const inc = incomeFor(this.state, map, rules, scenario, id);
      n.lastIncome = inc.total;
      n.bank = (rules.carryOverIP ? n.bank : 0) + inc.total;
      this.report.income[id] = inc.total;
      this.report.resources[id] = resourceAccess(this.state, map, scenario, id);
    }
  }

  private spend(side: Alignment, orders: SideOrders | undefined): void {
    if (!orders?.purchases?.length) return;
    const supplied = side === 'neutral' ? undefined : suppliedRegions(this.state, this.world.map, side);
    for (const p of orders?.purchases ?? []) {
      if (sideOf(this.state, p.nation) !== side) { this.reject(`${p.nation}: not yours to spend`); continue; }
      const r = applyPurchase(this.state, this.world.map, this.world.rules, p, supplied);
      if (r.ok) this.report.spent[p.nation] = (this.report.spent[p.nation] ?? 0) + r.cost;
      else this.reject(`${p.nation} ${p.kind}: ${r.reason}`);
    }
  }

  // ---------- 6 operations ----------

  private ownsUnit(side: Side, u: Unit | undefined): u is Unit {
    return !!u && sideOf(this.state, u.nation) === side;
  }

  private moveAll(side: Side, moves: Move[]): void {
    const { map, rules } = this.world;
    const moved = new Set<string>();
    let seaLifts = rules.movement.seaLift ?? 0;
    for (const m of moves) {
      const u = unitById(this.state, m.unit);
      if (!this.ownsUnit(side, u)) { this.reject(`move ${m.unit}: not your unit`); continue; }
      if (moved.has(u.id)) { this.reject(`move ${u.id}: already moved`); continue; }
      let ok: boolean;
      if (u.kind === 'fleet' || u.kind === 'uboat') ok = m.to in map.seaZones && zoneReach(map, u.location, rules.movement[u.kind]).has(m.to);
      else {
        ok = m.to in map.regions && overlandReach(this.state, map, rules, side, u).has(m.to);
        if (!ok && isLand(u) && seaLifts > 0 && seaReach(this.state, map, side, u.location).has(m.to)) {
          ok = true;
          seaLifts -= 1;
        }
      }
      if (!ok) { this.reject(`move ${u.id} to ${m.to}: out of reach or not friendly`); continue; }
      u.location = m.to;
      moved.add(u.id);
    }
  }

  private attackAll(side: Side, attacks: Attack[]): void {
    let majorsLeft = majorSlots(this.world, this.state, side);
    for (const a of attacks) {
      if (this.state.over) return;
      let major = a.major;
      if (major && majorsLeft <= 0) { this.reject(`major offensive on ${a.target}: no major offensives left, fought as a minor attack`); major = false; }
      const lead = a.units.map((id) => unitById(this.state, id)).find((u) => this.ownsUnit(side, u));
      const spent = major && lead ? majorSpent(this.state, lead.nation) : undefined;
      if (spent) { this.reject(`major offensive on ${a.target}: ${spent}, fought as a minor attack`); major = false; }
      if (major && lead && this.state.bans.some((b) => b.nation === lead.nation && b.region === a.target && b.untilTurn >= this.state.turn)) {
        this.reject(`major offensive on ${a.target}: not allowed after last season's defeat, fought as a minor attack`);
        major = false;
      }
      const done = this.attack(side, { ...a, major });
      if (done && major) majorsLeft -= 1;
    }
  }

  /** Validates and fights one attack. Returns false if the attack was refused. */
  private attack(side: Side, a: Attack): boolean {
    const { map, rules, scenario } = this.world;
    const s = this.state;
    if (!(a.from in map.regions) || !(a.target in map.regions)) return this.reject(`attack ${a.from}->${a.target}: unknown region`);
    if (regionSide(s, a.from) !== side) return this.reject(`attack from ${a.from}: you do not hold it`);
    if (!landNeighbours(map, a.from).includes(a.target)) return this.reject(`attack ${a.from}->${a.target}: not adjacent`);
    const targetSide = regionSide(s, a.target);
    if (targetSide === side) return this.reject(`attack on ${a.target}: already yours`);
    const attackers = a.units
      .map((id) => unitById(s, id))
      .filter((u): u is Unit => this.ownsUnit(side, u) && isLand(u) && u.location === a.from && !this.acted.has(u.id) && u.strength > 0);
    if (!attackers.length) return this.reject(`attack on ${a.target}: no fresh army groups in ${a.from}`);

    const defenderNation = s.regions[a.target].controller;
    // Attacking a neutral brings it into the war on the other side.
    if (targetSide === 'neutral') this.enterWar(defenderNation, enemyOf(side));
    const defSide = enemyOf(side);
    attackers.forEach((u) => this.acted.add(u.id));
    const attackerNation = attackers[0].nation;

    if (a.major && this.world.battle) {
      const request: BattleRequest = { side, nation: attackerNation, from: a.from, target: a.target, units: attackers.map((u) => u.id) };
      const outcome = this.world.battle(this.world, s, request);
      if (outcome) {
        this.applyBattle(side, a, attackerNation, defenderNation, attackers, outcome);
        return true;
      }
    }

    const attSupplied = suppliedRegions(s, map, side);
    const defSupplied = suppliedRegions(s, map, defSide);
    const airOf = (where: string, sd: Side) => s.units.filter((u) => u.kind === 'air' && u.location === where && sideOf(s, u.nation) === sd);
    const defenders = landUnitsAt(s, a.target).filter((u) => sideOf(s, u.nation) === defSide);
    const att = { units: attackers, air: airOf(a.from, side), supplied: attSupplied.has(a.from), oil: resourceAccess(s, map, scenario, attackerNation).oil };
    const defOil = resourceAccess(s, map, scenario, defenderNation).oil;
    const neutralHome = map.regions[a.target].nation === defenderNation && !s.nations[defenderNation].major;
    const def = { units: defenders, air: airOf(a.target, defSide), supplied: neutralHome || defSupplied.has(a.target), oil: defOil };
    const odds = battleOdds(att, def, map.regions[a.target].terrain, s.regions[a.target].fortLevel, rules);
    const attack = odds.attack * weatherFactor(rules, seasonOf(s.turn).season, map.regions[a.target].nation, attackerNation);
    const defence = odds.defence * (this.surprised.has(defenderNation) ? surpriseDefence(this.world, s, defenderNation) : 1);

    let band = resultBand(attack, defence, this.random(), rules);
    if (!a.major && band === 'decisiveWin') band = 'win';
    const win = isWin(band);
    const loss = rules.combat.losses[band];
    const attackerLosses = applyLosses(attackers, loss.attacker, win ? 0 : 1);
    const defenderLosses = defenders.length ? applyLosses(defenders, loss.defender, win ? 1 : 0) : 0;
    this.removeDead();

    const report: BattleReport = {
      attacker: attackerNation, defender: defenderNation, from: a.from, target: a.target, major: a.major,
      attack: round1(attack), defence: round1(defence), band, captured: [], attackerLosses, defenderLosses, notes: [],
    };

    if (win) {
      this.won.add(attackerNation);
      this.losing.add(defenderNation);
      this.capture(a.target, attackerNation, side, report);
      for (const u of attackers) if (u.strength > 0) u.location = a.target;
      if (band === 'decisiveWin') {
        // Exploitation: the weakest neighbouring enemy region also falls, if its defence is
        // under half of what the attackers have left.
        const left = forcePower({ ...att, units: attackers.filter((u) => u.strength > 0), air: [] }, rules);
        const extra = landNeighbours(map, a.target)
          .filter((r) => regionSide(s, r) === defSide)
          .map((r) => ({
            r,
            d: forcePower({ units: landUnitsAt(s, r).filter((u) => sideOf(s, u.nation) === defSide), air: [], supplied: true, oil: true }, rules)
              * defenceMultiplier(map.regions[r].terrain, s.regions[r].fortLevel, rules),
          }))
          .sort((x, y) => x.d - y.d || x.r.localeCompare(y.r))[0];
        if (extra && extra.d < left / 2) this.capture(extra.r, attackerNation, side, report);
      }
    } else {
      this.losing.add(attackerNation);
      this.won.add(defenderNation);
      if (band === 'decisiveLoss' && a.major) s.bans.push({ nation: attackerNation, region: a.target, untilTurn: s.turn + 1 });
    }
    if (a.major) this.majorWill(attackerNation, defenderNation, band);
    this.report.battles.push(report);
    return true;
  }

  /** A neutral that is attacked joins the other side, caught by surprise this season. */
  private enterWar(nation: string, joins: Side): void {
    const s = this.state;
    const n = s.nations[nation];
    if (!n || n.status !== 'active' || n.alignment !== 'neutral') return;
    n.alignment = joins;
    if (n.major && n.mobilisation === 'peace') n.mobilisation = 'war';
    if (nation === 'ussr') s.flags.pact = false;
    this.surprised.add(nation);
    this.report.events.push(`${n.name} is attacked and joins the ${joins === 'axis' ? 'Axis' : 'Allies'}.`);
  }

  /** Puts the result of a zoom-in battle (played, computer-played or from a table) onto the map. */
  private applyBattle(side: Side, a: Attack, attackerNation: string, defenderNation: string, attackers: Unit[], out: BattleOutcome): void {
    const { rules, map } = this.world;
    const s = this.state;
    const defSide = enemyOf(side);
    for (const n of out.invaded) this.enterWar(n, defSide);

    // Strength: every army group that took part keeps its nation's share.
    let attackerLosses = 0;
    let defenderLosses = 0;
    const fought = out.units.map((id) => unitById(s, id)).filter((u): u is Unit => !!u && isLand(u));
    for (const u of fought) {
      const keep = Math.max(0, Math.min(1, out.remaining[u.nation] ?? 1));
      const lost = u.strength - Math.round(u.strength * keep);
      u.strength -= lost;
      if (sideOf(s, u.nation) === side) attackerLosses += lost;
      else defenderLosses += lost;
    }
    for (const home of out.shipHome) {
      for (const u of fought) if (u.nation === home.nation && u.strength > 0 && regionSide(s, home.to) === sideOf(s, u.nation)) u.location = home.to;
    }
    this.removeDead();

    const report: BattleReport = {
      attacker: attackerNation, defender: defenderNation, from: a.from, target: a.target, major: true,
      attack: out.attack, defence: out.defence, band: out.band, captured: [], attackerLosses, defenderLosses, notes: [...out.notes], source: out.source,
    };
    if (isWin(out.band)) {
      this.won.add(attackerNation);
      this.losing.add(defenderNation);
    } else {
      this.losing.add(attackerNation);
      this.won.add(defenderNation);
    }
    for (const c of out.captured) {
      if (!(c.region in map.regions) || regionSide(s, c.region) === c.by) continue;
      const home = map.regions[c.region].nation;
      const taker = c.by === side ? attackerNation
        : s.nations[home]?.status === 'active' && sideOf(s, home) === c.by ? home : defenderNation;
      this.capture(c.region, taker, c.by, report);
    }
    if (regionSide(s, a.target) === side) for (const u of attackers) if (u.strength > 0) u.location = a.target;
    for (const [n, w] of Object.entries(out.pocketWill)) {
      if (!w || !s.nations[n]) continue;
      report.notes.push(`${s.nations[n].name} divisions surrender in pockets`);
      this.changeWill(n, -w);
    }
    this.majorWill(attackerNation, defenderNation, out.band);
    if (out.band === 'decisiveLoss') s.bans.push({ nation: attackerNation, region: a.target, untilTurn: s.turn + 1 });
    for (const n of out.surrendered) {
      if (s.nations[n]?.status !== 'active') continue;
      s.nations[n].lastAttacker = attackerNation;
      this.surrender(n);
    }
    this.report.battles.push(report);
  }

  /** Hand a region to the winner. Defenders fall back to a friendly neighbour or are destroyed. */
  private capture(regionId: string, winner: string, side: Side, report: BattleReport): void {
    const { map, rules } = this.world;
    const s = this.state;
    const region = s.regions[regionId];
    const loser = region.controller;
    const loserSide = enemyOf(side);
    const home = map.regions[regionId].nation;

    // Retreat or encirclement.
    const encircled = new Set<string>();
    for (const u of landUnitsAt(s, regionId)) {
      if (sideOf(s, u.nation) !== loserSide) continue;
      const exits = landNeighbours(map, regionId).filter((r) => regionSide(s, r) === loserSide);
      if (!exits.length) {
        u.strength = 0;
        encircled.add(u.nation);
        continue;
      }
      exits.sort((x, y) => landUnitsAt(s, y).length - landUnitsAt(s, x).length || x.localeCompare(y));
      u.location = exits[0];
    }
    for (const u of s.units) if (u.kind === 'air' && u.location === regionId && sideOf(s, u.nation) === loserSide) {
      const exits = landNeighbours(map, regionId).filter((r) => regionSide(s, r) === loserSide);
      if (exits.length) u.location = exits[0]; else u.strength = 0;
    }
    for (const n of encircled) {
      report.notes.push(`${s.nations[n].name} army group encircled in ${regionId}`);
      this.changeWill(n, -rules.combat.encircledWillLoss);
    }
    this.removeDead();

    // Key regions lost.
    for (const [n, points] of Object.entries(this.world.scenario.willHits?.[regionId] ?? {})) {
      if (sideOf(s, n) !== loserSide) continue;
      report.notes.push(`${s.nations[n].name} loses heart as ${map.regions[regionId].name} falls`);
      this.changeWill(n, -points);
    }

    // Capital lost.
    const loserNation = s.nations[loser];
    if (loserNation.capital === regionId) {
      report.notes.push(`${loserNation.name} loses its capital`);
      this.changeWill(loser, -loserNation.capitalLostWill);
    }

    // Liberating a friend's region hands it back to them.
    const homeNation = s.nations[home];
    region.controller = homeNation.status === 'active' && sideOf(s, home) === side ? home : winner;
    s.nations[loser].lastAttacker = winner;
    if (home !== loser) s.nations[home].lastAttacker = winner;
    this.losing.add(loser);
    report.captured.push(regionId);
  }

  // ---------- 7 resolve ----------

  private resolve(): void {
    const { map, rules, scenario } = this.world;
    const s = this.state;

    // Out-of-supply attrition for armies at war.
    for (const side of ['axis', 'allies'] as Side[]) {
      const supplied = suppliedRegions(s, map, side);
      const cutOff = new Set<string>();
      for (const u of s.units) {
        if (!isLand(u) || sideOf(s, u.nation) !== side || supplied.has(u.location)) continue;
        if (!s.nations[u.nation].major) continue;
        u.strength -= rules.supply.attrition;
        cutOff.add(`${s.nations[u.nation].name} forces in ${map.regions[u.location].name} are out of supply`);
      }
      this.report.events.push(...cutOff);
    }
    this.removeDead();

    // Will cost of a war economy.
    for (const id of activeMajors(s)) {
      const n = s.nations[id];
      if (n.alignment === 'neutral') continue;
      const m = rules.mobilisation[n.mobilisation];
      if (m.willCost) this.changeWill(id, -m.willCost);
      if (m.willCostIfLosing && this.losing.has(id) && !this.won.has(id)) this.changeWill(id, -m.willCostIfLosing);
    }

    // Surrender and conquest.
    for (const n of Object.values(s.nations)) {
      if (n.status !== 'active') continue;
      if (n.will !== null && n.will <= 0) { this.surrender(n.id); continue; }
      const held = heldRegions(s, map, n.id);
      if (held.home.length === 0 && held.occupied.length === 0) {
        n.status = 'conquered';
        s.units = s.units.filter((u) => u.nation !== n.id);
        this.report.events.push(`${n.name} is conquered.`);
      }
    }

    for (const id of Object.keys(s.nations)) s.flags[`won:${id}`] = this.won.has(id);
    for (const id of Object.keys(s.nations)) if (s.nations[id].major) this.report.will[id] = s.nations[id].will;
    s.bans = s.bans.filter((b) => b.untilTurn > s.turn);

    // End of the campaign.
    const fallen = (id: string) => s.nations[id] && s.nations[id].status !== 'active';
    const axisIndustry = industryOfSide(s, map, 'axis');
    const historical = scenario.historicalAxisRegions1941.reduce((t, r) => t + (map.regions[r]?.industry ?? 0), 0);
    if (fallen('uk')) s.result = { winner: 'axis', reason: 'Britain makes peace', axisIndustry, historicalAxisIndustry: historical };
    else if (fallen('germany')) s.result = { winner: 'allies', reason: 'Germany collapses', axisIndustry, historicalAxisIndustry: historical };
    else if (s.turn >= rules.campaign.turns) {
      const diff = axisIndustry - historical;
      const winner = diff > rules.victory.drawMargin ? 'axis' : diff < -rules.victory.drawMargin ? 'allies' : 'draw';
      s.result = { winner, reason: `Winter 1941: Axis holds ${axisIndustry} industry against ${historical} in history`, axisIndustry, historicalAxisIndustry: historical };
    }
    if (s.result) s.over = true;
  }

  private surrender(id: string): void {
    const s = this.state;
    const { map, scenario } = this.world;
    const n = s.nations[id];
    const side = sideOf(s, id);
    const terms = scenario.surrender?.[id];
    // Decided on the map as it stands, before its armies leave: who is next door, and whether an ally can step in.
    const handover = side === 'neutral' ? {} : this.handover(id, side, terms);
    const ally = terms?.occupiedBy && side !== 'neutral' && this.allyCanOccupy(id, side, terms.occupiedBy.nation) ? terms.occupiedBy : undefined;
    n.status = 'surrendered';
    n.alignment = 'neutral';
    n.will = 0;
    s.units = s.units.filter((u) => u.nation !== id);
    s.builds = s.builds.filter((b) => b.nation !== id);
    const occupier = n.lastAttacker;
    for (const [rid, to] of Object.entries(handover)) s.regions[rid].controller = to;
    for (const rid of map.regionIds) {
      const r = s.regions[rid];
      if (r.controller !== id) continue;
      const home = map.regions[rid].nation;
      if (home !== id) {
        // Regions it had taken go back to their owner, or to the occupier.
        r.controller = s.nations[home].status === 'active' ? home : occupier ?? home;
      } else if (ally) {
        r.controller = ally.nation;
      } else if (occupier && terms?.occupy.includes(rid)) {
        r.controller = occupier;
        landUnitsAt(s, rid).forEach((u) => { if (u.nation !== occupier) u.strength = 0; });
      }
    }
    // Foreign troops left in what is now neutral ground are interned.
    for (const u of s.units) {
      if (u.location in map.regions && sideOf(s, u.nation) !== 'neutral' && regionSide(s, u.location) === 'neutral') {
        u.strength = 0;
        this.report.events.push(`${s.nations[u.nation].name} troops in ${u.location} are interned`);
      }
    }
    this.removeDead();
    this.report.events.push(terms?.text ?? `${n.name} surrenders.`);
    if (ally) this.report.events.push(ally.text);
    else if (terms?.occupiedBy?.otherwise) this.report.events.push(terms.occupiedBy.otherwise);
  }

  /** Regions a surrendering power hands over: ceded outright, or to the enemy power with most troops next door. */
  private handover(id: string, side: Side, terms: SurrenderTerms | undefined): Record<string, string> {
    const s = this.state;
    const out: Record<string, string> = {};
    for (const [rid, to] of Object.entries(terms?.cede ?? {})) {
      if (s.regions[rid]?.controller === id && s.nations[to]?.status === 'active') out[rid] = to;
    }
    for (const rid of terms?.toEnemyNextDoor ?? []) {
      if (s.regions[rid]?.controller !== id || out[rid]) continue;
      const enemy = enemyOf(side);
      const troops = new Map<string, number>();
      for (const nb of landNeighbours(this.world.map, rid)) {
        const c = s.regions[nb]?.controller;
        if (!c || sideOf(s, c) !== enemy || s.nations[c].status !== 'active') continue;
        const here = landUnitsAt(s, nb).filter((u) => sideOf(s, u.nation) === enemy).reduce((t, u) => t + u.strength, 0);
        troops.set(c, (troops.get(c) ?? 0) + here);
      }
      const best = [...troops].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
      if (best) out[rid] = best[0];
    }
    return out;
  }

  /** Can an ally take over a surrendering power's home regions: still fighting on its side, with troops in or next to them? */
  private allyCanOccupy(id: string, side: Side, allyId: string): boolean {
    const s = this.state;
    const { map } = this.world;
    if (s.nations[allyId]?.status !== 'active' || sideOf(s, allyId) !== side) return false;
    const homes = map.regionIds.filter((r) => s.regions[r].controller === id && map.regions[r].nation === id);
    return homes.some((r) => [r, ...landNeighbours(map, r)].some((x) => landUnitsAt(s, x).some((u) => u.nation === allyId && u.strength > 0)));
  }

  // ---------- helpers ----------

  /** Will lost to a Major offensive: by the result band, plus the total-war surcharge for the side that lost it. */
  private majorWill(attackerNation: string, defenderNation: string, band: ResultBand): void {
    const { rules } = this.world;
    const w = rules.combat.willLoss[band];
    const loser = isWin(band) ? defenderNation : attackerNation;
    const extra = (n: string) => (n === loser && this.state.nations[n]?.mobilisation === 'total' ? rules.mobilisation.total.lostMajorExtraWill ?? 0 : 0);
    const att = w.attacker + extra(attackerNation);
    const def = w.defender + extra(defenderNation);
    if (att) this.changeWill(attackerNation, -att);
    if (def) this.changeWill(defenderNation, -def);
  }

  private changeWill(id: string, delta: number): void {
    changeWill(this.state, id, delta);
  }

  private removeDead(): void {
    this.state.units = this.state.units.filter((u) => u.strength > 0);
  }

  private reject(msg: string): false {
    this.report.rejected.push(msg);
    return false;
  }
}

/** Major offensives a side may launch this season. */
export function majorSlots(world: World, state: CampaignState, side: Side): number {
  const { rules } = world;
  let slots = rules.majorOffensives.perSide;
  for (const x of rules.majorOffensives.extra) {
    if (state.turn < turnOf(x.from) || (x.to && state.turn > turnOf(x.to))) continue;
    if (sideOf(state, x.nation) === side) slots += x.count;
  }
  return slots;
}

export function industryOfSide(state: CampaignState, map: StrategicMap, side: Side): number {
  return map.regionIds.filter((id) => regionSide(state, id) === side).reduce((t, id) => t + map.regions[id].industry, 0);
}

function round1(x: number): number {
  return Math.round(x * 10) / 10;
}
