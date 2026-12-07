// Campaign events: conditions on the state and what an event does, shared by the scenario's dated events and the
// economic cards (a card can make a nation join a side, or set off an event that may happen next season).
import type { CampaignEvent, EventCondition } from './scenario';
import { heldRegions, regionSide, sideOf } from './state';
import type { CampaignState, Mobilisation, StrategicMap } from './types';

export function conditionMet(s: CampaignState, c: EventCondition | undefined): boolean {
  if (!c) return true;
  if (c.anyOf && !c.anyOf.some((x) => conditionMet(s, x))) return false;
  for (const [n, max] of Object.entries(c.willAtMost ?? {})) {
    const w = s.nations[n].will;
    if (w === null || w > max) return false;
  }
  for (const [n, status] of Object.entries(c.status ?? {})) if (s.nations[n].status !== status) return false;
  for (const [r, side] of Object.entries(c.controls ?? {})) if (regionSide(s, r) !== side) return false;
  for (const [n, side] of Object.entries(c.alignment ?? {})) if (sideOf(s, n) !== side) return false;
  for (const [f, on] of Object.entries(c.flags ?? {})) if (!!s.flags[f] !== on) return false;
  for (const [card, option] of Object.entries(c.cardPlayed ?? {})) {
    if (!(s.economy?.played[card] ?? []).some((p) => p.option === option)) return false;
  }
  const pips = s.politics?.trust?.pips;
  if (c.trustAtMost !== undefined && (pips === undefined || pips > c.trustAtMost)) return false;
  if (c.trustAtLeast !== undefined && (pips === undefined || pips < c.trustAtLeast)) return false;
  const lean = (n: string) => (s.nations[n]?.alignment === 'neutral' ? s.politics?.lean[n] : undefined);
  for (const [n, min] of Object.entries(c.leanAtLeast ?? {})) { const l = lean(n); if (l === undefined || l < min) return false; }
  for (const [n, max] of Object.entries(c.leanAtMost ?? {})) { const l = lean(n); if (l === undefined || l > max) return false; }
  return true;
}

/** An event's chance this season: the first `chances` entry whose condition holds, else its own chance. */
export function eventChance(s: CampaignState, e: CampaignEvent): number | undefined {
  return e.chances?.find((x) => conditionMet(s, x.if))?.chance ?? e.chance;
}

/** Will 0-10, for powers that track it and are still fighting. A power with a willLossShare takes only that share
 *  of each loss. */
export function changeWill(s: CampaignState, id: string, delta: number): void {
  const n = s.nations[id];
  if (!n || n.will === null || n.status !== 'active') return;
  const d = delta < 0 ? delta * (n.willLossShare ?? 1) : delta;
  n.will = Math.max(0, Math.min(10, n.will + d));
}

/** Carries out an event: nations join a side or mobilise, will moves, flags are set, regions change hands. */
export function applyEventOutcome(s: CampaignState, map: StrategicMap, then: CampaignEvent['then'], why?: string): void {
  for (const [n, side] of Object.entries(then.join ?? {})) if (s.nations[n].status === 'active') s.nations[n].alignment = side;
  for (const [n, m] of Object.entries(then.mobilise ?? {})) {
    if (m === 'total' && s.nations[n].mobilisation !== 'total') s.nations[n].totalSince = s.turn;
    s.nations[n].mobilisation = m as Mobilisation;
  }
  for (const [n, d] of Object.entries(then.will ?? {})) changeWill(s, n, d);
  Object.assign(s.flags, then.flags ?? {});
  // Lean nudges (the politics layer): only while the neutral is still neutral, within its track.
  for (const [n, d] of Object.entries(then.lean ?? {})) {
    const p = s.politics;
    if (!p || s.nations[n]?.alignment !== 'neutral' || !(n in p.lean)) continue;
    p.lean[n] = Math.max(-3, Math.min(3, p.lean[n] + d));
    if (why) p.why[n] = why;
  }
  for (const [r, n] of Object.entries(then.control ?? {})) {
    const old = s.regions[r].controller;
    s.regions[r].controller = n;
    s.units = s.units.filter((u) => !(u.location === r && u.nation === old));
    if (old !== n && heldRegions(s, map, old).home.length === 0 && s.nations[old].status === 'active' && !s.nations[old].major) {
      s.nations[old].status = 'conquered';
    }
  }
}
