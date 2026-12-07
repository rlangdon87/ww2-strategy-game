# Unit art: figurines and tiles (look D, zoom hybrid)

Finished silhouettes for every unit type and nation, plus the two looks Rob chose:
**tiles** when zoomed out, **figurines on a base with a nameplate** when zoomed in.
Open `preview.html` (or `preview.png`) to see everything, including strips drawn at the game's real pixel sizes on every terrain.

Rebuild after editing `art.mjs`: `node assets/units/build.mjs` (add `--png` to re-render `preview.png`; needs Playwright).

## What is here

| Path | What |
|---|---|
| `art.mjs` | The source. Every silhouette as path data on a 24 x 24 grid, plus colours and national marks. |
| `render.mjs` | Reference renderer: `tile()`, `figurine()`, `drawFigure()`, `unitDefs()`, `nationMark()`. Plain functions that return SVG strings, written to be ported into `src/ui/map.ts`. |
| `unit-art.json` | Generated. Same paths and colours as data, for importing into the game. |
| `figures/<nation>-<type>.svg` | Bare silhouette, facing right, `fill="currentColor"`, details in `var(--cut)`. |
| `tiles/<nation>-<type>.svg` | Finished zoomed-out tile (Germans face west). |
| `figurines/<nation>-<type>.svg` | Finished zoomed-in figurine at full strength, no nameplate. |
| `nations/<nation>.svg` | National marks: German cross, French, British and Belgian roundels, Dutch orange triangle. |
| `build.mjs` | Writes all of the above and `preview.html`. |

Nations: `de` German, `fr` French, `uk` British, `be` Belgian, `nl` Dutch (the `nation` codes the scenarios already use).
Types: `infantry`, `motorized`, `armor`, `cavalry`, `artillery`, `airborne`, `hq`, `fortress`.
The game's rules today use six of these; `cavalry` and `artillery` are drawn ready for when they arrive (French DLCs, Belgian cavalry corps, the round 10 arms bar).

## Silhouette rules

- 24 x 24 box, facing **right**, ground line at y = 22. Germans face west, so mirror them (`scale(-1 1)` about the centre). `render.mjs` does this.
- Three layers per figure: `body` (filled), `detail` (small marks on top: ink on figurines, cut out in the side colour on tiles), `accent` (HQ pennant: nation colour on figurines, white on tiles).
- Draw `body` as a union: first every body path with an ink stroke (`#14171b`, width 2.4), then every body path filled. That gives one clean outline with no seams where shapes overlap.
- Nothing is thinner than 1.4 grid units except parachute rigging, because one grid unit is about 0.7 px at the default zoom.

Nation tells: German coal-scuttle helmet, panzer and half-track; French Adrian helmet with crest, Char B1; British Brodie helmet, Matilda II and universal carrier; Belgian Adrian with a long peak, light tank; Dutch round M1928 helmet, Landsverk armoured car. Paint is 1940 mustard khaki (French; horizon blue was the 1914-18 colour), khaki (British), olive khaki (Belgian), grey-green (Dutch) and field grey (German).

## Sizes and the zoom switch

Map units are km and the map's zoom is px per km, so a 10 km hex has radius R = 5.77 and is `R * zoom` px on screen.

- **Below zoom 2.6: tile.** `tile(u, x, y, R, state)`. Silhouette 1.4 R tall, nation mark at the top. No number (the plate shows it on hover/selection).
- **Zoom 2.6 and up: figurine.** `figurine(u, x, y, R, { name, big, zoom, ...state })`.
  - Until the hex is 26 px in radius on screen (`CROWD_PX`, about zoom 4.5) one big figure stands for the unit and strength shows as pips on the base. Three figures merge into mush below that size; the real-size strips in the preview show it.
  - From 26 px up there is one figure per strength step, with pale dots for steps lost.
  - HQ and fortress are always one big piece.
- States in the reference: `selected` gold ring, `spent` greyscale filter, `disrupted` dashed orange ring plus a toppled figure. The game keeps its own rules for when these apply.

## Forest and contrast

The old German counter (grey-green with a green stripe) vanished on forest. Now German bases and tiles are dark panzer grey and every figure has an ink outline. Measured contrast (WCAG ratio):

| Against | Ink outline | German base | German tile (dark end) | Allied base |
|---|---|---|---|---|
| Clear `#d9dfc0` | 13.1 | 7.3 | 9.5 | 5.8 |
| Forest `#8fae7e` | 7.3 | 4.1 | 5.3 | 3.3 |
| Forest tree dots `#7f9c6c` | 5.9 | 3.3 | 4.3 | 2.6 |
| Hills `#c3b48c` | 8.8 | 4.9 | 6.4 | 3.9 |
| City `#c9c3bb` | 10.3 | 5.7 | 7.5 | 4.6 |

White silhouette on the tiles: 5.7 on German grey, 4.6 on Allied blue.

## Wiring it in (for the build thread)

1. Import `assets/units/unit-art.json` (or port `render.mjs` to TypeScript beside `map.ts`).
2. Add `unitDefs()` once to the map SVG.
3. In `renderUnit`, pick `tile()` when `ui.zoom < 2.6`, else `figurine()` with `zoom: ui.zoom`. Keep the existing badges, chevrons and `<title>`; the plate's big number is the existing `big` value.
4. Units with no `nation` (the test scenario) can fall back to `de` for German and `fr` for Allied.
5. Nameplates collide when every hex is full (see the preview strips). Showing them only for your own units, or on hover, is the agreed fallback.

Provenance: hand-authored SVG (Recraft was not available in this session). Brief in `units.brief.md`.
