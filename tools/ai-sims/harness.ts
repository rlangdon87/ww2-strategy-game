// AI lane measuring kit: plays one computer-vs-computer game and records the numbers the round 11 AI review asks for.
// Bundled and run on every core by tools/ai-sims/run.mjs; src/ is only read (aiObservers and combatObservers are
// sims-only hooks with no effect on play).
import mapJson from '../../src/data/france-1940-map.json';
import rulesJson from '../../src/data/rules.json';
import campaignJson from '../../src/data/france-1940.json';
import quickJson from '../../src/data/sedan-1940.json';
import { AI_TUNING, type AiAttackEvent, type Difficulty, aiObservers, isExposed, playerLevel, runAiTurn } from '../../src/engine/ai';
import { PUSH_KNOBS, type Push, STAFF_LEVEL, defaultOps, runStaffTurn } from '../../src/engine/ai-staff';
import { combatObservers } from '../../src/engine/combat';
import { COMMANDER_STYLES } from '../../src/engine/commanders';
import { newGame, nextPhase, score, scoringFor } from '../../src/engine/game';
import { distance, hexKey } from '../../src/engine/hex';
import { reachableHexes, unitMaxMoves } from '../../src/engine/movement';
import { isKnown, knownRules, reserveBlock, reservesOf, setReserve } from '../../src/engine/reserves';
import type { CombatMode, GameState, MapData, Rules, Scenario, Side, Unit } from '../../src/engine/types';
import { type World, liveUnits, makeWorld, placeAt } from '../../src/engine/world';

// allied 'static': a person holding a still line (the reviewer's recon test). The Allied side never moves or
// attacks; at the end of each turn it hides one reserve per headquarters right behind the line, half the time
// covering the most front units, half the time on a random unit behind the line.
export interface Job { scn: 'quick' | 'campaign'; combat: CombatMode; diff: Difficulty; diffG?: Difficulty; diffA?: Difficulty; g: string; a: string; cmdG?: string; cmdA?: string; allied?: 'ai' | 'static'; seed: number; label: string; tune?: string; knobs?: string; pushG?: Push; pushA?: Push; targetG?: string; pushKnobs?: string; cpG?: string; cpA?: string; playerG?: string; playerA?: string }

type PerSide<T> = Record<Side, T>;
export interface Rec {
  label: string; scn: string; seed: number; g: string; a: string;
  score: number; result: 'G' | 'D' | 'A';
  hqReachT1: boolean; // after the first Allied turn, an Allied HQ sits where a German combat unit can reach it next move
  hqLost: number[]; // turns on which an Allied HQ was destroyed
  gHqLost: number[]; // turns on which a German HQ was lost (destroyed or cut off)
  hqReachTurns: number; alliedTurns: number; // Allied turns that ended with an HQ in German reach, of all Allied turns
  recon: PerSide<{ flown: number; found: number }>;
  attacks: PerSide<number>; mainAttacks: PerSide<number>; soaks: PerSide<number>; probes: PerSide<number>;
  stepsLost: PerSide<number>;
  // Allied attacks on German tanks that were cut off, alone or disrupted; Allied turns that began with one in sight
  // and in reach of an Allied combat unit (chances), and how many of those turns saw such an attack (taken).
  exposedHits: number; exposedChances: number; exposedTaken: number;
  pursuit: PerSide<{ offered: number; taken: number }>;
  reserves: PerSide<{ joined: number; joinedMain: number; joinedSoak: number }>; // joined against this side's attacks
  frontDist: PerSide<number>; // average distance of combat units to the nearest enemy at the end of their turns
  coast?: number; calais?: number; dunkirk?: number; boulogne?: number; abbeville?: number;
  taken: Record<string, number>; // first turn Germany holds each Allied place at the end of its turn
  sig: PerSide<number | undefined>;
  pocketed: PerSide<number>;
  sedan: Record<number, boolean>; // quick battle: Germany holds Sedan at the end of the Allied turn of that number
  sedanLost: boolean; // ...and lost it again at least once after taking it
}

const world = (scn: Job['scn']) => makeWorld(rulesJson as unknown as Rules, (scn === 'quick' ? quickJson : campaignJson) as unknown as Scenario, mapJson as unknown as MapData);

const blankSide = <T>(f: () => T): PerSide<T> => ({ german: f(), allied: f() });

const DEFAULT_TUNING = { ...AI_TUNING };
const DEFAULT_STYLES = JSON.parse(JSON.stringify(COMMANDER_STYLES));
const resetStyles = () => { for (const k of Object.keys(COMMANDER_STYLES)) Object.assign((COMMANDER_STYLES as Record<string, object>)[k], DEFAULT_STYLES[k]); };
const DEFAULT_PUSH = JSON.parse(JSON.stringify(PUSH_KNOBS));
// Each game starts from the push levels as written (a worker plays games from several configs in turn).
const resetPush = () => { for (const k of Object.keys(PUSH_KNOBS) as Push[]) { for (const f of Object.keys(PUSH_KNOBS[k])) delete (PUSH_KNOBS[k] as Record<string, number>)[f]; Object.assign(PUSH_KNOBS[k], DEFAULT_PUSH[k]); } };
// tune: "knob:value;knob:value" overrides AI_TUNING for this game (numbers, true/false).
export function play(job: Job): Rec {
  Object.assign(AI_TUNING, DEFAULT_TUNING);
  for (const kv of (job.tune ?? '').split(';').filter(Boolean)) {
    const [k, v] = kv.split(':');
    (AI_TUNING as Record<string, unknown>)[k] = v === 'true' ? true : v === 'false' ? false : Number(v);
  }
  // pushKnobs: "push.knob:value;..." overrides what a push level changes (commander play A/B tests).
  resetPush();
  for (const kv of (job.pushKnobs ?? '').split(';').filter(Boolean)) {
    const [path, v] = kv.split(':');
    const [push, knob] = path.split('.');
    (PUSH_KNOBS as unknown as Record<string, Record<string, number>>)[push][knob] = Number(v);
  }
  // knobs: "style.knob:value;..." overrides a commander style's knobs for this game (A/B tests of commanders).
  resetStyles();
  for (const kv of (job.knobs ?? '').split(';').filter(Boolean)) {
    const [path, v] = kv.split(':');
    const [style, knob] = path.split('.');
    const k = (COMMANDER_STYLES as Record<string, Record<string, number>>)[style];
    if (k === COMMANDER_STYLES.methodical || k === COMMANDER_STYLES.rigid || k) (COMMANDER_STYLES as Record<string, Record<string, number>>)[style] = { ...k, [knob]: Number(v) };
  }
  try { return play1(job); } finally { Object.assign(AI_TUNING, DEFAULT_TUNING); resetStyles(); resetPush(); }
}

function play1(job: Job): Rec {
  const w = world(job.scn);
  const commanders: Partial<Record<Side, string>> = {};
  if (job.cmdG) commanders.german = job.cmdG;
  if (job.cmdA) commanders.allied = job.cmdA;
  const s = newGame(w, job.seed * 7919 + 13, undefined, { german: job.g, allied: job.a }, { combat: job.combat, ...(job.cmdG || job.cmdA ? { commanders } : {}) });
  const rec: Rec = {
    label: job.label, scn: job.scn, seed: job.seed, g: job.g, a: job.a, score: 0, result: 'D', hqReachT1: false, hqLost: [], gHqLost: [], hqReachTurns: 0, alliedTurns: 0,
    recon: blankSide(() => ({ flown: 0, found: 0 })), attacks: blankSide(() => 0), mainAttacks: blankSide(() => 0), soaks: blankSide(() => 0), probes: blankSide(() => 0),
    stepsLost: blankSide(() => 0), exposedHits: 0, exposedChances: 0, exposedTaken: 0,
    pursuit: blankSide(() => ({ offered: 0, taken: 0 })), reserves: blankSide(() => ({ joined: 0, joinedMain: 0, joinedSoak: 0 })),
    frontDist: blankSide(() => 0), sig: { german: undefined, allied: undefined }, pocketed: blankSide(() => 0), taken: {}, sedan: {}, sedanLost: false,
  };
  let lastPurpose: AiAttackEvent['purpose'] | undefined;
  const onAi = (e: AiAttackEvent) => {
    lastPurpose = e.purpose;
    rec.attacks[e.side]++;
    if (e.purpose === 'main' || e.purpose === 'focus') rec.mainAttacks[e.side]++;
    if (e.purpose === 'soak') rec.soaks[e.side]++;
    if (e.purpose === 'probe') rec.probes[e.side]++;
    if (e.side === 'allied' && e.exposedTank) rec.exposedHits++;
  };
  const onCombat = (o: Parameters<typeof combatObservers[number]>[0]) => {
    if (o.state !== s) return;
    const side = o.attackers[0].side;
    if (w.rules.unitTypes[o.defender.type].hq && o.defender.side === 'allied' && !o.defender.onMap) rec.hqLost.push(s.turn);
    if (o.state.pursuit && o.state.pursuit.side === side && o.state.pursuit.turn === s.turn) rec.pursuit[side].offered++;
    if (o.outcome.reserve?.joined) {
      rec.reserves[side].joined++;
      if (lastPurpose === 'main' || lastPurpose === 'focus') rec.reserves[side].joinedMain++;
      if (lastPurpose === 'soak') rec.reserves[side].joinedSoak++;
    }
    lastPurpose = undefined;
  };
  aiObservers.push(onAi);
  combatObservers.push(onCombat);
  try {
    const coast = ['Abbeville', 'Boulogne', 'Calais', 'Dunkirk'];
    const front: PerSide<number[]> = { german: [], allied: [] };
    let alliedTurns = 0, guard = 0;
    const gHqGone = new Set(s.units.filter((u) => u.side === 'german' && w.rules.unitTypes[u.type].hq && (!u.onMap || u.steps <= 0)).map((u) => u.id));
    while (!s.gameOver && guard++ < 200) {
      const side = s.side, turn = s.turn;
      const chance = side === 'allied' && exposedChance(w, s);
      const hits = rec.exposedHits;
      if (side === 'allied' && job.allied === 'static') playStatic(w, s, job.seed);
      else {
        const diff = (side === 'german' ? job.diffG : job.diffA) ?? job.diff;
        // Commander play: the side's default operations run by the staff, at the push asked for (and the German main
        // operation's target, if one is given).
        const push = side === 'german' ? job.pushG : job.pushA;
        if (push || (side === 'german' && job.targetG)) {
          const ops = defaultOps(w, s, side).map((o) => ({ ...o, push: push ?? o.push, ...(o.main && side === 'german' && job.targetG ? { target: job.targetG } : {}) }));
          // cpG/cpA: the staff's extra command points per turn (default none, as the player gets).
          const cp = side === 'german' ? job.cpG : job.cpA;
          STAFF_LEVEL.bonusCp = cp === undefined ? 0 : Number(cp);
          try { runStaffTurn(w, s, side, ops); } finally { STAFF_LEVEL.bonusCp = 0; }
        } else {
          // cpG/cpA: the computer's extra command points per turn, in place of the level's (Hard gives the Germans 1).
          const cp = side === 'german' ? job.cpG : job.cpA;
          // playerG/playerA: that side's computer plays as it does against a person (ai.ts playerLevel).
          const vsPlayer = (side === 'german' ? job.playerG : job.playerA) ? playerLevel(diff, side) : undefined;
          const level = { ...vsPlayer, ...(cp === undefined ? {} : { bonusCp: Number(cp) }) };
          runAiTurn(w, s, diff, Object.keys(level).length ? level : undefined);
        }
      }
      if (chance) { rec.exposedChances++; if (rec.exposedHits > hits) rec.exposedTaken++; }
      const sedan = w.scenario.places.find((p) => p.name === 'Sedan');
      if (side === 'allied' && sedan && job.scn === 'quick') {
        const held = s.owners[hexKey(sedan.hex!)] === 'german';
        rec.sedan[turn] = held;
        if (!held && rec.taken.Sedan !== undefined) rec.sedanLost = true;
      }
      if (side === 'allied' && !s.gameOver) {
        const r = hqInReach(w, s);
        if (++alliedTurns === 1) rec.hqReachT1 = r;
        rec.alliedTurns++;
        if (r) rec.hqReachTurns++;
      }
      front[side].push(frontDistance(w, s, side));
      for (const u of s.units) if (u.side === 'german' && w.rules.unitTypes[u.type].hq && (!u.onMap || u.steps <= 0) && !gHqGone.has(u.id)) { gHqGone.add(u.id); rec.gHqLost.push(turn); }
      if (side === 'german') {
        for (const p of w.scenario.places) if (p.owner === 'allied' && rec.taken[p.name] === undefined && s.owners[hexKey(p.hex!)] === 'german') rec.taken[p.name] = turn;
        for (const name of coast) {
          const p = w.scenario.places.find((x) => x.name === name);
          if (!p || s.owners[hexKey(p.hex!)] !== 'german') continue;
          if (rec.coast === undefined) rec.coast = turn;
          const k = name.toLowerCase() as 'calais';
          if (rec[k] === undefined) rec[k] = turn;
        }
      }
    }
    const sc = score(w, s).total;
    const m = scoringFor(w, s);
    rec.score = sc;
    rec.result = sc >= m.germanVictoryAt ? 'G' : sc <= m.alliedVictoryAt ? 'A' : 'D';
    rec.stepsLost = { ...s.stepsLost };
    rec.pocketed = { german: s.pocketed?.german ?? 0, allied: s.pocketed?.allied ?? 0 };
    for (const side of ['german', 'allied'] as Side[]) {
      const f = front[side];
      rec.frontDist[side] = f.length ? f.reduce((a, b) => a + b, 0) / f.length : 0;
      rec.sig[side] = s.signatures?.find((x) => x.side === side)?.turn;
    }
    for (const l of s.log) {
      if (!l.side) continue;
      if (/found waiting in reserve/.test(l.text)) { rec.recon[l.side].flown++; rec.recon[l.side].found++; }
      else if (/no hidden reserve within/.test(l.text)) rec.recon[l.side].flown++;
      if (/ pursues into /.test(l.text)) rec.pursuit[l.side].taken++;
    }
  } finally {
    aiObservers.splice(aiObservers.indexOf(onAi), 1);
    combatObservers.splice(combatObservers.indexOf(onCombat), 1);
  }
  return rec;
}

const combatUnit = (w: World, u: Unit) => { const t = w.rules.unitTypes[u.type]; return !t.hq && t.attackPerStep > 0 && t.movement > 0; };

// After the Allied turn: could a German combat unit end its next move beside an Allied headquarters?
function hqInReach(w: World, s: GameState): boolean {
  const hqs = liveUnits(s, 'allied').filter((u) => w.rules.unitTypes[u.type].hq);
  if (!hqs.length) return false;
  const c: GameState = JSON.parse(JSON.stringify(s));
  c.side = 'german'; c.phase = 'move';
  for (const u of liveUnits(c, 'german')) {
    if (!combatUnit(w, u)) continue;
    u.movesLeft = unitMaxMoves(w, u, c);
    if (hqs.some((h) => distance(h.hex, u.hex) === 1)) return true;
    for (const { hex } of reachableHexes(w, c, u).values()) if (hqs.some((h) => distance(h.hex, hex) === 1)) return true;
  }
  return false;
}

// As an Allied turn begins: is an exposed German tank unit in sight with an Allied combat unit within 3 hexes?
function exposedChance(w: World, s: GameState): boolean {
  const allies = liveUnits(s, 'allied').filter((u) => combatUnit(w, u));
  return liveUnits(s, 'german').some((e) => {
    const t = w.rules.unitTypes[e.type];
    return t.exploits && t.attackPerStep > 0 && (!e.inSupply || isExposed(w, s, e)) && allies.some((a) => distance(a.hex, e.hex) <= 3);
  });
}

function frontDistance(w: World, s: GameState, side: Side): number {
  const enemies = liveUnits(s, side === 'german' ? 'allied' : 'german');
  const mine = liveUnits(s, side).filter((u) => combatUnit(w, u));
  if (!mine.length || !enemies.length) return 0;
  return mine.reduce((t, u) => t + Math.min(...enemies.map((e) => distance(e.hex, u.hex))), 0) / mine.length;
}

// A person holding a still line: no moves, no attacks, no orders; hides reserves like a careful human.
function playStatic(w: World, s: GameState, seed: number): void {
  let r = (seed * 2654435761 + s.turn * 97) >>> 0;
  const rand = () => { r = (Math.imul(r ^ (r >>> 15), 2246822507) + 0x9e3779b9) >>> 0; return (r % 10000) / 10000; };
  while (s.side === 'allied' && !s.gameOver && s.phase !== 'exploit') nextPhase(w, s);
  if (isKnown(s) && s.side === 'allied' && !s.gameOver) {
    const enemies = liveUnits(s, 'german');
    const reach = knownRules(w).reserveReach.allied;
    for (const u of reservesOf(s, 'allied')) if (enemies.some((e) => distance(e.hex, u.hex) <= 1)) setReserve(w, s, u.id, false);
    for (let k = 0; k < 4; k++) {
      const front = liveUnits(s, 'allied').filter((u) => !w.rules.unitTypes[u.type].hq && enemies.some((e) => distance(e.hex, u.hex) <= 2));
      const ok = liveUnits(s, 'allied').filter((u) => !reserveBlock(w, s, u) && front.some((f) => f.id !== u.id && distance(f.hex, u.hex) <= reach));
      if (!ok.length) break;
      const pick = rand() < 0.5
        ? ok.map((u) => ({ u, v: front.filter((f) => distance(f.hex, u.hex) <= reach).length + (placeAt(w, u.hex) ? 0.5 : 0) + rand() })).sort((a, b) => b.v - a.v)[0].u
        : ok[Math.floor(rand() * ok.length)];
      if (!setReserve(w, s, pick.id, true)) break;
    }
  }
  while (s.side === 'allied' && !s.gameOver) nextPhase(w, s);
}
