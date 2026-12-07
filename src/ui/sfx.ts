// Sound for the screens. The sound kit lives in src/audio (sound thread); this file is the one place the screens
// reach it, plus cueFrame(), which listens for things that happen on the board (a city changes hands, an HQ is lost
// or cut off, a unit is destroyed, your turn starts, the battle ends) and plays the matching sound once.
// Rob's rule: sound is ON at low volume by default, until the player turns it off.
import { type Bus, play as playSound, getBusVolume, getVolume, isMuted, setBusVolume, setMuted, setVolume, setIntensity, startAmbience, startTheme, stopAmbience, stopMusic } from '../audio';
import type { PlayOptions } from '../audio';
import manifest from '../../assets/sound/sounds.json';
import { score } from '../engine/game';
import { distance } from '../engine/hex';
import type { GameState, Side } from '../engine/types';
import { type World, liveUnits } from '../engine/world';

export type Cue = 'order' | 'dice' | 'stamp' | 'bell' | 'alarm' | 'radio' | 'air' | 'rail' | 'destroyed' | 'move' | 'march'
  | 'select' | 'denied' | 'turn' | 'victory' | 'defeat' | 'click' | 'combat' | 'reveal';

export { type Bus, getBusVolume, getVolume, isMuted, setBusVolume, setMuted, setVolume };

export function play(cue: Cue, opts?: PlayOptions): void { playSound(cue, opts); }

// The sound an order makes when it is played: aircraft for air orders, a train for rail, a blast for blown bridges.
export function orderCue(text: string): Cue {
  if (/stuka|air|raf|fighter|paratroop|para/i.test(text)) return 'air';
  if (/rail/i.test(text)) return 'rail';
  if (/blow|demoli/i.test(text)) return 'destroyed';
  return 'order';
}

// A hidden reserve turning over (round 11.4): its own sound once the kit has 'reveal', until then the alarm bell for
// a reserve nobody saw coming and a card slap for one you had found. Played as the card turns, then the stamp.
export function revealCue(hidden: boolean): Cue {
  return 'reveal' in manifest.sounds ? 'reveal' : hidden ? 'alarm' : 'click';
}
export function playReveal(hidden: boolean, delayMs: number): void { play(revealCue(hidden), { delay: delayMs / 1000 }); }

// Tanks and lorries rumble, foot soldiers march.
export function moveCue(world: World, type: string): Cue {
  const t = world.rules.unitTypes[type];
  return t?.exploits || t?.armour || /motor|panzer|armou?r|tank|mech/i.test(type) ? 'move' : 'march';
}

type Snap = { key: string; owners: string; hqs: Record<Side, number>; units: number; side: Side; over: boolean };
let last: Snap | null = null;
let music: 'theme' | 'battle' | null = null;

function snap(world: World, game: GameState): Snap {
  const owners = Object.keys(game.owners).sort().map((k) => `${k}=${game.owners[k]}`).join(',');
  const hq = (side: Side) => liveUnits(game, side).filter((u) => world.rules.unitTypes[u.type].hq && u.inSupply).length;
  const hqs = { german: hq('german'), allied: hq('allied') };
  return { key: world.scenario.id, owners, hqs, units: game.units.filter((u) => u.steps > 0).length, side: game.side, over: game.gameOver };
}

// How hot the fighting is, 0..1, from how many units stand next to an enemy.
function intensityOf(game: GameState): number {
  const g = liveUnits(game, 'german');
  const a = liveUnits(game, 'allied');
  let contact = 0;
  for (const u of g) if (a.some((e) => distance(e.hex, u.hex) === 1)) contact++;
  return Math.min(1, 0.2 + contact / 15);
}

// After a jump (undo, restart, going back a turn): the next frame is a fresh start, with no sounds.
export function quietFrame() { last = null; }

// Called after every render. Plays each board event once, by comparing with the last frame.
export function cueFrame(world: World | null, game: GameState | null, me: Side | null, onStart: boolean, vsComputer: boolean): void {
  if (!world || !game || !me || onStart) {
    if (music !== 'theme' && onStart) { stopAmbience(); startTheme({ loop: true }); music = 'theme'; }
    last = null;
    return;
  }
  if (music !== 'battle') { stopMusic(); startAmbience(intensityOf(game)); music = 'battle'; }
  const now = snap(world, game);
  const was = last;
  last = now;
  if (!was || was.key !== now.key) return;
  if (now.over && !was.over) {
    const g = score(world, game).grade;
    const winner: Side | null = g.startsWith('German') ? 'german' : g.startsWith('Allied') ? 'allied' : null;
    play(!winner || winner === me || !vsComputer ? 'victory' : 'defeat');
    return;
  }
  if (now.units < was.units) play('destroyed', { delay: 0.95 });
  if (now.owners !== was.owners) play('bell', { delay: 1.2 });
  if (now.hqs[me] < was.hqs[me]) play('alarm', { delay: 0.4 });
  if (now.side !== was.side) {
    setIntensity(intensityOf(game));
    if (now.side === me) play('turn');
  }
}
