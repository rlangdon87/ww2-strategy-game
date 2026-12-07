// Commander-play data (history lane, PR 99) fits the engine's types: every unit's army is a formation, every parent and
// call link resolves, and call triggers use only CardWhen terms.
import { describe, expect, it } from 'vitest';
import campaignJson from '../src/data/france-1940.json';
import type { Scenario } from '../src/engine/types';

const S = campaignJson as unknown as Scenario;

describe('commander-play data', () => {
  it('links resolve', () => {
    const ids = new Set((S.formations ?? []).map((f) => f.id));
    expect(ids.size).toBeGreaterThan(5);
    for (const u of S.units) if (u.army) expect(ids.has(u.army), u.id).toBe(true);
    for (const f of S.formations ?? []) if (f.parent) expect(ids.has(f.parent), f.id).toBe(true);
    const calls = new Set((S.callDeck ?? []).map((c) => c.id));
    for (const f of S.formations ?? []) if (f.request?.call) expect(calls.has(f.request.call), f.id).toBe(true);
    const cards = new Set((S.cards ?? []).map((c) => c.id));
    for (const c of S.callDeck ?? []) if (c.card) expect(cards.has(c.card), c.id).toBe(true);
    for (const side of ['german', 'allied'] as const) for (const p of S.plans?.[side] ?? []) for (const o of p.operations ?? []) expect(ids.has(o.army), `${p.id} ${o.name}`).toBe(true);
  });
  it('call triggers use card terms only', () => {
    const allowed = new Set(['turnFrom', 'turnTo', 'germanNear', 'alliedNear', 'germanHolds', 'alliedHolds', 'unitOnMap', 'notSurrendered', 'surrendered']);
    for (const c of S.callDeck ?? []) for (const k of Object.keys(c.when ?? {})) expect(allowed.has(k), `${c.id}.${k}`).toBe(true);
  });
});
