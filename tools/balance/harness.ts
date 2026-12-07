// Balance analyst's game harness. Plays one AI-vs-AI game with instrumentation and returns a compact record.
// Bundled by tools/balance/run.mjs with esbuild; the bundler wraps resolveCombat, playInitiative and resolveCard
// (in memory only, src/ is untouched) so every roll, order and card choice is reported to globalThis.__BAL.
import mapJson from '../../src/data/france-1940-map.json';
import rulesJson from '../../src/data/rules.json';
import campaignJson from '../../src/data/france-1940.json';
import quickJson from '../../src/data/sedan-1940.json';
import { runAiTurn } from '../../src/engine/ai';
import { runAiTurn2, LAB } from '../../src/ai-lab/ai2';
import { endTurn, newGame, score } from '../../src/engine/game';
import { hexKey } from '../../src/engine/hex';
import { resolveCard } from '../../src/engine/plans';
import type { GameState, MapData, Rules, Scenario, Side, Unit } from '../../src/engine/types';
import { makeWorld, type World } from '../../src/engine/world';

export interface Config {
  name: string;
  scn: 'quick' | 'campaign';
  gAi?: 'old' | 'new';
  aAi?: 'old' | 'new';
  diff?: 'easy' | 'normal' | 'hard';
  n: number; // games per plan pairing
  seedBase?: number;
  plans?: { german?: string[]; allied?: string[] };
  disable?: string[]; // order ids taken out of the game
  cards?: Record<string, number>; // card id -> forced option
  noCards?: boolean; // turn every card off
  rules?: unknown[]; // patches: [path, value] pairs applied to a copy of rules.json
  scenario?: unknown[]; // patches applied to a copy of the scenario
  lab?: Record<string, unknown>; // lab AI knob overrides
  whatif?: Record<string, boolean | number>; // code-level rule switches (see EDITS in run.mjs)
}
export interface Job { cfg: Config; g: string; a: string; seed: number }

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
function patch(obj: any, patches: unknown[] | undefined): void {
  for (const p of patches ?? []) {
    const [path, value] = p as [string, unknown];
    const keys = path.split('.');
    let o = obj;
    for (const k of keys.slice(0, -1)) {
      // id lookups in arrays: initiatives[id=stuka]
      const m = /^(.*)\[(\w+)=(.+)\]$/.exec(k);
      if (m) { o = (m[1] ? o[m[1]] : o).find((x: any) => String(x[m[2]]) === m[3]); } else o = o[k];
      if (o === undefined) throw new Error(`bad patch path ${path}`);
    }
    const last = keys[keys.length - 1];
    const m = /^(.*)\[(\w+)=(.+)\]$/.exec(last);
    if (m) { const arr = m[1] ? o[m[1]] : o; const i = arr.findIndex((x: any) => String(x[m[2]]) === m[3]); arr[i] = value; } else o[last] = value;
  }
}

export function worldFor(cfg: Config): World {
  const rules = clone(rulesJson) as any;
  const scen = clone(cfg.scn === 'quick' ? quickJson : campaignJson) as any;
  patch(rules, cfg.rules);
  patch(scen, cfg.scenario);
  if (cfg.disable?.length) scen.disabledInitiatives = [...(scen.disabledInitiatives ?? []), ...cfg.disable];
  if (cfg.noCards) scen.cards = [];
  return makeWorld(rules as Rules, scen as Scenario, mapJson as unknown as MapData);
}

export function jobsFor(cfg: Config): Job[] {
  const w = worldFor(cfg);
  const out: Job[] = [];
  for (const g of w.scenario.plans!.german) {
    if (cfg.plans?.german && !cfg.plans.german.includes(g.id)) continue;
    for (const a of w.scenario.plans!.allied) {
      if (cfg.plans?.allied && !cfg.plans.allied.includes(a.id)) continue;
      for (let seed = 1; seed <= cfg.n; seed++) out.push({ cfg, g: g.id, a: a.id, seed });
    }
  }
  return out;
}

const SIDE = (s: Side) => (s === 'german' ? 0 : 1);
const STYLE: Record<string, number> = { hasty: 0, prepared: 1, probe: 2 };
const RES = ['AL', 'NE', 'DR', 'DL', 'DLR', 'DL2', 'DB'];
const TYPES = ['armor', 'motorized', 'infantry', 'fortress', 'airborne', 'hq'];
const WATCH = ['Sedan', 'Charleville', 'Stonne', 'Montcornet', 'Laon', 'Reims', 'Abbeville', 'Boulogne', 'Calais', 'Dunkirk', 'Brussels', 'Antwerp', 'Namur', 'Liege', 'Rotterdam', 'Amiens', 'Arras', 'Lille', 'Paris', 'Soissons', 'Compiegne'];
const LAB0 = { ...LAB };

export interface Rec {
  cfg: string; scn: string; g: string; a: string; seed: number;
  score: number; gp: number; ap: number; turn: number; armistice: boolean;
  first: Record<string, number>; // turn Germany first held each place
  early: string[];
  lost: [number, number]; pocketed: [number, number]; evac: number; surrendered: string[];
  objectives: [string, string, number, boolean][]; // side, label, due, met
  cards: [string, number, number][]; // id, option, turn
  // orders: [turn, side, idIndex, targetType(-1), hit(0/1/-1)]
  orders: [number, number, string, number, number][];
  // combats: turn, side(attacker), style, column, roll, result, defType, defSteps, defLost, attLost, destroyed, standFast, attArmourSteps, nAtt, posShift, negShift, defTypeArmourLostAtt
  combats: number[][];
  attrition: [number, number]; // steps lost outside combat and air (supply, surrender)
  air: [number, number]; // steps lost to air strikes by side hit
  pk: [number, number][]; // units that surrendered in pockets: side, type
}

export function play(job: Job): Rec {
  const { cfg } = job;
  Object.assign(LAB, LAB0, cfg.lab ?? {});
  (globalThis as any).__WHATIF = cfg.whatif ?? {};
  const w = worldFor(cfg);
  const s = newGame(w, job.seed * (cfg.seedBase ?? 101), undefined, { german: job.g, allied: job.a });
  const combats: number[][] = [];
  const orders: Rec['orders'] = [];
  const air: [number, number] = [0, 0];
  let combatLoss: [number, number] = [0, 0];
  (globalThis as any).__BAL = {
    combat(_w: World, st: GameState, attackers: Unit[], defender: Unit, before: { d: number; a: number[] }, out: any) {
      const defLost = before.d - defender.steps;
      const attLost = attackers.reduce((t, u, i) => t + (before.a[i] - u.steps), 0);
      const pos = out.preview.modifiers.filter((m: any) => m.shift > 0).reduce((t: number, m: any) => t + m.shift, 0);
      const neg = -out.preview.modifiers.filter((m: any) => m.shift < 0).reduce((t: number, m: any) => t + m.shift, 0);
      const attArm = attackers.filter((u) => w.rules.unitTypes[u.type].armour).reduce((t, u) => t + u.steps, 0);
      combats.push([st.turn, SIDE(attackers[0].side), STYLE[out.style] ?? 0, out.preview.column, out.roll, RES.indexOf(out.result), TYPES.indexOf(defender.type),
        before.d, defLost, attLost, defender.onMap ? 0 : 1, defender.defenceOrder === 'standFast' ? 1 : 0, attArm, attackers.length, pos, neg,
        out.preview.baseColumn, mods(out.preview.modifiers)]);
      combatLoss[SIDE(defender.side)] += defLost;
      combatLoss[SIDE(attackers[0].side)] += attLost;
    },
    order(_w: World, st: GameState, id: string, target: Unit | undefined, before: number | undefined, res: { ok: boolean }) {
      if (!res.ok) return;
      const hit = target && before !== undefined && target.side !== st.side ? before - target.steps : -1;
      if (hit > 0) air[SIDE(target!.side)] += hit;
      orders.push([st.turn, SIDE(st.side), id, target ? TYPES.indexOf(target.type) : -1, hit]);
    },
  };
  const first: Record<string, number> = {};
  const watch = w.scenario.places.filter((p) => WATCH.includes(p.name));
  let guard = 0;
  while (!s.gameOver && guard++ < 200) {
    if (s.pendingCard && cfg.cards && cfg.cards[s.pendingCard] !== undefined) resolveCard(w, s, cfg.cards[s.pendingCard]);
    const side = s.side, turn = s.turn;
    const ver = side === 'german' ? cfg.gAi ?? 'old' : cfg.aAi ?? 'old';
    if (ver === 'new') runAiTurn2(w, s, cfg.diff ?? 'normal'); else runAiTurn(w, s, cfg.diff ?? 'normal');
    for (const p of watch) if (first[p.name] === undefined && s.owners[hexKey(p.hex!)] === 'german' && p.owner !== 'german') first[p.name] = turn;
  }
  if (!s.gameOver) endTurn(w, s);
  const sc = score(w, s);
  const lostG = s.stepsLost.german, lostA = s.stepsLost.allied;
  return {
    cfg: cfg.name, scn: cfg.scn, g: job.g, a: job.a, seed: job.seed,
    score: sc.total, gp: sc.german, ap: sc.allied, turn: s.turn, armistice: !!s.armistice,
    first, early: [...(s.early ?? [])], lost: [lostG, lostA], pocketed: [s.pocketed?.german ?? 0, s.pocketed?.allied ?? 0],
    evac: s.evacuatedSteps ?? 0, surrendered: [...(s.surrendered ?? [])],
    objectives: (s.objectives ?? []).map((o) => [o.side, `${o.source.startsWith('plan:') ? 'plan' : o.source}: ${o.label}`, typeof o.atEndOfTurn === 'number' ? o.atEndOfTurn : 99, o.done === 'won']),
    cards: (s.cardChoices ?? []).map((c) => [c.id, c.option, c.turn]),
    orders, combats,
    attrition: [lostG - combatLoss[0] - air[0], lostA - combatLoss[1] - air[1]],
    air,
    pk: (s.pocketedIds ?? []).map((id) => { const u = s.units.find((x) => x.id === id)!; return [SIDE(u.side), TYPES.indexOf(u.type)] as [number, number]; }),
  };
}

// Modifier kinds folded into a bit mask, so the report can ask "how often did X appear".
const KIND_BITS: Record<string, number> = { terrain: 1, river: 2, supply: 4, air: 8, order: 16, plan: 32, arms: 64, reserve: 128, trait: 256, doctrine: 512, style: 1024, cap: 2048 };
function mods(ms: { kind: string; shift: number }[]): number {
  let b = 0;
  for (const m of ms) if (m.shift) b |= KIND_BITS[m.kind] ?? 0;
  return b;
}
