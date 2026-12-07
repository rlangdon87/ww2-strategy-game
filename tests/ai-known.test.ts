// Round 11 AI review: in known-results games the computer pursues after a Broken result, and Allied headquarters
// don't walk towards panzers they can't see.
import { describe, expect, it } from 'vitest';
import rulesJson from '../src/data/rules.json';
import mapJson from '../src/data/france-1940-map.json';
import quickJson from '../src/data/sedan-1940.json';
import { hexKey } from '../src/engine/hex';
import { newGame, visibleEnemies } from '../src/engine/game';
import { runAiTurn } from '../src/engine/ai';
import { type CombatObservation, combatObservers } from '../src/engine/combat';
import type { MapData, Rules, Scenario } from '../src/engine/types';
import { makeWorld } from '../src/engine/world';

const W = makeWorld(rulesJson as unknown as Rules, quickJson as unknown as Scenario, mapJson as unknown as MapData);

describe('computer opponent in known-results games', () => {
  it('pursues after Broken results ', () => {
    let pursuits = 0, offers = 0;
    const watch = (o: CombatObservation) => { if (o.state.pursuit && o.state.pursuit.turn === o.state.turn && o.state.pursuit.side === o.attackers[0].side) offers++; };
    combatObservers.push(watch);
    try {
      for (let seed = 1; seed <= 12; seed++) {
        const s = newGame(W, seed, undefined, undefined, { combat: 'known' });
        for (let k = 0; k < 12 && !s.gameOver; k++) runAiTurn(W, s, 'hard');
        pursuits += s.log.filter((l) => / pursues into /.test(l.text)).length;
      }
    } finally {
      combatObservers.splice(combatObservers.indexOf(watch), 1);
    }
    // Some offers have no hex to go on to (rivers, units) or only a hex where the counterattack would cost too much.
    expect(offers).toBeGreaterThan(0);
    expect(pursuits).toBeGreaterThan(0);
  }, 300_000);

  // Round 12 follow-up (path to 10, quick battle pace): Gamelin is slow to be sure of the German axis. Before the German
  // plan is known his signature doesn't fire and his tanks don't race off to garrison Montcornet, as on 15-16 May 1940;
  // de Gaulle's do.
  it('Gamelin keeps his tanks off Montcornet until the German axis is known; de Gaulle does not wait', () => {
    const mont = W.scenario.places.find((p) => p.name === 'Montcornet')!.hex!;
    const tanksOnMont = (commander: string) => {
      let n = 0;
      for (let seed = 1; seed <= 6; seed++) {
        const s = newGame(W, seed, undefined, undefined, { combat: 'known', commanders: { allied: commander } });
        for (let k = 0; k < 3; k++) runAiTurn(W, s, 'hard'); // Allied turn 1, German turn 1, Allied turn 2
        if (commander === 'gamelin' && !s.planRevealed?.german) expect(s.log.some((l) => l.tag === 'signature' && l.side === 'allied')).toBe(false);
        if (s.units.some((u) => u.side === 'allied' && u.onMap && W.rules.unitTypes[u.type].armour && hexKey(u.hex) === hexKey(mont))) n++;
      }
      return n;
    };
    expect(tanksOnMont('gamelin')).toBe(0);
    expect(tanksOnMont('georges')).toBeGreaterThan(0);
  });

  it('Allied headquarters stay put while no German unit is in sight', () => {
    for (let seed = 1; seed <= 4; seed++) {
      const s = newGame(W, seed, undefined, undefined, { combat: 'known' });
      if (s.side !== 'allied' || visibleEnemies(W, s, 'allied').size) continue;
      const hqs = s.units.filter((u) => u.onMap && u.side === 'allied' && W.rules.unitTypes[u.type].hq).map((u) => [u, hexKey(u.hex)] as const);
      runAiTurn(W, s, 'hard');
      for (const [u, at] of hqs) expect(hexKey(u.hex)).toBe(at);
    }
  });
});
