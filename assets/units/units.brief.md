# Art brief: unit figurines and tiles

Produced 2026-12-06 by hand-authored SVG. Recraft (the default generator) was not reachable in this session, and
silhouettes this small (16 to 50 px tall) need a hand-fitted grid anyway, so every path in `art.mjs` is drawn by hand.

```
Subject:     One side-profile silhouette per unit type and nation, for a 1940 Battle of France hex wargame
Style:       Flat toy-soldier silhouettes, chunky proportions, no line thinner than 1.4 units on a 24 grid
Palette:     ink #14171b; German base #3d434a / tile #5a626b-#2c3136; Allied base #24508f / tile #3e70b8-#1b3f77;
             paint de #7d878f, fr #86a5d2, uk #a68d55, be #8f8a5b, nl #7f9171 (each with a light highlight);
             tile silhouette #f8f5ec
Background:  transparent
Output:      SVG paths (24 x 24, facing right, ground y = 22) plus generated tiles, figurines and JSON
Size:        Must read at 16-25 px tall (zoom 2.6-3.2) and on forest #8fae7e
Variants:    5 nations x 8 types
```

Decisions:
- Look D zoom hybrid, chosen by Rob 2026-12-06 from the options page (rough mockups in project files, `designs/unit-counter-options/`).
- German colour changed from grey-green to dark panzer grey with an ink outline so it holds on forest (old diagnosis: grey-green plus green stripe vanished).
- Below 26 px hex radius the figurine shows one big figure plus strength pips, because three figures merged at the default zoom in real-size tests.
- Allies share the blue side colour; nation shows through paint, helmet or vehicle shape, and a national mark on tiles.
