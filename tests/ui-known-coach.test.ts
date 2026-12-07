import { beforeEach, describe, expect, it } from 'vitest';
import { COACH_SAYS, anyCoachSeen, coachActed, coachFrame, coachLine, coachSeen, markCoachSeen, resetCoach } from '../src/ui/known-coach';
import type { UI } from '../src/ui/core';

// Round 11.9: one-line coach tips in a first Known game: the track, a possible reserve, a pursuit. Once each.
const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } };
const ui = (combat: 'known' | 'dice', guided = false) => ({ world: { scenario: { guided } }, game: { side: 'german', ai: { side: 'allied' }, options: { combat }, combat } } as unknown as UI);

describe("the coach's tips in a first Known game", () => {
  beforeEach(() => { store.clear(); coachFrame(); });

  it('shows each tip in Known games only, never in a guided battle', () => {
    expect(coachLine(ui('known'), 'track')).toContain(COACH_SAYS.track);
    coachFrame();
    expect(coachLine(ui('dice'), 'track')).toBe('');
    expect(coachLine(ui('known', true), 'track')).toBe('');
  });

  it('shows one at a time on a card, then the next', () => {
    const u = ui('known');
    expect(coachLine(u, 'track')).not.toBe('');
    expect(coachLine(u, 'reserve', ['track'])).toBe(''); // waits behind the track tip
    markCoachSeen('track');
    coachFrame();
    expect(coachLine(u, 'track')).toBe('');
    expect(coachLine(u, 'reserve', ['track'])).toContain(COACH_SAYS.reserve);
  });

  it('is put away by Got it or by doing the thing, and comes back from the Menu', () => {
    const u = ui('known');
    coachLine(u, 'pursue');
    coachActed();
    expect(coachSeen('pursue')).toBe(true);
    expect(anyCoachSeen()).toBe(true);
    resetCoach();
    expect(anyCoachSeen()).toBe(false);
    expect(coachLine(u, 'pursue')).toMatch(/data-action="coach-ok" data-step="pursue"/);
  });

  it('keeps every tip short', () => {
    for (const s of Object.values(COACH_SAYS)) expect(s.split(/\s+/).length).toBeLessThanOrEqual(22);
  });
});
