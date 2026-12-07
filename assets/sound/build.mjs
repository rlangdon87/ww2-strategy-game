// Builds every sound in this folder from the recipes in src/, encodes them to MP3 and writes sounds.json and
// preview.html. Needs Node and ffmpeg (with libmp3lame) on the PATH.
//
//   node assets/sound/build.mjs                 rebuild everything
//   node assets/sound/build.mjs --only dice,bell rebuild some
//   node assets/sound/build.mjs --wav /tmp/wav   also keep the 16-bit WAV masters there (for checking)
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SR, N, rng, wav, peak, filter, dcBlock, gain, trimTail } from './src/synth.mjs';
import { SFX } from './src/sfx.mjs';
import { AMBIENCE } from './src/ambience.mjs';
import { MUSIC } from './src/music.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const only = opt('--only')?.split(',');
const wavDir = opt('--wav');

// name: [bus, recipe, seed, channels, sample rate, LAME VBR quality (0 best, 9 smallest), loudness target, what it is]
// Loudness targets are loudest-moment levels (LUFS-like, 400 ms) for one-shots and average levels for loops and
// music; the manager scales each file by its gain so the kit sits together before the player's volume.
const S = 'sfx', M = 'music', A = 'ambience';
const CATALOG = {
  click:     [S, SFX.click, 11, 1, 44100, 5, -30, 'Button press (bakelite switch)'],
  select:    [S, SFX.select, 12, 1, 44100, 5, -28, 'Unit picked (wooden counter on the map table)'],
  denied:    [S, SFX.denied, 13, 1, 44100, 5, -30, "Can't do that (two dull knocks)"],
  order:     [S, SFX.order, 14, 1, 44100, 5, -22, 'Order played (card slap and teleprinter)'],
  move:      [S, SFX.move, 15, 1, 32000, 6, -23, 'Tanks or trucks move off (engine and tracks)'],
  march:     [S, SFX.march, 16, 1, 32000, 6, -25, 'Infantry move (boots on gravel)'],
  air:       [S, SFX.air, 17, 1, 32000, 6, -19, 'Air strike (dive bomber siren and bomb)'],
  rail:      [S, SFX.rail, 18, 1, 32000, 6, -22, 'Troops by rail (steam whistle and chuffs)'],
  dice:      [S, SFX.dice, 19, 1, 44100, 5, -22, 'Attack rolled (dice in a cup, thrown on wood)'],
  combat:    [S, SFX.combat, 20, 1, 32000, 6, -19, 'Exchange of fire (rifles, machine gun, shells)'],
  stamp:     [S, SFX.stamp, 21, 1, 44100, 5, -20, 'Combat result (rubber stamp on the report)'],
  destroyed: [S, SFX.destroyed, 22, 1, 32000, 6, -18, 'Unit destroyed (heavy blast and debris)'],
  bell:      [S, SFX.bell, 23, 1, 32000, 6, -20, 'City changes hands (two church bells)'],
  alarm:     [S, SFX.alarm, 24, 1, 32000, 6, -22, 'HQ lost or cut off (electric alarm bell)'],
  turn:      [S, SFX.turn, 25, 1, 32000, 6, -21, 'Your turn (bugle call)'],
  radio:     [S, SFX.radio, 26, 1, 32000, 6, -23, 'Enemy turn starts (radio static and morse)'],
  reveal:    [S, MUSIC.reveal, 27, 1, 32000, 6, -20, 'Hidden reserve revealed (counter flipped, low brass and timpani)'],
  victory:   [M, MUSIC.victory, 31, 1, 22050, 6, -17, 'Battle won (fanfare)'],
  defeat:    [M, MUSIC.defeat, 32, 1, 22050, 6, -19, 'Battle lost (falling call)'],
  theme:     [M, MUSIC.theme, 33, 1, 22050, 6, -19, 'Main theme (march in D minor, about 48 s)'],
  front:     [A, AMBIENCE.front, 41, 1, 16000, 8, -30, 'Loop: wind and the far-off front'],
  tanks:     [A, AMBIENCE.tanks, 42, 1, 16000, 8, -31, 'Loop: a tank column behind the ridge'],
  gun1:      [A, AMBIENCE.gun1, 43, 1, 16000, 7, -27, 'Distant heavy gun'],
  gun2:      [A, AMBIENCE.gun2, 44, 1, 16000, 7, -27, 'Two distant guns'],
  gun3:      [A, AMBIENCE.gun3, 45, 1, 16000, 7, -27, 'A distant battery firing'],
  mg:        [A, AMBIENCE.mg, 46, 1, 16000, 7, -30, 'A machine gun far away'],
  radio1:    [A, AMBIENCE.radio1, 47, 1, 16000, 7, -29, 'Radio chatter, one voice'],
  radio2:    [A, AMBIENCE.radio2, 48, 1, 16000, 7, -29, 'Radio chatter, two voices'],
  radio3:    [A, AMBIENCE.radio3, 49, 1, 16000, 7, -29, 'Morse, then a voice'],
  plane:     [A, AMBIENCE.plane, 50, 1, 16000, 7, -29, 'An aircraft passing high overhead'],
};
const LOOPS = new Set(['front', 'tanks']);

// Approximate K-weighted loudness: max over 400 ms windows (one-shots) or the gated mean (loops, music).
function loudness(chs, mean) {
  const k = chs.map((x) => filter(filter(x, 'highshelf', 1500, 0.7, 4), 'hp', 60, 0.5));
  const n = k[0].length, w = N(0.4), hop = N(0.1), vals = [];
  for (let s = 0; s + w <= Math.max(n, w); s += hop) {
    let e = 0;
    for (const x of k) for (let i = s; i < Math.min(n, s + w); i++) e += x[i] * x[i];
    vals.push(e / w);
  }
  const lufs = (e) => -0.691 + 10 * Math.log10(Math.max(e, 1e-12));
  if (!mean) return lufs(Math.max(...vals));
  const gated = vals.filter((e) => lufs(e) > -70);
  const avg = gated.reduce((a, b) => a + b, 0) / Math.max(1, gated.length);
  const rel = gated.filter((e) => lufs(e) > lufs(avg) - 10);
  return lufs(rel.reduce((a, b) => a + b, 0) / Math.max(1, rel.length));
}

const tmp = mkdtempSync(join(tmpdir(), 'ww2-sound-'));
if (wavDir) mkdirSync(wavDir, { recursive: true });
const manifestPath = join(here, 'sounds.json');
const old = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')).sounds : {};
const sounds = {};
for (const [name, [bus, recipe, seed, ch, rate, q, target, about]] of Object.entries(CATALOG)) {
  if (only && !only.includes(name)) { if (old[name]) sounds[name] = old[name]; continue; }
  const t0 = Date.now();
  let out = recipe(rng(seed));
  let chs = Array.isArray(out) ? out : [out];
  if (ch === 1 && chs.length === 2) chs = [chs[0].map((v, i) => (v + chs[1][i]) * 0.5)];
  if (ch === 2 && chs.length === 1) chs = [chs[0], chs[0]];
  chs = chs.map(dcBlock);
  if (!LOOPS.has(name)) {
    const trimmed = trimTail(chs.reduce((a, x) => a.map((v, i) => Math.max(v, Math.abs(x[i]))), new Float32Array(chs[0].length)), -62, 0.05);
    chs = chs.map((x) => trimTail(x.slice(0, trimmed.length), -200, 0.05));
  }
  const p = Math.max(...chs.map(peak));
  chs = chs.map((x) => gain(x, 0.89 / p));
  const loud = loudness(chs, bus !== S || LOOPS.has(name));
  const g = Math.min(1, Math.pow(10, (target - loud) / 20));
  const w = join(tmp, name + '.wav'), file = name + '.mp3';
  writeFileSync(w, wav(chs, SR));
  if (wavDir) writeFileSync(join(wavDir, name + '.wav'), wav(chs, SR));
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', w, '-ar', String(rate), '-ac', String(ch), '-codec:a', 'libmp3lame', '-q:a', String(q), join(here, file)]);
  const bytes = statSync(join(here, file)).size, duration = +(chs[0].length / SR).toFixed(3);
  sounds[name] = { file, bus, gain: +g.toFixed(3), duration, loop: LOOPS.has(name), about, bytes };
  console.log(`${name.padEnd(10)} ${String(duration.toFixed(2)).padStart(6)} s ${String((bytes / 1024).toFixed(1)).padStart(6)} KB  loud ${loud.toFixed(1)}  gain ${g.toFixed(3)}  (${Date.now() - t0} ms)`);
}
rmSync(tmp, { recursive: true, force: true });

const total = Object.values(sounds).reduce((a, s) => a + s.bytes, 0);
const manifest = {
  _readme: 'Generated by assets/sound/build.mjs. Every sound is original, synthesised from code in assets/sound/src (no recordings or samples). Licence: CC0 1.0. gain = level the manager applies so the kit is balanced.',
  totalBytes: total,
  sounds: Object.fromEntries(Object.keys(CATALOG).filter((k) => sounds[k]).map((k) => [k, sounds[k]])),
};
writeFileSync(manifestPath, JSON.stringify(manifest, null, 1) + '\n');
console.log(`total ${(total / 1024).toFixed(0)} KB in ${Object.keys(sounds).length} files`);

// A listening page: open assets/sound/preview.html in a browser.
const rows = Object.entries(manifest.sounds).map(([k, s]) => `<tr><td><button data-k="${k}">▶</button></td><td><b>${k}</b></td><td>${s.about}</td><td>${s.bus}</td><td>${s.duration.toFixed(1)} s</td><td>${(s.bytes / 1024).toFixed(0)} KB</td></tr>`).join('\n');
writeFileSync(join(here, 'preview.html'), `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Sound kit preview</title>
<style>body{font:15px/1.4 system-ui,sans-serif;margin:24px;background:#f4f1ea;color:#222}table{border-collapse:collapse}td{padding:4px 10px;border-bottom:1px solid #ddd}button{font-size:16px;cursor:pointer}</style></head>
<body><h1>Sound kit preview</h1><p>Each sound plays at the level the game uses (before the player's volume). Total ${(total / 1024).toFixed(0)} KB.</p>
<p>Volume <input id="vol" type="range" min="0" max="1" step="0.05" value="1"></p>
<table>${rows}</table>
<script>
const S=${JSON.stringify(Object.fromEntries(Object.entries(manifest.sounds).map(([k, s]) => [k, { file: s.file, gain: s.gain, loop: s.loop }])))};
let cur=null;const vol=document.getElementById('vol');
document.querySelectorAll('button[data-k]').forEach(b=>b.onclick=()=>{if(cur){cur.pause();if(cur.k===b.dataset.k){cur=null;return}}const s=S[b.dataset.k];const a=new Audio(s.file);a.k=b.dataset.k;a.volume=Math.min(1,s.gain*vol.value);a.loop=s.loop;a.play();cur=a;});
</script></body></html>
`);
