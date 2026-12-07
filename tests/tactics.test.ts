import { describe, expect, it } from 'vitest';
import rulesJson from '../src/data/rules.json';
import mapJson from '../src/data/france-1940-map.json';
import campaignJson from '../src/data/france-1940.json';
import { type Hex, neighbors } from '../src/engine/hex';
import { eligibleAttackers, previewCombat, resolveCombat, whyLine } from '../src/engine/combat';
import { endTurn, newGame } from '../src/engine/game';
import { detachGarrison, markPreparing, rejoin, revealContacts, shakeAround, wearAndRefit } from '../src/engine/tactics';
import { attackStrength } from '../src/engine/combat';
import type { GameState, MapData, Rules, Scenario, Unit } from '../src/engine/types';
import { makeWorld, riverBetween } from '../src/engine/world';

const W = makeWorld(rulesJson as unknown as Rules, campaignJson as unknown as Scenario, mapJson as unknown as MapData);
const U = (s: GameState, id: string): Unit => s.units.find((u) => u.id === id)!;
const occupied = (s: GameState, h: Hex) => s.units.some((u) => u.onMap && u.hex[0] === h[0] && u.hex[1] === h[1]);

// A clear hex well away from everyone, with clear neighbours and no rivers between them.
function arena(s: GameState, terrain = '.'): { centre: Hex; around: Hex[] } {
  for (let r = 40; r < W.rows - 5; r++) for (let c = 5; c < W.cols - 5; c++) {
    const h: Hex = [c, r];
    if (W.terrain[r][c] !== terrain || s.units.some((u) => u.onMap && Math.abs(u.hex[0] - c) + Math.abs(u.hex[1] - r) < 6)) continue;
    const around = neighbors(h, W.cols, W.rows).filter((n) => W.terrain[n[1]][n[0]] === '.' && !riverBetween(W, h, n));
    if (around.length >= (terrain === '.' ? 5 : 2)) return { centre: h, around };
  }
  throw new Error('no arena');
}

// German attackers (by id) against an Allied defender, set up in an arena, German combat phase.
function fight(defId: string, attIds: string[], terrain = '.') {
  const s = newGame(W, 7);
  s.phase = 'combat';
  const { centre, around } = arena(s, terrain);
  const d = U(s, defId);
  d.hex = centre; d.onMap = true; d.inSupply = true;
  const att = attIds.map((id, i) => { const a = U(s, id); a.hex = around[i]; a.onMap = true; a.inSupply = true; return a; });
  // Nobody else nearby (reserves would change the odds).
  for (const u of s.units) if (u !== d && !att.includes(u) && u.onMap && Math.abs(u.hex[0] - centre[0]) + Math.abs(u.hex[1] - centre[1]) < 4) u.onMap = false;
  return { s, d, att, centre };
}
const has = (p: ReturnType<typeof previewCombat>, re: RegExp) => p.modifiers.find((m) => re.test(m.text));

describe('round 10: combat modifiers carry numbers', () => {
  it('every modifier has a shift, kind and chosen flag, and the why line is biggest first', () => {
    const { s, d, att } = fight('a-2-xviii', ['g-xix', 'g-x']);
    const p = previewCombat(W, att, d, s);
    for (const m of p.modifiers) { expect(typeof m.shift).toBe('number'); expect(m.kind).toBeTruthy(); expect(typeof m.chosen).toBe('boolean'); }
    expect(has(p, /Combined arms/)!.shift).toBe(1);
    expect(whyLine([{ text: 'A: odds', shift: 1, kind: 'terrain', chosen: false }, { text: 'B: odds', shift: -2, kind: 'river', chosen: false }, { text: 'C: odds', shift: 1, kind: 'order', chosen: true }]))
      .toBe('B (−2), C (+1), A (+1)');
  });
  it('bonuses are capped at 4 steps', () => {
    const { s, d, att } = fight('a-2-xviii', ['g-xix', 'g-x']);
    for (let i = 0; i < 6; i++) s.mods = [...(s.mods ?? []), { kind: 'columnShift', side: 'german', amount: 1, label: `Test ${i}`, from: 1, to: 9 } as never];
    const p = previewCombat(W, att, d, s);
    const total = p.modifiers.reduce((t, m) => t + m.shift, 0);
    expect(p.modifiers.filter((m) => m.shift > 0 && m.kind !== 'cap').reduce((t, m) => t + m.shift, 0)).toBeGreaterThan(4);
    expect(total).toBeLessThanOrEqual(4);
    expect(has(p, /Bonuses capped/)).toBeTruthy();
  });
});

describe('round 10: traits and doctrine', () => {
  it('thick armour makes Hasty attacks 1 step worse', () => {
    const { s, d, att } = fight('a-3dcr', ['g-xix']);
    expect(has(previewCombat(W, att, d, s), /thick armour/)!.shift).toBe(-1);
  });
  it('fire plans: a French regular that held still; cancelled by an air strike', () => {
    const { s, d, att } = fight('a-2-xviii', ['g-xix', 'g-x']);
    expect(has(previewCombat(W, att, d, s), /fire plan/)!.shift).toBe(-1);
    s.effects.push({ kind: 'disrupt', owner: 'german', name: 'Stuka strike', unitId: d.id });
    const p = previewCombat(W, att, d, s);
    expect(has(p, /fire plan/)).toBeUndefined();
    expect(p.arms.support).toBe(true);
    d.heldLastTurn = false;
    s.effects = [];
    expect(has(previewCombat(W, att, d, s), /fire plan/)).toBeUndefined();
  });
  it('green units have no fire plan', () => {
    const { s, d, att } = fight('a-2-x', ['g-xix']);
    expect(has(previewCombat(W, att, d, s), /fire plan/)).toBeUndefined();
  });
  it('Allied command delay after moving, but not with radio', () => {
    const s = newGame(W, 3);
    const { s: s2, d, att } = fight('g-x', ['a-2-xviii']);
    void s;
    s2.side = 'allied';
    expect(has(previewCombat(W, att, d, s2), /Command delay/)).toBeUndefined();
    att[0].hexesMoved = 2;
    expect(has(previewCombat(W, att, d, s2), /Command delay/)!.shift).toBe(-1);
    att[0].traits = ['radio'];
    expect(has(previewCombat(W, att, d, s2), /Command delay/)).toBeUndefined();
  });
  it('fuel-hungry units can\'t attack after moving more than 2 hexes', () => {
    const { s, d, att } = fight('g-x', ['a-3dcr']);
    s.side = 'allied';
    expect(eligibleAttackers(W, s, d).map((u) => u.id)).toContain('a-3dcr');
    att[0].hexesMoved = 3;
    expect(eligibleAttackers(W, s, d).map((u) => u.id)).not.toContain('a-3dcr');
  });
  it('brittle units next to a broken unit are shaken, and shaken units are easier to hit', () => {
    const { s, d, att } = fight('a-2-x', ['g-xix']);
    const n = U(s, 'a-9-xi');
    n.hex = neighbors(d.hex, W.cols, W.rows).find((h) => !occupied(s, h))!; n.onMap = true;
    expect(shakeAround(W, s, d, d.hex, 'test').sort()).toEqual([d.name, n.name].sort());
    expect(has(previewCombat(W, att, d, s), /shaken/)!.shift).toBe(1);
  });
  it('tanks alone in close country are 1 step worse; a DLM lights both slots', () => {
    const { s, d, att } = fight('g-x', ['a-3dcr'], 'F');
    s.side = 'allied';
    expect(has(previewCombat(W, att, d, s), /Tanks alone/)!.shift).toBe(-1);
    const p = previewCombat(W, [U(s, 'a-cc')], d, s);
    expect(p.arms.tanks && p.arms.infantry).toBe(true);
  });
});

describe('round 10: attack styles and Stand fast', () => {
  it('Prepared: marked one turn, then 1 step better and ignores thick armour', () => {
    const { s, d, att } = fight('a-3dcr', ['g-xix']);
    expect(markPreparing(W, s, att[0], d)).toBe(true);
    expect(att[0].hasAttacked).toBe(true);
    s.turn++;
    att[0].hasAttacked = false;
    const p = previewCombat(W, att, d, s);
    expect(p.style).toBe('prepared');
    expect(has(p, /Prepared attack/)!.shift).toBe(1);
    expect(has(p, /has thick armour/)).toBeUndefined();
    expect(previewCombat(W, att, d, s, { style: 'hasty' }).style).toBe('hasty');
    const out = resolveCombat(W, s, att, d);
    expect(out.hexVacated).toBeNull();
    expect(att[0].preparing).toBeUndefined();
  });
  it('Stand fast turns retreats into losses; full combined arms ignores it; green units can\'t', () => {
    const { s, d, att } = fight('a-2-xviii', ['g-xix', 'g-x']);
    d.defenceOrder = 'standFast';
    const p = previewCombat(W, att, d, s);
    expect(p.outcomes.some((o) => o.result === 'DR' || o.result === 'DLR')).toBe(false);
    s.effects.push({ kind: 'disrupt', owner: 'german', name: 'Stuka strike', unitId: d.id });
    const full = previewCombat(W, att, d, s);
    expect(full.standFastBroken).toBe(true);
    expect(full.standFast).toBe(false);
    const g = fight('a-2-x', ['g-xix']);
    g.d.defenceOrder = 'standFast';
    expect(previewCombat(W, g.att, g.d, g.s).standFast).toBe(false);
  });
  it('the defence order is hidden from the attacker until revealed', () => {
    const { s, d, att } = fight('a-2-xviii', ['g-xix', 'g-x']);
    d.defenceOrder = 'standFast';
    const p = previewCombat(W, att, d, s, { viewer: 'german' });
    expect(p.standFast).toBe(false);
    expect(p.hidden.some((h) => /Defence order unknown/.test(h))).toBe(true);
  });
  it('Probe: own table, reveals traits and order, never commits the reserve', () => {
    const { s, d, att } = fight('a-3dcr', ['g-xix']);
    const res = U(s, 'a-cc');
    res.hex = neighbors(d.hex, W.cols, W.rows).find((h) => !occupied(s, h) && !att.some((a) => Math.abs(a.hex[0] - h[0]) + Math.abs(a.hex[1] - h[1]) <= 1))!;
    res.onMap = true; res.reserve = true;
    const p = previewCombat(W, att, d, s, { style: 'probe' });
    expect(p.outcomes.map((o) => o.chance).reduce((a, b) => a + b)).toBe(6);
    expect(p.outcomes.find((o) => o.result === 'AL')!.chance).toBe(1);
    const out = resolveCombat(W, s, att, d, 'probe');
    expect(out.style).toBe('probe');
    expect(res.reserve).toBe(true);
    expect(s.revealed).toContain(d.id);
    expect(out.text).toMatch(/Found:/);
  });
  it('a unit stood next to an enemy for a turn learns its traits', () => {
    const { s, d } = fight('a-3dcr', ['g-xix']);
    expect(s.revealed ?? []).not.toContain(d.id);
    revealContacts(s, 'german');
    expect(s.revealed).toContain(d.id);
  });
  it('units that moved lose their fire plan at the end of their turn', () => {
    const s = newGame(W, 5);
    const u = s.units.find((x) => x.side === 'german' && x.onMap)!;
    u.hexesMoved = 2;
    endTurn(W, s);
    expect(u.heldLastTurn).toBe(false);
  });
});

describe('round 10 extras', () => {
  it('detach a garrison: steps conserved, it can\'t attack, and it rejoins', () => {
    const { s, d, att, centre } = fight('g-x', ['a-2-xviii']);
    s.side = 'allied'; s.phase = 'move';
    const u = att[0];
    const spot = neighbors(u.hex, W.cols, W.rows).find((h) => !occupied(s, h) && W.terrain[h[1]][h[0]] !== 'S' && !(h[0] === centre[0] && h[1] === centre[1]))!;
    const g = detachGarrison(W, s, u, spot)!;
    expect(g.steps + u.steps).toBe(3);
    s.phase = 'combat'; g.hasAttacked = false;
    if (Math.abs(g.hex[0] - d.hex[0]) + Math.abs(g.hex[1] - d.hex[1]) <= 1) expect(eligibleAttackers(W, s, d).map((x) => x.id)).not.toContain(g.id);
    s.phase = 'move';
    expect(rejoin(W, s, g)?.id).toBe(u.id);
    expect(u.steps).toBe(3);
    expect(s.stepsLost.allied).toBe(0);
  });
  it('panzers that attack three turns running are worn out until a quiet turn refits them', () => {
    const { s, att } = fight('a-2-xviii', ['g-xix']);
    const pz = att[0];
    const fresh = attackStrength(W, pz, s);
    for (let i = 0; i < 3; i++) { pz.hasAttacked = true; pz.hexesMoved = 0; wearAndRefit(W, s, 'german'); }
    expect(attackStrength(W, pz, s)).toBeLessThan(fresh);
    pz.hasAttacked = false; pz.hexesMoved = 0;
    wearAndRefit(W, s, 'german');
    expect(attackStrength(W, pz, s)).toBe(fresh);
  });
  it('a shaken unit given a retreat result routs and loses another step', () => {
    let routed = false;
    for (let seed = 1; seed < 40 && !routed; seed++) {
      const { s, d, att } = fight('a-2-x', ['g-xix', 'g-x']);
      s.seed = seed; // a different die each time (round 11b: luck comes from the seed's streams)
      s.effects.push({ kind: 'shaken', owner: 'allied', name: 'test', unitId: d.id });
      const out = resolveCombat(W, s, att, d);
      if (/routs/.test(out.text)) routed = true;
    }
    expect(routed).toBe(true);
  });
});
