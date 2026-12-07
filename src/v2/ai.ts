// A simple baseline strategic AI, used for headless campaigns and as a sparring partner until
// the doctrine-based AI (roadmap Phase 4) replaces it. Each season it:
//   1 spends: repairs first, then strength for front-line army groups, new army groups at the capital
//   2 picks one operation: the Major offensive with the best expected payoff, counting the troops it can
//     gather this season, weighted by war aims from the scenario file (Germany: France in 1940, the USSR in 1941)
//   3 moves: gathers troops and air for that offensive, sends the rest to the fronts that need them most,
//     stages armies on the border a few seasons before a planned invasion, ships troops by sea, shifts fleets
//   4 attacks: the Major offensive, then minor attacks that are near-certain wins
// Every tuning knob is in src/v2/data/v2-rules.json under "ai"; war aims are in the scenario under "ai".
import { seasonOf, turnOf } from './calendar';
import { bandChances, battleOdds, defenceMultiplier, forcePower, weatherFactor, winChances } from './combat';
import { oilBombing, resourceAccess, withinRange } from './economy';
import { landNeighbours } from './map';
import { overlandReach, seaReach, zoneReach } from './movement';
import { activeMajors, enemyOf, fleetStrength, isLand, landUnitsAt, regionSide, sideOf } from './state';
import { suppliedRegions } from './supply';
import type { AiKnobs } from './rules';
import { majorSlots, type World } from './season';
import { hashRandom } from './random';
import { cardsOnOffer, planCards } from './cards';
import type { Attack, CampaignState, Mobilisation, Move, Purchase, ResultBand, Side, SideOrders, Unit } from './types';

const DEFAULT_KNOBS: AiKnobs = {
  majorMinWin: 0.55, minorMinWin: 0.85, jitter: 0.25, holdRatio: 0.8, capitalValue: 4, willValue: 2,
  resourceValue: 3, armourEvery: {}, stagingLead: 3, newUnitsPerSeason: 2, strengthValue: 0.5, capitalHold: 1.2,
};

/** The AI's knobs for one side this season, with its mood swing applied. */
function knobsFor(world: World, state: CampaignState, side: Side | 'neutral'): AiKnobs {
  const k: AiKnobs = { ...DEFAULT_KNOBS, ...(world.rules.ai ?? {}) };
  const m = k.moodSwing;
  if (m && side !== 'neutral') {
    const mood = 2 * hashRandom(state.seed, `mood:${side}:${state.turn}`) - 1;
    k.holdRatio += mood * m.holdRatio;
    k.majorMinWin += mood * m.majorMinWin;
  }
  return k;
}


interface Option {
  from: string;
  target: string;
  units: Unit[];
  attack: number;
  defence: number;
  win: number;
  decisive: number;
  ev: number;
}

class Planner {
  readonly knobs: AiKnobs;
  readonly majors: string[];
  readonly enemy: Side;
  readonly supplied: Set<string>;
  /** Regions next to the enemy. */
  readonly front: Set<string>;
  /** Regions next to a neutral this side plans to invade soon, with how hard that border is held. */
  readonly staging = new Map<string, number>();
  private distCache = new Map<string, Map<string, number>>();
  private seaLiftsLeft: number;

  constructor(private world: World, private state: CampaignState, private side: Side) {
    this.knobs = knobsFor(world, state, side);
    this.majors = activeMajors(state, side);
    this.enemy = enemyOf(side);
    this.supplied = suppliedRegions(state, world.map, side);
    this.front = new Set(world.map.regionIds.filter((id) => regionSide(state, id) === side && this.touches(id, (n) => regionSide(state, n) === this.enemy)));
    this.seaLiftsLeft = world.rules.movement.seaLift ?? 0;
    for (const nation of this.majors) {
      for (const plan of world.scenario.ai.neutralTargets[nation] ?? []) {
        const from = turnOf(plan.from);
        if (state.turn < from - this.knobs.stagingLead) continue;
        for (const id of world.map.regionIds) {
          if (regionSide(state, id) !== side) continue;
          const held = landNeighbours(world.map, id).filter((n) => regionSide(state, n) === 'neutral' && plan.nations.includes(state.regions[n].controller));
          if (!held.length) continue;
          const strength = held.reduce((t, n) => t + this.power(landUnitsAt(state, n)), 0);
          // Nearer the date, the border matters more.
          const urgency = state.turn >= from ? 1.5 : 1 / (1 + from - state.turn);
          this.staging.set(id, Math.max(this.staging.get(id) ?? 0, strength * urgency));
        }
      }
    }
  }

  plan(): SideOrders {
    const purchases = this.spend();
    const ops = this.chooseOperations(majorSlots(this.world, this.state, this.side));
    const moves: Move[] = [];
    for (const op of ops) this.gather(op, moves);
    this.reinforce(moves);
    this.moveAir(ops[0] ?? null, moves);
    this.moveFleets(moves);
    const attacks = this.attacks(ops);
    return { purchases, moves, attacks };
  }

  // ---------- helpers ----------

  private touches(id: string, test: (n: string) => boolean): boolean {
    return landNeighbours(this.world.map, id).some(test);
  }

  private mine(u: Unit): boolean {
    return this.majors.includes(u.nation);
  }

  private power(units: Unit[]): number {
    return forcePower({ units, air: [], supplied: true, oil: true }, this.world.rules);
  }

  /** The strongest enemy stack next door (an attack comes from one region). */
  private threat(id: string, except?: string): number {
    const { map } = this.world;
    return landNeighbours(map, id)
      .filter((n) => n !== except && regionSide(this.state, n) === this.enemy)
      .reduce((t, n) => Math.max(t, this.power(landUnitsAt(this.state, n).filter((u) => sideOf(this.state, u.nation) === this.enemy))), 0);
  }

  private defenceAt(id: string, units = landUnitsAt(this.state, id).filter((u) => sideOf(this.state, u.nation) === this.side)): number {
    const { map, rules } = this.world;
    return this.power(units) * defenceMultiplier(map.regions[id].terrain, this.state.regions[id].fortLevel, rules);
  }

  private mayInvade(attacker: string, neutral: string): boolean {
    const plans = this.world.scenario.ai.neutralTargets[attacker] ?? [];
    return plans.some((p) => this.state.turn >= turnOf(p.from) && p.nations.includes(neutral));
  }

  private isTarget(attacker: string, id: string): boolean {
    const rs = regionSide(this.state, id);
    if (rs === this.enemy) return true;
    return rs === 'neutral' && this.mayInvade(attacker, this.state.regions[id].controller);
  }

  private goalWeight(attacker: string, target: string): number {
    const goals = this.world.scenario.ai.goals?.[attacker] ?? [];
    const holder = this.state.regions[target].controller;
    let w = 1;
    for (const g of goals) {
      if (g.from && this.state.turn < turnOf(g.from)) continue;
      if (g.to && this.state.turn > turnOf(g.to)) continue;
      if (g.nations.includes(holder)) w = Math.max(w, g.weight);
    }
    return w;
  }

  /** What taking a region is worth to this attacker, before the odds. */
  private value(attacker: string, target: string, major: boolean): number {
    const { map, scenario } = this.world;
    const def = map.regions[target];
    const holder = this.state.nations[this.state.regions[target].controller];
    let v = def.industry + 1;
    if (Object.values(this.state.nations).some((n) => n.capital === target)) v += this.knobs.capitalValue;
    if (major && holder.will !== null) v += this.knobs.willValue * (holder.will <= 3 ? 2 : 1);
    if (def.resource === 'oil' && scenario.resources.oil.needs.includes(attacker)) v += this.knobs.resourceValue;
    if (def.resource === 'iron' && scenario.resources.iron.needs.includes(attacker)) v += this.knobs.resourceValue;
    // Bases for enemy bombers over our oil (Germany into Greece, 1941).
    if (scenario.resources.oil.needs.includes(attacker)
      && Object.keys(scenario.resources.oil.bombing ?? {}).some((f) => oilBombing(this.state, map, scenario, f).bases.includes(target))) {
      v += 2 * this.knobs.resourceValue;
    }
    // Freeing a friend's homeland.
    if (sideOf(this.state, def.nation) === this.side && def.nation !== holder.id) v += 2;
    const spread = this.knobs.jitter * (2 * hashRandom(this.state.seed, `${this.side}:${this.state.turn}:${target}`) - 1);
    return v * this.goalWeight(attacker, target) * (1 + spread);
  }

  private odds(from: string, target: string, units: Unit[], air: Unit[]): { attack: number; defence: number } {
    const { map, rules, scenario } = this.world;
    const s = this.state;
    const lead = units[0]?.nation ?? this.majors[0];
    const defenders = landUnitsAt(s, target).filter((u) => sideOf(s, u.nation) !== this.side);
    const defAir = s.units.filter((u) => u.kind === 'air' && u.location === target && sideOf(s, u.nation) === this.enemy);
    const neutral = regionSide(s, target) === 'neutral';
    const { attack, defence } = battleOdds(
      { units, air, supplied: this.supplied.has(from), oil: resourceAccess(s, map, scenario, lead).oil },
      { units: defenders, air: defAir, supplied: true, oil: true },
      map.regions[target].terrain, s.regions[target].fortLevel, rules,
    );
    const weather = weatherFactor(rules, seasonOf(s.turn).season, map.regions[target].nation, lead);
    return { attack: attack * weather, defence: defence * (neutral ? rules.combat.surpriseDefence ?? 1 : 1) };
  }

  /**
   * Expected payoff of an attack: the region's value times the chance of taking it, plus the expected trade
   * in strength points (losses on both sides by result band), minus the will a beaten Major offensive costs.
   */
  private payoff(lead: string, target: string, units: Unit[], attack: number, defence: number, major: boolean): { win: number; decisive: number; ev: number } {
    const { rules } = this.world;
    const s = this.state;
    const p = bandChances(attack, defence, rules);
    if (!major) { p.win += p.decisiveWin; p.decisiveWin = 0; }
    const win = p.win + p.decisiveWin;
    const value = this.value(lead, target, major);
    const attStrength = units.reduce((t, u) => t + u.strength, 0);
    const defStrength = landUnitsAt(s, target).filter((u) => sideOf(s, u.nation) !== this.side).reduce((t, u) => t + u.strength, 0);
    let trade = 0;
    for (const band of Object.keys(p) as ResultBand[]) {
      const l = rules.combat.losses[band];
      trade += p[band] * (l.defender * defStrength - l.attacker * attStrength);
    }
    let ev = win * value + p.decisiveWin * (2 + value / 3) + this.knobs.strengthValue * trade;
    const ownWill = s.nations[lead].will;
    if (major && ownWill !== null) {
      const w = rules.combat.willLoss;
      const willLost = p.loss * w.loss.attacker + p.decisiveLoss * w.decisiveLoss.attacker;
      ev -= willLost * (this.knobs.willValue * 10) / (ownWill + 1);
    }
    return { win, decisive: p.decisiveWin, ev };
  }

  private mayAttackFrom(units: Unit[]): string | null {
    if (!units.length) return null;
    const lead = [...units].sort((a, b) => b.strength - a.strength)[0].nation;
    const waitUntil = this.world.scenario.ai.noAttacksBefore?.[lead];
    if (waitUntil && this.state.turn < turnOf(waitUntil)) return null;
    return lead;
  }

  private airAt(id: string): Unit[] {
    return this.state.units.filter((u) => u.kind === 'air' && u.location === id && this.mine(u));
  }

  /** Distance in moves from every friendly region to `goal`, overland or by sea. */
  private distTo(goal: string): Map<string, number> {
    const cached = this.distCache.get(goal);
    if (cached) return cached;
    const { map } = this.world;
    const dist = new Map<string, number>([[goal, 0]]);
    let frontier = [goal];
    while (frontier.length) {
      const next: string[] = [];
      for (const r of frontier) {
        const around = [...landNeighbours(map, r), ...seaReach(this.state, map, this.side, r)];
        for (const x of around) {
          if (dist.has(x) || regionSide(this.state, x) !== this.side) continue;
          dist.set(x, dist.get(r)! + 1);
          next.push(x);
        }
      }
      frontier = next;
    }
    this.distCache.set(goal, dist);
    return dist;
  }

  /** Move one unit as close to `goal` as it can get this season. Returns where it ends up. */
  private step(u: Unit, goal: string, moves: Move[]): string {
    const { map, rules } = this.world;
    const dist = this.distTo(goal);
    if (!dist.has(u.location)) return u.location;
    let best = u.location;
    let bestD = dist.get(u.location)!;
    let bySea = false;
    for (const r of overlandReach(this.state, map, rules, this.side, u)) {
      const d = dist.get(r);
      if (d !== undefined && d < bestD) { best = r; bestD = d; }
    }
    if (isLand(u) && this.seaLiftsLeft > 0 && bestD > 0) {
      for (const r of seaReach(this.state, map, this.side, u.location)) {
        const d = dist.get(r);
        if (d !== undefined && d < bestD) { best = r; bestD = d; bySea = true; }
      }
    }
    if (best === u.location) return best;
    if (bySea) this.seaLiftsLeft -= 1;
    moves.push({ unit: u.id, to: best });
    u.location = best;
    return best;
  }

  // ---------- 1 spending ----------

  private spend(): Purchase[] {
    return spendFor(this.world, this.state, this.majors, this.front, this.supplied, this.knobs);
  }

  // ---------- 2 the season's operation ----------

  /** Units that could join an attack from `from` this season without leaving another front too thin. */
  private gatherable(from: string, taken: Set<string>): Unit[] {
    const { map, rules } = this.world;
    const s = this.state;
    const pulled: Unit[] = landUnitsAt(s, from).filter((u) => this.mine(u) && !taken.has(u.id));
    const leftAt = new Map<string, Unit[]>();
    const candidates = s.units
      .filter((u) => isLand(u) && this.mine(u) && !taken.has(u.id) && u.location !== from && overlandReach(s, map, rules, this.side, u).has(from))
      .sort((a, b) => b.strength - a.strength || a.id.localeCompare(b.id));
    for (const u of candidates) {
      const here = leftAt.get(u.location) ?? landUnitsAt(s, u.location).filter((x) => sideOf(s, x.nation) === this.side);
      const rest = here.filter((x) => x.id !== u.id);
      const threat = this.threat(u.location);
      const nation = s.nations[u.nation];
      if (u.location === nation.capital && rest.filter((x) => x.nation === u.nation).length === 0) continue;
      if (threat > 0 && this.defenceAt(u.location, rest) < threat * this.knobs.holdRatio) continue;
      leftAt.set(u.location, rest);
      pulled.push(u);
    }
    return pulled;
  }

  /** Up to `slots` Major offensives from different regions, each with its own troops. */
  private chooseOperations(slots: number): Option[] {
    const ops: Option[] = [];
    const taken = new Set<string>();
    for (let i = 0; i < slots; i++) {
      const op = this.chooseOperation(taken, ops);
      if (!op) break;
      ops.push(op);
      op.units.forEach((u) => taken.add(u.id));
    }
    return ops;
  }

  private chooseOperation(taken: Set<string>, chosen: Option[]): Option | null {
    const { map, rules } = this.world;
    const s = this.state;
    let best: Option | null = null;
    for (const from of map.regionIds) {
      if (regionSide(s, from) !== this.side || chosen.some((o) => o.from === from)) continue;
      const targets = landNeighbours(map, from);
      if (!targets.some((t) => regionSide(s, t) !== this.side)) continue;
      const units = this.gatherable(from, taken);
      const lead = this.mayAttackFrom(units);
      if (!lead) continue;
      const air = s.units.filter((u) => u.kind === 'air' && this.mine(u) && overlandReach(s, map, rules, this.side, u).has(from));
      for (const target of targets) {
        if (!this.isTarget(lead, target) || chosen.some((o) => o.target === target)) continue;
        const { attack, defence } = this.odds(from, target, units, air);
        const major = this.payoff(lead, target, units, attack, defence, true);
        if (major.win < this.knobs.majorMinWin) continue;
        // Spend the Major where it adds most: a target a minor attack would take anyway is worth less.
        const minor = this.payoff(lead, target, units, attack, defence, false);
        const ev = minor.win >= this.knobs.minorMinWin ? major.ev - Math.max(0, minor.ev) : major.ev;
        if (!best || ev > best.ev) best = { from, target, units, attack, defence, win: major.win, decisive: major.decisive, ev };
      }
    }
    return best && best.ev > 0 ? best : null;
  }

  // ---------- 3 movement ----------

  private gather(op: Option, moves: Move[]): void {
    for (const u of op.units) if (u.location !== op.from) this.step(u, op.from, moves);
  }

  private reinforce(moves: Move[]): void {
    const { map } = this.world;
    const s = this.state;
    const moved = new Set(moves.map((m) => m.unit));
    const goals = new Set([...this.front, ...this.staging.keys()]);
    // Capitals with the enemy two regions away get a garrison too.
    const capitalThreat = new Map<string, number>();
    for (const n of this.majors) {
      const cap = s.nations[n].capital;
      if (!cap || regionSide(s, cap) !== this.side) continue;
      const near = new Set(landNeighbours(map, cap).flatMap((x) => [x, ...landNeighbours(map, x)]));
      const t = [...near].filter((x) => regionSide(s, x) === this.enemy)
        .reduce((sum, x) => sum + this.power(landUnitsAt(s, x).filter((u) => sideOf(s, u.nation) === this.enemy)), 0);
      if (t > 0) { capitalThreat.set(cap, t / 2); goals.add(cap); }
    }
    if (!goals.size) return;
    const need = new Map<string, number>();
    for (const r of goals) {
      const own = this.defenceAt(r);
      const pressure = Math.max(this.threat(r), capitalThreat.get(r) ?? 0) + (this.staging.get(r) ?? 0);
      const hold = capitalThreat.has(r) ? Math.max(this.knobs.holdRatio, this.knobs.capitalHold) : this.knobs.holdRatio;
      need.set(r, pressure * hold - own + map.regions[r].industry / 2 + 1);
    }
    const units = s.units
      .filter((u) => isLand(u) && this.mine(u) && !moved.has(u.id))
      .sort((a, b) => b.strength - a.strength || a.id.localeCompare(b.id));
    for (const u of units) {
      // Keep one army group at home in the capital.
      const n = s.nations[u.nation];
      if (u.location === n.capital && landUnitsAt(s, u.location).filter((x) => x.nation === u.nation).length <= 1) continue;
      // Troops already on a front stay unless that front has more than it needs.
      if (goals.has(u.location)) {
        const surplus = -need.get(u.location)!;
        if (surplus < this.power([u])) continue;
      }
      const from = u.location;
      let goal: string | undefined;
      let bestScore = -Infinity;
      for (const r of goals) {
        const d = this.distTo(r).get(u.location);
        if (d === undefined || (r !== u.location && need.get(r)! <= 0)) continue;
        const score = need.get(r)! - d * 2;
        if (score > bestScore || (score === bestScore && goal !== undefined && r < goal)) { bestScore = score; goal = r; }
      }
      if (!goal || goal === from) continue;
      const to = this.step(u, goal, moves);
      if (to !== from && goals.has(from)) need.set(from, need.get(from)! + this.power([u]));
      if (to === goal) need.set(goal, need.get(goal)! - this.power([u]));
    }
  }

  private moveAir(op: Option | null, moves: Move[]): void {
    const { map, rules } = this.world;
    const s = this.state;
    const ranked = [...this.front].sort((a, b) => this.threat(b) - this.threat(a) || a.localeCompare(b));
    const bombing = this.bombOil(moves);
    for (const u of s.units) {
      if (u.kind !== 'air' || !this.mine(u) || bombing.has(u.id)) continue;
      const reach = overlandReach(s, map, rules, this.side, u);
      const to = op && reach.has(op.from) ? op.from : ranked.find((r) => reach.has(r));
      if (to && to !== u.location) { moves.push({ unit: u.id, to }); u.location = to; }
    }
  }

  /**
   * Bombers for an enemy oilfield in range (Ploiesti from Greece): the strongest air fleet of a bombing power that can
   * reach a base in range flies there, or stays if it is there already. Returns the fleets it sent.
   */
  private bombOil(moves: Move[]): Set<string> {
    const { map, rules, scenario } = this.world;
    const s = this.state;
    const sent = new Set<string>();
    for (const [field, def] of Object.entries(scenario.resources.oil.bombing ?? {})) {
      if (regionSide(s, field) !== this.enemy) continue;
      const inRange = withinRange(map, field, def.range);
      const bases = (u: Unit) => [...overlandReach(s, map, rules, this.side, u)].filter((r) => inRange.has(r)).sort();
      const fleets = s.units
        .filter((u) => u.kind === 'air' && this.mine(u) && def.by.includes(u.nation) && u.strength >= def.minAir && bases(u).length)
        .sort((a, b) => Number(inRange.has(b.location)) - Number(inRange.has(a.location)) || b.strength - a.strength || a.id.localeCompare(b.id));
      const u = fleets[0];
      if (!u) continue;
      sent.add(u.id);
      if (inRange.has(u.location)) continue;
      // The base furthest from the enemy's armies.
      const to = bases(u).sort((a, b) => this.threat(a) - this.threat(b) || a.localeCompare(b))[0];
      moves.push({ unit: u.id, to });
      u.location = to;
    }
    return sent;
  }

  /** Fleets go where the enemy fleet outnumbers ours next to our coasts, if they can be spared. */
  private moveFleets(moves: Move[]): void {
    const { map, rules } = this.world;
    const s = this.state;
    const coastValue = (z: string) => map.seaZones[z].coast
      .filter((c) => regionSide(s, c) === this.side)
      .reduce((t, c) => t + map.regions[c].industry + 3 * landUnitsAt(s, c).filter((u) => this.mine(u)).length, 0);
    const zones = Object.keys(map.seaZones)
      .filter((z) => fleetStrength(s, z, this.enemy) > 0 && coastValue(z) > 0)
      .sort((a, b) => coastValue(b) - coastValue(a) || a.localeCompare(b));
    const moved = new Set<string>();
    for (const z of zones) {
      const gap = () => fleetStrength(s, z, this.enemy) - fleetStrength(s, z, this.side);
      if (gap() < 0) continue;
      const spare = s.units
        .filter((u) => u.kind === 'fleet' && this.mine(u) && !moved.has(u.id) && u.location !== z && zoneReach(map, u.location, rules.movement.fleet).has(z))
        .filter((u) => {
          const left = fleetStrength(s, u.location, this.side) - u.strength;
          const enemyThere = fleetStrength(s, u.location, this.enemy);
          return enemyThere === 0 || left > enemyThere;
        })
        .sort((a, b) => b.strength - a.strength || a.id.localeCompare(b.id));
      for (const u of spare) {
        if (gap() < 0) break;
        moves.push({ unit: u.id, to: z });
        u.location = z;
        moved.add(u.id);
      }
    }
  }

  // ---------- 4 attacks ----------

  private attacks(ops: Option[]): Attack[] {
    const { map, rules } = this.world;
    const s = this.state;
    const attacks: Attack[] = [];
    const usedFrom = new Set<string>();
    const usedTarget = new Set<string>();
    const strike = (from: string, target: string, units: Unit[], major: boolean) => {
      // Winners advance into the region they take, so leave enough behind to hold `from` against its other
      // enemy neighbours (weakest army groups stay), and keep the capital garrisoned.
      const otherThreat = this.threat(from, target);
      const stay: Unit[] = [];
      const go = [...units].sort((x, y) => y.strength - x.strength || x.id.localeCompare(y.id));
      const isCapital = this.majors.some((n) => s.nations[n].capital === from);
      while (go.length && ((otherThreat > 0 && this.defenceAt(from, stay) < otherThreat * this.knobs.holdRatio) || (isCapital && !stay.length))) stay.push(go.pop()!);
      if (!go.length) return false;
      const { attack, defence } = this.odds(from, target, go, this.airAt(from));
      if (winChances(attack, defence, rules).win < (major ? this.knobs.majorMinWin : this.knobs.minorMinWin)) return false;
      attacks.push({ from, target, units: go.map((u) => u.id), major });
      usedFrom.add(from);
      usedTarget.add(target);
      return true;
    };
    for (const op of ops) if (!usedFrom.has(op.from) && !usedTarget.has(op.target)) strike(op.from, op.target, landUnitsAt(s, op.from).filter((u) => this.mine(u)), true);
    const options: Option[] = [];
    for (const from of map.regionIds) {
      if (regionSide(s, from) !== this.side || usedFrom.has(from)) continue;
      const units = landUnitsAt(s, from).filter((u) => this.mine(u));
      const lead = this.mayAttackFrom(units);
      if (!lead) continue;
      for (const target of landNeighbours(map, from)) {
        if (usedTarget.has(target) || !this.isTarget(lead, target)) continue;
        const { attack, defence } = this.odds(from, target, units, this.airAt(from));
        const { win, ev } = this.payoff(lead, target, units, attack, defence, false);
        if (win < this.knobs.minorMinWin || ev <= 0) continue;
        options.push({ from, target, units, attack, defence, win, decisive: 0, ev });
      }
    }
    options.sort((a, b) => b.ev - a.ev || a.from.localeCompare(b.from) || a.target.localeCompare(b.target));
    for (const o of options) {
      if (usedFrom.has(o.from) || usedTarget.has(o.target)) continue;
      strike(o.from, o.target, o.units, false);
    }
    return attacks;
  }
}

/** Repairs, then strength for the army groups that need it most, then new army groups at the capital. */
function spendFor(world: World, state: CampaignState, nations: string[], front: Set<string>, supplied: Set<string> | null, knobs: AiKnobs): Purchase[] {
  const { map, rules } = world;
  const purchases: Purchase[] = [];
  for (const nation of nations) {
    const n = state.nations[nation];
    // Income has not been paid yet when orders are written, so budget on bank + last income.
    let budget = n.bank + n.lastIncome;
    const inSupply = (r: string) => (supplied ? supplied.has(r) : state.regions[r]?.controller === nation);
    const mine = state.units.filter((u) => u.nation === nation && isLand(u) && inSupply(u.location));
    const byNeed = [...mine].sort((a, b) => Number(front.has(b.location)) - Number(front.has(a.location)) || a.strength - b.strength);
    for (const u of byNeed) {
      const amount = Math.min(u.full - u.strength, Math.floor(budget / rules.costs.repair));
      if (amount > 0) {
        purchases.push({ nation, kind: 'repair', target: u.id, amount });
        budget -= amount * rules.costs.repair;
      }
    }
    const planned = new Map<string, number>();
    for (const b of state.builds) if (b.target) planned.set(b.target, (planned.get(b.target) ?? 0) + 1);
    const oil = resourceAccess(state, map, world.scenario, nation).oil;
    const every = knobs.armourEvery[nation] ?? knobs.armourEvery.default ?? 3;
    let guard = 0;
    let fresh = 0;
    while (budget >= rules.costs.infantry && guard++ < 30) {
      const wantArmour = oil && every > 0 && budget >= rules.costs.armour && guard % every === 0;
      const kind = wantArmour ? 'armour' : 'infantry';
      const candidates = byNeed
        .filter((u) => u.kind === kind && u.full + (planned.get(u.id) ?? 0) < rules.maxStrength[kind])
        .sort((a, b) => Number(front.has(b.location)) - Number(front.has(a.location)) || (a.full + (planned.get(a.id) ?? 0)) - (b.full + (planned.get(b.id) ?? 0)));
      const target = candidates[0];
      if (target) {
        purchases.push({ nation, kind, target: target.id });
        planned.set(target.id, (planned.get(target.id) ?? 0) + 1);
      } else if (fresh < knobs.newUnitsPerSeason && n.capital && state.regions[n.capital].controller === nation && inSupply(n.capital)) {
        purchases.push({ nation, kind, location: n.capital });
        fresh += 1;
      } else break;
      budget -= rules.costs[kind];
    }
  }
  return purchases;
}

export function planOrders(world: World, input: CampaignState, side: Side): SideOrders {
  const state: CampaignState = structuredClone(input);
  const cards = planCards(world, input, side);
  const mobilisation = planMobilisation(world, input, side);
  const planned = new Planner(world, state, side).plan();
  const orders = Object.keys(mobilisation).length ? { ...planned, mobilisation } : planned;
  if (!Object.keys(cards).length) return orders;
  // A card that spends the season's Major offensive (Norway) turns the planned Majors into ordinary attacks.
  const spent = cardsOnOffer(world, input).some((o) => cards[o.card.id] && o.card.options[cards[o.card.id]].effects.some((e) => e.kind === 'noMajor'));
  const attacks = spent ? orders.attacks?.map((a) => ({ ...a, major: false })) : orders.attacks;
  return { ...orders, attacks, cards };
}

/**
 * The computer's mobilisation: from a set season, a power at war goes over to total war with a fixed chance each season
 * (rules.ai.totalWar), drawn from the campaign seed. It never steps back down, and it does not make the bet once its
 * resolve is down to minWill.
 */
export function planMobilisation(world: World, state: CampaignState, side: Side): Record<string, Mobilisation> {
  const out: Record<string, Mobilisation> = {};
  const policy = world.rules.ai?.totalWar ?? {};
  const switchCost = world.rules.mobilisation.total.willCostOnSwitch ?? 0;
  for (const id of activeMajors(state)) {
    const n = state.nations[id];
    const p = policy[id];
    if (!p || sideOf(state, id) !== side || n.mobilisation !== 'war') continue;
    if (state.turn < turnOf(p.from)) continue;
    if (n.will !== null && n.will <= Math.max(switchCost + 1, p.minWill ?? 0)) continue;
    if (hashRandom(state.seed, `total:${id}:${state.turn}`) < p.chance) out[id] = 'total';
  }
  return out;
}

/**
 * Spending for major powers that are not at war yet (Italy before it joins, the Soviet Union under the pact):
 * they arm at home, strengthening army groups on borders with the warring sides first.
 */
export function planNeutralOrders(world: World, input: CampaignState): SideOrders {
  const state: CampaignState = structuredClone(input);
  const nations = activeMajors(state).filter((id) => state.nations[id].alignment === 'neutral');
  if (!nations.length) return {};
  const border = new Set(world.map.regionIds.filter((id) => nations.includes(state.regions[id].controller)
    && landNeighbours(world.map, id).some((n) => regionSide(state, n) !== 'neutral')));
  return { purchases: spendFor(world, state, nations, border, null, knobsFor(world, state, 'neutral')) };
}
