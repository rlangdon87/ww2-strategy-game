// A tiny offline synthesiser: every sound in assets/sound is built from these functions, from scratch.
// No samples or recordings are used. Mono buffers are Float32Array at SR; stereo is [left, right].
// Everything is deterministic: randomness comes from rng(seed), so a rebuild gives the same files.

export const SR = 44100;
export const N = (s) => Math.max(0, Math.round(s * SR));
export const buf = (s) => new Float32Array(N(s));
const TAU = Math.PI * 2;

// mulberry32: small, fast, seedable.
export function rng(seed) {
  let a = seed >>> 0;
  const r = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  r.range = (lo, hi) => lo + (hi - lo) * r();
  r.pick = (arr) => arr[Math.floor(r() * arr.length)];
  r.sign = () => (r() < 0.5 ? -1 : 1);
  return r;
}

export const midi = (m) => 440 * Math.pow(2, (m - 69) / 12);
export const db = (d) => Math.pow(10, d / 20);
export const cents = (c) => Math.pow(2, c / 1200);

// ---------- sources ----------
export function white(len, r) {
  const b = new Float32Array(len);
  for (let i = 0; i < len; i++) b[i] = r() * 2 - 1;
  return b;
}
export function pink(len, r) {
  // Paul Kellet's refined pink filter.
  const b = new Float32Array(len);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < len; i++) {
    const w = r() * 2 - 1;
    b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.969 * b2 + w * 0.153852; b3 = 0.8665 * b3 + w * 0.3104856;
    b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
    b[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
    b6 = w * 0.115926;
  }
  return b;
}
export function brown(len, r) {
  const b = new Float32Array(len);
  let y = 0;
  for (let i = 0; i < len; i++) { y = (y + 0.02 * (r() * 2 - 1)) / 1.02; b[i] = y * 3.5; }
  return b;
}

// A value that may be a number, a Float32Array (per sample) or a function of time in seconds.
const at = (v, i) => (typeof v === 'number' ? v : typeof v === 'function' ? v(i / SR) : v[Math.min(i, v.length - 1)]);

function blep(t, dt) {
  if (t < dt) { const x = t / dt; return x + x - x * x - 1; }
  if (t > 1 - dt) { const x = (t - 1) / dt; return x * x + x + x + 1; }
  return 0;
}
// Band-limited oscillator. type: sine | saw | square | tri. freq may vary over time.
export function osc(len, freq, type = 'sine', phase0 = 0, pw = 0.5) {
  const b = new Float32Array(len);
  let p = phase0, triY = 0;
  for (let i = 0; i < len; i++) {
    const f = at(freq, i), dt = f / SR;
    let v;
    if (type === 'sine') v = Math.sin(TAU * p);
    else if (type === 'saw') v = 2 * p - 1 - blep(p, dt);
    else {
      const p2 = (p + 1 - pw) % 1;
      v = (2 * p - 1 - blep(p, dt)) - (2 * p2 - 1 - blep(p2, dt));
      if (type === 'tri') { triY = triY * 0.999 + v * 4 * dt; v = triY; }
    }
    b[i] = v;
    p += dt; if (p >= 1) p -= Math.floor(p);
  }
  return b;
}

// Pulse train: one impulse per period (with optional jitter), for engines, rattles, hammer strikes.
export function pulses(len, rate, r, jitter = 0, amp = () => 1) {
  const b = new Float32Array(len);
  let next = 0;
  while (next < len) {
    const i = Math.floor(next);
    b[i] += at(amp, i);
    const f = Math.max(0.1, at(rate, i));
    next += (SR / f) * (1 + jitter * (r() * 2 - 1));
  }
  return b;
}

// ---------- envelopes ----------
// Breakpoints [[t, v], ...], linear between points; holds the last value.
export function env(len, pts) {
  const b = new Float32Array(len);
  let k = 0;
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    while (k < pts.length - 2 && t > pts[k + 1][0]) k++;
    const [t0, v0] = pts[k], [t1, v1] = pts[Math.min(k + 1, pts.length - 1)];
    b[i] = t <= t0 ? v0 : t >= t1 ? v1 : v0 + ((v1 - v0) * (t - t0)) / (t1 - t0);
  }
  return b;
}
// Fast attack, exponential decay with time constant tau (seconds).
export function decay(len, tau, attack = 0.002, delay = 0) {
  const b = new Float32Array(len);
  const a = N(attack), d0 = N(delay);
  for (let i = d0; i < len; i++) {
    const j = i - d0;
    b[i] = (j < a ? j / Math.max(1, a) : 1) * Math.exp(-Math.max(0, j - a) / (tau * SR));
  }
  return b;
}
export function adsr(len, a, d, s, rel, hold) {
  return env(len, [[0, 0], [a, 1], [a + d, s], [Math.max(a + d, hold), s], [Math.max(a + d, hold) + rel, 0]]);
}

// ---------- filters ----------
function coefs(type, f, q, gainDb) {
  f = Math.min(Math.max(f, 10), SR * 0.49);
  const w = (TAU * f) / SR, cw = Math.cos(w), sw = Math.sin(w), alpha = sw / (2 * q);
  const A = Math.pow(10, gainDb / 40);
  let b0, b1, b2, a0, a1, a2;
  switch (type) {
    case 'lp': b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = b0; a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha; break;
    case 'hp': b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = b0; a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha; break;
    case 'bp': b0 = alpha; b1 = 0; b2 = -alpha; a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha; break;
    case 'notch': b0 = 1; b1 = -2 * cw; b2 = 1; a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha; break;
    case 'peak': b0 = 1 + alpha * A; b1 = -2 * cw; b2 = 1 - alpha * A; a0 = 1 + alpha / A; a1 = -2 * cw; a2 = 1 - alpha / A; break;
    case 'lowshelf': {
      const s = 2 * Math.sqrt(A) * alpha;
      b0 = A * (A + 1 - (A - 1) * cw + s); b1 = 2 * A * (A - 1 - (A + 1) * cw); b2 = A * (A + 1 - (A - 1) * cw - s);
      a0 = A + 1 + (A - 1) * cw + s; a1 = -2 * (A - 1 + (A + 1) * cw); a2 = A + 1 + (A - 1) * cw - s; break;
    }
    case 'highshelf': {
      const s = 2 * Math.sqrt(A) * alpha;
      b0 = A * (A + 1 + (A - 1) * cw + s); b1 = -2 * A * (A - 1 + (A + 1) * cw); b2 = A * (A + 1 + (A - 1) * cw - s);
      a0 = A + 1 - (A - 1) * cw + s; a1 = 2 * (A - 1 - (A + 1) * cw); a2 = A + 1 - (A - 1) * cw - s; break;
    }
    default: throw new Error('filter ' + type);
  }
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}
// RBJ biquad. f and q may vary over time (coefficients are refreshed every 16 samples).
export function filter(x, type, f, q = 0.707, gainDb = 0) {
  const y = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0, c = coefs(type, at(f, 0), at(q, 0), gainDb);
  const varying = typeof f !== 'number' || typeof q !== 'number';
  for (let i = 0; i < x.length; i++) {
    if (varying && (i & 15) === 0) c = coefs(type, at(f, i), at(q, i), gainDb);
    const v = c[0] * x[i] + c[1] * x1 + c[2] * x2 - c[3] * y1 - c[4] * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}
export const lp = (x, f, q) => filter(x, 'lp', f, q);
export const hp = (x, f, q) => filter(x, 'hp', f, q);
export const bp = (x, f, q) => filter(x, 'bp', f, q);
// Steeper: two biquads in series.
export const lp4 = (x, f, q = 0.707) => lp(lp(x, f, q), f, q);
export const hp4 = (x, f, q = 0.707) => hp(hp(x, f, q), f, q);

// Modal resonator bank: excite with an impulse or a short burst to get wood, metal, bells, dice.
// modes: [{ f, tau (s), amp }]
export function modal(exc, modes) {
  const y = new Float32Array(exc.length);
  for (const m of modes) {
    if (m.f >= SR * 0.48) continue;
    const r = Math.exp(-1 / (m.tau * SR)), w = (TAU * m.f) / SR;
    const a1 = 2 * r * Math.cos(w), a2 = -r * r, g = (m.amp ?? 1) * Math.sin(w);
    let y1 = 0, y2 = 0;
    for (let i = 0; i < exc.length; i++) {
      const v = g * exc[i] + a1 * y1 + a2 * y2;
      y2 = y1; y1 = v; y[i] += v;
    }
  }
  return y;
}

// ---------- shaping and mixing ----------
export function mul(x, e) { const y = new Float32Array(x.length); for (let i = 0; i < x.length; i++) y[i] = x[i] * at(e, i); return y; }
export function gain(x, g) { for (let i = 0; i < x.length; i++) x[i] *= g; return x; }
export function shape(x, drive = 1) { const y = new Float32Array(x.length), k = Math.tanh(drive); for (let i = 0; i < x.length; i++) y[i] = Math.tanh(x[i] * drive) / k; return y; }
export function sum(len, ...parts) { const y = new Float32Array(len); for (const p of parts) for (let i = 0; i < Math.min(len, p.length); i++) y[i] += p[i]; return y; }
// Add src into dst at time t (seconds) with gain g.
export function mixAt(dst, src, t, g = 1) {
  const o = N(t);
  for (let i = 0; i < src.length; i++) { const j = o + i; if (j >= 0 && j < dst.length) dst[j] += src[i] * g; }
  return dst;
}
// Feedback echo: y = x + fb * (lowpassed) y delayed by s seconds. lpf in (0, 1]: 1 = no darkening.
export function echo(x, s, fb = 0.4, lpf = 1, extra = 0) {
  const d = Math.max(1, N(s)), y = new Float32Array(x.length + N(extra));
  let st = 0;
  for (let i = 0; i < y.length; i++) {
    let v = i >= d ? y[i - d] : 0;
    st += (v - st) * lpf; v = st;
    y[i] = (i < x.length ? x[i] : 0) + v * fb;
  }
  return y;
}
export function peak(x) { let m = 0; for (let i = 0; i < x.length; i++) m = Math.max(m, Math.abs(x[i])); return m; }
export function rms(x) { let s = 0; for (let i = 0; i < x.length; i++) s += x[i] * x[i]; return Math.sqrt(s / Math.max(1, x.length)); }
export function normalize(x, to = 0.9) { const p = peak(x) || 1; return gain(x, to / p); }
export function fade(x, inS = 0.003, outS = 0.01) {
  const a = N(inS), b = N(outS), n = x.length;
  for (let i = 0; i < a && i < n; i++) x[i] *= i / a;
  for (let i = 0; i < b && i < n; i++) x[n - 1 - i] *= i / b;
  return x;
}
export function dcBlock(x) { const y = new Float32Array(x.length); let x1 = 0, y1 = 0; for (let i = 0; i < x.length; i++) { y1 = x[i] - x1 + 0.9995 * y1; x1 = x[i]; y[i] = y1; } return y; }
// Trim trailing near-silence (keeps a short tail) so files stay small.
export function trimTail(x, thresholdDb = -60, keep = 0.05) {
  const th = db(thresholdDb); let end = x.length - 1;
  while (end > 0 && Math.abs(x[end]) < th) end--;
  return fade(x.slice(0, Math.min(x.length, end + N(keep))), 0, keep);
}
// Turn a buffer into a seamless loop: the last xf seconds are crossfaded (equal power) into the start.
export function makeLoop(x, xf) {
  const n = N(xf), out = x.slice(0, x.length - n);
  for (let i = 0; i < n; i++) {
    const t = i / n, a = Math.sin((t * Math.PI) / 2), b = Math.cos((t * Math.PI) / 2);
    out[i] = out[i] * a + x[x.length - n + i] * b;
  }
  return out;
}
// Slowly wandering control signal in [0, 1], for wind, engine load, rumble.
export function wander(len, r, rateHz = 0.3, smooth = 0.9995) {
  const b = new Float32Array(len); let target = r(), v = target, cnt = 0;
  const step = Math.max(1, Math.floor(SR / rateHz));
  for (let i = 0; i < len; i++) { if (cnt-- <= 0) { target = r(); cnt = step * (0.5 + r()); } v = v * smooth + target * (1 - smooth); b[i] = v; }
  return b;
}

// ---------- space ----------
// Freeverb (Jezar's public-domain design). Returns [L, R].
export function reverb(x, { room = 0.7, damp = 0.4, wet = 0.25, dry = 1, width = 1, tail = 1.5 } = {}) {
  const combs = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617], aps = [556, 441, 341, 225], spread = 23;
  const len = x.length + N(tail), fb = room * 0.28 + 0.7, d = damp * 0.4;
  const run = (off) => {
    const out = new Float32Array(len);
    for (const c of combs) {
      const L = c + off, line = new Float32Array(L); let idx = 0, store = 0;
      for (let i = 0; i < len; i++) {
        const inp = i < x.length ? x[i] * 0.015 : 0, o = line[idx];
        store = o * (1 - d) + store * d;
        line[idx] = inp + store * fb; out[i] += o;
        if (++idx >= L) idx = 0;
      }
    }
    for (const a of aps) {
      const L = a + off, line = new Float32Array(L); let idx = 0;
      for (let i = 0; i < len; i++) {
        const bo = line[idx], v = -out[i] + bo;
        line[idx] = out[i] + bo * 0.5; out[i] = v;
        if (++idx >= L) idx = 0;
      }
    }
    return out;
  };
  const l = run(0), r = run(spread), w1 = wet * (width / 2 + 0.5), w2 = wet * ((1 - width) / 2);
  const L = new Float32Array(len), R = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const dr = i < x.length ? x[i] * dry : 0;
    L[i] = l[i] * w1 + r[i] * w2 + dr; R[i] = r[i] * w1 + l[i] * w2 + dr;
  }
  return [L, R];
}
// Equal-power pan of a mono buffer into stereo; p in [-1, 1].
export function pan(x, p) {
  const a = ((p + 1) * Math.PI) / 4;
  return [mul(x, Math.cos(a)), mul(x, Math.sin(a))];
}
export function toMono([L, R]) { const y = new Float32Array(L.length); for (let i = 0; i < L.length; i++) y[i] = (L[i] + R[i]) * 0.5; return y; }

// ---------- output ----------
export function wav(channels, sr = SR) {
  const ch = channels.length, n = channels[0].length, data = Buffer.alloc(44 + n * ch * 2);
  data.write('RIFF', 0); data.writeUInt32LE(36 + n * ch * 2, 4); data.write('WAVE', 8);
  data.write('fmt ', 12); data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(ch, 22);
  data.writeUInt32LE(sr, 24); data.writeUInt32LE(sr * ch * 2, 28); data.writeUInt16LE(ch * 2, 32); data.writeUInt16LE(16, 34);
  data.write('data', 36); data.writeUInt32LE(n * ch * 2, 40);
  let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) {
    const v = Math.max(-1, Math.min(1, channels[c][i]));
    data.writeInt16LE(Math.round(v * 32767), o); o += 2;
  }
  return data;
}
