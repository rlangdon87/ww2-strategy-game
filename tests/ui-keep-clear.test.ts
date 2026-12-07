import { describe, expect, it } from 'vitest';
import { clearShift, hiddenShare, type Box } from '../src/ui/keep-clear';

// Round 11.8: the map slides, by the least amount, so the selected unit, the target and the attackers clear the HUD.
const b = (left: number, top: number, w: number, h: number): Box => ({ left, top, right: left + w, bottom: top + h });
const view = b(0, 52, 1440, 848);
const hud = [
  { edge: 'top' as const, box: b(376, 62, 688, 30) }, // aim strip
  { edge: 'right' as const, box: b(1128, 62, 300, 500) }, // planner
  { edge: 'bottom' as const, box: b(230, 823, 980, 63) }, // bottom bar
];

describe('keeping the selected unit and its target clear', () => {
  it('does nothing when nothing is covered', () => {
    expect(clearShift([b(600, 400, 40, 40)], hud, view)).toBeNull();
    expect(clearShift([], hud, view)).toBeNull();
  });
  it('slides a target out from under the planner, just far enough', () => {
    const s = clearShift([b(1230, 280, 40, 40), b(1180, 300, 40, 40)], hud, view)!;
    expect(s.dy).toBe(0);
    expect(1270 - s.dx).toBeLessThanOrEqual(1128 - 10); // right edge now left of the planner
    expect(1180 - s.dx).toBeGreaterThan(900); // not re-centred: the least move
  });
  it('slides a unit down from under the aim strip', () => {
    const s = clearShift([b(700, 70, 40, 40)], hud, view)!;
    expect(s.dx).toBe(0);
    expect(70 - s.dy).toBeGreaterThanOrEqual(92);
  });
  it('centres a group too big to fit', () => {
    const s = clearShift([b(1100, 100, 40, 40), b(0, 700, 40, 40)], hud, view)!;
    expect(s).not.toBeNull();
  });
});

describe('picking a unit you can see leaves the map still (round 13 UX)', () => {
  const view = { left: 0, top: 0, right: 1440, bottom: 900 };
  it('counts what is off screen or under the HUD', () => {
    const hud = [{ box: { left: 0, top: 0, right: 1440, bottom: 60 } }];
    expect(hiddenShare({ left: 100, top: 200, right: 140, bottom: 240 }, hud, view)).toBe(0);
    expect(hiddenShare({ left: 100, top: 40, right: 140, bottom: 80 }, hud, view)).toBeCloseTo(0.5);
    expect(hiddenShare({ left: -20, top: 200, right: 20, bottom: 240 }, [], view)).toBeCloseTo(0.5);
    expect(hiddenShare({ left: 1500, top: 200, right: 1540, bottom: 240 }, [], view)).toBe(1);
  });
});
