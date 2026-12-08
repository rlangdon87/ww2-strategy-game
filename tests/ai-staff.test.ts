// Commander play: the staff runs operations with the computer's own brain (src/engine/ai-staff.ts).
import { describe, expect, it } from 'vitest';
import rulesJson from '../src/data/rules.json';
import mapJson from '../src/data/france-1940-map.json';
import quickJson from '../src/data/sedan-1940.json';
import campaignJson from '../src/data/france-1940.json';
import { AI_TUNING, runAiTurn } from '../src/engine/ai';
import { type Operation, STAFF_LEVEL, defaultOps, runStaffTurn, staffNotes } from '../src/engine/ai-staff';
import { newGame } from '../src/engine/game';
import { distance, hexKey } from '../src/engine/hex';
import { reserveType } from '../src/engine/reserves';
import type { GameState, MapData, Rules, Scenario, Unit } from '../src/engine/types';
import { liveUnits, makeWorld } from '../src/engine/world';
import { advanceStages, opsFromPlan } from '../src/ui/commander';

const world = makeWorld(rulesJson as unknown as Rules, quickJson as unknown as Scenario, mapJson as unknown as MapData);
const game = (seed: number) => newGame(world, seed, undefined, undefined, { combat: 'known' });
const reims = world.scenario.places.find((p) => p.name === 'Reims')!;
const montcornet = world.scenario.places.find((p) => p.name === 'Montcornet')!;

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
    // The same eight games with the staff left to pick its own aim and sent to Reims. Sent there, its units get much
    // closer to Reims (the nearest German unit, at its closest in the game): on average about 1 hex away against 5 on
    // today's data, 3 against 4.4 with 102e DIF at Monthermé. Whether Reims actually falls depends on the opening too
    // much to test on a few seeds, so only the approach is checked.
    const run = (target?: string) => {
      let closest = 0;
      for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
        const s = newGame(world, seed * 7919 + 13, undefined, { german: 'gq2', allied: 'aq1' }, { combat: 'known' });
        let best = 99;
        while (!s.gameOver) {
          if (s.side === 'german') {
            const ops: Operation[] = defaultOps(world, s, 'german').map((o) => (o.main && target ? { ...o, target } : o));
            runStaffTurn(world, s, 'german', ops);
            best = Math.min(best, ...liveUnits(s, 'german').map((u) => distance(u.hex, reims.hex!)));
          } else runAiTurn(world, s, 'normal');
        }
        closest += best / 8;
      }
      return closest;
    };
    expect(run('Reims')).toBeLessThanOrEqual(run() - 1);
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

  it('takes Montcornet by turn 2 at least as often on all-out as on steady, and less often on careful', () => {
    // Round 14: the all-out drive ran XIX Panzer on past Sedan in the move after the fighting, before the town was held;
    // the Allies took Sedan back behind him and the spearhead stalled (Montcornet by T2 in none of these 16 games, against
    // 9 on steady). On today's data: careful 3, steady 9, all-out 9.
    const held = (push: Operation['push']) => {
      let n = 0;
      for (const g of ['gq1', 'gq2']) for (let seed = 1; seed <= 8; seed++) {
        const s = newGame(world, seed * 7919 + 13, undefined, { german: g, allied: 'aq1' }, { combat: 'known' });
        for (let k = 0; k < 4 && !s.gameOver; k++) {
          if (s.side === 'german') runStaffTurn(world, s, 'german', defaultOps(world, s, 'german').map((o) => ({ ...o, push })));
          else runAiTurn(world, s, 'hard');
        }
        if (s.owners[hexKey(montcornet.hex!)] === 'german') n++;
      }
      return n;
    };
    const steady = held('steady');
    expect(held('allout')).toBeGreaterThanOrEqual(steady);
    expect(held('careful')).toBeLessThan(steady);
  }, 120000);

  // Round 14 (screens' first playable): the plan's army operations as the game builds them (src/ui/commander.ts).
  const camp = makeWorld(rulesJson as unknown as Rules, campaignJson as unknown as Scenario, mapJson as unknown as MapData);
  const planGame = (seed: number) => {
    const s = newGame(camp, seed * 7919 + 13, undefined, { german: 'g1', allied: 'a1' }, { combat: 'known' });
    s.ops = opsFromPlan(camp, s, 'german');
    return s;
  };
  const withTuning = <T>(k: Partial<typeof AI_TUNING>, f: () => T): T => {
    const was = { ...AI_TUNING };
    Object.assign(AI_TUNING, k);
    try { return f(); } finally { Object.assign(AI_TUNING, was); }
  };

  it('marches an army sent to hold a place there first, and it gives no ground once there', () => {
    // Sichelschnitt's "Guard the southern flank": 16th Army holds at Sedan. Before round 14 a hold held wherever it
    // stood, 11-15 hexes off on the Luxembourg border (closest unit at the end of 8 turns: 12-13 in these games); now
    // the corps that can get free of the Maginot line marches there (closest 1-5, 2.25 on average against 12.25). Once within a hex of Sedan, none steps back.
    const sedan = camp.scenario.places.find((p) => p.name === 'Sedan')!.hex!;
    const ids = camp.scenario.units.filter((u) => u.army === 'de-16a').map((u) => u.id);
    const run = () => {
      let closest = 0, back = 0;
      for (const seed of [1, 2, 3, 4]) {
        const s = planGame(seed);
        for (const o of s.ops!) o.unitIds = o.unitIds.filter((id) => !ids.includes(id));
        s.ops!.push({ id: 'op-16a', side: 'german', job: 'hold', target: 'Sedan', unitIds: ids, push: 'steady' });
        for (let k = 0; k < 16 && !s.gameOver; k++) {
          if (s.side === 'allied') { runAiTurn(camp, s, 'hard'); continue; }
          if (s.turn > 1) advanceStages(camp, s, 'german');
          const there = liveUnits(s, 'german').filter((u) => ids.includes(u.id) && distance(u.hex, sedan) <= 1).map((u) => u.id);
          runStaffTurn(camp, s, 'german', s.ops!);
          back += liveUnits(s, 'german').filter((u) => there.includes(u.id) && distance(u.hex, sedan) > 1).length;
        }
        closest += Math.min(...liveUnits(s, 'german').filter((u) => ids.includes(u.id)).map((u) => distance(u.hex, sedan))) / 4;
      }
      return { closest, back };
    };
    const now = run();
    const before = withTuning({ holdGoes: false, opMarch: 0 }, run);
    expect(now.closest).toBeLessThanOrEqual(before.closest - 6);
    expect(now.back).toBe(0);
  }, 120000);

  it('brings the held reserve up behind the fighting, without attacking', () => {
    // 4th Army held back as the commander's reserve on Sichelschnitt. Left where it started, it soon fell out of reach
    // of every crisis, so the "your call" pause hardly ever came up. It now follows the attack in contact (the main
    // effort's first): at the end of 6 turns about 3 hexes from the nearest Allied unit, against 8 left where it stood.
    const ids = camp.scenario.units.filter((u) => u.army === 'de-4a' && !camp.rules.unitTypes[u.type].hq).map((u) => u.id);
    const run = () => {
      let gap = 0, attacks = 0;
      for (const seed of [1, 2]) {
        const s = planGame(seed);
        for (let k = 0; k < 12 && !s.gameOver; k++) {
          if (s.side === 'allied') { runAiTurn(camp, s, 'hard'); continue; }
          if (s.turn > 1) advanceStages(camp, s, 'german');
          const reserve = ids.filter((id) => s.units.some((u) => u.id === id && u.onMap && u.steps > 0));
          const r = runStaffTurn(camp, s, 'german', s.ops!, { reserve, crisis: 'carryOn' });
          attacks += r.attacks.filter((a) => a.attackers.some((id) => reserve.includes(id))).length;
        }
        const res = liveUnits(s, 'german').filter((u) => ids.includes(u.id));
        gap += res.reduce((t, u) => t + Math.min(...liveUnits(s, 'allied').map((e) => distance(e.hex, u.hex))), 0) / res.length / 2;
      }
      return { gap, attacks };
    };
    const now = run();
    const still = withTuning({ reserveFollows: false }, run);
    expect(now.attacks).toBe(0);
    expect(now.gap).toBeLessThanOrEqual(still.gap - 2);
  }, 120000);

  it('refuses to play the side that is not to move', () => {
    const s = game(1);
    const other = s.side === 'german' ? 'allied' : 'german';
    expect(() => runStaffTurn(world, s, other, [])).toThrow();
  });
});
