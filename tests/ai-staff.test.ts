// Commander play: the staff runs operations with the computer's own brain (src/engine/ai-staff.ts).
import { describe, expect, it } from 'vitest';
import rulesJson from '../src/data/rules.json';
import mapJson from '../src/data/france-1940-map.json';
import quickJson from '../src/data/sedan-1940.json';
import campaignJson from '../src/data/france-1940.json';
import { runAiTurn } from '../src/engine/ai';
import { type Operation, STAFF_LEVEL, defaultOps, runStaffTurn, staffNotes } from '../src/engine/ai-staff';
import { newGame } from '../src/engine/game';
import { distance, hexKey } from '../src/engine/hex';
import { reserveType } from '../src/engine/reserves';
import type { GameState, MapData, Rules, Scenario, Unit } from '../src/engine/types';
import { liveUnits, makeWorld } from '../src/engine/world';

const world = makeWorld(rulesJson as unknown as Rules, quickJson as unknown as Scenario, mapJson as unknown as MapData);
const game = (seed: number) => newGame(world, seed, undefined, undefined, { combat: 'known' });
const reims = world.scenario.places.find((p) => p.name === 'Reims')!;

describe('commander play: the staff', () => {
  it("plays the computer's own games when it runs the default operations", () => {
    for (const seed of [1, 2]) {
      const a = game(seed), b = game(seed);
      for (let k = 0; k < 6 && !a.gameOver; k++) {
        runAiTurn(world, a, 'hard', STAFF_LEVEL);
        runStaffTurn(world, b, b.side, defaultOps(world, b, b.side));
      }
      expect(b.log.map((l) => l.text)).toEqual(a.log.map((l) => l.text));
      expect(b.units.map((u) => [u.id, u.hex, u.steps])).toEqual(a.units.map((u) => [u.id, u.hex, u.steps]));
    }
  }, 60000);

  it('drives the main operation for the place the commander picks', () => {
    // The same four games with the staff left to pick its own aim and sent to Reims. The computer alone never takes
    // Reims in the quick battle; sent there, the staff's units get much closer and take it in some games (2 in 8
    // against the Hard Allies of round 13, 5 in 8 against Normal).
    const run = (target?: string) => {
      let took = 0, closest = 0;
      for (const seed of [1, 2, 3, 4]) {
        const s = newGame(world, seed * 7919 + 13, undefined, { german: 'gq2', allied: 'aq1' }, { combat: 'known' });
        let got = false, best = 99;
        while (!s.gameOver) {
          if (s.side === 'german') {
            const ops: Operation[] = defaultOps(world, s, 'german').map((o) => (o.main && target ? { ...o, target } : o));
            runStaffTurn(world, s, 'german', ops);
            got ||= s.owners[hexKey(reims.hex!)] === 'german';
            best = Math.min(best, ...liveUnits(s, 'german').map((u) => distance(u.hex, reims.hex!)));
          } else runAiTurn(world, s, 'normal');
        }
        if (got) took++;
        closest += best / 4;
      }
      return { took, closest };
    };
    const own = run(), sent = run('Reims');
    expect(own.took).toBe(0);
    expect(sent.took).toBeGreaterThanOrEqual(1);
    expect(sent.closest).toBeLessThanOrEqual(own.closest - 2);
  }, 120000);

  it('says on every operation where it stands, and why one stopped', () => {
    const s = game(3);
    const ops: Operation[] = [
      { id: 'drive', side: 'german', job: 'breakthrough', target: 'Reims', unitIds: defaultOps(world, s, 'german')[0].unitIds, push: 'allout', main: true },
      { id: 'later', side: 'german', job: 'take', target: 'Laon', unitIds: [], push: 'steady', when: { kind: 'turn', turn: 4 } },
      { id: 'line', side: 'german', job: 'hold', target: 'auto', unitIds: defaultOps(world, s, 'german')[1].unitIds, push: 'careful' },
    ];
    for (let k = 0; k < 4 && !s.gameOver; k++) {
      if (s.side === 'german') runStaffTurn(world, s, 'german', ops);
      else runAiTurn(world, s, 'hard');
    }
    const notes = staffNotes(world, s, 'german', ops);
    expect(notes.map((n) => n.opId)).toEqual(['drive', 'later', 'line']);
    expect(notes[1].kind).toBe('waiting');
    expect(notes[2].kind).toBe('holding');
    for (const n of notes) expect(n.text.length).toBeGreaterThan(5);
    expect(['reached', 'onWay', 'noSupply', 'river', 'heldUp', 'worn']).toContain(notes[0].kind);
  }, 60000);

  it('pauses once for a crisis, puts the game back, then plays the same turn on with the answer', () => {
    // Campaign, a German drive on Paris with the two leading panzer units and one more held back as the commander's
    // reserve. Hidden reserves spring rarely in real games, so the Allies get one behind every second-line unit
    // (2-3 hexes from the Germans): early on an attack meets one, and a held-back panzer unit can reach it.
    const camp = makeWorld(rulesJson as unknown as Rules, campaignJson as unknown as Scenario, mapJson as unknown as MapData);
    const near = (s: GameState, u: { hex: [number, number] }, side: 'german' | 'allied') => Math.min(...liveUnits(s, side).map((e) => distance(e.hex, u.hex)));
    let paused: ReturnType<typeof runStaffTurn> | undefined;
    for (let seed = 1; seed <= 4 && !paused; seed++) {
      const s = newGame(camp, seed * 7919 + 13, undefined, undefined, { combat: 'known' });
      for (let k = 0; k < 10 && !s.gameOver && !paused; k++) {
        if (s.side !== 'german') { runAiTurn(camp, s, 'hard'); continue; }
        for (const u of liveUnits(s, 'allied')) {
          const d = near(s, u, 'german');
          if (d >= 2 && d <= 3 && reserveType(camp, u)) Object.assign(u, { reserveSet: s.turn - 2, reserveSpotted: false, reserveMoves: 0, movesLeft: 0 });
        }
        const ops = defaultOps(camp, s, 'german').map((o) => (o.main ? { ...o, target: 'Paris' } : o));
        const byFront = (a: Unit, b: Unit) => near(s, a, 'allied') - near(s, b, 'allied');
        const mine = liveUnits(s, 'german').filter((u) => !camp.rules.unitTypes[u.type].hq).sort(byFront);
        const arm = mine.filter((u) => camp.rules.unitTypes[u.type].exploits).slice(0, 2);
        const reserve = [...arm, ...mine.filter((u) => !arm.includes(u)).slice(0, 1)].map((u) => u.id);
        const before = JSON.stringify(s);
        const r = runStaffTurn(camp, s, 'german', ops, { reserve, crisis: 'ask' });
        if (!r.paused) continue;
        paused = r;
        expect(JSON.stringify(s)).toBe(before); // the game is as it was before the turn
        const c = r.pauses[0];
        expect(['reserve', 'river']).toContain(c.kind);
        expect(c.reserve.length).toBeGreaterThan(0);
        expect(c.text.length).toBeGreaterThan(10);
        expect(r.actions.every((a) => (a.n ?? 0) < c.n)).toBe(true);
        // The answer: the same turn up to the crisis, and a report of only what follows.
        const on = runStaffTurn(camp, s, 'german', ops, { reserve, crisis: 'commit' });
        expect(on.paused).toBe(false);
        expect(on.logFrom - c.at).toBe(r.logFrom);
        expect(s.log.slice(r.logFrom, on.logFrom).map((l) => l.text)).toEqual(r.log!.map((l) => l.text));
        expect(on.actions.every((a) => (a.n ?? 0) >= c.n)).toBe(true);
      }
    }
    expect(paused).toBeDefined();
  }, 240000);

  it('refuses to play the side that is not to move', () => {
    const s = game(1);
    const other = s.side === 'german' ? 'allied' : 'german';
    expect(() => runStaffTurn(world, s, other, [])).toThrow();
  });
});
