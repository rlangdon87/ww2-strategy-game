import { describe, expect, it } from 'vitest';
import { FADE_MS, artNation, artType, lookFor, lookTransition, unitArt, unitArtDefs, unitPlate, type UnitView } from '../src/ui/units';

const R = 10 / Math.sqrt(3);
const view = (o: Partial<UnitView> = {}): UnitView => ({
  x: 50, y: 50, R, zoom: 5, nation: 'de', type: 'armor', steps: 3, maxSteps: 3, big: 11, def: false, name: 'XIX Panzer Corps',
  selected: false, spot: false, spent: false, disrupted: false, garrison: false, quality: 'veteran', badges: [], disruptText: 'disrupted', ...o,
});

describe('unit look D', () => {
  it('switches tile / one figure / one figure per step by zoom', () => {
    expect(lookFor(2.5, R)).toBe('tile');
    expect(lookFor(3.4, R)).toBe('single');
    expect(lookFor(5, R)).toBe('crowd');
  });
  it('falls back to German or French art for units with no nation', () => {
    expect(artNation(undefined, 'german')).toBe('de');
    expect(artNation(undefined, 'allied')).toBe('fr');
    expect(artNation('uk', 'allied')).toBe('uk');
    expect(artType('mystery')).toBe('infantry');
  });
  it('draws figures by reference to shared symbols, defined once per nation and type', () => {
    const defs = unitArtDefs([{ nation: 'de', type: 'armor' }, { nation: 'de', type: 'armor' }], ['crowd'], 5, R);
    expect(defs.match(/<symbol id="ua-f-de-armor"/g)?.length).toBe(1);
    const art = unitArt(view(), 'crowd');
    expect(art.match(/<use href="#ua-f-de-armor"/g)?.length).toBe(3);
    expect(art.length).toBeLessThan(1500); // no figure path data inlined per unit
  });
  it('shows lost steps and states', () => {
    expect(unitArt(view({ steps: 1 }), 'crowd').match(/<use /g)?.length).toBe(1);
    expect(unitArt(view({ spent: true }), 'tile')).toContain('url(#ua-done)');
    expect(unitArt(view({ disrupted: true }), 'crowd')).toContain('ua-dis');
    expect(unitArt(view({ garrison: true }), 'single')).toContain('ua-gar');
  });
  it('puts the big number and name on the plate', () => {
    const p = unitPlate(view(), 'crowd', '3,4', true);
    expect(p.chip).not.toBeNull();
    expect(p.full.x1 - p.full.x0).toBeGreaterThan(p.chip!.x1 - p.chip!.x0);
    const svg = p.svg('full');
    expect(svg).toContain('>11<');
    expect(svg).toContain('XIX Pz');
    expect(unitPlate(view(), 'tile', '3,4', true).chip).toBeNull();
  });
  it('crossfades only for a moment after the look changes', () => {
    const key = {};
    expect(lookTransition(key, 'single', 0).prev).toBeNull();
    expect(lookTransition(key, 'tile', 1000).prev).toBe('single');
    expect(lookTransition(key, 'tile', 1000 + FADE_MS / 2).prev).toBe('single');
    expect(lookTransition(key, 'tile', 1000 + FADE_MS + 1).prev).toBeNull();
    // Turning back mid-fade carries on from where the fade had got to.
    lookTransition(key, 'single', 3000);
    const back = lookTransition(key, 'tile', 3000 + 60);
    expect(back.prev).toBe('single');
    expect(back.elapsed).toBeCloseTo(FADE_MS - 60);
  });
});
