"""Build the land drawn around the battle map (the map beyond the battle), from Natural Earth (public domain).

Usage: python3 -I tools/build_europe_detail.py <natural-earth-geojson-dir> <output.json>
Needs shapely (pip install shapely). Natural Earth GeoJSON files used (github.com/nvkelso/natural-earth-vector, geojson/):
ne_10m_land, ne_10m_lakes, ne_10m_rivers_lake_centerlines, ne_10m_rivers_europe, ne_10m_admin_0_boundary_lines_land,
ne_10m_admin_0_countries, ne_10m_populated_places_simple.

Same flat projection as tools/build_map.py (kilometres from the battle map's top-left corner), so it lines up with the
hexes. Only the land within REACH km of the battle map is kept: the game never shows more than that around the battle
(the whole of Europe is the Europe view's job). Countries are coloured by their side on 10 May 1940, with the same
sides as the board-game Europe view in src/ui/europe-map.ts.
"""
import json, math, sys
from shapely import transform as shp_transform
from shapely.geometry import LineString, MultiPolygon, Polygon, box, shape
from shapely.ops import unary_union

DATA, OUT = sys.argv[1], sys.argv[2]
LON_MIN, LAT_MAX, LAT0 = 1.55, 52.45, 50.5  # must match tools/build_map.py
KM_LAT = 111.2
KM_LON = 111.32 * math.cos(math.radians(LAT0))
BATTLE_KM = (0, 0, 365, 428)  # the France 1940 hex map, km
REACH = 450                   # km of land kept around it
FADE = 50                     # km over which the battle's paper gives way to the country colours
TOL = 0.5                     # km: simplification, under 3 screen pixels at the closest zoom

crop_km = box(BATTLE_KM[0] - REACH, BATTLE_KM[1] - REACH, BATTLE_KM[2] + REACH, BATTLE_KM[3] + REACH)


def ll(x, y):
    return (x / KM_LON + LON_MIN, LAT_MAX - y / KM_LAT)


x0, y0, x1, y1 = crop_km.bounds
lo0, la1 = ll(x0 - 30, y0 - 30)
lo1, la0 = ll(x1 + 30, y1 + 30)
area_ll = box(lo0, la0, lo1, la1)  # a little more than the crop, in degrees, to pick features up


def km(lon, lat):
    return ((lon - LON_MIN) * KM_LON, (LAT_MAX - lat) * KM_LAT)


def proj(g):
    return shp_transform(g, lambda c: [[(x - LON_MIN) * KM_LON, (LAT_MAX - y) * KM_LAT] for x, y in c])


def load(name):
    with open(f"{DATA}/{name}.geojson") as f:
        return [f for f in json.load(f)["features"] if f["geometry"]]


def near(name):
    """Features of a file that touch the area, projected to km and cropped."""
    for f in load(name):
        g = shape(f["geometry"])
        if g.intersects(area_ll):
            yield f["properties"], proj(g).intersection(crop_km)


def polys(g, min_area=6):
    return MultiPolygon([q for q in getattr(g, "geoms", [g]) if isinstance(q, Polygon) and q.area > min_area])


def path(g):
    """SVG path data for a km geometry, to 0.1 km."""
    out = []
    for q in getattr(g, "geoms", [g]):
        if isinstance(q, Polygon):
            for r in [q.exterior, *q.interiors]:
                p = list(r.coords)[:-1]
                if len(p) > 2:
                    out.append("M" + "L".join(f"{x:.1f} {y:.1f}" for x, y in p) + "Z")
        elif isinstance(q, LineString):
            p = list(q.coords)
            if len(p) > 1:
                out.append("M" + "L".join(f"{x:.1f} {y:.1f}" for x, y in p))
        elif hasattr(q, "geoms"):
            out.append(path(q))
    return "".join(out)


land = polys(unary_union([g for _, g in near("ne_10m_land")]).simplify(TOL).buffer(0))
lakes = polys(unary_union([g for _, g in near("ne_10m_lakes")]).simplify(TOL).buffer(0), 8)
borders = unary_union([g for _, g in near("ne_10m_admin_0_boundary_lines_land")]).simplify(TOL)

# Rivers: the big ones, with a rank for line weight (0 = biggest). Main rivers first, then Europe's extra detail.
NAMES = {"Rhein": "Rhine", "Rhin": "Rhine", "Nederrijn": "Rhine", "Maas": "Meuse", "Mosel": "Moselle", "Schelde": "Scheldt",
         "Donau": "Danube", "Sane": "Saône", "Rhne": "Rhône"}
rivers, have = [], set()
for src in ("ne_10m_rivers_lake_centerlines", "ne_10m_rivers_europe"):
    found = []
    for p, g in near(src):
        if (p.get("scalerank") or 99) > 9 or g.is_empty:
            continue
        name = NAMES.get(p.get("name") or "", p.get("name_en") or p.get("name") or "")
        g = g.simplify(TOL)
        if name in have or g.length < 15:
            continue
        rank = 0 if p["scalerank"] <= 4 else 1 if p["scalerank"] <= 7 else 2
        found.append({"name": name, "rank": rank, "d": path(g)})
    rivers += found
    have |= {r["name"] for r in found}

# Sides on 10 May 1940 by modern country, as on the Europe view (Bohemia counts with Germany). Cut to the land above,
# so the colours meet the coast exactly.
SIDES = {
    "axis": ["DEU", "AUT", "CZE", "SVK"],
    "allies": ["FRA", "GBR", "BEL", "NLD", "LUX", "NOR"],
    "occ": ["POL", "DNK"],
    "italy": ["ITA", "ALB", "SMR", "VAT"],
    "ussr": ["RUS", "BLR", "UKR"],
}
by_side = {}
for p, g in near("ne_10m_admin_0_countries"):
    side = next((k for k, v in SIDES.items() if p["ADM0_A3"] in v), "neutral")
    by_side.setdefault(side, []).append(g)
sides = {}
for k in ("axis", "allies", "occ", "italy", "ussr", "neutral"):
    if k in by_side:
        g = polys(unary_union(by_side[k]).simplify(TOL).buffer(0).intersection(land))
        if not g.is_empty:
            sides[k] = path(g)

# The land near the battle, cut into the nine pieces of the paper fade: the battle box itself, four strips along its
# sides and four corner squares. The game fills each with its own gradient (no masks, so it stays quick to draw).
bx0, by0, bx1, by1 = BATTLE_KM
F = FADE
PIECES = {"in": (bx0, by0, bx1, by1), "n": (bx0, by0 - F, bx1, by0), "s": (bx0, by1, bx1, by1 + F), "w": (bx0 - F, by0, bx0, by1),
          "e": (bx1, by0, bx1 + F, by1), "nw": (bx0 - F, by0 - F, bx0, by0), "ne": (bx1, by0 - F, bx1 + F, by0),
          "sw": (bx0 - F, by1, bx0, by1 + F), "se": (bx1, by1, bx1 + F, by1 + F)}
land_near = {k: path(polys(land.intersection(box(*b)), 0.5)) for k, b in PIECES.items()}

# Big cities, with 1940 English names.
CITY_NAMES = {"Köln": "Cologne", "München": "Munich", "Nürnberg": "Nuremberg", "s-Gravenhage": "The Hague", "Antwerpen": "Antwerp",
              "Bruxelles": "Brussels", "Brussel": "Brussels", "Genève": "Geneva", "Zürich": "Zurich", "Frankfurt am Main": "Frankfurt",
              "Hannover": "Hanover", "København": "Copenhagen", "Gent": "Ghent"}
SKIP = {"Monaco", "Vaduz", "Southend-on-Sea", "Bournemouth", "Middlesbrough", "Sunderland", "Stoke"}
CAPITALS_1940 = {"Paris", "London", "Berlin", "Brussels", "Amsterdam", "Bern", "Luxembourg", "Copenhagen", "Dublin", "Prague", "Vienna"}
cities = []
for f in load("ne_10m_populated_places_simple"):
    p = f["properties"]
    x, y = km(p["longitude"], p["latitude"])
    name = CITY_NAMES.get(p["name"], p["name"])
    if not crop_km.contains(shape({"type": "Point", "coordinates": [x, y]})) or name in SKIP:
        continue
    if (p.get("pop_max") or 0) < 250000 and name not in CAPITALS_1940:
        continue
    cities.append({"name": name, "at": [round(x), round(y)], "pop": p.get("pop_max") or 0, "cap": name in CAPITALS_1940 and name != "Luxembourg"})
cities.sort(key=lambda c: (-c["cap"], -c["pop"]))

out = {
    "_readme": "Generated by tools/build_europe_detail.py from Natural Earth (public domain). Kilometres in the battle map's frame. The land within 450 km of the battle: countries by side on 10 May 1940 (same keys as the Europe view), borders, lakes, big rivers and cities, and the land near the battle in nine pieces for the paper fade at its edge (fade km and battle box in 'fade').",
    "fade": {"km": FADE, "box": list(BATTLE_KM)},
    "sides": sides,
    "landNear": land_near,
    "lakes": path(lakes),
    "borders": path(borders),
    "rivers": rivers,
    "cities": cities[:80],
}
with open(OUT, "w") as f:
    json.dump(out, f, separators=(",", ":"), ensure_ascii=False)
print({k: len(v) for k, v in out.items() if k not in ("sides", "landNear")}, {k: len(v) for k, v in sides.items()}, {k: len(v) for k, v in land_near.items()})
