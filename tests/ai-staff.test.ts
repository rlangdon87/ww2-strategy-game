// Commander play: the staff runs operations with the computer's own brain (src/engine/ai-staff.ts).
import { describe, expect, it } from 'vitest';
import rulesJson from '../src/data/rules.json';
import mapJson from '../src/data/france-1940-map.json';
import quickJson from '../src/data/sedan-1940.json';
import { runAiTurn } from '../src/engine/ai';
import { type Operation, STAFF_LEVEL, defaultOps, runStaffTurn, staffNotes } from '../src/engine/ai-staff';
import { newGame } from '../src/engine/game';
import { hexKey } from '../src/engine/hex';
import type { MapData, Rules, Scenario } from '../src/engine/types';
import { makeWorld } from '../src/engine/world';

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
    let reached = 0;
    for (const seed of [1, 2, 3, 4]) {
      const s = newGame(world, seed * 7919 + 13, undefined, { german: 'gq2', allied: 'aq1' }, { combat: 'known' });
      let took = false;
      while (!s.gameOver) {
        if (s.side === 'german') {
          const ops: Operation[] = defaultOps(world, s, 'german').map((o) => (o.main ? { ...o, target: 'Reims' } : o));
          runStaffTurn(world, s, 'german', ops);
          took ||= s.owners[hexKey(reims.hex!)] === 'german';
        } else runAiTurn(world, s, 'hard');
      }
      if (took) reached++;
    }
    // The computer left alone never takes Reims in the quick battle (AI sims); sent there, the staff usually does
    // (7 games in 8 with these plans).
    expect(reached).toBeGreaterThanOrEqual(2);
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

  it('refuses to play the side that is not to move', () => {
    const s = game(1);
    const other = s.side === 'german' ? 'allied' : 'german';
    expect(() => runStaffTurn(world, s, other, [])).toThrow();
  });
});
