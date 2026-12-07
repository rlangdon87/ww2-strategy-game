# Sound kit: effects, music and ambience

30 small MP3 files, about 655 KB in all, made from scratch in code. Nothing in this folder was recorded or
sampled: every sound is synthesised by the scripts in `src/`, so there are no third-party rights to track.

**Licence: CC0 1.0** (public domain dedication). Free to use, change and share, with no credit needed.

Listen to everything: open `preview.html` in a browser (it plays each file at the level the game uses).

## How the game uses it

`src/audio/index.ts` is the sound manager. The UI calls it; nothing else needs to know about files.

```ts
import { play, startTheme, stopMusic, startAmbience, setIntensity, stopAmbience } from '../audio';
play('order');
```

- Silent until the player's first click, tap or key (the browser rule).
- **On at low volume by default** (35%), saved in localStorage under `ww2-sound`.
- `getVolume()` / `setVolume(0..1)`, `isMuted()` / `setMuted(bool)` / `toggleMuted()`, `onChange(fn)` to keep a
  slider in step. Optional per-channel levels: `getBusVolume('sfx' | 'music' | 'ambience')` / `setBusVolume`.
- Effects are fetched in the background right after the first click (about 170 KB); music and ambience load
  only when started. The game's first load is not affected.
- Pauses when the tab is hidden. Does nothing (and never throws) in Node, tests, or browsers without Web Audio.

### Suggested moments

| Moment in the game | Call |
|---|---|
| Any button (menus, Next, End turn) | `play('click')` |
| A unit is selected | `play('select')` |
| A move or order that isn't allowed | `play('denied')` |
| An order card is played | `play('order')`; air orders (Stuka, RAF, air cover, paras) `play('air')`; rail move `play('rail')`; blow a bridge `play('destroyed')` |
| A unit moves | tanks, motorised `play('move')`; infantry, cavalry `play('march')` |
| An attack is rolled | `play('dice')`, optionally `play('combat')` while it resolves |
| An attack runs into a hidden reserve (the result card's "?" turns over) | `play('reveal')`, then `stamp` about 0.6 s later |
| The combat result is shown | `play('stamp')` |
| A unit is destroyed | `play('destroyed')` |
| A city changes hands | `play('bell')` |
| An HQ is lost or cut off | `play('alarm')` |
| Your turn starts | `play('turn')` |
| The enemy turn starts | `play('radio')` |
| The battle ends | `play('victory')` or `play('defeat')` (music and ambience dip under it) |
| Title / start screen | `startTheme()` (once; `{ loop: true }` repeats after a 20 s pause), `stopMusic()` when a battle starts |
| A battle is on screen | `startAmbience(0.3)`; `setIntensity(0..1)` as the fighting heats up; `stopAmbience()` on leaving |

`play(name, { volume, pan, rate, delay })`: `pan` (-1 left to 1 right) can place a sound where it happens on the map.

Ambience = two looping beds (wind and the far-off front; a tank column, louder at higher intensity) plus one-shots
scattered at random times and positions: distant guns (more often when intense), a machine gun (only above 0.3),
radio chatter, an aircraft passing.

## The files

| Name | Channel | What it is | Length | Size |
|---|---|---|---|---|
| `click` | sfx | Button press (bakelite switch) | 0.1 s | 2 KB |
| `select` | sfx | Unit picked (wooden counter on the map table) | 0.2 s | 2 KB |
| `denied` | sfx | Can't do that (two dull knocks) | 0.3 s | 2 KB |
| `order` | sfx | Order played (card slap and teleprinter) | 0.6 s | 7 KB |
| `move` | sfx | Tanks or trucks move off (engine and tracks) | 1.7 s | 11 KB |
| `march` | sfx | Infantry move (boots on gravel) | 1.6 s | 10 KB |
| `air` | sfx | Air strike (dive bomber siren and bomb) | 3.0 s | 17 KB |
| `rail` | sfx | Troops by rail (steam whistle and chuffs) | 2.7 s | 15 KB |
| `dice` | sfx | Attack rolled (dice in a cup, thrown on wood) | 0.8 s | 9 KB |
| `combat` | sfx | Exchange of fire (rifles, machine gun, shells) | 1.9 s | 12 KB |
| `stamp` | sfx | Combat result (rubber stamp on the report) | 0.4 s | 3 KB |
| `destroyed` | sfx | Unit destroyed (heavy blast and debris) | 3.1 s | 14 KB |
| `bell` | sfx | City changes hands (two church bells) | 4.2 s | 18 KB |
| `alarm` | sfx | HQ lost or cut off (electric alarm bell) | 1.4 s | 10 KB |
| `turn` | sfx | Your turn (bugle call) | 3.0 s | 17 KB |
| `radio` | sfx | Enemy turn starts (radio static and morse) | 1.6 s | 11 KB |
| `reveal` | sfx | Hidden reserve revealed (counter flipped, low brass and timpani) | 1.0 s | 6 KB |
| `victory` | music | Battle won (fanfare) | 6.7 s | 35 KB |
| `defeat` | music | Battle lost (falling call) | 8.9 s | 43 KB |
| `theme` | music | Main theme (march in D minor, about 48 s) | 47.7 s | 232 KB |
| `front` | ambience | Loop: wind and the far-off front | 20.0 s | 65 KB |
| `tanks` | ambience | Loop: a tank column behind the ridge | 13.0 s | 36 KB |
| `gun1` | ambience | Distant heavy gun | 3.6 s | 5 KB |
| `gun2` | ambience | Two distant guns | 4.1 s | 6 KB |
| `gun3` | ambience | A distant battery firing | 4.8 s | 8 KB |
| `mg` | ambience | A machine gun far away | 2.4 s | 8 KB |
| `radio1` | ambience | Radio chatter, one voice | 2.4 s | 9 KB |
| `radio2` | ambience | Radio chatter, two voices | 3.6 s | 14 KB |
| `radio3` | ambience | Morse, then a voice | 3.3 s | 12 KB |
| `plane` | ambience | An aircraft passing high overhead | 8.0 s | 21 KB |

The radio voices are babble from a formant synthesiser: they sound like speech over a field set, with no real words
in any language. All files are mono (positioned at play time); music is mono too, like a 1940 broadcast.

## Changing a sound

| Path | What |
|---|---|
| `src/synth.mjs` | The synthesiser: noise, oscillators, filters, resonators, reverb, WAV writer. |
| `src/sfx.mjs` | The effect recipes (one function per sound, each says what it is). |
| `src/ambience.mjs` | The two loops and the scattered one-shots. |
| `src/music.mjs` | The theme and stings, written out note by note, and the `reveal` cue (it uses the band's instruments). |
| `build.mjs` | The catalogue (seed, format, loudness target per sound). Renders, encodes, writes `sounds.json` and `preview.html`. |

Rebuild after editing (needs Node and ffmpeg with libmp3lame): `node assets/sound/build.mjs`, or
`node assets/sound/build.mjs --only bell,dice` for some. Builds are deterministic: same code, same files.
To make one sound louder or quieter in the game without rebuilding, change its `gain` in `sounds.json`.
`tests/audio.test.ts` checks that every sound has a file and that the kit stays under its size budget.
