"""Build the Europe context map drawn around the battle map, from Natural Earth (public domain).

Usage: python3 -I tools/build_europe.py <natural-earth-geojson-dir> <output.json>

Uses the same flat projection as tools/build_map.py, so the coordinates line up with the battle hexes
(kilometres from the battle map's top-left corner). Coastlines cover all of Europe; borders are only drawn
near the battle, where they barely changed since 1940. Labels use 1940 names.
"""
import json, math, sys

DATA, OUT = sys.argv[1], sys.argv[2]
# Must match tools/build_map.py
LON_MIN, LAT_MAX, LAT0 = 1.55, 52.45, 50.5
KM_LAT = 111.2
KM_LON = 111.32 * math.cos(math.radians(LAT0))
BOX = (-12.0, 34.0, 42.0, 64.0)  # lon min, lat min, lon max, lat max
NEAR = (-2.0, 45.5, 11.5, 55.5)  # where borders are drawn


def to_km(lon, lat):
    return ((lon - LON_MIN) * KM_LON, (LAT_MAX - lat) * KM_LAT)


def load(name):
    with open(f"{DATA}/{name}.geojson") as f:
        return json.load(f)["features"]


def polys(geom):
    if geom["type"] == "Polygon":
        return [geom["coordinates"]]
    if geom["type"] == "MultiPolygon":
        return geom["coordinates"]
    return []


def lines(geom):
    if not geom:
        return []
    if geom["type"] == "LineString":
        return [geom["coordinates"]]
    if geom["type"] == "MultiLineString":
        return geom["coordinates"]
    return []


def inside(p, box):
    return box[0] <= p[0] <= box[2] and box[1] <= p[1] <= box[3]


def simplify(pts, tol):
    """Douglas-Peucker on kilometre points."""
    if len(pts) < 3:
        return pts
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop()
        ax, ay = pts[a]
        bx, by = pts[b]
        dx, dy = bx - ax, by - ay
        L = math.hypot(dx, dy)
        best, idx = 0.0, -1
        for i in range(a + 1, b):
            px, py = pts[i]
            # Distance to the line a-b, or to point a when a and b coincide (a closed ring).
            d = abs(dy * px - dx * py + bx * ay - by * ax) / L if L > 1e-6 else math.hypot(px - ax, py - ay)
            if d > best:
                best, idx = d, i
        if best > tol and idx > 0:
            keep[idx] = True
            stack += [(a, idx), (idx, b)]
    return [p for p, k in zip(pts, keep) if k]


def d_of(coords, close, tol):
    pts = simplify([to_km(p[0], p[1]) for p in coords], tol)
    if len(pts) < (4 if close else 2):
        return ""
    return "M" + " L".join(f"{x:.0f} {y:.0f}" for x, y in pts) + (" Z" if close else "")


land = []
for f in load("ne_50m_land"):
    for p in polys(f["geometry"]):
        ring = p[0]
        if any(inside(q, BOX) for q in ring):
            d = d_of(ring, True, 2.5)
            if d:
                land.append(d)

borders = []
for f in load("ne_10m_admin_0_boundary_lines_land"):
    for l in lines(f["geometry"]):
        if any(inside(q, NEAR) for q in l):
            d = d_of(l, False, 1.5)
            if d:
                borders.append(d)

bordersAll = []
for f in load("ne_10m_admin_0_boundary_lines_land"):
    for l in lines(f["geometry"]):
        if any(inside(q, BOX) for q in l):
            d = d_of(l, False, 4)
            if d:
                bordersAll.append(d)

# Sides on 10 May 1940, by modern country (close enough at this scale).
SIDES_1940 = {
    "axis": ["DEU", "AUT", "ITA", "SVK"],
    "occupied": ["POL", "CZE", "DNK"],
    "allied": ["FRA", "GBR", "BEL", "NLD", "LUX", "NOR"],
    "soviet": ["RUS", "BLR", "UKR"],
}
countries = {k: [] for k in SIDES_1940}
for f in load("ne_50m_admin_0_countries"):
    a3 = f["properties"]["ADM0_A3"]
    group = next((k for k, v in SIDES_1940.items() if a3 in v), None)
    if not group:
        continue
    for p in polys(f["geometry"]):
        ring = p[0]
        if any(inside(q, BOX) for q in ring):
            ring = [(min(max(q[0], BOX[0] - 3), BOX[2] + 3), min(max(q[1], BOX[1] - 3), BOX[3] + 3)) for q in ring]
            d = d_of(ring, True, 4)
            if d:
                countries[group].append(d)

# 1940 names, placed by hand (lon, lat, size: 3 big, 2 medium, 1 small).
LABELS = [
    ("GREAT BRITAIN", -2.6, 54.3, 3), ("IRELAND", -8.0, 53.2, 2), ("FRANCE", 2.6, 47.4, 3), ("SPAIN", -3.7, 41.7, 3),
    ("PORTUGAL", -8.0, 39.6, 1), ("ITALY", 12.5, 42.8, 3), ("SWITZERLAND", 7.6, 47.0, 1), ("GERMANY", 10.8, 51.2, 3),
    ("DENMARK", 9.2, 56.0, 1), ("NORWAY", 9.0, 61.0, 2), ("SWEDEN", 15.5, 60.5, 2), ("FINLAND", 26.0, 62.5, 2),
    ("POLAND (occupied)", 20.3, 50.7, 2), ("SOVIET UNION", 33.0, 55.0, 3), ("HUNGARY", 19.3, 47.2, 1),
    ("YUGOSLAVIA", 18.5, 44.2, 2), ("ROMANIA", 25.0, 45.8, 2), ("BULGARIA", 25.3, 42.7, 1), ("GREECE", 22.0, 39.5, 1),
    ("TURKEY", 33.0, 39.0, 2), ("ALBANIA", 20.0, 41.1, 1), ("SLOVAKIA", 19.5, 48.7, 1),
    ("North Sea", 3.5, 56.0, 0), ("Atlantic Ocean", -9.5, 47.0, 0), ("Mediterranean Sea", 6.0, 38.5, 0),
    ("Baltic Sea", 19.0, 56.5, 0), ("English Channel", -2.2, 50.1, 0), ("Bay of Biscay", -4.5, 45.0, 0),
]
CITIES = [
    ("London", -0.13, 51.5), ("Berlin", 13.4, 52.52), ("Rome", 12.5, 41.9), ("Madrid", -3.7, 40.42),
    ("Warsaw", 21.0, 52.23), ("Vienna", 16.37, 48.2), ("Copenhagen", 12.57, 55.68), ("Oslo", 10.75, 59.91),
    ("Moscow", 37.6, 55.75), ("Bern", 7.45, 46.95), ("Cologne", 6.96, 50.94), ("Frankfurt", 8.68, 50.11),
    ("Strasbourg", 7.75, 48.58), ("Dijon", 5.04, 47.32), ("Orleans", 1.9, 47.9), ("Le Havre", 0.1, 49.49),
    ("Southampton", -1.4, 50.9), ("Dover", 1.31, 51.13), ("Munich", 11.58, 48.14), ("Lyon", 4.84, 45.76),
]
# Other fronts of the war, shown on the Europe view as battles still to come.
FRONTS = [
    ("Norway", "Apr - Jun 1940", 10.4, 63.4), ("Battle of Britain", "Jul - Oct 1940", -5.5, 51.0),
    ("North Africa", "1940 - 43", 13.0, 34.6), ("Balkans and Crete", "Apr - May 1941", 21.5, 40.2),
    ("Operation Barbarossa", "Jun 1941", 27.0, 53.5),
]


def pt(lon, lat):
    x, y = to_km(lon, lat)
    return [round(x), round(y)]


x0, y0 = to_km(BOX[0], BOX[3])
x1, y1 = to_km(BOX[2], BOX[1])
out = {
    "_readme": "Generated by tools/build_europe.py from Natural Earth (public domain). Kilometres in the battle map's frame. Do not edit by hand.",
    "bounds": [round(x0), round(y0), round(x1 - x0), round(y1 - y0)],
    "land": " ".join(land),
    "borders": " ".join(borders),
    "bordersAll": " ".join(bordersAll),
    "countries": {k: " ".join(v) for k, v in countries.items()},
    "labels": [{"name": n, "at": pt(lo, la), "size": s} for n, lo, la, s in LABELS],
    "cities": [{"name": n, "at": pt(lo, la)} for n, lo, la in CITIES],
    "fronts": [{"name": n, "when": w, "at": pt(lo, la)} for n, w, lo, la in FRONTS],
}
with open(OUT, "w") as f:
    json.dump(out, f, separators=(",", ":"))
print(f"{len(land)} land shapes, {len(borders)} border lines, {sum(len(d) for d in land) // 1024} KB of coast")
