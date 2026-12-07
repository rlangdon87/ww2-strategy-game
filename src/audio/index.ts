// Sound manager. The one module the game calls for sound: effects, the main theme, and battlefield ambience.
//
//   import { play, startTheme, startAmbience } from '../audio';
//   play('order');                  // an effect (names: SOUND_NAMES, files and notes: assets/sound/README.md)
//   play('combat', { pan: -0.4 });  // optional volume (0..1), pan (-1 left .. 1 right), rate, delay (s)
//   startTheme();                   // title screen music (plays once; { loop: true } repeats with a pause)
//   startAmbience(0.3);             // battlefield bed + scattered distant guns, radio, aircraft; 0..1 intensity
//   setIntensity(0.8);              // heavier fighting: more guns, the tank column louder
//   stopMusic(); stopAmbience(); stopAll();
//
// Rules it keeps:
// - Silent until the player's first click, tap or key (the browser rule). Effects asked for before that are
//   dropped; music and ambience asked for before that start on the first click.
// - On at low volume by default (Rob's decision). Volume and mute are saved in localStorage ('ww2-sound').
// - Safe anywhere: in Node, tests or a browser without Web Audio every call quietly does nothing.
// - Pauses when the tab is hidden.
import manifest from '../../assets/sound/sounds.json';

export type Bus = 'sfx' | 'music' | 'ambience';
type Entry = { file: string; bus: Bus; gain: number; duration: number; loop: boolean };
const SOUNDS = manifest.sounds as Record<string, Entry>;

/** Every sound in the kit, by name. */
export type SoundName = keyof typeof manifest.sounds;
export const SOUND_NAMES = Object.keys(SOUNDS) as SoundName[];
/** The effects and stings meant for play(); the rest are music and ambience the manager runs itself. */
export const EFFECTS = SOUND_NAMES.filter((n) => SOUNDS[n].bus === 'sfx' || n === 'victory' || n === 'defeat');

export const DEFAULT_VOLUME = 0.35;
const KEY = 'ww2-sound';
type Settings = { volume: number; muted: boolean; music: number; sfx: number; ambience: number };
const DEFAULTS: Settings = { volume: DEFAULT_VOLUME, muted: false, music: 0.8, sfx: 1, ambience: 0.8 };

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);
let settings: Settings | null = null;
function cfg(): Settings {
  if (settings) return settings;
  settings = { ...DEFAULTS };
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null;
    if (raw) {
      const s = JSON.parse(raw) ?? {};
      for (const k of ['volume', 'music', 'sfx', 'ambience'] as const) if (typeof s[k] === 'number') settings[k] = clamp01(s[k]);
      if (typeof s.muted === 'boolean') settings.muted = s.muted;
    }
  } catch { /* blocked or corrupt: defaults */ }
  return settings;
}
function save() {
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(KEY, JSON.stringify(cfg())); } catch { /* blocked */ }
  applyGains();
  for (const f of listeners) { try { f(); } catch { /* a listener's own problem */ } }
}
const listeners = new Set<() => void>();
/** Call `f` whenever volume or mute changes (to keep a slider in step). Returns an unsubscribe function. */
export function onChange(f: () => void): () => void { listeners.add(f); return () => listeners.delete(f); }

export function getVolume(): number { return cfg().volume; }
export function setVolume(v: number): void { cfg().volume = clamp01(v); if (cfg().volume > 0 && cfg().muted) cfg().muted = false; save(); }
export function isMuted(): boolean { return cfg().muted; }
export function setMuted(m: boolean): void { cfg().muted = !!m; save(); }
export function toggleMuted(): boolean { setMuted(!isMuted()); return isMuted(); }
/** Per-channel levels (0..1) under the main volume, for an optional advanced menu. */
export function getBusVolume(b: Bus): number { return cfg()[b]; }
export function setBusVolume(b: Bus, v: number): void { cfg()[b] = clamp01(v); save(); }

// ---------- Web Audio plumbing ----------
type Ctx = AudioContext;
const AC: (new () => Ctx) | undefined = typeof window !== 'undefined' ? (window.AudioContext ?? (window as any).webkitAudioContext) : undefined;
let ctx: Ctx | null = null;
let unlocked = false;
let master: GainNode | null = null;
const buses: Partial<Record<Bus, GainNode>> = {};
const duck: Partial<Record<Bus, GainNode>> = {};

const urlOf = (name: string) => new URL(`../../assets/sound/${name}.mp3`, import.meta.url).href;

function applyGains() {
  if (!ctx || !master) return;
  const s = cfg(), t = ctx.currentTime;
  master.gain.setTargetAtTime(s.muted ? 0 : s.volume, t, 0.03);
  for (const b of ['sfx', 'music', 'ambience'] as const) buses[b]?.gain.setTargetAtTime(s[b], t, 0.03);
}
function build(): boolean {
  if (ctx) return true;
  if (!AC) return false;
  try { ctx = new AC(); } catch { return false; }
  master = ctx.createGain();
  master.connect(ctx.destination);
  for (const b of ['sfx', 'music', 'ambience'] as const) {
    const g = ctx.createGain(), d = ctx.createGain();
    g.connect(d).connect(master);
    buses[b] = g; duck[b] = d;
  }
  applyGains();
  return true;
}
function unlock() {
  if (!build() || !ctx) return;
  if (!unlocked) {
    unlocked = true;
    try { // Older iOS needs a sound started inside the gesture.
      const s = ctx.createBufferSource(); s.buffer = ctx.createBuffer(1, 1, 22050); s.connect(ctx.destination); s.start(0);
    } catch { /* fine */ }
    setTimeout(preloadEffects, 300);
    if (wantMusic) { const w = wantMusic; wantMusic = null; startTheme(w); }
    if (wantAmbience !== null) { const w = wantAmbience; wantAmbience = null; startAmbience(w); }
  }
  if (ctx.state !== 'running' && !hidden()) ctx.resume().catch(() => { /* try again on the next gesture */ });
  if (ctx.state === 'running') removeGestureListeners();
}
const GESTURES = ['pointerdown', 'pointerup', 'touchend', 'keydown', 'click'] as const;
function removeGestureListeners() { for (const e of GESTURES) window.removeEventListener(e, unlock, true); }
const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';
if (AC && typeof window !== 'undefined') {
  for (const e of GESTURES) window.addEventListener(e, unlock, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => {
    if (!ctx || !unlocked) return;
    if (hidden()) ctx.suspend().catch(() => {});
    else ctx.resume().catch(() => {});
  });
}

// The build inlines the smallest files as data: URLs. Decode those here rather than fetch them, because some
// hosts (a Claude page, for one) block fetch() of data: URLs.
function bytes(url: string): Promise<ArrayBuffer> {
  if (url.startsWith('data:')) {
    const bin = atob(url.slice(url.indexOf(',') + 1)), a = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
    return Promise.resolve(a.buffer);
  }
  return fetch(url).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))));
}
const cache = new Map<string, Promise<AudioBuffer | null>>();
function load(name: string): Promise<AudioBuffer | null> {
  let p = cache.get(name);
  if (!p) {
    p = bytes(urlOf(name))
      .then((ab) => new Promise<AudioBuffer>((res, rej) => ctx!.decodeAudioData(ab, res, rej)))
      .catch(() => { cache.delete(name); return null; });
    cache.set(name, p);
  }
  return p;
}
/** Fetch the effects ahead of time (about 170 KB). Runs by itself shortly after the first click. */
export function preloadEffects(): void { if (ctx) for (const n of EFFECTS) load(n); }

// ---------- effects ----------
const VARY = new Set(['click', 'select', 'denied', 'march', 'dice', 'stamp', 'order']);
const MAX_VOICES = 14;
const live = new Set<AudioBufferSourceNode>();
const lastAt = new Map<string, number>();
function silenceVoices() { for (const s of live) { try { s.stop(); } catch { /* already stopped */ } } live.clear(); }

export type PlayOptions = { volume?: number; pan?: number; rate?: number; delay?: number };
/** Play a sound effect or sting by name. Unknown names, muted, or before the first click: nothing happens. */
export function play(name: SoundName | string, opts: PlayOptions = {}): void {
  const e = SOUNDS[name];
  if (!e || !ctx || !unlocked) return;
  const s = cfg();
  if (s.muted || s.volume <= 0) return;
  const asked = ctx.currentTime;
  if ((lastAt.get(name) ?? -1) > asked - 0.06) return; // the same cue twice in a blink: once is enough
  lastAt.set(name, asked);
  if (live.size >= MAX_VOICES) return;
  load(name).then((buf) => {
    if (!buf || !ctx) return;
    const late = ctx.currentTime - asked;
    if (e.bus === 'sfx' && e.duration < 1.2 && late > 0.3) return; // a click that arrives late is worse than none
    output(buf, e, opts);
    if (e.bus === 'music') duckFor(['music', 'ambience'], buf.duration);
  });
}
function output(buf: AudioBuffer, e: Entry, opts: PlayOptions, dest?: AudioNode): AudioBufferSourceNode | null {
  if (!ctx) return null;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.playbackRate.value = opts.rate ?? (VARY.has(e.file.replace('.mp3', '')) ? 1 + (Math.random() * 2 - 1) * 0.03 : 1);
  const g = ctx.createGain();
  g.gain.value = e.gain * clamp01(opts.volume ?? 1);
  let node: AudioNode = src.connect(g);
  if (opts.pan && typeof ctx.createStereoPanner === 'function') {
    const p = ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, opts.pan));
    node = node.connect(p);
  }
  node.connect(dest ?? buses[e.bus]!);
  live.add(src);
  src.onended = () => live.delete(src);
  src.start(ctx.currentTime + Math.max(0, opts.delay ?? 0));
  return src;
}
function duckFor(which: Bus[], seconds: number) {
  if (!ctx) return;
  const t = ctx.currentTime;
  for (const b of which) {
    const d = duck[b]; if (!d) continue;
    d.gain.cancelScheduledValues(t);
    d.gain.setTargetAtTime(0.3, t, 0.15);
    d.gain.setTargetAtTime(1, t + seconds, 0.8);
  }
}

// ---------- music ----------
let wantMusic: { loop?: boolean } | null = null;
let music: { src: AudioBufferSourceNode; gain: GainNode } | null = null;
let pendingLoop: ReturnType<typeof setTimeout> | null = null;
let musicToken = 0;
/** Start the main theme (about 48 s). With { loop: true } it plays again after a 20 s pause until stopMusic(). */
export function startTheme(opts: { loop?: boolean } = {}): void {
  if (!ctx || !unlocked) { if (AC) wantMusic = opts; return; }
  if (music || pendingLoop) return;
  const token = ++musicToken;
  load('theme').then((buf) => {
    if (!buf || !ctx || token !== musicToken || music) return;
    const g = ctx.createGain();
    g.connect(buses.music!);
    const src = output(buf, SOUNDS.theme, { rate: 1 }, g);
    if (!src) return;
    live.delete(src); // music is not an effect voice
    music = { src, gain: g };
    src.onended = () => {
      if (music?.src !== src) return;
      music = null;
      if (opts.loop && token === musicToken) pendingLoop = setTimeout(() => { pendingLoop = null; if (token === musicToken) startTheme(opts); }, 20000);
    };
  });
}
export function stopMusic(fadeSeconds = 1.5): void {
  wantMusic = null;
  musicToken++;
  if (pendingLoop) { clearTimeout(pendingLoop); pendingLoop = null; }
  if (!music || !ctx) { music = null; return; }
  const { src, gain } = music, t = ctx.currentTime;
  music = null;
  gain.gain.setValueAtTime(gain.gain.value, t);
  gain.gain.linearRampToValueAtTime(0, t + fadeSeconds);
  try { src.stop(t + fadeSeconds + 0.05); } catch { /* already stopped */ }
}

// ---------- ambience ----------
// Two looping beds (crossfaded, so the loop point never clicks) and one-shots scattered at random.
const XF = 2.5, PAD = 0.06;
const curve = (up: boolean) => Float32Array.from({ length: 32 }, (_, i) => (up ? Math.sin : Math.cos)(((i / 31) * Math.PI) / 2));
class Bed {
  gain: GainNode; next = 0; timer: ReturnType<typeof setTimeout> | null = null; on = true; srcs = new Set<AudioBufferSourceNode>();
  constructor(private name: string, private c: Ctx, level: number) { this.gain = c.createGain(); this.gain.gain.value = level; this.gain.connect(buses.ambience!); }
  start() { load(this.name).then((b) => { if (b && this.on) { this.next = this.c.currentTime + 0.05; this.schedule(b, true); } }); }
  private schedule(buf: AudioBuffer, first: boolean) {
    if (!this.on) return;
    const c = this.c, when = Math.max(this.next, c.currentTime + 0.05), dur = buf.duration - PAD * 2;
    const src = c.createBufferSource(), g = c.createGain();
    src.buffer = buf;
    g.gain.setValueAtTime(0, when);
    g.gain.setValueCurveAtTime(curve(true), when, first ? 2 : XF);
    g.gain.setValueCurveAtTime(curve(false), when + dur - XF, XF);
    src.connect(g).connect(this.gain);
    src.start(when, PAD);
    src.stop(when + dur);
    this.srcs.add(src);
    src.onended = () => this.srcs.delete(src);
    this.next = when + dur - XF;
    this.timer = setTimeout(() => this.schedule(buf, false), Math.max(0, (this.next - c.currentTime - 1) * 1000));
  }
  level(v: number) { this.gain.gain.setTargetAtTime(v, this.c.currentTime, 1.5); }
  stop(fade: number) {
    this.on = false;
    if (this.timer) clearTimeout(this.timer);
    const t = this.c.currentTime;
    this.gain.gain.cancelScheduledValues(t);
    this.gain.gain.setValueAtTime(this.gain.gain.value, t);
    this.gain.gain.linearRampToValueAtTime(0, t + fade);
    for (const s of this.srcs) { try { s.stop(t + fade + 0.05); } catch { /* done */ } }
  }
}
type Scatter = { names: SoundName[]; every: [number, number]; busy: [number, number]; min?: number; vol: [number, number] };
const SCATTER: Scatter[] = [
  { names: ['gun1', 'gun2', 'gun3'], every: [9, 24], busy: [3, 9], vol: [0.5, 1] },
  { names: ['mg'], every: [40, 90], busy: [12, 30], min: 0.3, vol: [0.5, 0.9] },
  { names: ['radio1', 'radio2', 'radio3'], every: [20, 50], busy: [14, 30], vol: [0.6, 1] },
  { names: ['plane'], every: [70, 150], busy: [45, 90], vol: [0.6, 1] },
];
let amb: { front: Bed; tanks: Bed; timers: Set<ReturnType<typeof setTimeout>> } | null = null;
let wantAmbience: number | null = null;
let intensity = 0.3;
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const tanksLevel = () => 0.15 + 0.85 * intensity;
function scatter(s: Scatter) {
  if (!amb) return;
  const lerp = (k: 0 | 1) => s.every[k] + (s.busy[k] - s.every[k]) * intensity;
  const id = setTimeout(() => {
    amb?.timers.delete(id);
    if (!amb) return;
    if (!hidden() && intensity >= (s.min ?? 0)) play(s.names[Math.floor(Math.random() * s.names.length)], { pan: rand(-0.85, 0.85), volume: rand(...s.vol) });
    scatter(s);
  }, rand(lerp(0), lerp(1)) * 1000);
  amb.timers.add(id);
}
/** Start the battlefield ambience. level 0 = a quiet front .. 1 = heavy fighting (can be changed later). */
export function startAmbience(level = intensity): void {
  intensity = clamp01(level);
  if (!ctx || !unlocked) { if (AC) wantAmbience = intensity; return; }
  if (amb) { setIntensity(intensity); return; }
  amb = { front: new Bed('front', ctx, 1), tanks: new Bed('tanks', ctx, tanksLevel()), timers: new Set() };
  amb.front.start(); amb.tanks.start();
  for (const s of SCATTER) { load(s.names[0]); scatter(s); }
}
export function setIntensity(level: number): void {
  intensity = clamp01(level);
  if (wantAmbience !== null) wantAmbience = intensity;
  amb?.tanks.level(tanksLevel());
}
export function stopAmbience(fadeSeconds = 2): void {
  wantAmbience = null;
  if (!amb) return;
  for (const t of amb.timers) clearTimeout(t);
  amb.front.stop(fadeSeconds); amb.tanks.stop(fadeSeconds);
  amb = null;
}
/** Stop everything at once (leaving a battle, resetting). */
export function stopAll(): void { stopMusic(0.3); stopAmbience(0.3); silenceVoices(); }
/** True once the player has clicked and sound can play. */
export function isReady(): boolean { return !!ctx && unlocked; }
