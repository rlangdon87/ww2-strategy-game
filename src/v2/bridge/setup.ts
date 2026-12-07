// From the Europe map into the battle: turns the campaign situation into a starting setup for a zoom-in battle.
// It only edits the battle's own scenario data (a copy), so the battle engine needs no changes.
// Design: https://claude.ai/artifact/F9nW9hVD3u6QqL1NSzqSe9 ("From the map into the battle").
import type { PlanEffect, Rules as BattleRules, Scenario as BattleScenario, ScenarioUnit, ScoringMarks } from '../../engine/types';
import { seasonOf } from '../calendar';
import { weatherFactor } from '../combat';
import { resourceAccess } from '../economy';
import { regionSide } from '../state';
import type { World } from '../season';
import type { BattleRequest, CampaignState, SeasonName, Side } from '../types';
import { theatreForces, type BattleSide, type Theatre } from './theatres';

export interface BattleSetup {
  theatre: string;
  scenario: BattleScenario;
  /** What the campaign said about this battle (also the key into the outcome tables). */
  situation: BattleSituation;
  /** Dice seed for the battle, taken from the campaign so a replay gives the same battle. */
  seed: number;
  /** Strength scale applied to each battle nation (1 = as in history, 0 = absent). */
  scale: Record<string, number>;
  /** Campaign army groups that take part. */
  units: string[];
  /** Campaign side of each battle side. */
  sides: Record<BattleSide, Side>;
  /** Strength steps each battle side fields (including later arrivals). */
  steps: Record<BattleSide, number>;
  notes: string[];
}

/** Everything about the campaign that changes the battle. Plain data: the outcome-table tool builds these directly. */
export interface BattleSituation {
  season: SeasonName;
  /** Calendar year the battle starts in. */
  year: number;
  /** e.g. "Summer 1940". */
  label: string;
  /** Strength scale per battle nation code; 0 = no units. */
  scale: Record<string, number>;
  /** Battle nation codes out of the war (units and surrender rule removed). */
  outOfWar: string[];
  /** Theatre regions held by the attacker's side (their cities start with it). */
  heldByGerman: string[];
  /** Orders-per-turn change per side from air power (-1, 0 or +1). */
  cpShift: Record<BattleSide, number>;
  /** The defender's national will. */
  will: number;
  /** Sides short of oil. */
  oilShort: BattleSide[];
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const ADJECTIVE: Record<string, string> = { de: 'German', fr: 'French', uk: 'British', be: 'Belgian', nl: 'Dutch' };

/** Reads the campaign: which army groups fight, how strong each side is against history, air, will, oil, season. */
export function situationFor(world: World, state: CampaignState, th: Theatre, req: BattleRequest): { situation: BattleSituation; units: string[] } {
  const { map, rules, scenario } = world;
  const forces = theatreForces(world, state, th, req.side);
  const info = seasonOf(state.turn);
  const toBattle = (side: Side | 'neutral'): BattleSide => (side === th.sides.german ? 'german' : 'allied');

  const scale: Record<string, number> = {};
  const outOfWar: string[] = [];
  for (const [code, nation] of Object.entries(th.nations)) {
    const n = state.nations[nation];
    if (!n || n.status !== 'active') { outOfWar.push(code); scale[code] = 0; continue; }
    const have = forces.strength[nation] ?? 0;
    if (have <= 0) { scale[code] = 0; continue; }
    const smooth = th.scaleSmoothing ?? 0;
    let ratio = (have + smooth) / ((th.baseline[nation] || have) + smooth);
    if (nation === req.nation) ratio *= weatherFactor(rules, info.season, map.regions[req.target].nation, req.nation);
    scale[code] = Math.round(Math.max(th.scaleLimits[0], Math.min(th.scaleLimits[1], ratio)) * 100) / 100;
  }

  const cpShift = { german: 0, allied: 0 } as Record<BattleSide, number>;
  for (const bs of ['german', 'allied'] as BattleSide[]) {
    const side = th.sides[bs];
    const air = forces.air[side].reduce((t, u) => t + u.strength, 0);
    const ratio = air / (th.airBaseline[side] || 1);
    cpShift[bs] = Math.max(-1, Math.min(1, Math.round(Math.log2(Math.max(ratio, 0.01)))));
  }

  const oilShort: BattleSide[] = [];
  if (th.oilShort) {
    for (const bs of ['german', 'allied'] as BattleSide[]) {
      const majors = [...new Set(Object.values(th.nations))].filter((n) => state.nations[n]?.major && toBattle(state.nations[n].alignment) === bs);
      if (majors.some((n) => !resourceAccess(state, map, scenario, n).oil)) oilShort.push(bs);
    }
  }

  return {
    situation: {
      season: info.season,
      year: info.season === 'winter' ? info.year + 1 : info.year,
      label: info.label,
      scale,
      outOfWar,
      heldByGerman: th.regions.filter((r) => toBattle(regionSide(state, r)) === 'german'),
      cpShift,
      will: state.nations[th.will.nation]?.will ?? th.will.baseline,
      oilShort,
    },
    units: [...forces.land.axis, ...forces.land.allies].map((u) => u.id),
  };
}

/** Writes the battle's scenario for a situation: a copy of the template with only its starting data changed. */
export function scenarioFor(th: Theatre, sit: BattleSituation, template: BattleScenario, battleRules: BattleRules): { scenario: BattleScenario; notes: string[] } {
  const sc: BattleScenario = structuredClone(template);
  const notes: string[] = [];

  // Armies: each nation's divisions grow or shrink with its campaign strength in the theatre.
  for (const [code, nation] of Object.entries(th.nations)) {
    if (!sc.units.some((u) => u.nation === code)) continue;
    const name = ADJECTIVE[code] ?? code;
    if (sit.outOfWar.includes(code)) {
      sc.units = sc.units.filter((u) => u.nation !== code);
      sc.surrender = sc.surrender?.filter((x) => x.nation !== code);
      notes.push(`${nation} is out of the war: no ${name} units`);
      continue;
    }
    const ratio = sit.scale[code] ?? 1;
    if (ratio <= 0) {
      sc.units = sc.units.filter((u) => u.nation !== code);
      notes.push(`No ${name} army groups in the theatre: no ${name} units`);
      continue;
    }
    if (ratio !== 1) sc.units = scaleNation(sc.units, code, ratio, battleRules);
  }

  // Cities start with whoever holds their region on the Europe map. The battle's score only counts cities taken
  // during it, so a share of what Germany already holds counts as banked (applied to the score lines below).
  const regionOf = new Map<string, string>();
  for (const [r, places] of Object.entries(th.keyPlaces)) for (const p of places) regionOf.set(p, r);
  let held = 0;
  for (const p of sc.places) {
    const r = regionOf.get(p.name);
    if (!r) continue;
    const was = p.owner;
    p.owner = sit.heldByGerman.includes(r) ? 'german' : 'allied';
    if (was === 'allied' && p.owner === 'german') held += p.vp;
    else if (was === 'german' && p.owner === 'allied') held -= p.vp;
  }
  const banked = Math.round(held * (th.bankedShare ?? 0));

  // Air power: orders per turn.
  for (const bs of ['german', 'allied'] as BattleSide[]) {
    const shift = sit.cpShift[bs] ?? 0;
    sc.commandPoints[bs] = Math.max(1, template.commandPoints[bs] + shift);
    if (shift) notes.push(`${sc.sides[bs].name} ${shift > 0 ? 'rule the air' : 'are short of aircraft'}: ${shift > 0 ? '+1' : '-1'} order per turn`);
  }

  // The defender's will: how far ahead the attacker must get before it asks for an armistice.
  const shift = Math.max(th.will.range[0], Math.min(th.will.range[1], (sit.will - th.will.baseline) * th.will.pointsPerWill));
  // The same shifts apply to the known-results marks, which replace these in known-results games.
  const marks = (base: Partial<ScoringMarks>): Partial<ScoringMarks> => {
    const out: Partial<ScoringMarks> = {};
    if (base.germanVictoryAt !== undefined) out.germanVictoryAt = base.germanVictoryAt + shift - banked;
    if (base.germanDecisiveAt !== undefined) out.germanDecisiveAt = Math.max(base.germanDecisiveAt + shift - banked, (out.germanVictoryAt ?? -Infinity) + 10);
    if (base.alliedVictoryAt !== undefined) out.alliedVictoryAt = base.alliedVictoryAt - banked;
    if (base.alliedDecisiveAt !== undefined) out.alliedDecisiveAt = base.alliedDecisiveAt - banked;
    return out;
  };
  Object.assign(sc.scoring, marks(template.scoring));
  if (template.scoring.known) sc.scoring.known = { ...template.scoring.known, ...marks(template.scoring.known) };
  const victoryAt = sc.scoring.germanVictoryAt;
  if (banked) notes.push(`Germany already holds ${held} points of cities: ${banked} count toward its score`);
  if (shift || banked) notes.push(`${th.will.nation} will ${sit.will}: armistice at +${victoryAt}${sc.scoring.known?.germanVictoryAt !== undefined ? ` (+${sc.scoring.known.germanVictoryAt} with known results)` : ''}`);

  // Oil: a side cut off from oil moves its tanks and lorries more slowly, for the whole battle.
  if (th.oilShort) {
    for (const bs of sit.oilShort) {
      const effect: PlanEffect = { kind: 'moveBonus', filter: { side: bs, mech: true }, amount: th.oilShort.mechMove, from: 1, to: sc.turns };
      sc.startEffects = [...(sc.startEffects ?? []), effect];
      notes.push(`${sc.sides[bs].name} are short of oil: tanks and lorries move ${-th.oilShort.mechMove} less`);
    }
  }

  // Dates follow the season.
  const [day, month] = th.startDates[sit.season];
  sc.dates = turnDates(day, month, sit.year, sc.turns, th.turnDays);
  sc.id = `${template.id}@${sit.year}-${sit.season}`;
  sc.name = `${th.name}, ${sit.label}`;
  sc.description = sc.description.replace(/^\d+ \w+ \d{4}\./, `${day} ${MONTH_NAMES[month - 1]} ${sit.year}.`);
  return { scenario: sc, notes };
}

/** Strength steps each side fields in a scenario (including later arrivals). */
export function fieldedSteps(sc: BattleScenario, battleRules: BattleRules): Record<BattleSide, number> {
  const out = { german: 0, allied: 0 } as Record<BattleSide, number>;
  for (const u of sc.units) out[u.side] += u.steps ?? battleRules.unitTypes[u.type].maxSteps;
  return out;
}

export function buildBattleSetup(
  world: World, state: CampaignState, th: Theatre, req: BattleRequest, template: BattleScenario, battleRules: BattleRules,
): BattleSetup {
  const { situation, units } = situationFor(world, state, th, req);
  const { scenario, notes } = scenarioFor(th, situation, template, battleRules);
  return {
    theatre: th.id,
    scenario,
    situation,
    seed: battleSeed(state.seed, `battle:${state.turn}:${req.target}`),
    scale: situation.scale,
    units,
    sides: th.sides,
    steps: fieldedSteps(scenario, battleRules),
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
