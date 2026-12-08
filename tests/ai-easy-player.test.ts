// Easy against a person (src/engine/ai.ts VS_PLAYER, playerLevel): the Allied computer forgives a new German player.
// Rob, playing Germany on Easy, saw the Allies take Sedan back every time.
import { describe, expect, it } from 'vitest';
import rulesJson from '../src/data/rules.json';
import mapJson from '../src/data/france-1940-map.json';
import quickJson from '../src/data/sedan-1940.json';
import { playerLevel, runAiTurn } from '../src/engine/ai';
import { newGame } from '../src/engine/game';
import { hexKey } from '../src/engine/hex';
import type { MapData, Rules, Scenario } from '../src/engine/types';
import { makeWorld } from '../src/engine/world';

const world = makeWorld(rulesJson as unknown as Rules, quickJson as unknown as Scenario, mapJson as unknown as MapData);
const sedan = world.scenario.places.find((p) => p.name === 'Sedan')!;

describe('computer opponent: Easy against a person', () => {
  it('only Easy Allies have settings for people', () => {
    expect(playerLevel('easy', 'allied')).toMatchObject({ retakes: false, ordersPerTurn: 1, strikes: 1 });
    expect(playerLevel('easy', 'german')).toBeUndefined();
    expect(playerLevel('normal', 'allied')).toBeUndefined();
    expect(playerLevel('hard', 'allied')).toBeUndefined();
  });

  it('Easy Allies leave Sedan to the Germans on turn 2 once it has fallen', () => {
    // Allied turn 1, German turn 1 (the Normal computer standing in for the player takes Sedan), Allied turn 2. Against
    // a person, Sedan is still German after the Allied turn 2 in every game it fell; as against another computer, the
    // Allies take it back in about half (on today's data, 16 of 16 against 7 of 16 here).
    const held = (vsPlayer: boolean) => {
      let fell = 0, kept = 0;
      for (const [g, a] of [['gq1', 'aq1'], ['gq2', 'aq2']]) for (let seed = 1; seed <= 8; seed++) {
        const s = newGame(world, seed * 7919 + 13, undefined, { german: g, allied: a }, { combat: 'known' });
        const allied = () => runAiTurn(world, s, 'easy', vsPlayer ? playerLevel('easy', 'allied') : undefined);
        allied();
        runAiTurn(world, s, 'normal');
        if (s.owners[hexKey(sedan.hex!)] !== 'german') continue;
        fell++;
        allied();
        if (s.owners[hexKey(sedan.hex!)] === 'german') kept++;
      }
      return { fell, kept };
    };
    const person = held(true), computer = held(false);
    expect(person.fell).toBeGreaterThan(0);
    expect(person.kept).toBe(person.fell);
    expect(computer.kept).toBeLessThan(computer.fell);
  }, 60000);
});
