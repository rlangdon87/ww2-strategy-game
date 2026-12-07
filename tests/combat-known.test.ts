// Known results, hidden reserves (newGame options.combat 'known'): the engine rules, the forecast for the planner,
// air recon, per-mode win marks, and a computer game in the mode. Dice games are covered by every other test.
import { describe, expect, it } from 'vitest';
import rulesJson from '../src/data/rules.json';
import mapJson from '../src/data/france-1940-map.json';
import campaignJson from '../src/data/france-1940.json';
import quickJson from '../src/data/sedan-1940.json';
import { type Hex, neighbors } from '../src/engine/hex';
import { HIDDEN_RESERVE, eligibleAttackers, knownForecast, previewCombat, resolveCombat, standFastResult } from '../src/engine/combat';
import { advanceAfterCombat, attack, newGame, pursueAfterCombat, pursuitHexes, scoringFor } from '../src/engine/game';
import { availableInitiatives, playInitiative } from '../src/engine/initiatives';
import { playOut } from '../src/engine/ai';
import { knownReserveFor, reserveBlock, reserveCap, reserveCount, reserveList, reserveReady, reserveReadyTurn, setReserve } from '../src/engine/reserves';
import type { GameOptions, GameState, MapData, Rules, Scenario, Unit } from '../src/engine/types';
import { makeWorld, riverBetween } from '../src/engine/world';

const W = makeWorld(rulesJson as unknown as Rules, campaignJson as unknown as Scenario, mapJson as unknown as MapData);
const U = (s: GameState, id: string): Unit => s.units.find((u) => u.id === id)!;
const KNOWN: GameOptions = { combat: 'known' };
const table = (rulesJson as unknown as Rules).combat.known!.table;

function arena(s: GameState): { centre: Hex; around: Hex[] } {
  for (let r = 40; r < W.rows - 5; r++) for (let c = 5; c < W.cols - 5; c++) {
    const h: Hex = [c, r];
    if (W.terrain[r][c] !== '.' || s.units.some((u) => u.onMap && Math.abs(u.hex[0] - c) + Math.abs(u.hex[1] - r) < 8)) continue;
    const around = neighbors(h, W.cols, W.rows).filter((n) => W.terrain[n[1]][n[0]] === '.' && !riverBetween(W, h, n));
    if (around.length >= 6) return { centre: h, around };
  }
  throw new Error('no arena');
}

// German attackers against an Allied defender in open ground, German combat phase of turn 1.
function fight(defId: string, attIds: string[], options: GameOptions | null = KNOWN) {
  const s = newGame(W, 7, undefined, undefined, options ?? undefined);
  s.phase = 'combat';
  const { centre, around } = arena(s);
  const d = U(s, defId);
  d.hex = centre; d.onMap = true; d.inSupply = true;
  const att = attIds.map((id, i) => { const a = U(s, id); a.hex = around[i]; a.onMap = true; a.inSupply = true; return a; });
  for (const u of s.units) if (u !== d && !att.includes(u) && u.onMap && Math.abs(u.hex[0] - centre[0]) + Math.abs(u.hex[1] - centre[1]) < 5) u.onMap = false;
  return { s, d, att, centre, around };
}
// An Allied reserve beside the defender, set `ago` turns before now (Allied delay: ready from 2 turns on).
function allyReserve(s: GameState, id: string, hex: Hex, ago = 2): Unit {
  const r = U(s, id);
  r.hex = hex; r.onMap = true; r.inSupply = true; r.reserveSet = s.turn - ago;
  return r;
}
const bonus = (s: GameState, n: number) => { for (let i = 0; i < n; i++) s.mods = [...(s.mods ?? []), { kind: 'columnShift', side: 'german', amount: 1, label: `Test ${i}`, from: 1, to: 9 } as never]; };

describe('known results: one result, no die', () => {
  it('dice stay the default: no known info and the table row as faces', () => {
    const { s, d, att } = fight('a-2-xviii', ['g-xix'], null);
    expect(s.options?.combat).toBeUndefined();
    const p = previewCombat(W, att, d, s);
    expect(p.known).toBeUndefined();
    expect(p.faces).toEqual(W.rules.combat.table[p.column].map((r) => (p.standFast ? standFastResult(r) : r)));
  });

  it('every face is the band-half result, and the attack gives exactly that with no die drawn', () => {
    const { s, d, att } = fight('a-2-xviii', ['g-xix', 'g-x']);
    const p = previewCombat(W, att, d, s);
    expect(p.known).toBeDefined();
    expect(new Set(p.faces).size).toBe(1);
    expect(p.known!.result).toBe(table[p.column][p.known!.half]);
    const ratio = p.attack / p.defense, c = W.rules.combat.columns[p.baseColumn], c1 = W.rules.combat.columns[p.baseColumn + 1];
    expect(p.known!.half).toBe((ratio - c.minRatio) / (c1.minRatio - c.minRatio) < 0.5 ? 0 : 1);
    const draws = JSON.stringify(s.rngCount ?? {});
    const out = resolveCombat(W, s, att, d);
    expect(out.known).toBe(true);
    expect(out.roll).toBe(0);
    expect(out.result).toBe(p.faces[0]);
    expect(JSON.stringify(s.rngCount ?? {})).toBe(draws);
    expect(out.text).toMatch(/Known result: no dice/);
  });

  it('bonuses past three count half (dice: capped at four)', () => {
    const k = fight('a-2-xviii', ['g-xix', 'g-x']); // combined arms +1
    bonus(k.s, 3);
    const pk = previewCombat(W, k.att, k.d, k.s);
    expect(pk.modifiers.find((m) => /count half/.test(m.text))!.shift).toBe(-1); // 4 -> 3 + floor(1/2) = 3
    const d = fight('a-2-xviii', ['g-xix', 'g-x'], null);
    bonus(d.s, 3);
    expect(previewCombat(W, d.att, d.d, d.s).modifiers.some((m) => m.kind === 'cap')).toBe(false);
  });

  it('surplus strength past Broken becomes a hex of pursuit', () => {
    const { s, d, att, centre } = fight('a-2-xviii', ['g-xix', 'g-xli', 'g-x']);
    d.steps = 1;
    bonus(s, 6);
    const p = previewCombat(W, att, d, s);
    expect(p.known!.result).toBe('DB');
    expect(p.known!.pursuit).toBe(1);
    const out = attack(W, s, att.map((a) => a.id), d.id)!;
    expect(out.pursuit).toBe(1);
    expect(out.hexVacated).toEqual(centre);
    expect(s.pursuit).toMatchObject({ left: 1, side: 'german' });
    expect(advanceAfterCombat(W, s, att[0].id, centre)).toBe(true);
    const to = pursuitHexes(W, s, att[0].id);
    expect(to.length).toBeGreaterThan(0);
    expect(pursuitHexes(W, s, att[1].id)).toEqual([]);
    expect(pursueAfterCombat(W, s, att[0].id, to[0])).toBe(true);
    expect(att[0].hex).toEqual(to[0]);
    expect(s.pursuit).toBeUndefined();
  });
});

describe('known results: hidden reserves', () => {
  it('one reserve per HQ in supply, never touching the enemy; a reserve holds still and cannot attack', () => {
    const s = newGame(W, 7, undefined, undefined, KNOWN);
    const cap = reserveCap(W, s, 'german');
    expect(cap).toBe(s.units.filter((u) => u.side === 'german' && u.onMap && u.type === 'hq' && u.inSupply).length);
    const free = s.units.filter((u) => u.side === 'german' && u.onMap && !reserveBlock(W, s, u));
    for (let i = 0; i < cap; i++) expect(setReserve(W, s, free[i].id, true)).toBe(true);
    expect(reserveCount(s, 'german')).toBe(cap);
    expect(reserveBlock(W, s, free[cap])).toMatch(/One reserve per headquarters/);
    expect(free[0].movesLeft).toBe(0);
    expect(setReserve(W, s, free[0].id, false)).toBe(true);
    expect(reserveCount(s, 'german')).toBe(cap - 1);
    // Dice games: no reserves to set.
    const dice = newGame(W, 7);
    expect(reserveBlock(W, dice, dice.units.find((u) => u.side === 'german' && u.onMap)!)).toMatch(/known results/);
    // A reserve is not an attacker.
    const { s: s2, d, att } = fight('a-2-xviii', ['g-xix', 'g-x']);
    att[1].reserveSet = 1;
    expect(eligibleAttackers(W, s2, d).map((u) => u.id)).toEqual([att[0].id]);
  });

  it('Allied reserves wait a turn and reach 1; German ones are ready at once and reach 2', () => {
    const { s, d, around } = fight('a-2-xviii', ['g-xix']);
    const r = allyReserve(s, 'a-1dlm', around[4], 1); // set on the Allied turn just before this German turn
    expect(reserveReady(W, s, r)).toBe(false);
    expect(knownReserveFor(W, s, d)).toBeUndefined();
    r.reserveSet = s.turn - 2;
    expect(reserveReady(W, s, r)).toBe(true);
    expect(knownReserveFor(W, s, d)?.id).toBe(r.id);
    expect(reserveReadyTurn(W, { ...r, reserveSet: 3 })).toBe(5);
    expect(reserveReadyTurn(W, { ...U(s, 'g-xix'), reserveSet: 3 })).toBe(3);
    expect(W.rules.combat.known!.reserveReach).toEqual({ german: 2, allied: 1 });
  });

  it('is hidden from the attacker: a "?" with a range, and the forecast says whether it could flip the result', () => {
    const { s, d, att, around } = fight('a-2-xviii', ['g-xix', 'g-x']);
    bonus(s, 1);
    const r = allyReserve(s, 'a-1dlm', around[4]);
    const truth = previewCombat(W, att, d, s);
    expect(truth.modifiers.some((m) => m.kind === 'reserve')).toBe(true);
    const seen = previewCombat(W, att, d, s, { viewer: 'german' });
    expect(seen.modifiers.some((m) => m.kind === 'reserve')).toBe(false);
    expect(seen.hidden).toContain(HIDDEN_RESERVE);
    expect(seen.known!.reserve).toBe('maybe');
    const f = knownForecast(W, att, d, s)!;
    expect(f.reserve.status).toBe('maybe');
    expect(f.reserve.candidates).toContain(r.id);
    expect(f.reserve.shift).toEqual([1, 2]);
    expect(f.reserve.ifJoins).toBeDefined();
    expect(f.reserve.flips).toBe(f.reserve.ifJoins!.outcome !== f.outcome);
    expect(['AL', 'NE', 'DR', 'DL', 'DLR', 'DL2', 'DB'].indexOf(f.range.worst)).toBeLessThanOrEqual(['AL', 'NE', 'DR', 'DL', 'DLR', 'DL2', 'DB'].indexOf(f.result));
    expect(f.word).toBeTruthy();
    expect(f.chunks.length).toBeLessThanOrEqual(3);
    expect(knownForecast(W, att, d, newGame(W, 7))).toBeUndefined();
  });

  it('joins only an attack that would otherwise succeed', () => {
    const { s, d, att, around } = fight('a-2-xviii', ['g-x']); // 2 vs 6 or so: fails anyway
    const r = allyReserve(s, 'a-1dlm', around[4]);
    const p = previewCombat(W, att, d, s);
    expect(['AL', 'NE']).toContain(p.known!.result);
    expect(p.modifiers.some((m) => m.kind === 'reserve')).toBe(false);
    expect(p.known!.reserveHeld).toBe(r.name);
    const out = attack(W, s, att.map((a) => a.id), d.id)!;
    expect(out.reserve!.joined).toBe(false);
    expect(r.reserveSet).toBeDefined(); // still hidden, still waiting
  });

  it('takes the first loss, is revealed in the log and is used up', () => {
    const { s, d, att, around } = fight('a-2-xviii', ['g-xix', 'g-xli', 'g-x']);
    bonus(s, 2);
    const r = allyReserve(s, 'a-1dlm', around[4]);
    const p = previewCombat(W, att, d, s);
    expect(['DL', 'DLR', 'DL2', 'DB']).toContain(p.known!.result);
    const lossD = { DL: 1, DLR: 1, DL2: 2, DB: 2 }[p.known!.result as 'DL']!;
    const before = { d: d.steps, r: r.steps };
    const out = attack(W, s, att.map((a) => a.id), d.id)!;
    expect(out.reserve).toMatchObject({ hadRisk: true, joined: true, hidden: true, unitId: r.id });
    expect(before.r - r.steps).toBe(1);
    expect(before.d - (d.onMap ? d.steps : 0)).toBeGreaterThanOrEqual(lossD - 1);
    expect(r.reserveSet).toBeUndefined();
    const entry = s.log.find((l) => l.tag === 'reserve')!;
    expect(entry.reserve).toMatchObject({ unitId: r.id, defenderId: d.id, hidden: true });
    expect(entry.text).toMatch(/Hidden reserve revealed/);
  });

  it('German air recon finds it (known mode only), and then it shows on the bar', () => {
    const { s, d, att, around, centre } = fight('a-2-xviii', ['g-xix', 'g-x']);
    bonus(s, 1);
    const r = allyReserve(s, 'a-1dlm', around[4]);
    expect(availableInitiatives(W, newGame(W, 7)).some((x) => x.initiative.id === 'recon')).toBe(false);
    s.phase = 'command';
    s.commandPoints.german = 5;
    const res = playInitiative(W, s, 'recon', centre);
    expect(res.ok).toBe(true);
    expect(res.text).toMatch(/found waiting in reserve/);
    expect(r.reserveSpotted).toBe(true);
    s.phase = 'combat';
    const f = knownForecast(W, att, d, s)!;
    expect(f.reserve.status).toBe('seen');
    expect(f.reserve.unitId).toBe(r.id);
    expect(f.preview.modifiers.some((m) => m.kind === 'reserve')).toBe(true);
    const list = reserveList(W, s, 'german');
    expect(list.count.allied).toBe(1);
    expect(list.enemySpotted.map((e) => e.unitId)).toEqual([r.id]);
    expect(list.enemyPossible).toEqual([]);
  });
});

describe('known results: marks and the computer', () => {
  it('scoring.known overrides the win marks only in known games', () => {
    const q = makeWorld(rulesJson as unknown as Rules, quickJson as unknown as Scenario, mapJson as unknown as MapData);
    const sc = q.scenario.scoring;
    expect(scoringFor(q, newGame(q, 1))).toMatchObject({ germanVictoryAt: sc.germanVictoryAt, alliedVictoryAt: sc.alliedVictoryAt });
    expect(sc.known).toBeDefined();
    expect(scoringFor(q, newGame(q, 1, undefined, undefined, KNOWN))).toEqual({ germanVictoryAt: sc.germanVictoryAt, germanDecisiveAt: sc.germanDecisiveAt, alliedVictoryAt: sc.alliedVictoryAt, alliedDecisiveAt: sc.alliedDecisiveAt, ...sc.known });
  });

  it('plays a quick battle to the end with reserves hidden and revealed', () => {
    const q = makeWorld(rulesJson as unknown as Rules, quickJson as unknown as Scenario, mapJson as unknown as MapData);
    // A hidden reserve joins a fight in about a third of computer-vs-computer quick battles, so play until one has
    // (four games were too few: whether one of them saw a reserve came down to the computer's other choices).
    let joined = 0;
    for (let seed = 1; seed <= 12 && !joined; seed++) {
      const s = newGame(q, seed * 101, undefined, undefined, KNOWN);
      playOut(q, s);
      expect(s.gameOver).toBe(true);
      expect(s.log.some((l) => /Roll: /.test(l.text))).toBe(false);
      joined += s.log.filter((l) => l.tag === 'reserve').length;
    }
    expect(joined).toBeGreaterThan(0);
  }, 120000);
});
