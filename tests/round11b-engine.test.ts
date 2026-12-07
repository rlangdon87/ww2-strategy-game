// Round 11b engine: seeded per-side luck, steady luck, orders used, the attack forecast, data-driven card triggers,
// scenario start effects and the battle summary.
import { describe, expect, it } from 'vitest';
import rulesJson from '../src/data/rules.json';
import mapJson from '../src/data/france-1940-map.json';
import campaignJson from '../src/data/france-1940.json';
import quickJson from '../src/data/sedan-1940.json';
import { playOut, runAiTurn } from '../src/engine/ai';
import { forecastCombat, forecastFromPreview, outcomeOf, previewCombat, resolveCombat } from '../src/engine/combat';
import { battleSummary, cloneState, newGame, nextPhase, playInitiative } from '../src/engine/game';
import { type Hex, hexKey, neighbors } from '../src/engine/hex';
import { availableInitiatives, initiativeTargets } from '../src/engine/initiatives';
import { cardWhen, checkCards, placeHex } from '../src/engine/plans';
import { drawRandom } from '../src/engine/rng';
import type { CardDef, CombatResult, GameState, MapData, Rules, Scenario, Unit } from '../src/engine/types';
import { type World, makeWorld, riverBetween } from '../src/engine/world';

const mk = (scn: unknown): World => makeWorld(rulesJson as unknown as Rules, scn as Scenario, mapJson as unknown as MapData);
const W = mk(campaignJson);
const Q = mk(quickJson);
const U = (s: GameState, id: string): Unit => s.units.find((u) => u.id === id)!;

describe('round 11b: seeded luck', () => {
  it('newGame keeps its old call shapes; the new options argument sets steady luck (on by default for Easy)', () => {
    expect(newGame(W, 5).options?.steadyLuck).toBe(false);
    expect(newGame(W, 5, { side: 'allied', difficulty: 'easy' }).options?.steadyLuck).toBe(true);
    expect(newGame(W, 5, { side: 'allied', difficulty: 'normal' }).options?.steadyLuck).toBe(false);
    expect(newGame(W, 5, { side: 'allied', difficulty: 'easy' }, undefined, { steadyLuck: false }).options?.steadyLuck).toBe(false);
    expect(newGame(W, 5, undefined, { german: 'g1' }, { steadyLuck: true }).options?.steadyLuck).toBe(true);
    expect(newGame(W, 5).seed).toBe(5);
  });

  it('the same seed and the same actions give the same game', () => {
    const play = () => {
      const s = newGame(Q, 4242, { side: 'allied', difficulty: 'normal' }, { german: 'gq1', allied: 'aq1' });
      // The player's German turn: an air strike, then every attack at 3:2 or better, then the computer's reply.
      for (let turn = 0; turn < 3 && !s.gameOver; turn++) {
        if (s.side === 'allied') runAiTurn(Q, s, 'normal');
        const stuka = availableInitiatives(Q, s).find((o) => o.initiative.id === 'stuka' && o.canPlay);
        if (stuka) playInitiative(Q, s, 'stuka', initiativeTargets(Q, s, stuka.initiative)[0]);
        nextPhase(Q, s); nextPhase(Q, s);
        for (const d of s.units.filter((u) => u.side === 'allied' && u.onMap)) {
          const att = s.units.filter((a) => a.side === 'german' && a.onMap && !a.hasAttacked && Math.abs(a.hex[0] - d.hex[0]) + Math.abs(a.hex[1] - d.hex[1]) <= 2
            && neighbors(a.hex, Q.cols, Q.rows).some((n) => hexKey(n) === hexKey(d.hex)));
          if (att.length && previewCombat(Q, att, d, s).column >= 3 && d.onMap) resolveCombat(Q, s, att, d);
        }
        nextPhase(Q, s); nextPhase(Q, s);
        if (s.side === 'allied') runAiTurn(Q, s, 'normal');
      }
      return s;
    };
    const a = play(), b = play();
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(Object.keys(a.rngCount ?? {}).length).toBeGreaterThan(0);
  });

  it('computer against computer, the same seed plays out the same', () => {
    const run = () => { const s = newGame(Q, 99, undefined, { german: 'gq2', allied: 'aq2' }); playOut(Q, s); return s; };
    expect(JSON.stringify(run())).toBe(JSON.stringify(run()));
  });

  it("each side has its own stream: a side's n-th die doesn't depend on how often the other side rolled", () => {
    const a = newGame(W, 77), b = newGame(W, 77);
    for (let i = 0; i < 5; i++) drawRandom(b, 'allied', 'combat');
    drawRandom(b, 'german', 'order');
    const ga = [0, 1, 2].map(() => drawRandom(a, 'german', 'combat'));
    const gb = [0, 1, 2].map(() => drawRandom(b, 'german', 'combat'));
    expect(gb).toEqual(ga);
    expect(drawRandom(newGame(W, 78), 'german', 'combat')).not.toBe(ga[0]);
  });

  it('a game saved before round 11b (no seed) keeps its old single stream', () => {
    const s = newGame(W, 77);
    delete s.seed;
    const before = s.rngSeed;
    drawRandom(s, 'german', 'combat');
    expect(s.rngSeed).not.toBe(before);
    expect(s.rngCount).toBeUndefined();
  });
});

// German attackers against an Allied defender on open ground, every other unit far away, German combat phase.
function arena(): { s: GameState; d: Unit; att: Unit[] } {
  const s = newGame(W, 7, { side: 'allied', difficulty: 'easy' });
  s.phase = 'combat';
  for (let r = 40; r < W.rows - 5; r++) for (let c = 5; c < W.cols - 5; c++) {
    const h: Hex = [c, r];
    if (W.terrain[r][c] !== '.' || s.units.some((u) => u.onMap && Math.abs(u.hex[0] - c) + Math.abs(u.hex[1] - r) < 6)) continue;
    const around = neighbors(h, W.cols, W.rows).filter((n) => W.terrain[n[1]][n[0]] === '.' && !riverBetween(W, h, n));
    if (around.length < 3) continue;
    const d = U(s, 'a-2-xviii');
    d.hex = h; d.onMap = true; d.inSupply = true; d.defenceOrder = 'normal'; d.heldLastTurn = false;
    const att = ['g-xix', 'g-x'].map((id, i) => { const a = U(s, id); a.hex = around[i]; a.onMap = true; a.inSupply = true; return a; });
    for (const u of s.units) if (u !== d && !att.includes(u) && u.onMap && Math.abs(u.hex[0] - c) + Math.abs(u.hex[1] - r) < 4) u.onMap = false;
    return { s, d, att };
  }
  throw new Error('no arena');
}
const fails = (r: CombatResult) => r === 'AL' || r === 'NE';

describe('round 11b: steady luck', () => {
  // Steps on the defender until the attack has 4 or 5 good results in 6.
  function goodOdds() {
    for (let steps = 3; steps >= 1; steps--) {
      const x = arena();
      x.d.steps = steps;
      const p = previewCombat(W, x.att, x.d, x.s);
      const good = p.faces.filter((f) => !fails(f)).length;
      if (good >= 4 && good <= 5) return x;
    }
    throw new Error('no good-odds set-up');
  }

  it("a good-odds attack can't fail twice running for the same side", () => {
    let checked = 0;
    for (let seed = 1; seed < 200 && checked < 3; seed++) {
      const x = goodOdds();
      x.s.seed = seed;
      // Would this roll fail without steady luck?
      const off = cloneState(x.s);
      off.options = { steadyLuck: false };
      const offOut = resolveCombat(W, off, off.units.filter((u) => x.att.some((a) => a.id === u.id)), off.units.find((u) => u.id === x.d.id)!);
      if (!fails(offOut.result)) continue;
      // First failure: allowed. It sets the streak.
      const first = cloneState(x.s);
      first.options = { steadyLuck: true };
      const out1 = resolveCombat(W, first, first.units.filter((u) => x.att.some((a) => a.id === u.id)), first.units.find((u) => u.id === x.d.id)!);
      expect(fails(out1.result)).toBe(true);
      expect(first.luckStreak?.german).toBe(1);
      // After a failure: the same roll is turned into a good one.
      x.s.options = { steadyLuck: true };
      x.s.luckStreak = { german: 1 };
      const fc = forecastCombat(W, x.att, x.d, x.s);
      expect(fc.steady).toBe(true);
      expect(fails(fc.worst)).toBe(false);
      const out = resolveCombat(W, x.s, x.att, x.d);
      expect(fails(out.result)).toBe(false);
      expect(out.steadied).toBe(true);
      expect(out.text).toMatch(/Steady luck/);
      expect(x.s.luckStreak?.german).toBe(0);
      checked++;
    }
    expect(checked).toBe(3);
  });

  it('off (the default above Easy), a failed roll stays failed', () => {
    for (let seed = 1; seed < 200; seed++) {
      const x = arena();
      x.s.seed = seed;
      x.s.options = { steadyLuck: false };
      x.s.luckStreak = { german: 1 };
      const out = resolveCombat(W, x.s, x.att, x.d);
      if (fails(out.result)) { expect(out.steadied).toBeUndefined(); return; }
    }
    throw new Error('no failed roll found');
  });
});

describe('round 11b: orders used and the forecast', () => {
  it('counts every order played, by id', () => {
    const s = newGame(W, 3, undefined, { german: 'g1', allied: 'a1' });
    expect(s.ordersUsed ?? {}).toEqual({});
    expect(playInitiative(W, s, 'blitz').ok).toBe(true);
    expect(s.ordersUsed).toEqual({ blitz: 1 });
  });

  it('forecast: the likely and the worst result, from the faces', () => {
    const f = forecastFromPreview({ faces: ['AL', 'DR', 'DR', 'DL', 'DLR', 'DLR'], style: 'hasty' });
    expect(f).toMatchObject({ likely: 'DR', worst: 'AL', best: 'DLR', good: 5, fail: 1, steady: false, steadyApplies: false });
    const s = newGame(W, 3, { side: 'allied', difficulty: 'easy' });
    s.luckStreak = { german: 1 };
    const g = forecastFromPreview({ faces: ['AL', 'DR', 'DR', 'DL', 'DLR', 'DLR'], style: 'hasty' }, s, 'german');
    expect(g).toMatchObject({ worst: 'DR', steady: true, steadyApplies: true });
    expect(forecastFromPreview({ faces: ['AL', 'AL', 'NE', 'NE', 'DR', 'DL'], style: 'hasty' }, s, 'german').steady).toBe(false);
  });

  it('forecast: separates taking the hex from only hurting the defender (DL holds the hex) and failing', () => {
    const f = forecastFromPreview({ faces: ['NE', 'DL', 'DL', 'DL2', 'DR', 'DB'], style: 'hasty' });
    expect(f).toMatchObject({ take: 2, hurt: 3, fail: 1, likelyOutcome: 'hurt', worstOutcome: 'fail' });
    expect(outcomeOf('DL')).toBe('hurt');
    expect(outcomeOf('DL2')).toBe('hurt');
    expect(outcomeOf('DLR')).toBe('take');
    expect(outcomeOf('AL')).toBe('fail');
    // A loss that wipes the defender out does take the hex.
    expect(outcomeOf('DL', 1)).toBe('take');
    expect(outcomeOf('DL2', 2)).toBe('take');
    expect(outcomeOf('DL2', 3)).toBe('hurt');
    const one = forecastFromPreview({ faces: ['NE', 'DL', 'DL', 'DL2', 'DR', 'DB'], style: 'hasty' }, undefined, undefined, 1);
    expect(one).toMatchObject({ take: 5, hurt: 0, likelyOutcome: 'take' });
  });
});

describe('round 11b: data-driven card triggers', () => {
  const card = (id: string, window: [number, number], when: CardDef['when']): CardDef => ({
    id, side: 'german', title: id, date: '', window, situation: '', when,
    options: [{ label: 'A', blurb: '', effects: [] }, { label: 'B', blurb: '', effects: [] }],
  });
  const withCards = (cards: CardDef[]) => mk({ ...(campaignJson as object), cards });

  it('checks every condition: near, holds, unit on map, surrendered, turns', () => {
    const s = newGame(W, 1);
    const sedan = placeHex(W, 'Sedan')!;
    expect(cardWhen(W, s, {})).toBe(true);
    expect(cardWhen(W, s, { alliedHolds: ['Paris', 'Sedan'] })).toBe(true);
    expect(cardWhen(W, s, { germanHolds: ['Sedan'] })).toBe(false);
    expect(cardWhen(W, s, { germanNear: { places: ['Sedan'], radius: 1 } })).toBe(false);
    const pz = U(s, 'g-xix');
    pz.hex = neighbors(sedan, W.cols, W.rows).find((h) => !s.units.some((u) => u.onMap && hexKey(u.hex) === hexKey(h)) && W.terrain[h[1]][h[0]] !== 'S')!;
    expect(cardWhen(W, s, { germanNear: { places: ['Sedan'], radius: 1 } })).toBe(true);
    expect(cardWhen(W, s, { germanNear: { places: ['Sedan'], radius: 1, armour: true } })).toBe(true);
    expect(cardWhen(W, s, { unitOnMap: 'g-xix' })).toBe(true);
    expect(cardWhen(W, s, { unitOnMap: ['g-xix', 'no-such-unit'] })).toBe(false);
    expect(cardWhen(W, s, { notSurrendered: 'nl' })).toBe(true);
    s.surrendered = ['nl'];
    expect(cardWhen(W, s, { notSurrendered: 'nl' })).toBe(false);
    expect(cardWhen(W, s, { surrendered: 'nl' })).toBe(true);
    expect(cardWhen(W, s, { turnFrom: 2 })).toBe(false);
    expect(cardWhen(W, s, { turnTo: 1 })).toBe(true);
  });

  it('a card with a when and no coded trigger fires from checkCards; the earliest deadline goes first', () => {
    const w = withCards([card('late', [1, 9], { alliedHolds: ['Paris'] }), card('soon', [1, 2], { alliedHolds: ['Paris'] }), card('never', [1, 9], { germanHolds: ['Paris'] })]);
    const s = newGame(w, 1);
    s.pendingCard = undefined; s.cardsSeen = [];
    checkCards(w, s);
    expect(s.pendingCard).toBe('soon');
    s.pendingCard = undefined;
    checkCards(w, s);
    expect(s.pendingCard).toBe('late');
    s.pendingCard = undefined;
    checkCards(w, s);
    expect(s.pendingCard).toBeUndefined();
  });
});

describe('round 11b: wider-war bridge', () => {
  it('scenario start effects are applied once, after the plans', () => {
    const w = mk({ ...(campaignJson as object), startEffects: [{ kind: 'placeVp', place: 'Paris', delta: 3 }, { kind: 'surrenderNow', nation: 'nl' }] });
    const s = newGame(w, 1, undefined, { german: 'g1', allied: 'a1' });
    expect(s.mods?.filter((m) => m.kind === 'placeVp' && m.id === 'Paris').map((m) => m.amount)).toEqual([3]);
    expect(s.forceSurrender).toEqual(['nl']);
    expect(newGame(W, 1).mods?.some((m) => m.kind === 'placeVp' && m.id === 'Paris')).toBeFalsy();
  });

  it('battleSummary gathers how the battle went in one object, as copies', () => {
    const s = newGame(W, 1);
    s.stepsLost = { german: 4, allied: 9 };
    s.pocketed = { german: 1, allied: 2 };
    s.pocketedIds = ['a-x', 'a-y', 'g-z'];
    s.evacuatedSteps = 6;
    s.surrendered = ['nl'];
    s.owners[hexKey(placeHex(W, 'Sedan')!)] = 'german';
    const b = battleSummary(W, s);
    expect(b).toMatchObject({ turn: 1, gameOver: false, stepsLost: { german: 4, allied: 9 }, pocketed: { german: 1, allied: 2 },
      pocketedIds: ['a-x', 'a-y', 'g-z'], evacuatedSteps: 6, surrendered: ['nl'], armistice: false, control: s.control });
    expect(b.owners.Sedan).toBe('german');
    expect(b.owners.Paris).toBe('allied');
    b.stepsLost.german = 99; b.surrendered.push('be');
    expect(s.stepsLost.german).toBe(4);
    expect(s.surrendered).toEqual(['nl']);
    const fresh = battleSummary(W, newGame(W, 1));
    expect(fresh).toMatchObject({ pocketed: { german: 0, allied: 0 }, pocketedIds: [], evacuatedSteps: 0, surrendered: [], armistice: false });
  });
});
