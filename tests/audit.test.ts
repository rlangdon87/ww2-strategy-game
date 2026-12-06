declare const process: { env: Record<string, string | undefined> };
import { it } from 'vitest';
import mapJson from '../src/data/france-1940-map.json';
import rulesJson from '../src/data/rules.json';
import campaignJson from '../src/data/france-1940.json';
import quickJson from '../src/data/sedan-1940.json';
import { runAiTurn } from '../src/engine/ai';
import { newGame } from '../src/engine/game';
import { hexKey } from '../src/engine/hex';
import type { MapData, Rules, Scenario } from '../src/engine/types';
import { makeWorld } from '../src/engine/world';

// Dated-goal audit, AI vs AI on Hard: AUDIT=<games per pairing> ONLY=quick|campaign
// For every plan pairing: how often each plan objective is met, how often and how early each tempo place falls,
// and on which turns each turning-point card fires.
it.skipIf(!process.env.AUDIT)('dated goal audit', () => {
  for (const [name, sc] of [['quick', quickJson], ['campaign', campaignJson]] as const) {
    if (process.env.ONLY && process.env.ONLY !== name) continue;
    const w = makeWorld(rulesJson as unknown as Rules, sc as unknown as Scenario, mapJson as unknown as MapData);
    const N = Number(process.env.AUDIT);
    const tempo: Record<string, { inTime: number; first: number[] }> = {};
    const objs: Record<string, { met: number; games: number }> = {};
    const cards: Record<string, number[]> = {};
    for (const g of w.scenario.plans!.german) for (const a of w.scenario.plans!.allied) for (let seed = 1; seed <= N; seed++) {
      const s = newGame(w, seed * 977, undefined, { german: g.id, allied: a.id });
      const first: Record<string, number> = {};
      let guard = 0;
      while (!s.gameOver && guard++ < 200) {
        const side = s.side, turn = s.turn;
        runAiTurn(w, s, 'hard');
        if (side === 'german') for (const p of w.scenario.places.filter((x) => x.early)) if (first[p.name] === undefined && s.owners[hexKey(p.hex!)] === 'german') first[p.name] = turn;
      }
      for (const p of w.scenario.places.filter((x) => x.early)) {
        const t = (tempo[p.name] ??= { inTime: 0, first: [] });
        if (first[p.name] !== undefined) t.first.push(first[p.name]);
        if (s.early?.includes(p.name)) t.inTime++;
      }
      for (const o of s.objectives ?? []) {
        const k = `${o.source.replace('plan:', '')} ${o.side === 'german' ? (o.source.startsWith('plan') ? g.id : '') : (o.source.startsWith('plan') ? a.id : '')} "${o.label}" (due ${o.atEndOfTurn})`;
        const r = (objs[k] ??= { met: 0, games: 0 });
        r.games++; if (o.done === 'won') r.met++;
      }
      for (const c of s.cardChoices ?? []) (cards[c.id] ??= []).push(c.turn);
    }
    const games = w.scenario.plans!.german.length * w.scenario.plans!.allied.length * N;
    const out = [`== ${name}: ${games} games`];
    for (const p of w.scenario.places.filter((x) => x.early)) {
      const t = tempo[p.name];
      const f = [...t.first].sort((x, y) => x - y);
      out.push(`tempo ${p.name} by ${p.early!.by}: in time ${t.inTime}/${games}; taken at all ${f.length}; earliest ${f[0] ?? '-'}, median ${f[Math.floor(f.length / 2)] ?? '-'}`);
    }
    for (const [k, r] of Object.entries(objs)) out.push(`objective ${k}: met ${r.met}/${r.games}`);
    for (const c of w.scenario.cards ?? []) {
      const t = (cards[c.id] ?? []).sort((x, y) => x - y);
      out.push(`card ${c.id} window ${c.window.join('-')} (${c.date}): fired ${t.length}/${games}, turns ${[...new Set(t)].join(',')}`);
    }
    console.log(out.join('\n'));
  }
}, 7200000);
