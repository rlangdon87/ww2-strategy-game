import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { NOT_MARKS, keyFamilies, keyOn, renderKey } from '../src/ui/key';
import { BADGES } from '../src/ui/map';
import type { UI } from '../src/ui/core';

// Robot check for "one map language": every ring, hatch, line or dot a map layer draws has a row in the Key.
const LAYERS = ['map', 'danger', 'supply-ui', 'hq', 'overlay', 'known-ui', 'units', 'focus', 'plan-sketch', 'move-preview', 'plan-vs', 'ghost-1940', 'study', 'film', 'goals', 'atlas', 'commander-ui', 'strike-back'];
function mapClasses(): Map<string, string> {
  const out = new Map<string, string>();
  for (const f of LAYERS) {
    const src = readFileSync(`src/ui/${f}.ts`, 'utf8');
    for (const m of src.matchAll(/<(polygon|circle|ellipse|path|line|polyline|rect|g|text|use)\b[^>]*?class="([^"]*)"/g)) {
      const a = m[2];
      const toks = a.startsWith('${') ? [...(a.match(/^\$\{([^}]*)\}/)?.[1] ?? '').matchAll(/'([a-z][a-z0-9-]*)/g)].map((x) => x[1])
        : [a.replace(/\$\{[^}]*\}/g, ' ').trim().split(/\s+/)[0]];
      for (const t of toks) if (t) out.set(t, f);
    }
  }
  return out;
}
const fams = keyFamilies({ world: null } as unknown as UI);
const rows = fams.flatMap((f) => f.rows);

describe('the map Key', () => {
  it('has a row for every mark a map layer draws', () => {
    expect(mapClasses().size).toBeGreaterThan(80); // the scan itself works
    const explained = new Set(rows.flatMap((r) => r.marks));
    const missing = [...mapClasses()].filter(([c]) => !explained.has(c) && !(c in NOT_MARKS)).map(([c, f]) => `${c} (${f}.ts)`);
    expect(missing, 'add a Key row in src/ui/key.ts, or list it in NOT_MARKS if it is not a mark').toEqual([]);
  });

  it('keeps rows short and ids unique', () => {
    for (const r of rows) expect(r.label.split(/\s+/).length, r.label).toBeLessThanOrEqual(5);
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
  });

  it('gives each colour one meaning', () => {
    expect(new Set(fams.map((f) => f.color)).size).toBe(fams.length);
    // Danger is red, cut off is orange (out on a limb hollow), orders violet: the clashes round 11.7 removed.
    expect(BADGES.danger.color).toBe(fams.find((f) => f.id === 'red')!.color);
    expect(BADGES.supply.color).toBe(fams.find((f) => f.id === 'orange')!.color);
    expect(BADGES.exposed).toMatchObject({ color: BADGES.supply.color, hollow: true });
    expect(BADGES.preparing.color).toBe(fams.find((f) => f.id === 'violet')!.color);
  });

  it('help text names the colours the map uses', () => {
    const files = ['core', 'panels', 'screens', 'aim', 'orders', 'map', 'tips', 'guide', 'input'];
    const text = files.map((f) => readFileSync(`src/ui/${f}.ts`, 'utf8')).join('\n');
    // Danger was purple and cut off was red before round 11.7; out of supply was once pink.
    expect(text).not.toMatch(/purple (dot|ring)s?|pink hex|supply<\/b> \(red dot\)|supply \(red dot\)|get a <b>red dot<\/b>|Cut-off units \(red/i);
  });

  it('lists only what is on the map now, unless asked for all', () => {
    const svg = '<svg class="map"><polygon class="reach" points=""/><polygon class="dz t1" points=""/></svg>';
    const ui = { world: null, keyAll: false } as unknown as UI;
    const html = renderKey(ui, svg);
    const shown = [...html.matchAll(/data-key-row="([^"]+)"/g)].map((m) => m[1]);
    expect(shown).toEqual(['move', 'danger-zone']);
    expect(keyOn(rows.find((r) => r.id === 'grp')!, svg)).toBe(false);
    const every = renderKey({ ...ui, keyAll: true } as UI, svg);
    expect([...every.matchAll(/data-key-row=/g)].length).toBe(rows.length);
    expect(every).toMatch(/class="kr now" data-key-row="move"/);
  });
});
