// From the Europe map into the battle: turns the campaign situation into a starting setup for a zoom-in battle.
// It only edits the battle's own scenario data (a copy), so the battle engine needs no changes.
// Design: https://claude.ai/artifact/F9nW9hVD3u6QqL1NSzqSe9 ("From the map into the battle").
import type { PlanEffect, Rules as BattleRules, Scenario as BattleScenario, ScenarioUnit } from '../../engine/types';
import { seasonOf } from '../calendar';
import { weatherFactor } from '../combat';
import { resourceAccess } from '../economy';
import { regionSide } from '../state';
import type { World } from '../season';
import type { BattleRequest, CampaignState, Side } from '../types';
import { theatreForces, type BattleSide, type Theatre } from './theatres';

export interface BattleSetup {
  theatre: string;
  scenario: BattleScenario;
  /** Dice seed for the battle, taken from the campaign so a replay gives the same battle. */
  seed: number;
  /** Strength scale applied to each battle nation (1 = as in history). */
  scale: Record<string, number>;
  /** Campaign army groups that take part. */
  units: string[];
  /** Campaign side of each battle side. */
  sides: Record<BattleSide, Side>;
  /** Strength steps each battle side fields (including later arrivals). */
  steps: Record<BattleSide, number>;
  notes: string[];
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const ADJECTIVE: Record<string, string> = { de: 'German', fr: 'French', uk: 'British', be: 'Belgian', nl: 'Dutch' };

export function buildBattleSetup(
  world: World, state: CampaignState, th: Theatre, req: BattleRequest, template: BattleScenario, battleRules: BattleRules,
): BattleSetup {
  const { map, rules, scenario } = world;
  const sc: BattleScenario = structuredClone(template);
  const notes: string[] = [];
  const forces = theatreForces(world, state, th, req.side);
  const info = seasonOf(state.turn);
  const toBattle = (side: Side | 'neutral'): BattleSide => (side === th.sides.german ? 'german' : 'allied');
  const steps = (u: ScenarioUnit) => u.steps ?? battleRules.unitTypes[u.type].maxSteps;

  // Armies: each nation's divisions grow or shrink with its campaign strength in the theatre.
  const scale: Record<string, number> = {};
  for (const [code, nation] of Object.entries(th.nations)) {
    const n = state.nations[nation];
    if (!sc.units.some((u) => u.nation === code)) continue;
    if (!n || n.status !== 'active') {
      sc.units = sc.units.filter((u) => u.nation !== code);
      sc.surrender = sc.surrender?.filter((s) => s.nation !== code);
      scale[code] = 0;
      notes.push(`${n?.name ?? nation} is out of the war: no ${ADJECTIVE[code] ?? code} units`);
      continue;
    }
    const have = forces.strength[nation] ?? 0;
    if (have <= 0) {
      sc.units = sc.units.filter((u) => u.nation !== code);
      scale[code] = 0;
      notes.push(`No ${n.name} army groups in the theatre: no ${ADJECTIVE[code] ?? code} units`);
      continue;
    }
    const smooth = th.scaleSmoothing ?? 0;
    let ratio = (have + smooth) / ((th.baseline[nation] || have) + smooth);
    if (nation === req.nation) ratio *= weatherFactor(rules, info.season, map.regions[req.target].nation, req.nation);
    ratio = Math.max(th.scaleLimits[0], Math.min(th.scaleLimits[1], ratio));
    scale[code] = Math.round(ratio * 100) / 100;
    sc.units = scaleNation(sc.units, code, ratio, battleRules);
  }

  // Cities start with whoever holds their region on the Europe map.
  const regionOf = new Map<string, string>();
  for (const [r, places] of Object.entries(th.keyPlaces)) for (const p of places) regionOf.set(p, r);
  for (const p of sc.places) {
    const r = regionOf.get(p.name);
    if (r) p.owner = toBattle(regionSide(state, r));
  }

  // Air power: orders per turn.
  for (const bs of ['german', 'allied'] as BattleSide[]) {
    const side = th.sides[bs];
    const air = forces.air[side].reduce((t, u) => t + u.strength, 0);
    const ratio = air / (th.airBaseline[side] || 1);
    const shift = Math.max(-1, Math.min(1, Math.round(Math.log2(Math.max(ratio, 0.01)))));
    sc.commandPoints[bs] = Math.max(1, template.commandPoints[bs] + shift);
    if (shift) notes.push(`${sc.sides[bs].name} ${shift > 0 ? 'rule the air' : 'are short of aircraft'}: ${shift > 0 ? '+1' : '-1'} order per turn`);
  }

  // The defender's will: how far ahead the attacker must get before it asks for an armistice.
  const willNation = state.nations[th.will.nation];
  const will = willNation?.will ?? th.will.baseline;
  const victoryAt = Math.max(th.will.min, Math.min(th.will.max, template.scoring.germanVictoryAt + (will - th.will.baseline) * th.will.pointsPerWill));
  sc.scoring.germanVictoryAt = victoryAt;
  sc.scoring.germanDecisiveAt = Math.max(template.scoring.germanDecisiveAt + (victoryAt - template.scoring.germanVictoryAt), victoryAt + 10);
  if (victoryAt !== template.scoring.germanVictoryAt) notes.push(`${willNation?.name ?? th.will.nation} will ${will}: armistice at +${victoryAt}`);

  // Oil: a side cut off from oil moves its tanks and lorries more slowly.
  if (th.oilShort) {
    for (const bs of ['german', 'allied'] as BattleSide[]) {
      const majors = [...new Set(Object.values(th.nations))].filter((n) => state.nations[n]?.major && toBattle(state.nations[n].alignment) === bs);
      const short = majors.some((n) => !resourceAccess(state, map, scenario, n).oil);
      if (!short || !sc.plans?.[bs]?.length) continue;
      const effect: PlanEffect = { kind: 'moveBonus', filter: { side: bs, mech: true }, amount: th.oilShort.mechMove, from: 1, to: sc.turns };
      for (const plan of sc.plans[bs]) plan.effects = [...(plan.effects ?? []), effect];
      notes.push(`${sc.sides[bs].name} are short of oil: tanks and lorries move ${-th.oilShort.mechMove} less`);
    }
  }

  // Dates follow the season.
  const [day, month] = th.startDates[info.season];
  const year = info.season === 'winter' ? info.year + 1 : info.year;
  sc.dates = turnDates(day, month, year, sc.turns, th.turnDays);
  sc.id = `${template.id}@${info.key}`;
  sc.name = `${th.name}, ${info.label}`;
  sc.description = sc.description.replace(/^\d+ \w+ \d{4}\./, `${day} ${MONTH_NAMES[month - 1]} ${year}.`);

  const fielded = { german: 0, allied: 0 } as Record<BattleSide, number>;
  for (const u of sc.units) fielded[u.side] += steps(u);
  return {
    theatre: th.id,
    scenario: sc,
    seed: battleSeed(state.seed, `battle:${state.turn}:${req.target}`),
    scale,
    units: [...forces.land.axis, ...forces.land.allies].map((u) => u.id),
    sides: th.sides,
    steps: fielded,
    notes,
  };
}

/**
 * Scales one nation's strength steps. Cuts come from reserves first (thinned, then dropped, latest first), then the
 * front line the same way, and never remove headquarters or fortresses; extra strength arrives as reserve divisions on turns 2 to 4.
 */
export function scaleNation(units: ScenarioUnit[], code: string, ratio: number, rules: BattleRules): ScenarioUnit[] {
  const steps = (u: ScenarioUnit) => u.steps ?? rules.unitTypes[u.type].maxSteps;
  const fixed = (u: ScenarioUnit) => !!rules.unitTypes[u.type].hq || rules.unitTypes[u.type].movement === 0;
  const mine = units.filter((u) => u.nation === code);
  const total = mine.reduce((t, u) => t + steps(u), 0);
  const target = Math.round(total * ratio);
  let out = units.map((u) => ({ ...u }));
  if (target < total) {
    let need = total - target;
    const isReserve = (u: ScenarioUnit) => (u.arrivesTurn ?? 1) > 1;
    const pool = (reserve: boolean) => out.filter((u) => u.nation === code && !fixed(u) && isReserve(u) === reserve);
    // Reserves first (thinned, then dropped, latest arrivals first), then the front line the same way.
    for (const reserve of [true, false]) {
      while (need > 0) {
        const u = pool(reserve).filter((x) => steps(x) > 1)
          .sort((a, b) => steps(b) - steps(a) || (b.arrivesTurn ?? 1) - (a.arrivesTurn ?? 1) || a.id.localeCompare(b.id))[0];
        if (!u) break;
        u.steps = steps(u) - 1;
        need -= 1;
      }
      while (need > 0) {
        const u = pool(reserve).sort((a, b) => (b.arrivesTurn ?? 1) - (a.arrivesTurn ?? 1) || b.id.localeCompare(a.id))[0];
        if (!u) break;
        out = out.filter((x) => x !== u);
        need -= steps(u);
      }
    }
  } else if (target > total) {
    let need = target - total;
    const mobile = out.filter((u) => u.nation === code && !fixed(u));
    const reserves = mobile.filter((u) => (u.arrivesTurn ?? 1) > 1);
    const models = (reserves.length ? reserves : mobile).sort((a, b) => a.id.localeCompare(b.id));
    for (let k = 0; need > 0 && models.length; k++) {
      const m = models[k % models.length];
      const s = Math.min(steps(m), need);
      const typeName = rules.unitTypes[m.type].name.toLowerCase();
      out.push({
        ...m,
        id: `${m.id}+r${k + 1}`,
        name: `${ADJECTIVE[code] ?? code} reserve ${typeName} ${k + 1}`,
        steps: s,
        arrivesTurn: Math.max(2, Math.min(4, (m.arrivesTurn ?? 1) + 1 + (k % 3))),
        traits: m.traits ? [...m.traits] : undefined,
        arms: m.arms ? [...m.arms] : undefined,
      });
      need -= s;
    }
  }
  return out;
}

/** "10 May", "13 May", ... for each turn. */
export function turnDates(day: number, month: number, year: number, turns: number, every: number): string[] {
  const out: string[] = [];
  const d = new Date(Date.UTC(year, month - 1, day));
  for (let i = 0; i < turns; i++) {
    out.push(`${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`);
    d.setUTCDate(d.getUTCDate() + every);
  }
  return out;
}

/** A battle seed from the campaign seed and a label, without touching the campaign's random numbers. */
export function battleSeed(seed: number, label: string): number {
  let h = (seed ^ 0x2545f491) >>> 0;
  for (let i = 0; i < label.length; i++) h = Math.imul(h ^ label.charCodeAt(i), 0x01000193) >>> 0;
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b) >>> 0; h ^= h >>> 13;
  return (h % 2147483646) + 1;
}
