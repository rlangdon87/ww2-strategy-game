// Sound effects. Each recipe takes a seeded rng and returns a mono Float32Array or a stereo [L, R] pair.
import {
  SR, N, rng, white, pink, brown, osc, pulses, env, decay, filter, lp, hp, bp, lp4, hp4, modal, mul, gain, shape,
  sum, mixAt, echo, normalize, fade, wander, reverb, pan, midi, cents,
} from './synth.mjs';

const TAU = Math.PI * 2;

// ---------- building blocks ----------
// A short noise burst: the "strike" that excites resonators.
export const strike = (r, dur = 0.002, len = dur, tone = 6000) => {
  const b = new Float32Array(N(len)), s = lp(mul(white(N(dur), r), decay(N(dur), dur / 3, 0.0002)), tone);
  b.set(s.subarray(0, Math.min(s.length, b.length)));
  return b;
};
// Struck object: modes are [ratio, tau, amp] around f0.
export function struck(r, len, f0, modes, { tone = 6000, dur = 0.0015, at = 0, amp = 1 } = {}) {
  const x = new Float32Array(N(len));
  mixAt(x, strike(r, dur, dur, tone), at, amp);
  return modal(x, modes.map(([k, tau, a]) => ({ f: f0 * k, tau, amp: a })));
}
const WOOD = [[1, 0.05, 1], [2.76, 0.025, 0.5], [5.4, 0.012, 0.25], [8.93, 0.007, 0.12]];
const METAL = [[1, 0.09, 1], [1.59, 0.07, 0.7], [2.14, 0.05, 0.6], [2.3, 0.05, 0.5], [2.65, 0.04, 0.4], [3.6, 0.03, 0.3]];

// Brass voice: sawtooth through a filter that opens with loudness, small pitch scoop, late vibrato, breath.
export function brass(r, f, dur, { bright = 1, vib = 1, attack = 0.03, release = 0.08, scoop = 1, level = 1 } = {}) {
  const len = N(dur + release + 0.02), vibOn = Math.min(0.25, dur * 0.5);
  const pitch = (t) => f * (1 - 0.02 * scoop * Math.exp(-t / 0.025)) *
    (1 + 0.0045 * vib * Math.min(1, Math.max(0, (t - vibOn) / 0.2)) * Math.sin(TAU * 5.4 * t));
  const a = env(len, [[0, 0], [attack, 1.12], [attack + 0.05, 1], [dur, 0.92], [dur + release, 0]]);
  const src = sum(len, osc(len, pitch, 'saw'), gain(osc(len, (t) => pitch(t) * 1.003, 'saw'), 0.35));
  const cutoff = (t) => { const i = Math.min(len - 1, N(t)); return f * (1.2 + bright * 5.5 * a[i] * a[i]) + 200; };
  let y = mul(filter(src, 'lp', cutoff, 1.4), a);
  const breath = mul(bp(white(len, r), f * 2.2, 1.2), env(len, [[0, 0], [0.01, 0.06], [0.06, 0.015], [dur, 0.01], [dur + release, 0]]));
  y = shape(sum(len, y, breath), 1.3);
  return gain(y, level);
}

// Gunshot heard at a distance d in [0, 1] (0 close, 1 far).
export function shot(r, d = 0.3, len = 0.6) {
  const n = N(len);
  const crack = hp(mul(white(n, r), decay(n, 0.005, 0.0002)), 1200);
  const body = lp(mul(white(n, r), decay(n, 0.035, 0.0005)), 2200 - 1400 * d);
  const thump = mul(osc(n, (t) => 110 - 60 * Math.min(1, t * 10), 'sine'), decay(n, 0.045, 0.001));
  let x = sum(n, gain(crack, 0.7 * (1 - d) ** 2), body, gain(thump, 0.9));
  x = lp(x, 9000 - 7000 * d);
  return echo(x, 0.07 + 0.05 * d, 0.32, 0.35);
}
// Explosion: crack, falling body, sub thump. size ~1 for a shell, more for an ammunition blast.
export function blast(r, len = 2, size = 1, d = 0) {
  const n = N(len);
  const crack = hp(mul(white(n, r), decay(n, 0.008, 0.0003)), 800);
  const bodyNoise = sum(n, brown(n, r), gain(white(n, r), 0.15));
  const body = mul(filter(bodyNoise, 'lp', (t) => 120 + 2400 * Math.exp(-t / (0.12 * size)) * (1 - 0.7 * d), 0.8), decay(n, 0.35 * size, 0.002));
  const sub = mul(osc(n, (t) => 32 + 50 * Math.exp(-t / 0.08), 'sine'), decay(n, 0.25 * size, 0.003));
  const rumble = mul(lp(brown(n, r), 160), mul(decay(n, 0.9 * size, 0.05), wander(n, r, 8, 0.995)));
  let x = sum(n, gain(crack, 0.5 * (1 - d)), gain(body, 1.4), gain(sub, 1.1), gain(rumble, 1.2));
  return shape(x, 1.6);
}
// Engine: cylinder firing pulses at `rate` (Hz) through an exhaust resonance, plus exhaust noise.
export function engine(r, len, rate, { body = 140, load = () => 1, rough = 0.12 } = {}) {
  const n = N(len), p = pulses(n, rate, r, rough, load);
  const shaped = lp(modal(p, [{ f: body, tau: 0.02, amp: 1 }, { f: body * 2.1, tau: 0.012, amp: 0.5 }, { f: body * 3.3, tau: 0.008, amp: 0.3 }]), 900);
  const exhaust = mul(bp(white(n, r), 500, 0.6), lp(mul(p, 30), 60));
  return sum(n, shaped, gain(exhaust, 0.25));
}
// Track clatter: random metal clicks at `rate` per second.
export function tracks(r, len, rate, amp = 1) {
  const n = N(len), p = pulses(n, rate, r, 0.45, () => 0.4 + 0.6 * r());
  return gain(lp(modal(p, [{ f: 950, tau: 0.03, amp: 1 }, { f: 1530, tau: 0.025, amp: 0.7 }, { f: 2350, tau: 0.02, amp: 0.5 }, { f: 3300, tau: 0.012, amp: 0.3 }]), 4500), amp);
}
// Radio band: what comes out of a 1940 field set.
export function radioBand(x, drive = 3) { return shape(lp4(hp4(x, 420), 2900), drive); }
export function staticNoise(r, len, level = 1) {
  const n = N(len), hiss = bp(white(n, r), 1800, 0.45);
  const crackle = lp(pulses(n, 30, r, 0.95, () => (r() < 0.15 ? r.sign() * r() * 6 : 0)), 3500);
  return gain(sum(n, hiss, crackle), level);
}
// Morse code at ~18 wpm.
const MORSE = { A: '.-', B: '-...', C: '-.-.', D: '-..', E: '.', F: '..-.', G: '--.', H: '....', I: '..', K: '-.-', L: '.-..', M: '--', N: '-.', O: '---', P: '.--.', Q: '--.-', R: '.-.', S: '...', T: '-', U: '..-', V: '...-', W: '.--', X: '-..-', Y: '-.--', Z: '--..' };
export function morse(text, len, { f = 720, unit = 0.065, start = 0 } = {}) {
  const n = N(len), keyed = [];
  let t = start;
  for (const ch of text) {
    if (ch === ' ') { t += unit * 4; continue; }
    for (const s of MORSE[ch] ?? '') { const d = s === '.' ? unit : unit * 3; keyed.push([t, d]); t += d + unit; }
    t += unit * 2;
  }
  const e = new Float32Array(n), ramp = N(0.004);
  for (const [t0, d] of keyed) {
    const a = N(t0), b = N(t0 + d);
    for (let i = a; i < b + ramp && i < n; i++) e[i] = Math.min(1, (i - a) / ramp, (b + ramp - i) / ramp);
  }
  return mul(osc(n, f, 'sine'), e);
}
// Speech-like babble (no real words) for radio chatter: a buzz through moving vowel formants.
const VOWELS = { a: [730, 1090, 2440], e: [530, 1840, 2480], i: [300, 2200, 2950], o: [570, 840, 2410], u: [320, 870, 2240], x: [500, 1450, 2500] };
const CONS = { s: [5000, 1.2, 0.5], sh: [2800, 1.5, 0.5], f: [3800, 0.8, 0.25], t: [3500, 0.8, 0.9], k: [2200, 1, 0.9], p: [1200, 0.7, 0.8], n: [0, 0, 0], m: [0, 0, 0], r: [0, 0, 0] };
export function babble(r, len, { f0 = 115, rate = 1 } = {}) {
  const n = N(len), F = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  const av = new Float32Array(n), an = new Float32Array(n), nf = new Float32Array(n).fill(3000);
  let t = 0.03, prev = VOWELS.x;
  while (t < len - 0.15) {
    const syl = 1 + Math.floor(r() * 3);
    for (let s = 0; s < syl && t < len - 0.12; s++) {
      const c = r() < 0.75 ? r.pick(Object.keys(CONS)) : null, cd = c ? r.range(0.03, 0.065) / rate : 0;
      const v = VOWELS[r.pick(Object.keys(VOWELS))], vd = r.range(0.07, 0.16) / rate;
      const a = N(t), b = N(t + cd), e = Math.min(n, N(t + cd + vd));
      for (let i = a; i < e; i++) {
        const k = Math.min(1, (i - a) / Math.max(1, N(0.04)));
        for (let j = 0; j < 3; j++) F[j][i] = prev[j] + (v[j] - prev[j]) * k;
        if (i < b) {
          const [cf, , ca] = CONS[c];
          if (cf) { an[i] = ca * (c === 't' || c === 'k' || c === 'p' ? Math.exp(-(i - a) / N(0.012)) : 1); nf[i] = cf; av[i] = c === 's' || c === 'sh' || c === 'f' ? 0 : 0.15; }
          else av[i] = 0.45;
        } else {
          const vi = (i - b) / Math.max(1, e - b);
          av[i] = Math.min(1, vi * 8) * Math.min(1, (1 - vi) * 5) * (0.75 + 0.25 * Math.sin(Math.PI * vi));
        }
      }
      prev = v; t += cd + vd;
    }
    t += r.range(0.03, 0.14) / rate;
  }
  const smooth = (x, a) => { let y = 0; for (let i = 0; i < x.length; i++) { y += (x[i] - y) * a; x[i] = y; } return x; };
  smooth(av, 0.004); smooth(an, 0.01);
  for (const f of F) for (let i = 1; i < n; i++) if (!f[i]) f[i] = f[i - 1] || 500;
  const phrase = (t) => f0 * (1.12 - 0.22 * (t / len)) * (1 + 0.04 * Math.sin(TAU * 2.3 * t + 1.3)) * (1 + 0.01 * Math.sin(TAU * 31 * t));
  const glottal = lp(osc(n, phrase, 'saw'), 1600);
  let voiced = new Float32Array(n);
  [[0, 1, 9], [1, 0.55, 11], [2, 0.3, 13]].forEach(([j, g, q]) => { voiced = sum(n, voiced, gain(filter(glottal, 'bp', (tt) => F[j][Math.min(n - 1, N(tt))], q / 2.5 + 3), g)); });
  const noise = filter(white(n, r), 'bp', (tt) => nf[Math.min(n - 1, N(tt))], 1.2);
  return sum(n, mul(voiced, av), gain(mul(noise, an), 0.35));
}

// ---------- the cues ----------
export const SFX = {
  // A bakelite switch: press and release.
  click(r) {
    const len = 0.09, modes = [[1, 0.008, 1], [1.66, 0.005, 0.6], [2.38, 0.003, 0.35], [0.31, 0.012, 0.8]];
    const x = sum(N(len), struck(r, len, 2350, modes), struck(r, len, 2500, modes, { at: 0.034, amp: 0.5 }));
    return fade(x, 0, 0.01);
  },
  // A wooden counter tapped onto the map table.
  select(r) {
    const len = 0.2;
    const x = sum(N(len), struck(r, len, 520, WOOD, { tone: 3500, dur: 0.002 }), gain(struck(r, len, 175, [[1, 0.03, 1], [2.3, 0.015, 0.4]], { tone: 1200 }), 0.6));
    return fade(x, 0, 0.03);
  },
  // Can't do that: two soft, dull knocks.
  denied(r) {
    const len = 0.32, m = [[1, 0.035, 1], [2.1, 0.018, 0.4], [3.9, 0.008, 0.15]];
    const x = sum(N(len), struck(r, len, 165, m, { tone: 900, dur: 0.003 }), struck(r, len, 150, m, { tone: 900, dur: 0.003, at: 0.12, amp: 0.8 }));
    return fade(lp(x, 1500), 0, 0.04);
  },
  // An order goes out: a card slapped on the table, then the teleprinter chatters.
  order(r) {
    const len = 0.62, n = N(len), x = new Float32Array(n);
    const slap = sum(N(0.12), mul(bp(white(N(0.12), r), 1100, 0.6), decay(N(0.12), 0.018, 0.001)), gain(struck(r, 0.12, 125, [[1, 0.03, 1]], { tone: 800 }), 0.5));
    mixAt(x, slap, 0, 2.5);
    let t = 0.13;
    for (let k = 0; k < 8; k++) {
      const clack = sum(N(0.06), struck(r, 0.06, r.range(1700, 1950), METAL.map(([a, tau, g]) => [a, tau * 0.18, g]), { tone: 7000 }), gain(struck(r, 0.06, 420, [[1, 0.01, 1]], { tone: 2000 }), 0.6));
      mixAt(x, clack, t, k === 7 ? 0.5 : 0.32 + 0.12 * r());
      t += r.range(0.036, 0.055);
    }
    const hum = mul(lp(osc(n, 100, 'saw'), 300), env(n, [[0, 0], [0.12, 0], [0.16, 0.05], [0.5, 0.05], [0.6, 0]]));
    return fade(sum(n, x, hum), 0, 0.03);
  },
  // Vehicles move off: engine revs, tracks clatter, then they pull away.
  move(r) {
    const len = 1.7, n = N(len);
    const rate = (t) => 21 + 13 * Math.min(1, t / 0.55) + 1.5 * Math.sin(TAU * 1.3 * t);
    const load = (t) => 0.7 + 0.5 * Math.exp(-((t - 0.35) ** 2) / 0.05);
    const eng = engine(r, len, rate, { body: 130, load: (t) => load(t) * (0.8 + 0.4 * r()) });
    const tr = tracks(r, len, (t) => 7 + 7 * Math.min(1, t / 0.8), 0.22);
    const squeal = mul(osc(n, (t) => 2100 + 150 * Math.sin(TAU * 0.9 * t), 'sine'), mul(wander(n, r, 6, 0.999), 0.02));
    return lp(mul(sum(n, eng, tr, squeal), env(n, [[0, 0], [0.08, 1], [0.9, 1], [1.7, 0]])), 5000);
  },
  // Infantry move: a squad's boots on a gravel road.
  march(r) {
    const len = 1.6, n = N(len), x = new Float32Array(n);
    const step = () => {
      const s = N(0.12), g = mul(white(s, r), sum(s, ...Array.from({ length: 14 }, () => { const e = new Float32Array(s); e[Math.floor(r() * s * 0.7)] = r(); return lp(e, 900); })));
      return sum(s, gain(bp(g, 2200, 0.7), 6), gain(struck(r, 0.12, 95, [[1, 0.03, 1]], { tone: 500 }), 0.5));
    };
    for (let k = 0; k < 4; k++) for (let m = 0; m < 4; m++) mixAt(x, step(), 0.05 + k * 0.42 + r.range(-0.04, 0.04), 0.6 + 0.4 * r());
    const kit = pulses(n, 9, r, 0.8, () => (r() < 0.25 ? r() : 0));
    const clinks = gain(modal(kit, [{ f: 3100, tau: 0.03, amp: 1 }, { f: 4700, tau: 0.02, amp: 0.6 }]), 0.08);
    return fade(lp(mul(sum(n, x, clinks), env(n, [[0, 1], [1.1, 1], [1.6, 0.2]])), 7000), 0.01, 0.15);
  },
  // Air strike: a dive bomber's engine and siren rise, the bomb lands, the plane pulls away.
  air(r) {
    const len = 3.0, n = N(len), impact = 2.05;
    const dive = (t) => Math.min(1, t / 1.9);
    const siren = (t) => (t < impact ? 360 + 470 * dive(t) ** 1.6 : 830 - 260 * Math.min(1, (t - impact) / 0.6));
    const sirenTone = sum(n, osc(n, siren, 'tri'), gain(osc(n, (t) => siren(t) * 1.007, 'tri'), 0.8), gain(osc(n, (t) => siren(t) * 2, 'sine'), 0.25));
    const sirenAmp = env(n, [[0, 0.05], [1.9, 0.9], [impact + 0.15, 0.7], [impact + 0.8, 0]]);
    const prop = (t) => (t < impact ? 85 + 30 * dive(t) : 115 - 20 * Math.min(1, (t - impact) / 0.8));
    const motor = mul(lp(sum(n, osc(n, prop, 'saw'), gain(osc(n, (t) => prop(t) * 1.5, 'saw'), 0.4)), 700), mul(osc(n, 13, 'sine'), 0.08));
    const motorDry = lp(sum(n, osc(n, prop, 'saw'), gain(osc(n, (t) => prop(t) * 1.5, 'saw'), 0.4)), 700);
    const motorAmp = env(n, [[0, 0.1], [1.9, 0.6], [impact + 0.6, 0.35], [len, 0]]);
    const air = mul(bp(pink(n, r), (t) => 600 + 1400 * dive(t), 0.7), env(n, [[0, 0], [1.9, 0.5], [impact, 0.2], [len, 0]]));
    const plane = sum(n, mul(lp(sirenTone, 3000), sirenAmp), mul(sum(n, motorDry, motor), gain(motorAmp, 0.6)), gain(air, 0.25));
    const boom = new Float32Array(n); mixAt(boom, blast(r, len - impact, 1.1, 0.35), impact, 1.6);
    return sum(n, plane, boom);
  },
  // Troops by rail: a steam whistle, then the engine chuffs away.
  rail(r) {
    const len = 2.2, n = N(len);
    const wenv = env(n, [[0, 0], [0.07, 1], [0.75, 0.9], [0.95, 0]]);
    let whistle = new Float32Array(n);
    for (const f of [587, 698, 880]) {
      const tone = (t) => f * (1 - 0.03 * Math.exp(-t / 0.05));
      whistle = sum(n, whistle, osc(n, tone, 'sine'), gain(bp(white(n, r), f, 25), 1.5), gain(osc(n, (t) => tone(t) * 2, 'sine'), 0.15));
    }
    whistle = mul(whistle, wenv);
    const chuff = new Float32Array(n);
    let t = 0.95, gap = 0.36;
    while (t < len - 0.1) { mixAt(chuff, mul(bp(white(N(0.25), r), 900, 0.6), decay(N(0.25), 0.07, 0.006)), t, 0.9); t += gap; gap *= 0.9; }
    const x = sum(n, gain(whistle, 0.35), chuff);
    return reverb(fade(lp(x, 6000), 0.005, 0.2), { room: 0.6, damp: 0.5, wet: 0.18, tail: 0.6 });
  },
  // Attack rolled: dice shaken in a cup, thrown, and bouncing to rest on a wooden table.
  dice(r) {
    const len = 1.0, n = N(len), x = new Float32Array(n);
    const DIE = [[1, 0.012, 1], [1.48, 0.009, 0.7], [2.1, 0.007, 0.5], [2.75, 0.005, 0.35]];
    for (let k = 0; k < 9; k++) mixAt(x, bp(struck(r, 0.03, r.range(2600, 3200), DIE, { tone: 8000 }), 1300, 0.8), r.range(0, 0.3), 0.35 * r());
    for (const off of [0.34, 0.37]) {
      let t = off, g = 1, gap = 0.11;
      while (gap > 0.012 && t < len - 0.05) {
        mixAt(x, struck(r, 0.06, r.range(2700, 3100), DIE, { tone: 9000 }), t, g);
        mixAt(x, struck(r, 0.08, 400, WOOD, { tone: 2500 }), t, 0.35 * g);
        t += gap * r.range(0.8, 1.2); gap *= 0.7; g *= 0.68;
      }
    }
    return fade(x, 0, 0.05);
  },
  // An exchange of fire: rifles, a machine gun burst, a tank gun, a shell landing.
  combat(r) {
    const len = 1.9, n = N(len), L = new Float32Array(n), R = new Float32Array(n);
    const put = (x, t, p, g) => { const [a, b] = pan(x, p); mixAt(L, a, t, g); mixAt(R, b, t, g); };
    for (let k = 0; k < 5; k++) put(shot(r, r.range(0.2, 0.5)), r.range(0, 1.3), r.range(-0.7, 0.7), 0.5);
    for (let k = 0; k < 7; k++) put(shot(r, 0.45, 0.4), 0.18 + k * 0.075 + r.range(0, 0.01), -0.45, 0.42);
    put(blast(r, 1.2, 0.6, 0.2), 0.55, 0.4, 0.9);
    put(blast(r, 1.0, 0.8, 0.45), 1.0, -0.1, 0.8);
    const [l, rr] = reverb(toMonoPair(L, R), { room: 0.55, damp: 0.6, wet: 0.12, dry: 0, tail: 0.3 });
    return [fade(sum(n, L, l), 0, 0.15), fade(sum(n, R, rr), 0, 0.15)];
  },
  // Combat result: a rubber stamp comes down on the report.
  stamp(r) {
    const len = 0.4, n = N(len);
    const thud = mul(osc(n, (t) => 70 + 45 * Math.exp(-t / 0.02), 'sine'), decay(n, 0.06, 0.001));
    const desk = struck(r, len, 160, [[1, 0.05, 1], [2.6, 0.03, 0.5], [4.4, 0.012, 0.3]], { tone: 1800, dur: 0.003 });
    const paper = mul(bp(white(n, r), 1500, 0.7), decay(n, 0.014, 0.0008));
    return fade(sum(n, gain(thud, 1.2), desk, gain(paper, 0.6)), 0, 0.05);
  },
  // A unit destroyed: a heavy blast, debris falling, a small secondary explosion.
  destroyed(r) {
    const len = 2.6, n = N(len), x = blast(r, len, 1.6, 0);
    const deb = pulses(n, (t) => (t < 0.25 ? 0.1 : 40 * Math.exp(-(t - 0.25) / 0.5)), r, 0.9, () => r() * r());
    const debris = gain(lp(modal(deb, [{ f: 1300, tau: 0.02, amp: 1 }, { f: 2100, tau: 0.015, amp: 0.6 }, { f: 3400, tau: 0.01, amp: 0.4 }, { f: 600, tau: 0.03, amp: 0.6 }]), 5000), 0.18);
    const pop = new Float32Array(n); mixAt(pop, blast(r, 1.0, 0.35, 0.3), 1.05, 0.35);
    const mono = sum(n, x, debris, pop);
    return reverb(fade(mono, 0, 0.3), { room: 0.75, damp: 0.6, wet: 0.14, tail: 0.8 });
  },
  // A city changes hands: two church bells, "ding-dong".
  bell(r) {
    const len = 3.6, n = N(len);
    const BELL = [[0.5, 1.9, 0.5], [1, 1.2, 0.8], [1.19, 0.9, 0.55], [1.5, 0.7, 0.4], [2, 0.75, 1], [2.51, 0.4, 0.35], [2.66, 0.35, 0.3], [3.01, 0.3, 0.3], [4.17, 0.18, 0.2], [5.43, 0.12, 0.12]];
    const ring = (f0, at, a) => struck(r, len, f0, BELL, { tone: 9000, dur: 0.004, at, amp: a });
    const x = sum(n, ring(midi(76) / 2, 0, 1), ring(midi(72) / 2, 0.62, 0.85));
    return reverb(fade(x, 0, 0.5), { room: 0.8, damp: 0.35, wet: 0.22, tail: 0.6 });
  },
  // HQ lost or cut off: an electric alarm bell, two short rings.
  alarm(r) {
    const len = 1.35, n = N(len);
    const gate = env(n, [[0, 0], [0.005, 1], [0.42, 1], [0.425, 0], [0.62, 0], [0.625, 1], [1.05, 1], [1.055, 0]]);
    const hammer = mul(pulses(n, 23, r, 0.05, () => 0.8 + 0.2 * r()), gate);
    const bellModes = [[1, 0.25, 1], [2.52, 0.12, 0.6], [4.1, 0.07, 0.4], [5.9, 0.04, 0.25]].map(([k, tau, a]) => ({ f: 1180 * k, tau, amp: a }));
    const ring = modal(lp(hammer, 7000), bellModes);
    const buzz = gain(hp(mul(white(n, r), lp(hammer, 400)), 2500), 0.15);
    return fade(sum(n, ring, buzz), 0, 0.2);
  },
  // Your turn: a short bugle call.
  turn(r) {
    const notes = [[67, 0, 0.13], [72, 0.15, 0.13], [76, 0.3, 0.28], [72, 0.62, 0.12], [76, 0.76, 0.12], [79, 0.9, 0.62]];
    const len = 2.1, x = new Float32Array(N(len));
    for (const [m, t, d] of notes) mixAt(x, brass(r, midi(m - 2), d, { bright: 1.15, vib: d > 0.4 ? 1 : 0, attack: 0.022, release: 0.06 }), t, 1);
    return reverb(fade(hp(x, 180), 0, 0.2), { room: 0.7, damp: 0.5, wet: 0.24, tail: 0.9 });
  },
  // Enemy turn starts: a burst of radio static, a squelch, a few morse letters.
  radio(r) {
    const len = 1.7, n = N(len);
    const st = mul(staticNoise(r, len, 1), env(n, [[0, 0], [0.12, 0.8], [0.22, 0.25], [1.25, 0.2], [1.45, 0.7], [1.6, 0]]));
    const squelch = new Float32Array(n); mixAt(squelch, mul(white(N(0.01), r), 0.8), 0.22, 1);
    const code = morse('KR', len, { start: 0.32, f: 760, unit: 0.06 });
    return fade(radioBand(sum(n, gain(st, 0.7), squelch, gain(code, 0.3)), 2), 0.005, 0.08);
  },
};

function toMonoPair(L, R) { const y = new Float32Array(L.length); for (let i = 0; i < L.length; i++) y[i] = (L[i] + R[i]) * 0.5; return y; }

export { rng, SR };
