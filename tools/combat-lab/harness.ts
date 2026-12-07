// Combat lab: plays one AI-vs-AI game under an alternative combat mechanic and returns a compact record.
// Design prototype only. Bundled by tools/combat-lab/run.mjs, which edits combat.ts in memory (src/ is untouched)
// so the combat mode can be switched per game through globalThis.__CL:
//   mode 'dice'    today's game: odds column, shifts, one d6 roll after you commit (the baseline)
//   mode 'known'   no die: the result is fixed by the final odds (lower or upper half of the odds band)
//   mode 'fortune' dice rolled at the start of the turn into a tray; each attack spends the lowest die that wins
//   fog: true      the defender's reserve is hidden from the attacker's forecast until probed
import mapJson from '../../src/data/france-1940-map.json';
import rulesJson from '../../src/data/rules.json';
import campaignJson from '../../src/data/france-1940.json';
import quickJson from '../../src/data/sedan-1940.json';
import { runAiTurn } from '../../src/engine/ai';
import { endTurn, newGame, score } from '../../src/engine/game';
import { hexKey } from '../../src/engine/hex';
import type { CombatResult, GameState, MapData, Rules, Scenario, Side, Unit } from '../../src/engine/types';
import { makeWorld, type World } from '../../src/engine/world';

export interface Config {
  name: string;
  scn: 'quick' | 'campaign';
  mode: 'dice' | 'known' | 'fortune';
  fog?: boolean;
  diff?: 'easy' | 'normal' | 'hard';
  n: number; // games per plan pairing
  seedBase?: number;
  trayG?: number; // fortune: dice in the German tray each turn
  trayA?: number; // fortune: dice in the Allied tray each turn
  // Reserve rework: resCap (one reserve per HQ in supply, nearest the front), resOnlyIfGive (a reserve joins only an
  // attack that would otherwise succeed), softCap (attack bonuses past the third count half).
  flags?: { resCap?: boolean; resOnlyIfGive?: boolean; softCap?: boolean };
  rules?: unknown[]; // [path, value] patches applied to a copy of rules.json
  scenario?: unknown[];
}
export interface Job { cfg: Config; g: string; a: string; seed: number }

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
function patch(obj: any, patches: unknown[] | undefined): void {
  for (const p of patches ?? []) {
    const [path, value] = p as [string, unknown];
    const keys = path.split('.');
    let o = obj;
    for (const k of keys.slice(0, -1)) { o = o[k]; if (o === undefined) throw new Error(`bad patch path ${path}`); }
    o[keys[keys.length - 1]] = value;
  }
}

// The "known result" ladder: for each odds band, the result in its lower half and its upper half.
// It follows the middle of today's table (rolls 3 and 4) but never gets worse as strength grows.
export const KNOWN_LADDER: [CombatResult, CombatResult][] = [
  ['AL', 'AL'], // 1:3  repulsed
  ['AL', 'NE'], // 1:2  repulsed / stalled
  ['NE', 'DR'], // 1:1  stalled / pushed back
  ['DR', 'DR'], // 3:2  pushed back
  ['DR', 'DLR'], // 2:1 pushed back / pushed back with a loss
  ['DLR', 'DLR'], // 3:1
  ['DLR', 'DB'], // 4:1 / broken
  ['DB', 'DB'], // 5:1
  ['DB', 'DB'], // 6:1
];

export function worldFor(cfg: Config): World {
  const rules = clone(rulesJson) as any;
  const scen = clone(cfg.scn === 'quick' ? quickJson : campaignJson) as any;
  // Known results: rolls 1-3 give the band's lower result, 4-6 the upper one; the lab picks roll 3 or 4 by strength.
  if (cfg.mode === 'known') rules.combat.table = KNOWN_LADDER.map(([lo, hi]) => [lo, lo, lo, hi, hi, hi]);
  patch(rules, cfg.rules);
  patch(scen, cfg.scenario);
  return makeWorld(rules as Rules, scen as Scenario, mapJson as unknown as MapData);
}

export function jobsFor(cfg: Config): Job[] {
  const w = worldFor(cfg);
  const out: Job[] = [];
  for (const g of w.scenario.plans!.german) for (const a of w.scenario.plans!.allied)
    for (let seed = 1; seed <= cfg.n; seed++) out.push({ cfg, g: g.id, a: a.id, seed });
  return out;
}

const RES: CombatResult[] = ['AL', 'NE', 'DR', 'DL', 'DLR', 'DL2', 'DB'];
const outcome = (r: CombatResult, steps: number) => (r === 'AL' || r === 'NE') ? 0 : (r === 'DR' || r === 'DLR' || r === 'DB') ? 2 : steps <= (r === 'DL2' ? 2 : 1) ? 2 : 1;
const WATCH = ['Sedan', 'Charleville', 'Stonne', 'Montcornet', 'Laon', 'Reims', 'Abbeville', 'Boulogne', 'Calais', 'Dunkirk', 'Brussels', 'Antwerp', 'Arras', 'Amiens', 'Paris'];

export interface Rec {
  cfg: string; scn: string; g: string; a: string; seed: number;
  score: number; turn: number; armistice: boolean; band: number; // band: 2 G win, 1 draw, 0 A win
  first: Record<string, number>;
  lost: [number, number]; pocketed: [number, number];
  armourLost: number; // German armour/motorised corps gone (destroyed or surrendered)
  // combats: [turn, attackerSide 0/1, column, result index, forecast outcome 0/1/2 (fail/hurt/take, most likely as the
  // attacker saw it), actual outcome, hiddenReserve 0/1, steps lost by defender, steps lost by attackers, armour attackers]
  combats: number[][];
  quietTurns: number; // side-turns with no attack at all
}

export function play(job: Job): Rec {
  const { cfg } = job;
  const w = worldFor(cfg);
  (globalThis as any).__CL = { mode: cfg.mode, fog: !!cfg.fog, trayG: cfg.trayG ?? 5, trayA: cfg.trayA ?? 4, ...(cfg.flags ?? {}) };
  const s = newGame(w, job.seed * (cfg.seedBase ?? 101), undefined, { german: job.g, allied: job.a });
  const combats: number[][] = [];
  (globalThis as any).__CLHOOK = (st: GameState, attackers: Unit[], defender: Unit, seen: { faces: CombatResult[] }, before: { d: number; a: number[] }, out: any, hiddenReserve: boolean) => {
    const counts = [0, 0, 0];
    for (const f of seen.faces) counts[outcome(f, before.d)]++;
    const fc = counts.indexOf(Math.max(...counts));
    const defLost = before.d - (defender.onMap ? defender.steps : 0);
    const attLost = attackers.reduce((t, u, i) => t + (before.a[i] - (u.onMap ? u.steps : 0)), 0);
    const arm = attackers.filter((u) => w.rules.unitTypes[u.type].armour).length;
    combats.push([st.turn, attackers[0].side === 'german' ? 0 : 1, out.preview.column, RES.indexOf(out.result), fc, outcome(out.result, before.d), hiddenReserve ? 1 : 0, defLost, attLost, arm]);
  };
  const first: Record<string, number> = {};
  const watch = w.scenario.places.filter((p) => WATCH.includes(p.name));
  let guard = 0, quiet = 0;
  while (!s.gameOver && guard++ < 200) {
    const turn = s.turn, n0 = combats.length;
    runAiTurn(w, s, cfg.diff ?? 'normal');
    if (combats.length === n0) quiet++;
    for (const p of watch) if (first[p.name] === undefined && s.owners[hexKey(p.hex!)] === 'german' && p.owner !== 'german') first[p.name] = turn;
  }
  if (!s.gameOver) endTurn(w, s);
  const sc = score(w, s);
  const k = w.scenario.scoring as any;
  const band = sc.total >= k.germanVictoryAt ? 2 : sc.total <= k.alliedVictoryAt ? 0 : 1;
  const mech = (u: Unit) => u.side === 'german' && w.rules.unitTypes[u.type].exploits && !w.rules.unitTypes[u.type].hq;
  return {
    cfg: cfg.name, scn: cfg.scn, g: job.g, a: job.a, seed: job.seed,
    score: sc.total, turn: s.turn, armistice: !!s.armistice, band, first,
    lost: [s.stepsLost.german, s.stepsLost.allied], pocketed: [s.pocketed?.german ?? 0, s.pocketed?.allied ?? 0],
    armourLost: s.units.filter((u) => mech(u) && !u.onMap && (u.steps <= 0 || (s.pocketedIds ?? []).includes(u.id))).length,
    combats, quietTurns: quiet,
  };
}

export type { Side };
