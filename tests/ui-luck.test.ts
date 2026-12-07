// Fairer luck on screen (10.6): the likely result and worst case before a roll, and one line on why after a bad one.
import { describe, expect, it } from 'vitest';
import { badRollWhy, luckOf } from '../src/ui/combat-ui';

describe('likely and worst case', () => {
  it('picks the most common face and the worst face with its count', () => {
    expect(luckOf(['AL', 'NE', 'DR', 'DR', 'DL', 'DLR'])).toEqual({ likely: 'DR', likelyN: 2, worst: 'AL', worstN: 1 });
    expect(luckOf(['DR', 'DR', 'DR', 'DR', 'DR', 'DR'])).toMatchObject({ likely: 'DR', worst: 'DR', worstN: 6 });
  });
  it('breaks a tie toward the worse result, so the preview never oversells', () => {
    expect(luckOf(['AL', 'AL', 'NE', 'NE', 'DR', 'DB']).likely).toBe('AL');
  });
});

describe('why a roll failed', () => {
  const p = (faces: string[], arms = { tanks: true, infantry: true, support: false }) => ({ faces, columnLabel: '3:1', arms, outcomes: faces.map((r) => ({ result: r, chance: 1 })) }) as never;
  it('calls a good-odds failure bad luck, with the odds', () => {
    expect(badRollWhy(p(['NE', 'DR', 'DR', 'DL', 'DL', 'DB']), 1, 'NE')).toBe('Bad luck: only 1 roll in 6 fail at 3:1, and you rolled 1.');
  });
  it('says what would help when the odds were poor', () => {
    expect(badRollWhy(p(['AL', 'AL', 'NE', 'NE', 'DR', 'DL']), 2, 'AL')).toMatch(/fails 4 times in 6\. An air strike first would shift the odds\./);
  });
  it('says nothing after a success', () => {
    expect(badRollWhy(p(['AL', 'NE', 'DR', 'DR', 'DL', 'DB']), 4, 'DR')).toBe('');
  });
});
