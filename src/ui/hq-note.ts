// Losing a headquarters says what it costs (round 13 staff officer; engine PR 115). The engine logs, once, when an
// HQ is destroyed or cut off ("... gets 1 fewer command point each turn ...") and when a cut-off one is back in
// supply, tagged 'hq', at the end of each half-turn. The Since card shows the ones since your last turn began: the
// end of your own turn (an enemy HQ you destroyed or cut off) and the enemy's turn (one of yours).
import type { GameState, Side } from '../engine/types';
import type { World } from '../engine/world';
import { ic } from './glyphs';

export interface HqNote { text: string; owner: Side | null; back: boolean }

export function hqNotes(world: World, game: GameState, logFrom: number, me: Side): HqNote[] {
  const log = game.log;
  // The enemy's turn is logFrom onwards; your own turn's end is just before it.
  let from = Math.min(logFrom, log.length);
  const mine = log[from - 1];
  if (mine) while (from > 0 && log[from - 1].side === me && log[from - 1].turn === mine.turn) from--;
  return log.slice(from).filter((l) => l.tag === 'hq').map((l) => {
    const u = game.units.find((x) => world.rules.unitTypes[x.type]?.hq && l.text.startsWith(`${x.name} is `));
    return { text: l.text, owner: u?.side ?? null, back: / is back in supply/.test(l.text) };
  });
}

// One row per note: red when it is yours that went (or the enemy's that came back), green the other way round.
export function renderHqNotes(world: World, game: GameState, logFrom: number, me: Side): string {
  const notes = hqNotes(world, game, logFrom, me);
  if (!notes.length) return '';
  return notes.map((n) => {
    const good = n.owner === null ? null : (n.owner === me) === n.back;
    return `<div class="hq-note${good === null ? '' : good ? ' good' : ' bad'}">${ic('hqPip', 16)}<span>${n.text}</span></div>`;
  }).join('');
}
