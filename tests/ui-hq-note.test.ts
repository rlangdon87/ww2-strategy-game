// Losing a headquarters says what it costs (engine PR 115 logs it, tagged 'hq'); the Since card shows the notes
// from your own turn's end and the enemy's turn, red when it hurts you, green when it hurts them.
import { describe, expect, it } from 'vitest';
import { SCENARIOS } from '../src/ui/scenarios';
import { newGame } from '../src/engine/game';
import type { GameState } from '../src/engine/types';
import type { World } from '../src/engine/world';
import { hqNotes, renderHqNotes } from '../src/ui/hq-note';

const mem = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };

const world = SCENARIOS.find((s) => s.id === 'sedan-1940')!.make() as World;

describe('headquarters lost or back, on the Since card', () => {
  it('finds the notes from the end of your turn and the enemy turn, with whose HQ it was', () => {
    const g = newGame(world, 1940, { side: 'german', difficulty: 'normal' }, { german: 'gq1', allied: 'aq1' }) as GameState; // you are the Allies
    const ger = g.units.find((u) => u.side === 'german' && world.rules.unitTypes[u.type].hq)!;
    const all = g.units.find((u) => u.side === 'allied' && world.rules.unitTypes[u.type].hq)!;
    g.log.push({ turn: 1, side: 'allied', text: 'an older line' });
    g.log.push({ turn: 1, side: 'allied', tag: 'hq', text: `${ger.name} is cut off: Germany gets 1 fewer command point each turn while it is gone (2 a turn now).` });
    const logFrom = g.log.length; // the enemy (German) turn starts here
    g.log.push({ turn: 2, side: 'german', text: 'XIX Panzer Corps attacks' });
    g.log.push({ turn: 2, side: 'german', tag: 'hq', text: `${all.name} is destroyed: Allies gets 1 fewer command point each turn while it is gone (2 a turn now).` });
    const notes = hqNotes(world, g, logFrom, 'allied');
    expect(notes.map((n) => n.owner)).toEqual(['german', 'allied']);
    const html = renderHqNotes(world, g, logFrom, 'allied');
    expect(html).toContain('hq-note good'); // theirs cut off
    expect(html).toContain('hq-note bad'); // yours destroyed
  });

  it('a headquarters back in supply reads the other way round, and older turns are left out', () => {
    const g = newGame(world, 1940, { side: 'german', difficulty: 'normal' }, { german: 'gq1', allied: 'aq1' }) as GameState;
    const all = g.units.find((u) => u.side === 'allied' && world.rules.unitTypes[u.type].hq)!;
    g.log.push({ turn: 1, side: 'german', tag: 'hq', text: `${all.name} is cut off: old news.` });
    g.log.push({ turn: 1, side: 'allied', text: 'you moved' });
    const logFrom = g.log.length;
    g.log.push({ turn: 2, side: 'german', tag: 'hq', text: `${all.name} is back in supply: Allies gets its command point back.` });
    const notes = hqNotes(world, g, logFrom, 'allied');
    expect(notes).toHaveLength(1);
    expect(renderHqNotes(world, g, logFrom, 'allied')).toContain('hq-note good');
    expect(hqNotes(world, g, g.log.length, 'allied')).toHaveLength(0);
  });
});
