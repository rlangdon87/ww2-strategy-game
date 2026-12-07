// The history behind the game (round 11.5): divisions on the unit plate, and the Further reading page.
import { describe, expect, it } from 'vitest';
import { SCENARIOS } from '../src/ui/scenarios';
import { divisionsHtml, divisionsOf, divisionsShort, hasReading, readingHtml, readingLink } from '../src/ui/reading';

describe('divisions on the unit plate', () => {
  it('runs numbered divisions of a kind together and keeps the rest by name', () => {
    expect(divisionsShort(['1st Panzer Division', '2nd Panzer Division', '10th Panzer Division', 'Grossdeutschland Infantry Regiment']))
      .toBe('1st, 2nd, 10th Panzer; Grossdeutschland Infantry Regiment');
    expect(divisionsShort(['71e Infantry Division', '3e North African Infantry Division'])).toBe('71e Infantry Division, 3e North African Infantry Division');
    expect(divisionsShort([])).toBe('');
  });
  it('keeps the order as listed and never splits a name with a bracket', () => {
    expect(divisionsShort(['1st Division (Alexander)', '2nd Division', '48th (South Midland) Division']))
      .toBe('1st Division (Alexander), 2nd Division, 48th (South Midland) Division');
    expect(divisionsShort(['50th (Northumbrian) Division', '3rd Division (Montgomery)', '4th Division']))
      .toBe('50th (Northumbrian) Division, 3rd Division (Montgomery), 4th Division');
    expect(divisionsShort(['1st Division', '3rd Division'])).toBe('1st, 3rd Division');
    expect(divisionsShort(['Grossdeutschland Infantry Regiment', '1st Panzer Division', '29th Motorised Division', '2nd Panzer Division']))
      .toBe('Grossdeutschland Infantry Regiment; 1st, 2nd Panzer; 29th Motorised');
  });
  it('reads the list from the scenario by unit id, and shows nothing for a unit without one', () => {
    const world = SCENARIOS.find((s) => s.id === 'sedan-1940')!.make();
    const withList = (world.scenario.units as { id: string; divisions?: string[] }[]).find((u) => u.divisions?.length);
    if (withList) {
      expect(divisionsOf(world, withList)).toEqual(withList.divisions);
      expect(divisionsHtml(world, withList)).toMatch(/^<div class="uc-divs muted" title="[^"]+">Divisions: /);
    }
    expect(divisionsHtml(world, { id: 'no-such-unit' })).toBe('');
  });
});

describe.skipIf(!hasReading())('Further reading', () => {
  it('lists every book under its topic, with what the game took from it', () => {
    const html = readingHtml();
    expect(html).toContain('data-action="close-reading"');
    expect((html.match(/<li>/g) ?? []).length).toBeGreaterThan(5);
    expect(html).toContain('<h3>');
    expect(readingLink()).toContain('data-action="reading"');
  });
});
