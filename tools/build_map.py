"""Build the Battle of France hex map from Natural Earth data (public domain).

Usage: python3 -I tools/build_map.py <natural-earth-geojson-dir> <output.json>

Hexes are 10 km across, pointy-top, odd rows shifted right. Rivers sit on hex edges.
Rivers missing from Natural Earth, forests, hills, forts and polders are drawn by hand below.
"""
import json, math, sys

DATA, OUT = sys.argv[1], sys.argv[2]
LON_MIN, LON_MAX, LAT_MIN, LAT_MAX = 1.55, 6.75, 48.55, 52.45
LAT0 = 50.5
KM_LAT = 111.2
KM_LON = 111.32 * math.cos(math.radians(LAT0))
HEX_KM = 10.0
R = HEX_KM / math.sqrt(3)
COLS = int((LON_MAX - LON_MIN) * KM_LON / HEX_KM)
ROWS = int(((LAT_MAX - LAT_MIN) * KM_LAT - 2 * R) / (1.5 * R)) + 1

def to_km(lon, lat):
    return ((lon - LON_MIN) * KM_LON, (LAT_MAX - lat) * KM_LAT)

def center(c, r):
    return (HEX_KM * (c + 0.5 * (r & 1)) + HEX_KM / 2, R + 1.5 * R * r)

def neighbors(c, r):
    d = [(1, 0), (1, -1), (0, -1), (-1, 0), (0, 1), (1, 1)] if r & 1 else [(1, 0), (0, -1), (-1, -1), (-1, 0), (-1, 1), (0, 1)]
    for dc, dr in d:
        if 0 <= c + dc < COLS and 0 <= r + dr < ROWS:
            yield c + dc, r + dr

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

def in_ring(x, y, ring):
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi + 1e-12) + xi:
            inside = not inside
        j = i
    return inside

def in_poly(lon, lat, poly):
    return in_ring(lon, lat, poly[0]) and not any(in_ring(lon, lat, h) for h in poly[1:])

def near_bbox(coords, pad=0.6):
    return any(LON_MIN - pad <= p[0] <= LON_MAX + pad and LAT_MIN - pad <= p[1] <= LAT_MAX + pad for p in coords)

def seg_cross(p1, p2, p3, p4):
    def o(a, b, c):
        return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    d1, d2, d3, d4 = o(p3, p4, p1), o(p3, p4, p2), o(p1, p2, p3), o(p1, p2, p4)
    return (d1 > 0) != (d2 > 0) and (d3 > 0) != (d4 > 0)

# ---- Land, lakes, countries
land = [p for f in load("ne_50m_land") for p in polys(f["geometry"]) if near_bbox(p[0])]
lakes = [p for f in load("ne_50m_lakes") for p in polys(f["geometry"]) if near_bbox(p[0])]
CODES = {"Netherlands": "N", "Belgium": "B", "Luxembourg": "L", "France": "F", "Germany": "G", "United Kingdom": "U"}
countries = []
for f in load("ne_50m_admin_0_countries"):
    code = CODES.get(f["properties"].get("ADMIN") or f["properties"].get("NAME"))
    if code:
        for p in polys(f["geometry"]):
            if near_bbox(p[0]):
                countries.append((code, p))

# ---- Hand-drawn terrain (lon, lat)
FOREST = [
    [(4.50, 49.78), (4.75, 50.05), (4.95, 50.30), (5.40, 50.45), (5.85, 50.55), (6.15, 50.40), (6.10, 50.05), (5.90, 49.85), (5.50, 49.68), (5.00, 49.72)],  # Ardennes
    [(6.15, 50.40), (6.60, 50.50), (6.75, 50.25), (6.60, 49.95), (6.10, 50.05)],  # Eifel
    [(4.85, 49.05), (5.05, 49.05), (5.10, 49.35), (4.95, 49.40), (4.85, 49.25)],  # Argonne
    [(2.78, 49.30), (3.05, 49.30), (3.05, 49.43), (2.78, 49.43)],  # Compiegne
]
HILLS = [
    [(3.45, 49.40), (3.90, 49.40), (3.90, 49.50), (3.45, 49.50)],  # Chemin des Dames
    [(5.30, 48.95), (5.65, 48.95), (5.65, 49.35), (5.30, 49.35)],  # Meuse heights
    [(4.80, 49.58), (5.05, 49.58), (5.05, 49.68), (4.80, 49.68)],  # Marfee heights, Stonne
    [(3.85, 49.05), (4.25, 49.05), (4.25, 49.20), (3.85, 49.20)],  # Montagne de Reims
    [(6.45, 49.25), (6.75, 49.25), (6.75, 49.75), (6.45, 49.75)],  # Hunsrueck edge
]
POLDER = [[(3.40, 51.35), (4.30, 51.45), (4.50, 51.75), (5.20, 51.85), (5.30, 52.45), (4.40, 52.45), (3.40, 51.65)]]
FORT_LINES = [[(5.37, 49.52), (5.80, 49.48), (6.15, 49.42), (6.45, 49.25), (6.75, 49.15)]]  # Maginot Line
FORT_POINTS = [(5.68, 50.80), (5.57, 50.63), (4.87, 50.47), (4.40, 51.25)]  # Eben-Emael, Liege, Namur, Antwerp
CITIES = [
    ("Paris", 2.35, 48.86), ("Amsterdam", 4.90, 52.37), ("Rotterdam", 4.48, 51.92), ("The Hague", 4.31, 52.08),
    ("Utrecht", 5.12, 52.09), ("Breda", 4.78, 51.59), ("Eindhoven", 5.48, 51.44), ("Antwerp", 4.40, 51.22),
    ("Brussels", 4.35, 50.85), ("Ghent", 3.72, 51.05), ("Leuven", 4.70, 50.88), ("Liege", 5.57, 50.63),
    ("Namur", 4.87, 50.47), ("Charleroi", 4.44, 50.41), ("Dinant", 4.91, 50.26), ("Gembloux", 4.69, 50.56),
    ("Lille", 3.06, 50.63), ("Dunkirk", 2.38, 51.03), ("Calais", 1.86, 50.95), ("Boulogne", 1.61, 50.73),
    ("Abbeville", 1.83, 50.11), ("Amiens", 2.30, 49.89), ("Arras", 2.78, 50.29), ("Cambrai", 3.23, 50.18),
    ("St-Quentin", 3.29, 49.85), ("Laon", 3.62, 49.56), ("Montcornet", 4.02, 49.69), ("Reims", 4.03, 49.26),
    ("Soissons", 3.32, 49.38), ("Compiegne", 2.83, 49.42), ("Beauvais", 2.08, 49.43), ("Sedan", 4.94, 49.70),
    ("Charleville", 4.72, 49.77), ("Stonne", 4.92, 49.55), ("Verdun", 5.38, 49.16), ("Metz", 6.18, 49.12),
    ("Luxembourg", 6.13, 49.61), ("Maastricht", 5.69, 50.85), ("Aachen", 6.08, 50.78), ("Trier", 6.64, 49.75),
    ("Maubeuge", 3.97, 50.28), ("Valenciennes", 3.52, 50.36), ("Chalons", 4.36, 48.96),
]

# ---- Rivers: Natural Earth where it has them, hand-drawn otherwise
KEEP = {"Maas", "Seine", "Mosel", "Rhine", "Marne", "Schelde", "Lek", "Nederrijn", "Waal", "Somme", "Sûre", "IJssel"}
NAMES = {"Maas": "Meuse", "Schelde": "Scheldt", "Mosel": "Moselle", "Nederrijn": "Rhine", "Sûre": "Sure"}
rivers = []
for fn in ("ne_10m_rivers_lake_centerlines", "ne_10m_rivers_europe"):
    for f in load(fn):
        name = f["properties"].get("name")
        if name in KEEP:
            for l in lines(f["geometry"]):
                if near_bbox(l, 0.1):
                    rivers.append((NAMES.get(name, name), l))
HAND_RIVERS = {
    "Aisne": [(4.90, 49.09), (4.70, 49.40), (4.37, 49.51), (4.03, 49.43), (3.32, 49.38), (2.83, 49.42)],
    "Oise": [(4.08, 49.92), (3.63, 49.90), (3.36, 49.66), (3.00, 49.58), (2.83, 49.42), (2.47, 49.26), (2.10, 49.05), (2.09, 48.99)],
    "Sambre": [(3.69, 50.13), (3.97, 50.28), (4.44, 50.41), (4.87, 50.46)],
    "Lys": [(2.40, 50.64), (2.88, 50.69), (3.27, 50.83), (3.72, 51.05)],
    "Dyle": [(4.61, 50.72), (4.70, 50.88), (4.48, 51.03), (4.35, 51.08)],
    "Albert Canal": [(5.57, 50.64), (5.66, 50.85), (5.33, 50.93), (4.83, 51.18), (4.42, 51.24)],
    "Semois": [(5.53, 49.69), (5.07, 49.79), (4.73, 49.88)],
    "Chiers": [(5.85, 49.52), (5.37, 49.52), (5.17, 49.63), (4.98, 49.66)],
    "Escaut": [(3.23, 50.18), (3.52, 50.36), (3.59, 50.45), (3.39, 50.61), (3.60, 50.85), (3.72, 51.05)],
}
for name, l in HAND_RIVERS.items():
    rivers.append((name, [list(p) for p in l]))
rails = [l for f in load("ne_10m_railroads") for l in lines(f["geometry"]) if near_bbox(l, 0.1)]

def segs_km(l):
    pts = [to_km(p[0], p[1]) for p in l]
    return list(zip(pts, pts[1:]))

river_segs = [(name, s) for name, l in rivers for s in segs_km(l)]
rail_segs = [s for l in rails for s in segs_km(l)]

def lonlat(c, r):
    x, y = center(c, r)
    return LON_MIN + x / KM_LON, LAT_MAX - y / KM_LAT

def is_land(lon, lat):
    return any(in_poly(lon, lat, p) for p in land) and not any(in_poly(lon, lat, p) for p in lakes)

def in_any(lon, lat, ps):
    return any(in_ring(lon, lat, p) for p in ps)

city_hex = {}
for name, lon, lat in CITIES:
    x, y = to_km(lon, lat)
    rr = max(0, min(ROWS - 1, round((y - R) / (1.5 * R))))
    cc = max(0, min(COLS - 1, round((x - HEX_KM / 2) / HEX_KM - 0.5 * (rr & 1))))
    city_hex[(cc, rr)] = name

fort_hex = set()
for line in FORT_LINES:
    for (a, b) in zip(line, line[1:]):
        for t in range(21):
            lon = a[0] + (b[0] - a[0]) * t / 20
            lat = a[1] + (b[1] - a[1]) * t / 20
            x, y = to_km(lon, lat)
            rr = round((y - R) / (1.5 * R)); cc = round((x - HEX_KM / 2) / HEX_KM - 0.5 * (rr & 1))
            fort_hex.add((cc, rr))
for lon, lat in FORT_POINTS:
    x, y = to_km(lon, lat)
    rr = round((y - R) / (1.5 * R)); cc = round((x - HEX_KM / 2) / HEX_KM - 0.5 * (rr & 1))
    fort_hex.add((cc, rr))

terrain, country = [], []
for r in range(ROWS):
    trow, crow = [], []
    for c in range(COLS):
        lon, lat = lonlat(c, r)
        code = next((k for k, p in countries if in_poly(lon, lat, p)), None)
        if not is_land(lon, lat):
            t, code = "S", " "
        elif (c, r) in city_hex:
            t = "C"
        elif (c, r) in fort_hex:
            t = "X"
        elif in_any(lon, lat, FOREST):
            t = "F"
        elif in_any(lon, lat, HILLS):
            t = "H"
        elif in_any(lon, lat, POLDER):
            t = "P"
        else:
            t = "."
        trow.append(t)
        crow.append(code or ("G" if lon > 6.2 else "F"))
    terrain.append("".join(trow))
    country.append("".join(crow))

river_edges, city_bridges, rail_bridges = [], [], []
for r in range(ROWS):
    for c in range(COLS):
        for c2, r2 in neighbors(c, r):
            if (r2, c2) < (r, c):
                continue
            if terrain[r][c] == "S" or terrain[r2][c2] == "S":
                continue
            a, b = center(c, r), center(c2, r2)
            hit = next((name for name, s in river_segs if seg_cross(a, b, s[0], s[1])), None)
            if not hit:
                continue
            key = f"{c},{r}|{c2},{r2}"
            river_edges.append([key, hit])
            mid = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
            if (c, r) in city_hex or (c2, r2) in city_hex:
                city_bridges.append((key, hit, mid))
            elif any(seg_cross(a, b, s[0], s[1]) for s in rail_segs):
                rail_bridges.append((key, hit, mid))

# Keep every bridge at a city, and rail bridges no closer than BRIDGE_SPACING_KM along the same river.
BRIDGE_SPACING_KM = 30
kept = list(city_bridges)
for key, name, mid in rail_bridges:
    if all(n != name or math.dist(mid, m) >= BRIDGE_SPACING_KM for _, n, m in kept):
        kept.append((key, name, mid))
bridges = [k for k, _, _ in kept]

def path_d(coords, close=False):
    pts = [to_km(p[0], p[1]) for p in coords]
    d = "M" + " L".join(f"{x:.1f} {y:.1f}" for x, y in pts)
    return d + (" Z" if close else "")

coast = " ".join(path_d(p[0], True) for p in land) + " " + " ".join(path_d(p[0], True) for p in lakes)
border_lines = [l for f in load("ne_10m_admin_0_boundary_lines_land") for l in lines(f["geometry"]) if near_bbox(l, 0.1)]
borders = " ".join(path_d(l) for l in border_lines)
river_paths = {}
for name, l in rivers:
    river_paths.setdefault(name, []).append(path_d(l))

out = {
    "_readme": "Generated by tools/build_map.py from Natural Earth (public domain) plus hand-drawn terrain. Do not edit by hand; edit the script and rerun.",
    "name": "Northern France and the Low Countries, 1940",
    "hexKm": HEX_KM, "cols": COLS, "rows": ROWS,
    "bounds": {"lonMin": LON_MIN, "lonMax": LON_MAX, "latMin": LAT_MIN, "latMax": LAT_MAX, "kmPerDegLon": round(KM_LON, 3), "kmPerDegLat": KM_LAT},
    "terrain": terrain, "country": country,
    "cities": [{"name": n, "hex": [c, r]} for (c, r), n in sorted(city_hex.items(), key=lambda kv: kv[1])],
    "riverEdges": river_edges, "bridges": bridges,
    "art": {"land": coast, "borders": borders, "rivers": [{"name": k, "d": " ".join(v)} for k, v in river_paths.items()]},
}
with open(OUT, "w") as f:
    json.dump(out, f, separators=(",", ":"))
print(f"{COLS}x{ROWS} hexes, {len(river_edges)} river edges, {len(bridges)} bridges, {len(city_hex)} cities, {sum(t.count('S') for t in terrain)} sea hexes")
