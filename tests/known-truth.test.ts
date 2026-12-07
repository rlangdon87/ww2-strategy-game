// Round 11 reviewer fixes for known results: the planner must say exactly what happens when no reserve joins
// (shaken routs, blocked retreats, small defenders), air orders have no luck, released reserves get their moves back,
// air recon is flagged as a reveal, pursuit only goes onwards, and a repeated what-if counts once.
import { describe, expect, it } from 'vitest';
import rulesJson from '../src/data/rules.json';
import mapJson from '../src/data/france-1940-map.json';
import campaignJson from '../src/data/france-1940.json';
import { type Hex, distance, neighbors } from '../src/engine/hex';
import { WIPED_OUT_WORD, knownForecast } from '../src/engine/combat';
import { advanceAfterCombat, attack, endPursuit, newGame, nextPhase, pursueAfterCombat, pursuitHexes } from '../src/engine/game';
import { unitMaxMoves } from '../src/engine/movement';
import { playInitiative } from '../src/engine/initiatives';
import { setReserve } from '../src/engine/reserves';
import { knownChance } from '../src/engine/rng';
import type { GameOptions, GameState, MapData, Rules, Scenario, Unit } from '../src/engine/types';
import { makeWorld, riverBetween } from '../src/engine/world';

const W = makeWorld(rulesJson as unknown as Rules, campaignJson as unknown as Scenario, mapJson as unknown as MapData);
const U = (s: GameState, id: string): Unit => s.units.find((u) => u.id === id)!;
const KNOWN: GameOptions = { combat: 'known' };

function arena(s: GameState): { centre: Hex; around: Hex[] } {
  for (let r = 40; r < W.rows - 5; r++) for (let c = 5; c < W.cols - 5; c++) {
    const h: Hex = [c, r];
    if (W.terrain[r][c] !== '.' || s.units.some((u) => u.onMap && Math.abs(u.hex[0] - c) + Math.abs(u.hex[1] - r) < 8)) continue;
    const around = neighbors(h, W.cols, W.rows).filter((n) => W.terrain[n[1]][n[0]] === '.' && !riverBetween(W, h, n));
    if (around.length >= 6) return { centre: h, around };
  }
  throw new Error('no arena');
}

function fight(defId: string, attIds: string[], seed = 7) {
  const s = newGame(W, seed, undefined, undefined, KNOWN);
  s.phase = 'combat';
  const { centre, around } = arena(s);
  const d = U(s, defId);
  d.hex = centre; d.onMap = true; d.inSupply = true;
  const att = attIds.map((id, i) => { const a = U(s, id); a.hex = around[i]; a.onMap = true; a.inSupply = true; return a; });
  for (const u of s.units) if (u !== d && !att.includes(u) && u.onMap && Math.abs(u.hex[0] - centre[0]) + Math.abs(u.hex[1] - centre[1]) < 5) u.onMap = false;
  return { s, d, att, centre, around };
}
const bonus = (s: GameState, n: number) => { for (let i = 0; i < Math.abs(n); i++) s.mods = [...(s.mods ?? []), { kind: 'columnShift', side: 'german', amount: n > 0 ? 1 : -1, label: `Test ${i}`, from: 1, to: 9 } as never]; };

describe('known results: the planner tells the whole truth', () => {
  it('matches the real step loss across odds, shaken defenders, small defenders and blocked retreats', () => {
    let checked = 0, wiped = 0, routs = 0;
    for (const shift of [0, 1, 2, 3, 4, 5, 6, 8])
      for (const shaken of [false, true])
        for (const steps of [1, 2, 3])
          for (const blocked of [false, true]) {
            const { s, d, att, centre } = fight('a-be1', ['g-xvi', 'g-x', 'g-ix'].slice(0, 1 + (shift % 3)));
            bonus(s, shift);
            d.steps = Math.min(steps, d.steps);
            if (shaken) s.effects.push({ kind: 'shaken', owner: 'german', name: 'Test panic', unitId: d.id });
            if (blocked) {
              // Fill every free hex around the defender with German units (no retreat), off the attack list.
              const spare = s.units.filter((u) => u.side === 'german' && !att.includes(u)).slice(0, 6);
              let i = 0;
              for (const h of neighbors(centre, W.cols, W.rows)) if (!s.units.some((u) => u.onMap && u.hex[0] === h[0] && u.hex[1] === h[1])) { const u = spare[i++]; u.hex = h; u.onMap = true; u.hasAttacked = true; }
            }
            const kf = knownForecast(W, att, d, s)!;
            const before = d.steps;
            const out = attack(W, s, att.map((a) => a.id), d.id)!;
            expect(out).toBeTruthy();
            if (out.reserve?.joined) continue;
            const lost = before - (d.onMap ? d.steps : 0);
            expect(out.result).toBe(kf.result);
            expect(lost, `shift ${shift} shaken ${shaken} steps ${steps} blocked ${blocked}: ${kf.word}`).toBe(kf.loss);
            expect(!d.onMap).toBe(kf.wipedOut);
            if (kf.wipedOut) { wiped++; expect(kf.word).toBe(WIPED_OUT_WORD); expect(kf.outcome).toBe('take'); }
            if (shaken && kf.loss > 0 && /rout/.test(out.text)) routs++;
            checked++;
          }
    expect(checked).toBeGreaterThan(60);
    expect(wiped).toBeGreaterThan(5);
    expect(routs).toBeGreaterThan(0);
  });

  it('the reported case: a shaken 2-step defender pushed back with a loss is wiped out, and the planner says so', () => {
    for (let shift = -4; shift < 12; shift++) {
      const { s, d, att } = fight('a-be1', ['g-x']); att[0].steps = 1;
      bonus(s, shift);
      d.steps = 2;
      s.effects.push({ kind: 'shaken', owner: 'german', name: 'Stuka', unitId: d.id });
      const kf = knownForecast(W, att, d, s)!;
      if (kf.result !== 'DLR') continue;
      expect(kf.loss).toBe(2);
      expect(kf.word).toBe(WIPED_OUT_WORD);
      attack(W, s, att.map((a) => a.id), d.id);
      expect(d.onMap).toBe(false);
      return;
    }
    throw new Error('no shift gave Pushed back with a loss');
  });
});

describe('known results: no luck in air orders', () => {
  it('a chance adds up and hits each time the running total reaches 1, from a half', () => {
    const s = newGame(W, 1, undefined, undefined, KNOWN);
    const hits = Array.from({ length: 6 }, () => knownChance(s, 'german', 't', 0.34));
    expect(hits).toEqual([false, true, false, false, true, false]);
    expect(Array.from({ length: 4 }, () => knownChance(s, 'allied', 't', 0.5))).toEqual([true, false, true, false]);
  });

  it('Stuka losses follow the running total, the same in every seed', () => {
    const pattern = (seed: number) => {
      const out: boolean[] = [];
      for (let i = 0; i < 6; i++) {
        const s = newGame(W, seed, undefined, undefined, KNOWN);
        s.knownAcc = { 'german:airLoss': 0.5 + 0.34 * i - Math.floor(0.5 + 0.34 * i + 1e-9) };
        s.commandPoints.german = 9;
        const enemy = s.units.find((u) => u.side === 'allied' && u.onMap && u.steps >= 2 && s.units.some((g) => g.side === 'german' && g.onMap && distance(g.hex, u.hex) <= 3))!;
        const before = enemy.steps;
        const r = playInitiative(W, s, 'stuka', enemy.hex, { scripted: true });
        expect(r.ok).toBe(true);
        out.push(enemy.steps < before);
      }
      return out;
    };
    expect(pattern(3)).toEqual(pattern(11));
    expect(pattern(3).filter(Boolean).length).toBe(2);
  });
});

describe('known results: reserves and recon', () => {
  it('a reserve released the same turn gets its moves back', () => {
    const s = newGame(W, 5, undefined, undefined, KNOWN);
    s.phase = 'move';
    const u = s.units.find((x) => x.side === 'german' && x.onMap && !setReserveBlocked(s, x))!;
    u.movesLeft = 4;
    const moves = u.movesLeft;
    expect(setReserve(W, s, u.id, true)).toBe(true);
    expect(u.movesLeft).toBe(0);
    expect(setReserve(W, s, u.id, false)).toBe(true);
    expect(u.movesLeft).toBe(moves);
  });

  it('a reserve set in the Orders phase and released in the Move phase gets a full move', () => {
    const s = newGame(W, 5, undefined, undefined, KNOWN);
    expect(s.phase).toBe('command');
    const u = s.units.find((x) => x.side === s.side && x.onMap && W.rules.unitTypes[x.type].movement > 0 && !setReserveBlocked(s, x))!;
    expect(setReserve(W, s, u.id, true)).toBe(true);
    nextPhase(W, s);
    expect(s.phase).toBe('move');
    expect(u.movesLeft).toBe(0);
    expect(setReserve(W, s, u.id, false)).toBe(true);
    expect(u.movesLeft).toBe(unitMaxMoves(W, u, s));
    expect(u.movesLeft).toBeGreaterThan(0);
  });

  it('air recon is flagged as a reveal, so the screens can block Undo', () => {
    const s = newGame(W, 5, undefined, undefined, KNOWN);
    const hex = s.units.find((u) => u.side === 'allied' && u.onMap && s.units.some((g) => g.side === 'german' && g.onMap && distance(g.hex, u.hex) <= 2))!.hex;
    const r = playInitiative(W, s, 'recon', hex, { scripted: true });
    expect(r.ok).toBe(true);
    expect(r.revealed).toBe(true);
  });
});

describe('known results: pursuit goes onwards only, in the attack phase', () => {
  it('never offers the hex it came from or the two beside it', () => {
    for (let shift = 6; shift < 14; shift++) {
      const { s, d, att, centre } = fight('a-be1', ['g-xvi', 'g-xv']);
      bonus(s, shift);
      const from = [...att[0].hex] as Hex;
      const out = attack(W, s, att.map((a) => a.id), d.id)!;
      if (!out.pursuit || !out.hexVacated) continue;
      expect(advanceAfterCombat(W, s, att[0].id, centre)).toBe(true);
      const hexes = pursuitHexes(W, s, att[0].id);
      expect(hexes.length).toBeGreaterThan(0);
      for (const h of hexes) expect(distance(h, from)).toBe(2);
      s.phase = 'exploit';
      expect(pursuitHexes(W, s, att[0].id)).toEqual([]);
      s.phase = 'combat';
      expect(pursueAfterCombat(W, s, att[0].id, hexes[0])).toBe(true);
      endPursuit(s);
      expect(pursuitHexes(W, s, att[0].id)).toEqual([]);
      expect(s.pursuit).toBeUndefined();
      return;
    }
    throw new Error('no Broken result with pursuit');
  });
});

describe('what-ifs', () => {
  it('a repeated what-if counts once', () => {
    const id = W.scenario.whatIfs![0].id;
    const s = newGame(W, 5, undefined, undefined, { whatIfs: [id, id, id] });
    expect(s.options?.whatIfs).toEqual([id]);
  });
});

function setReserveBlocked(s: GameState, u: Unit): boolean {
  const t = structuredClone(s);
  return !setReserve(W, t, u.id, true);
}

describe('known results: the Schwerpunkt counts in full', () => {
  it('is never halved by the soft cap on bonuses', () => {
    const { s, d, att } = fight('a-be1', ['g-x']);
    bonus(s, 5);
    s.effects.push({ kind: 'focus', owner: 'german', name: 'Schwerpunkt', hex: [...d.hex] as Hex });
    const p = knownForecast(W, att, d, s)!.preview;
    const pos = p.modifiers.filter((m) => m.shift > 0).reduce((t, m) => t + m.shift, 0);
    const cap = p.modifiers.find((m) => m.kind === 'cap' && m.shift < 0);
    const focusShift = p.modifiers.find((m) => /Schwerpunkt/.test(m.text) && m.shift > 0)!.shift;
    const soft = W.rules.combat.known!.softCapFrom;
    // Kept: the soft-capped rest plus the whole focus shift.
    expect(pos + (cap?.shift ?? 0)).toBe(soft + Math.floor((pos - focusShift - soft) / 2) + focusShift);
  });
});

describe('Belgium surrenders when cut off', () => {
  it('gives up 3 turns after Germany takes a Channel port it still holds, never before turn 6', async () => {
    const { endTurn } = await import('../src/engine/game');
    const s = newGame(W, 3, undefined, undefined, KNOWN);
    const ab = W.scenario.places.find((p) => p.name === 'Abbeville')!;
    const key = `${ab.hex![0]},${ab.hex![1]}`;
    s.owners[key] = 'german';
    (s.captured ??= {})[key] = 3;
    s.turn = 5;
    endTurn(W, s);
    expect(s.surrendered?.includes('be') ?? false).toBe(false); // turn 5-6 boundary: too early or not 3 turns yet
    while (s.turn < 7) endTurn(W, s);
    s.owners[key] = 'german';
    endTurn(W, s);
    expect(s.surrendered).toContain('be');
  });
});

describe('Army Group C waits', () => {
  it('the Saar front (1st Army) may not move or attack before turn 12 in the campaign', () => {
    const s = newGame(W, 3, undefined, undefined, KNOWN);
    const mod = (s.mods ?? []).find((m) => m.kind === 'freeze' && (m as { filter?: { ids?: string[] } }).filter?.ids?.includes('g-1a'));
    expect(mod).toBeTruthy();
    expect((mod as { to: number }).to).toBe(11);
  });
  it('no German unit next to Metz may attack before turn 12 (round 13 historian)', async () => {
    const { cannotAttack: attackBlocked } = await import('../src/engine/plans');
    const s = newGame(W, 3, undefined, undefined, KNOWN);
    const mz = W.scenario.places.find((p) => p.name === 'Metz')!.hex!;
    const u = s.units.find((x) => x.side === 'german' && x.onMap && W.rules.unitTypes[x.type].movement > 0)!;
    u.hex = [mz[0] - 1, mz[1]];
    expect(attackBlocked(W, s, u)).toBeTruthy();
    s.turn = 12;
    expect(attackBlocked(W, s, u)).toBeFalsy();
  });
});

describe('losing a headquarters is announced with its cost (round 13 staff officer)', () => {
  it('says once that the side loses a command point a turn', async () => {
    const { endTurn, commandIncome } = await import('../src/engine/game');
    const s = newGame(W, 3, undefined, undefined, KNOWN);
    const hq = s.units.find((u) => u.side === 'german' && u.onMap && W.rules.unitTypes[u.type].hq)!;
    const before = commandIncome(W, s, 'german').points;
    hq.steps = 0; hq.onMap = false;
    endTurn(W, s);
    const lines = s.log.filter((l) => l.tag === 'hq');
    expect(lines).toHaveLength(1);
    expect(lines[0].text).toContain(hq.name);
    expect(lines[0].text).toContain('1 fewer command point');
    expect(commandIncome(W, s, 'german').points).toBe(Math.max(1, before - 1));
    endTurn(W, s);
    expect(s.log.filter((l) => l.tag === 'hq')).toHaveLength(1);
  });
});
