import { type Hex, distance, hexKey, neighbors, sameHex } from './hex';
import { applyEffects, bonusPoints, checkCards, checkObjectives, cpBaseBonus, pickPlan, placeVpDelta, runLater, setupPlans, surrenderBonus, surrenderNeedDelta } from './plans';
import { type CombatOutcome, resolveCombat } from './combat';
import { reachableHexes, unitMaxMoves } from './movement';
import { suppliedHexes, updateSupply } from './supply';
import { coolOrders } from './initiatives';
import type { AttackStyle, GameOptions, GameState, ScoringMarks, Side, Unit } from './types';
import { checkReserves, isKnown } from './reserves';
import { unitStat } from './stats';
import { revealContacts, wearAndRefit } from './tactics';
import { type World, enemyOf, liveUnits, placeAt, riverBetween, terrainAt, unbridgedRiver as unbridgedRiverAt, unitAt } from './world';

// plans: each side's opening plan id, or 'auto' for the computer's pick. Missing: the historical plan.
// options: start-screen options (steady luck defaults to on for Easy). The same seed, plans, options and player
// actions always give the same game: each side's dice come from its own stream (rng.ts).
export function newGame(world: World, seed = Date.now() % 2147483647, ai?: GameState['ai'], plans?: Partial<Record<Side, string>>, options?: GameOptions): GameState {
  const { scenario, rules } = world;
  const state: GameState = {
    scenarioId: scenario.id,
    turn: 1,
    side: scenario.firstSide,
    phase: 'move',
    units: scenario.units.map((u) => ({
      id: u.id,
      name: u.name,
      side: u.side,
      type: u.type,
      quality: u.quality,
      hex: [...u.hex!] as Hex,
      steps: u.steps ?? rules.unitTypes[u.type].maxSteps,
      arrivesTurn: u.arrivesTurn ?? 1,
      onMap: (u.arrivesTurn ?? 1) <= 1,
      movesLeft: 0,
      hasAttacked: false,
      inSupply: true,
      turnsCutOff: 0,
      nation: u.nation,
      ...(u.traits?.length ? { traits: [...u.traits] } : {}),
      ...(u.arms?.length ? { arms: [...u.arms] } : {}),
      hexesMoved: 0,
      heldLastTurn: true,
    })),
    owners: Object.fromEntries(scenario.places.map((p) => [hexKey(p.hex!), p.owner])),
    stepsLost: { german: 0, allied: 0 },
    log: [],
    rngSeed: seed,
    gameOver: false,
    commandPoints: { german: 0, allied: 0 },
    effects: [],
    usedOnce: [],
    playedThisTurn: [],
    bridgesBlown: [...(scenario.bridgesBlown ?? [])],
    bridgesBuilt: [],
    ai,
    seed,
    ordersUsed: {},
    unitStats: {},
    options: { ...options, steadyLuck: options?.steadyLuck ?? ai?.difficulty === 'easy', ...(options?.commanders ? { commanders: { ...options.commanders } } : {}), ...(!options?.combat && scenario.combat === 'known' ? { combat: 'known' as const } : {}) },
  };
  if (scenario.plans) {
    state.plans = {};
    for (const side of ['german', 'allied'] as Side[]) {
      const want = plans?.[side];
      const list = scenario.plans[side] ?? [];
      state.plans[side] = want === 'auto' ? pickPlan(world, side, seed, ai?.side === side && ai.difficulty === 'easy')
        : list.find((p) => p.id === want)?.id ?? (list.find((p) => p.historical) ?? list[0])?.id;
    }
    setupPlans(world, state);
  }
  // Known results: units the scenario starts in reserve, ready on the first enemy turn.
  if (isKnown(state)) {
    for (const su of scenario.units) {
      const u = su.reserve ? state.units.find((x) => x.id === su.id && x.onMap) : undefined;
      if (!u) continue;
      const delay = rules.combat.known?.reserveDelay?.[u.side] ?? (u.side === 'allied' ? 1 : 0);
      u.reserveSet = scenario.firstSide === u.side ? 1 - delay : -delay;
      u.reserveSpotted = false;
    }
  }
  // A scenario's own opening effects (the wider-war bridge): applied once, after the plans.
  if (scenario.startEffects?.length) applyEffects(world, state, scenario.firstSide, scenario.startEffects, scenario.name);
  // Round 11d: what-if dials chosen on the start screen (none by default). Unknown ids are dropped.
  const whatIfs = [...new Set(options?.whatIfs ?? [])].map((id) => scenario.whatIfs?.find((w) => w.id === id)).filter((w) => !!w);
  for (const w of whatIfs) applyEffects(world, state, w.side ?? scenario.firstSide, w.effects, `What if: ${w.name}`);
  if (state.options) {
    if (whatIfs.length) state.options.whatIfs = whatIfs.map((w) => w.id); else delete state.options.whatIfs;
  }
  state.control = initialControl(world, state);
  updateControl(world, state);
  updateSupply(world, state, 'german');
  updateSupply(world, state, 'allied');
  const first = scenario.sides[state.side].name;
  log(state, `${scenario.name} begins. ${first} ${/s$/.test(first) ? 'move' : 'moves'} first.`);
  if (whatIfs.length) log(state, `What if: ${whatIfs.map((w) => w.name).join('; ')}.`);
  startSideTurn(world, state);
  return state;
}

export const cloneState = (s: GameState): GameState => JSON.parse(JSON.stringify(s));

function log(state: GameState, text: string): void {
  state.log.push({ turn: state.turn, side: state.side, text });
}

// Round 13 staff officer: losing a headquarters has a stated cost. Each one destroyed or cut off costs its side a
// command point every turn (commandIncome); say so once when it happens, and again when a cut-off one is back.
function noteHeadquarters(world: World, state: GameState): void {
  const down = (state.hqDown ??= []);
  for (const u of state.units) {
    if (!world.rules.unitTypes[u.type].hq || u.arrivesTurn > state.turn) continue;
    const lost = !u.onMap || u.steps <= 0 || !u.inSupply;
    const side = world.scenario.sides[u.side].name;
    if (lost && !down.includes(u.id)) {
      down.push(u.id);
      const pts = commandIncome(world, state, u.side).points;
      state.log.push({ turn: state.turn, side: state.side, tag: 'hq',
        text: `${u.name} is ${!u.onMap || u.steps <= 0 ? 'destroyed' : 'cut off'}: ${side} gets 1 fewer command point each turn while it is gone (${pts} a turn now).` });
    } else if (!lost && down.includes(u.id)) {
      state.hqDown = down.filter((id) => id !== u.id);
      state.log.push({ turn: state.turn, side: state.side, tag: 'hq', text: `${u.name} is back in supply: ${side} gets its command point back.` });
    }
  }
}

function nearestFreeHex(world: World, state: GameState, hex: Hex): Hex | null {
  if (!unitAt(state, hex)) return hex;
  const seen = new Set([hexKey(hex)]);
  const queue: Hex[] = [hex];
  while (queue.length) {
    const h = queue.shift()!;
    for (const n of neighbors(h, world.cols, world.rows)) {
      if (seen.has(hexKey(n))) continue;
      seen.add(hexKey(n));
      if (!unitAt(state, n)) return n;
      queue.push(n);
    }
  }
  return null;
}

function startSideTurn(world: World, state: GameState): void {
  state.halfStartOwners = Object.fromEntries(world.scenario.places.map((p) => [hexKey(p.hex!), state.owners[hexKey(p.hex!)]]));
  for (const u of state.units) {
    if (!u.onMap && !u.evacuated && u.steps > 0 && u.side === state.side && u.arrivesTurn <= state.turn && !state.surrendered?.includes(u.nation ?? '')) {
      const hex = nearestFreeHex(world, state, u.hex);
      if (hex) {
        u.hex = hex;
        u.onMap = true;
        log(state, `Reinforcements: ${u.name} arrives.`);
      }
    }
  }
  returnHqs(world, state);
  // Effects a side created last turn end as its new turn starts (timed ones from plans and cards run on).
  state.effects = state.effects.filter((e) => e.owner !== state.side || (e.untilTurn !== undefined && e.untilTurn >= state.turn));
  runLater(world, state);
  coolOrders(world, state);
  updateControl(world, state);
  state.playedThisTurn = [];
  updateSupply(world, state, state.side);
  const cp = commandIncome(world, state, state.side);
  state.commandPoints[state.side] = Math.min(world.rules.command.maxBanked, state.commandPoints[state.side] + cp.points);
  if (cp.extra) log(state, `${cp.extraLabels.join(', ')}: ${cp.extra > 0 ? '+' : ''}${cp.extra} command point${Math.abs(cp.extra) === 1 ? '' : 's'} this turn.`);
  if (cp.lostHqs) log(state, `${cp.lostHqs} headquarters lost or cut off: ${cp.points} command point${cp.points === 1 ? '' : 's'} this turn instead of ${cp.base}.`);
  state.phase = 'command';
  revealContacts(state, state.side);
  for (const u of liveUnits(state, state.side)) {
    u.hasAttacked = false;
    u.movesLeft = 0;
    u.moved = false;
    u.hexesMoved = 0;
    if (u.preparing && u.preparing.turn < state.turn - 1) delete u.preparing;
    u.advanced = false;
    u.reserve = false;
  }
  if (isKnown(state)) {
    delete state.pursuit;
    const dropped = checkReserves(world, state, state.side);
    if (dropped.length) state.log.push({ turn: state.turn, side: state.side, tag: 'reserve', text: `Too few headquarters in supply: ${dropped.join(', ')} ${dropped.length > 1 ? 'leave' : 'leaves'} reserve.` });
  }
  checkCards(world, state);
}

// Command points each turn: the scenario's figure, minus one for each headquarters destroyed or out of supply.
// A destroyed headquarters is rebuilt once, two turns later, at a held city in supply away from the enemy.
function returnHqs(world: World, state: GameState): void {
  for (const u of state.units) {
    if (u.side !== state.side || !world.rules.unitTypes[u.type].hq || u.onMap || u.evacuated || u.arrivesTurn > state.turn) continue;
    if (u.steps > 0 || u.rebuilt) continue;
    if (u.lostTurn === undefined) { u.lostTurn = state.turn; continue; }
    if (state.turn - u.lostTurn < 2) continue;
    const supplied = suppliedHexes(world, state, state.side);
    const enemies = liveUnits(state, enemyOf(state.side));
    const spots = world.scenario.places.filter((p) => state.owners[hexKey(p.hex!)] === state.side && supplied.has(hexKey(p.hex!)) && !unitAt(state, p.hex!)
      && !enemies.some((e) => distance(e.hex, p.hex!) <= 3))
      .sort((a, b) => Math.min(...enemies.map((e) => distance(e.hex, a.hex!))) - Math.min(...enemies.map((e) => distance(e.hex, b.hex!))));
    if (!spots.length) continue;
    u.hex = [...spots[0].hex!] as Hex;
    u.steps = world.rules.unitTypes[u.type].maxSteps;
    u.onMap = true;
    u.inSupply = true;
    u.turnsCutOff = 0;
    u.rebuilt = true;
    log(state, `${u.name} is rebuilt at ${spots[0].name}.`);
  }
}

export function commandIncome(world: World, state: GameState, side: Side) {
  const bonus = state.ai?.side === side ? ({ easy: -1, normal: 0, hard: 1 })[state.ai.difficulty] : 0;
  const base = Math.max(1, (world.scenario.commandPoints?.[side] ?? 0) + bonus);
  const hqs = state.units.filter((u) => u.side === side && world.rules.unitTypes[u.type].hq && u.arrivesTurn <= state.turn);
  const lostHqs = hqs.filter((u) => !u.onMap || !u.inSupply).length;
  const extra = cpBaseBonus(state, side);
  return { base, lostHqs, extra: extra.amount, extraLabels: extra.labels, points: Math.max(0, Math.max(1, base - lostHqs) + extra.amount) };
}

// Units that stood still last turn, in supply and away from the enemy, back up nearby defenders.
function markReserves(world: World, state: GameState): void {
  // Known results: reserves are hidden and chosen (reserves.ts), not automatic.
  if (isKnown(state)) return;
  const enemies = liveUnits(state, enemyOf(state.side));
  for (const u of liveUnits(state, state.side)) {
    const t = world.rules.unitTypes[u.type];
    // Only tanks and motorised units can rush to help a neighbour in time.
    u.reserve = !u.moved && !u.hasAttacked && u.inSupply && t.movement > 0 && !t.hq && t.attackPerStep > 0 && !!t.exploits
      && !enemies.some((e) => distance(e.hex, u.hex) === 1);
  }
}

// The Netherlands and Belgium give up when enough of their cities fall.
// A surrendered country's ground passes to German control (for supply; its cities keep their owners, so no points move),
// except hexes Allied units still stand on. German units cut off there are relieved at once.
function handOverGround(world: World, state: GameState, letter: string): void {
  if (!world.map || !state.control) return;
  const c = state.control.split('');
  const allied = new Set(state.units.filter((u) => u.onMap && u.side === 'allied').map((u) => hexKey(u.hex)));
  for (let row = 0; row < world.rows; row++) {
    for (let col = 0; col < world.cols; col++) {
      const i = row * world.cols + col;
      if (world.map.country[row]?.[col] !== letter || c[i] === '-' || allied.has(`${col},${row}`)) continue;
      c[i] = CTRL.german;
    }
  }
  state.control = c.join('');
  updateSupply(world, state, 'german');
  for (const u of liveUnits(state, 'german')) if (u.inSupply) u.turnsCutOff = 0;
}

function checkSurrenders(world: World, state: GameState): void {
  for (const s of world.scenario.surrender ?? []) {
    if (state.surrendered?.includes(s.nation)) continue;
    const held = s.cities.filter((name) => {
      const p = world.scenario.places.find((x) => x.name === name);
      return p && state.owners[hexKey(p.hex!)] === 'german';
    }).length;
    const forced = state.forceSurrender?.includes(s.nation);
    const heldBy = (name: string) => { const p = world.scenario.places.find((x) => x.name === name); return !!p && state.owners[hexKey(p.hex!)] === 'german'; };
    let cutOff = false;
    if (s.cutOff && s.cutOff.cities.every(heldBy)) {
      // The first turn the Germans took a port they still hold (state.captured: the turn it last changed hands).
      const since = s.cutOff.ports.filter(heldBy).map((n) => state.captured?.[hexKey(world.scenario.places.find((x) => x.name === n)!.hex!)] ?? state.turn);
      cutOff = since.length > 0 && state.turn - Math.min(...since) >= s.cutOff.turns;
    }
    if (!forced && s.notBefore !== undefined && state.turn < s.notBefore) continue;
    if (held < s.need + surrenderNeedDelta(state, s.nation) && !forced && !cutOff) continue;
    (state.surrendered ??= []).push(s.nation);
    const gone = state.units.filter((u) => u.nation === s.nation && u.onMap);
    for (const u of gone) u.onMap = false;
    if (s.ground) handOverGround(world, state, s.ground);
    const extra = surrenderBonus(state, s.nation);
    if (extra) (state.bonus ??= []).push({ side: 'german', points: extra, label: `${s.name} out of the war` });
    log(state, `${s.name} surrenders. ${gone.length ? `${gone.map((u) => u.name).join(', ')} lay down their arms. ` : ''}Germany gains ${s.vp + extra} points.`);
  }
}

// ---------- unit service records (round 11b) ----------
export { unitStat } from './stats';

// Brings a game saved by an older version up to the current shape (missing optional fields filled in). Safe to call
// on any game; returns the same object.
export function upgradeState(state: GameState): GameState {
  state.unitStats ??= {};
  state.ordersUsed ??= {};
  state.options ??= {};
  return state;
}

function updateOwnership(world: World, state: GameState, u: Unit): void {
  const place = placeAt(world, u.hex);
  if (place && state.owners[hexKey(place.hex!)] !== u.side) {
    const rec = unitStat(state, u.id);
    if (!rec.cities.includes(place.name)) rec.cities.push(place.name);
    state.owners[hexKey(place.hex!)] = u.side;
    (state.captured ??= {})[hexKey(place.hex!)] = state.turn;
    const back = place.owner === u.side;
    const who = world.scenario.sides[u.side].name, plural = /s$/.test(who);
    log(state, `${who} ${back ? (plural ? 'retake' : 'retakes') : (plural ? 'capture' : 'captures')} ${place.name}.`);
  }
}

// ---------- territory ----------
// Start: hexes in Germany are German, everything else Allied (test maps: the side whose units are nearer).
function initialControl(world: World, state: GameState): string {
  const out: string[] = [];
  const live = state.units.filter((u) => u.onMap);
  for (let row = 0; row < world.rows; row++) {
    for (let col = 0; col < world.cols; col++) {
      if (terrainAt(world, [col, row]).impassable) { out.push('-'); continue; }
      if (world.map) { out.push(world.map.country[row]?.[col] === 'G' ? 'g' : 'a'); continue; }
      let best = Infinity, side: Side = 'allied';
      for (const u of live) { const d = distance(u.hex, [col, row]); if (d < best) { best = d; side = u.side; } }
      out.push(side === 'german' ? 'g' : 'a');
    }
  }
  return out.join('');
}

const CTRL: Record<Side, string> = { german: 'g', allied: 'a' };

// Units hold their hex and the empty hexes around them that no enemy unit also touches.
// Small pockets fully surrounded by one side's ground go to that side.
// Speed: each hex's neighbours as map indices, worked out once per map.
const NEIGHBOUR_IDX = new WeakMap<World, number[][]>();
function neighbourIdx(world: World): number[][] {
  let nb = NEIGHBOUR_IDX.get(world);
  if (!nb) {
    nb = [];
    for (let row = 0; row < world.rows; row++) for (let col = 0; col < world.cols; col++) nb.push(neighbors([col, row], world.cols, world.rows).map(([c, r]) => r * world.cols + c));
    NEIGHBOUR_IDX.set(world, nb);
  }
  return nb;
}

export function updateControl(world: World, state: GameState): void {
  if (!state.control || state.control.length !== world.cols * world.rows) state.control = initialControl(world, state);
  const c = state.control.split('');
  const nb = neighbourIdx(world);
  // Hexes holding a unit (as unitAt sees them) and the sides whose units touch each hex.
  const occupied = new Uint8Array(c.length);
  const touch = new Uint8Array(c.length); // 1 german, 2 allied
  for (const u of state.units) {
    if (!u.onMap) continue;
    const i = u.hex[1] * world.cols + u.hex[0];
    c[i] = CTRL[u.side];
    if (u.steps > 0) occupied[i] = 1;
    const bit = u.side === 'german' ? 1 : 2;
    for (const n of nb[i]) touch[n] |= bit;
  }
  for (let i = 0; i < c.length; i++) {
    if (!touch[i] || c[i] === '-' || occupied[i]) continue;
    if (touch[i] !== 3) c[i] = CTRL[touch[i] === 1 ? 'german' : 'allied'];
  }
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < c.length; i++) {
      if (c[i] === '-' || occupied[i]) continue;
      let first = '', count = 0, same = true;
      for (const n of nb[i]) {
        const x = c[n];
        if (x === '-') continue;
        if (!count) first = x; else if (x !== first) same = false;
        count++;
      }
      if (count >= 3 && same && first !== c[i]) c[i] = first;
    }
  }
  state.control = c.join('');
}

export function controlAt(world: World, state: GameState, hex: Hex): Side | null {
  const ch = state.control?.[hex[1] * world.cols + hex[0]];
  return ch === 'g' ? 'german' : ch === 'a' ? 'allied' : null;
}

function enemyZoneHas(world: World, state: GameState, u: Unit): boolean {
  return liveUnits(state, enemyOf(u.side)).some((e) => distance(e.hex, u.hex) === 1);
}

export function canMove(state: GameState, u: Unit): boolean {
  return !state.gameOver && u.side === state.side && u.onMap && u.movesLeft > 0 && (state.phase === 'move' || state.phase === 'exploit');
}

export function moveUnit(world: World, state: GameState, unitId: string, to: Hex): boolean {
  const u = state.units.find((x) => x.id === unitId);
  if (!u || !canMove(state, u)) return false;
  const target = reachableHexes(world, state, u).get(hexKey(to));
  if (!target) return false;
  u.hexesMoved = (u.hexesMoved ?? 0) + distance(u.hex, to);
  if (target.crossings) unitStat(state, u.id).crossings += target.crossings;
  delete u.preparing;
  u.hex = [...to] as Hex;
  u.movesLeft = Math.max(0, u.movesLeft - target.cost);
  // Entering an enemy zone of control ends the unit's movement.
  if (enemyZoneHas(world, state, u)) u.movesLeft = 0;
  u.moved = true;
  updateOwnership(world, state, u);
  updateControl(world, state);
  // A rail move uses the whole turn's movement and the order.
  state.effects = state.effects.filter((e) => !(e.kind === 'rail' && e.unitId === u.id));
  return true;
}

export function attack(world: World, state: GameState, attackerIds: string[], defenderId: string, style?: AttackStyle): CombatOutcome | null {
  if (state.phase !== 'combat' || state.gameOver) return null;
  const defender = state.units.find((u) => u.id === defenderId && u.onMap && u.side !== state.side);
  const attackers = state.units.filter((u) => attackerIds.includes(u.id) && u.side === state.side && u.onMap && !u.hasAttacked);
  if (!defender || !attackers.length || attackers.some((a) => distance(a.hex, defender.hex) !== 1)) return null;
  const at: Hex = [...defender.hex] as Hex;
  const outcome = resolveCombat(world, state, attackers, defender, style);
  updateControl(world, state);
  log(state, outcome.text);
  // Known results: a reserve that joined gets its own log line, for the reveal on screen.
  const r = outcome.reserve;
  if (r?.joined) {
    state.log.push({ turn: state.turn, side: state.side, tag: 'reserve', text: `${r.hidden ? 'Hidden reserve revealed: ' : ''}${r.name} joins the defence of ${defender.name}${placeAt(world, at) ? ` at ${placeAt(world, at)!.name}` : ''}.`,
      reserve: { unitId: r.unitId!, defenderId: defender.id, from: r.from!, at, hidden: r.hidden } });
  }
  return outcome;
}

// After a successful attack, one attacker may move into the hex the defender left.
export function advanceAfterCombat(world: World, state: GameState, unitId: string, hex: Hex): boolean {
  const u = state.units.find((x) => x.id === unitId);
  if (!u || u.side !== state.side || unitAt(state, hex) || distance(u.hex, hex) !== 1) return false;
  if (world.rules.unitTypes[u.type].movement === 0) return false;
  if (riverBetween(world, u.hex, hex)) unitStat(state, u.id).crossings++;
  if (state.pursuit && sameHex(state.pursuit.hex, hex)) state.pursuit = { ...state.pursuit, from: [...u.hex] as Hex };
  u.hex = [...hex] as Hex;
  u.moved = true;
  u.advanced = true;
  // It left its position, so it has no fire plan ready next turn.
  u.hexesMoved = (u.hexesMoved ?? 0) + 1;
  updateOwnership(world, state, u);
  updateControl(world, state);
  log(state, `${u.name} advances into ${placeAt(world, hex)?.name ?? terrainAt(world, hex).name.toLowerCase()}.`);
  return true;
}

// Known results: hexes a unit that advanced into a Broken defender's hex may pursue into (state.pursuit): empty,
// passable, next to it, not across a river without a bridge for tanks. Empty when there is no pursuit.
export function pursuitHexes(world: World, state: GameState, unitId: string): Hex[] {
  const p = state.pursuit, u = state.units.find((x) => x.id === unitId);
  if (!p || !u || p.left <= 0 || p.side !== state.side || p.turn !== state.turn || state.phase !== 'combat' || !sameHex(u.hex, p.hex) || !u.advanced) return [];
  const mech = world.rules.unitTypes[u.type].exploits;
  // Onwards only: never back towards (or beside) the hex it came from.
  return neighbors(u.hex, world.cols, world.rows).filter((h) => (!p.from || distance(h, p.from) >= 2) && !unitAt(state, h) && !terrainAt(world, h).impassable
    && !(mech && world.rules.river.mechanizedNeedBridge && unbridgedRiverAt(world, state, u.hex, h)));
}

// Known results: the player stops a pursuit (Stop here, Escape, a click elsewhere). It can't be taken up again.
export function endPursuit(state: GameState): void {
  delete state.pursuit;
}

// Pursue one hex further (known results, after advancing into a Broken defender's hex).
export function pursueAfterCombat(world: World, state: GameState, unitId: string, hex: Hex): boolean {
  if (!pursuitHexes(world, state, unitId).some((h) => sameHex(h, hex))) return false;
  const u = state.units.find((x) => x.id === unitId)!;
  const from = [...u.hex] as Hex;
  u.hex = [...hex] as Hex;
  u.hexesMoved = (u.hexesMoved ?? 0) + 1;
  state.pursuit = { ...state.pursuit!, from, hex: [...hex] as Hex, left: state.pursuit!.left - 1 };
  if (state.pursuit.left <= 0) delete state.pursuit;
  updateOwnership(world, state, u);
  updateControl(world, state);
  log(state, `${u.name} pursues into ${placeAt(world, hex)?.name ?? terrainAt(world, hex).name.toLowerCase()}.`);
  return true;
}

// The win marks for this game: scenario.scoring, with scoring.known over it in known-results games.
export function scoringFor(world: World, state?: GameState): ScoringMarks {
  const sc = world.scenario.scoring;
  const base = { germanVictoryAt: sc.germanVictoryAt, germanDecisiveAt: sc.germanDecisiveAt, alliedVictoryAt: sc.alliedVictoryAt, alliedDecisiveAt: sc.alliedDecisiveAt };
  return isKnown(state) && sc.known ? { ...base, ...sc.known } : base;
}

export function nextPhase(world: World, state: GameState): void {
  if (state.gameOver) return;
  if (state.phase === 'command') {
    state.phase = 'move';
    // A unit marked Preparing this turn stands still.
    for (const u of liveUnits(state, state.side)) {
      u.movesLeft = u.preparing?.turn === state.turn || u.reserveSet !== undefined ? 0 : unitMaxMoves(world, u, state);
      // Put in reserve during this turn's Orders: releasing it in the Move phase gives it a full move.
      if (u.reserveSet === state.turn && u.preparing?.turn !== state.turn) u.reserveMoves = unitMaxMoves(world, u, state);
    }
  } else if (state.phase === 'move') {
    state.phase = 'combat';
    updateSupply(world, state, state.side);
    for (const u of liveUnits(state, state.side)) u.movesLeft = 0;
  } else if (state.phase === 'combat') {
    state.phase = 'exploit';
    updateSupply(world, state, state.side);
    // A Prepared attack not made this turn is called off: the unit is free again.
    for (const u of liveUnits(state, state.side)) if (u.preparing && u.preparing.turn < state.turn) delete u.preparing;
    // Only units that did not attack, or that advanced into a gap they opened, can exploit.
    // A garrison detached this turn has just taken up its post.
    for (const u of liveUnits(state, state.side)) u.movesLeft = (u.hasAttacked && !u.advanced) || u.preparing?.turn === state.turn || (u.garrison && u.arrivesTurn === state.turn) || u.reserveSet !== undefined ? 0 : unitMaxMoves(world, u, state);
  } else {
    endTurn(world, state);
  }
}

// When a unit cut off from supply starts losing steps, and when it surrenders. Tanks and motorised units of a side
// with air supply (rules.supply.airSupply) hold out that many turns longer. The screens read this for the unit card.
export function cutOffLimits(world: World, u: Unit): { stepLossAt: number; surrenderAt: number; air: number } {
  const s = world.rules.supply;
  const air = world.rules.unitTypes[u.type].exploits ? s.airSupply?.[u.side] ?? 0 : 0;
  return { stepLossAt: s.turnsCutOffBeforeStepLoss + air, surrenderAt: (s.surrenderAfterTurns ?? 99) + air, air };
}

export function endTurn(world: World, state: GameState): void {
  const { rules, scenario } = world;
  updateSupply(world, state, state.side);
  // Units that stayed put this turn have their fire plans ready for the enemy's turn.
  for (const u of liveUnits(state, state.side)) u.heldLastTurn = !u.hexesMoved;
  const worn = wearAndRefit(world, state, state.side);
  if (worn.length) log(state, `${worn.join('; ')}.`);
  for (const u of liveUnits(state, state.side)) {
    if (u.inSupply) {
      u.turnsCutOff = 0;
      continue;
    }
    u.turnsCutOff++;
    // Fortress troops have their own magazines: cut off, they fight at half strength but don't wither or surrender.
    if (rules.unitTypes[u.type].movement === 0) continue;
    const lim = cutOffLimits(world, u);
    if (lim.air && u.turnsCutOff === 1) log(state, `${u.name} is cut off: air supply keeps it going ${lim.air} turns longer before it starts to wither.`);
    if (u.turnsCutOff >= lim.surrenderAt) {
      state.stepsLost[u.side] += u.steps;
      u.steps = 0;
      u.onMap = false;
      const pb = world.scenario.scoring.pocketBonus ?? 2;
      (state.pocketed ??= { german: 0, allied: 0 })[u.side]++;
      (state.pocketedIds ??= []).push(u.id);
      log(state, `${u.name} has been encircled for ${u.turnsCutOff} turns and surrenders${pb ? ` (+${pb} bonus points to ${world.scenario.sides[enemyOf(u.side)].name})` : ''}.`);
      continue;
    }
    if (u.turnsCutOff >= lim.stepLossAt) {
      u.steps--;
      state.stepsLost[u.side]++;
      if (u.steps <= 0) u.onMap = false;
      log(state, `${u.name} has been cut off from supply and loses a step${u.onMap ? '' : ', and is destroyed'}.`);
    }
  }
  markReserves(world, state);
  noteHeadquarters(world, state);
  checkSurrenders(world, state);
  if (state.side === 'german') {
    // Tempo: objectives taken ahead of schedule pay a bonus that is kept even if the place is lost later.
    for (const p of scenario.places) {
      if (!p.early || state.turn > p.early.by || state.early?.includes(p.name) || state.owners[hexKey(p.hex!)] !== 'german') continue;
      (state.early ??= []).push(p.name);
      log(state, `Germany took ${p.name} ahead of schedule: +${p.early.vp} tempo bonus.`);
    }
  }
  if (state.side === 'german' && !state.gameOver) {
    const paris = scenario.places.find((p) => p.name === 'Paris');
    if (paris && state.owners[hexKey(paris.hex!)] === 'german' && score(world, state).total >= scoringFor(world, state).germanVictoryAt) {
      state.armistice = true;
      state.gameOver = true;
      log(state, `With Paris lost and the armies broken, France asks for an armistice. ${score(world, state).gradeText}`);
      return;
    }
  }
  const nextSide = enemyOf(state.side);
  // The battle's very last move gets no reply, so cities taken in it go back to whoever held them before.
  if (nextSide === scenario.firstSide && state.turn >= scenario.turns && state.halfStartOwners) {
    for (const p of scenario.places) {
      const k = hexKey(p.hex!), before = state.halfStartOwners[k];
      if (before && state.owners[k] !== before) {
        state.owners[k] = before;
        log(state, `${p.name} was taken on the last move of the battle, with no chance for the enemy to answer, so it doesn't count.`);
      }
    }
  }
  if (nextSide === scenario.firstSide) {
    checkObjectives(world, state, state.turn >= scenario.turns);
    state.turn++;
  }
  if (state.turn > scenario.turns) {
    state.turn = scenario.turns;
    state.gameOver = true;
    for (const side of ['german', 'allied'] as Side[]) if (state.plans?.[side]) (state.planRevealed ??= {})[side] = true;
    const s = score(world, state);
    log(state, `The battle is over. ${s.gradeText}`);
    return;
  }
  state.side = nextSide;
  startSideTurn(world, state);
  updateSupply(world, state, enemyOf(state.side));
}

// Everything about how a battle went, in one object (for the wider-war bridge): who holds each place (by name),
// the territory string, steps lost, units pocketed (counts and ids), strength evacuated, nations out of the war and
// whether France asked for terms. Copies: changing the result doesn't change the game.
export interface BattleSummary {
  turn: number;
  gameOver: boolean;
  owners: Record<string, Side>;
  control: string;
  stepsLost: Record<Side, number>;
  pocketed: Record<Side, number>;
  pocketedIds: string[];
  evacuatedSteps: number;
  surrendered: string[];
  armistice: boolean;
}

export function battleSummary(world: World, state: GameState): BattleSummary {
  const owners: Record<string, Side> = {};
  for (const p of world.scenario.places) owners[p.name] = state.owners[hexKey(p.hex!)] ?? p.owner;
  return {
    turn: state.turn,
    gameOver: state.gameOver,
    owners,
    control: state.control ?? '',
    stepsLost: { ...state.stepsLost },
    pocketed: { german: state.pocketed?.german ?? 0, allied: state.pocketed?.allied ?? 0 },
    pocketedIds: [...(state.pocketedIds ?? [])],
    evacuatedSteps: state.evacuatedSteps ?? 0,
    surrendered: [...(state.surrendered ?? [])],
    armistice: !!state.armistice,
  };
}

export interface Score {
  german: number;
  allied: number;
  total: number;
  grade: string;
  gradeText: string;
}

// German points for Allied strength destroyed, capped where the scenario wants breakthroughs to matter more than attrition.
// Could German armour plausibly reach a tempo place in time? Roughly three quarters of full movement per turn,
// counted from the start of this turn. Used so the advice never sets a goal nobody can reach.
export function tempoInReach(world: World, state: GameState, placeName: string): boolean {
  const p = world.scenario.places.find((x) => x.name === placeName);
  if (!p?.early || !p.hex) return false;
  const turns = p.early.by - state.turn + 1;
  if (turns <= 0) return false;
  return state.units.some((u) => u.side === 'german' && u.steps > 0 && (u.onMap || u.arrivesTurn <= state.turn)
    && world.rules.unitTypes[u.type].exploits && !world.rules.unitTypes[u.type].hq
    && distance(u.hex, p.hex!) <= turns * Math.floor(world.rules.unitTypes[u.type].movement * 0.75));
}

// Destroyed strength scores in full up to maxStepPoints, then at half rate, so losses are never free.
export function capSteps(world: World, raw: number): number {
  const cap = world.scenario.scoring.maxStepPoints;
  return cap === undefined || raw <= cap ? raw : cap + Math.floor((raw - cap) / 2);
}

export function stepPoints(world: World, state: GameState): number {
  const sc = world.scenario.scoring;
  return capSteps(world, Math.floor(state.stepsLost.allied * (sc.germanPointsPerAlliedStep ?? 1)));
}

export function score(world: World, state: GameState): Score {
  // The Allies have about twice as many units, so each of their lost steps is worth less.
  let german = stepPoints(world, state);
  let allied = capSteps(world, state.stepsLost.german);
  for (const p of world.scenario.places) {
    const owner = state.owners[hexKey(p.hex!)];
    if (owner !== p.owner) {
      const vp = p.vp + placeVpDelta(state, p.name);
      if (owner === 'german') german += vp;
      else allied += vp;
    }
  }
  allied += Math.floor((state.evacuatedSteps ?? 0) / 2);
  for (const p of world.scenario.places) if (p.early && state.early?.includes(p.name)) german += p.early.vp;
  // Encirclement pays: every unit that surrenders in a pocket is worth a bonus on top of its strength.
  const pb = world.scenario.scoring.pocketBonus ?? 2;
  german += (state.pocketed?.allied ?? 0) * pb;
  allied += (state.pocketed?.german ?? 0) * pb;
  for (const s of world.scenario.surrender ?? []) if (state.surrendered?.includes(s.nation)) german += s.vp;
  german += bonusPoints(state, 'german');
  allied += bonusPoints(state, 'allied');
  const total = german - allied;
  const sc = scoringFor(world, state);
  let grade = 'Draw';
  if (total >= sc.germanDecisiveAt) grade = 'Decisive German victory';
  else if (total >= sc.germanVictoryAt) grade = 'German victory';
  else if (total <= sc.alliedDecisiveAt) grade = 'Decisive Allied victory';
  else if (total <= sc.alliedVictoryAt) grade = 'Allied victory';
  return { german, allied, total, grade, gradeText: `${grade} (score ${total >= 0 ? '+' : ''}${total}).` };
}

// Which enemy units the given side can currently see. Units in forest are only seen up close.
export function visibleEnemies(world: World, state: GameState, viewer: Side, sightRange = 2): Set<string> {
  const seen = new Set<string>();
  const mine = liveUnits(state, viewer);
  for (const e of liveUnits(state, enemyOf(viewer))) {
    const range = terrainAt(world, e.hex).blocksSight ? 1 : sightRange;
    if (mine.some((m) => distance(m.hex, e.hex) <= range)) seen.add(e.id);
  }
  return seen;
}

export { reachableHexes, sameHex };
export { playInitiative, initiativeTargets, availableInitiatives, orderCost, pontoonEdges } from './initiatives';
