// Clock on the map (fan feature S3): dated pennants on city tags for the tempo bonus and dated medal challenges.
import { describe, expect, it } from 'vitest';
import { SCENARIOS } from '../src/ui/scenarios';
import { newGame } from '../src/engine/game';
import { lastDay } from '../src/ui/verdict';
import { pennantFor } from '../src/ui/clock';

const world = SCENARIOS.find((s) => s.id === 'sedan-1940')!.make();
const place = (n: string) => world.scenario.places.find((p) => p.name === n)!;
const vsAi = (ai: 'german' | 'allied') => newGame(world, 3, { side: ai, difficulty: 'normal' });

describe('clock pennants', () => {
  it('shows the date, gold, while the race can still be won', () => {
    const g = vsAi('allied');
    expect(g.ai?.side).toBe('allied');
    const mont = place('Montcornet');
    const p = pennantFor(world, g, mont)!;
    expect(p.state).toBe('open');
    expect(p.text).toBe(`⏱${lastDay(world, 2)}`); // the turn's last day (historian, round 13)
    expect(p.title).toMatch(/Race to Montcornet medal/);
    if (mont.early) expect(p.title).toMatch(/tempo bonus/);
  });
  it('greys out once the date has passed, and ticks once met', () => {
    const g = vsAi('allied');
    g.turn = Math.max(2, place('Montcornet').early?.by ?? 0) + 1; // past both the medal date and the tempo date
    expect(pennantFor(world, g, place('Montcornet'))!.state).toBe('missed');
    g.turn = 3; // medal date gone, tempo (if later) still open: the open one shows first
    const p = pennantFor(world, g, place('Montcornet'))!;
    expect(p.title).toMatch(/Missed: Take by .*Race to Montcornet/);
    const g2 = vsAi('allied');
    g2.log.push({ turn: 2, text: `${world.scenario.sides.german.name} captures Montcornet.` } as never);
    g2.early = [...(g2.early ?? []), 'Montcornet'];
    expect(pennantFor(world, g2, place('Montcornet'))!.state).toBe('met');
  });
  it('turns the German tempo bonus into a date to hold out to for the Allies', () => {
    const g = vsAi('german');
    const sedan = place('Sedan');
    const p = pennantFor(world, g, sedan)!;
    expect(p.title).toMatch(/Keep until|Hold through/);
    g.early = [...(g.early ?? []), 'Sedan'];
    g.log.push({ turn: 1, text: `${world.scenario.sides.german.name} captures Sedan.` } as never);
    g.turn = 4;
    expect(pennantFor(world, g, sedan)!.state).toBe('missed');
  });
  it('has nothing for a city with no deadline', () => {
    const g = vsAi('allied');
    expect(pennantFor(world, g, place('Laon'))).toBeNull();
  });
});
