import { describe, expect, it } from 'vitest';
import { diceTrack } from '../src/ui/combat-ui';
import type { CombatPreview } from '../src/engine/combat';

// Dice games show the six rolls on the same track as Known results: each zone lists the die numbers that land there.
const preview = (faces: CombatPreview['faces']) => ({ faces } as CombatPreview);
const zones = (html: string) => [...html.matchAll(/<span class="kz ([^"]*)"[^>]*><i>([^<]*)<\/i>(?:<em>(.*?)<\/em>)?<\/span>/g)]
  .map((m) => ({ cls: m[1], label: m[2], dice: [...(m[3] ?? '').matchAll(/<u>(\d)<\/u>/g)].map((d) => Number(d[1])) }));

describe('dice track', () => {
  it('puts every roll in one zone and marks the most common zone', () => {
    const z = zones(diceTrack(preview(['AL', 'NE', 'DR', 'DR', 'DLR', 'DB']), 3));
    expect(z.map((x) => x.label)).toEqual(['Thrown back', 'Stalled', 'Pushed back', 'Pushed back + loss', 'Broken']);
    expect(z.flatMap((x) => x.dice).sort()).toEqual([1, 2, 3, 4, 5, 6]);
    expect(z[2].dice).toEqual([3, 4]);
    expect(z[2].cls).toContain('cur');
    expect(z[0].cls).toContain('bad');
    expect(z[4].cls).toContain('good');
  });

  it('adds a "Holds, hurt" zone when a roll only costs the defender a step', () => {
    const z = zones(diceTrack(preview(['NE', 'DL', 'DL', 'DR', 'DR', 'DB']), 3));
    expect(z.map((x) => x.label)).toContain('Holds, hurt');
    const hurt = z.find((x) => x.label === 'Holds, hurt')!;
    expect(hurt.dice).toEqual([2, 3]);
    expect(hurt.cls).toContain('fair');
    expect(z.find((x) => x.label === 'Pushed back')!.dice).toEqual([4, 5]);
  });

  it('counts a step loss that wipes out a one-step defender as taking the hex', () => {
    const z = zones(diceTrack(preview(['NE', 'DL', 'DL', 'DR', 'DR', 'DB']), 1));
    expect(z.map((x) => x.label)).not.toContain('Holds, hurt');
    expect(z.find((x) => x.label === 'Pushed back + loss')!.dice).toEqual([2, 3]);
  });

  it('strikes through failed rolls under steady luck', () => {
    const z = zones(diceTrack(preview(['AL', 'NE', 'DR', 'DR', 'DR', 'DB']), 3, true));
    expect(z[0].cls).toContain('steadied');
    expect(z[1].cls).toContain('steadied');
    expect(z[2].cls).not.toContain('steadied');
  });
});
