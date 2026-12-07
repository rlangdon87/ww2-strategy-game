"""Build the v2 strategic map: Europe's land regions and sea zones on 1 September 1939, from Natural Earth (public domain).

Usage: python3 -I tools/build_regions.py <natural-earth-geojson-dir> <src/data dir> [preview.svg]

Needs shapely (pip install shapely). Reads from the Natural Earth geojson folder:
  ne_10m_admin_1_states_provinces, ne_50m_land
Reads src/data/france-1940-map.json and writes two files next to it:
  europe-regions.json      about 60 land regions and 8 sea zones, with owners, terrain, resources and adjacency
  france-hex-regions.json  the region (or sea zone) of every hex of the Battle of France map

Coordinates use the same flat projection as tools/build_map.py and tools/build_europe.py: kilometres from the
battle map's top-left corner, so regions line up with europe-context.json and the battle hexes.

Regions are built from modern provinces (admin-1) regrouped to 1939 borders. That is close enough at this
scale: Germany includes Austria, Bohemia-Moravia, Silesia, Pomerania, East Prussia and Memel; Poland includes
Vilnius and the lands that are now western Belarus and Ukraine; Romania includes Bessarabia and Bukovina;
Hungary includes Carpatho-Ukraine; Italy holds Albania and Libya. Not modelled: Finland's 1939 Karelia
and Petsamo, Danzig as a free city, and Southern Dobruja. Industry values are placeholders scaled from
the v2 design's starting Industry table; the economy work will tune them.
"""
import json, math, sys

from shapely.geometry import MultiPolygon, Point, Polygon, box, shape
import shapely
from shapely.ops import unary_union

DATA, OUTDIR = sys.argv[1], sys.argv[2]
PREVIEW = sys.argv[3] if len(sys.argv) > 3 else None

# Must match tools/build_map.py and tools/build_europe.py
LON_MIN, LAT_MAX, LAT0 = 1.55, 52.45, 50.5
KM_LAT = 111.2
KM_LON = 111.32 * math.cos(math.radians(LAT0))
HEX_KM = 10.0
HEX_R = HEX_KM / math.sqrt(3)
# Wider than the Europe context box (-12..42, 34..64) so that Narvik, the Caucasus oil, Egypt and Libya fit.
BOX = (-12.0, 29.0, 50.0, 71.0)  # lon min, lat min, lon max, lat max
SIMPLIFY_KM = 3.0


def to_km(lon, lat):
    return ((lon - LON_MIN) * KM_LON, (LAT_MAX - lat) * KM_LAT)


def km_geom(g):
    def f(a):
        a = a.copy()
        a[:, 0], a[:, 1] = (a[:, 0] - LON_MIN) * KM_LON, (LAT_MAX - a[:, 1]) * KM_LAT
        return a
    return shapely.transform(g, f)


def load(name):
    with open(f"{DATA}/{name}.geojson") as f:
        return json.load(f)["features"]


# ---------------------------------------------------------------- 1939 regions
# id: (name, 1939 owner, terrain, resource, fortress, industry, key city, notes)
# Terrain: clear, forest, hills, mountain, marsh, desert, arctic. Resource: oil, iron, coal or none.
REGIONS = {
    # Germany (Greater German Reich, 1 Sep 1939)
    "rhineland": ("Rhineland and Ruhr", "germany", "hills", "coal", True, 9, "Cologne", "Westwall along the French border"),
    "north_germany": ("Northern Germany", "germany", "clear", "none", False, 5, "Hamburg", "North Sea ports and Kiel"),
    "berlin": ("Berlin and Central Germany", "germany", "clear", "none", False, 9, "Berlin", "Capital"),
    "south_germany": ("Bavaria and Swabia", "germany", "hills", "none", False, 6, "Munich", ""),
    "silesia": ("Silesia", "germany", "clear", "coal", False, 3, "Breslau", ""),
    "east_prussia": ("East Prussia", "germany", "forest", "none", False, 1, "Konigsberg", "Includes Memel"),
    "austria": ("Austria (Ostmark)", "germany", "mountain", "none", False, 3, "Vienna", "Annexed 1938"),
    "bohemia": ("Bohemia-Moravia", "germany", "hills", "none", False, 3, "Prague", "German protectorate; Skoda works"),
    # Poland
    "west_poland": ("Western Poland", "poland", "clear", "none", False, 2, "Poznan", "Includes the Polish Corridor and Danzig"),
    "warsaw": ("Warsaw", "poland", "clear", "none", False, 3, "Warsaw", "Capital"),
    "south_poland": ("Krakow and Upper Silesia", "poland", "hills", "coal", False, 2, "Krakow", ""),
    "east_poland": ("Eastern Poland", "poland", "marsh", "none", False, 1, "Lwow", "Pripet Marshes; Vilnius and Lwow"),
    # Soviet Union (pre-September 1939 border)
    "leningrad": ("Leningrad", "ussr", "forest", "none", False, 5, "Leningrad", "Faces the Finnish border"),
    "murmansk": ("Murmansk and Archangel", "ussr", "arctic", "none", False, 1, "Murmansk", "Arctic convoy ports"),
    "byelorussia": ("Byelorussia and Smolensk", "ussr", "forest", "none", False, 3, "Minsk", ""),
    "moscow": ("Moscow and the Volga", "ussr", "forest", "none", False, 12, "Moscow", "Capital"),
    "kiev": ("Kiev and the Dnieper", "ussr", "clear", "iron", False, 5, "Kiev", "Krivoi Rog iron"),
    "donbas": ("Kharkov and the Donbas", "ussr", "clear", "coal", False, 6, "Kharkov", ""),
    "odessa": ("Odessa and Crimea", "ussr", "clear", "none", True, 2, "Odessa", "Sevastopol fortress"),
    "caucasus": ("Caucasus and the Lower Volga", "ussr", "mountain", "oil", False, 3, "Baku", "Maikop, Grozny and Baku oil; Stalingrad"),
    # United Kingdom and its holdings
    "southeast_england": ("London and the South East", "uk", "clear", "none", False, 12, "London", "Capital"),
    "england_wales": ("Industrial England and Wales", "uk", "hills", "coal", False, 13, "Birmingham", ""),
    "scotland": ("Scotland and Ulster", "uk", "hills", "none", False, 3, "Glasgow", "Scapa Flow fleet base"),
    "malta": ("Malta", "uk", "hills", "none", True, 0, "Valletta", "Island fortress"),
    "egypt": ("Egypt and Suez", "uk", "desert", "none", False, 1, "Cairo", "British-held; Suez Canal"),
    # France
    "france_north": ("Northern France", "france", "clear", "coal", False, 5, "Lille", "Nord coalfield and Channel coast"),
    "paris": ("Paris and the Loire", "france", "clear", "none", False, 6, "Paris", "Capital"),
    "france_west": ("Brittany and the Atlantic", "france", "clear", "none", False, 3, "Bordeaux", "Atlantic ports"),
    "france_east": ("Alsace-Lorraine and Burgundy", "france", "hills", "iron", True, 3, "Nancy", "Maginot Line; Lorraine iron"),
    "france_south": ("Southern France", "france", "mountain", "none", False, 2, "Marseille", "Toulon fleet base; Corsica"),
    "french_north_africa": ("French North Africa", "france", "desert", "none", False, 1, "Algiers", "Morocco, Algeria, Tunisia"),
    # Italy and its holdings
    "north_italy": ("Northern Italy", "italy", "mountain", "none", False, 8, "Milan", "Alpine frontier"),
    "central_italy": ("Central Italy and Sardinia", "italy", "hills", "none", False, 4, "Rome", "Capital"),
    "south_italy": ("Southern Italy", "italy", "hills", "none", False, 2, "Naples", "Taranto fleet base"),
    "sicily": ("Sicily", "italy", "hills", "none", False, 1, "Palermo", ""),
    "albania": ("Albania", "italy", "mountain", "none", False, 0, "Tirana", "Italian since April 1939"),
    "libya": ("Libya", "italy", "desert", "none", True, 0, "Tripoli", "Tobruk fortress"),
    # Neutrals and minor powers
    "spain": ("Spain", "spain", "hills", "none", False, 2, "Madrid", "British Gibraltar sits on its south coast; output still low after the Civil War"),
    "portugal": ("Portugal", "portugal", "hills", "none", False, 1, "Lisbon", ""),
    "ireland": ("Ireland", "ireland", "clear", "none", False, 1, "Dublin", ""),
    "belgium": ("Belgium", "belgium", "clear", "coal", True, 5, "Brussels", "Liege forts and Eben-Emael"),
    "netherlands": ("Netherlands", "netherlands", "marsh", "none", True, 5, "Amsterdam", "Fortress Holland water line"),
    "luxembourg": ("Luxembourg", "luxembourg", "forest", "none", False, 1, "Luxembourg", ""),
    "switzerland": ("Switzerland", "switzerland", "mountain", "none", True, 3, "Bern", "National Redoubt"),
    "denmark": ("Denmark", "denmark", "clear", "none", False, 2, "Copenhagen", ""),
    "south_norway": ("Southern Norway", "norway", "mountain", "none", False, 1, "Oslo", ""),
    "north_norway": ("Northern Norway", "norway", "arctic", "none", False, 0, "Narvik", "Narvik: winter route for Swedish ore"),
    "south_sweden": ("Southern Sweden", "sweden", "forest", "none", False, 3, "Stockholm", ""),
    "north_sweden": ("Norrland", "sweden", "arctic", "iron", False, 1, "Kiruna", "Kiruna iron ore"),
    "finland": ("Finland", "finland", "forest", "none", True, 1, "Helsinki", "Mannerheim Line"),
    "baltic_states": ("Baltic States", "baltic_states", "forest", "none", False, 2, "Riga", "Estonia, Latvia, Lithuania"),
    "slovakia": ("Slovakia", "slovakia", "mountain", "none", False, 1, "Bratislava", "German client state"),
    "hungary": ("Hungary", "hungary", "clear", "none", False, 2, "Budapest", "Includes Carpatho-Ukraine"),
    "romania": ("Romania", "romania", "hills", "oil", False, 2, "Bucharest", "Ploiesti oil; Bessarabia"),
    "yugoslavia": ("Yugoslavia", "yugoslavia", "mountain", "none", False, 2, "Belgrade", ""),
    "bulgaria": ("Bulgaria", "bulgaria", "mountain", "none", False, 1, "Sofia", ""),
    "greece": ("Greece", "greece", "mountain", "none", True, 2, "Athens", "Metaxas Line"),
    "crete": ("Crete", "greece", "mountain", "none", False, 0, "Heraklion", ""),
    "turkey": ("Turkey", "turkey", "mountain", "none", False, 3, "Ankara", "Holds the Straits"),
}

# 1939 nations. Side on 1 September 1939: axis, allies, neutral (with the v2 design's starting lean), or comintern.
NATIONS = {
    "germany": ("Germany", "axis", None), "italy": ("Italy", "neutral", 2), "uk": ("United Kingdom", "allies", None),
    "france": ("France", "allies", None), "poland": ("Poland", "allies", None), "ussr": ("Soviet Union", "neutral", 0),
    "spain": ("Spain", "neutral", 1), "portugal": ("Portugal", "neutral", 0), "ireland": ("Ireland", "neutral", 0),
    "belgium": ("Belgium", "neutral", 0), "netherlands": ("Netherlands", "neutral", 0), "luxembourg": ("Luxembourg", "neutral", 0),
    "switzerland": ("Switzerland", "neutral", 0), "denmark": ("Denmark", "neutral", 0), "norway": ("Norway", "neutral", 0),
    "sweden": ("Sweden", "neutral", 0), "finland": ("Finland", "neutral", 0), "baltic_states": ("Baltic States", "neutral", 0),
    "slovakia": ("Slovakia", "axis", None), "hungary": ("Hungary", "neutral", 1), "romania": ("Romania", "neutral", 1),
    "yugoslavia": ("Yugoslavia", "neutral", 1), "bulgaria": ("Bulgaria", "neutral", 1), "greece": ("Greece", "neutral", 0),
    "turkey": ("Turkey", "neutral", 0),
}

# Whole modern countries -> region
COUNTRY_REGION = {
    "AUT": "austria", "CZE": "bohemia", "ESP": "spain", "AND": "spain", "GIB": "spain", "PRT": "portugal", "IRL": "ireland",
    "BEL": "belgium", "NLD": "netherlands", "LUX": "luxembourg", "CHE": "switzerland", "LIE": "switzerland",
    "DNK": "denmark", "FIN": "finland", "ALD": "finland", "EST": "baltic_states", "LVA": "baltic_states", "LTU": "baltic_states",
    "SVK": "slovakia", "HUN": "hungary", "ROU": "romania", "MDA": "romania", "BGR": "bulgaria", "TUR": "turkey",
    "SVN": "yugoslavia", "HRV": "yugoslavia", "BIH": "yugoslavia", "SRB": "yugoslavia", "MNE": "yugoslavia",
    "MKD": "yugoslavia", "KOS": "yugoslavia", "ALB": "albania", "MLT": "malta", "EGY": "egypt", "LBY": "libya",
    "DZA": "french_north_africa", "TUN": "french_north_africa", "MAR": "french_north_africa",
    "GEO": "caucasus", "ARM": "caucasus", "AZE": "caucasus", "SMR": "central_italy", "VAT": "central_italy", "MCO": "france_south",
}

# Provinces by name (adm0, name) -> region; used where the 1939 border or our grouping cuts a modern country.
BY_NAME = {
    ("DEU", ("Nordrhein-Westfalen", "Rheinland-Pfalz", "Saarland", "Hessen")): "rhineland",
    ("DEU", ("Niedersachsen", "Bremen", "Hamburg", "Schleswig-Holstein")): "north_germany",
    ("DEU", ("Berlin", "Brandenburg", "Mecklenburg-Vorpommern", "Sachsen-Anhalt", "Sachsen", "Thüringen")): "berlin",
    ("DEU", ("Bayern", "Baden-Württemberg")): "south_germany",
    ("POL", ("West Pomeranian", "Lubusz")): "berlin",
    ("POL", ("Lower Silesian", "Opole")): "silesia",
    ("POL", ("Warmian-Masurian",)): "east_prussia",
    ("RUS", ("Kaliningrad",)): "east_prussia",
    ("LTU", ("Klaipedos",)): "east_prussia",
    ("POL", ("Greater Poland", "Pomeranian", "Kuyavian-Pomeranian", "Łódź")): "west_poland",
    ("POL", ("Masovian", "Podlachian", "Lublin")): "warsaw",
    ("POL", ("Silesian", "Lesser Poland", "Subcarpathian", "Świętokrzyskie")): "south_poland",
    ("BLR", ("Grodno", "Brest")): "east_poland",
    ("UKR", ("Volyn", "Rivne", "L'viv", "Ternopil'", "Ivano-Frankivs'k")): "east_poland",
    ("LTU", ("Vilniaus",)): "east_poland",
    ("UKR", ("Transcarpathia",)): "hungary",
    ("UKR", ("Chernivtsi",)): "romania",
    ("GRC", ("Kriti",)): "crete",
}
BY_ADMIN_REGION = {  # (adm0, Natural Earth 'region' field) -> region
    "FRA": {"Hauts-de-France": "france_north", "Normandie": "france_north", "Île-de-France": "paris",
            "Centre-Val de Loire": "paris", "Bretagne": "france_west", "Pays de la Loire": "france_west",
            "Nouvelle-Aquitaine": "france_west", "Grand Est": "france_east", "Bourgogne-Franche-Comté": "france_east",
            "Auvergne-Rhône-Alpes": "france_south", "Occitanie": "france_south",
            "Provence-Alpes-Côte-d'Azur": "france_south", "Corse": "france_south"},
    "ITA": {r: "north_italy" for r in ("Piemonte", "Lombardia", "Liguria", "Veneto", "Emilia-Romagna",
                                        "Trentino-Alto Adige", "Friuli-Venezia Giulia", "Valle d'Aosta")}
           | {r: "central_italy" for r in ("Toscana", "Umbria", "Marche", "Lazio", "Abruzzo", "Molise", "Sardegna")}
           | {r: "south_italy" for r in ("Campania", "Apulia", "Basilicata", "Calabria")} | {"Sicily": "sicily"},
}
# Nearest seed (lon, lat) inside countries split without a clean grouping.
SEEDS = {
    "RUS": {"leningrad": (31.0, 59.5), "murmansk": (37.0, 66.5), "byelorussia": (29.0, 54.0), "moscow": (39.0, 56.0),
            "donbas": (37.5, 49.5), "odessa": (33.0, 45.5), "caucasus": (43.0, 46.0)},
    "BLR": {"byelorussia": (28.0, 54.0)},
    "UKR": {"kiev": (30.5, 50.0), "donbas": (37.0, 48.5), "odessa": (32.0, 46.5)},
    "NOR": {"south_norway": (9.5, 60.5), "north_norway": (17.0, 68.5)},
    "SWE": {"south_sweden": (15.5, 58.5), "north_sweden": (19.0, 66.0)},
    "GRC": {"greece": (22.0, 39.5)},
}
RUSSIA_MAX_LON = 48.5  # leave out provinces beyond the Volga


def region_of(p):
    a3, name, reg = p["adm0_a3"], p["name"], p.get("region")
    for (c, names), rid in BY_NAME.items():
        if a3 == c and name in names:
            return rid
    if a3 == "GBR":
        unit = p.get("geonunit")
        if unit in ("Scotland", "Northern Ireland"):
            return "scotland"
        return "southeast_england" if reg in ("Greater London", "South East", "East", "Eastern") else "england_wales"
    if a3 in BY_ADMIN_REGION:
        return BY_ADMIN_REGION[a3].get(reg)
    if a3 in COUNTRY_REGION:
        return COUNTRY_REGION[a3]
    if a3 in SEEDS:
        lon, lat = p["longitude"], p["latitude"]
        if a3 == "RUS" and (lon > RUSSIA_MAX_LON or lat > 70):
            return None
        k = math.cos(math.radians(lat))
        return min(SEEDS[a3], key=lambda r: math.hypot((SEEDS[a3][r][0] - lon) * k, SEEDS[a3][r][1] - lat))
    return None


clip = box(*BOX)
parts = {r: [] for r in REGIONS}
for f in load("ne_10m_admin_1_states_provinces"):
    p = f["properties"]
    rid = region_of(p)
    if not rid or p.get("region") == "Canary Is.":
        continue
    g = shape(f["geometry"]).buffer(0)
    if not g.intersects(clip):
        continue
    parts[rid].append(g.intersection(clip))

regions_ll = {}
for rid, gs in parts.items():
    if not gs:
        raise SystemExit(f"region {rid} has no provinces")
    regions_ll[rid] = unary_union(gs)

# Drop far-off islands (Azores, Madeira, Balearics stay) by keeping polygons above 30 km² or near the main body.
def polys(g):
    return list(g.geoms) if isinstance(g, MultiPolygon) else [g] if isinstance(g, Polygon) else [
        x for x in getattr(g, "geoms", []) if isinstance(x, Polygon)]


regions = {}
for rid, g in regions_ll.items():
    gk = km_geom(g).buffer(2).buffer(-2)  # close the small gaps between neighbouring provinces
    # Drop slivers left between provinces (any hole under 500 km²) and specks under 30 km².
    keep = [Polygon(q.exterior, [h for h in q.interiors if Polygon(h).area > 500]) for q in polys(gk) if q.area > 30]
    regions[rid] = MultiPolygon(keep) if len(keep) > 1 else keep[0]

# ---------------------------------------------------------------- sea zones
land = unary_union([shape(f["geometry"]).buffer(0) for f in load("ne_50m_land")]).intersection(clip)
water = clip.difference(land)
# Keep the connected sea; drop the Caspian, the Red Sea and the Gulf, which do not join the European seas here.
water = unary_union([w for w in polys(water)
                     if not (w.centroid.x > 46 or (w.centroid.y < 30.5 and w.centroid.x > 32)) and w.area > 0.002])

# (id, name, generous lon/lat polygon). Earlier zones win where polygons overlap; leftovers go to the nearest zone.
SEA_DEFS = [
    ("baltic", "Baltic Sea", [(9.0, 53.0), (31.0, 53.0), (31.0, 67.0), (16.0, 67.0), (12.5, 59.5), (11.7, 57.7),
                              (10.6, 57.75), (9.8, 55.5), (9.6, 54.3)]),
    ("black_sea", "Black Sea", [(27.0, 40.95), (42.0, 40.95), (42.0, 48.0), (27.0, 48.0)]),
    ("channel", "English Channel", [(-5.75, 50.0), (-5.1, 48.4), (1.5, 48.4), (1.85, 50.95), (1.35, 51.13), (0.0, 51.25),
                                    (-2.0, 51.0), (-3.5, 50.8), (-4.6, 50.45), (-5.4, 50.15)]),
    ("arctic", "Norwegian Sea and Arctic", [(-12.0, 61.0), (5.0, 61.3), (12.0, 64.0), (30.0, 63.5), (50.0, 63.5),
                                            (50.0, 71.0), (-12.0, 71.0)]),
    ("north_sea", "North Sea", [(-3.0, 58.65), (-3.0, 61.5), (13.0, 61.5), (13.0, 53.0), (1.85, 50.95), (1.35, 51.13),
                                (-0.5, 51.6), (-1.5, 53.5), (-3.5, 56.0)]),
    ("west_med", "Western Mediterranean", [(-5.6, 29.0), (-5.6, 37.0), (0.0, 44.5), (9.0, 44.6), (12.0, 42.5),
                                           (15.0, 40.5), (16.0, 38.6), (15.65, 38.2), (15.1, 37.5), (12.6, 37.6),
                                           (11.0, 37.0), (11.0, 29.0)]),
    ("east_med", "Eastern Mediterranean", [(10.0, 29.0), (37.0, 29.0), (37.0, 46.5), (10.0, 46.5)]),
    ("atlantic", "Atlantic", [(-12.0, 29.0), (2.0, 29.0), (2.0, 62.0), (-12.0, 62.0)]),
]
claimed = None
zones_ll = {}
for sid, _, pts in SEA_DEFS:
    z = water.intersection(Polygon(pts))
    if claimed is not None:
        z = z.difference(claimed)
    zones_ll[sid] = z
    claimed = z if claimed is None else claimed.union(z)
for w in polys(water.difference(claimed).buffer(0)):
    if w.area < 1e-6:
        continue
    near = min(zones_ll, key=lambda s: zones_ll[s].distance(w))
    zones_ll[near] = zones_ll[near].union(w)

zones = {}
for sid, g in zones_ll.items():
    gk = km_geom(g).buffer(0)
    keep = [q for q in polys(gk) if q.area > 50]
    zones[sid] = MultiPolygon(keep) if len(keep) > 1 else keep[0]

# ---------------------------------------------------------------- adjacency
# Short sea crossings that armies used without a fleet; listed in both "land" and "straits".
STRAITS = [("sicily", "south_italy"), ("denmark", "south_sweden"), ("spain", "french_north_africa"),
           ("odessa", "caucasus")]  # Messina, the Sound, Gibraltar, Kerch

land_adj = {r: set() for r in regions}
ids = list(regions)
for i, a in enumerate(ids):
    ga = regions[a].buffer(1.5)
    for b in ids[i + 1:]:
        if ga.intersects(regions[b]) and ga.intersection(regions[b]).area > 2:
            land_adj[a].add(b)
            land_adj[b].add(a)
for a, b in STRAITS:
    land_adj[a].add(b)
    land_adj[b].add(a)

sea_adj = {r: set() for r in regions}
for r, g in regions.items():
    gb = g.buffer(8)
    for s, z in zones.items():
        if gb.intersects(z) and gb.intersection(z).area > 5:
            sea_adj[r].add(s)
zone_adj = {s: set() for s in zones}
for i, a in enumerate(zones):
    for b in list(zones)[i + 1:]:
        if zones[a].buffer(3).intersects(zones[b]):
            zone_adj[a].add(b)
            zone_adj[b].add(a)


# ---------------------------------------------------------------- output
def path_d(g, tol=SIMPLIFY_KM):
    out = []
    for q in polys(g.simplify(tol, preserve_topology=True)):
        for ring in [q.exterior, *q.interiors]:
            pts = list(ring.coords)[:-1]
            if len(pts) < 3:
                continue
            out.append("M" + " L".join(f"{x:.0f} {y:.0f}" for x, y in pts) + " Z")
    return " ".join(out)


def centre(g):
    main = max(polys(g), key=lambda q: q.area)
    c = main.centroid
    if not main.contains(c):
        c = main.representative_point()
    return [round(c.x), round(c.y)]


x0, y0 = to_km(BOX[0], BOX[3])
x1, y1 = to_km(BOX[2], BOX[1])
out = {
    "_readme": "Generated by tools/build_regions.py from Natural Earth (public domain). Kilometres in the battle map's "
               "frame (same as europe-context.json). Borders as of 1 September 1939. Industry values are placeholders. "
               "Do not edit by hand; edit the script and rerun.",
    "bounds": [round(x0), round(y0), round(x1 - x0), round(y1 - y0)],
    "terrainTypes": ["clear", "forest", "hills", "mountain", "marsh", "desert", "arctic"],
    "resourceTypes": ["oil", "iron", "coal", "none"],
    "nations": [{"id": n, "name": nm, "side1939": side, **({"lean": lean} if lean is not None else {})}
                for n, (nm, side, lean) in NATIONS.items()],
    "regions": [],
    "seaZones": [],
}
for rid, (name, owner, terrain, res, fort, ind, city, notes) in REGIONS.items():
    assert owner in NATIONS, owner
    out["regions"].append({
        "id": rid, "name": name, "owner": owner, "terrain": terrain, "resource": res, "fortress": fort,
        "industry": ind, "city": city, **({"notes": notes} if notes else {}),
        "centroid": centre(regions[rid]),
        "land": sorted(land_adj[rid]), "straits": sorted(b for a, b in STRAITS if a == rid) + sorted(a for a, b in STRAITS if b == rid),
        "sea": sorted(sea_adj[rid]),
        "outline": path_d(regions[rid]),
    })
for sid, name, _ in SEA_DEFS:
    out["seaZones"].append({
        "id": sid, "name": name, "centroid": centre(zones[sid]),
        "sea": sorted(zone_adj[sid]),
        "coast": sorted(r for r in regions if sid in sea_adj[r]),
        "outline": path_d(zones[sid], 4.0),
    })
with open(f"{OUTDIR}/europe-regions.json", "w") as f:
    json.dump(out, f, separators=(",", ":"))

# ---------------------------------------------------------------- France hexes -> regions
with open(f"{OUTDIR}/france-1940-map.json") as f:
    fm = json.load(f)
COUNTRY_LETTER = {"F": "france", "B": "belgium", "N": "netherlands", "G": "germany", "L": "luxembourg", "U": "uk"}
all_areas = {**regions, **zones}
codes, key, rows = {}, {}, []
used = []
for r in range(fm["rows"]):
    row = ""
    for c in range(fm["cols"]):
        x, y = HEX_KM * (c + 0.5 * (r & 1)) + HEX_KM / 2, HEX_R + 1.5 * HEX_R * r
        pt = Point(x, y)
        sea = fm["terrain"][r][c] == "S"
        if sea:
            cands = zones
        else:
            owner = COUNTRY_LETTER[fm["country"][r][c]]
            cands = {k: v for k, v in regions.items() if REGIONS[k][1] == owner}
        rid = next((k for k, g in cands.items() if g.contains(pt)), None) or min(cands, key=lambda k: cands[k].distance(pt))
        if rid not in codes:
            codes[rid] = "abcdefghijklmnopqrstuvwxyz"[len(codes)]
            key[codes[rid]] = rid
        row += codes[rid]
    rows.append(row)
with open(f"{OUTDIR}/france-hex-regions.json", "w") as f:
    json.dump({
        "_readme": "Generated by tools/build_regions.py. The strategic region (or sea zone) of every hex of "
                   "france-1940-map.json: rows[r][c] is a letter, key maps it to an id in europe-regions.json.",
        "map": "france-1940-map.json", "cols": fm["cols"], "rows": fm["rows"], "key": key, "hexes": rows,
    }, f, indent=1)

print(f"{len(regions)} regions, {len(zones)} sea zones; France map uses {len(key)}: {', '.join(key.values())}")

# ---------------------------------------------------------------- optional preview (SVG; render it to PNG yourself)
if PREVIEW:
    side_fill = {"axis": "#9a8f7a", "allies": "#7d93ab", "neutral": "#c9c2a8"}
    own_fill = {"germany": "#8c7f68", "italy": "#a89a6a", "ussr": "#a0756b", "uk": "#6f86a3", "france": "#8aa0bb", "poland": "#9fb0c4"}
    vb = out["bounds"]
    s = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vb[0]} {vb[1]} {vb[2]} {vb[3]}" width="{vb[2] // 2}" height="{vb[3] // 2}">',
         f'<rect x="{vb[0]}" y="{vb[1]}" width="{vb[2]}" height="{vb[3]}" fill="#dfe6ea"/>',
         f'<path d="{path_d(km_geom(land), 4)}" fill="#ece8dc" fill-rule="evenodd"/>']
    sea_cols = ["#b9cfdd", "#c7d9e5"]
    for i, z in enumerate(out["seaZones"]):
        s.append(f'<path d="{z["outline"]}" fill="{sea_cols[i % 2]}" stroke="#6f8fa6" stroke-width="2" fill-rule="evenodd"/>')
    seen = {}
    for rg in out["regions"]:
        fill = own_fill.get(rg["owner"]) or side_fill[NATIONS[rg["owner"]][1]]
        k = seen[rg["owner"]] = seen.get(rg["owner"], -1) + 1
        shade = [1.0, 0.9, 1.08, 0.82][k % 4]  # neighbours of one owner in slightly different shades
        fill = "#" + "".join(f"{min(255, int(int(fill[i:i + 2], 16) * shade)):02x}" for i in (1, 3, 5))
        s.append(f'<path d="{rg["outline"]}" fill="{fill}" stroke="#3b3529" stroke-width="2.5" fill-rule="evenodd"/>')
    for rg in out["regions"]:
        x, y = rg["centroid"]
        for b in rg["land"]:
            if b > rg["id"]:
                bx, by = next(q["centroid"] for q in out["regions"] if q["id"] == b)
                dash = ' stroke-dasharray="10 8"' if b in rg["straits"] else ""
                s.append(f'<line x1="{x}" y1="{y}" x2="{bx}" y2="{by}" stroke="#ffffff" stroke-opacity="0.55" stroke-width="3"{dash}/>')
    for rg in out["regions"]:
        x, y = rg["centroid"]
        mark = {"oil": "#111", "iron": "#b5502e", "coal": "#555"}.get(rg["resource"])
        if mark:
            s.append(f'<rect x="{x - 26}" y="{y + 8}" width="14" height="14" fill="{mark}" stroke="#fff" stroke-width="2"/>')
        if rg["fortress"]:
            s.append(f'<polygon points="{x + 12},{y + 8} {x + 28},{y + 8} {x + 20},{y + 22}" fill="#fff" stroke="#000" stroke-width="2"/>')
        s.append(f'<text x="{x}" y="{y}" font-family="Georgia,serif" font-size="30" text-anchor="middle" fill="#111" '
                 f'stroke="#fff" stroke-width="6" paint-order="stroke">{rg["name"]} ({rg["industry"]})</text>')
    for z in out["seaZones"]:
        x, y = z["centroid"]
        s.append(f'<text x="{x}" y="{y}" font-family="Georgia,serif" font-style="italic" font-size="40" text-anchor="middle" fill="#2f5670">{z["name"]}</text>')
    s.append("</svg>")
    with open(PREVIEW, "w") as f:
        f.write("\n".join(s))
