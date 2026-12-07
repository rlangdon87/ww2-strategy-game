// Clock on the map (fan feature S3): a dated pennant on the tag of each city with a deadline, the German tempo
// bonus or one of your dated medal challenges. Gold while it can still be done, a green tick once it is met,
// grey and struck through once the date has passed. The tag's hover says what the date is worth.
import type { GameState, Place, Side } from '../engine/types';
import type { World } from '../engine/world';
import { dateOf, viewer } from './core';
import { medalsFor } from './medals';
import { firstTaken, lastDay } from './verdict';

export type ClockState = 'open' | 'met' | 'missed';
export interface Pennant { text: string; state: ClockState; title: string }

let firstMemo: { key: string; map: Map<string, number> } | null = null;
function first(world: World, game: GameState): Map<string, number> {
  const key = `${world.scenario.id}|${game.log.length}|${game.turn}`;
  if (firstMemo?.key !== key) firstMemo = { key, map: firstTaken(world, game) };
  return firstMemo.map;
}

interface Item { by: number; shown: number; state: ClockState; verb: string; what: string }

// Every deadline on this place for the side looking at the map, open ones first (soonest first).
export function clockItems(world: World, game: GameState, p: Place, side: Side): Item[] {
  const out: Item[] = [];
  const took = first(world, game).get(p.name);
  if (p.early) {
    const by = p.early.by;
    const met = !!game.early?.includes(p.name);
    // For the Allies the date is one to hold out to: Germany's bonus is their miss.
    const state: ClockState = game.turn <= by && !met ? 'open' : (met === (side === 'german')) ? 'met' : 'missed';
    out.push(side === 'german' ? { by, shown: by, state, verb: 'Take by', what: `+${p.early.vp} tempo bonus` } : { by, shown: by, state, verb: 'Hold through', what: `or Germany scores a +${p.early.vp} tempo bonus` });
  }
  // Medal challenges count only against the computer (medals.ts), so they show only there.
  if (game.ai && game.ai.side !== side) {
    for (const m of medalsFor(world)) {
      if (m.side !== side || !m.clock || !m.clock.places.includes(p.name) || (m.scenario && m.scenario !== world.scenario.id)) continue;
      const { by, keep } = m.clock;
      const lost = (took ?? 99) <= by;
      const state: ClockState = keep ? (lost ? 'missed' : game.turn > by ? 'met' : 'open') : (lost ? 'met' : game.turn > by ? 'missed' : 'open');
      out.push({ by, shown: by, state, verb: keep ? 'Keep through' : 'Take by', what: `the ${m.name} medal` });
    }
  }
  const rank = { open: 0, met: 1, missed: 2 };
  return out.sort((a, b) => rank[a.state] - rank[b.state] || a.by - b.by);
}

// The pennant for a city's tag, or null when it has no deadline.
export function pennantFor(world: World, game: GameState, p: Place): Pennant | null {
  if (!p.hex) return null;
  const side = viewer(game);
  const items = clockItems(world, game, p, side);
  if (!items.length) return null;
  const top = items[0];
  const date = lastDay(world, top.shown); // the turn's last day: the date it must be done by
  const text = top.state === 'open' ? `⏱${date}` : top.state === 'met' ? `✓${date}` : date;
  const title = items.map((i) => `${i.state === 'met' ? 'Done: ' : i.state === 'missed' ? 'Missed: ' : ''}${i.verb} ${lastDay(world, i.shown)}: ${i.what}`).join('. ');
  return { text, state: top.state, title };
}
