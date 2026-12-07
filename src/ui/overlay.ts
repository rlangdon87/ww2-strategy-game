// Map marks for the clarity layer, drawn as their own layer on top of the map (round 10.5):
// numbered pins for the "Since your last turn" card, faint "was here" ghosts for units you lost,
// danger rings around exposed units in Exploit, threat arrows for a risky advance, and the replay marker.
// Units and city tags are drawn by map.ts; nothing here changes how they look.
import type { Hex } from '../engine/hex';
import { type UI, geo, hexPoints, report, viewer, visibleIds } from './core';
import { exposedUnits, exposureIfMoved } from './clarity';
import { labelBelow } from './units';
import { REVEAL_DEFS, revealMark } from './known-ui';

// Is the Since card's information about the turn on screen now?
export function sinceLive(ui: UI): boolean {
  const game = ui.game, s = report(ui)?.since;
  return !!game && !!s && s.turn === game.turn && s.side === viewer(game) && game.side === viewer(game) && (game.phase === 'command' || game.phase === 'move') && !game.gameOver;
}

const short = (name: string) => name.replace(/ (Corps|Division|Panzer Corps)$/, (m) => (m === ' Panzer Corps' ? ' Panzer' : ''));

// Where the "was here" ghosts sit (square and words), so city labels keep clear of them.
export function ghostBoxes(ui: UI): { x0: number; x1: number; y0: number; y1: number }[] {
  const s = report(ui)?.since;
  if (!ui.world || !sinceLive(ui) || !s || ui.replay || ui.film) return [];
  const g = geo(ui.world), c = g.km * 0.74;
  return s.ghosts.map((gh) => { const [x, y] = g.center(gh.hex); const tw = `${short(gh.name)} was here`.length * 2.3 * 0.58; return { x0: x - c / 2, x1: x + c / 2 + 0.8 + tw, y0: y - c / 2, y1: y + c / 2 }; });
}

export function renderClarityLayer(ui: UI): string {
  const world = ui.world!, game = ui.game!;
  const g = geo(world);
  const o: string[] = [];
  const me = viewer(game);
  const at = (h: Hex) => g.center(h);
  const s = report(ui)?.since;
  if (sinceLive(ui) && s && !ui.replay && !ui.film) {
    // Where your units were before the enemy turn: a faint dashed square, crossed out if the unit was destroyed.
    for (const gh of s.ghosts) {
      const [x, y] = at(gh.hex);
      const c = g.km * 0.74;
      o.push(`<g class="was-here ${gh.destroyed ? 'gone' : ''}" pointer-events="none"><rect x="${x - c / 2}" y="${y - c / 2}" width="${c}" height="${c}" rx="1.2"/>${gh.destroyed ? `<path d="M${x - 1.6} ${y - 1.6}l3.2 3.2M${x + 1.6} ${y - 1.6}l-3.2 3.2"/>` : ''}<text x="${x + c / 2 + 0.8}" y="${y + 1}">${short(gh.name)} was here</text></g>`);
    }
    if (ui.dock === 'report' || ui.dock === undefined) {
      for (const l of s.lines) {
        if (!l.hex || !l.n) continue;
        const [x, y] = at(l.hex);
        o.push(`<g class="pin ${l.tone}" pointer-events="none"><circle cx="${x + g.R * 0.62}" cy="${y - g.R * 0.62}" r="1.9"/><text x="${x + g.R * 0.62}" y="${y - g.R * 0.62 + 0.75}">${l.n}</text></g>`);
      }
    }
  }
  // Danger rings: in Exploit, every unit of yours that is alone with enemies able to reach it next turn.
  if (game.side === me && game.phase === 'exploit' && !game.gameOver) {
    const seen = visibleIds(ui);
    for (const ex of exposedUnits(world, game, me, seen)) {
      const [x, y] = at(ex.unit.hex);
      o.push(`<g class="danger-ring" pointer-events="none"><circle cx="${x}" cy="${y}" r="${(g.R * 0.95).toFixed(2)}"/><text x="${x}" y="${labelBelow(y, g.R, ui.zoom).toFixed(2)}">in danger</text></g>`);
    }
  }
  // A risky advance after a fight: arrows from the enemy units that could hit the empty hex next turn.
  const out = ui.lastOutcome;
  if (out?.hexVacated && game.phase === 'combat') {
    const mover = game.units.find((u) => out.attackerIds.includes(u.id) && u.onMap);
    const ex = mover ? exposureIfMoved(world, game, mover.id, out.hexVacated) : null;
    if (ex) {
      const [x2, y2] = at(out.hexVacated);
      for (const t of ex.threats) {
        const [x1, y1] = at(t.hex);
        const L = Math.hypot(x2 - x1, y2 - y1) || 1;
        const ex2 = x2 - ((x2 - x1) / L) * g.R * 0.7, ey2 = y2 - ((y2 - y1) / L) * g.R * 0.7;
        o.push(`<line class="threat" x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${ex2.toFixed(1)}" y2="${ey2.toFixed(1)}" marker-end="url(#threat-head)" pointer-events="none"/>`);
      }
      o.push(`<g class="threat-tag" pointer-events="none"><rect x="${x2 - 11}" y="${y2 + g.R + 0.4}" width="22" height="3.6" rx="1.8"/><text x="${x2}" y="${y2 + g.R + 3}">${ex.threats.length} can reach it</text></g>`);
    }
  }
  // Replay: the step on screen, with where the unit came from.
  const step = ui.replay?.steps[ui.replay.i];
  if (step) {
    const [x, y] = at(step.hex);
    // Your hidden reserve joining a defence: its "?" turns over, as on the result card (round 11.4).
    if (step.kind === 'reserve' && step.from) o.push(`<defs>${REVEAL_DEFS}</defs>${revealMark(ui.world!, step, step.from, step.hex)}`);
    else if (step.from) {
      const [x1, y1] = at(step.from);
      const c = g.km * 0.74;
      o.push(`<rect class="replay-from" x="${x1 - c / 2}" y="${y1 - c / 2}" width="${c}" height="${c}" rx="1.2" pointer-events="none"/>`);
      const L = Math.hypot(x - x1, y - y1) || 1;
      o.push(`<line class="replay-move" x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${(x - ((x - x1) / L) * g.R * 0.7).toFixed(1)}" y2="${(y - ((y - y1) / L) * g.R * 0.7).toFixed(1)}" marker-end="url(#arrow)" pointer-events="none"/>`);
    }
    o.push(`<circle class="replay-ring" cx="${x}" cy="${y}" r="${(g.R * 1.05).toFixed(2)}" pointer-events="none"/>`);
  }
  if (o.length) o.unshift('<defs><marker id="threat-head" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="4" markerHeight="4" orient="auto"><path d="M0 0L10 5L0 10z" fill="#c62828"/></marker></defs>');
  return o.join('');
}
