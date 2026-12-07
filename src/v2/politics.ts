// The politics layer, step P1: neutrals on a lean.
//   Four neutrals (Spain, Turkey, Yugoslavia, Greece) lean between the two sides on a track from -3 (Allied) to +3
//   (Axis). The lean moves by itself at the end of each season: a Major offensive won nearby, a neighbour's capital
//   falling, or an army three times the neutral's own on its border pulls it one step toward that side (one step a
//   season at most). Every step toward a side can give that side a favour (trade, chrome). At the end of the track the
//   neutral joins that side. A neutral that is attacked still joins the other side at once (season.ts), and dated
//   events can join or nudge it too (the Belgrade pact, Mussolini's war on Greece).
//   When a leaning neutral is won over (its lean reaches the end), every major power on the side it joins gains resolve
//   and every major power on the other side loses some (rules.politics.joinWill).
// Step P2: Stalin's trust in the pact, a fuse of three pips. German moves burn a pip each (Romania guaranteed,
//   Bulgaria or Yugoslavia in the Axis, armies gathered in the East, Molotov's price unanswered), once each, at the
//   end of the season they happen. A year of deliveries paid on time lets the first blow that year pass. A worried
//   Stalin (one pip or none) sends Germany more goods to buy time but quietly readies the Red Army: in the season it is
//   attacked the USSR defends at three-quarters strength instead of half, at full strength if Britain's warning was
//   pressed while he was worried (the Warn Stalin card).
// See the design doc linked from src/v2/README.md (Politics).
import { changeWill, conditionMet } from './events';
import { turnOf } from './calendar';
import { isWin } from './combat';
import { landNeighbours } from './map';
import type { Rules } from './rules';
import type { LeanFavour, LeanSetup, Scenario, TrustSetup } from './scenario';
import { heldRegions, isLand, sideOf } from './state';
import type { CampaignState, PoliticsState, SeasonReport, Side, StrategicMap } from './types';

/** The world a politics step needs (the season's World, without importing season.ts). */
interface PoliticsWorld {
  map: StrategicMap;
  rules: Rules;
  scenario: Scenario;
}

export const POLITICS_DEFAULTS = { winRange: 2, borderRatio: 3, borderEvery: 4, joinAt: 3, maxStep: 1, joinWill: { friend: 1, enemy: -1 } };

function knobs(rules: Rules) {
  return { ...POLITICS_DEFAULTS, ...(rules.politics ?? {}) };
}

/** +1 for a step toward the Axis, -1 toward the Allies. */
const sign = (side: Side) => (side === 'axis' ? 1 : -1);
const sideName = (side: Side) => (side === 'axis' ? 'Axis' : 'Allies');

/** The starting politics state for a scenario (absent when the scenario has no leaning neutrals). */
export function initialPolitics(scenario: Scenario): PoliticsState | undefined {
  const leans = scenario.politics?.leans;
  if (!leans) return undefined;
  const trust = scenario.politics?.trust;
  return {
    lean: Object.fromEntries(Object.entries(leans).map(([id, l]) => [id, l.start])),
    why: Object.fromEntries(Object.entries(leans).map(([id, l]) => [id, l.why])),
    pressed: {},
    ...(trust ? { trust: { pips: trust.start, why: trust.why, burned: [] } } : {}),
  };
}

/** Regions within `range` land steps of any of `from` (a local walk, so economy.ts can import this file). */
function within(map: StrategicMap, from: string[], range: number): Set<string> {
  const seen = new Set(from);
  let frontier = from;
  for (let i = 0; i < range; i++) {
    frontier = frontier.flatMap((id) => landNeighbours(map, id)).filter((n) => !seen.has(n));
    frontier.forEach((n) => seen.add(n));
  }
  return seen;
}

function homeRegions(map: StrategicMap, nationId: string): string[] {
  return map.regionIds.filter((r) => map.regions[r].nation === nationId);
}

function limits(cfg: LeanSetup, rules: Rules): { min: number; max: number; joinAt: number | null } {
  const joinAt = cfg.joinAt === undefined ? knobs(rules).joinAt : cfg.joinAt;
  return { min: cfg.min ?? -3, max: cfg.max ?? 3, joinAt };
}

/** One pull on a neutral this season: the side it pulls toward and why, in words for the report and the dial. */
export interface LeanPush {
  side: Side;
  why: string;
  border?: boolean;
}

/** What pulled this neutral this season (before the one-step limit). */
export function leanPushes(world: PoliticsWorld, state: CampaignState, report: SeasonReport | undefined, nationId: string): LeanPush[] {
  const { map, rules } = world;
  const k = knobs(rules);
  const home = homeRegions(map, nationId);
  const out: LeanPush[] = [];
  const near = within(map, home, k.winRange);
  const homeSet = new Set(home);
  const neighbours = new Set<string>();
  for (const r of home) for (const n of landNeighbours(map, r)) if (!homeSet.has(n)) neighbours.add(n);
  const borderNations = new Set([...neighbours].map((r) => map.regions[r].nation));

  for (const b of report?.battles ?? []) {
    const side = sideOf(state, b.attacker);
    if (side === 'neutral' || homeSet.has(b.target)) continue;
    const who = state.nations[b.attacker]?.name ?? b.attacker;
    if (b.major && isWin(b.band) && near.has(b.target)) out.push({ side, why: `${who}'s victory in ${map.regions[b.target].name}` });
    // A neighbour falls: a major power's capital taken, or a smaller neighbour knocked out of the war.
    for (const c of b.captured) {
      const fallen = state.nations[map.regions[c].nation];
      if (!fallen || fallen.id === nationId || !borderNations.has(fallen.id)) continue;
      const falls = fallen.major ? fallen.capital === c : fallen.status !== 'active';
      if (falls && !out.some((x) => x.why.startsWith(`${fallen.name} `))) out.push({ side, why: `${fallen.name} fell to ${who}` });
    }
  }

  // Troops on the border, at most once a year.
  const last = state.politics?.pressed[nationId];
  if (last === undefined || state.turn - last >= k.borderEvery) {
    const own = state.units.filter((u) => u.nation === nationId && isLand(u)).reduce((t, u) => t + u.strength, 0);
    if (own > 0) {
      for (const side of ['axis', 'allies'] as Side[]) {
        const massed = state.units
          .filter((u) => isLand(u) && neighbours.has(u.location) && sideOf(state, u.nation) === side)
          .reduce((t, u) => t + u.strength, 0);
        if (massed >= k.borderRatio * own) out.push({ side, why: `${sideName(side)} armies massed on the border`, border: true });
      }
    }
  }
  return out;
}

/** Favours in force for a nation from neutrals leaning its way: extra IP this season. */
export function leanIncome(state: CampaignState, scenario: Scenario, nationId: string): number {
  const p = state.politics;
  const leans = scenario.politics?.leans;
  if (!p || !leans) return 0;
  const side = sideOf(state, nationId);
  if (side === 'neutral' || state.nations[nationId]?.status !== 'active') return 0;
  let ip = 0;
  for (const [id, cfg] of Object.entries(leans)) {
    if (state.nations[id]?.alignment !== 'neutral' || state.nations[id]?.status !== 'active') continue;
    for (const f of cfg.favours ?? []) {
      if (f.income?.nation === nationId && favourActive(state, id, f)) ip += f.income.ip;
    }
  }
  const t = scenario.politics?.trust;
  if (t && t.partner === nationId && worried(state, t) && pactHolds(state, t)) ip += t.goods;
  return ip;
}

export function favourActive(state: CampaignState, nationId: string, f: LeanFavour): boolean {
  const lean = state.politics?.lean[nationId] ?? 0;
  if (f.from && state.turn < turnOf(f.from)) return false;
  return sign(f.side) * lean >= f.steps;
}

/**
 * End of season: each neutral that still leans moves at most one step, joins a side at the end of its track, and
 * every leaning neutral that entered the war this season (by its lean, an attack or an event) moves resolve once.
 * Returns lines for the season report.
 */
export function politicsSeasonEnd(world: PoliticsWorld, state: CampaignState, report: SeasonReport): string[] {
  const p = state.politics;
  const leans = world.scenario.politics?.leans;
  if (!p || !leans) return [];
  const k = knobs(world.rules);
  const notes: string[] = [];
  for (const [id, cfg] of Object.entries(leans)) {
    const n = state.nations[id];
    if (!n || n.status !== 'active' || n.alignment !== 'neutral') continue;
    const pushes = leanPushes(world, state, report, id);
    const net = Math.max(-k.maxStep, Math.min(k.maxStep, pushes.reduce((t, x) => t + sign(x.side), 0)));
    if (pushes.some((x) => x.border)) p.pressed[id] = state.turn;
    const { min, max, joinAt } = limits(cfg, world.rules);
    const clamp = (x: number) => Math.max(min, Math.min(max, x));
    const before = clamp(p.lean[id] ?? cfg.start);
    const after = clamp(before + net);
    p.lean[id] = after;
    if (after !== before) {
      const side: Side = net > 0 ? 'axis' : 'allies';
      const why = pushes.find((x) => x.side === side)!.why;
      p.why[id] = why;
      notes.push(`${n.name} leans toward the ${sideName(side)}: ${why}.`);
    }
    if (joinAt !== null && Math.abs(after) >= joinAt) {
      const side: Side = after > 0 ? 'axis' : 'allies';
      neutralJoins(world, state, id, side);
      notes.push(`${n.name} joins the ${sideName(side)}.`);
    }
  }
  notes.push(...trustSeasonEnd(world, state));
  return notes;
}

/**
 * A neutral won over by diplomacy (its lean, later a crisis card) joins a side: majors on that side gain resolve and
 * the others lose some. Neutrals dragged in by an attack or a war event (Mussolini's invasion, the Belgrade coup) move
 * no resolve: the battles that follow do.
 */
export function neutralJoins(world: PoliticsWorld, state: CampaignState, nationId: string, side: Side): void {
  const n = state.nations[nationId];
  if (!n || n.status !== 'active' || n.alignment !== 'neutral') return;
  n.alignment = side;
  const k = knobs(world.rules);
  for (const m of Object.values(state.nations)) {
    if (!m.major || m.will === null || m.status !== 'active' || m.alignment === 'neutral') continue;
    changeWill(state, m.id, m.alignment === side ? k.joinWill.friend : k.joinWill.enemy);
  }
}

/** Moves a neutral's lean directly (events and, later, crisis cards), within its track. */
export function nudgeLean(state: CampaignState, scenario: Scenario, rules: Rules, nationId: string, steps: number, why: string): void {
  const p = state.politics;
  const cfg = scenario.politics?.leans[nationId];
  if (!p || !cfg || state.nations[nationId]?.alignment !== 'neutral') return;
  const { min, max } = limits(cfg, rules);
  p.lean[nationId] = Math.max(min, Math.min(max, (p.lean[nationId] ?? cfg.start) + steps));
  p.why[nationId] = why;
}

// ---------- Stalin's trust (P2) ----------

function pactHolds(state: CampaignState, t: TrustSetup): boolean {
  const n = state.nations[t.nation];
  return !!n && n.status === 'active' && n.alignment === 'neutral' && !!state.flags.pact && state.nations[t.partner]?.tradeWith.includes(t.nation);
}

function worried(state: CampaignState, t: TrustSetup): boolean {
  return (state.politics?.trust?.pips ?? t.start) <= t.lowAt;
}

/** The year of on-time deliveries in force this season, if it has not yet softened a blow (one per agreement). */
function cover(state: CampaignState, t: TrustSetup): string | null {
  const a = (state.economy?.agreements ?? []).find((x) => x.id === t.agreement && x.buyer === t.partner && x.seller === t.nation
    && x.fromTurn <= state.turn && state.turn <= x.untilTurn && !x.suspended && x.cost > 0);
  const key = a ? `deliveries:${a.fromTurn}` : null;
  return key && !state.politics?.trust?.burned.includes(key) ? key : null;
}

/**
 * Burns due this season: each once. A year of deliveries paid on time softens the first blow that year: that burn is
 * spent without losing a pip.
 */
export function trustSeasonEnd(world: PoliticsWorld, state: CampaignState): string[] {
  const t = world.scenario.politics?.trust;
  const trust = state.politics?.trust;
  if (!t || !trust || !pactHolds(state, t)) return [];
  const due = t.burns.filter((b) => !trust.burned.includes(b.id) && conditionMet(state, b.if));
  if (!due.length) return [];
  const notes: string[] = [];
  for (const b of due) {
    trust.burned.push(b.id);
    const softened = cover(state, t);
    if (softened) {
      trust.burned.push(softened);
      notes.push(`${b.text}, but Germany's deliveries arrive on time and Stalin lets it pass.`);
      continue;
    }
    if (trust.pips === 0) continue;
    trust.pips -= 1;
    trust.why = b.text;
    notes.push(`Stalin's trust in the pact falls to ${trust.pips} of ${t.pips}: ${b.text}.`);
    if (trust.pips === t.lowAt) notes.push('Stalin sends Germany more goods to buy time, and quietly readies the Red Army.');
  }
  return notes;
}

/** Moves the fuse directly (a crisis card such as Molotov's price), within its pips. */
export function changeTrust(world: PoliticsWorld, state: CampaignState, delta: number, why: string): void {
  const t = world.scenario.politics?.trust;
  const trust = state.politics?.trust;
  if (!t || !trust) return;
  trust.pips = Math.max(0, Math.min(t.pips, trust.pips + delta));
  trust.why = why;
}

/** Share of its strength a power defends at in the season it is attacked while neutral. */
export function surpriseDefence(world: PoliticsWorld, state: CampaignState, nationId: string): number {
  const base = world.rules.combat.surpriseDefence ?? 1;
  const t = world.scenario.politics?.trust;
  if (!t || t.nation !== nationId || !state.politics?.trust) return base;
  const pips = state.politics.trust.pips;
  if (pips <= t.lowAt && state.flags[t.warnedFlag]) return Math.max(base, t.warnedDefence);
  return pips <= t.lowAt ? Math.max(base, t.readyDefence) : base;
}

export interface TrustView {
  nation: string;
  pips: number;
  of: number;
  /** "Trusts the pact", "Worried", "Expects war". */
  label: string;
  why: string;
  /** This year's deliveries are on time and will soften the next blow. */
  calm: boolean;
  /** What his trust does now, in words. */
  effects: string[];
  /** Burns still to come, and whether each would happen now. */
  burns: { id: string; text: string; spent: boolean }[];
  /** The pact still holds (the fuse matters). */
  live: boolean;
}

export function trustView(world: PoliticsWorld, state: CampaignState): TrustView | null {
  const t = world.scenario.politics?.trust;
  const trust = state.politics?.trust;
  if (!t || !trust) return null;
  const pips = trust.pips;
  const effects: string[] = [];
  if (pips <= t.lowAt) {
    effects.push(`Sends Germany ${t.goods} IP more each season to buy time.`);
    const share = surpriseDefence(world, state, t.nation);
    effects.push(`If attacked, the Red Army defends at ${Math.round(share * 100)}% strength in the first season, not ${Math.round((world.rules.combat.surpriseDefence ?? 1) * 100)}%.`);
  } else {
    effects.push(`Trusts the pact: if attacked, the Red Army is caught by surprise (${Math.round((world.rules.combat.surpriseDefence ?? 1) * 100)}% strength in the first season).`);
  }
  return {
    nation: t.nation,
    pips,
    of: t.pips,
    label: pips > t.lowAt ? 'Trusts the pact' : pips > 0 ? 'Worried' : 'Expects war',
    why: trust.why,
    calm: cover(state, t) !== null,
    effects,
    burns: t.burns.map((b) => ({ id: b.id, text: b.text, spent: trust.burned.includes(b.id) })),
    live: pactHolds(state, t),
  };
}

// ---------- the view the screens draw (lean dials) ----------

export interface LeanView {
  id: string;
  name: string;
  capital?: string;
  /** -3 (Allied) to +3 (Axis). */
  lean: number;
  min: number;
  max: number;
  /** Steps from the middle at which it joins; null = never by its lean. */
  joinAt: number | null;
  /** Which way it leans now, or the side it joined. */
  toward: Side | 'neutral';
  joined: Side | null;
  /** "Neutral", "Leans to the Axis", "Close to the Allies", "Joined the Axis". */
  label: string;
  /** The last thing that moved it, in words. */
  why: string;
  favours: { side: Side; steps: number; text: string; active: boolean }[];
  /** What the next step toward each side would give, where it gives anything. */
  next: Partial<Record<Side, string>>;
  /** What is pulling it this season so far (troops on the border; battles come at the end of the season). */
  pulls: LeanPush[];
}

export function leanLabel(lean: number, joined: Side | null): string {
  if (joined) return `Joined the ${sideName(joined)}`;
  if (lean === 0) return 'Neutral';
  const side = sideName(lean > 0 ? 'axis' : 'allies');
  return Math.abs(lean) === 1 ? `Leans to the ${side}` : `Close to the ${side}`;
}

export function politicsView(world: PoliticsWorld, state: CampaignState): LeanView[] {
  const leans = world.scenario.politics?.leans ?? {};
  const p = state.politics;
  return Object.entries(leans).map(([id, cfg]) => {
    const n = state.nations[id];
    const lean = p?.lean[id] ?? cfg.start;
    const joined = n && n.alignment !== 'neutral' ? n.alignment : null;
    const { min, max, joinAt } = limits(cfg, world.rules);
    const next: Partial<Record<Side, string>> = {};
    for (const side of ['axis', 'allies'] as Side[]) {
      const to = lean + sign(side);
      if (to < min || to > max) continue;
      if (joinAt !== null && Math.abs(to) >= joinAt && Math.sign(to) === sign(side)) { next[side] = `joins the ${sideName(side)}`; continue; }
      const f = (cfg.favours ?? []).find((x) => x.side === side && sign(side) * to === x.steps);
      if (f) next[side] = f.text;
    }
    return {
      id,
      name: n?.name ?? id,
      capital: n?.capital ?? (heldRegions(state, world.map, id).home[0]),
      lean, min, max, joinAt,
      toward: joined ?? (lean > 0 ? 'axis' : lean < 0 ? 'allies' : 'neutral'),
      joined,
      label: leanLabel(lean, joined),
      why: p?.why[id] ?? cfg.why,
      favours: (cfg.favours ?? []).map((f) => ({ side: f.side, steps: f.steps, text: f.text, active: !joined && favourActive(state, id, f) })),
      next,
      pulls: joined ? [] : leanPushes(world, state, undefined, id),
    };
  });
}

export interface TermsRisk {
  nation: string;
  name: string;
  will: number;
  /** What its terms would do, in words. */
  terms: string;
  /** Its surrender ends the campaign (Britain makes peace, Germany collapses). */
  ends: boolean;
}

/**
 * Powers at war whose resolve could reach 0 next season (`rules.politics.termsWarnAt`, default 2: one lost Major and a
 * war economy's cost), with what their terms would be: the white flag on a capital, a season ahead.
 */
export function termsAtRisk(world: PoliticsWorld, state: CampaignState): TermsRisk[] {
  const warnAt = world.rules.politics?.termsWarnAt ?? 2;
  const out: TermsRisk[] = [];
  for (const n of Object.values(state.nations)) {
    if (!n.major || n.status !== 'active' || n.alignment === 'neutral' || n.will === null || n.will > warnAt) continue;
    const t = world.scenario.surrender?.[n.id];
    const ends = n.id === 'uk' || n.id === 'germany';
    const terms = t ? [t.text, t.occupiedBy?.text, t.occupiedBy?.otherwise && `(${t.occupiedBy.otherwise})`].filter(Boolean).join(' ')
      : n.id === 'uk' ? 'Britain makes peace, and the Axis wins the war.' : n.id === 'germany' ? 'Germany collapses, and the Allies win the war.' : `${n.name} surrenders.`;
    out.push({ nation: n.id, name: n.name, will: n.will, terms, ends });
  }
  return out.sort((a, b) => a.will - b.will || a.nation.localeCompare(b.nation));
}
