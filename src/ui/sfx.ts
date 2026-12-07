// Sound cues for the screens (round 10.5c). The sound kit itself comes from the sound thread (src/audio/ once it
// lands); until then this shim keeps the player's volume and mute choice so the Menu slider already works, and
// play() is silent. Rob's rule: sound is ON at low volume by default, until the player turns it off.
export type Cue = 'order' | 'dice' | 'stamp' | 'bell' | 'alarm' | 'radio';

const KEY = 'ww2-sound';
const DEFAULT = { volume: 0.25, muted: false };
function read(): { volume: number; muted: boolean } {
  try { const s = JSON.parse(localStorage.getItem(KEY) ?? 'null'); if (s && typeof s.volume === 'number') return { volume: Math.max(0, Math.min(1, s.volume)), muted: !!s.muted }; } catch { /* blocked */ }
  return { ...DEFAULT };
}
function write(s: { volume: number; muted: boolean }) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* blocked */ } }

export const getVolume = () => read().volume;
export const isMuted = () => read().muted;
export function setVolume(v: number) { write({ ...read(), volume: Math.max(0, Math.min(1, v)) }); }
export function setMuted(m: boolean) { write({ ...read(), muted: m }); }

// Played at the moment it happens. Silent until the sound kit is wired in.
export function play(_cue: Cue): void { /* wired to src/audio when it lands */ }
