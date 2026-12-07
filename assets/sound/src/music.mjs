// Music: the main theme (about 48 s) and two short end-of-battle stings. An original march in D minor for a
// small synthetic band: horn melody, low brass and strings, field drum, timpani. Written out note by note here.
import { N, white, osc, env, decay, filter, lp, hp, bp, mul, gain, sum, mixAt, fade, reverb, pan, midi, shape, cents } from './synth.mjs';
import { brass, struck } from './sfx.mjs';

// ---------- instruments ----------
function strings(r, f, dur, level = 1) {
  const len = N(dur + 0.6), e = env(len, [[0, 0], [0.22, 1], [dur, 0.9], [dur + 0.5, 0]]);
  let x = new Float32Array(len);
  for (const c of [-7, 0, 6]) x = sum(len, x, osc(len, (t) => f * cents(c) * (1 + 0.003 * Math.sin(2 * Math.PI * (5 + c / 10) * t)), 'saw', r()));
  return gain(mul(lp(lp(x, 1800), 2600), e), level / 3);
}
function timpani(r, f, amp = 1, len = 2.6) {
  const n = N(len);
  const x = struck(r, len, f, [[1, 1.3, 1], [1.504, 0.8, 0.45], [1.742, 0.6, 0.3], [2, 0.5, 0.2], [2.245, 0.35, 0.12]], { tone: 1100, dur: 0.006 });
  const thump = mul(lp(white(n, r), 280), decay(n, 0.035, 0.002));
  return gain(sum(n, x, gain(thump, 0.5)), amp);
}
function snare(r, amp = 1, len = 0.4) {
  const n = N(len);
  const body = struck(r, len, 175, [[1, 0.06, 1], [1.59, 0.035, 0.5], [2.14, 0.02, 0.3]], { tone: 2500, dur: 0.002 });
  const wires = mul(hp(bp(white(n, r), 3200, 0.55), 1400), decay(n, 0.13, 0.001));
  return gain(sum(n, gain(body, 0.7), wires), amp);
}
function cymbal(r, amp = 1, len = 2.5) {
  const n = N(len);
  const hiss = mul(hp(white(n, r), 5000), decay(n, 0.7, 0.002));
  const shimmer = struck(r, len, 3300, [[1, 0.6, 1], [1.23, 0.5, 0.8], [1.51, 0.45, 0.7], [1.87, 0.4, 0.6], [2.21, 0.35, 0.5], [2.63, 0.3, 0.4]], { tone: 12000, dur: 0.003 });
  return gain(sum(n, hiss, gain(shimmer, 0.3)), amp);
}

// A small score format: tracks of [beat, length in beats, midi note, velocity].
function render(r, { bpm, beats, tail = 3, parts }) {
  const beat = 60 / bpm, len = beats * beat + tail, n = N(len);
  const bus = { L: new Float32Array(n), R: new Float32Array(n) };
  const put = (x, t, p, g) => { const [a, b] = pan(x, p); mixAt(bus.L, a, t, g); mixAt(bus.R, b, t, g); };
  parts({ beat, put, r });
  return { ...bus, n, len };
}
function master({ L, R, n }, { wet = 0.22, lpHz = 9000 } = {}) {
  const mono = new Float32Array(n);
  for (let i = 0; i < n; i++) mono[i] = (L[i] + R[i]) * 0.5;
  const [rl, rr] = reverb(mono, { room: 0.82, damp: 0.45, wet: 1, dry: 0, tail: 0 });
  const out = [new Float32Array(n), new Float32Array(n)];
  for (let i = 0; i < n; i++) { out[0][i] = L[i] + rl[i] * wet; out[1][i] = R[i] + rr[i] * wet; }
  return out.map((x) => fade(shape(lp(hp(x, 45), lpHz), 1.1), 0.01, 1.5));
}

// Chord voicings, low to high.
const CH = {
  Dm: [50, 53, 57, 62], Bb: [46, 50, 53, 58], Gm: [43, 50, 55, 58], A: [45, 52, 57, 61], F: [41, 48, 53, 57],
  C: [48, 52, 55, 60], D: [50, 54, 57, 62], A7: [45, 52, 55, 61], Gm6: [43, 50, 52, 58],
};

export const MUSIC = {
  theme(r) {
    // 16 bars of 4/4 at 84 bpm: drum call (2), theme (4), answer (4), climb (4), close (2).
    const chords = ['Dm', 'Dm', 'Dm', 'Bb', 'Gm', 'A', 'Dm', 'F', 'Gm', 'Dm', 'Bb', 'C', 'Dm', 'A', 'Dm', 'Dm'];
    const melody = [
      // bar 3
      [8, 1.5, 69], [9.5, 0.5, 69], [10, 2, 74],
      [12, 1, 72], [13, 1, 70], [14, 1, 69], [15, 1, 67],
      [16, 1.5, 65], [17.5, 0.5, 67], [18, 1, 69], [19, 1, 70],
      [20, 3, 69],
      // bar 7: the answer
      [24, 1.5, 69], [25.5, 0.5, 69], [26, 1.5, 74], [27.5, 0.5, 76],
      [28, 2, 77], [30, 1, 76], [31, 1, 74],
      [32, 1, 74], [33, 1, 70], [34, 1.5, 73], [35.5, 0.5, 69],
      [36, 3, 74],
      // bar 11: the climb (trumpet joins an octave up)
      [40, 1.5, 77], [41.5, 0.5, 74], [42, 1, 70], [43, 1, 74],
      [44, 1.5, 76], [45.5, 0.5, 72], [46, 1, 67], [47, 1, 72],
      [48, 1, 74], [49, 1, 77], [50, 0.5, 76], [50.5, 0.5, 74], [51, 1, 69],
      [52, 2, 73], [54, 1, 76], [55, 1, 73],
      // bar 15: home
      [56, 6, 74],
    ];
    const s = render(r, {
      bpm: 84, beats: 64, tail: 3.5, parts: ({ beat, put, r }) => {
        chords.forEach((c, bar) => {
          const t = bar * 4 * beat, last = bar >= 14, climb = bar >= 10 && bar < 14;
          if (bar === 15) return;
          const dur = (last ? 8 : 4) * beat;
          CH[c].forEach((m, k) => {
            put(strings(r, midi(m + (k === 0 ? 0 : 12)), dur * 0.98, bar < 2 ? 0.35 : 0.6), t, k % 2 ? 0.35 : -0.35, 0.5);
            if (bar >= 2 && k > 0) put(brass(r, midi(m), dur * 0.95, { bright: climb || last ? 0.55 : 0.3, vib: 0, attack: 0.09, release: 0.25 }), t, (k - 2) * 0.3, climb || last ? 0.16 : 0.1);
          });
          const root = CH[c][0] - 12;
          put(brass(r, midi(root), beat * 1.8, { bright: 0.25, vib: 0, attack: 0.04, scoop: 0.3 }), t, 0, 0.32);
          if (!last) put(brass(r, midi(root + 7), beat * 1.6, { bright: 0.2, vib: 0, attack: 0.04, scoop: 0.3 }), t + 2 * beat, 0, 0.24);
        });
        for (const [b, d, m] of melody) {
          const t = b * beat, climb = b >= 40 && b < 56, dur = d * beat * 0.94;
          put(brass(r, midi(m - 12), dur, { bright: 0.7, vib: d >= 1.5 ? 1 : 0.3, attack: 0.045, release: 0.12 }), t, -0.1, 0.55);
          if (climb || b >= 56) put(brass(r, midi(m), dur, { bright: 1.1, vib: d >= 1.5 ? 1 : 0.2, attack: 0.025, release: 0.1 }), t, 0.15, b >= 56 ? 0.3 : 0.26);
        }
        // Field drum: a call to open, a march pattern under the theme, rolls into the climb and the end.
        const pattern = [[0, 1], [3, 0.35], [4, 0.6], [6, 0.55], [7, 0.3], [8, 0.9], [10, 0.55], [11, 0.3], [12, 0.65], [13, 0.4], [14, 0.5], [15, 0.6]];
        const sixteenth = beat / 4;
        const roll = (t0, beats, a0, a1) => { const k = Math.floor((beats * beat) / 0.048); for (let i = 0; i < k; i++) put(snare(r, (a0 + ((a1 - a0) * i) / k) * (i % 2 ? 0.75 : 1)), t0 + i * 0.048, 0.25, 0.35); };
        for (let bar = 0; bar < 14; bar++) {
          const t = bar * 4 * beat;
          if (bar === 9 || bar === 13) { pattern.slice(0, 6).forEach(([p, a]) => put(snare(r, a), t + p * sixteenth, 0.25, 0.4)); roll(t + 2 * beat, 2, 0.25, 0.9); continue; }
          const soft = bar < 2 ? 0.8 : bar < 10 ? 0.55 : 0.75;
          for (const [p, a] of pattern) {
            if (a >= 0.9) put(snare(r, a * 0.35), t + p * sixteenth - 0.028, 0.25, 0.4 * soft);
            put(snare(r, a), t + p * sixteenth, 0.25, 0.4 * soft);
          }
        }
        roll(14 * 4 * beat - 0.05, 0.25, 0.3, 0.8);
        put(snare(r, 1), 56 * beat, 0.25, 0.45);
        // Timpani: the tonic on each bar of the call, downbeats later, a roll on the dominant, a final stroke.
        const D2 = midi(38), A1 = midi(33);
        put(timpani(r, D2, 1), 0, -0.3, 0.7); put(timpani(r, D2, 0.7), 4 * beat, -0.3, 0.7);
        for (const bar of [2, 4, 6, 8, 10, 12]) put(timpani(r, CH[chords[bar]][0] % 12 === 9 ? A1 : D2, 0.6), bar * 16 * beat / 4, -0.3, 0.6);
        for (let i = 0; i < Math.floor((4 * beat) / 0.07); i++) put(timpani(r, A1, 0.15 + 0.5 * (i / 56), 0.6), 52 * beat + i * 0.07, -0.3, 0.5);
        put(timpani(r, D2, 1.1, 3.5), 56 * beat, -0.3, 0.8);
        put(cymbal(r, 0.5, 3.5), 56 * beat, 0.2, 0.35);
      },
    });
    return master(s);
  },
  // A hidden reserve revealed: a counter flicked over onto the map table, then a short low brass and timpani
  // sting on B-flat over D (a surprise, not an alarm). An effect, catalogued on the sfx bus in build.mjs; it lives
  // here because it uses the band's instruments.
  reveal(r) {
    const len = 0.85, n = N(len), x = new Float32Array(n), fl = N(0.07);
    mixAt(x, mul(filter(white(fl, r), 'bp', (t) => 1800 + 2600 * (t / 0.07), 1.1), env(fl, [[0, 0], [0.04, 1], [0.07, 0]])), 0, 0.35);
    mixAt(x, mul(bp(white(N(0.08), r), 1200, 0.7), decay(N(0.08), 0.012, 0.0008)), 0.07, 0.9);
    mixAt(x, struck(r, 0.15, 520, [[1, 0.04, 1], [2.76, 0.02, 0.5], [5.4, 0.01, 0.25]], { tone: 3500, dur: 0.002 }), 0.07, 0.6);
    const t0 = 0.1;
    mixAt(x, timpani(r, midi(38), 0.9, len - t0), t0, 0.7);
    for (const [m, g] of [[50, 0.3], [58, 0.22], [62, 0.2], [65, 0.16]]) mixAt(x, brass(r, midi(m), 0.3, { bright: 0.55, vib: 0, attack: 0.03, release: 0.2, scoop: 0.5 }), t0, g);
    const [L, R] = reverb(fade(x, 0, 0.3), { room: 0.6, damp: 0.5, wet: 0.18, tail: 0.12 });
    return [fade(L, 0, 0.12), fade(R, 0, 0.12)];
  },
  // Victory: the opening call in D major, bright, with a cymbal.
  victory(r) {
    const s = render(r, {
      bpm: 100, beats: 8, tail: 2.5, parts: ({ beat, put, r }) => {
        const notes = [[0, 0.5, 69], [0.5, 0.25, 69], [0.75, 0.25, 69], [1, 1, 74], [2, 1, 78], [3, 5, 81]];
        for (const [b, d, m] of notes) {
          put(brass(r, midi(m - 12), d * beat * 0.95, { bright: 1, vib: d > 2 ? 1 : 0, attack: 0.025 }), b * beat, 0.15, 0.45);
          put(brass(r, midi(m - 24), d * beat * 0.95, { bright: 0.6, vib: 0, attack: 0.04 }), b * beat, -0.15, 0.35);
        }
        CH.D.forEach((m, k) => { put(strings(r, midi(m + 12), 5 * beat), 3 * beat, k % 2 ? 0.4 : -0.4, 0.5); put(brass(r, midi(m), 5 * beat, { bright: 0.6, vib: 0, attack: 0.08 }), 3 * beat, (k - 1.5) * 0.3, 0.14); });
        for (let i = 0; i < 40; i++) put(timpani(r, midi(33), 0.15 + 0.6 * (i / 40), 0.5), i * 0.065, -0.3, 0.5);
        put(timpani(r, midi(38), 1.1, 3), 3 * beat, -0.3, 0.8);
        put(cymbal(r, 0.6, 3), 3 * beat, 0.2, 0.4);
      },
    });
    return master(s, { wet: 0.25 });
  },
  // Defeat: the call slowed down and falling, muffled, in D minor.
  defeat(r) {
    const s = render(r, {
      bpm: 58, beats: 7, tail: 2, parts: ({ beat, put, r }) => {
        const notes = [[0, 1, 69], [1, 1, 65], [2, 1, 64], [3, 3.5, 62]];
        for (const [b, d, m] of notes) put(brass(r, midi(m - 12), d * beat * 0.95, { bright: 0.35, vib: d > 2 ? 0.6 : 0, attack: 0.08, release: 0.3 }), b * beat, 0, 0.55);
        const prog = [['Dm', 0, 1], ['Bb', 1, 1], ['A7', 2, 1], ['Dm', 3, 4]];
        for (const [c, b, d] of prog) CH[c].forEach((m, k) => put(strings(r, midi(m + (k ? 0 : -12)), d * beat), b * beat, k % 2 ? 0.35 : -0.35, 0.45));
        for (const b of [0, 2]) put(timpani(r, midi(38), 0.45, 2), b * beat, -0.2, 0.6);
        put(timpani(r, midi(38), 0.7, 3), 3 * beat, -0.2, 0.7);
        put(snare(r, 0.3), 3 * beat, 0.2, 0.25);
      },
    });
    return master(s, { wet: 0.3, lpHz: 3500 });
  },
};
