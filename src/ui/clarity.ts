// The clarity layer (round 10.5): pure helpers that read the game and say what matters for the player.
// Nothing here changes the game. One shared "exposed unit" check, the roll call, the "since your last turn"
// summary, the replay steps, stuck explanations, plain meanings for war words and fading lessons.
import { attackStrength, defenseStrength, eligibleAttackers, previewCombat } from '../engine/combat';
import { reachableHexes, visibleEnemies, orderCost } from '../engine/game';
import { type Hex, distance, hexKey, neighbors, sameHex } from '../engine/hex';
import { unitMaxMoves } from '../engine/movement';
import type { GameState, Side, Unit } from '../engine/types';
import { type World, enemyOf, liveUnits, placeAt, riverBetween, terrainAt, unbridgedRiver, unitAt } from '../engine/world';
import { INTENT } from '../engine/arrows';

// ---------- names ----------

// A place name for any hex: the scenario place there, else the nearest named town ("near Dinant").
export function townName(world: World, hex: Hex): string {
  const p = placeAt(world, hex);
  if (p) return p.name;
  const towns = [...world.scenario.places.map((x) => ({ name: x.name, hex: x.hex! })), ...((world.map as any)?.cities ?? []) as { name: string; hex: Hex }[]];
  const best = towns.filter((t) => t.hex).sort((x, y) => distance(x.hex, hex) - distance(y.hex, hex))[0];
  return best ? (distance(best.hex, hex) === 0 ? best.name : `near ${best.name}`) : `hex ${hex[0]},${hex[1]}`;
}
export const atTown = (world: World, hex: Hex) => { const t = townName(world, hex); return t.startsWith('near ') ? t : `at ${t}`; };
export const inTown = (world: World, hex: Hex) => { const p = placeAt(world, hex); return p ? `in ${p.name}` : townName(world, hex); };

const TYPE_WORD: Record<string, string> = { armor: 'tanks', motorized: 'motorised', infantry: 'infantry', fortress: 'fort', airborne: 'paratroops', hq: 'HQ' };
export const typeWord = (u: Unit) => TYPE_WORD[u.type] ?? u.type;
// "XIX Panzer Corps · tanks at Sedan"
export const unitLabel = (world: World, u: Unit) => `${u.name} · ${typeWord(u)} ${atTown(world, u.hex)}`;
export const nationWord = (world: World, side: Side) => (side === 'german' ? 'German' : world.scenario.id.startsWith('sedan') ? 'French' : 'Allied');
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const fmtPts = (n: number) => `${n >= 0 ? '+' : '−'}${Math.abs(n)}`;
// Points from the viewer's side: the score is German-signed, so the Allies read it the other way round.
export const forMe = (side: Side, germanPts: number) => (side === 'german' ? germanPts : -germanPts);

// ---------- the shared exposed-unit check ----------

function stateKey(game: GameState): string {
  return `${game.turn}|${game.phase}|${game.side}|${game.bridgesBuilt.join()}|${game.bridgesBlown.join()}|${game.units.map((u) => (u.onMap ? `${u.id}@${u.hex[0]},${u.hex[1]}:${u.steps}` : '')).join(';')}`;
}
let reachCache: { key: string; map: Map<string, Set<string>> } | null = null;

// Hexes an enemy unit could stand on to attack next turn: where it is, and everywhere it can move.
function nextTurnSpots(world: World, game: GameState, e: Unit): Set<string> {
  const key = stateKey(game);
  if (reachCache?.key !== key) reachCache = { key, map: new Map() };
  let s = reachCache.map.get(e.id);
  if (!s) {
    const st = { ...game, phase: 'move' } as GameState;
    const moves = unitMaxMoves(world, e, st);
    s = new Set([hexKey(e.hex)]);
    if (moves > 0) for (const k of reachableHexes(world, st, { ...e, movesLeft: moves }).keys()) s.add(k);
    reachCache.map.set(e.id, s);
  }
  return s;
}

// Seen enemy units that could attack this hex next turn (tanks need a bridge to attack over a river).
export function threatsTo(world: World, game: GameState, at: Hex, side: Side, seen?: Set<string>): Unit[] {
  const sees = seen ?? visibleEnemies(world, game, side);
  const out: Unit[] = [];
  for (const e of liveUnits(game, enemyOf(side))) {
    const t = world.rules.unitTypes[e.type];
    if (!sees.has(e.id) || t.hq || !t.attackPerStep || e.garrison) continue;
    if (distance(e.hex, at) > t.movement + 1) continue;
    const mech = !!world.rules.river.mechanizedNeedBridge && !!t.exploits;
    const spots = nextTurnSpots(world, game, e);
    const can = neighbors(at, world.cols, world.rows).some((n) => spots.has(hexKey(n)) && !(mech && unbridgedRiver(world, game, n, at)));
    if (can) out.push(e);
  }
  return out;
}

export interface Exposure { unit: Unit; threats: Unit[]; ratio: number }

// Exposed: alone (no friendly unit beside it) and enemy units can reach it next turn, enough of them to hurt.
export function exposureOf(world: World, game: GameState, u: Unit, seen?: Set<string>): Exposure | null {
  const t = world.rules.unitTypes[u.type];
  if (!u.onMap || t.movement === 0) return null;
  const friend = liveUnits(game, u.side).some((f) => f.id !== u.id && distance(f.hex, u.hex) === 1 && !world.rules.unitTypes[f.type].hq);
  if (friend) return null;
  const threats = threatsTo(world, game, u.hex, u.side, seen);
  if (!threats.length) return null;
  const att = threats.reduce((s, e) => s + attackStrength(world, e, game), 0);
  const def = Math.max(0.5, defenseStrength(world, u)) * (1 + terrainAt(world, u.hex).defenseShift * 0.5);
  if (threats.length < 2 && att < def) return null;
  return { unit: u, threats, ratio: att / def };
}

export function exposedUnits(world: World, game: GameState, side: Side, seen?: Set<string>): Exposure[] {
  const sees = seen ?? visibleEnemies(world, game, side);
  return liveUnits(game, side).map((u) => exposureOf(world, game, u, sees)).filter((x): x is Exposure => !!x)
    .sort((a, b) => b.threats.length - a.threats.length || b.ratio - a.ratio);
}

// "XIX Panzer Corps is alone in Sedan. 4 French units can reach it next turn."
export function exposureText(world: World, ex: Exposure, short = false): string {
  const n = ex.threats.length;
  const who = `${n} ${nationWord(world, ex.threats[0].side)} unit${n > 1 ? 's' : ''}`;
  return short ? `alone: ${who} can reach it next turn` : `${ex.unit.name} is alone ${inTown(world, ex.unit.hex)}. ${who} can reach it next turn.`;
}

// If this unit moved to that hex (an advance after combat), would it be exposed there?
export function exposureIfMoved(world: World, game: GameState, unitId: string, hex: Hex): Exposure | null {
  const units = game.units.map((u) => (u.id === unitId ? { ...u, hex: [...hex] as Hex } : u));
  const st = { ...game, units } as GameState;
  const u = units.find((x) => x.id === unitId);
  return u ? exposureOf(world, st, u) : null;
}

// Your units that could still get beside a hex: this step, or (in the Attack step) in the coming Exploit.
export function helpersFor(world: World, game: GameState, at: Hex, side: Side, exclude: string[] = []): Unit[] {
  const out: Unit[] = [];
  const exploitNext = game.phase === 'combat';
  if (game.phase === 'command') return out;
  const st = exploitNext ? ({ ...game, phase: 'exploit' } as GameState) : game;
  const free = neighbors(at, world.cols, world.rows).filter((n) => !unitAt(game, n) && !terrainAt(world, n).impassable);
  for (const u of liveUnits(game, side)) {
    const t = world.rules.unitTypes[u.type];
    if (exclude.includes(u.id) || t.hq || t.movement === 0 || u.garrison || distance(u.hex, at) <= 1) continue;
    let moves = u.movesLeft;
    if (exploitNext) { if (!t.exploits || (u.hasAttacked && !u.advanced) || u.preparing) continue; moves = unitMaxMoves(world, u, st); }
    if (moves <= 0 || distance(u.hex, at) > moves + 1) continue;
    const r = reachableHexes(world, st, { ...u, movesLeft: moves });
    if (free.some((n) => r.has(hexKey(n)))) out.push(u);
  }
  return out;
}

// ---------- holds and the roll call ----------

// Units the player told to hold: each counts as done until it moves (its hex is remembered).
export interface HoldState { turn: number; side: Side; at: Record<string, string> }
export const isHeld = (hold: HoldState | null | undefined, game: GameState, u: Unit) =>
  !!hold && hold.turn === game.turn && hold.side === game.side && hold.at[u.id] === hexKey(u.hex);

export type RollStatus = 'act' | 'hold' | 'done' | 'idle';
export interface RollEntry { unit: Unit; label: string; status: RollStatus; reason: string; warn?: boolean; near: number }
// One model for now and for round 11: the roll call is a list of operations. Until operations exist,
// every unit sits in the one "not in an operation" group.
export interface Operation { id: string; name: string; goal?: string; main?: boolean; entries: RollEntry[] }
export interface RollCall { operations: Operation[]; toAct: RollEntry[]; done: number; total: number }

function arrowOf(game: GameState, u: Unit) {
  return (game.arrows ?? []).find((a) => a.side === u.side && a.unitIds.includes(u.id));
}

// Targets each of the side's units can attack now, with the best odds label.
function attackTargets(world: World, game: GameState, seen: Set<string>) {
  const out = new Map<string, { target: Unit; label: string; col: number }>();
  for (const e of liveUnits(game, enemyOf(game.side))) {
    if (!seen.has(e.id)) continue;
    const att = eligibleAttackers(world, game, e);
    if (!att.length) continue;
    const p = previewCombat(world, att, e, game, { viewer: game.side });
    for (const a of att) { const cur = out.get(a.id); if (!cur || p.column > cur.col) out.set(a.id, { target: e, label: p.columnLabel, col: p.column }); }
  }
  return out;
}

// What a unit can do toward the enemy from where it can move: attack someone, or only face a river with no bridge.
export function reachSummary(world: World, game: GameState, u: Unit, seen: Set<string>): { foe?: Unit; river?: string } {
  const t = world.rules.unitTypes[u.type];
  const mech = !!world.rules.river.mechanizedNeedBridge && !!t.exploits;
  const spots: Hex[] = [u.hex, ...(u.movesLeft > 0 ? [...reachableHexes(world, game, u).values()].map((x) => x.hex) : [])];
  const foes = liveUnits(game, enemyOf(u.side)).filter((e) => seen.has(e.id) && spots.some((h) => distance(h, e.hex) === 1));
  let river: string | undefined;
  for (const e of foes) {
    for (const h of spots) {
      if (distance(h, e.hex) !== 1) continue;
      if (!(mech && unbridgedRiver(world, game, h, e.hex))) return { foe: e };
      river ??= riverBetween(world, h, e.hex) ?? undefined;
    }
  }
  return river ? { river } : {};
}

function pontoonNote(world: World, game: GameState, side: Side): string {
  const ini = world.rules.initiatives.find((i) => i.effect === 'buildBridge' && i.side === side);
  if (!ini) return ' Infantry can still cross by boat.';
  const c = orderCost(game, ini);
  return ` A Pontoon bridge order fixes that next turn (${c ? `${c} point${c > 1 ? 's' : ''}` : 'free'}).`;
}

// One render asks for the roll call several times (dock badge, bar, plate): remember the last answer.
let rollMemo: { key: string; rc: RollCall } | null = null;
export function rollCall(world: World, game: GameState, side: Side, seen: Set<string>, hold: HoldState | null | undefined, withReasons: boolean | string = true): RollCall {
  const key = `${stateKey(game)}|${side}|${withReasons}|${[...seen].join()}|${JSON.stringify(hold ?? null)}|${(game.arrows ?? []).map((a) => a.unitIds.join()).join(';')}|${game.units.map((u) => (u.onMap ? `${u.movesLeft}${u.moved ? 'm' : ''}${u.hasAttacked ? 'a' : ''}${u.inSupply ? '' : 'x'}` : '')).join()}`;
  if (rollMemo?.key === key) return rollMemo.rc;
  const rc = rollCallNow(world, game, side, seen, hold, withReasons);
  rollMemo = { key, rc };
  return rc;
}

function rollCallNow(world: World, game: GameState, side: Side, seen: Set<string>, hold: HoldState | null | undefined, withReasons: boolean | string): RollCall {
  const mine = liveUnits(game, side).filter((u) => world.rules.unitTypes[u.type].movement > 0 || game.phase === 'combat');
  const phase = game.phase;
  const live = game.side === side;
  const targets = live && phase === 'combat' ? attackTargets(world, game, seen) : new Map();
  const exposures = new Map(exposedUnits(world, game, side, seen).map((x) => [x.unit.id, x]));
  const foes = liveUnits(game, enemyOf(side)).filter((e) => seen.has(e.id));
  const entries: RollEntry[] = mine.map((u) => {
    const t = world.rules.unitTypes[u.type];
    const near = foes.reduce((m, e) => Math.min(m, distance(e.hex, u.hex)), 99);
    const arrow = arrowOf(game, u);
    const preparing = u.preparing && u.preparing.turn === game.turn;
    let can = false;
    if (live && (phase === 'move' || phase === 'exploit')) can = t.movement > 0 && u.movesLeft > 0 && !(phase === 'move' && u.moved) && !arrow;
    else if (live && phase === 'combat') can = targets.has(u.id) && !u.hasAttacked;
    const did = phase === 'combat' ? u.hasAttacked : phase === 'move' || phase === 'exploit' ? u.moved || (!!arrow && u.movesLeft === 0) : false;
    const status: RollStatus = can && isHeld(hold, game, u) ? 'hold' : can ? 'act' : did ? 'done' : 'idle';
    const ex = exposures.get(u.id);
    let reason = '';
    if (withReasons === true || withReasons === u.id) {
      if (status === 'hold') reason = 'holding here (counts as done until it moves)';
      else if (preparing) reason = `preparing an attack for next turn`;
      else if (arrow && phase !== 'combat') reason = `follows its ${INTENT[arrow.intent].label} arrow to ${townName(world, arrow.target)}`;
      else if (phase === 'combat') {
        const tg = targets.get(u.id);
        reason = u.hasAttacked ? 'attacked this turn' : tg ? `can attack ${tg.target.name} (${tg.label})` : t.attackPerStep ? (near === 1 ? 'next to the enemy but can\'t attack it' : 'no enemy beside it to attack') : 'only defends';
      } else if (phase === 'exploit') {
        if (can) {
          const buddy = [...exposures.values()].find((x) => x.unit.id !== u.id && helpersFor(world, game, x.unit.hex, side).some((h) => h.id === u.id));
          reason = buddy ? `move beside ${buddy.unit.name} ${inTown(world, buddy.unit.hex)}: it is alone` : `can move again at half speed (${u.movesLeft} moves)`;
        } else reason = !t.exploits ? 'only tanks and motorised units move in Exploit' : u.hasAttacked && !u.advanced ? 'attacked this turn, so no Exploit move' : 'finished moving';
      } else if (phase === 'move') {
        if (!can) reason = u.moved ? 'moved' : 'can\'t move this turn';
        else if (t.hq) reason = 'headquarters: select it, then move it to the gold flag (best spot)';
        else {
          const r = t.attackPerStep ? reachSummary(world, game, u, seen) : {};
          reason = r.foe ? `can reach ${r.foe.name} to attack it` : r.river ? `can't reach an attack: the ${r.river} has no bridge.${side === 'german' ? pontoonNote(world, game, side) : ''}` : near <= 8 ? 'no enemy in reach this turn: move up toward the front' : 'quiet sector: bring it up or keep it back';
        }
      } else reason = 'units move in the Move step';
      const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);
      if (ex && status !== 'hold') reason = `${exposureText(world, ex, true)}. ${cap(reason)}`;
      else if (!u.inSupply) reason = `out of supply (half attack and moves). ${cap(reason)}`;
    }
    return { unit: u, label: unitLabel(world, u), status, reason, warn: !!ex || !u.inSupply, near };
  });
  const rank = (e: RollEntry) => ({ act: 0, hold: 1, done: 2, idle: 3 })[e.status];
  entries.sort((a, b) => rank(a) - rank(b) || Number(!!b.warn) - Number(!!a.warn) || a.near - b.near || a.unit.name.localeCompare(b.unit.name));
  const toAct = entries.filter((e) => e.status === 'act');
  return { operations: [{ id: 'none', name: 'Your units', entries }], toAct, done: entries.length - toAct.length, total: entries.length };
}

// ---------- stuck explanations for the bottom bar ----------

// When nothing of yours can reach or attack an enemy, say why and what fixes it. Empty when not stuck.
export function stuckReason(world: World, game: GameState, side: Side, seen: Set<string>): string {
  if (game.side !== side || game.gameOver) return '';
  const mine = liveUnits(game, side).filter((u) => { const t = world.rules.unitTypes[u.type]; return t.attackPerStep > 0 && !t.hq && !u.garrison; });
  const foes = liveUnits(game, enemyOf(side)).filter((e) => seen.has(e.id));
  if (!foes.length || !mine.length) return '';
  if (game.phase === 'move') {
    let river: string | undefined;
    for (const u of mine) {
      if (u.movesLeft <= 0 && !foes.some((e) => distance(e.hex, u.hex) === 1)) continue;
      const r = reachSummary(world, game, u, seen);
      if (r.foe) return '';
      river ??= r.river;
    }
    if (river) return `No unit can reach an attack this turn: tanks can't cross the ${river} without a bridge.${side === 'german' ? pontoonNote(world, game, side) : ''}`;
    return 'No unit can reach the enemy this turn: they are too far. Move up now, and attack next turn.';
  }
  if (game.phase === 'combat') {
    if (foes.some((e) => eligibleAttackers(world, game, e).length)) return '';
    const adj = mine.filter((u) => foes.some((e) => distance(e.hex, u.hex) === 1));
    if (!adj.length) return 'Nothing to attack: none of your units is next to an enemy. Next turn, move next to one in the Move step.';
    const fresh = adj.filter((u) => !u.hasAttacked);
    if (!fresh.length) return 'Every unit next to the enemy has attacked or is preparing. Next: Exploit.';
    const blocked = fresh.find((u) => foes.some((e) => distance(e.hex, u.hex) === 1 && unbridgedRiver(world, game, u.hex, e.hex)));
    if (blocked) { const e = foes.find((f) => distance(f.hex, blocked.hex) === 1)!; return `No attack possible: tanks can't attack across the ${riverBetween(world, blocked.hex, e.hex)} without a bridge.${side === 'german' ? pontoonNote(world, game, side) : ''}`; }
    return 'No attack possible right now (units that moved far, garrisons and units low on fuel can\'t attack).';
  }
  return '';
}

// ---------- war words ----------

export const GLOSS: Record<string, string> = {
  exploit: 'Exploit: after the attacks, tanks and motorised units that did not attack move again at half speed, to push through gaps.',
  cp: 'Command points: what orders cost. You earn a few each turn and can save some for later.',
  schwerpunkt: 'Schwerpunkt: German for main point of effort. Attacks on and next to the chosen hex get better odds this turn.',
  disrupted: 'Disrupted: hit by an air strike. Half attack until its next turn, and easier to hit.',
  step: 'Step: one block of a unit\'s strength (the white dots under the counter). A unit with no steps left is destroyed, and each step destroyed scores points.',
  supply: 'Supply: food, fuel and ammunition, traced from your map edge, held cities and HQs. Units cut off fight at half strength and surrender in the end.',
  odds: 'Odds like 4:1 mean you are about 4 times stronger. Higher odds give better results.',
};
const GLOSS_RE: [RegExp, string][] = [
  [/\b(Exploit)\b/, 'exploit'], [/\b(command points?)\b/i, 'cp'], [/\b(Schwerpunkt)\b/, 'schwerpunkt'], [/\b(disrupted)\b/i, 'disrupted'],
  [/\b(steps?)\b/, 'step'], [/\b(supply)\b/i, 'supply'], [/\b(odds)\b/i, 'odds'], [/(\d:\d)/, 'odds'],
];
export const gl = (word: string, key: string) => `<abbr class="gl" title="${GLOSS[key].replace(/"/g, '&quot;')}">${word}</abbr>`;
// Wraps the first mention of each war word (outside HTML tags) in a hover meaning.
export function glossify(html: string): string {
  const used = new Set<string>();
  return html.split(/(<[^>]+>)/).map((part, i, all) => {
    if (part.startsWith('<')) return part;
    // Never inside a link, abbreviation or button label that is already marked.
    const open = all.slice(0, i).filter((p) => /^<(abbr|button|a)\b/.test(p)).length - all.slice(0, i).filter((p) => /^<\/(abbr|button|a)>/.test(p)).length;
    if (open > 0) return part;
    let out = part;
    for (const [re, key] of GLOSS_RE) {
      if (used.has(key)) continue;
      if (re.test(out)) { used.add(key); out = out.replace(re, (w) => gl(w, key)); break; }
    }
    return out;
  }).join('');
}

// Days between turns ("each turn covers about 3 days"), read from the scenario's dates.
export function daysPerTurn(world: World): number | null {
  const d = world.scenario.dates;
  if (!d || d.length < 2) return null;
  const a = Date.parse(`${d[0]} 1940`), b = Date.parse(`${d[1]} 1940`);
  return Number.isFinite(a) && Number.isFinite(b) && b > a ? Math.round((b - a) / 86400000) : null;
}

// ---------- lessons that fade ----------

export type LessonKind = 'alone' | 'emptyCity' | 'cutoff';
export const LESSON_TEXT: Record<LessonKind, string> = {
  alone: 'a unit alone is easy prey. Next time, end the turn with a friend beside it: move infantry or another unit up in the Exploit step, or pull it back.',
  emptyCity: 'a city with nobody in it can be walked into. Keep a unit in every city you take.',
  cutoff: 'units cut off from supply get weaker and surrender in the end. Keep a road open behind them.',
};
const LKEY = 'ww2-lessons';
type LessonStore = Record<string, { shown: number; avoided: number; last?: string }>;
function readLessons(): LessonStore { try { return JSON.parse(localStorage.getItem(LKEY) ?? '{}') ?? {}; } catch { return {}; } }
function writeLessons(s: LessonStore) { try { localStorage.setItem(LKEY, JSON.stringify(s)); } catch { /* blocked */ } }
export const lessonActive = (k: LessonKind) => (readLessons()[k]?.avoided ?? 0) < 2;
export function noteLessonShown(k: LessonKind) { const s = readLessons(); s[k] = { shown: (s[k]?.shown ?? 0) + 1, avoided: s[k]?.avoided ?? 0, last: s[k]?.last }; writeLessons(s); }
// A turn ended without the mistake a shown lesson is about: once per turn, counts toward fading it.
export function noteAvoided(k: LessonKind, turnKey: string) {
  const s = readLessons();
  if (!s[k]?.shown || s[k].last === turnKey) return;
  s[k] = { ...s[k], avoided: s[k].avoided + 1, last: turnKey };
  writeLessons(s);
}

// ---------- since your last turn ----------

export type ScoreRowT = [string, number, string];
export interface SinceSnap {
  side: Side; turn: number; total: number;
  units: { id: string; name: string; type: string; hex: Hex; steps: number; alone: boolean; inSupply: boolean }[];
  owners: Record<string, Side>;
  disrupted?: string[]; // your units already disrupted by an enemy order when your turn ended
  rows: ScoreRowT[];
}
export interface SinceLine { kind: string; title: string; text: string; cost: number; hex?: Hex; tone: 'bad' | 'good' | 'watch' | 'info'; n?: number }
export interface Since {
  turn: number; side: Side; fromDate: string; toDate: string; total: number; delta: number; mine: number; quiet: boolean; seenMoves: number;
  lines: SinceLine[]; ghosts: { name: string; hex: Hex; destroyed: boolean }[]; lesson?: LessonKind; extra: string[];
}

export function snapSince(world: World, game: GameState, side: Side, rows: ScoreRowT[], total: number): SinceSnap {
  return {
    side, turn: game.turn, total, rows,
    units: liveUnits(game, side).map((u) => ({ id: u.id, name: u.name, type: u.type, hex: [...u.hex] as Hex, steps: u.steps, inSupply: u.inSupply,
      alone: !liveUnits(game, side).some((f) => f.id !== u.id && distance(f.hex, u.hex) === 1 && !world.rules.unitTypes[f.type].hq) })),
    owners: { ...game.owners },
    disrupted: game.effects.filter((e) => e.kind === 'disrupt' && e.owner !== side && e.unitId).map((e) => e.unitId!),
  };
}

const rowMap = (rows: ScoreRowT[]) => new Map(rows.map((r) => [r[2], r[1]]));

export function buildSince(world: World, game: GameState, snap: SinceSnap, rowsAfter: ScoreRowT[], total: number,
  logFrom: number, seenMoves: { unitId: string; to: Hex }[], dateOf: (t: number) => string): Since {
  const side = snap.side, them = enemyOf(side);
  const b = rowMap(snap.rows), a = rowMap(rowsAfter);
  const d = (k: string) => (a.get(k) ?? 0) - (b.get(k) ?? 0);
  const lines: SinceLine[] = [];
  const ghosts: Since['ghosts'] = [];
  const lessons: LessonKind[] = [];
  const logs = game.log.slice(logFrom).map((l) => l.text);
  const enemyName = nationWord(world, them);
  const accounted = new Set<string>();
  // Your units: destroyed, hit, pushed back.
  const myStepKey = side === 'german' ? 'steps:g' : 'steps:a';
  const lost = snap.units.map((s) => { const u = game.units.find((x) => x.id === s.id); return { s, u, lostSteps: s.steps - (u?.onMap ? u.steps : 0) }; });
  const totalLost = lost.reduce((t, x) => t + Math.max(0, x.lostSteps), 0);
  const stepPts = forMe(side, d(myStepKey));
  let ptsLeft = stepPts;
  let lostLeft = totalLost;
  accounted.add(myStepKey);
  for (const { s, u, lostSteps } of lost.sort((x, y) => y.lostSteps - x.lostSteps)) {
    const gone = !u || !u.onMap || u.steps <= 0;
    const moved = !gone && !sameHex(u!.hex, s.hex);
    if (!lostSteps && !moved) continue;
    const share = lostSteps > 0 && lostLeft > 0 ? Math.round((ptsLeft * lostSteps) / lostLeft) : 0;
    if (lostSteps > 0) { ptsLeft -= share; lostLeft -= lostSteps; }
    const mentions = logs.filter((t) => t.includes(s.name));
    const air = mentions.some((t) => /air strike|stuka|bomb/i.test(t));
    const where = inTown(world, s.hex);
    const causes: string[] = [];
    if (air) causes.push(gone ? 'An air strike weakened it, then an attack finished it' : 'An air strike hit it');
    else if (mentions.length) causes.push(gone ? 'An attack destroyed it' : 'An attack hit it');
    if (s.alone) { causes.push(`It was alone ${where} with no friend beside it`); if (lostSteps > 0) lessons.push('alone'); }
    if (!s.inSupply) { causes.push('It was cut off from supply'); if (lostSteps > 0) lessons.push('cutoff'); }
    if (moved) causes.push(`It was pushed back from ${townName(world, s.hex)} to ${townName(world, u!.hex)}`);
    if (gone || moved) ghosts.push({ name: s.name, hex: s.hex, destroyed: gone });
    lines.push({
      kind: gone ? 'destroyed' : lostSteps ? 'hit' : 'pushed',
      title: gone ? `${s.name} destroyed` : lostSteps ? `${s.name} lost ${plural(lostSteps, 'step')}` : `${s.name} pushed back`,
      text: causes.length ? `${causes.join('. ')}.` : '', cost: share, hex: gone ? s.hex : u!.hex, tone: 'bad',
    });
  }
  // Your units hit by an enemy order that took no step (an air strike that disrupted them): half strength today.
  for (const e of game.effects) {
    if (e.kind !== 'disrupt' || e.owner !== them || !e.unitId || snap.disrupted?.includes(e.unitId)) continue;
    const u = game.units.find((x) => x.id === e.unitId && x.onMap && x.side === side);
    if (!u || lines.some((l) => l.hex && sameHex(l.hex, u.hex) && (l.kind === 'hit' || l.kind === 'destroyed'))) continue;
    const said = logs.find((t) => t.startsWith('Order: ') && t.includes(` on ${u.name}`));
    const order = said ? said.slice(7, said.indexOf(' on ')) : e.name || 'Air strike';
    lines.push({ kind: 'disrupted', title: `${order} on ${u.name}`, text: 'half strength today', cost: 0, hex: u.hex, tone: 'bad' });
  }
  // Enemy attacks on your units that failed: the unit kept its hex and its strength. They carry the points
  // the enemy lost doing it, in place of a general "they lost strength" line.
  const failed: SinceLine[] = [];
  const joined = new Set(game.log.slice(logFrom).filter((l) => l.tag === 'reserve' && l.side === them).map((l) => l.reserve?.unitId));
  for (const sU of snap.units) {
    const u = game.units.find((x) => x.id === sU.id && x.onMap && x.steps > 0);
    if (!u || u.steps < sU.steps || !sameHex(u.hex, sU.hex)) continue;
    if (joined.has(sU.id)) continue; // a reserve that joined: the line about the unit it backed up says so
    const place = placeAt(world, u.hex);
    // The log names the defender, or for a town just the town ("Sedan holds: ... thrown back").
    // Dice games log the roll; known-results games say "Known result" instead (both count).
    const hit = game.log.slice(logFrom).some((l) => l.side === them && /Roll: \d|Known result/.test(l.text) && !/^Probe/.test(l.text)
      && (l.text.includes(sU.name) || (!!place && l.text.startsWith(`${place.name} holds`))));
    if (!hit) continue;
    const ours = place && game.owners[hexKey(place.hex!)] === side;
    const counter = ours && (game.captured?.[hexKey(place!.hex!)] ?? -9) >= game.turn - 1;
    // Your hidden reserve joined this defence: its own line (the moment the reserve pays off).
    const res = game.log.slice(logFrom).find((l) => l.tag === 'reserve' && l.side === them && l.reserve?.defenderId === sU.id);
    const rName = res ? game.units.find((x) => x.id === res.reserve!.unitId)?.name : undefined;
    if (rName) failed.push({ kind: 'reserve', title: 'Your hidden reserve joined', text: `${rName} backed up ${sU.name}: the attack${place ? ` on ${place.name}` : ''} was beaten off`, cost: 0, hex: u.hex, tone: 'good' });
    else failed.push({ kind: 'held', title: `${counter ? 'Counterattack' : 'Attack'} on ${place?.name ?? u.name}`, text: 'beaten off', cost: 0, hex: u.hex, tone: 'good' });
  }
  if (failed.length) {
    const theirSteps = side === 'german' ? 'steps:a' : 'steps:g';
    failed[0].cost = forMe(side, d(theirSteps));
    accounted.add(theirSteps);
    lines.push(...failed);
  }
  // Places that changed hands.
  for (const p of world.scenario.places) {
    const k = hexKey(p.hex!);
    if (snap.owners[k] === game.owners[k]) continue;
    accounted.add(`place:${p.name}`); accounted.add(`early:${p.name}`);
    const cost = forMe(side, d(`place:${p.name}`) + d(`early:${p.name}`));
    const occupant = unitAt(game, p.hex!);
    const hadUnit = snap.units.find((s) => sameHex(s.hex, p.hex!));
    const lostIt = snap.owners[k] === side;
    const people = them === 'german' ? 'Germans' : enemyName === 'French' ? 'French' : 'Allies';
    let text = occupant && occupant.side === them ? `${occupant.name} walked in` : `The ${people} took it`;
    if (lostIt && hadUnit && !game.units.find((x) => x.id === hadUnit.id && x.onMap && sameHex(x.hex, p.hex!))) text += ` after ${hadUnit.name} ${game.units.find((x) => x.id === hadUnit.id)?.onMap ? 'was pushed out' : 'fell'}`;
    else if (lostIt && !hadUnit) { text += ': nobody of yours was in it'; lessons.push('emptyCity'); }
    lines.push({ kind: 'place', title: `${p.name} ${lostIt ? 'lost' : 'taken'}`, text: `${text}.`, cost, hex: p.hex!, tone: cost < 0 || lostIt ? 'bad' : 'good' });
  }
  // Goals met or missed, pockets, surrenders and anything else that moved the score.
  for (const k of new Set([...a.keys(), ...b.keys()])) {
    if (accounted.has(k) || !d(k)) continue;
    const label = (rowsAfter.find((r) => r[2] === k) ?? snap.rows.find((r) => r[2] === k))![0];
    const cost = forMe(side, d(k));
    if (k === (side === 'german' ? 'steps:a' : 'steps:g')) {
      lines.push({ kind: 'score', title: `${them === 'german' ? 'The Germans' : 'The Allies'} lost strength`, text: 'Their own attacks cost them steps.', cost, tone: 'good' });
      continue;
    }
    const enemyGoal = k.startsWith('bonus:') && (game.bonus?.[Number(k.slice(6))]?.side === them);
    lines.push({ kind: 'goal', title: enemyGoal ? `Enemy secret goal met: ${label.replace(/ \([^)]*\)$/, '')}` : label.replace(/ \([^)]*\)$/, ''), text: enemyGoal ? 'The enemy\'s hidden plan paid off for them.' : '', cost, tone: cost < 0 ? 'bad' : 'good' });
  }
  // What threatens you next turn: a unit alone, or an empty city of yours the enemy can walk into.
  const watch: SinceLine[] = [];
  const seen = visibleEnemies(world, game, side);
  // Guided battles: the coach says what to do next, so no warnings take a line from what happened.
  const guided = !!(world.scenario as { guided?: boolean }).guided;
  const ex = guided ? undefined : exposedUnits(world, game, side, seen)[0];
  if (ex) {
    const help = helpersFor(world, game, ex.unit.hex, side);
    watch.push({ kind: 'watch', title: 'Watch out', text: `${exposureText(world, ex)}${help.length ? ` ${help[0].name} can reach it this turn.` : ' Pull it back, or bring a friend beside it.'}`, cost: 0, hex: ex.unit.hex, tone: 'watch' });
  }
  for (const p of world.scenario.places) {
    if (guided || watch.length >= 2 || game.owners[hexKey(p.hex!)] !== side || unitAt(game, p.hex!)) continue;
    const t = threatsTo(world, game, p.hex!, side, seen);
    if (t.length) { watch.push({ kind: 'watch', title: 'Watch out', text: `${p.name} has nobody in it and ${plural(t.length, `${enemyName} unit`)} can walk in next turn (${fmtPts(-p.vp)} for you).`, cost: 0, hex: p.hex!, tone: 'watch' }); break; }
  }
  // Worst first; keep room for one warning about next turn.
  const bad = lines.sort((x, y) => x.cost - y.cost || (x.tone === 'bad' ? -1 : 1));
  const room = watch.length ? 2 : 3;
  const picked = [...bad.slice(0, room), ...watch].slice(0, 3);
  if (!picked.length && seenMoves.length) {
    const last = seenMoves[seenMoves.length - 1];
    picked.push({ kind: 'moves', title: `${plural(seenMoves.length, `${enemyName} move`)} seen`, text: 'Red arrows on the map show where they went. Nothing of yours was hit.', cost: 0, hex: last.to, tone: 'info' });
  }
  let pin = 0;
  picked.forEach((l) => { if (l.hex) l.n = ++pin; });
  const delta = total - snap.total;
  const fromTurn = game.turn - 1; // your last turn
  return {
    turn: game.turn, side, fromDate: fromTurn >= 1 ? dateOf(fromTurn) : '', toDate: dateOf(game.turn), total, delta, mine: forMe(side, delta),
    quiet: !lines.length && !seenMoves.length && !watch.length, seenMoves: seenMoves.length,
    lines: picked, ghosts, lesson: lessons.find((k) => lessonActive(k)), extra: bad.slice(room).map((l) => `${l.title}${l.cost ? ` (${fmtPts(l.cost)} for you)` : ''}`),
  };
}

// ---------- replay on the map ----------

export interface ReplayStep { hex: Hex; from?: Hex; title: string; caption: string; at: number; kind?: 'reserve' }

// Each seen enemy move and each event that touched your units, in the order they happened.
export function buildReplay(world: World, game: GameState, side: Side, logFrom: number, moves: { unitId: string; from: Hex; to: Hex; at?: number }[],
  seen: Set<string>, snap: SinceSnap | undefined): ReplayStep[] {
  const steps: ReplayStep[] = [];
  const mineNames = (snap?.units ?? []).map((u) => ({ name: u.name, hex: u.hex }));
  for (const m of moves) {
    const u = game.units.find((x) => x.id === m.unitId);
    if (!u || !seen.has(u.id)) continue;
    const p = placeAt(world, m.to);
    const took = p && snap && snap.owners[hexKey(p.hex!)] === side && game.owners[hexKey(p.hex!)] !== side;
    const next = liveUnits(game, side).filter((f) => distance(f.hex, m.to) === 1).map((f) => f.name);
    steps.push({
      hex: m.to, from: m.from, at: m.at ?? 1e9,
      title: took ? `${u.name} takes ${p!.name}` : `${u.name} moves ${atTown(world, m.to).replace(/^at /, 'to ')}`,
      caption: took ? `${p!.name} is back in enemy hands: ${fmtPts(-p!.vp)} for you.` : next.length ? `It is now next to ${next.slice(0, 2).join(' and ')}: it could attack ${next.length > 1 ? 'them' : 'it'} next turn.` : 'It moved where your units could see it.',
    });
  }
  game.log.slice(logFrom).forEach((l, i) => {
    if (l.side === side) return;
    // Your hidden reserve joining a defence is its own step: an arrow from where it waited to the hex it backed up.
    if (l.tag === 'reserve' && l.reserve) {
      const r = game.units.find((x) => x.id === l.reserve!.unitId), d = game.units.find((x) => x.id === l.reserve!.defenderId);
      if (r?.side === side) {
        steps.push({ kind: 'reserve', hex: [...l.reserve.at] as Hex, from: [...l.reserve.from] as Hex, at: i, title: 'Hidden reserve revealed', caption: `${r.name} joins the defence of ${d?.name ?? 'your unit'} ${atTown(world, l.reserve.at)}. The enemy did not know it was there.` });
        return;
      }
    }
    const who = mineNames.find((n) => l.text.includes(n.name));
    if (!who) return;
    const u = game.units.find((x) => x.name === who.name && x.side === side);
    const hex = u?.onMap ? u.hex : who.hex;
    const sentences = l.text.replace(/a good roll/, 'a good roll for them').replace(/a bad roll/, 'a bad roll for them').split(/(?<=\.)\s+/);
    steps.push({ hex, at: i, title: sentences[0], caption: sentences.slice(1).join(' ') });
  });
  return steps.sort((x, y) => x.at - y.at);
}
