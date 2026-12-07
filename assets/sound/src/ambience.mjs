// Battlefield ambience: two looping beds (the front, a tank column) and one-shots the sound manager scatters
// at random times and positions (distant guns, a machine gun, radio chatter, an aircraft passing).
import { N, white, pink, brown, osc, env, decay, filter, lp, hp, bp, lp4, mul, gain, sum, mixAt, echo, fade, wander, makeLoop, shape } from './synth.mjs';
import { engine, tracks, shot, radioBand, staticNoise, morse, babble } from './sfx.mjs';

const TAU = Math.PI * 2;

// A heavy gun far away: a soft thump and a long rolling echo off the hills.
function distantGun(r, len, at = 0, size = 1) {
  const n = N(len), x = new Float32Array(n), m = N(len - at);
  const thump = mul(osc(m, (t) => 38 + 25 * Math.exp(-t / 0.06), 'sine'), decay(m, 0.22 * size, 0.004));
  const body = mul(lp(brown(m, r), 220), decay(m, 0.35 * size, 0.006));
  const roll = mul(lp(brown(m, r), 130), mul(decay(m, 1.1 * size, 0.15), wander(m, r, 5, 0.996)));
  mixAt(x, sum(m, gain(thump, 1.2), gain(body, 1.4), gain(roll, 1.6)), at, 1);
  return x;
}

export const AMBIENCE = {
  // The front, far off: wind over open fields and the low, never-quite-stopping grumble of artillery.
  front(r) {
    const len = 23, n = N(len);
    const gust = wander(n, r, 0.25, 0.99995);
    const wind = mul(filter(pink(n, r), 'bp', (t) => 260 + 420 * gust[Math.min(n - 1, N(t))], 0.55), (t) => 0.25 + 0.75 * gust[Math.min(n - 1, N(t))]);
    const grumble = mul(lp4(brown(n, r), 85), (t) => 0.5 + 0.5 * Math.sin(TAU * 0.07 * t + 1) * Math.sin(TAU * 0.023 * t));
    const x = sum(n, gain(lp(wind, 1200), 0.9), gain(grumble, 1.4));
    for (let k = 0; k < 5; k++) mixAt(x, distantGun(r, 3.5, 0, 0.7), r.range(0.5, len - 4), r.range(0.15, 0.35));
    return makeLoop(lp(hp(x, 30), 3500), 3);
  },
  // A column of tanks idling and grinding forward somewhere behind the ridge.
  tanks(r) {
    const len = 15, n = N(len);
    let x = new Float32Array(n);
    for (const [base, body] of [[24, 120], [27.5, 135], [31, 110]]) {
      const w = wander(n, r, 0.4, 0.9998);
      x = sum(n, x, gain(engine(r, len, (t) => base + 4 * w[Math.min(n - 1, N(t))], { body, load: () => 0.7 + 0.3 * r(), rough: 0.18 }), 0.6));
    }
    const clank = gain(lp(tracks(r, len, 11, 1), 1600), 0.2);
    const rumble = gain(lp4(brown(n, r), 70), 0.8);
    return makeLoop(hp(lp(sum(n, x, clank, rumble), 900), 28), 2);
  },
  gun1: (r) => fade(distantGun(r, 3.6, 0.02, 1), 0.005, 0.6),
  gun2: (r) => { const x = distantGun(r, 4.2, 0.02, 1); mixAt(x, distantGun(r, 3.0, 0, 0.8), 0.85, 0.7); return fade(x, 0.005, 0.6); },
  gun3: (r) => { const x = new Float32Array(N(5)); for (const t of [0.02, 0.38, 0.71, 1.15]) mixAt(x, distantGun(r, 3.6, 0, 0.9), t, r.range(0.5, 0.8)); return fade(x, 0.005, 0.8); },
  // A machine gun far away.
  mg(r) {
    const len = 2.4, n = N(len), x = new Float32Array(n);
    const bursts = [[0.02, 7], [0.95, 5]];
    for (const [t0, k] of bursts) for (let i = 0; i < k; i++) mixAt(x, shot(r, 0.95, 0.5), t0 + i * 0.078, 0.6 + 0.3 * r());
    return fade(lp(echo(x, 0.31, 0.35, 0.3), 1800), 0.005, 0.4);
  },
  // Radio chatter: one voice, two voices, morse then a voice. No real words.
  radio1(r) { return chatter(r, 2.4, [[0.15, 1.9, 112, 1]]); },
  radio2(r) { return chatter(r, 3.6, [[0.15, 1.4, 105, 1], [1.85, 1.4, 138, 1.08]]); },
  radio3(r) {
    const len = 3.3, n = N(len);
    const code = morse('QRV K', len, { start: 0.12, f: 700, unit: 0.055 });
    return chatter(r, len, [[1.95, 1.15, 120, 1.05]], code);
  },
  // An aircraft passing high overhead: two engines beating, a slow swell and fade.
  plane(r) {
    const len = 8, n = N(len), mid = 4;
    const dop = (t) => 1 + 0.05 * Math.tanh((mid - t) / 1.3);
    const amp = (t) => Math.exp(-((t - mid) ** 2) / (2 * 1.7 ** 2));
    const eng = (f) => lp(sum(n, osc(n, (t) => f * dop(t), 'saw'), gain(osc(n, (t) => f * 2 * dop(t), 'saw'), 0.3)), 650);
    const x = sum(n, eng(92), gain(eng(94.3), 0.9), gain(lp(pink(n, r), 500), 0.4));
    return fade(filter(mul(x, amp), 'lp', (t) => 350 + 900 * amp(t), 0.7), 0.3, 0.6);
  },
};

// Lines = [[start, duration, voice pitch, speaking rate]]. Squelch opens and closes around each line.
function chatter(r, len, lines, extra) {
  const n = N(len), x = new Float32Array(n);
  if (extra) mixAt(x, gain(extra, 0.2), 0, 1);
  const open = new Float32Array(n);
  for (const [t0, d, f0, rate] of lines) {
    mixAt(x, gain(babble(r, d, { f0, rate }), 1.6), t0, 1);
    mixAt(open, env(N(d + 0.2), [[0, 0], [0.02, 1], [d + 0.05, 1], [d + 0.1, 0]]), t0 - 0.05, 1);
    mixAt(x, mul(white(N(0.13), r), env(N(0.13), [[0, 0.5], [0.13, 0]])), t0 + d + 0.05, 0.45);
  }
  const st = mul(staticNoise(r, len, 0.12), (t) => 0.35 + 0.65 * open[Math.min(n - 1, N(t))]);
  const flutter = (t) => 0.88 + 0.12 * Math.sin(TAU * 5.3 * t) * Math.sin(TAU * 0.7 * t);
  return fade(radioBand(mul(sum(n, x, st), flutter), 2.5), 0.01, 0.15);
}
