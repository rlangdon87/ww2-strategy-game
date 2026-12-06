"""Write the Battle of France scenarios. Unit positions are longitude/latitude; the game snaps them to hexes.

Usage: python3 -I tools/build_scenarios.py   (run from the repo root)
Checks that no two units start in the same hex or at sea.
"""
import json, math

MAP = json.load(open("src/data/france-1940-map.json"))

def to_hex(lon, lat):
    R = MAP["hexKm"] / math.sqrt(3); b = MAP["bounds"]
    x = (lon - b["lonMin"]) * b["kmPerDegLon"]; y = (b["latMax"] - lat) * b["kmPerDegLat"]
    row = max(0, min(MAP["rows"] - 1, round((y - R) / (1.5 * R))))
    col = max(0, min(MAP["cols"] - 1, round((x - MAP["hexKm"] / 2) / MAP["hexKm"] - 0.5 * (row & 1))))
    return col, row

def U(id, name, side, type, at, quality="regular", steps=None, turn=None):
    u = {"id": id, "name": name, "side": side, "type": type, "quality": quality, "at": list(at)}
    if steps: u["steps"] = steps
    if turn: u["arrivesTurn"] = turn
    u["nation"] = "de" if side == "german" else "nl" if id.startswith("a-nl") else "be" if id.startswith("a-be-") or id[:5] in ("a-be1", "a-be2", "a-be3", "a-be4", "a-be5", "a-be6", "a-be7") else "uk" if id.startswith("a-bef") else "fr"
    return u

GERMAN = [
    # Army Group B: Holland and northern Belgium
    U("g-x", "X Corps", "german", "infantry", (6.30, 52.10)),
    U("g-xxvi", "XXVI Corps", "german", "infantry", (6.05, 51.75)),
    U("g-9pz", "9th Panzer Division", "german", "armor", (6.25, 51.88), steps=2),
    U("g-ix", "IX Corps", "german", "infantry", (6.30, 51.42)),
    U("g-iv", "IV Corps", "german", "infantry", (6.20, 51.20)),
    U("g-xi", "XI Corps", "german", "infantry", (6.05, 51.05)),
    U("g-xvi", "XVI Panzer Corps", "german", "armor", (6.25, 50.95), "veteran"),
    U("g-xxvii", "XXVII Corps", "german", "infantry", (6.25, 50.78)),
    # Army Group A: the Ardennes
    U("g-viii", "VIII Corps", "german", "infantry", (6.45, 50.62)),
    U("g-v", "V Corps", "german", "infantry", (6.50, 50.45)),
    U("g-xv", "XV Panzer Corps", "german", "armor", (6.25, 50.35), "veteran"),
    U("g-ii", "II Corps", "german", "infantry", (6.40, 50.25)),
    U("g-iii", "III Corps", "german", "infantry", (6.62, 50.15)),
    U("g-xli", "XLI Panzer Corps", "german", "armor", (6.30, 50.06)),
    U("g-xviii", "XVIII Corps", "german", "infantry", (6.48, 50.00)),
    U("g-xix", "XIX Panzer Corps", "german", "armor", (6.20, 49.86), "veteran"),
    U("g-xiv", "XIV Motorised Corps", "german", "motorized", (6.58, 49.92)),
    U("g-vi", "VI Corps", "german", "infantry", (6.45, 49.80)),
    U("g-vii", "VII Corps", "german", "infantry", (6.40, 49.60)),
    U("g-xiii", "XIII Corps", "german", "infantry", (6.55, 49.45)),
    U("g-xxiii", "XXIII Corps", "german", "infantry", (6.68, 49.30)),
    U("g-1a", "1st Army (Saar front)", "german", "infantry", (6.72, 49.12)),
    # Reserves
    U("g-xl", "XL Corps (reserve)", "german", "infantry", (6.72, 50.30), turn=3),
    U("g-xliv", "XLIV Corps (reserve)", "german", "infantry", (6.72, 50.65), turn=4),
    U("g-xxxix", "XXXIX Motorised Corps", "german", "motorized", (6.72, 49.95), turn=5),
]
ALLIED = [
    # Netherlands
    U("a-nl1", "Dutch I Corps", "allied", "infantry", (4.50, 52.02), "green"),
    U("a-nl2", "Dutch II Corps", "allied", "infantry", (5.55, 52.08), "green"),
    U("a-nl4", "Dutch IV Corps", "allied", "infantry", (5.58, 51.95), "green"),
    U("a-nl3", "Dutch III Corps", "allied", "infantry", (5.78, 51.55), "green", steps=2),
    # Belgium
    U("a-be-ee", "Fort Eben-Emael", "allied", "fortress", (5.68, 50.80), steps=1),
    U("a-be-lg", "Liege forts", "allied", "fortress", (5.57, 50.63)),
    U("a-be-nm", "Namur forts", "allied", "fortress", (4.87, 50.47)),
    U("a-be1", "Belgian I Corps", "allied", "infantry", (5.55, 51.00), "green"),
    U("a-be2", "Belgian II Corps", "allied", "infantry", (5.20, 51.10), "green"),
    U("a-be3", "Belgian III Corps", "allied", "infantry", (5.40, 50.72)),
    U("a-be5", "Belgian V Corps", "allied", "infantry", (5.00, 50.92), "green"),
    U("a-be6", "Belgian VI Corps", "allied", "infantry", (4.80, 51.25), "green"),
    U("a-be4", "Belgian IV Corps", "allied", "infantry", (4.55, 51.10), "green"),
    U("a-be7", "Belgian VII Corps", "allied", "infantry", (5.10, 50.38), "green"),
    U("a-be-cav", "Belgian Cavalry Corps", "allied", "motorized", (4.60, 50.95), "green", steps=2),
    U("a-be-ch", "Chasseurs Ardennais", "allied", "infantry", (5.62, 50.12), "green", steps=1),
    # French 7th Army and the BEF on the Belgian border
    U("a-1dlm", "1re DLM (7th Army)", "allied", "motorized", (2.60, 50.95), steps=2),
    U("a-7-i", "French I Corps (7th Army)", "allied", "infantry", (2.90, 50.85)),
    U("a-7-xvi", "French XVI Corps (7th Army)", "allied", "infantry", (2.45, 50.78)),
    U("a-bef1", "BEF I Corps", "allied", "infantry", (3.15, 50.60)),
    U("a-bef2", "BEF II Corps", "allied", "infantry", (3.28, 50.52)),
    U("a-bef3", "BEF III Corps", "allied", "infantry", (2.95, 50.55)),
    # French 1st Army
    U("a-cc", "Cavalry Corps (2e, 3e DLM)", "allied", "motorized", (3.62, 50.38)),
    U("a-1-iii", "French III Corps (1st Army)", "allied", "infantry", (3.78, 50.30)),
    U("a-1-iv", "French IV Corps (1st Army)", "allied", "infantry", (3.95, 50.22)),
    U("a-1-v", "French V Corps (1st Army)", "allied", "infantry", (3.48, 50.24)),
    # French 9th Army, thin on the Meuse
    U("a-9-ii", "French II Corps (9th Army)", "allied", "infantry", (4.30, 50.16), "green"),
    U("a-9-xi", "French XI Corps (9th Army)", "allied", "infantry", (4.52, 50.05), "green"),
    U("a-9-xli", "French XLI Corps (9th Army)", "allied", "infantry", (4.66, 49.86), "green"),
    # French 2nd Army at Sedan
    U("a-2-x", "French X Corps (2nd Army)", "allied", "infantry", (4.95, 49.63), "green"),
    U("a-2-xviii", "French XVIII Corps (2nd Army)", "allied", "infantry", (5.22, 49.58)),
    U("a-2-col", "Colonial Corps (2nd Army)", "allied", "infantry", (5.40, 49.44)),
    # Maginot Line
    U("a-mag1", "Maginot sector Montmedy", "allied", "fortress", (5.62, 49.47)),
    U("a-mag2", "Maginot sector Thionville", "allied", "fortress", (6.15, 49.42)),
    U("a-mag3", "Maginot sector Boulay", "allied", "fortress", (6.55, 49.22)),
    U("a-3-xxiv", "French XXIV Corps (3rd Army)", "allied", "infantry", (5.95, 49.33)),
    U("a-3-xlii", "French XLII Corps (3rd Army)", "allied", "infantry", (6.35, 49.10)),
    U("a-3-vi", "French VI Corps (3rd Army)", "allied", "infantry", (5.80, 49.18)),
    U("a-4-xx", "French XX Corps (4th Army)", "allied", "infantry", (6.62, 48.90)),
    # Reserves
    U("a-xxi", "French XXI Corps (3e DIM)", "allied", "motorized", (4.70, 49.38), turn=2),
    U("a-3dcr", "3e DCR", "allied", "armor", (4.55, 49.30), steps=2, turn=2),
    U("a-1dcr", "1re DCR", "allied", "armor", (4.20, 50.00), steps=2, turn=2),
    U("a-2dcr", "2e DCR", "allied", "armor", (4.36, 48.96), steps=2, turn=3),
    U("a-6a", "6th Army (Touchon)", "allied", "infantry", (3.80, 49.20), turn=3),
    U("a-4dcr", "4e DCR (de Gaulle)", "allied", "armor", (3.62, 49.50), "green", steps=2, turn=4),
    U("a-6a-vii", "French VII Corps (6th Army)", "allied", "infantry", (3.30, 49.28), turn=4),
    U("a-10a", "10th Army (Somme)", "allied", "infantry", (2.30, 49.75), turn=5),
    U("a-7-xxiii", "French XXIII Corps (Somme)", "allied", "infantry", (2.70, 49.55), turn=5),
    U("a-bef-arm", "British 1st Armoured Division", "allied", "armor", (1.80, 49.95), steps=2, turn=6),
    U("a-wey1", "Weygand Line divisions (Aisne)", "allied", "infantry", (3.00, 49.30), turn=6),
    U("a-wey2", "Weygand Line divisions (Champagne)", "allied", "infantry", (4.05, 49.10), turn=7),
]
GERMAN += [
    U("g-hq-b", "Army Group B HQ", "german", "hq", (6.55, 51.05)),
    U("g-hq-kleist", "Panzergruppe Kleist HQ", "german", "hq", (6.68, 49.80)),
]
ALLIED += [
    U("a-hq-1", "1st Army Group HQ (Billotte)", "allied", "hq", (3.05, 50.25)),
    U("a-hq-2", "2nd Army Group HQ (Pretelat)", "allied", "hq", (6.10, 48.75)),
]
# Deep objectives are worth more, so a breakthrough pays off; border towns are worth little.
PLACES = [("Paris", 15), ("Dunkirk", 4), ("Calais", 3), ("Boulogne", 3), ("Abbeville", 5), ("Amiens", 4), ("Arras", 2), ("Lille", 3),
          ("Brussels", 4), ("Antwerp", 3), ("Rotterdam", 2), ("The Hague", 2), ("Amsterdam", 2), ("Liege", 1), ("Namur", 1),
          ("Sedan", 1), ("Reims", 4), ("Laon", 2), ("Soissons", 3), ("Compiegne", 3), ("Verdun", 2), ("Metz", 2)]

# Tempo bonuses: Germany scores extra, kept for good, for holding these by the end of its turn N (roughly the historical pace).
EARLY_CAMPAIGN = {"Sedan": {"by": 2, "vp": 2}, "Abbeville": {"by": 5, "vp": 4}, "Dunkirk": {"by": 9, "vp": 3}, "Paris": {"by": 12, "vp": 5}}

def dates(start_day, month_start, n, step=3):
    out = []; d, m = start_day, month_start
    for _ in range(n):
        out.append(f"{d} {'May' if m == 5 else 'Jun'}")
        d += step
        if m == 5 and d > 31: d -= 31; m = 6
    return out

def check(units):
    seen = {}
    for u in units:
        h = to_hex(*u["at"])
        t = MAP["terrain"][h[1]][h[0]]
        assert t != "S", f"{u['id']} is at sea {h}"
        assert h not in seen, f"{u['id']} shares hex {h} with {seen[h]}"
        seen[h] = u["id"]

campaign = {
    "_readme": "Battle of France, 10 May to 21 June 1940. Units are placed by longitude/latitude. Generated by tools/build_scenarios.py.",
    "id": "france-1940", "name": "The Battle of France", "mapId": "france-1940",
    "description": "10 May 1940. Germany attacks the Netherlands, Belgium and France. The Allies expect the main blow in central Belgium. The real one is coming through the Ardennes.",
    "turns": 15, "dates": dates(10, 5, 15), "firstSide": "german", "supplyRange": 14, "focus": [5.0, 50.2],
    "aiHints": {"alliedAdvance": {"places": ["Brussels", "Antwerp", "Namur"], "untilTurn": 3, "radius": 9},
                "_readme": "The Allied computer moves its northern armies up to the Dyle line (Antwerp-Brussels-Namur) in the first turns, as Plan D did."},
    "sides": {
        "german": {"name": "Germany", "supplyEdge": "east", "color": "#3c6e47",
                   "goal": "Break the Allied line, reach the Channel and take Paris. Every city captured and every Allied strength step destroyed scores points. You need +52 to win."},
        "allied": {"name": "Allies", "supplyEdge": ["south", "west"], "supplyCities": ["Dunkirk", "Calais", "Boulogne", "Antwerp", "Rotterdam", "Amsterdam"], "color": "#2b59c3",
                   "goal": "Hold the line and keep Germany at +32 points or less. Guard the Meuse, don't let the armies in Belgium be cut off, and keep Paris."},
    },
    "commandPoints": {"german": 3, "allied": 2},
    "places": [dict({"name": n, "vp": v, "owner": "allied"}, **({"early": EARLY_CAMPAIGN[n]} if n in EARLY_CAMPAIGN else {})) for n, v in PLACES],
    "units": GERMAN + ALLIED,
    "ports": ["Dunkirk", "Calais", "Boulogne", "Antwerp"],
    "surrender": [
        {"nation": "nl", "name": "The Netherlands", "cities": ["Rotterdam", "The Hague", "Amsterdam"], "need": 2, "vp": 3},
        {"nation": "be", "name": "Belgium", "cities": ["Brussels", "Antwerp", "Liege", "Namur"], "need": 3, "vp": 4},
    ],
    "scoring": {"germanPointsPerAlliedStep": 1, "germanVictoryAt": 52, "germanDecisiveAt": 72, "alliedVictoryAt": 32, "alliedDecisiveAt": 12,
                "_readme": "Score = German points minus Allied points. Germany wins at germanVictoryAt or more; the Allies win at alliedVictoryAt or less; anything between is a draw."},
}
SECTOR = lambda u: 4.25 <= u["at"][0] <= 6.35 and 49.35 <= u["at"][1] <= 50.15
quick_units = [u for u in GERMAN if u["id"] in {"g-xix", "g-xli", "g-xiv", "g-vi", "g-xviii"}] + \
              [u for u in ALLIED if u["id"] in {"a-2-x", "a-9-xli", "a-9-xi", "a-2-xviii", "a-xxi", "a-3dcr", "a-1dcr", "a-2dcr", "a-2-col"}]
quick_units = [dict(u) for u in quick_units] + [
    U("g-hq-kleist", "Panzergruppe Kleist HQ", "german", "hq", (5.60, 49.95)),
    U("a-hq-2a", "2nd Army HQ (Huntziger)", "allied", "hq", (4.95, 49.25)),
    U("a-55di", "55e DI (Sedan)", "allied", "infantry", (4.94, 49.70), "green", steps=2),
    U("a-102dif", "102e DIF (fortress infantry)", "allied", "infantry", (4.72, 49.77), "green", steps=2),
]
# On 12 May the panzers are already through the Ardennes and at the Meuse.
moves = {"g-xix": (5.10, 49.74), "g-xli": (4.85, 49.92), "g-xiv": (5.45, 49.80), "g-vi": (5.40, 49.95), "g-xviii": (5.20, 50.05)}
for u in quick_units:
    if u["id"] in moves: u["at"] = list(moves[u["id"]])
    if u["id"] == "a-2dcr": u["arrivesTurn"] = 2
    if u["id"] in ("a-xxi", "a-3dcr", "a-1dcr"): u["arrivesTurn"] = 1
quick = {
    "_readme": "Quick battle: the Meuse crossing at Sedan, 12 to 24 May 1940. Generated by tools/build_scenarios.py.",
    "id": "sedan-1940", "name": "Quick battle: Sedan", "mapId": "france-1940",
    "description": "12 May 1940. German panzers have come through the Ardennes and reached the Meuse. The French on the far bank are thin and green, but armoured reserves are on the way. The French move first each turn, so the Germans get the last word.",
    "turns": 5, "dates": dates(12, 5, 5), "firstSide": "allied", "supplyRange": 14, "focus": [4.9, 49.7],
    "sides": {
        "german": {"name": "Germany", "supplyEdge": "east", "color": "#3c6e47",
                   "goal": "Cross the Meuse, bridge it so the tanks can follow, and break out west toward Montcornet and Laon. You need +6 to win."},
        "allied": {"name": "Allies", "supplyEdge": ["south", "west"], "supplyCities": ["Reims", "Charleville"], "color": "#2b59c3",
                   "goal": "Hold the Meuse, blow the bridges, and counterattack with your armoured divisions before the bridgehead grows. Keep Germany at +1 or less."},
    },
    "commandPoints": {"german": 3, "allied": 2},
    "places": [{"name": "Sedan", "vp": 1, "owner": "allied", "early": {"by": 1, "vp": 1}}, {"name": "Charleville", "vp": 1, "owner": "allied"}, {"name": "Stonne", "vp": 2, "owner": "allied"},
               {"name": "Montcornet", "vp": 4, "owner": "allied", "early": {"by": 3, "vp": 2}}, {"name": "Laon", "vp": 4, "owner": "allied", "early": {"by": 4, "vp": 2}}, {"name": "Reims", "vp": 4, "owner": "allied"}],
    "units": quick_units,
    "disabledInitiatives": ["paras", "evacuate"],
    "scoring": {"germanPointsPerAlliedStep": 1, "maxStepPoints": 4, "germanVictoryAt": 6, "germanDecisiveAt": 11, "alliedVictoryAt": 1, "alliedDecisiveAt": -3},
}
check(campaign["units"]); check(quick["units"])
for name, data in (("france-1940", campaign), ("sedan-1940", quick)):
    with open(f"src/data/{name}.json", "w") as f:
        json.dump(data, f, indent=1)
print(len(GERMAN), "German,", len(ALLIED), "Allied units; quick battle", len(quick_units))
