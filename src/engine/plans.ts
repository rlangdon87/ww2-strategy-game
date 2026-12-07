// Secret opening plans and turning-point cards: data-driven effects that change the rules for a while.
// Every effect is built on something the game already has (command points, order costs, dig-in, odds columns,
// movement, arrivals, surrender thresholds, points). Card and plan step changes never score.
import { type Hex, distance, hexKey, neighbors } from './hex';
import { nextRandom } from './rng';
import type { Area, CardDef, CardWhen, GameState, Initiative, Mod, Objective, PlanDef, PlanEffect, Side, Span, Unit, UnitFilter } from './types';
import { type World, enemyOf, liveUnits, riverBetween, terrainAt, unitAt } from './world';

const log = (state: GameState, side: Side, text: string) => state.log.push({ turn: state.turn, side, text });

// ---------- places and filters ----------
export function placeHex(world: World, name: string): Hex | undefined {
  const p = world.scenario.places.find((x) => x.name === name);
  if (p?.hex) return p.hex;
  const c = world.map?.cities.find((x) => x.name === name);
  return c ? ([...c.hex] as Hex) : undefined;
}

function areaHexes(world: World, area: Area): Hex[] {
  return (Array.isArray(area.near) ? area.near : [area.near]).map((n) => placeHex(world, n)).filter((h): h is Hex => !!h);
}

export function inArea(hex: Hex, at: Hex[] | undefined, radius = 0): boolean {
  return !at || at.some((h) => distance(h, hex) <= radius);
}

function matches(world: World, u: Unit, f: UnitFilter, defaultSide: Side): boolean {
  const t = world.rules.unitTypes[u.type];
  if (u.side !== (f.side ?? defaultSide)) return false;
  if (f.mech && !t.exploits) return false;
  if (f.foot && (t.exploits || t.hq || t.movement === 0)) return false;
  if (f.nation && u.nation !== f.nation) return false;
  if (f.ids && !f.ids.includes(u.id)) return false;
  if (f.types && !f.types.includes(u.type)) return false;
  if (f.area && !inArea(u.hex, areaHexes(world, f.area), f.area.radius)) return false;
  return true;
}

// Units a stored filter (with its area already resolved) touches.
export function modTouches(world: World, m: Mod, u: Unit): boolean {
  if (!m.filter) return u.side === m.side;
  const f = m.filter;
  const t = world.rules.unitTypes[u.type];
  if (u.side !== (f.side ?? m.side)) return false;
  if (f.mech && !t.exploits) return false;
  if (f.foot && (t.exploits || t.hq || t.movement === 0)) return false;
  if (f.nation && u.nation !== f.nation) return false;
  if (f.ids && !f.ids.includes(u.id)) return false;
  if (f.types && !f.types.includes(u.type)) return false;
  if (m.at && !inArea(u.hex, m.at, m.radius)) return false;
  return true;
}

export const activeMods = (state: GameState, kind: Mod['kind'], turn = state.turn) =>
  (state.mods ?? []).filter((m) => m.kind === kind && m.from <= turn && turn <= m.to);

const span = (state: GameState, s: Span): [number, number] => {
  if (s.from !== undefined) return [s.from, s.to ?? s.from];
  const from = state.turn + (s.skip ?? 0);
  return [from, from + (s.turns ?? 1) - 1];
};

// ---------- the effects interpreter ----------
export function applyEffects(world: World, state: GameState, side: Side, effects: PlanEffect[], label: string): void {
  const mods = (state.mods ??= []);
  for (const e of effects) {
    const s = 'side' in e && e.side ? e.side : side;
    switch (e.kind) {
      case 'cp':
        if ((e.when ?? 'now') === 'now') state.commandPoints[s] = Math.max(0, Math.min(world.rules.command.maxBanked, state.commandPoints[s] + e.amount));
        else mods.push({ kind: 'cpBase', side: s, from: state.turn + 1, to: state.turn + 1, amount: e.amount, label });
        break;
      case 'cpBase': { const [from, to] = span(state, e); mods.push({ kind: 'cpBase', side: s, from, to, amount: e.amount, label }); break; }
      case 'orderCost': case 'freeOrder': case 'blockOrder': {
        const [from, to] = span(state, e);
        const area = 'area' in e && e.area ? e.area : undefined;
        mods.push({ kind: e.kind, side: s, from, to, id: e.id, amount: e.kind === 'orderCost' ? e.delta : 0, label,
          at: area ? areaHexes(world, area) : undefined, radius: area?.radius });
        break;
      }
      case 'dig': {
        const [, to] = span(state, e);
        for (const u of liveUnits(state).filter((x) => matches(world, x, e.filter, side))) {
          state.effects.push({ kind: 'digIn', owner: u.side, name: label, unitId: u.id, untilTurn: to });
        }
        break;
      }
      case 'columnShift': {
        const [from, to] = span(state, e);
        mods.push({ kind: 'columnShift', side: s, from, to, amount: e.shift, label, defence: e.defence,
          at: e.area ? areaHexes(world, e.area) : undefined, radius: e.area?.radius, filter: e.attacker });
        break;
      }
      case 'focusBonus': { const [from, to] = span(state, e); mods.push({ kind: 'focusBonus', side: s, from, to, amount: e.shift, label }); break; }
      case 'freeze': case 'noAttack': case 'moveBonus': {
        const [from, to] = span(state, e);
        const f = e.filter;
        mods.push({ kind: e.kind, side: f.side ?? side, from, to, label, amount: e.kind === 'moveBonus' ? e.amount : 0,
          mayAttack: e.kind === 'freeze' ? e.mayAttack ?? true : undefined,
          filter: { ...f, area: undefined }, at: f.area ? areaHexes(world, f.area) : undefined, radius: f.area?.radius });
        // Units frozen this turn stop now.
        if (e.kind === 'freeze' && from <= state.turn) {
          for (const u of liveUnits(state).filter((x) => matches(world, x, f, side))) if (u.side === state.side) u.movesLeft = 0;
        }
        break;
      }
      case 'keepOut': {
        const [from, to] = span(state, e);
        mods.push({ kind: 'keepOut', side: e.filter.side ?? side, from, to, label, filter: { ...e.filter, area: undefined },
          at: e.filter.area ? areaHexes(world, e.filter.area) : undefined, radius: e.filter.area?.radius, hexes: [...keepOutHexes(world, e.area, e.bank)] });
        break;
      }
      case 'steps':
        for (const u of liveUnits(state).filter((x) => matches(world, x, e.filter, side))) {
          const max = Math.min(e.max ?? 99, world.rules.unitTypes[u.type].maxSteps);
          u.steps = Math.max(1, Math.min(Math.max(max, u.steps), u.steps + e.delta));
        }
        break;
      case 'arrival':
        for (const id of e.ids) {
          const u = state.units.find((x) => x.id === id);
          if (u && !u.onMap && !u.evacuated && u.arrivesTurn > state.turn) u.arrivesTurn = Math.max(state.turn + 1, u.arrivesTurn + e.delta);
        }
        break;
      case 'traits':
        for (const u of state.units.filter((x) => matches(world, x, e.filter, side))) {
          const t = (u.traits ?? []).filter((x) => !e.remove?.includes(x));
          for (const a of e.add ?? []) if (!t.includes(a)) t.push(a);
          if (t.length) u.traits = t; else delete u.traits;
        }
        break;
      case 'skipCards':
        for (const id of e.ids) if (!(state.cardsSeen ??= []).includes(id)) state.cardsSeen.push(id);
        break;
      case 'relocate': {
        const u = state.units.find((x) => x.id === e.id && x.onMap);
        if (!u) break;
        // The leading armour of the main thrust: the westernmost tanks south of the unit's own sector (the Sedan
        // breakthrough for XVI Panzer), not whatever mobile unit happens to be furthest west (9th Panzer in Holland).
        const mobile = liveUnits(state, u.side).filter((x) => x.id !== u.id && world.rules.unitTypes[x.type].exploits && !world.rules.unitTypes[x.type].hq && x.inSupply);
        const south = mobile.filter((x) => x.hex[1] >= u.hex[1] + 3);
        const pool = south.filter((x) => world.rules.unitTypes[x.type].armour).length ? south.filter((x) => world.rules.unitTypes[x.type].armour) : south.length ? south : mobile;
        const lead = pool.sort((a, b) => (u.side === 'german' ? a.hex[0] - b.hex[0] : b.hex[0] - a.hex[0]))[0];
        if (!lead) break;
        u.onMap = false;
        // One hex behind the lead (east for the Germans), but never off the map edge.
        u.hex = [Math.max(0, Math.min(world.cols - 1, lead.hex[0] + (u.side === 'german' ? 1 : -1))), lead.hex[1]] as Hex;
        u.arrivesTurn = state.turn + 1;
        break;
      }
      case 'surrenderNeed': mods.push({ kind: 'surrenderNeed', side: 'german', from: 1, to: 999, id: e.nation, amount: e.delta, label }); break;
      case 'surrenderBonus': mods.push({ kind: 'surrenderBonus', side: 'german', from: 1, to: 999, id: e.nation, amount: e.points, label }); break;
      case 'placeVp': mods.push({ kind: 'placeVp', side: 'german', from: 1, to: 999, id: e.place, amount: e.delta, label }); break;
      case 'surrenderNow': (state.forceSurrender ??= []).push(e.nation); break;
      case 'objective':
        (state.objectives ??= []).push({ ...e.objective, side: e.objective.side ?? side, source: label });
        break;
      case 'reveal': (state.planRevealed ??= {})[e.side] = true; break;
      case 'aiAim': state.aiAim = { places: [...e.places], until: state.turn + e.turns - 1 }; break;
      case 'ifPlan':
        if (e.plans.includes(state.plans?.[e.side] ?? '')) applyEffects(world, state, side, e.then, label);
        break;
      case 'later':
        (state.later ??= []).push({ side, turn: state.turn + e.delay, effects: e.effects, label });
        break;
    }
  }
}

// ---------- hooks used by the rest of the engine ----------
// Order cost after plan and card changes. With a target, area-limited changes apply only inside their area;
// without one (is it affordable at all?), the cheapest case counts.
export function modOrderCost(state: GameState, ini: Initiative, base: number, target?: Hex): number {
  const side = ini.side as Side;
  const applies = (m: Mod) => m.id === ini.id && m.side === side && (!m.at || !target || inArea(target, m.at, m.radius));
  if (activeMods(state, 'freeOrder').some(applies)) return 0;
  const delta = activeMods(state, 'orderCost').filter(applies).reduce((s, m) => s + (m.amount ?? 0), 0);
  return delta ? Math.max(1, base + delta) : base;
}

export function orderBlocked(state: GameState, ini: Initiative): Mod | undefined {
  return activeMods(state, 'blockOrder').find((m) => m.id === ini.id && m.side === ini.side);
}

export function cpBaseBonus(state: GameState, side: Side): { amount: number; labels: string[] } {
  const ms = activeMods(state, 'cpBase').filter((m) => m.side === side);
  return { amount: ms.reduce((s, m) => s + (m.amount ?? 0), 0), labels: ms.map((m) => m.label) };
}

// Odds-column changes for an attack, with the reason for each.
export function columnMods(world: World, state: GameState, attackers: Unit[], defender: Unit): { shift: number; text: string }[] {
  const out: { shift: number; text: string }[] = [];
  const attSide = enemyOf(defender.side);
  for (const m of activeMods(state, 'columnShift')) {
    if (m.defence) {
      if (m.side === defender.side && inArea(defender.hex, m.at, m.radius)) out.push({ shift: -(m.amount ?? 0), text: `${m.label}: defender's odds ${m.amount} step better` });
    } else if (m.side === attSide && inArea(defender.hex, m.at, m.radius) && (!m.filter || attackers.some((a) => modTouches(world, { ...m, at: undefined }, a)))) {
      out.push({ shift: m.amount ?? 0, text: `${m.label}: odds ${m.amount} step${(m.amount ?? 0) > 1 ? 's' : ''} better` });
    }
  }
  return out;
}

export const focusBonus = (state: GameState, side: Side) => activeMods(state, 'focusBonus').filter((m) => m.side === side).reduce((s, m) => s + (m.amount ?? 0), 0);

export function moveMod(world: World, state: GameState, u: Unit): { frozen?: Mod; bonus: number } {
  const frozen = activeMods(state, 'freeze').find((m) => modTouches(world, m, u));
  const bonus = activeMods(state, 'moveBonus').filter((m) => modTouches(world, m, u)).reduce((s, m) => s + (m.amount ?? 0), 0);
  return { frozen, bonus };
}

// The hexes of an area, or with a bank only those reached from the bank's place without crossing that river (inside the area).
export function keepOutHexes(world: World, area: Area, bank?: { river: string | string[]; of: string | Hex }): Set<string> {
  const centres = areaHexes(world, area);
  const inside = (h: Hex) => centres.some((c) => distance(c, h) <= area.radius);
  const out = new Set<string>();
  if (!bank) {
    for (const c of centres) for (let q = c[0] - area.radius; q <= c[0] + area.radius; q++) for (let r = c[1] - area.radius; r <= c[1] + area.radius; r++) {
      const h: Hex = [q, r];
      if (q >= 0 && r >= 0 && q < world.cols && r < world.rows && inside(h)) out.add(hexKey(h));
    }
    return out;
  }
  const rivers = Array.isArray(bank.river) ? bank.river : [bank.river];
  const start = typeof bank.of === 'string' ? placeHex(world, bank.of) : bank.of;
  if (!start || !inside(start)) return out;
  const queue: Hex[] = [start];
  out.add(hexKey(start));
  for (let i = 0; i < queue.length; i++) {
    for (const n of neighbors(queue[i], world.cols, world.rows)) {
      const k = hexKey(n);
      if (out.has(k) || !inside(n) || rivers.includes(riverBetween(world, queue[i], n) ?? '')) continue;
      out.add(k);
      queue.push(n);
    }
  }
  return out;
}

// A keepOut rule that stops this unit entering (or attacking into) the hex, if any.
export function keptOut(world: World, state: GameState, u: Unit, hex: Hex): Mod | undefined {
  const mods = activeMods(state, 'keepOut');
  if (!mods.length) return undefined;
  const k = hexKey(hex);
  return mods.find((m) => m.hexes?.includes(k) && modTouches(world, m, u));
}

export function cannotAttack(world: World, state: GameState, u: Unit): Mod | undefined {
  return activeMods(state, 'noAttack').find((m) => modTouches(world, m, u))
    ?? activeMods(state, 'freeze').find((m) => m.mayAttack === false && modTouches(world, m, u));
}

export const surrenderNeedDelta = (state: GameState, nation: string) =>
  (state.mods ?? []).filter((m) => m.kind === 'surrenderNeed' && m.id === nation).reduce((s, m) => s + (m.amount ?? 0), 0);
export const surrenderBonus = (state: GameState, nation: string) =>
  (state.mods ?? []).filter((m) => m.kind === 'surrenderBonus' && m.id === nation).reduce((s, m) => s + (m.amount ?? 0), 0);
export const placeVpDelta = (state: GameState, place: string) =>
  (state.mods ?? []).filter((m) => m.kind === 'placeVp' && m.id === place).reduce((s, m) => s + (m.amount ?? 0), 0);

// ---------- plans ----------
export const planOf = (world: World, state: GameState, side: Side): PlanDef | undefined =>
  world.scenario.plans?.[side]?.find((p) => p.id === state.plans?.[side]);

// The computer's pick: on Easy always the historical plan; otherwise a weighted draw.
export function pickPlan(world: World, side: Side, seed: number, easy: boolean): string | undefined {
  const plans = world.scenario.plans?.[side];
  if (!plans?.length) return undefined;
  if (easy) return (plans.find((p) => p.historical) ?? plans[0]).id;
  const total = plans.reduce((s, p) => s + p.aiWeight, 0);
  let r = nextRandom(seed + (side === 'german' ? 7 : 13)).value * total;
  for (const p of plans) { r -= p.aiWeight; if (r <= 0) return p.id; }
  return plans[plans.length - 1].id;
}

// Moves units and arrivals for both plans, then turns on their perks and objectives. Called by newGame.
export function setupPlans(world: World, state: GameState): void {
  for (const side of ['german', 'allied'] as Side[]) {
    const plan = planOf(world, state, side);
    if (!plan) continue;
    for (const [id, hex] of Object.entries(plan.setup?.at ?? {})) {
      const u = state.units.find((x) => x.id === id);
      if (u) u.hex = [...hex] as Hex;
    }
    for (const [id, turn] of Object.entries(plan.setup?.arrive ?? {})) {
      const u = state.units.find((x) => x.id === id);
      if (u) { u.arrivesTurn = turn; u.onMap = turn <= 1; }
    }
    applyEffects(world, state, side, plan.effects ?? [], plan.name);
    (state.objectives ??= []).push({ ...plan.objective, side: plan.objective.side ?? side, source: `plan:${side}` });
  }
  // Two units may now share a hex: nudge the later one aside.
  const taken = new Set<string>();
  for (const u of state.units.filter((x) => x.onMap)) {
    let h = u.hex;
    if (taken.has(hexKey(h))) {
      const free = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1], [2, 0], [-2, 0]]
        .map(([dc, dr]) => [h[0] + dc, h[1] + dr] as Hex).find((n) => n[0] >= 0 && n[1] >= 0 && n[0] < world.cols && n[1] < world.rows
          && !taken.has(hexKey(n)) && !terrainAt(world, n).impassable);
      if (free) { u.hex = free; h = free; }
    }
    taken.add(hexKey(h));
  }
}

const held = (world: World, state: GameState, side: Side, name: string) => {
  const p = world.scenario.places.find((x) => x.name === name);
  if (p?.hex) return state.owners[hexKey(p.hex)] === side;
  const h = placeHex(world, name);
  if (!h) return false;
  const occ = unitAt(state, h);
  if (occ) return occ.side === side;
  return state.control?.[h[1] * world.cols + h[0]] === (side === 'german' ? 'g' : 'a');
};

export function objectiveMet(world: World, state: GameState, o: Objective & { side: Side }): boolean {
  const garrisoned = (n: string) => {
    const h = placeHex(world, n);
    return !!h && liveUnits(state, o.side).some((u) => u.inSupply && u.hex[0] === h[0] && u.hex[1] === h[1]);
  };
  const hits = o.hold.filter((n) => held(world, state, o.side, n) && (!o.supplied || garrisoned(n))).length;
  const ok = o.any ? hits > 0 : o.count ? hits >= o.count : hits === o.hold.length;
  if (!ok) return false;
  if (o.maxPocketed) {
    const lost = (state.pocketedIds ?? []).filter((id) => o.maxPocketed!.nations.includes(state.units.find((u) => u.id === id)?.nation ?? '')).length;
    if (lost > o.maxPocketed.count) return false;
  }
  return true;
}

// At the end of a full turn (or of the game), score objectives that fall due, and reveal plans.
export function checkObjectives(world: World, state: GameState, final: boolean): void {
  for (const o of state.objectives ?? []) {
    if (o.done) continue;
    const due = o.atEndOfTurn === 'end' ? final : o.atEndOfTurn === state.turn || (final && typeof o.atEndOfTurn === 'number' && o.atEndOfTurn <= state.turn);
    // A "reach" goal is won the first time it holds at the end of a turn up to its deadline.
    const early = !due && !!o.reach && typeof o.atEndOfTurn === 'number' && state.turn < o.atEndOfTurn && objectiveMet(world, state, o);
    if (!due && !early) continue;
    const ok = early || objectiveMet(world, state, o);
    o.done = ok ? 'won' : 'failed';
    const who = world.scenario.sides[o.side].name;
    if (ok) (state.bonus ??= []).push({ side: o.side, points: o.points, label: o.label });
    const planSide = o.source.startsWith('plan:') ? (o.source.slice(5) as Side) : undefined;
    if (planSide) (state.planRevealed ??= {})[planSide] = true;
    log(state, o.side, `${who} ${ok ? 'achieve' : 'miss'}${/s$/.test(who) ? '' : ok ? 's' : 'es'} "${o.label}"${ok ? `: +${o.points} point${o.points > 1 ? 's' : ''}` : ''}.${planSide ? ` Their plan was ${planOf(world, state, planSide)?.name}.` : ''}`);
  }
  // Plans also show themselves on the map.
  for (const side of ['german', 'allied'] as Side[]) {
    const plan = planOf(world, state, side);
    if (!plan || state.planRevealed?.[side] || !plan.reveal) continue;
    const r = plan.reveal;
    let show = r.endOfTurn !== undefined && state.turn >= r.endOfTurn;
    if (r.unitsNear) {
      const at = r.unitsNear.places.map((n) => placeHex(world, n)).filter((h): h is Hex => !!h);
      show ||= liveUnits(state, side).some((u) => (!r.unitsNear!.mech || world.rules.unitTypes[u.type].exploits) && at.some((h) => distance(h, u.hex) <= r.unitsNear!.radius));
    }
    if (show) {
      (state.planRevealed ??= {})[side] = true;
      log(state, side, `Intelligence: the ${world.scenario.sides[side].name} plan is ${plan.name}.`);
    }
  }
}

// Effects saved for later fall due as their side's turn starts.
export function runLater(world: World, state: GameState): void {
  const due = (state.later ?? []).filter((l) => l.side === state.side && l.turn <= state.turn);
  if (!due.length) return;
  state.later = (state.later ?? []).filter((l) => !due.includes(l));
  for (const l of due) applyEffects(world, state, l.side, l.effects, l.label);
}

// ---------- turning-point cards ----------
const mechNear = (world: World, state: GameState, side: Side, names: string[], r: number) => {
  const at = names.map((n) => placeHex(world, n)).filter((h): h is Hex => !!h);
  return liveUnits(state, side).some((u) => world.rules.unitTypes[u.type].exploits && at.some((h) => distance(h, u.hex) <= r));
};
const armourNear = (world: World, state: GameState, names: string[], r: number) => {
  const at = names.map((n) => placeHex(world, n)).filter((h): h is Hex => !!h);
  return liveUnits(state, 'german').some((u) => world.rules.unitTypes[u.type].armour && at.some((h) => distance(h, u.hex) <= r));
};
const anyNear = (world: World, state: GameState, side: Side, names: string[], r: number) => {
  const at = names.map((n) => placeHex(world, n)).filter((h): h is Hex => !!h);
  return liveUnits(state, side).some((u) => world.rules.unitTypes[u.type].movement > 0 && at.some((h) => distance(h, u.hex) <= r));
};
// "German armour is over the Meuse": approximated by German units at or past the crossings.
const meuseCrossed = (world: World, state: GameState) =>
  ['Sedan', 'Charleville', 'Dinant'].some((n) => held(world, state, 'german', n)) || anyNear(world, state, 'german', ['Montcornet', 'Stonne'], 2);
// German armour really over the Meuse (round 11 historian: holding Sedan town is not a crossing). On the France map
// the Meuse runs down columns 22-23 from Namur (row 25) to Sedan (row 35): armour west of it, or south of Sedan by
// Stonne, has crossed. Maps without that river fall back to meuseCrossed.
const armourOverMeuse = (world: World, state: GameState) => {
  if (!world.map?.cities?.some((c) => c.name === 'Stonne')) return meuseCrossed(world, state);
  return liveUnits(state, 'german').some((u) => {
    if (!world.rules.unitTypes[u.type].armour) return false;
    const [c, r] = u.hex;
    return r >= 24 && r <= 42 && (c <= 21 || (r >= 36 && c <= 24));
  });
};
// The north is cleared: the Netherlands are out, and Dunkirk is German or no Allied unit is left within 5 of it.
const northCleared = (world: World, state: GameState) => {
  if (world.scenario.surrender?.some((x) => x.nation === 'nl') && !state.surrendered?.includes('nl')) return false;
  const dk = placeHex(world, 'Dunkirk');
  return !dk || held(world, state, 'german', 'Dunkirk') || !liveUnits(state, 'allied').some((u) => world.rules.unitTypes[u.type].movement > 0 && distance(u.hex, dk) <= 5);
};
const ports = ['Abbeville', 'Boulogne', 'Calais', 'Dunkirk'];
// A land hex on the sea shore (any neighbour is sea).
export const coastHex = (world: World, h: Hex) => !terrainAt(world, h).impassable
  && neighbors(h, world.cols, world.rows).some((n) => world.terrain[n[1]]?.[n[0]] === 'S');
const armourAtCoast = (world: World, state: GameState) =>
  liveUnits(state, 'german').some((u) => world.rules.unitTypes[u.type].armour && coastHex(world, u.hex));
// A unit stands in France (map country F); test maps without countries count everywhere as France.
const inFrance = (world: World, h: Hex) => !world.map || world.map.country[h[1]]?.[h[0]] === 'F';

const TRIGGERS: Record<string, (world: World, state: GameState) => boolean> = {
  recon: (w, s) => liveUnits(s, 'german').some((u) => w.rules.unitTypes[u.type].exploits && terrainAt(w, u.hex).char === 'F'),
  // Only when German armour is close enough for the choice to matter.
  // Only once there is a Sedan bridgehead to guard: Germany holds Sedan.
  stonne: (w, s) => anyNear(w, s, 'german', ['Stonne'], 2) && held(w, s, 'german', 'Sedan')
    && liveUnits(s, 'german').some((u) => w.rules.unitTypes[u.type].armour && distance(u.hex, placeHex(w, 'Stonne')!) <= 4),
  dyle: (w, s) => meuseCrossed(w, s) && (held(w, s, 'allied', 'Brussels') || held(w, s, 'allied', 'Namur')),
  hoepner: (w, s) => armourOverMeuse(w, s) && s.units.some((u) => u.id === 'g-xvi' && u.onMap),
  halt1: (w, s) => {
    const sedan = placeHex(w, 'Sedan');
    if (!sedan) return false;
    const foot = liveUnits(s, 'german').filter((u) => !w.rules.unitTypes[u.type].exploits && !w.rules.unitTypes[u.type].hq && w.rules.unitTypes[u.type].movement > 0);
    const far = s.scenarioId === 'sedan-1940' ? 3 : 6;
    // A panzer unit still strong (2+ steps) that has run far ahead of the infantry.
    return liveUnits(s, 'german').some((u) => w.rules.unitTypes[u.type].exploits && u.steps >= 2 && u.hex[0] <= sedan[0] - far
      && foot.every((f) => distance(f.hex, u.hex) >= 3));
  },
  montcornet: (w, s) => s.units.some((u) => u.id === 'a-4dcr' && u.onMap) && anyNear(w, s, 'german', ['Montcornet', 'Laon'], 4),
  weygand: () => true,
  wheel: (w, s) => ports.some((n) => held(w, s, 'german', n)),
  // Round 11b: German armour within 4 of Arras while any British unit is in France.
  arras: (w, s) => armourNear(w, s, ['Arras'], 4) && liveUnits(s, 'allied').some((u) => u.nation === 'uk' && inFrance(w, u.hex)),
  // Round 11b: German armour on any coast hex, within 6 of Dunkirk or within 3 of another Channel port, while the
  // Allies hold Dunkirk (the sims never saw armour reach the shore itself: Abbeville is inland on the Somme).
  haltorder: (w, s) => (armourAtCoast(w, s) || armourNear(w, s, ['Dunkirk'], 6) || armourNear(w, s, ['Calais', 'Boulogne', 'Abbeville'], 3))
    && held(w, s, 'allied', 'Dunkirk'),
  gort: (w, s) => ports.some((n) => held(w, s, 'german', n)) && liveUnits(s, 'allied').some((u) => u.nation === 'uk'),
  leopold: (w, s) => {
    const be = w.scenario.surrender?.find((x) => x.nation === 'be');
    if (!be || s.surrendered?.includes('be') || s.turn < 6 || !held(w, s, 'german', 'Brussels')) return false;
    const n = be.cities.filter((c) => held(w, s, 'german', c)).length;
    return n === be.need + surrenderNeedDelta(s, 'be') - 1;
  },
  // After the north is cleared, or at the end of its window (5 June) whatever happens.
  fallrot: (w, s) => northCleared(w, s) || s.turn >= 11,
  // History pass cards (tools/build_scenarios.py).
  sedanCounter: (w, s) => held(w, s, 'german', 'Sedan') || held(w, s, 'german', 'Charleville'),
  huntziger: (w, s) => anyNear(w, s, 'german', ['Stonne'], 2) || held(w, s, 'german', 'Stonne'),
};

// The computer's choice on a card: a few simple conditions, then the option weights.
const AI_CHOICE: Record<string, (world: World, state: GameState) => number | undefined> = {
  haltorder: (w, s) => {
    const at = placeHex(w, 'Dunkirk')!;
    const arm = liveUnits(s, 'german').filter((u) => w.rules.unitTypes[u.type].exploits && distance(u.hex, at) <= 6);
    return arm.length && arm.reduce((t, u) => t + u.steps, 0) / arm.length >= 2 ? 1 : 0;
  },
  // Fighting on to the Yser is always the better call for the Allies (balance report, rec 6).
  leopold: () => 1,
  gort: (w, s) => {
    const at = placeHex(w, 'Dunkirk')!;
    return liveUnits(s, 'allied').filter((u) => u.nation === 'uk' && distance(u.hex, at) <= 6).length >= 3 ? 0 : undefined;
  },
};

// At the start of a side's Orders phase: does a card fire? At most one per side per turn; the card whose window closes
// first goes first, so a one-turn card (Weygand) is not crowded out by a longer one.
export function checkCards(world: World, state: GameState): void {
  if (state.pendingCard || state.gameOver) return;
  const cards = (world.scenario.cards ?? []).filter((c) => c.side === state.side && !state.cardsSeen?.includes(c.id)
    && c.window[0] <= state.turn && state.turn <= c.window[1]);
  for (const c of cards.sort((a, b) => a.window[1] - b.window[1] || a.window[0] - b.window[0])) {
    const trig = TRIGGERS[c.id];
    if (!trig && !c.when) continue;
    if ((!trig || trig(world, state)) && (!c.when || cardWhen(world, state, c.when))) {
      state.pendingCard = c.id;
      (state.cardsSeen ??= []).push(c.id);
      return;
    }
  }
}

// A card's data-driven trigger: true when every condition it names holds.
export function cardWhen(world: World, state: GameState, w: CardWhen): boolean {
  const near = (side: Side, n: NonNullable<CardWhen['germanNear']>) => {
    const at = n.places.map((x) => placeHex(world, x)).filter((h): h is Hex => !!h);
    return liveUnits(state, side).some((u) => {
      const t = world.rules.unitTypes[u.type];
      return t.movement > 0 && (!n.armour || !!t.armour) && (!n.mech || t.exploits) && at.some((h) => distance(h, u.hex) <= n.radius);
    });
  };
  if (w.turnFrom !== undefined && state.turn < w.turnFrom) return false;
  if (w.turnTo !== undefined && state.turn > w.turnTo) return false;
  if (w.germanNear && !near('german', w.germanNear)) return false;
  if (w.alliedNear && !near('allied', w.alliedNear)) return false;
  if (w.germanHolds && !w.germanHolds.every((n) => held(world, state, 'german', n))) return false;
  if (w.alliedHolds && !w.alliedHolds.every((n) => held(world, state, 'allied', n))) return false;
  if (w.unitOnMap !== undefined) {
    const ids = Array.isArray(w.unitOnMap) ? w.unitOnMap : [w.unitOnMap];
    if (!ids.every((id) => state.units.some((u) => u.id === id && u.onMap && u.steps > 0))) return false;
  }
  if (w.notSurrendered && state.surrendered?.includes(w.notSurrendered)) return false;
  if (w.surrendered && !state.surrendered?.includes(w.surrendered)) return false;
  return true;
}

export const cardDef = (world: World, id: string): CardDef | undefined => world.scenario.cards?.find((c) => c.id === id);

export function resolveCard(world: World, state: GameState, option: number): string {
  const c = state.pendingCard ? cardDef(world, state.pendingCard) : undefined;
  if (!c) return '';
  const o = c.options[option];
  state.pendingCard = undefined;
  applyEffects(world, state, c.side, o.effects, c.title);
  (state.cardChoices ??= []).push({ id: c.id, side: c.side, option, turn: state.turn });
  // Leopold's capitulation and the like happen at once.
  const text = `${c.title}: ${world.scenario.sides[c.side].name} choose${/s$/.test(world.scenario.sides[c.side].name) ? '' : 's'} "${o.label}".`;
  log(state, c.side, `Turning point: ${text}`);
  return text;
}

export function aiCardChoice(world: World, state: GameState): number {
  const c = state.pendingCard ? cardDef(world, state.pendingCard) : undefined;
  if (!c) return 0;
  const forced = AI_CHOICE[c.id]?.(world, state);
  if (forced !== undefined) return forced;
  const w0 = c.options[0].aiWeight ?? 1, w1 = c.options[1].aiWeight ?? 1;
  const r = nextRandom(state.rngSeed + state.turn * 31 + c.id.length).value;
  return r * (w0 + w1) < w0 ? 0 : 1;
}

// Plan and card points, for the score.
export const bonusPoints = (state: GameState, side: Side) => (state.bonus ?? []).filter((b) => b.side === side).reduce((s, b) => s + b.points, 0);
