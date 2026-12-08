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

# Round 10 unit character: equipment traits and the combined-arms slots a unit lights by itself.
TRAITS = {
    "a-1dcr": ["thickArmour", "fuelHungry"], "a-2dcr": ["thickArmour", "fuelHungry"],
    "a-3dcr": ["thickArmour", "fuelHungry"], "a-4dcr": ["thickArmour", "fuelHungry"],
    "a-cc": ["thickArmour", "radio"], "a-lafontaine": ["thickArmour"], "a-1dlm": ["thickArmour", "radio"],
    "a-bef-arm": ["radio"],
    "a-2-x": ["brittle"], "a-9-xi": ["brittle"], "a-55di": ["brittle"],
}
ARMS = {"a-cc": ["tanks", "infantry"], "a-1dlm": ["tanks", "infantry"]}

# Divisions inside each corps (path to 10, Stage 3), as on 10 May 1940 or on arrival. Only lists that the orders of battle
# agree on are given; a corps whose make-up the sources dispute (German IV/IX/XI/XXVII/II/V/XIII/XL/XLIV, French I and
# Colonial Corps) has no list rather than a guessed one. Sources: Ellis, The War in France and Flanders, App. I (BEF);
# Frieser, The Blitzkrieg Legend; Gunsburg on Gembloux; published 10 May 1940 orders of battle, cross-checked.
# Hover/plate text only: the engine does not read it, and newGame does not copy it into saves.
DIVISIONS = {
    # German: Army Group B
    "g-x": ["207th Infantry Division", "227th Infantry Division", "Leibstandarte SS Adolf Hitler (regiment)"],
    "g-xxvi": ["254th Infantry Division", "256th Infantry Division", "SS-Verfügungsdivision"],
    "g-iv": ["15th Infantry Division", "205th Infantry Division"],
    "g-xvi": ["3rd Panzer Division", "4th Panzer Division"],
    # German: Army Group A
    "g-viii": ["8th Infantry Division", "28th Infantry Division", "87th Infantry Division", "267th Infantry Division"],
    "g-xv": ["5th Panzer Division", "7th Panzer Division (Rommel)"],
    "g-iii": ["3rd Infantry Division", "23rd Infantry Division", "52nd Infantry Division"],
    "g-xli": ["6th Panzer Division", "8th Panzer Division", "2nd Motorised Division"],
    "g-xviii": ["5th Infantry Division", "21st Infantry Division", "25th Infantry Division", "1st Mountain Division"],
    "g-xix": ["1st Panzer Division", "2nd Panzer Division", "10th Panzer Division", "Grossdeutschland Infantry Regiment"],
    "g-xiv": ["13th Motorised Division", "29th Motorised Division"],
    "g-vi": ["16th Infantry Division", "24th Infantry Division"],
    "g-vii": ["36th Infantry Division", "68th Infantry Division"],
    "g-xxiii": ["26th Infantry Division", "34th Infantry Division", "58th Infantry Division", "76th Infantry Division"],
    # Dutch field army
    "a-nl1": ["1st Division", "3rd Division"],
    "a-nl2": ["2nd Division", "4th Division"],
    "a-nl3": ["5th Division", "6th Division"],
    "a-nl4": ["7th Division", "8th Division"],
    # Belgian army
    "a-be1": ["4th Infantry Division", "7th Infantry Division"],
    "a-be2": ["6th Infantry Division", "9th Infantry Division"],
    "a-be3": ["2nd Infantry Division", "3rd Infantry Division"],
    "a-be4": ["12th Infantry Division", "15th Infantry Division", "18th Infantry Division"],
    "a-be5": ["13th Infantry Division", "17th Infantry Division"],
    "a-be6": ["5th Infantry Division", "10th Infantry Division"],
    "a-be7": ["8th Infantry Division", "2nd Chasseurs Ardennais Division"],
    "a-be-cav": ["2nd Cavalry Division", "1st Infantry Division", "14th Infantry Division"],
    "a-be-ch": ["1st Chasseurs Ardennais Division", "1st Cavalry Division"],
    # French 7th Army, BEF, French 1st Army
    "a-7-xvi": ["9e DIM", "60e DI", "68e DI"],
    "a-bef1": ["1st Division (Alexander)", "2nd Division", "48th (South Midland) Division"],
    "a-bef2": ["3rd Division (Montgomery)", "4th Division", "50th (Northumbrian) Division"],
    "a-bef3": ["42nd (East Lancashire) Division", "44th (Home Counties) Division"],
    "a-cc": ["2e DLM", "3e DLM"],
    "a-1-iii": ["2e DINA", "1re DIM"],
    "a-1-iv": ["Moroccan Division", "15e DIM (Juin)"],
    "a-1-v": ["5e DINA", "12e DIM", "101e DIF"],
    # French 9th, 2nd, 3rd and 4th Armies
    "a-9-ii": ["5e DIM", "4e DLC"],
    "a-9-xi": ["18e DI", "22e DI", "1re DLC"],
    "a-9-xli": ["61e DI", "102e DIF"],
    "a-2-x": ["55e DI", "71e DI", "3e DINA"],
    "a-2-xviii": ["41e DI", "1re DIC", "3e DIC"],
    "a-3-xxiv": ["51e DI"],
    "a-3-xlii": ["20e DI", "58e DI"],
    "a-3-vi": ["26e DI", "42e DI"],
    "a-4-xx": ["52e DI", "82e DIA"],
}

def U(id, name, side, type, at, quality="regular", steps=None, turn=None):
    u = {"id": id, "name": name, "side": side, "type": type, "quality": quality, "at": list(at)}
    if steps: u["steps"] = steps
    if turn: u["arrivesTurn"] = turn
    if id in TRAITS: u["traits"] = TRAITS[id]
    if id in ARMS: u["arms"] = ARMS[id]
    if id in DIVISIONS: u["divisions"] = list(DIVISIONS[id])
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
    # XXXIX Corps was formed in Holland on 13 May from reserve infantry. The motorised reserve that followed the panzers
    # through the Ardennes was the SS-Totenkopf Division, released by OKH on 16 May; it fought at Arras on 21 May.
    U("g-xxxix", "SS-Totenkopf Division (OKH reserve)", "german", "motorized", (6.72, 49.95), turn=5),
]
ALLIED = [
    # Netherlands
    U("a-nl1", "Dutch I Corps", "allied", "infantry", (4.50, 52.02), "green"),
    U("a-nl2", "Dutch II Corps", "allied", "infantry", (5.55, 52.08), "green"),
    U("a-nl4", "Dutch IV Corps", "allied", "infantry", (5.58, 51.95), "green"),
    U("a-nl3", "Dutch III Corps", "allied", "infantry", (5.78, 51.55), "green", steps=2),
    # Belgium
    # Fort Eben-Emael fell to gliders on 10-11 May: it starts destroyed in every German plan.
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
    # French corps that share a number with a German corps near Sedan are named after their commanders, so the two
    # XLIs and XVIIIs are not mixed up (newcomer review, round 11): Libaud (XLI) and Rochard (XVIII; Doyen took over
    # only on 21 May, after the Sedan battle: round 11 historian).
    U("a-9-xli", "Libaud's corps (XLI, 9th Army)", "allied", "infantry", (4.66, 49.86), "green"),
    # French 2nd Army at Sedan
    U("a-2-x", "French X Corps (2nd Army)", "allied", "infantry", (4.95, 49.63), "green"),
    U("a-2-xviii", "Rochard's corps (XVIII, 2nd Army)", "allied", "infantry", (5.22, 49.58)),
    U("a-2-col", "Colonial Corps (3rd Army)", "allied", "infantry", (5.40, 49.44)),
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
    U("a-4dcr", "4e DCR (de Gaulle)", "allied", "armor", (3.62, 49.50), "green", steps=2, turn=3),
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


# ---------- secret opening plans and turning-point cards (see the round 8 design doc) ----------
def H(lon, lat):
    return list(to_hex(lon, lat))

def area(near, r):
    return {"near": near, "radius": r}

MECH_DE = {"side": "german", "mech": True}
CAMPAIGN_PLANS = {
    "german": [
        {"id": "g1", "name": "Sichelschnitt", "historical": True, "aiWeight": 35,
         "blurb": "The sickle cut: three panzer corps through the Ardennes to the Meuse at Sedan, Monthermé and Dinant, then west to the sea.",
         "gain": "Blitz advance is free on turn 1.", "give": "Little armour in the north: no second punch if the Meuse holds.",
         "watch": "An Allied reserve waiting behind the Meuse.",
         "effects": [{"kind": "freeOrder", "id": "blitz", "from": 1, "to": 1}],
         "objective": {"label": "Reach the sea", "hold": ["Abbeville", "Boulogne", "Calais", "Dunkirk"], "any": True, "reach": True, "atEndOfTurn": 8, "points": 5},
         "reveal": {"unitsNear": {"places": ["Sedan", "Dinant", "Charleville"], "radius": 1, "mech": True}},
         "aiTargets": ["Sedan", "Abbeville", "Dunkirk"], "aiAimUntil": 10, "aiRoutes": {"g-xix": "Sedan", "g-xli": "Sedan", "g-xiv": "Sedan", "g-xv": "Namur"},
         "history": "Manstein's plan, issued 24 February 1940. It worked: the best Allied armies walked into Belgium and were cut off."},
        {"id": "g2", "name": "Gelb I", "aiWeight": 30,
         "blurb": "The 1914 road: all four panzer corps through central Belgium.",
         "gain": "Schwerpunkt is free north of Namur on turns 1 to 3; Stuka strike costs 1 less on turns 1 and 2; your massed panzers attack one column better in Belgium on turns 1 and 2; Belgium is worth 4 more points if it gives up, and from turn 7 it gives up when you hold 2 of its cities (not 3).", "give": "Only infantry and XIV Motorised in the Ardennes.",
         "watch": "A full Allied line on the Dyle, head-on on open ground.",
         "setup": {"at": {"g-xix": H(6.40, 50.85), "g-xli": H(6.30, 50.72), "g-xv": H(6.35, 50.55)}},
         "effects": [{"kind": "freeOrder", "id": "schwerpunkt", "from": 1, "to": 3, "area": area(["Brussels", "Gembloux", "Liege", "Maastricht", "Leuven", "Namur", "Antwerp"], 4)},
                     {"kind": "orderCost", "id": "stuka", "delta": -1, "from": 1, "to": 2},
                     {"kind": "columnShift", "shift": 1, "from": 1, "to": 2, "attacker": {"mech": True}, "area": area(["Brussels", "Gembloux", "Liege", "Maastricht", "Leuven", "Namur", "Antwerp"], 4)},
                     {"kind": "surrenderBonus", "nation": "be", "points": 4},
                     # Round 11d: Belgium's will breaks by 28 May (turn 7). Sims, 18 games each: from turn 6 Gelb I averaged
                     # +30, from turn 7 +5, never -3 (Normal AI v AI).
                     {"kind": "later", "delay": 6, "effects": [{"kind": "surrenderNeed", "nation": "be", "delta": -1}]}],
         "objective": {"label": "Knock out Belgium", "hold": ["Brussels", "Antwerp"], "any": True, "atEndOfTurn": 7, "points": 4},
         "reveal": {"unitsNear": {"places": ["Gembloux", "Brussels"], "radius": 3, "mech": True}},
         "aiTargets": ["Brussels", "Antwerp", "Lille", "Dunkirk"], "aiAimUntil": 10,
         "history": "Halder's first plan, October 1939. Over the winter Hitler and Manstein pushed the weight south."},
        {"id": "g3", "name": "Two thrusts", "aiWeight": 35,
         "blurb": "Sedan and the Belgian plain: XIX Panzer and XIV Motorised at Sedan, XLI and XV Panzer join XVI in the north.",
         "gain": "Schwerpunkt is free on turns 1 and 2, anywhere.", "give": "Two medium punches; neither breaks a defender who guessed right.",
         "watch": "A reserve behind Sedan, or a full Dyle line.",
         "setup": {"at": {"g-xli": H(6.30, 50.72), "g-xv": H(6.35, 50.55)}},
         "effects": [{"kind": "freeOrder", "id": "schwerpunkt", "from": 1, "to": 2}],
         "objective": {"label": "Both doors", "hold": ["Sedan", "Brussels"], "reach": True, "atEndOfTurn": 7, "points": 4},
         "reveal": {"unitsNear": {"places": ["Gembloux"], "radius": 3, "mech": True}},
         "aiTargets": ["Sedan", "Brussels"], "aiAimUntil": 7,
         "aiRoutes": {"g-xix": "Sedan", "g-xiv": "Sedan", "g-xli": "Brussels", "g-xv": "Brussels", "g-xvi": "Brussels", "g-9pz": "Antwerp"},
         "aiLegs": {"g-xix": ["Laon", "Abbeville"], "g-xiv": ["Laon"], "g-xli": ["Lille"], "g-xvi": ["Lille"]},
         "history": "Hitler's own idea of November 1939: a thrust toward Sedan beside the main attack in Belgium."},
    ],
    "allied": [
        {"id": "a1", "name": "Dyle-Breda", "historical": True, "aiWeight": 30,
         "blurb": "Plan D: rush north to the Dyle, and send the 7th Army to Antwerp and Breda.",
         "gain": "The 7th Army starts well forward, toward Antwerp.", "give": "No reserve: your best mobile units are far north.",
         "watch": "A breakthrough in the south, behind your armies.",
         "setup": {"at": {"a-1dlm": H(4.55, 51.45), "a-7-i": H(3.68, 50.98), "a-7-xvi": H(3.50, 50.92)}},  # 1re DLM led the 7th Army to Breda and Tilburg (11 May)
         "objective": {"label": "Hold the Dyle", "hold": ["Antwerp", "Brussels", "Namur"], "atEndOfTurn": 5, "points": 4},
         "reveal": {"unitsNear": {"places": ["Breda", "Antwerp"], "radius": 2}},
         "history": "Plan D, chosen by Gamelin on 9 November 1939 and confirmed by the Allied Supreme War Council on 17 November, with the Breda variant of 12 March 1940."},
        {"id": "a2", "name": "Dyle with a reserve", "aiWeight": 35,
         "blurb": "Go to the Dyle, but keep the 7th Army back behind the Meuse and the Aisne.",
         "gain": "Rail reserves costs 1 less on turns 1 to 5, and the 7th Army is dug in on the Aisne until turn 4.", "give": "Antwerp is held by the Belgians alone.",
         "watch": "A blow across the Belgian plain arrives before your reserve does.",
         "setup": {"at": {"a-1dlm": H(3.55, 49.62), "a-7-i": H(3.30, 49.80), "a-7-xvi": H(3.85, 49.42)}},
         "effects": [{"kind": "orderCost", "id": "rail", "delta": -1, "from": 1, "to": 5},
                     {"kind": "dig", "filter": {"side": "allied", "ids": ["a-1dlm", "a-7-i", "a-7-xvi"]}, "from": 1, "to": 4}],
         "objective": {"label": "Seal the hinge", "hold": ["Namur", "Laon", "Reims"], "atEndOfTurn": 7, "points": 4},
         "reveal": {"endOfTurn": 3},
         "history": "General Georges's alternative: he asked for the 7th Army to go back into the general reserve."},
        {"id": "a3", "name": "Escaut", "aiWeight": 35,
         "blurb": "Stay short on the Escaut and keep the army whole; Belgium fights alone on the Dyle.",
         "gain": "Units on the Escaut are dug in on turns 1 to 3.", "give": "Belgium fights alone on the Dyle, far ahead of your line.",
         "watch": "Germany takes Belgium early and turns south with time to spare.",
         "setup": {"at": {"a-bef1": H(3.40, 50.62), "a-bef2": H(3.58, 50.85), "a-bef3": H(3.72, 51.02), "a-cc": H(3.55, 50.45),
                          "a-1-iii": H(3.50, 50.33), "a-1dlm": H(2.95, 50.45), "a-7-i": H(2.78, 50.29), "a-7-xvi": H(3.10, 50.55)}},
         "effects": [{"kind": "dig", "filter": {"side": "allied", "ids": ["a-bef1", "a-bef2", "a-bef3", "a-cc", "a-1-iii"]}, "from": 1, "to": 3}],
         "objective": {"label": "Army in being", "hold": ["Lille", "Arras"], "atEndOfTurn": "end", "points": 5,
                       "maxPocketed": {"count": 1, "nations": ["fr", "uk"]}},
         "reveal": {"endOfTurn": 1}, "aiAdvance": None,
         "history": "Plan E, Gamelin's first plan of September 1939: hold the Escaut. It was dropped for the Dyle plan on 9 November 1939."},
    ],
}
QUICK_PLANS = {
    "german": [
        {"id": "gq1", "name": "Mass the Luftwaffe on Sedan", "historical": True, "aiWeight": 50,
         "blurb": "Every Stuka over Sedan: one massed blow to break the 55e DI.",
         "gain": "Stuka strike costs 1 less on turn 1; Schwerpunkt is free near Sedan on turns 1 and 2.", "give": "Little help for crossings away from Sedan.",
         "watch": "A defence that gave up the riverbank and waits on the heights.",
         "effects": [{"kind": "orderCost", "id": "stuka", "delta": -1, "from": 1, "to": 1},
                     {"kind": "freeOrder", "id": "schwerpunkt", "from": 1, "to": 2, "area": area("Sedan", 2)}],
         "objective": {"label": "Bridgehead at Sedan", "hold": ["Sedan"], "atEndOfTurn": 2, "points": 1},
         "aiTargets": ["Sedan", "Montcornet"], "history": "13 May: some 1,200 aircraft sorties hit the Sedan sector in one day."},
        {"id": "gq2", "name": "Spread it across Sedan and Monthermé", "aiWeight": 50,
         "blurb": "Cross at Sedan and Charleville-Monthermé together, with air cover split between them.",
         "gain": "Pontoon bridge is free on turns 1 and 2; Schwerpunkt is free on turn 1.", "give": "Each crossing gets less air support.",
         "watch": "A defender dug in on the riverbank everywhere.",
         "effects": [{"kind": "freeOrder", "id": "pontoon", "from": 1, "to": 2}, {"kind": "freeOrder", "id": "schwerpunkt", "from": 1, "to": 1}],
         "objective": {"label": "Two bridgeheads", "hold": ["Sedan", "Charleville"], "atEndOfTurn": 4, "points": 1, "supplied": True},
         "aiTargets": ["Charleville", "Sedan", "Montcornet"], "history": "Reinhardt's XLI Corps crossed at Monthermé on 13 May but was pinned for two days."},
    ],
    "allied": [
        {"id": "aq1", "name": "Hold the river line", "historical": True, "aiWeight": 50,
         "blurb": "The 55e DI and 102e DIF hold the Meuse bank itself.",
         "gain": "Units on the Meuse start dug in; Blow bridges is free on turn 1.", "give": "Thin, green troops right where the blow lands.",
         "watch": "A massed air and ground attack on one point.",
         "effects": [{"kind": "dig", "filter": {"side": "allied", "ids": ["a-55di", "a-102dif", "a-2-x", "a-9-xli"]}, "from": 1, "to": 1},
                     {"kind": "freeOrder", "id": "blow", "from": 1, "to": 1}],
         "objective": {"label": "Not one step back", "hold": ["Sedan", "Charleville"], "any": True, "atEndOfTurn": 2, "points": 1},
         "history": "The 55e DI broke on the evening of 13 May."},
        {"id": "aq2", "name": "Defence in depth", "aiWeight": 50,
         "blurb": "Give up the bank, hold the Stonne heights, and bring the armour up early.",
         "gain": "2e DCR arrives on turn 1; the 55e DI and reserves start on the Stonne heights.", "give": "Sedan is left to a screen.",
         "watch": "Two cheap crossings that you can't hit everywhere.",
         "setup": {"at": {"a-55di": H(4.93, 49.55), "a-xxi": H(4.82, 49.50), "a-3dcr": H(5.00, 49.48)}, "arrive": {"a-2dcr": 1}},
         "objective": {"label": "Hold the heights", "hold": ["Stonne", "Montcornet", "Laon", "Reims"], "count": 3, "atEndOfTurn": "end", "points": 1, "supplied": True},
         "history": "A what-if: in fact Huntziger kept his troops on the bank, and the 55e DI broke there on 13 May."},
    ],
}

# Advice from a general: who speaks for each plan, and dated tips (turn ranges). Hints only; they change no rules.
def A(f, t, text): return {"from": f, "to": t, "text": text}
ADVICE = {
    "g1": ("General Heinz Guderian, XIX Panzer Corps", [
        A(1, 1, "Play the free Blitz advance first, then drive XIX Panzer down the Ardennes roads to within two hexes of Sedan. It is a long way: every move counts. Your 3 points buy the Paratroopers (turn 1 only): drop them on Rotterdam and the Netherlands surrender at once."),
        A(2, 2, "Cross at Sedan on 13 May: Pontoon bridge on XIX Panzer, Stuka strike on the Sedan defender, then attack and advance in. Holding Sedan at the end of this turn pays +2."),
        A(3, 4, "Don't wait for the infantry. Drive west for Abbeville by 24 May (tempo bonus) and leave infantry to hold the flank at Stonne."),
        A(5, 7, "Reach the sea by 2 June: hold Abbeville, Boulogne, Calais or Dunkirk at the end of any turn up to then and the goal is yours. Then look north: the Allied armies in Belgium are cut off. Close the ring and they surrender."),
        A(8, 9, "Take Dunkirk by 5 June before they get away by sea. Every unit that surrenders in a pocket is worth 2 extra points."),
        A(10, 15, "Turn south over the Somme. Paris by 14 June is worth a big tempo bonus, and it may end the war."),
    ]),
    "g2": ("General Franz Halder, Chief of the General Staff", [
        A(1, 2, "Mass the panzers north of Namur. Schwerpunkt is free there: put it where the Belgians are weakest. Your 3 points buy the Paratroopers (turn 1 only): drop them on Rotterdam and the Netherlands surrender at once."),
        A(3, 6, "Brussels or Antwerp by 30 May: either one opens Belgium. Hit them before the French dig in on the Dyle."),
        A(7, 8, "With Brussels or Antwerp taken, swing west on Lille and the coast at Dunkirk: the Channel coast was always this plan's goal. Keep a corps watching your southern flank."),
        A(9, 15, "Now drive on Paris. The Somme and the Aisne are the last lines."),
    ]),
    "g3": ("General Gerd von Rundstedt, Army Group A", [
        A(1, 1, "Two blows: XIX Panzer at Sedan, the rest in Belgium. Use the free Schwerpunkt where the line looks thinnest. Your 3 points buy the Paratroopers (turn 1 only): drop them on Rotterdam and the Netherlands surrender at once."),
        A(2, 7, "Hold Sedan and Brussels together at the end of any turn by 30 May. Whichever door opens wider, send the reserves through it."),
        A(8, 9, "Join the two thrusts. Any Allied units caught between them can be cut off and made to surrender."),
        A(10, 15, "Finish the north, then go for Paris by 14 June."),
    ]),
    "a1": ("General Gaston Billotte, 1st Army Group", [
        A(1, 2, "Move fast to the Dyle and Antwerp. Hold Antwerp, Brussels and Namur through 24 May."),
        A(3, 5, "Watch the south: if the Germans cross at Sedan, use Rail reserves to block the road west."),
        A(6, 9, "If you are being cut off, fall back to the coast and use Evacuate by sea at Dunkirk."),
        A(10, 15, "Hold the Somme and the Aisne, and keep Paris covered."),
    ]),
    "a2": ("General Alphonse Georges, North-East Front", [
        A(1, 3, "Hold the Dyle, but keep the 7th Army behind the Meuse and the Aisne. Rail reserves costs 1 less: use it."),
        A(4, 7, "Seal the hinge: hold Namur, Laon and Reims through 30 May. Counterattack any panzers that cross the Meuse."),
        A(8, 15, "Keep the line whole and Paris covered. Every turn the Germans lose costs them points."),
    ]),
    "a3": ("General Maurice Gamelin, Commander-in-Chief", [
        A(1, 3, "Stay on the Escaut and let the Belgians fight alone. Don't throw your armies away in the open."),
        A(4, 9, "Keep Lille and Arras to the end and don't get units trapped in pockets. Dig in where you stand."),
        A(10, 15, "Fall back in good order. Keep Paris covered and make the Germans pay for every city."),
    ]),
    "gq1": ("General Heinz Guderian, XIX Panzer Corps", [
        A(1, 1, "Every Stuka on Sedan: Stuka strike on the Sedan defender first, then Schwerpunkt on Sedan (free there), then attack."),
        A(2, 2, "Pontoon bridge on XIX Panzer to get the armour over the Meuse, then hold Sedan at the end of this turn for the bridgehead goal and the tempo bonus."),
        A(3, 4, "Drive west on Montcornet. Take it by 23 May for the tempo bonus. Leave infantry to hold Stonne."),
        A(5, 5, "Last turn: hold what you have. Cities taken on the very last move don't count."),
    ]),
    "gq2": ("General Georg-Hans Reinhardt, XLI Panzer Corps", [
        A(1, 1, "Cross at Sedan and at Charleville together. Pontoon bridge is free: put one at each crossing."),
        A(2, 3, "Take Sedan and Charleville, then push west. You need a unit in supply in each at the end of 23 May for the Two bridgeheads goal."),
        A(4, 4, "Keep both bridgeheads and break out west to Montcornet by 23 May, then threaten Laon."),
        A(5, 5, "Last turn: hold what you have. Cities taken on the very last move don't count."),
    ]),
    "aq1": ("General Charles Huntziger, 2nd Army", [
        A(1, 1, "Blow bridges (free this turn) at Sedan and Charleville, then hold the riverbank."),
        A(2, 2, "Keep at least one of the two towns at the end of this turn for your secret goal. Air strike on any tanks that cross."),
        A(3, 5, "If the bank is lost, fall back to Stonne and the road to Montcornet. Counterattack with the armour."),
    ]),
    "aq2": ("General Charles Huntziger, 2nd Army", [
        A(1, 2, "Give up the bank. Dig in on the Stonne heights and bring the 2e DCR forward."),
        A(3, 4, "Strike panzers that run west past Stonne. Their flank is open."),
        A(5, 5, "Keep a unit in supply in three of Stonne, Montcornet, Laon and Reims to the end for your secret goal."),
    ]),
}
for _plans in (CAMPAIGN_PLANS, QUICK_PLANS):
    for _side in _plans.values():
        for _p in _side:
            if _p["id"] in ADVICE:
                _p["advisor"], _p["advice"] = ADVICE[_p["id"]]

DE, AL = "german", "allied"
def C(id, side, title, date, window, situation, a, b, history, when=None):
    c = {"id": id, "side": side, "title": title, "date": date, "window": window, "situation": situation, "options": [a, b], "history": history}
    if when is not None: c["when"] = when
    return c
def O(label, blurb, effects, historical=False, ai=1):
    o = {"label": label, "blurb": blurb, "effects": effects, "aiWeight": ai}
    if historical: o["historical"] = True
    return o
NORTH = ["Brussels", "Antwerp", "Namur", "Leuven", "Gembloux"]
COAST = ["Boulogne", "Calais", "Dunkirk", "Abbeville"]
UK = {"side": AL, "nation": "uk"}
CARD_STONNE = lambda window, campaign: C("stonne", DE, "Stonne heights", "15-17 May", window,
    "The heights at Stonne guard the flank of the Sedan bridgehead. French tanks are gathering to the south.",
    O("Hold the hinge", "Free Schwerpunkt at Stonne now; units near Stonne dig in." + (" +2 if a unit in supply holds Stonne at the end of turn 5." if campaign else ""),
      [{"kind": "freeOrder", "id": "schwerpunkt", "turns": 1, "area": area("Stonne", 2)},
       {"kind": "dig", "filter": {"side": DE, "area": area("Stonne", 2)}, "turns": 1}]
      + ([{"kind": "objective", "objective": {"label": "Hold Stonne", "hold": ["Stonne"], "atEndOfTurn": 5, "points": 2, "supplied": True}}] if campaign else []), ai=1),
    O("Screen it, panzers west", "Armour near Stonne gets +2 movement now; for 2 turns Allied attacks on Stonne and the hexes next to it get 1 better odds.",
      [{"kind": "moveBonus", "filter": {"side": DE, "mech": True, "area": area("Stonne", 4)}, "amount": 2, "turns": 1},
       {"kind": "columnShift", "side": AL, "shift": 1, "area": area("Stonne", 1), "turns": 2}], historical=True, ai=1),
    "Grossdeutschland and 10th Panzer held the flank while the other panzers drove west. The village changed hands 17 times in three days.")
CARD_HALT1 = lambda window: C("halt1", DE, "The first halt", "17 May", window,
    "The panzers are far ahead of the infantry and the flank is open. Kleist orders Guderian to stop.",
    O("Obey: let the infantry close up", "Armour can't move this turn (it may still attack); infantry +2 movement; +1 command point next turn.",
      [{"kind": "freeze", "filter": MECH_DE, "turns": 1, "mayAttack": True},
       {"kind": "moveBonus", "filter": {"side": DE, "foot": True}, "amount": 2, "turns": 1},
       {"kind": "cp", "amount": 1, "when": "nextTurn"}], ai=1),
    O("\"Reconnaissance in force\"", "Move normally, but lose 1 command point next turn and no Blitz advance next turn.",
      [{"kind": "cp", "amount": -1, "when": "nextTurn"}, {"kind": "blockOrder", "id": "blitz", "skip": 1, "turns": 1}], historical=True, ai=1),
    "Kleist halted Guderian on 17 May. Guderian resigned, then pressed on under a 'reconnaissance in force'.")

CAMPAIGN_CARDS = [
    # Turning points added by the history pass (Rob, 7 Dec 2026). Each card's "when" says what must be true for it to fire.
    C("rotterdam", DE, "Rotterdam", "14 May", [1, 4],
      "German troops are at the gates of Rotterdam, but the Dutch still hold the city and Fortress Holland behind it.",
      O("Ultimatum: the city or the army", "The Netherlands surrenders now and Germany scores its points. Britain answers by bombing Germany: Allied Air strike costs 1 less for 2 turns.",
        [{"kind": "surrenderNow", "nation": "nl"},
         {"kind": "orderCost", "id": "raf", "side": AL, "delta": -1, "turns": 2}], historical=True, ai=3),
      O("Take it street by street", "Your attacks near Rotterdam get 1 better odds this turn and next. The Dutch fight on.",
        [{"kind": "columnShift", "shift": 1, "area": area("Rotterdam", 2), "turns": 2}], ai=1),
      "General Schmidt gave Rotterdam an ultimatum on 14 May. The bombers struck while terms were being agreed, and at least 711 people died in that raid. The Dutch army surrendered that evening.",
      when={"germanNear": {"places": ["Rotterdam"], "radius": 2}, "notSurrendered": "nl"}),
    C("recon", AL, "Ardennes reconnaissance", "11-12 May", [1, 2],
      "Pilots report long armoured columns in the Ardennes forest. The high command thinks the main blow is in Belgium.",
      O("Believe the pilots", "Pay 1 command point: the German plan is revealed, and if it goes through the Ardennes, 2e DCR and the 6th Army arrive a turn early.",
        [{"kind": "cp", "amount": -1}, {"kind": "reveal", "side": DE},
         {"kind": "ifPlan", "side": DE, "plans": ["g1", "g3"], "then": [{"kind": "arrival", "ids": ["a-2dcr", "a-6a"], "delta": -1}]}], ai=1),
      O("Stick to the plan", "Gain 1 command point now. The German plan stays hidden.", [{"kind": "cp", "amount": 1}], historical=True, ai=1),
      "The reports were made, and mostly ignored."),
    CARD_STONNE([2, 5], True),
    C("dyle", AL, "Hold the Dyle or fall back", "15-16 May", [2, 4],
      "German armour is over the Meuse in the south, behind the armies on the Dyle.",
      O("Fall back to the Escaut", "Units in the north get +2 movement now; next turn, units near the Escaut dig in for 2 turns.",
        [{"kind": "moveBonus", "filter": {"side": AL, "area": area(NORTH, 5)}, "amount": 2, "turns": 1},
         {"kind": "later", "delay": 1, "effects": [{"kind": "dig", "filter": {"side": AL, "area": area(["Ghent", "Valenciennes", "Lille"], 2)}, "turns": 2}]}], historical=True, ai=1),
      O("Hold the Dyle", "Units near Brussels, Antwerp and Namur dig in this turn. The armies stay forward.",
        [{"kind": "dig", "filter": {"side": AL, "area": area(["Brussels", "Antwerp", "Namur"], 2)}, "turns": 1}], ai=1),
      "General Billotte ordered the northern armies back from the Dyle on 16 May."),
    C("dowding", AL, "Dowding's fighters", "15-16 May", [2, 4],
      "France asks for ten more fighter squadrons. Air Chief Marshal Dowding warns that Britain's own defence is at risk.",
      O("Keep them in Britain", "Nothing changes now. From 25 May, Evacuate by sea costs 1 less: fighters cover the beaches from home.",
        [{"kind": "orderCost", "id": "evacuate", "delta": -1, "from": 6, "to": 15}], historical=True, ai=1),
      O("Send the squadrons", "Air strike costs 1 less for 3 turns. From 25 May, Evacuate by sea costs 1 more: the fighters are lost.",
        [{"kind": "orderCost", "id": "raf", "delta": -1, "turns": 3},
         {"kind": "orderCost", "id": "evacuate", "delta": 1, "from": 6, "to": 15}], ai=1),
      "Dowding warned on 16 May that more fighters for France would leave Britain defenceless. The squadrons stayed home, and later flew over Dunkirk from English bases.",
      when={"turnFrom": 2}),
    C("hoepner", DE, "Reinforce success", "16-19 May", [2, 5],
      "The breakthrough is in the south. XVI Panzer Corps is still fighting in central Belgium.",
      O("Send Hoepner south", "XVI Panzer leaves now and returns next turn beside your leading armour. For 2 turns, Allied attacks in the north get 1 better odds.",
        [{"kind": "relocate", "id": "g-xvi", "near": "frontArmour"},
         {"kind": "columnShift", "side": AL, "shift": 1, "area": area(NORTH, 5), "turns": 2}], historical=True, ai=1),
      O("Keep pressing the Dyle", "XVI Panzer stays, and Schwerpunkt is free in the north this turn.",
        [{"kind": "freeOrder", "id": "schwerpunkt", "turns": 1, "area": area(NORTH, 4)}], ai=1),
      "After Gembloux, Hoepner's corps was moved to reinforce the drive to the coast."),
    CARD_HALT1([3, 5]),
    C("montcornet", AL, "Montcornet", "17 May", [3, 5],
      "De Gaulle's new 4e DCR has about 85 tanks, no radios to speak of and no air cover. The German flank is right in front of it.",
      O("Strike now, unready", "This turn, attacks near Montcornet get 2 better odds. Next turn 4e DCR loses 1 step whatever happens.",
        [{"kind": "columnShift", "side": AL, "shift": 2, "area": area("Montcornet", 3), "turns": 1, "attacker": {"side": AL, "ids": ["a-4dcr"]}},
         {"kind": "later", "delay": 1, "effects": [{"kind": "steps", "filter": {"side": AL, "ids": ["a-4dcr"]}, "delta": -1}]}], historical=True, ai=1),
      O("Form up first", "4e DCR goes up to 3 steps but can't move or attack for 3 turns.",
        [{"kind": "steps", "filter": {"side": AL, "ids": ["a-4dcr"]}, "delta": 1, "max": 3},
         {"kind": "freeze", "filter": {"side": AL, "ids": ["a-4dcr"]}, "turns": 3, "mayAttack": False}], ai=1),
      "De Gaulle drove the Germans back, lost 23 tanks and withdrew under air attack."),
    C("weygand", AL, "Weygand replaces Gamelin", "19-20 May", [4, 4],
      "The front is broken. Paris can keep Gamelin and his plan to cut the corridor, or call Weygand from Syria.",
      O("Call Weygand", "0 command points this turn while he takes over. Turns 6 to 10: +1 command point, and the Weygand Line divisions arrive a turn early.",
        [{"kind": "cp", "amount": -6}, {"kind": "cpBase", "amount": 1, "from": 6, "to": 10},
         {"kind": "arrival", "ids": ["a-wey1", "a-wey2"], "delta": -1}], historical=True, ai=1),
      O("Keep Gamelin, attack now", "Counterattack is free this turn and next, and gives 2 better odds instead of 1.",
        [{"kind": "freeOrder", "id": "counter", "turns": 2}, {"kind": "focusBonus", "shift": 1, "turns": 2}], ai=1),
      "Gamelin's Instruction No. 12 ordered attacks on the corridor. Weygand cancelled it, then revived it two days too late."),
    C("wheel", DE, "Wheel north or strike south", "20-21 May", [4, 7],
      "The panzers have reached the sea. The Allied armies in the north are cut off, and France lies open to the south.",
      O("Wheel north to the ports", "Armour near the coast gets +2 movement now; +2 points if you hold Boulogne and Calais at the end of turn 8.",
        [{"kind": "moveBonus", "filter": {"side": DE, "mech": True, "area": area(COAST, 4)}, "amount": 2, "turns": 1},
         {"kind": "objective", "objective": {"label": "Take the Channel ports", "hold": ["Boulogne", "Calais"], "atEndOfTurn": 8, "points": 2}},
         {"kind": "aiAim", "places": ["Boulogne", "Calais", "Dunkirk"], "turns": 5}], historical=True, ai=1),
      O("Strike south over the Somme", "Pontoon bridge and Schwerpunkt are free on the Somme now; the 10th Army arrives late. For 2 turns, Allied evacuation costs 1 less.",
        [{"kind": "freeOrder", "id": "pontoon", "turns": 1, "area": area(["Abbeville", "Amiens"], 3)},
         {"kind": "freeOrder", "id": "schwerpunkt", "turns": 1, "area": area(["Abbeville", "Amiens"], 3)},
         {"kind": "arrival", "ids": ["a-10a", "a-7-xxiii"], "delta": 1},
         {"kind": "orderCost", "id": "evacuate", "side": AL, "delta": -1, "turns": 2}], ai=1),
      "The high command lost most of 21 May deciding, then turned the panzers north."),
    C("arras", AL, "Arras counterattack", "21 May", [4, 7],
      "British tanks at Arras could strike the flank of Rommel's division as it passes.",
      O("Frankforce strikes south", "British attacks near Arras get 2 better odds this turn; Germany can't use Blitz advance next turn.",
        [{"kind": "columnShift", "side": AL, "shift": 2, "area": area("Arras", 3), "turns": 1, "attacker": UK},
         {"kind": "blockOrder", "id": "blitz", "side": DE, "skip": 1, "turns": 1}], historical=True, ai=1),
      O("Hold Arras", "Units in or next to Arras dig in until your next turn.",
        [{"kind": "dig", "filter": {"side": AL, "area": area("Arras", 1)}, "turns": 1}], ai=1),
      "Between 74 and 88 British tanks hit Rommel, who reported five divisions. The panzers were halted for a day."),
    C("haltorder", DE, "The halt order", "24 May", [5, 9],
      "The panzers have reached the Channel and are closing on Dunkirk, worn out after two weeks. Goering promises the Luftwaffe will finish the pocket.",
      O("Halt and refit", "Armour near the Channel ports can't move for 2 turns but regains 1 step. Stukas cost 1 less, and so does Allied evacuation, for 2 turns.",
        [{"kind": "freeze", "filter": {"side": DE, "mech": True, "area": area(["Dunkirk", "Calais", "Boulogne", "Abbeville"], 6)}, "turns": 2, "mayAttack": True},
         {"kind": "steps", "filter": {"side": DE, "mech": True, "area": area(["Dunkirk", "Calais", "Boulogne", "Abbeville"], 6)}, "delta": 1},
         {"kind": "orderCost", "id": "stuka", "delta": -1, "turns": 2},
         {"kind": "orderCost", "id": "evacuate", "side": AL, "delta": -1, "turns": 3}], historical=True, ai=1),
      O("Push on to Dunkirk", "No halt, but armour near the Channel ports loses 1 step each from worn-out tanks.",
        [{"kind": "steps", "filter": {"side": DE, "mech": True, "area": area(["Dunkirk", "Calais", "Boulogne", "Abbeville"], 6)}, "delta": -1}], ai=1),
      "Hitler confirmed Rundstedt's halt on 24 May. It was lifted on 26 May, and the panzers moved again on the 27th."),
    C("gort", AL, "Gort's choice", "25 May", [5, 9],
      "The Belgian line is giving way. Gort can cover the gap and fall back to the sea, or attack south with the French.",
      O("Cover the north, fall back to the sea", "Evacuation costs 1 less for 3 turns; British units +2 movement now, but can't attack for 2 turns.",
        [{"kind": "orderCost", "id": "evacuate", "delta": -1, "turns": 3},
         {"kind": "moveBonus", "filter": UK, "amount": 2, "turns": 1}, {"kind": "noAttack", "filter": UK, "turns": 2}], historical=True, ai=1),
      O("Attack south with the French", "British attacks get 1 better odds this turn and next; evacuation costs 1 more for 2 turns.",
        [{"kind": "columnShift", "side": AL, "shift": 1, "turns": 2, "attacker": UK},
         {"kind": "orderCost", "id": "evacuate", "delta": 1, "turns": 2}], ai=1),
      "Gort sent the 5th Division north on 25 May. The evacuation saved about 338,000 men."),
    C("calais", AL, "Calais", "24-26 May", [5, 8],
      "Panzers are closing on Calais. Its British and French garrison can hold to the last, or get away by sea while the port is open.",
      O("Hold to the last", "Units in and next to Calais dig in for 2 turns. Next turn, German armour near Calais can't move (it may still attack).",
        [{"kind": "dig", "filter": {"side": AL, "area": area("Calais", 1)}, "turns": 2},
         {"kind": "freeze", "filter": {"side": DE, "mech": True, "area": area("Calais", 5)}, "skip": 1, "turns": 1, "mayAttack": True}], historical=True, ai=1),
      O("Evacuate the garrison", "Evacuate by sea is free at Calais this turn.",
        [{"kind": "freeOrder", "id": "evacuate", "turns": 1, "area": area("Calais", 1)}], ai=1),
      "On 25 May London told Brigadier Nicholson to hold Calais, not evacuate. It fell on 26 May. Historians still argue over whether it saved Dunkirk.",
      when={"germanNear": {"places": ["Calais"], "radius": 5, "mech": True}, "alliedHolds": ["Calais"]}),
    C("leopold", AL, "Leopold's decision", "28 May", [6, 15],
      "Brussels has fallen, and one more city will finish Belgium. King Leopold can surrender the army or fight on to the Yser.",
      O("Capitulate", "Belgium surrenders now and Germany scores its points. The ceasefire holds the Germans in Belgium: German units near Brussels, Antwerp and Ghent can't move or attack next turn. Your units in the north get +2 movement now, and Evacuate by sea is free for 2 turns.",
        [{"kind": "surrenderNow", "nation": "be"},
         {"kind": "freeze", "filter": {"side": DE, "area": area(["Brussels", "Antwerp", "Ghent"], 4)}, "turns": 2, "mayAttack": False},
         {"kind": "moveBonus", "filter": {"side": AL, "area": area(NORTH + ["Ghent", "Lille"], 6)}, "amount": 2, "turns": 1},
         {"kind": "freeOrder", "id": "evacuate", "turns": 2}], historical=True, ai=1),
      O("Fight on to the Yser", "Belgium needs one more city to surrender and its units dig in for 2 turns; when it falls, Germany scores 3 extra.",
        [{"kind": "surrenderNeed", "nation": "be", "delta": 1}, {"kind": "surrenderBonus", "nation": "be", "points": 3},
         {"kind": "dig", "filter": {"side": AL, "nation": "be"}, "turns": 2}], ai=1),
      "The King surrendered the army on 28 May against his government's advice."),
    C("fallrot", DE, "Fall Rot", "5 June", [9, 11],
      "The north is cleared. The French have built a new line on the Somme and the Aisne.",
      O("Pause and regroup", "No German attacks this turn; every German unit regains 1 step; +1 command point on turns 9 to 12.",
        [{"kind": "noAttack", "filter": {"side": DE}, "turns": 1}, {"kind": "steps", "filter": {"side": DE}, "delta": 1},
         {"kind": "cpBase", "amount": 1, "from": 9, "to": 12}], historical=True, ai=1),
      O("Pursue at once", "Blitz advance is free this turn and next; Allied Dig in costs 1 more next turn.",
        [{"kind": "freeOrder", "id": "blitz", "turns": 2}, {"kind": "orderCost", "id": "digin", "side": AL, "delta": 1, "turns": 2}], ai=1),
      "Germany paused, then attacked across the Somme on 5 June and the Aisne on 9 June."),
    C("paris", AL, "Paris, open city", "11-13 June", [3, 15],
      "German troops are nearing Paris. The government can spare the city by declaring it open, or turn it into a fortress.",
      O("Declare Paris an open city", "Paris is worth 5 less to Germany. Your units in and next to Paris get +2 movement now to leave, and German attacks on Paris get 2 better odds from now on.",
        [{"kind": "placeVp", "place": "Paris", "delta": -5},
         {"kind": "moveBonus", "filter": {"side": AL, "area": area("Paris", 1)}, "amount": 2, "turns": 1},
         {"kind": "columnShift", "side": DE, "shift": 2, "area": area("Paris", 0), "turns": 99}], historical=True, ai=1),
      O("Fight for every street", "Units in and next to Paris dig in for the rest of the battle. Paris is worth 5 more to Germany if it falls.",
        [{"kind": "dig", "filter": {"side": AL, "area": area("Paris", 1)}, "turns": 99},
         {"kind": "placeVp", "place": "Paris", "delta": 5}], ai=1),
      "The government left Paris on 10 June. Weygand decided on 11 June not to fight for the city, it was declared open over the next two days, and the Germans marched in on 14 June.",
      # Round 13 historian: it fired on 28 May with a corps at Compiegne. The real decision came on 11-13 June with the
      # Germans about 30 km out: within 4 hexes, not before turn 9.
      when={"germanNear": {"places": ["Paris"], "radius": 4}, "alliedHolds": ["Paris"], "turnFrom": 9}),
]
QUICK_CARDS = [
    C("sedanCounter", AL, "Counterattack at Sedan", "14 May", [1, 3],
      "The Germans are over the Meuse at Sedan. The 55e DI's reserves are close; the armour is still on the roads.",
      O("Counterattack now", "Counterattack is free this turn for attacks near Sedan.",
        [{"kind": "freeOrder", "id": "counter", "turns": 1, "area": area("Sedan", 3)}], historical=True, ai=1),
      O("Wait and mass the armour", "No free attack now, and Germany gets a free Pontoon bridge. Next turn, a free Counterattack worth 2 odds.",
        [{"kind": "freeOrder", "id": "pontoon", "side": DE, "turns": 1},
         {"kind": "later", "delay": 1, "effects": [{"kind": "freeOrder", "id": "counter", "turns": 1}, {"kind": "focusBonus", "shift": 1, "turns": 1}]}], ai=1),
      "Lafontaine's counterattack went in on 14 May and was smashed near Bulson. 3e DCR's massed attack was called off; its tanks fought piecemeal at Stonne on 15-17 May."),
    C("huntziger", AL, "Huntziger's choice", "14-15 May", [1, 4],
      "The 2nd Army can turn south-east to guard the Maginot Line, or swing west to cover the road to Montcornet.",
      O("Guard the Maginot flank", "Units on Stonne and next to it defend at 1 better odds for the rest of the battle; Laon is worth 2 more to Germany.",
        [{"kind": "columnShift", "side": AL, "shift": 1, "area": area("Stonne", 1), "defence": True, "from": 1, "to": 99},
         {"kind": "placeVp", "place": "Laon", "delta": 2}], historical=True, ai=1),
      O("Swing west to cover Montcornet", "Your units get +2 movement this turn; Germany gets a free Schwerpunkt at Stonne.",
        [{"kind": "moveBonus", "filter": {"side": AL}, "amount": 2, "turns": 1},
         {"kind": "freeOrder", "id": "schwerpunkt", "side": DE, "turns": 1, "area": area("Stonne", 2)}], ai=1),
      "The 2nd Army turned south-east, which widened the gap to the 9th Army and opened the road west."),
    CARD_STONNE([2, 4], False),
    CARD_HALT1([2, 4]),
]

campaign = {
    "_readme": "Battle of France, 10 May to 23 June 1940 (15 turns of three days; armistice signed 22 June). Units are placed by longitude/latitude. Generated by tools/build_scenarios.py.",
    "id": "france-1940", "name": "The Battle of France", "mapId": "france-1940",
    "description": "10 May 1940. Germany attacks the Netherlands, Belgium and France. The Allies expect the main blow in central Belgium. The real one is coming through the Ardennes.",
    "turns": 15, "dates": dates(10, 5, 15), "firstSide": "german", "supplyRange": 14, "focus": [5.0, 50.2],
    "aiHints": {"alliedAdvance": {"places": ["Brussels", "Antwerp", "Namur"], "untilTurn": 3, "radius": 9},
                "_readme": "The Allied computer moves its northern armies up to the Dyle line (Antwerp-Brussels-Namur) in the first turns, as Plan D did."},
    "sides": {
        "german": {"name": "Germany", "supplyEdge": "east", "color": "#5b6b5a",
                   "goal": "Break the Allied line, reach the Channel and take Paris. Every city captured and every Allied strength step destroyed scores points. You need +58 to win."},
        "allied": {"name": "Allies", "supplyEdge": ["south", "west"], "supplyCities": ["Dunkirk", "Calais", "Boulogne", "Antwerp", "Rotterdam", "Amsterdam"], "color": "#16306b",
                   "goal": "Hold the line and keep Germany at +32 points or less. Guard the Meuse, don't let the armies in Belgium be cut off, and keep Paris."},
    },
    "commandPoints": {"german": 3, "allied": 2},
    "places": [dict({"name": n, "vp": v, "owner": "allied"}, **({"early": EARLY_CAMPAIGN[n]} if n in EARLY_CAMPAIGN else {})) for n, v in PLACES],
    "units": GERMAN + ALLIED,
    "plans": CAMPAIGN_PLANS, "cards": CAMPAIGN_CARDS,
    "ports": ["Dunkirk", "Calais", "Boulogne", "Antwerp"],
    "surrender": [
        # ground: on surrender Dutch ground passes to German control, so the paras at Rotterdam are relieved (13-14 May).
        {"nation": "nl", "name": "The Netherlands", "cities": ["Rotterdam", "The Hague", "Amsterdam"], "need": 1, "vp": 3, "ground": "N"},
        {"nation": "be", "name": "Belgium", "cities": ["Brussels", "Antwerp", "Liege", "Namur"], "need": 3, "vp": 4,
         # 1940: Belgium fought on after its cities fell and gave up on 28 May (turn 7), three turns after the Germans
         # reached the sea and cut its army off with the BEF. So: or 3 turns after Germany first holds a Channel port it
         # still holds. Never before turn 6 (history lane, surrender-timings.md).
         "notBefore": 6, "cutOff": {"cities": [], "ports": ["Abbeville", "Boulogne", "Calais", "Dunkirk"], "turns": 3}},
    ],
    # Marks retuned by sim after round 13 (AI PRs 125/130, air supply PR 129, quick keepOut PR 127): GitHub batch, 72
    # campaigns per mode, all plan pairings. Dice: average +46; Germany 27, draw 23, Allies 22.
    "scoring": {"germanPointsPerAlliedStep": 1, "germanVictoryAt": 58, "germanDecisiveAt": 83, "alliedVictoryAt": 32, "alliedDecisiveAt": 7,
                # Known results and hidden reserves (options.combat 'known'): average +45; Germany 22, draw 30, Allies 20;
                # decisive 3 and 6. AI lane baselines on main agree (Hard 46.6, Normal 46.5, G Normal v A Easy 49.5).
                "known": {"germanVictoryAt": 58, "germanDecisiveAt": 83, "alliedVictoryAt": 32, "alliedDecisiveAt": 7},
                "_readme": "Score = German points minus Allied points. Germany wins at germanVictoryAt or more; the Allies win at alliedVictoryAt or less; anything between is a draw. In games with known results, scoring.known replaces the marks."},
}
SECTOR = lambda u: 4.25 <= u["at"][0] <= 6.35 and 49.35 <= u["at"][1] <= 50.15
quick_units = [u for u in GERMAN if u["id"] in {"g-xix", "g-xli", "g-xiv", "g-vi", "g-xviii"}] + \
              [u for u in ALLIED if u["id"] in {"a-2-x", "a-9-xli", "a-9-xi", "a-2-xviii", "a-xxi", "a-3dcr", "a-2dcr", "a-2-col"}]
quick_units = [dict(u) for u in quick_units] + [
    U("g-hq-kleist", "Panzergruppe Kleist HQ", "german", "hq", (5.60, 49.95)),
    U("a-hq-2a", "2nd Army HQ (Huntziger)", "allied", "hq", (4.95, 49.25)),
    U("a-55di", "55e DI (Sedan)", "allied", "infantry", (4.94, 49.70), "green", steps=2),
    U("a-102dif", "102e DIF (fortress infantry)", "allied", "infantry", (4.72, 49.77), "green", steps=2),
    # 1re DCR was in Belgium (destroyed at Flavion on 15 May). Sedan's own armoured reserve was Lafontaine's group:
    # the 213e RI with the FCM 36 tanks of the 4e and 7e BCC, which counterattacked toward Bulson on 14 May.
    U("a-lafontaine", "Lafontaine group (213e RI, 7e BCC)", "allied", "armor", (4.75, 49.58), steps=2, turn=1),
]
# X Corps' own front-line division at Sedan is the 55e DI, its own counter here: the X Corps counter is the rest of the corps.
# Likewise Libaud's XLI Corps (9th Army) held Montherme with the 102e DIF, its own counter here, and the 61e DI beside it.
for u in quick_units:
    if u["id"] == "a-2-x": u["name"] = "X Corps (71e DI, 3e DINA)"; u["divisions"] = ["71e DI", "3e DINA"]
    if u["id"] == "a-55di": u["name"] = "55e DI (X Corps, Sedan)"
    if u["id"] == "a-9-xli": u["name"] = "61e DI (Libaud's corps, 9th Army)"; u.pop("divisions", None)
    if u["id"] == "a-102dif": u["name"] = "102e DIF (Libaud's corps, Monthermé)"
# On 12 May the panzers are already through the Ardennes and at the Meuse.
moves = {"g-xix": (5.10, 49.74), "g-xli": (4.85, 49.92), "g-xiv": (5.45, 49.80), "g-vi": (5.40, 49.95), "g-xviii": (5.20, 50.05)}
for u in quick_units:
    if u["id"] in moves: u["at"] = list(moves[u["id"]])
    if u["id"] == "a-2dcr": u["arrivesTurn"] = 2
    if u["id"] in ("a-xxi", "a-3dcr"): u["arrivesTurn"] = 1
quick = {
    "_readme": "Quick battle: the Meuse crossing at Sedan, 12 to 26 May 1940 (5 turns of three days). Generated by tools/build_scenarios.py.",
    "id": "sedan-1940", "name": "Quick battle: Sedan", "mapId": "france-1940",
    "description": "12 May 1940. German panzers have come through the Ardennes and reached the Meuse. The French on the far bank are thin and green, but armoured reserves are on the way. The French move first each turn, so the Germans get the last word.",
    "turns": 5, "dates": dates(12, 5, 5), "firstSide": "allied", "supplyRange": 14, "focus": [4.9, 49.7],
    "sides": {
        "german": {"name": "Germany", "supplyEdge": "east", "color": "#5b6b5a",
                   "goal": "Cross the Meuse, bridge it so the tanks can follow, and break out west toward Montcornet and Laon. You need +8 to win."},
        "allied": {"name": "Allies", "supplyEdge": ["south", "west"], "supplyCities": ["Reims", "Charleville"], "color": "#16306b",
                   "goal": "Hold the Meuse, blow the bridges, and counterattack with your armoured divisions before the bridgehead grows. Keep Germany at +4 or less."},
    },
    "commandPoints": {"german": 3, "allied": 2},
    "places": [{"name": "Sedan", "vp": 1, "owner": "allied", "early": {"by": 2, "vp": 1}}, {"name": "Charleville", "vp": 1, "owner": "allied"}, {"name": "Stonne", "vp": 2, "owner": "allied"},
               {"name": "Montcornet", "vp": 4, "owner": "allied", "early": {"by": 4, "vp": 2}}, {"name": "Laon", "vp": 4, "owner": "allied"}, {"name": "Reims", "vp": 4, "owner": "allied"}],
    "units": quick_units,
    "plans": QUICK_PLANS, "cards": QUICK_CARDS,
    "disabledInitiatives": ["paras", "evacuate"],
    "scoring": {"germanPointsPerAlliedStep": 1, "maxStepPoints": 4, "germanVictoryAt": 8, "germanDecisiveAt": 12, "alliedVictoryAt": 4, "alliedDecisiveAt": 0,
                # Known results and hidden reserves (options.combat 'known'): marks retuned by sim (engine-combat).
                "known": {"germanVictoryAt": 9, "germanDecisiveAt": 13, "alliedVictoryAt": 5, "alliedDecisiveAt": 1}},
}
# ---------- what happened in 1940, for the History's verdict end screen ----------
# taken: the turn in which Germany took each place in 1940 (campaign turns are 3 days from 10 May; quick battle turns are
# 3 days from 12 May). Places Germany never took inside the battle's dates are left out.
# front: the rough line of contact at the end of each turn, as hexes, traced from 1940 maps. Coarse on purpose: it is
# drawn under the player's own front line for comparison, not used by the rules.
# Approximate dates: Liege (city entered about 12 May; the last outer fort held to 29 May), Namur (city about 16 May;
# forts to 23 May), Laon (about 18 May), Compiegne (about 10 June), Charleville (about 15 May).
def front_hexes(*lines):
    out = []
    b = MAP["bounds"]
    for line in lines:
        for (x0, y0), (x1, y1) in zip(line, line[1:]):
            n = max(1, int(math.hypot((x1 - x0) * b["kmPerDegLon"], (y1 - y0) * b["kmPerDegLat"]) / 3))
            for i in range(n + 1):
                lon, lat = x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n
                if not (b["lonMin"] <= lon <= b["lonMax"] and b["latMin"] <= lat <= b["latMax"]): continue
                c, r = to_hex(lon, lat)
                k = f"{c},{r}"
                if MAP["terrain"][r][c] != "S" and k not in out: out.append(k)
    return out
MAGINOT = [(5.35, 49.55), (5.8, 49.5), (6.2, 49.4), (6.75, 49.2)]
SOMME_AISNE = [(1.62, 50.15), (1.85, 50.05), (2.3, 49.85), (2.95, 49.88), (3.12, 49.7), (3.4, 49.6), (3.65, 49.5), (4.37, 49.48), (4.9, 49.52)] + MAGINOT
campaign["history"] = {
    "taken": {"Rotterdam": 2, "The Hague": 2, "Amsterdam": 2, "Liege": 1, "Sedan": 2, "Namur": 3, "Brussels": 3, "Antwerp": 3, "Laon": 3,
              "Amiens": 4, "Abbeville": 4, "Arras": 5, "Boulogne": 6, "Calais": 6, "Lille": 8, "Dunkirk": 9, "Soissons": 10,
              "Compiegne": 11, "Reims": 11, "Paris": 12, "Verdun": 13, "Metz": 13},
    "front": {
        1: front_hexes([(5.5, 52.3), (5.6, 51.95), (5.3, 51.7), (5.6, 51.2), (5.3, 50.95), (5.1, 50.7), (5.25, 50.5), (4.95, 50.3), (4.85, 50.05), (4.74, 49.88), (4.95, 49.72)] + MAGINOT),
        2: front_hexes([(3.9, 51.4), (4.4, 51.2), (4.7, 50.9), (4.65, 50.6), (4.85, 50.45), (4.6, 50.2), (4.3, 49.95), (4.0, 49.7), (4.4, 49.6), (4.9, 49.53)] + MAGINOT),
        3: front_hexes([(3.3, 51.3), (3.7, 51.05), (3.6, 50.8), (3.45, 50.55), (3.5, 50.35), (3.2, 50.2), (2.9, 49.95), (3.05, 49.75), (3.4, 49.62), (3.65, 49.52), (4.37, 49.48), (4.9, 49.53)] + MAGINOT),
        4: front_hexes([(3.3, 51.3), (3.7, 51.05), (3.55, 50.8), (3.4, 50.55), (3.2, 50.4), (2.8, 50.3), (2.3, 50.25), (1.65, 50.3)], SOMME_AISNE),
        5: front_hexes([(3.55, 51.3), (3.6, 51.1), (3.3, 50.85), (3.15, 50.75), (3.2, 50.55), (3.0, 50.45), (2.8, 50.5), (2.4, 50.65), (2.25, 50.75), (2.12, 51.0)], SOMME_AISNE),
        6: front_hexes([(3.2, 51.3), (3.1, 51.0), (3.15, 50.8), (3.05, 50.6), (2.8, 50.6), (2.55, 50.72), (2.45, 50.85), (2.2, 51.0)], SOMME_AISNE),
        7: front_hexes([(2.25, 51.03), (2.43, 50.96), (2.6, 51.0), (2.75, 51.13)], [(2.98, 50.66), (3.12, 50.6)], SOMME_AISNE),
        8: front_hexes([(2.3, 51.03), (2.45, 50.98), (2.55, 51.05)], SOMME_AISNE),
        9: front_hexes([(1.65, 50.05), (1.95, 49.95), (2.3, 49.75), (2.8, 49.78), (3.15, 49.65), (3.4, 49.55), (3.75, 49.45), (4.37, 49.48), (4.9, 49.52)] + MAGINOT),
        10: front_hexes([(1.6, 49.9), (1.6, 49.45), (2.0, 49.4), (2.6, 49.35), (3.05, 49.4), (3.35, 49.38), (3.75, 49.42), (4.37, 49.48), (4.9, 49.5)] + MAGINOT),
        11: front_hexes([(1.6, 49.15), (2.3, 49.2), (2.9, 49.05), (3.4, 49.05), (4.03, 49.25), (4.4, 49.2), (4.9, 49.3)] + MAGINOT),
        12: front_hexes([(1.6, 48.8), (2.35, 48.75), (3.0, 48.6), (3.9, 48.6), (4.4, 48.75), (4.95, 48.65), (5.4, 49.0), (5.8, 49.4), (6.2, 49.4), (6.75, 49.15)]),
    },
}
# Path to 10 (round 11 historian): what 1940 cost, for the verdict to set beside the player's own losses, and when the
# smaller nations gave up, as targets for the engine's surrender rules and sims (turn numbers, as in "taken").
# losses: Battle of France, 10 May to 25 June 1940 (Wikipedia, "Battle of France", infobox; German figures as in
#   Frieser, The Blitzkrieg Legend). Allied = France, Britain, Belgium and the Netherlands together. Estimates of the
#   Allied dead vary (French dead alone are put at anywhere from about 58,000 to 90,000), so the verdict should say
#   "about" and round. The campaign ends with turn 15 (22-24 June), when the armistice was signed (22 June).
# evacuated: Operation Dynamo lifted 338,226 men from Dunkirk between 26 May and 4 June (turns 6 to 9).
# surrendered: the Netherlands, Winkelman's order on the evening of 14 May after the Rotterdam bombing, signed on
#   15 May (turn 2; Zeeland fought on to 17 May); Belgium, Leopold III at 04:00 on 28 May (turn 7); France, the
#   armistice of 22 June (turn 15, in force on 25 June).
campaign["history"]["losses"] = {
    "german": {"killed": 27074, "wounded": 111034, "missing": 18384},
    "allied": {"killed": 73000, "wounded": 240000, "missing": 15000, "prisoners": 1756000},
    "text": "In 1940 Germany lost about 156,000 men, 27,000 of them killed. The Allies lost about 2.1 million, and 1.76 million of those were taken prisoner.",
}
campaign["history"]["evacuated"] = {"Dunkirk": {"men": 338226, "turns": [6, 9]}}
campaign["history"]["surrendered"] = {"nl": 2, "be": 7, "fr": 15}
quick["history"] = {
    "taken": {"Sedan": 1, "Charleville": 2, "Montcornet": 2, "Stonne": 2, "Laon": 3},
    "front": {
        1: front_hexes([(4.72, 49.88), (4.8, 49.8), (4.83, 49.7), (4.85, 49.63), (4.93, 49.6), (5.0, 49.63), (5.1, 49.62), (5.35, 49.55)]),
        2: front_hexes([(3.5, 49.65), (3.9, 49.6), (4.37, 49.52), (4.6, 49.52), (4.75, 49.52), (4.92, 49.53), (5.1, 49.6), (5.35, 49.55)]),
        3: front_hexes([(3.4, 49.62), (3.65, 49.55), (3.9, 49.5), (4.37, 49.5), (4.75, 49.5), (4.92, 49.52), (5.1, 49.58), (5.35, 49.55)]),
        4: front_hexes([(3.4, 49.62), (3.65, 49.55), (3.9, 49.5), (4.37, 49.5), (4.75, 49.5), (4.92, 49.52), (5.1, 49.58), (5.35, 49.55)]),
        5: front_hexes([(3.4, 49.62), (3.65, 49.55), (3.9, 49.5), (4.37, 49.5), (4.75, 49.5), (4.92, 49.52), (5.1, 49.58), (5.35, 49.55)]),
    },
}

# ---------- 1940 routes: baseline targets for a history-mode AI (path to 10, Stage 3) ----------
# routes[unitId] = [[turn, place], ...]: the game place nearest to where the corps (or the bulk of it) stood at the end
# of that turn in 1940. Sparse: between waypoints a corps moves from one to the next; after the last one it holds,
# or meets its fate. Only waypoints the history supports; no guesses for corps whose 1940 movements are unclear.
# fate[unitId] = [turn, "destroyed" | "surrendered" | "evacuated"]: when the formation was gone in 1940
# (nation-wide surrenders are in history.surrendered). Place names only, so the v2 bridge contract is untouched.
# Campaign turns: T1 10-12 May, T2 13-15, T3 16-18, T4 19-21, T5 22-24, T6 25-27, T7 28-30, T8 31 May-2 Jun,
# T9 3-5 Jun, T10 6-8, T11 9-11, T12 12-14, T13 15-17 Jun.
campaign["history"]["routes"] = {
    # Panzers and motorised corps
    "g-xix": [[1, "Sedan"], [2, "Sedan"], [3, "Laon"], [4, "Abbeville"], [5, "Boulogne"], [6, "Calais"], [7, "Dunkirk"],
              [11, "Reims"], [13, "Verdun"]],          # Meuse 12 May, Montcornet 16-17, the sea 20, Boulogne 25, Calais 26; Aisne 9-11 Jun, then south-east
    "g-xli": [[1, "Sedan"], [2, "Sedan"], [3, "Laon"], [4, "Arras"], [6, "Dunkirk"], [11, "Reims"]],  # Monthermé 13-15 May, Montcornet 16, Aa canal by 24
    "g-xv": [[2, "Namur"], [4, "Arras"], [5, "Lille"], [7, "Lille"], [9, "Abbeville"]],  # Dinant 13 May, Arras 21, La Bassée canal, Lille pocket; Somme 5 Jun
    "g-xvi": [[1, "Liege"], [2, "Namur"], [4, "Arras"], [6, "Lille"]],  # Maastricht 11 May, Hannut 12-13, Gembloux 14-15, then south to Arras and Lille
    "g-xiv": [[2, "Sedan"], [3, "Sedan"], [4, "Laon"], [6, "Amiens"], [9, "Amiens"], [11, "Compiegne"]],  # Stonne flank, Aisne flank, Amiens bridgehead 5 Jun, the Oise
    "g-9pz": [[1, "Rotterdam"], [2, "Rotterdam"], [3, "Antwerp"], [9, "Amiens"]],  # Moerdijk 12 May, Rotterdam 13-14, into Belgium, Amiens bridgehead 5 Jun
    "g-xxxix": [[5, "Arras"], [6, "Lille"]],  # SS-Totenkopf: Arras 21 May, La Bassée canal 27 May
    # Army Group B infantry
    "g-x": [[2, "Amsterdam"]],  # Grebbe line 13 May, Amsterdam 15 May
    "g-xxvi": [[1, "Rotterdam"], [2, "Antwerp"], [3, "Antwerp"], [9, "Dunkirk"]],  # North Brabant to Moerdijk, Antwerp 18 May; its 254th ID entered Dunkirk 4 Jun
    "g-iv": [[1, "Liege"], [3, "Brussels"], [6, "Lille"]],
    "g-ix": [[1, "Liege"], [3, "Brussels"], [6, "Lille"]],
    "g-xi": [[1, "Liege"], [3, "Brussels"], [6, "Lille"]],
    "g-xxvii": [[1, "Liege"], [3, "Brussels"], [6, "Lille"]],  # 6th Army: Albert canal, Brussels 17 May, the Lys 24-28 May
    # Army Group A infantry
    "g-viii": [[2, "Namur"], [3, "Namur"]],  # the Meuse forts around Namur
    "g-v": [[2, "Namur"], [5, "Arras"]],
    "g-ii": [[2, "Namur"], [5, "Arras"]],  # 4th Army infantry behind Hoth's panzers
    "g-iii": [[2, "Sedan"], [4, "Laon"]],
    "g-xviii": [[2, "Sedan"], [4, "Laon"], [11, "Reims"]],
    "g-vi": [[2, "Sedan"], [3, "Sedan"], [11, "Reims"]],  # 12th Army: over the Meuse behind Kleist, the Aisne front, Reims 11 Jun
    "g-vii": [[2, "Sedan"], [13, "Verdun"]],
    "g-xiii": [[13, "Verdun"]],  # 16th Army: the hinge at Sedan, Verdun 15 Jun
    "g-1a": [[13, "Metz"]],  # 1st Army: through the Maginot line on the Saar 14 Jun, Metz 17 Jun
    # Allies: the Dyle-Breda plan and after
    "a-7-i": [[1, "Antwerp"], [3, "Antwerp"], [5, "Amiens"], [9, "Amiens"]],  # Breda 11-12 May, back to Antwerp, then the 7th Army moves to the Somme
    "a-7-xvi": [[1, "Antwerp"], [3, "Antwerp"], [6, "Dunkirk"], [9, "Dunkirk"]],  # Zeeland to 17 May; Fagalde holds the Dunkirk perimeter
    "a-1dlm": [[1, "Antwerp"], [2, "Antwerp"]],  # Tilburg 11 May, then back
    "a-bef1": [[1, "Brussels"], [3, "Brussels"], [4, "Lille"], [7, "Dunkirk"]],
    "a-bef2": [[1, "Brussels"], [3, "Brussels"], [4, "Arras"], [6, "Lille"], [7, "Dunkirk"]],  # Louvain 14-15 May; 50th Div at Arras 21 May; Ypres-Comines 26-28
    "a-bef3": [[4, "Lille"], [7, "Dunkirk"]],  # the Escaut 20-23 May, then back
    "a-bef-arm": [[6, "Abbeville"], [7, "Abbeville"]],  # the Somme bridgeheads, 27 May
    "a-cc": [[1, "Namur"], [2, "Namur"], [4, "Arras"], [5, "Lille"]],  # Hannut 12-13 May, Gembloux, the Arras flank, then the pocket
    "a-1-iii": [[1, "Namur"], [2, "Namur"], [4, "Lille"], [7, "Lille"]],
    "a-1-iv": [[1, "Namur"], [2, "Namur"], [4, "Lille"], [7, "Lille"]],
    "a-1-v": [[1, "Namur"], [2, "Namur"], [4, "Lille"], [7, "Lille"]],  # Dyle line Wavre-Gembloux-Namur, held 14-15 May, then back to the Lille pocket
    "a-9-ii": [[1, "Namur"], [2, "Namur"]],
    "a-9-xi": [[1, "Namur"], [2, "Namur"]],  # the Meuse from Namur to Givet, broken at Dinant 13-15 May
    "a-9-xli": [[1, "Sedan"], [2, "Sedan"]],  # Monthermé
    "a-2-x": [[1, "Sedan"], [2, "Sedan"]],
    "a-xxi": [[2, "Sedan"], [9, "Sedan"]],  # Stonne 15-17 May, then the Ardennes canal front to June
    "a-3dcr": [[2, "Sedan"], [3, "Sedan"]],
    "a-1dcr": [[2, "Namur"]],  # Flavion, 15 May
    "a-4dcr": [[3, "Laon"], [4, "Laon"], [6, "Abbeville"], [7, "Abbeville"]],  # Montcornet 17 May, Crécy-sur-Serre 19, Abbeville 28-30
    "a-6a": [[3, "Laon"], [4, "Soissons"], [10, "Soissons"]],  # Groupement Touchon, then the Aisne line until 9 Jun
    "a-10a": [[7, "Abbeville"], [9, "Abbeville"]],
    "a-7-xxiii": [[5, "Amiens"], [9, "Amiens"]],
    "a-wey1": [[6, "Soissons"], [10, "Soissons"]],
    "a-wey2": [[7, "Reims"], [11, "Reims"]],  # the Weygand line on the Somme and Aisne, broken 5-11 Jun
    "a-nl1": [[1, "The Hague"], [2, "The Hague"]],  # against the paratroopers around The Hague
    "a-nl2": [[1, "Amsterdam"], [2, "Amsterdam"]],
    "a-nl4": [[1, "Amsterdam"], [2, "Amsterdam"]],  # the Grebbe line
    "a-nl3": [[1, "Rotterdam"], [2, "Rotterdam"]],  # back from the Peel-Raam line behind Fortress Holland
    "a-be1": [[1, "Liege"], [2, "Brussels"], [3, "Antwerp"], [6, "Lille"]],  # Albert canal at Maastricht, broken 11 May
    "a-be2": [[1, "Antwerp"], [3, "Antwerp"], [6, "Lille"]],
    "a-be3": [[1, "Liege"], [2, "Brussels"], [3, "Antwerp"], [6, "Lille"]],  # out of Liège to the K-W line
    "a-be6": [[1, "Brussels"], [3, "Antwerp"], [6, "Lille"]],  # Louvain until the BEF arrives
    "a-be7": [[1, "Namur"], [2, "Namur"], [3, "Antwerp"]],  # Namur
    "a-be-ch": [[1, "Namur"]],  # delay in the Ardennes, back over the Meuse
}
campaign["history"]["fate"] = {
    "a-9-xli": [2, "destroyed"], "a-1dcr": [2, "destroyed"],
    "a-9-xi": [3, "destroyed"], "a-9-ii": [3, "destroyed"],
    "a-1-iv": [8, "surrendered"], "a-1-v": [8, "surrendered"],     # Lille, 31 May-1 Jun
    "a-bef3": [8, "evacuated"], "a-bef2": [8, "evacuated"], "a-bef1": [9, "evacuated"],
    "a-7-xvi": [9, "surrendered"],                                  # the Dunkirk rearguard, 4 Jun
}
# Quick battle turns: T1 12-14 May, T2 15-17, T3 18-20, T4 21-23, T5 24-26.
quick["history"]["routes"] = {
    "g-xix": [[1, "Sedan"], [2, "Montcornet"], [3, "Laon"]],        # Sedan 13-14 May, Montcornet 16, then west past Laon
    "g-xli": [[1, "Charleville"], [2, "Montcornet"], [3, "Laon"]],  # Monthermé 13-15 May, Montcornet 16
    "g-xiv": [[1, "Sedan"], [2, "Stonne"], [3, "Stonne"]],          # over at Sedan 14 May, takes over the Stonne flank
    "g-vi": [[1, "Sedan"], [2, "Stonne"]],                          # its 16th ID relieved the panzers at Stonne
    "g-xviii": [[2, "Charleville"], [3, "Montcornet"], [4, "Laon"]],
    "a-55di": [[1, "Sedan"]], "a-lafontaine": [[1, "Sedan"]],       # Sedan and the Bulson counterattack, 14 May
    "a-2-x": [[1, "Sedan"], [2, "Stonne"]],
    "a-xxi": [[2, "Stonne"], [5, "Stonne"]], "a-3dcr": [[2, "Stonne"], [3, "Stonne"]],  # Stonne 15-17 May
    "a-2dcr": [[2, "Montcornet"]],                                   # scattered along the Oise and Serre, 15-16 May
    "a-102dif": [[1, "Charleville"]], "a-9-xli": [[1, "Charleville"]],
}
quick["history"]["fate"] = {"a-55di": [1, "destroyed"], "a-lafontaine": [1, "destroyed"], "a-102dif": [2, "destroyed"], "a-9-xli": [2, "destroyed"]}
for _scn in (campaign, quick):
    _ids = {u["id"]: u for u in _scn["units"]}
    _places = {p["name"] for p in _scn["places"]}
    for _uid, _route in _scn["history"]["routes"].items():
        assert _uid in _ids, f"route for unknown unit {_uid}"
        _turns = [t for t, _ in _route]
        assert _turns == sorted(set(_turns)) and 1 <= _turns[0] and _turns[-1] <= _scn["turns"], f"{_uid}: bad turns {_turns}"
        assert _turns[0] >= _ids[_uid].get("arrivesTurn", 1), f"{_uid}: waypoint before it arrives"
        for _t, _p in _route: assert _p in _places, f"{_uid}: unknown place {_p}"
    for _uid, (_t, _how) in _scn["history"]["fate"].items():
        assert _uid in _ids and _how in ("destroyed", "surrendered", "evacuated") and 1 <= _t <= _scn["turns"], _uid

# ---------- round 11d: what-if dials and enemy commanders ----------
# What-ifs are off by default; the player turns them on at the start (newGame options.whatIfs). Each changes the
# opening through the plan effects interpreter. side: the side it helps. Texts: history pass 4 (each says what really happened, then the change).
# Sim numbers: the average score change (+ is better for Germany) against the same games without it, AI v AI Normal,
# round 11d data (campaign: matchups 4, 36 games; quick: matchups 40, 160 games). A changed opening changes the whole
# game, so a campaign figure is only good to about +-9 points; the quick battle's to about +-1.
DCRS = ["a-1dcr", "a-2dcr", "a-3dcr", "a-4dcr"]
WHATIF_GROUNDED = {"id": "grounded", "name": "The weather breaks on 10 May", "side": AL,
                   "text": "10 May dawned clear after months of waiting for good weather. Here low cloud grounds the Luftwaffe: no Stuka strike, Paratroopers or Fighter umbrella on turn 1.",
                   "effects": [{"kind": "blockOrder", "id": i, "side": DE, "from": 1, "to": 1} for i in ("stuka", "paras", "luftwaffe-cover")]}
WHATIF_B1 = {"id": "b1-fuelled", "name": "The B1 bis are fuelled", "side": AL,
             "text": "At Flavion on 15 May the 1re DCR was caught refuelling and lost most of its tanks. Here the fuel trucks keep up: all four DCRs lose Fuel-hungry.",
             "effects": [{"kind": "traits", "filter": {"side": AL, "ids": DCRS}, "remove": ["fuelHungry"]}]}
# Army Group C waits (round 11 historian): the Saar front holds still until Operation Tiger (14 June), so the
# Maginot Line can't break in May. 1st Army may not move or attack until turn 12.
# Round 13 historian: Metz still fell in May to 16th Army infantry (XIII, VII Corps) under Gelb I. 16th Army only covered
# the southern flank; the fortress region was left to Operation Tiger (Metz fell on 17 June). German units next to
# Metz may not attack until turn 12.
campaign["startEffects"] = [{"kind": "freeze", "filter": {"side": DE, "ids": ["g-1a"]}, "mayAttack": False, "from": 1, "to": 11},
                            {"kind": "noAttack", "filter": {"side": DE, "area": area("Metz", 1)}, "from": 1, "to": 11}]
# Huntziger holds the Stonne heights (path to 10, quick battle pace): on 14-15 May the 2nd Army called off 3e DCR's
# massed counterattack and spread it with XXI Corps along the Stonne heights to guard the Maginot flank, which left
# the road west to Montcornet open (Kempf reached it on 16 May). 3e DCR and XXI Corps may not move on turns 1-2 but
# may attack next to them. Huntziger's choice (turn 3 or 4) can still swing the 2nd Army west.
# The French counterattacked only on the south bank (Bulson 14 May, Stonne 15-17 May): on turns 1-2 no Allied unit may
# enter, or attack into, the north bank of the Meuse and the Chiers within 6 hexes of Sedan (round 13 historian).
quick["startEffects"] = [{"kind": "freeze", "filter": {"side": AL, "ids": ["a-3dcr", "a-xxi"]}, "mayAttack": True, "from": 1, "to": 2},
                         {"kind": "keepOut", "filter": {"side": AL}, "area": area("Sedan", 6),
                          "bank": {"river": ["Meuse", "Chiers"], "of": [24, 32]}, "from": 1, "to": 2}]
campaign["whatIfs"] = [
    # sim: score change +7.3 (36 games; every game changed)
    {"id": "georges-reserve", "name": "Gamelin listens to Georges", "side": AL,
     "text": "Georges wanted the 7th Army as a reserve. Here there is one: the 2e DCR, the 6th Army and a 4e DCR formed early come a turn sooner; Rail reserves costs 1 less to turn 5.",
     "effects": [{"kind": "arrival", "ids": ["a-2dcr", "a-4dcr", "a-6a", "a-6a-vii"], "delta": -1},
                 {"kind": "orderCost", "id": "rail", "side": AL, "delta": -1, "from": 1, "to": 5}]},
    # sim: score change -2.0 (36 games; every game changed)
    {"id": "belgium-early", "name": "Belgium lets the French in early", "side": AL,
     "text": "Belgium let the Allies in only once Germany invaded. Here it asks them in early: the Belgians dig in on turns 1 and 2, and Allied infantry moves 1 hex further then.",
     "effects": [{"kind": "dig", "filter": {"side": AL, "nation": "be"}, "from": 1, "to": 2},
                 {"kind": "moveBonus", "filter": {"side": AL, "foot": True}, "amount": 1, "from": 1, "to": 2}]},
    # sim: score change +8.1 (36 games; every game changed)
    WHATIF_GROUNDED,
    # sim: score change -0.6 (36 games; 24 changed)
    WHATIF_B1,
    # sim: score change +4.2 (36 games; 21 changed)
    {"id": "no-halt", "name": "No halt orders", "side": DE,
     "text": "Kleist halted Guderian on 17 May, and Rundstedt, backed by Hitler, halted the panzers before Dunkirk on 24 May. Here neither halt-order turning point comes up.",
     "effects": [{"kind": "skipCards", "ids": ["halt1", "haltorder"]}]},
    # sim: score change +1.9 (36 games; every game changed)
    {"id": "okh-reserves", "name": "The reserves go in at once", "side": DE,
     "text": "The reserves went in over the first two weeks. Here they go at once: XL Corps, XLIV Corps and the SS-Totenkopf Division arrive a turn early.",
     "effects": [{"kind": "arrival", "ids": ["g-xl", "g-xliv", "g-xxxix"], "delta": -1}]},
]
# The quick battle is short, so its dials are a little stronger than the campaign's.
quick["whatIfs"] = [
    # sim: score change +0.0 (160 games; 124 changed)
    {"id": "grounded", "name": "Fog over the Meuse", "side": AL,
     "text": "On the real 13 May the sky over Sedan was clear. Here low cloud hangs over the Meuse: no Stuka strike or Fighter umbrella on turns 1 and 2.",
     "effects": [{"kind": "blockOrder", "id": i, "side": DE, "from": 1, "to": 2} for i in ("stuka", "luftwaffe-cover")]},
    # sim: score change -0.9 (160 games; 116 changed)
    {"id": "b1-fuelled", "name": "The B1 bis are fuelled", "side": AL,
     "text": "The 2e DCR was scattered off its trains and the 3e DCR stalled refuelling on 14 May. Here both come up complete: full strength, and they lose Fuel-hungry.",
     "effects": [{"kind": "traits", "filter": {"side": AL, "ids": DCRS}, "remove": ["fuelHungry"]},
                 {"kind": "steps", "filter": {"side": AL, "ids": ["a-3dcr"]}, "delta": 1},
                 {"kind": "later", "delay": 1, "effects": [{"kind": "steps", "filter": {"side": AL, "ids": ["a-2dcr"]}, "delta": 1}]}]},
    # sim: score change +0.1 (160 games; 65 changed)
    {"id": "bridging-ready", "name": "The bridging columns are up front", "side": DE,
     "text": "The first tank bridge at Sedan was ready only on the night of 13 May. Here the bridging columns are up early: Pontoon bridge is free on turns 1 and 2.",
     "effects": [{"kind": "freeOrder", "id": "pontoon", "side": DE, "from": 1, "to": 2}]},
]
# Commanders: the computer plays the side in its commander's style (knobs in src/engine/commanders.ts). The first of
# each list is the default, with neutral knobs: the computer as it was. Texts: history pass 4.
CMD_RUNDSTEDT = {"id": "rundstedt", "name": "Gerd von Rundstedt", "style": "methodical",
                 "blurb": "Army Group A. Methodical and wary of his open flank: he picks one point of main effort and masses there before he attacks.",
                 "signature": {"name": "Schwerpunkt", "text": "The attack he massed for goes in with everything behind it."}}
CMD_GUDERIAN = {"id": "guderian", "name": "Heinz Guderian", "style": "bold",
                "blurb": "\"Fast Heinz\" of XIX Panzer Corps, here with the whole front: takes risks, prefers hasty attacks and will outrun his supply.",
                "signature": {"name": "Reconnaissance in force", "text": "Once over the Meuse he drives on past his orders, as on 17 May: German tanks and motorised units get +1 movement for one turn."}}
CMD_GAMELIN = {"id": "gamelin", "name": "Maurice Gamelin", "style": "rigid",
               "blurb": "Runs the war from the fortress of Vincennes, far from the front: slow to be sure of the German axis, then holds every line.",
               "signature": {"name": "Conquer or die", "text": "His order of 17 May: a unit that cannot advance must die where it stands. Once the breach is plain, the reserves go to it and the line holds."}}
# The id stays "georges" (saved games, challenge links and tests use it); the round 11 historian pointed out that
# Georges broke down on the night of 13-14 May, so the counterpuncher is now de Gaulle, the 4e DCR's commander.
CMD_GEORGES = {"id": "georges", "name": "Charles de Gaulle", "style": "counterpuncher",
               "blurb": "Commander of the 4e DCR and a prophet of tank war, here with the whole front: he throws his armour at any panzer that runs ahead of its support.",
               "signature": {"name": "Counterstroke", "text": "A panzer unit runs ahead of its support: Counterattack is free that turn, as at Montcornet on 17 May."}}
for _scn in (campaign, quick):
    _scn["sides"]["german"]["commander"] = CMD_RUNDSTEDT
    _scn["sides"]["allied"]["commander"] = CMD_GAMELIN
    _scn["commanders"] = {"german": [CMD_RUNDSTEDT, CMD_GUDERIAN], "allied": [CMD_GAMELIN, CMD_GEORGES]}


# ---------- Commander play: formations, generals' traits, "your call" deck, plain plan names (history lane) ----------
# For "Command the front" (designs/engine-api/operations.md, step 1 groundwork). Text and structure only: nothing here
# changes play until the engine and screens wire it. Field names proposed to the engine lane: ScenarioUnit.army,
# Scenario.formations, Scenario.callDeck, plan.plainName/codename/goals/operations.
def F(id, side, level, name, plain, commander, trait, parent=None, request=None, note=None, voice=None, call=None):
    assert 2 <= len(trait.split()) <= 4, (id, trait)
    d = {"id": id, "side": side, "level": level, "name": name, "plainName": plain, "commander": commander, "trait": trait}
    if parent: d["parent"] = parent
    if request:
        d["request"] = {"text": request[0], "date": request[1], "voice": voice or commander.split()[-1]}
        if call: d["request"]["call"] = call
    if note: d["note"] = note
    return d

FORMATIONS = [
    # Germany, 10 May 1940
    F("de-agb", DE, "army group", "Army Group B", "The northern army group", "Fedor von Bock", "wants the main effort",
      request=("Bock asks to keep his panzers for the drive on Dunkirk", None)),
    F("de-18a", DE, "army", "18th Army", "German 18th Army (Holland)", "Georg von Küchler", "fast and ruthless", "de-agb"),
    F("de-6a", DE, "army", "6th Army", "German 6th Army (Belgium)", "Walter von Reichenau", "relentless attacker", "de-agb"),
    F("de-aga", DE, "army group", "Army Group A", "The Ardennes army group", "Gerd von Rundstedt", "guards his flanks",
      request=("Rundstedt asks to halt the panzers on the Aa canal", "24 May"), call="call-haltorder"),
    F("de-4a", DE, "army", "4th Army", "German 4th Army (Meuse at Dinant)", "Günther von Kluge", "careful about flanks", "de-aga",
      request=("Rommel asks to drive on through the night", "16 May"), voice="Rommel",
      note="Rommel's 7th Panzer (XV Panzer Corps) drove on through the night of 16-17 May to Le Cateau. Kluge himself proposed closing up the tanks on 23 May, which led to the halt order."),
    F("de-kleist", DE, "army", "Panzergruppe Kleist", "Kleist's tanks", "Ewald von Kleist", "halts to close up", "de-aga",
      request=("Guderian asks to ignore the halt and drive on", "17 May"), voice="Guderian", call="call-halt1",
      note="Panzer group of three corps, under Army Group A. Kleist halted his corps on 16-17 May; Guderian (XIX Panzer Corps) \"won't stop\", so the request is in his voice: he offered to resign on 17 May and went on as a 'reconnaissance in force'."),
    F("de-12a", DE, "army", "12th Army", "German 12th Army (behind Kleist)", "Wilhelm List", "keeps up the pace", "de-aga"),
    F("de-16a", DE, "army", "16th Army", "German 16th Army (southern hinge)", "Ernst Busch", "guards the hinge", "de-aga"),
    F("de-agc", DE, "army group", "Army Group C", "The Westwall army group", "Wilhelm von Leeb", "doubts the offensive"),
    F("de-1a", DE, "army", "1st Army", "German 1st Army (Saar)", "Erwin von Witzleben", "holds the Westwall", "de-agc"),
    F("de-okh", DE, "army", "OKH reserve", "The army's reserve", "Franz Halder", "feeds the breakthrough",
      note="Reserve corps released by the army high command (Brauchitsch, chief of staff Halder)."),
    # Allies, 10 May 1940
    F("fr-ne", AL, "army group", "North-East Front", "French high command in the field", "Alphonse Georges", "shaken by Sedan",
      note="Under Gamelin (Vincennes) until 19 May, then Weygand. Commands the three French army groups."),
    F("fr-ag1", AL, "army group", "1st Army Group", "French 1st Army Group (north)", "Gaston Billotte", "stretched too thin", "fr-ne",
      note="Billotte coordinated the British and Belgians too. He was fatally injured in a car crash on 21 May; Blanchard took over."),
    F("fr-7a", AL, "army", "7th Army", "French 7th Army", "Henri Giraud", "rushes far forward", "fr-ag1",
      note="To Breda under Plan D; Giraud left for the 9th Army on 15 May and was captured on 19 May. Re-formed on the Somme under Frère."),
    F("uk-bef", AL, "army", "British Expeditionary Force", "Gort's British army", "Lord Gort", "guards his army", "fr-ag1",
      request=("Gort asks to fall back on the coast", "25 May"), call="call-gort"),
    F("fr-1a", AL, "army", "1st Army", "French 1st Army (Gembloux)", "Georges Blanchard", "fights where placed", "fr-ag1"),
    F("fr-9a", AL, "army", "9th Army", "French 9th Army (Meuse)", "André Corap", "slow to react", "fr-ag1",
      request=("Corap asks to fall back from the Meuse", "15 May"), call="call-meuse"),
    F("fr-2a", AL, "army", "2nd Army", "French 2nd Army (Sedan)", "Charles Huntziger", "shields the Maginot", "fr-ag1",
      request=("Huntziger asks to swing back and cover Verdun", "14 May")),
    F("fr-ag2", AL, "army group", "2nd Army Group", "French 2nd Army Group (Maginot)", "André-Gaston Prételat", "trusts the forts", "fr-ne"),
    F("fr-3a", AL, "army", "3rd Army", "French 3rd Army (Metz)", "Charles Condé", "stays in the forts", "fr-ag2"),
    F("fr-4a", AL, "army", "4th Army", "French 4th Army (Saar)", "Édouard Réquin", "holds the line", "fr-ag2"),
    F("fr-gqg", AL, "army", "GQG reserve", "The French general reserve", "Maurice Gamelin", "commits too late", "fr-ne",
      request=("De Gaulle asks to attack at Montcornet at once", "17 May"), voice="de Gaulle", call="call-montcornet",
      note="Armoured and motorised reserves sent forward from 13 May."),
    F("fr-6a", AL, "army", "6th Army", "French 6th Army (the gap)", "Robert Touchon", "plugs the gap", "fr-ne",
      note="Formed from 15 May to close the breach between the 9th and 2nd Armies."),
    F("fr-10a", AL, "army", "10th Army", "French 10th Army (Somme)", "Robert Altmayer", "fights on the Somme", "fr-ne",
      note="Formed on the lower Somme at the end of May (3rd Army Group, Besson)."),
    F("fr-wey", AL, "army group", "Weygand Line armies", "The Weygand Line", "Maxime Weygand", "fights for time",
      note="3rd Army Group (Besson) and 4th Army Group (Huntziger) on the Somme and the Aisne from late May."),
    F("be-army", AL, "army", "Belgian Army", "King Leopold's army", "King Leopold III", "Belgium comes first",
      request=("Leopold asks the Allies to cover the Lys", "26 May"), voice="Leopold", note="Its surrender on 28 May was the King's decision: an event, not a card."),
    F("nl-army", AL, "army", "Dutch Field Army", "Winkelman's army", "Henri Winkelman", "holds Fortress Holland",
      note="Surrender on 14-15 May after the bombing of Rotterdam: an event."),
]
ARMY_OF = {
    "g-x": "de-18a", "g-xxvi": "de-18a", "g-9pz": "de-18a",
    "g-ix": "de-6a", "g-iv": "de-6a", "g-xi": "de-6a", "g-xvi": "de-6a", "g-xxvii": "de-6a", "g-hq-b": "de-agb",
    "g-viii": "de-4a", "g-v": "de-4a", "g-ii": "de-4a", "g-xv": "de-4a",
    "g-iii": "de-12a", "g-xviii": "de-12a", "g-vi": "de-12a",
    "g-xli": "de-kleist", "g-xix": "de-kleist", "g-xiv": "de-kleist", "g-hq-kleist": "de-kleist",
    "g-vii": "de-16a", "g-xiii": "de-16a", "g-xxiii": "de-16a",
    "g-1a": "de-1a", "g-xl": "de-okh", "g-xliv": "de-okh", "g-xxxix": "de-okh",
    "a-nl1": "nl-army", "a-nl2": "nl-army", "a-nl3": "nl-army", "a-nl4": "nl-army",
    "a-be-lg": "be-army", "a-be-nm": "be-army", "a-be1": "be-army", "a-be2": "be-army", "a-be3": "be-army", "a-be4": "be-army",
    "a-be5": "be-army", "a-be6": "be-army", "a-be7": "be-army", "a-be-cav": "be-army", "a-be-ch": "be-army",
    "a-1dlm": "fr-7a", "a-7-i": "fr-7a", "a-7-xvi": "fr-7a", "a-7-xxiii": "fr-7a",
    "a-bef1": "uk-bef", "a-bef2": "uk-bef", "a-bef3": "uk-bef", "a-bef-arm": "uk-bef",
    "a-cc": "fr-1a", "a-1-iii": "fr-1a", "a-1-iv": "fr-1a", "a-1-v": "fr-1a",
    "a-9-ii": "fr-9a", "a-9-xi": "fr-9a", "a-9-xli": "fr-9a",
    "a-2-x": "fr-2a", "a-2-xviii": "fr-2a", "a-xxi": "fr-2a", "a-3dcr": "fr-2a", "a-mag1": "fr-2a",
    "a-2-col": "fr-3a", "a-mag2": "fr-3a", "a-mag3": "fr-3a", "a-3-xxiv": "fr-3a", "a-3-xlii": "fr-3a", "a-3-vi": "fr-3a",
    "a-4-xx": "fr-4a",
    "a-1dcr": "fr-gqg", "a-2dcr": "fr-gqg", "a-4dcr": "fr-gqg",
    "a-6a": "fr-6a", "a-6a-vii": "fr-6a", "a-10a": "fr-10a", "a-wey1": "fr-wey", "a-wey2": "fr-wey",
    "a-hq-1": "fr-ag1", "a-hq-2": "fr-ag2",
}
# Notes on placements: 1re DCR went to the 9th Army (Flavion, 15 May) and 2e DCR was split up between the 9th and 6th
# Armies, both from the GQG reserve. British 1st Armoured Division landed after the cut and fought with the French 10th
# Army on the Somme. Montmedy sector: placed with the 2nd Army (check).

def CALL(id, side, who, date, turn, title, a, b, hist, history, card=None, when=None, whenText=None):
    d = {"id": id, "side": side, "who": who, "date": date, "turn": turn, "title": title,
         "options": [{"label": a, "historical": hist == "a"}, {"label": b, "historical": hist == "b"}], "history": history}
    if card: d["card"] = card
    if when: d["when"] = when
    if whenText: d["whenText"] = whenText
    return d

CALL_DECK = [
    # Germany
    CALL("call-sedan", DE, "Kleist", "13 May", 2, "Cross at Sedan today?", "Cross this afternoon with what is there",
         "Wait a day for the guns and infantry", "a",
         "Kleist ordered the crossing for 4 p.m. on 13 May, with the artillery still on the roads; the Stukas stood in for the guns.", when={"germanNear": {"places": ["Sedan"], "radius": 1, "mech": True}, "turnTo": 3}, whenText="German tanks reach the Meuse at Sedan"),
    CALL("call-stonne", DE, "Guderian", "14 May", 2, "Turn west, or guard the flank?", "Turn west with two divisions, leave 10th Panzer at Stonne",
         "Turn west with everything", "a",
         "Guderian left 10th Panzer and Grossdeutschland on the Stonne heights and drove west with 1st and 2nd Panzer.", card="stonne", when={"germanNear": {"places": ["Sedan"], "radius": 2, "mech": True}, "turnTo": 4}, whenText="German tanks are across the Meuse at Sedan"),
    CALL("call-hoepner", DE, "Halder (OKH)", "16 May", 3, "Send the northern panzers south?", "Move XVI Panzer Corps to Army Group A",
         "Keep it with Army Group B in Belgium", "a",
         "OKH shifted the weight to the breakthrough: XVI Panzer Corps went south to join the drive to the coast.", card="hoepner", when={"germanNear": {"places": ["Laon", "Sedan"], "radius": 3, "mech": True}, "unitOnMap": "g-xvi"}, whenText="The breakthrough is open and XVI Panzer is still in Belgium"),
    CALL("call-halt1", DE, "Kleist, backed by Hitler", "17 May", 3, "The first halt", "Halt on the Oise and close up",
         "Let the panzers run", "a",
         "Kleist halted Guderian on 17 May; Hitler confirmed it at Bastogne the same day. Guderian went on as a 'reconnaissance in force'.", card="halt1", when={"germanNear": {"places": ["Laon"], "radius": 4, "mech": True}, "turnFrom": 3}, whenText="German tanks are well past the Meuse, near the Oise"),
    CALL("call-wheel", DE, "Halder (OKH)", "20 May", 4, "Wheel north, or strike south?", "Wheel north to the Channel ports",
         "Turn south across the Somme", "a",
         "After Abbeville fell on 20 May the panzers turned north for Boulogne, Calais and Dunkirk.", card="wheel", when={"germanNear": {"places": ["Abbeville", "Amiens"], "radius": 2, "mech": True}}, whenText="German tanks reach the Somme or the sea"),
    CALL("call-arras", DE, "Rundstedt", "22 May", 5, "After Arras", "Pause a day to secure the flank",
         "Drive on to the ports at once", "a",
         "The British counterattack at Arras on 21 May made Rundstedt and Kleist cautious; the drive on the ports lost a day.", when={"germanNear": {"places": ["Arras"], "radius": 2, "mech": True}}, whenText="German tanks are beside Arras"),
    CALL("call-haltorder", DE, "Rundstedt", "24 May", 5, "The halt order", "Halt on the Aa canal",
         "Push on to Dunkirk", "a",
         "Rundstedt halted the panzers on 24 May and Hitler upheld him until 26 May; the Allies used the time to build the Dunkirk perimeter.", card="haltorder", when={"germanNear": {"places": ["Dunkirk", "Calais"], "radius": 4, "mech": True}, "alliedHolds": ["Dunkirk"]}, whenText="German tanks are close to Dunkirk while the Allies still hold it"),
    CALL("call-fallrot", DE, "Brauchitsch (OKH)", "5 June", 9, "Fall Rot", "Attack south across the Somme and the Aisne now",
         "Rest the panzers first", "a",
         "Fall Rot began on 5 June on the Somme and on 9 June on the Aisne, a day after the last men left Dunkirk.", card="fallrot", when={"turnFrom": 8}, whenText="The northern pocket is finished (or late May has passed)"),
    # Allies
    CALL("call-breda", AL, "Gamelin", "10 May", 1, "Where does the 7th Army go?", "North to Breda and Antwerp",
         "Keep it behind Sedan in reserve", "a",
         "Gamelin's Breda variant (12 March) sent his best reserve army to Holland; Georges had asked to keep it back.", whenText="Opening turn"),
    CALL("call-recon", AL, "Georges", "11-12 May", 1, "Believe the air reports?", "Treat the Ardennes columns as the main blow",
         "Keep watching Belgium", "b",
         "Allied pilots reported long columns in the Ardennes on 11-12 May; the high command still saw Belgium as the main front.", card="recon", when={"turnTo": 1}, whenText="First turn: columns seen in the Ardennes"),
    CALL("call-3dcr", AL, "Flavigny", "14 May", 2, "Mass the tanks, or spread them?", "Mass 3e DCR and counterattack",
         "Spread it out to block the roads", "b",
         "General Flavigny split the 3e DCR into small blocking groups south of Sedan instead of counterattacking.", when={"germanNear": {"places": ["Sedan"], "radius": 1}, "turnTo": 3}, whenText="Germans across the Meuse at Sedan"),
    CALL("call-meuse", AL, "Corap", "15 May", 2, "Hold the Meuse?", "Fall back to a stop line",
         "Hold the Meuse at all costs", "a",
         "Corap ordered the 9th Army back from the Meuse on the night of 14-15 May; the withdrawal broke up under the panzers.", when={"germanNear": {"places": ["Sedan", "Namur"], "radius": 2, "mech": True}, "turnTo": 4}, whenText="German tanks across the Meuse"),
    CALL("call-dyle", AL, "Billotte", "16 May", 3, "Hold the Dyle or fall back?", "Fall back to the Escaut",
         "Hold the Dyle", "a",
         "With the Meuse broken behind them, the armies on the Dyle were ordered back to the Escaut from 16 May.", card="dyle", when={"germanNear": {"places": ["Laon", "Namur"], "radius": 3, "mech": True}, "alliedHolds": ["Brussels"]}, whenText="The Meuse is broken behind the Allied armies on the Dyle"),
    CALL("call-dowding", AL, "Churchill's War Cabinet", "15-16 May", 3, "Send more fighters to France?", "Keep the last squadrons in Britain",
         "Send them to France", "a",
         "Dowding's letter of 16 May warned that more losses in France would leave Britain defenceless; the Cabinet held the squadrons back.", card="dowding", when={"germanNear": {"places": ["Sedan"], "radius": 3, "mech": True}, "turnFrom": 2, "turnTo": 4}, whenText="The Meuse front has broken"),
    CALL("call-montcornet", AL, "de Gaulle", "17 May", 3, "Attack now?", "Attack the flank with what has arrived",
         "Wait to assemble the whole division", "a",
         "De Gaulle attacked at Montcornet on 17 May with an incomplete 4e DCR.", card="montcornet", when={"germanNear": {"places": ["Laon"], "radius": 3, "mech": True}, "unitOnMap": "a-4dcr"}, whenText="Panzers near Laon and the 4e DCR has arrived"),
    CALL("call-weygand", AL, "Reynaud", "19 May", 4, "Replace Gamelin?", "Bring in Weygand", "Keep Gamelin", "a",
         "Reynaud replaced Gamelin with Weygand on 19 May.", card="weygand", when={"germanNear": {"places": ["Laon", "Amiens"], "radius": 3, "mech": True}, "turnFrom": 3}, whenText="The breakthrough is deep and growing"),
    CALL("call-arras-a", AL, "Gort", "21 May", 4, "Counterattack at Arras?", "Strike south of Arras",
         "Hold the canal line", "a",
         "Two British tank battalions and two infantry battalions attacked south of Arras on 21 May.", card="arras", when={"germanNear": {"places": ["Arras"], "radius": 2, "mech": True}, "alliedHolds": ["Arras"]}, whenText="German tanks pass Arras while the Allies still hold it"),
    CALL("call-calais", AL, "Churchill", "25 May", 6, "Calais", "Fight to the last", "Evacuate the garrison", "a",
         "Churchill ordered Calais held to the end; it fell on 26 May, tying down 10th Panzer.", card="calais", when={"germanNear": {"places": ["Calais"], "radius": 3, "mech": True}, "alliedHolds": ["Calais"]}, whenText="German tanks close on Calais"),
    CALL("call-gort", AL, "Gort", "25 May", 6, "Gort's choice", "Attack south (the Weygand plan)",
         "Plug the Belgian gap", "b",
         "On 25 May Gort called off the attack south on his own authority and sent two divisions to close the gap left by the Belgians.", card="gort", when={"germanNear": {"places": ["Abbeville", "Calais"], "radius": 3, "mech": True}, "alliedHolds": ["Lille"]}, whenText="The Allies in the north are cut off and still hold Lille"),
    CALL("call-paris", AL, "Weygand and the government", "11-13 June", 12, "Paris", "Declare it an open city",
         "Defend it street by street", "a",
         "The government decided on 11 June and declared Paris an open city on 12-13 June.", card="paris", when={"germanNear": {"places": ["Paris"], "radius": 4}, "turnFrom": 9, "alliedHolds": ["Paris"]}, whenText="German tanks within reach of Paris"),
]
EVENTS_NOT_CALLS = ["Dutch surrender (Winkelman, 14-15 May)", "Belgian surrender (King Leopold, 28 May)",
                    "Bombing of Rotterdam (14 May: history only, never a support chip)"]

def OP(name, job, place, army):
    assert job in ("breakthrough", "pin", "take", "hold", "fallBack"), job
    return {"name": name, "job": job, "place": place, "army": army}

PLAN_NAMES = {
    "g1": {"plainName": "Break through to the sea", "codename": "Sichelschnitt",
           "goals": [{"text": "Cross the Meuse", "place": "Sedan"}, {"text": "Reach the sea", "place": "Abbeville"},
                     {"text": "Trap them before Dunkirk", "place": "Dunkirk"}],
           "operations": [OP("Break through at Sedan", "breakthrough", "Sedan", "de-kleist"),
                          OP("Cross at Dinant", "breakthrough", "Namur", "de-4a"),
                          OP("Race to the sea", "take", "Abbeville", "de-kleist"),
                          OP("Draw them into Belgium", "pin", "Brussels", "de-6a"),
                          OP("Take Holland", "take", "Rotterdam", "de-18a"),
                          OP("Guard the southern flank", "hold", "Sedan", "de-16a")]},
    "g2": {"plainName": "Head-on through Belgium", "codename": "Fall Gelb (first version)",
           "goals": [{"text": "Break the Dyle line", "place": "Brussels"}, {"text": "Take Antwerp", "place": "Antwerp"},
                     {"text": "Knock Belgium out", "place": None}],
           "operations": [OP("Smash through Gembloux", "breakthrough", "Brussels", "de-6a"),
                          OP("Take Holland", "take", "Rotterdam", "de-18a"),  # Rotterdam fell 14 May, Antwerp 18 May
                          OP("Take Antwerp", "take", "Antwerp", "de-18a"),
                          OP("Hold the Ardennes", "hold", "Sedan", "de-12a")]},
    "g3": {"plainName": "Two thrusts: Sedan and Brussels", "codename": None,
           "goals": [{"text": "Cross the Meuse", "place": "Sedan"}, {"text": "Take Brussels", "place": "Brussels"},
                     {"text": "Meet at Lille", "place": "Lille"}],
           "operations": [OP("Break through at Sedan", "breakthrough", "Sedan", "de-kleist"),
                          OP("Break the Dyle line", "breakthrough", "Brussels", "de-6a"),
                          OP("Take Holland", "take", "Rotterdam", "de-18a"),
                          OP("Close on Lille", "take", "Lille", "de-kleist")]},
    "a1": {"plainName": "Advance to the Dyle and Breda", "codename": "Plan D, Breda variant",
           "goals": [{"text": "Hold the Dyle", "place": "Brussels"}, {"text": "Link up with the Dutch", "place": "Antwerp"},
                     {"text": "Keep Namur", "place": "Namur"}],
           "operations": [OP("Hold the Dyle", "hold", "Brussels", "uk-bef"),
                          OP("Hold the Gembloux gap", "hold", "Namur", "fr-1a"),
                          OP("Reach Breda", "take", "Antwerp", "fr-7a"),
                          OP("Hold the Meuse", "hold", "Sedan", "fr-9a"),
                          OP("Hold Sedan", "hold", "Sedan", "fr-2a")]},
    "a2": {"plainName": "Advance to the Dyle, keep a reserve", "codename": "Plan D",
           "goals": [{"text": "Hold the Dyle", "place": "Brussels"}, {"text": "Seal the hinge at Namur", "place": "Namur"},
                     {"text": "Cover Laon and Reims", "place": "Laon"}],
           "operations": [OP("Hold the Dyle", "hold", "Brussels", "uk-bef"),
                          OP("Hold the Gembloux gap", "hold", "Namur", "fr-1a"),
                          OP("Reserve behind the Meuse", "hold", "Laon", "fr-7a"),
                          OP("Hold Sedan", "hold", "Sedan", "fr-2a")]},
    "a3": {"plainName": "Hold the Escaut", "codename": "Plan E",
           "goals": [{"text": "Hold the Escaut", "place": "Lille"}, {"text": "Keep the army whole", "place": None},
                     {"text": "Hold Arras", "place": "Arras"}],
           "operations": [OP("Hold the Escaut", "hold", "Lille", "uk-bef"),
                          OP("Hold the line south of Lille", "hold", "Arras", "fr-1a"),
                          OP("Delay in Belgium", "fallBack", "Brussels", "be-army"),
                          OP("Hold Sedan", "hold", "Sedan", "fr-2a")]},
}

_fids = {f["id"] for f in FORMATIONS}
for f in FORMATIONS:
    assert f.get("parent") is None or f["parent"] in _fids, f["id"]
_place_names = {p["name"] for p in campaign["places"]}
for u in campaign["units"]:
    assert u["id"] in ARMY_OF, f"{u['id']} has no army"
    assert ARMY_OF[u["id"]] in _fids, u["id"]
    u["army"] = ARMY_OF[u["id"]]
    _f = next(f for f in FORMATIONS if f["id"] == u["army"])
    assert _f["side"] == u["side"], u["id"]
for side in (DE, AL):
    for _p in campaign["plans"][side]:
        _n = PLAN_NAMES[_p["id"]]
        assert len(_n["goals"]) == 3, _p["id"]
        for _g in _n["goals"]: assert _g["place"] is None or _g["place"] in _place_names, _g
        for _o in _n["operations"]:
            assert _o["place"] in _place_names and _o["army"] in _fids, _o
            assert next(f for f in FORMATIONS if f["id"] == _o["army"])["side"] == side, _o
        _p.update(_n)
_card_ids = {c["id"] for c in campaign["cards"]}
for _c in CALL_DECK:
    assert _c.get("card") is None or _c["card"] in _card_ids, _c["id"]
    assert 1 <= _c["turn"] <= campaign["turns"], _c["id"]
campaign["formations"] = FORMATIONS
for _f in FORMATIONS:
    _r = _f.get("request")
    if _r and _r.get("call"):
        _c = next(c for c in CALL_DECK if c["id"] == _r["call"])
        assert _c["side"] == _f["side"] and _c["date"] == _r["date"], _c["id"]
        _c["request"] = _f["id"]   # one interruption: the general's request IS this turn's call
campaign["callDeck"] = CALL_DECK
campaign["callDeckEvents"] = EVENTS_NOT_CALLS

check(campaign["units"]); check(quick["units"])
for name, data in (("france-1940", campaign), ("sedan-1940", quick)):
    with open(f"src/data/{name}.json", "w") as f:
        json.dump(data, f, indent=1)
print(len(GERMAN), "German,", len(ALLIED), "Allied units; quick battle", len(quick_units))


# ---------- Guided first battle: Sedan, 13-14 May 1940 ----------
# A tiny two-turn battle that teaches by doing, in about 5 minutes: the aim pill, one order (Pontoon bridge),
# moving, odds (alone vs together), the roll call (Next unit, Hold) and reading the enemy's turn.
# Turn 1: 1st Panzer and Grossdeutschland bridge the Meuse and take Sedan from the 55e DI (6:1, every roll wins).
# Grossdeutschland was a motorised regiment but crossed in assault boats: here it is infantry, so the lesson reads
# as tanks + infantry, with the soldier figure on the map.
# Enemy turn 1 (scripted): an air strike on Sedan, then Lafontaine's counterattack from the south is beaten off.
# Turn 2: the player's own turn, with the Stuka strike to try. Holding Sedan at the end wins.
# Three new scenario fields (the engine reads the first two; the screens lane reads "guide"):
#   bridgesBlown: map bridges that start destroyed (edge keys, as in the map file).
#   script: the computer's turns played as written instead of by the AI, and fixed die rolls.
#     ai[turn] steps, in order. A step that can't be done as written is skipped, never improvised:
#       {"do": "order", "id": <initiative>, "target": {"place"|"unit"|"hex"}, "noLoss": true}  free, no random step loss
#       {"do": "move", "unit": <id>, "to": [col, row]}           if blocked or out of reach: nearest free hex beside "near", else skip
#       {"do": "attack", "units": [ids], "target": {"place": ...}, "style": "hasty"}   target = whoever stands there; skip if nobody
#     rolls: the first attack that matches turn, side and target uses this die roll instead of the random one.
#   guide: the coach's beats, in order. Each: say (6 words or so), spot (what glows), wait (what moves on), rails
#     (only the spotted thing can be clicked). Optional: btn (a button in the bubble moves on), hint (shown when a
#     click is refused), mark (a map mark, e.g. the blown bridge), card (the briefing card), during/after (lines
#     while the enemy replay runs and when it ends). Vocabulary and screens: designs/first-battle/spec.md.
T = lambda c, r: [c, r]
TUT_UNITS = [
    {"id": "g-t-1pz", "name": "1st Panzer Division", "side": "german", "type": "armor", "quality": "veteran", "hex": T(25, 35), "steps": 3, "nation": "de"},
    {"id": "g-t-gd", "name": "Grossdeutschland Regiment", "side": "german", "type": "infantry", "quality": "veteran", "hex": T(24, 35), "steps": 3, "nation": "de"},
    {"id": "a-t-55di", "name": "55e DI", "side": "allied", "type": "infantry", "quality": "green", "hex": T(23, 35), "steps": 2, "nation": "fr"},
    # Lafontaine's group (213e RI and the FCM tanks of the 7e BCC) waits out of sight in the woods south of Bulson.
    # Motorised infantry with tanks attached, not a tank division: with round 11b's tougher tanks (defence 3 per step)
    # an armour counter here would change the coach's turn-2 odds (3:1, 4:1 after a Stuka strike).
    {"id": "a-t-laf", "name": "Lafontaine group", "side": "allied", "type": "motorized", "quality": "regular", "hex": T(23, 39), "steps": 3, "nation": "fr"},
]
TUT_PLAN = {"id": "t1", "name": "Cross at Sedan", "historical": True, "aiWeight": 1,
            "blurb": "Bridge the Meuse, take Sedan, hold it.", "gain": "", "give": "", "watch": "A French counterattack from the south.",
            "objective": {"label": "Take and hold Sedan", "hold": ["Sedan"], "atEndOfTurn": 2, "points": 2},
            "advisor": "General Heinz Guderian, XIX Panzer Corps",
            "advice": [A(1, 1, "Pontoon bridge first, then Grossdeutschland onto the heights and 1st Panzer beside Sedan. Attack together."),
                       A(2, 2, "Hold Sedan to the end of 14 May. The French tanks are weak now: a Stuka strike, then attack, if you want them.")],
            "history": "On 13 May 1940 Guderian's corps crossed the Meuse at Sedan behind a day of dive-bombing. Grossdeutschland took the Marfée heights that night."}
G = lambda id, say, spot, wait, rails=True, **kw: dict({"id": id, "say": say, "spot": spot, "wait": wait, "rails": rails}, **kw)
TUT_GUIDE = [
    # One rule for moving on: a beat that only shows something has a button (btn); a beat that asks for an action
    # names its target and waits for it. A refused click under rails shows the beat's hint line, never just a wiggle.
    # Turn 1, 13 May
    G("brief", "13 May 1940. Take Sedan.", {"ui": "briefing"}, "next", btn="Start", card={"art": "ring-place", "place": "Sedan", "sub": "Your tanks reached the Meuse. The bridge is down."}),
    G("aim", "Your aim. It stays up here.", {"ui": "aim"}, "next", btn="Next"),
    G("aim-map", "Take Sedan. Hold it to the end of 14 May.", {"place": "Sedan"}, "next", btn="Next"),
    G("blown", "Sedan's bridge is down. Orders fix that: tap Pontoon bridge.", {"ui": "order", "id": "pontoon"}, "arm:pontoon", mark={"bridge": "23,35|24,35"}, hint="Tap the Pontoon bridge tile."),
    G("bridge", "Now tap your tanks to bridge the river.", {"unit": "g-t-1pz"}, "order:pontoon", hint="Tap 1st Panzer."),
    G("to-move", "Bridge built. Next: Move.", {"ui": "next"}, "phase:move"),
    G("gd", "Infantry first. Tap Grossdeutschland.", {"unit": "g-t-gd"}, "select:g-t-gd", hint="Tap Grossdeutschland."),
    G("gd-go", "Onto the heights beside Sedan. Tap the ring.", {"hex": T(24, 36)}, "move:g-t-gd", hint="Tap the ringed hex."),
    G("rollcall", "Who's left? Press Next unit.", {"ui": "nextUnit"}, "select:g-t-1pz"),
    G("pz-go", "Tanks next to Sedan, over your bridge.", {"hex": T(24, 35)}, "move:g-t-1pz", hint="Tap the ringed hex."),
    G("to-attack", "Everyone's moved. Next: Attack.", {"ui": "next"}, "phase:combat"),
    G("odds", "Tap the French to see your odds.", {"unit": "a-t-55di"}, "plan:a-t-55di", hint="Tap the French unit in Sedan."),
    G("alone", "Untick the infantry. Watch the odds.", {"ui": "attacker", "unit": "g-t-gd"}, "untick:g-t-gd"),
    G("together", "3:2. Risky: only three rolls in six take Sedan. Tick them back.", {"ui": "attacker", "unit": "g-t-gd"}, "tick:g-t-gd"),
    G("attack", "6:1. Sure win: every roll takes the hex. Attack!", {"ui": "attack"}, "attack"),
    G("advance", "They broke. Move your tanks in.", {"ui": "advance", "unit": "g-t-1pz"}, "advance:g-t-1pz"),
    G("to-exploit", "Next: Exploit, a bonus move.", {"ui": "next"}, "phase:exploit"),
    G("hold", "Keep your tanks in Sedan. Tap Hold.", {"ui": "hold", "unit": "g-t-1pz"}, "hold:g-t-1pz"),
    G("end", "All done. End your turn.", {"ui": "next"}, "turn:2"),
    # Turn 2, 14 May: read the enemy's turn, then play it your way
    G("since", "Their turn. Watch what they did.", {"ui": "replay"}, "replay:done", during="Watch the map.", after="Back to your turn."),
    G("since-read", "Green helped you. Red hurt you.", {"ui": "since"}, "since:ok", btn="Got it"),
    G("aim-ok", "Still on track. Hold Sedan today.", {"ui": "aim"}, "next", btn="Next"),
    # Round 11 newcomer: in the quick battle, turn 2 tanks could not cross elsewhere and nothing had said why.
    G("bridges", "Each crossing needs its own bridge. To cross anywhere else, build another.", {"ui": "order", "id": "pontoon"}, "next", btn="Got it"),
    G("free", "Your call. Hold: a sure win. Stuka, then attack: a bigger win.", {"ui": "none"}, "phase:exploit", rails=False),
    G("free-exploit", "Bonus move: tanks can push on. Sedan stays yours.", {"ui": "none"}, "gameover", rails=False),
]
first_battle = {
    "_readme": "Guided first battle: Sedan, 13-14 May 1940. Generated by tools/build_scenarios.py.",
    "id": "first-battle-1940", "name": "Guided battle: Sedan", "mapId": "france-1940", "guided": True,
    "description": "13 May 1940. After a day of dive-bombing, the panzers bridge the Meuse at Sedan. Take the town and hold it.",
    "turns": 2, "dates": ["13 May", "14 May"], "firstSide": "german", "supplyRange": 24, "focus": [4.98, 49.68],
    "sides": {
        "german": {"name": "Germany", "supplyEdge": "east", "color": "#5b6b5a", "goal": "Take Sedan and hold it to the end of 14 May."},
        "allied": {"name": "Allies", "supplyEdge": ["south", "west"], "color": "#16306b", "goal": "Hold Sedan."},
    },
    "commandPoints": {"german": 2, "allied": 0},
    "places": [{"name": "Sedan", "vp": 1, "owner": "allied"}],
    "units": TUT_UNITS,
    "plans": {"german": [TUT_PLAN], "allied": []},
    "cards": [],
    # Only the two orders the lesson uses.
    "disabledInitiatives": ["schwerpunkt", "blitz", "paras", "luftwaffe-cover", "digin", "rail", "counter", "blow", "raf-cover", "evacuate"],
    "bridgesBlown": ["23,34|23,35", "24,34|23,35", "23,35|24,35"],
    "script": {
        "ai": {
            "1": [
                {"do": "order", "id": "raf", "target": {"place": "Sedan"}, "noLoss": True},
                {"do": "move", "unit": "a-t-laf", "to": T(23, 36), "near": "Sedan"},
                {"do": "attack", "units": ["a-t-laf"], "target": {"place": "Sedan"}, "style": "hasty"},
            ],
            # Last half-turn: the beaten French pull back to the woods, so the battle ends quietly.
            "2": [{"do": "move", "unit": "a-t-laf", "to": T(23, 39)}],
        },
        "rolls": [
            # 6:1 already wins on every face; the 6 makes it the same story every time (55e DI broken, Sedan empty).
            {"turn": 1, "side": "german", "target": "a-t-55di", "roll": 6},
            # The counterattack fails on 1-4 at these odds; the 2 makes it fail every time.
            {"turn": 1, "side": "allied", "target": {"place": "Sedan"}, "roll": 2},
        ],
    },
    "guide": TUT_GUIDE,
    "scoring": {"germanPointsPerAlliedStep": 1, "germanVictoryAt": 5, "germanDecisiveAt": 8, "alliedVictoryAt": 2, "alliedDecisiveAt": 0},
}
_seen = set()
for u in TUT_UNITS:
    c, r = u["hex"]
    assert MAP["terrain"][r][c] != "S", f"{u['id']} is at sea"
    assert (c, r) not in _seen, f"{u['id']} shares a hex"
    _seen.add((c, r))
with open("src/data/first-battle-1940.json", "w") as f:
    json.dump(first_battle, f, indent=1)
print("guided battle", len(TUT_UNITS), "units")

# ---------- second guided battle: the Allies at Gembloux, 14-15 May 1940 (history lane) ----------
# The Allied lesson teaches the three Allied tools the first battle doesn't: Blow bridges, a hidden reserve and
# Counterattack. It is the French 1st Army's one clean win of the campaign: the Dyle line held at Leuven (Montgomery's
# 3rd Division) and the open Gembloux gap held against Hoepner's panzers, with Prioux's Cavalry Corps tanks held back
# as Blanchard's reserve. Then came the order to fall back, because the front had broken at Sedan.
# Sources: Wikipedia "Battle of Gembloux (1940)" (Jeffery Gunsburg's studies); Ellis, The War in France and Flanders
# 1939-1940 (HMSO), ch. 3, for Leuven.
# Turn 1, 14 May (Allies first): blow the Dyle bridges at Leuven; see the reserve (already set: the Cavalry Corps fell
#   back behind the line on 13-14 May after Hannut). German turn (scripted): a Stuka strike on Gembloux; XI Corps
#   reaches Leuven and attacks over the blown bridge (beaten off); 4th Panzer attacks Gembloux, the reserve joins
#   (beaten off).
# Turn 2, 15 May: counterattack the worn panzers (Counterattack order, then tanks and Moroccans together); the German
#   turn pulls 4th Panzer back. Holding Gembloux wins; also driving 4th Panzer back is decisive.
# Played with known results (no dice), so the coach's lines hold on every play. The engine reads two new fields:
#   "combat": "known" (the game's combat setting for this battle) and a unit's "reserve": true (set before the battle
#   starts, so it is ready on the first German turn). Spot/wait words used beyond the first battle's:
#   {ui: "reserve", unit} (the unit's reserve ring or badge) and the order ids "blow" and "counter".
L = lambda c, r: [c, r]
GEM_UNITS = [
    {"id": "a-l-3div", "name": "British 3rd Division (Montgomery)", "side": "allied", "type": "infantry", "quality": "regular", "hex": L(20, 19), "steps": 3, "nation": "uk"},
    {"id": "a-l-dm", "name": "Moroccan Division", "side": "allied", "type": "infantry", "quality": "regular", "hex": L(22, 24), "steps": 3, "nation": "fr"},
    {"id": "a-l-3dlm", "name": "3e DLM (Cavalry Corps)", "side": "allied", "type": "armor", "quality": "regular", "hex": L(22, 23), "steps": 2, "nation": "fr",
     "traits": ["thickArmour", "radio"], "reserve": True},
    {"id": "a-l-hq", "name": "1st Army HQ (Blanchard)", "side": "allied", "type": "hq", "quality": "regular", "hex": L(19, 24), "steps": 1, "nation": "fr"},
    {"id": "g-l-xi", "name": "XI Corps (infantry)", "side": "german", "type": "infantry", "quality": "regular", "hex": L(23, 19), "steps": 3, "nation": "de"},
    {"id": "g-l-4pz", "name": "4th Panzer Division", "side": "german", "type": "armor", "quality": "veteran", "hex": L(25, 23), "steps": 3, "nation": "de"},
]
GEM_PLAN = {"id": "l1", "name": "Hold the Dyle line", "historical": True, "aiWeight": 1,
            "blurb": "Blow the Dyle bridges, hold the Gembloux gap, hit back.", "gain": "", "give": "", "watch": "Panzers in the open gap at Gembloux.",
            "objective": {"label": "Hold Gembloux", "hold": ["Gembloux"], "atEndOfTurn": 2, "points": 2},
            "advisor": "General Georges Blanchard, French 1st Army",
            "advice": [A(1, 1, "Blow bridges at Leuven with the British 3rd Division. Keep the 3e DLM in reserve behind Gembloux."),
                       A(2, 2, "Counterattack on 4th Panzer's hex, then attack it with the 3e DLM and the Moroccans together.")],
            "history": "On 14 and 15 May 1940 the French 1st Army held the Gembloux gap against Hoepner's 3rd and 4th Panzer, and the British held Leuven. That night the order came to fall back: the front had broken at Sedan."}
GEM_GUIDE = [
    # Turn 1, 14 May
    G("brief", "14 May 1940. Hold the Dyle line.", {"ui": "briefing"}, "next", btn="Start", card={"art": "ring-place", "place": "Gembloux", "sub": "The panzers are coming from Hannut. You stand on the Dyle and at Gembloux."}),
    G("aim", "Your aim. It stays up here.", {"ui": "aim"}, "next", btn="Next"),
    G("aim-map", "Hold Gembloux to the end of 15 May.", {"place": "Gembloux"}, "next", btn="Next"),
    G("dyle", "The river Dyle guards your left at Leuven. Its bridge still stands.", {"hex": L(21, 19)}, "next", btn="Next"),
    G("blow", "Blow it before the Germans arrive. Tap Blow bridges.", {"ui": "order", "id": "blow"}, "arm:blow", hint="Tap the Blow bridges tile."),
    G("blow-unit", "Now tap the British 3rd Division beside the bridge.", {"unit": "a-l-3div"}, "order:blow", hint="Tap the British 3rd Division."),
    G("blown", "Bridge down. Tanks can't cross here, and infantry attacks get harder.", {"hex": L(21, 19)}, "next", btn="Next", mark={"bridge": "20,19|21,19"}),
    G("gap", "No river at Gembloux. That's the gap the panzers will try.", {"place": "Gembloux"}, "next", btn="Next"),
    G("reserve", "Your tanks beside Gembloux are a hidden reserve.", {"ui": "reserve", "unit": "a-l-3dlm"}, "next", btn="Next"),
    G("reserve-how", "The Germans see tanks, not a reserve. If Gembloux is attacked, they join in.", {"ui": "reserve", "unit": "a-l-3dlm"}, "next", btn="Got it"),
    G("end", "Ready. End your turn.", {"ui": "next"}, "turn:2"),
    # Turn 2, 15 May
    G("since", "Their turn. Watch what they did.", {"ui": "replay"}, "replay:done", during="Watch the map.", after="Back to your turn."),
    G("since-read", "Green helped you. Red hurt you.", {"ui": "since"}, "since:ok", btn="Got it"),
    G("reserve-used", "Your reserve broke up the attack. Now it's free to move and fight.", {"unit": "a-l-3dlm"}, "next", btn="Next"),
    G("counter", "Hit back. Tap Counterattack: attacks around one hex get better.", {"ui": "order", "id": "counter"}, "arm:counter", hint="Tap the Counterattack tile."),
    G("counter-hex", "Tap the panzers' hex.", {"unit": "g-l-4pz"}, "order:counter", hint="Tap 4th Panzer."),
    G("to-attack", "Next: Attack. No need to move.", {"ui": "next"}, "phase:combat"),
    G("odds", "Tap 4th Panzer to see the result.", {"unit": "g-l-4pz"}, "plan:g-l-4pz", hint="Tap 4th Panzer."),
    G("together", "Tanks and Moroccans together: 3:2, pushed back. Attack!", {"ui": "attack"}, "attack"),
    G("free", "Your call now. Gembloux is safe either way.", {"ui": "none"}, "gameover", rails=False),
]
gembloux = {
    "_readme": "Guided Allied battle: Gembloux and the Dyle, 14-15 May 1940. Generated by tools/build_scenarios.py.",
    "id": "guided-gembloux-1940", "name": "Guided battle: Gembloux", "mapId": "france-1940", "guided": True, "combat": "known",
    "description": "14 May 1940. Hoepner's panzers come on from Hannut. Hold the river Dyle at Leuven and the open gap at Gembloux.",
    "turns": 2, "dates": ["14 May", "15 May"], "firstSide": "allied", "supplyRange": 24, "focus": [4.75, 50.68],
    "sides": {
        "german": {"name": "Germany", "supplyEdge": "east", "color": "#5b6b5a", "goal": "Take Gembloux."},
        "allied": {"name": "Allies", "supplyEdge": ["south", "west"], "color": "#16306b", "goal": "Hold Gembloux to the end of 15 May."},
    },
    "commandPoints": {"german": 0, "allied": 2},
    "places": [{"name": "Gembloux", "vp": 1, "owner": "allied"}],
    "units": GEM_UNITS,
    "plans": {"german": [], "allied": [GEM_PLAN]},
    "cards": [],
    # Only the two orders the lesson uses.
    "disabledInitiatives": ["raf", "digin", "rail", "raf-cover", "evacuate", "schwerpunkt", "blitz", "paras", "pontoon", "luftwaffe-cover", "recon"],
    "script": {
        "ai": {
            "1": [
                {"do": "order", "id": "stuka", "target": {"place": "Gembloux"}, "noLoss": True},
                {"do": "move", "unit": "g-l-xi", "to": L(21, 19), "near": "Leuven"},
                {"do": "move", "unit": "g-l-4pz", "to": L(23, 24), "near": "Gembloux"},
                {"do": "attack", "units": ["g-l-xi"], "target": {"unit": "a-l-3div"}, "style": "hasty"},
                {"do": "attack", "units": ["g-l-4pz"], "target": {"place": "Gembloux"}, "style": "hasty"},
            ],
            # Last half-turn: Hoepner calls off the attack and 4th Panzer pulls back east.
            "2": [{"do": "move", "unit": "g-l-4pz", "to": L(25, 23)}],
        },
    },
    "guide": GEM_GUIDE,
    "scoring": {"germanPointsPerAlliedStep": 1, "germanVictoryAt": 4, "germanDecisiveAt": 6, "alliedVictoryAt": -2, "alliedDecisiveAt": -4},
}
_seen = set()
for u in GEM_UNITS:
    c, r = u["hex"]
    assert MAP["terrain"][r][c] != "S", f"{u['id']} is at sea"
    assert (c, r) not in _seen, f"{u['id']} shares a hex"
    _seen.add((c, r))
with open("src/data/guided-gembloux-1940.json", "w") as f:
    json.dump(gembloux, f, indent=1)
print("guided Allied battle", len(GEM_UNITS), "units")


# ---------- Further reading: the bibliography page (path to 10, Stage 3) ----------
# Text for a "Further reading" page (screens lane). Each note says, in plain words, what the game took from the book.
# Only books and articles the history lane actually leans on; none is a source for the game's rules or numbers balance.
def B(author, title, publisher, year, note, topic):
    return {"author": author, "title": title, "publisher": publisher, "year": year, "note": note, "topic": topic}

BIBLIOGRAPHY = {
    "id": "bibliography-1940",
    "title": "Further reading",
    "intro": "The Battle of France is one of the most written-about campaigns of the war. These are the books this game leans on for its dates, units, places and events. Where historians disagree, the game follows the most recent research.",
    "topics": [
        {"id": "campaign", "name": "The whole campaign"},
        {"id": "sedan", "name": "The Meuse and Sedan"},
        {"id": "north", "name": "Belgium, the Netherlands and the Dyle"},
        {"id": "dunkirk", "name": "The Channel and Dunkirk"},
        {"id": "command", "name": "Commanders in their own words, and the high commands"},
    ],
    "entries": [
        B("Karl-Heinz Frieser", "The Blitzkrieg Legend: The 1940 Campaign in the West", "Naval Institute Press", 2005,
          "The modern standard account, from the German archives. The game's panzer timetable, the Sedan crossing and the halt order follow it. German edition: Blitzkrieg-Legende (1995).", "campaign"),
        B("Julian Jackson", "The Fall of France: The Nazi Invasion of 1940", "Oxford University Press", 2003,
          "A short, clear history of why France fell, from the battlefield to Paris and the armistice. The Paris open city card follows it.", "campaign"),
        B("Ernest R. May", "Strange Victory: Hitler's Conquest of France", "Hill and Wang", 2000,
          "How the Allies, who had more tanks and guns, were outguessed. Plan D, the Breda variant and the Allied intelligence picture follow it.", "campaign"),
        B("Alistair Horne", "To Lose a Battle: France 1940", "Macmillan", 1969,
          "The classic narrative, still the most readable. Good on Sedan, Monthermé and the mood in Paris.", "campaign"),
        B("Robert A. Doughty", "The Breaking Point: Sedan and the Fall of France, 1940", "Archon Books", 1990,
          "The battle at Sedan hour by hour: the 55e DI, X Corps, and Lafontaine's counterattack toward Bulson on 14 May. The quick battle and the first lesson are built on it.", "sedan"),
        B("Jeffery A. Gunsburg", "The Battle of Gembloux, 14-15 May 1940: The 'Blitzkrieg' Checked", "The Journal of Military History, vol. 64, no. 1", 2000,
          "How the French 1st Army and the Moroccan Division stopped the panzers on the Dyle line. The Allied lesson at Gembloux is built on it.", "north"),
        B("Jeffery A. Gunsburg", "Divided and Conquered: The French High Command and the Defeat of the West, 1940", "Greenwood Press", 1979,
          "The French side of the campaign in Belgium, and why the Allied armies could not work together.", "command"),
        B("L. de Jong", "Het Koninkrijk der Nederlanden in de Tweede Wereldoorlog, deel 3: Mei '40", "Staatsuitgeverij", 1970,
          "The Dutch official history of the five days in May: the paratroopers, the Moerdijk bridges, Rotterdam and the surrender. In Dutch.", "north"),
        B("Brian Bond", "France and Belgium, 1939-1940", "Davis-Poynter", 1975,
          "The Allied coalition, the Belgian army and King Leopold's surrender on 28 May.", "north"),
        B("L. F. Ellis", "The War in France and Flanders, 1939-1940", "HMSO", 1953,
          "The British official history. The BEF's corps and divisions, Arras, Calais and Dunkirk follow it.", "dunkirk"),
        B("Walter Lord", "The Miracle of Dunkirk", "Viking", 1982,
          "The evacuation from 26 May to 4 June, and the 338,226 men brought home.", "dunkirk"),
        B("Hugh Sebag-Montefiore", "Dunkirk: Fight to the Last Man", "Viking", 2006,
          "The fighting that kept the corridor to Dunkirk open, including Arras and the defence of Calais.", "dunkirk"),
        B("Heinz Guderian", "Panzer Leader", "Michael Joseph", 1952,
          "Guderian's own story of the drive from Sedan to the sea. Vivid, but written to make him look good; read it beside Frieser.", "command"),
        B("B. H. Liddell Hart (ed.)", "The Rommel Papers", "Collins", 1953,
          "Rommel's account of the 7th Panzer Division at Dinant, Arras and the Channel coast.", "command"),
        B("Martin S. Alexander", "The Republic in Danger: General Maurice Gamelin and the Politics of French Defence, 1933-1940", "Cambridge University Press", 1992,
          "Gamelin, the French high command, and the plans they made before the battle.", "command"),
        B("Peter D. Cornwell", "The Battle of France Then and Now", "After the Battle", 2007,
          "The air war day by day, with every loss listed. The game's air strikes, Dowding's fighters and Rotterdam card lean on it.", "campaign"),
    ],
}
with open("src/data/bibliography-1940.json", "w") as f:
    json.dump(BIBLIOGRAPHY, f, indent=1)
print("bibliography", len(BIBLIOGRAPHY["entries"]), "entries")


# ---------- Dunkirk, 24 May-4 June 1940: the next battle (history lane draft) ----------
# Brief (Claude Doc): https://claude.ai/artifact/CA1JJQ5YMiik2u49LnHsxJ . Research and history data only; NOT in the
# battle picker. The engine owns what the draft leaves as placeholders: VP, scoring, command points, card and what-if
# effects (each option's "proposal" says in words what it should do), the lift per turn, and the fields marked "new"
# below (surrender "turn", unit "leavesTurn"). Six turns of two days; a step is about 5,000 men.
# Positions from Ellis, The War in France and Flanders, ch. IX (24-25 May); places from the map's lon/lat.
DK_ROWS = [
 # BEF
 ("a-dk-1div", "1st Division (Alexander)", "allied", "infantry", 3.20, 50.68, 3, "veteran"),
 ("a-dk-42div", "42nd (East Lancashire) Division", "allied", "infantry", 3.24, 50.60, 3, "regular"),
 ("a-dk-3div", "3rd Division (Montgomery)", "allied", "infantry", 3.10, 50.76, 3, "veteran"),
 ("a-dk-4div", "4th Division", "allied", "infantry", 3.18, 50.80, 3, "regular"),
 ("a-dk-5div", "5th Division (Franklyn)", "allied", "infantry", 3.00, 50.55, 3, "veteran"),
 ("a-dk-50div", "50th (Northumbrian) Division", "allied", "motorized", 2.90, 50.58, 2, "regular"),
 ("a-dk-2div", "2nd Division", "allied", "infantry", 2.70, 50.58, 3, "regular"),
 ("a-dk-44div", "44th (Home Counties) Division", "allied", "infantry", 2.62, 50.68, 3, "regular"),
 ("a-dk-48div", "48th (South Midland) Division", "allied", "infantry", 2.48, 50.80, 3, "regular"),
 ("a-dk-46div", "46th Division", "allied", "infantry", 2.95, 50.48, 2, "green"),
 ("a-dk-30bde", "30th Brigade (Nicholson), Calais", "allied", "infantry", 1.86, 50.95, 1, "veteran"),
 ("a-dk-gort", "BEF GHQ (Gort)", "allied", "hq", 2.96, 50.66, None, "regular"),
 # French
 ("a-dk-iv", "French IV Corps (Moroccan Division, 15e DIM)", "allied", "infantry", 3.063, 50.629, 3, "veteran"),
 ("a-dk-v", "French V Corps (2e DINA, 5e DINA)", "allied", "infantry", 3.12, 50.55, 3, "regular"),
 ("a-dk-iii", "French III Corps (12e DIM)", "allied", "motorized", 3.25, 50.45, 2, "regular"),
 ("a-dk-cc", "Cavalry Corps (2e and 3e DLM)", "allied", "armor", 2.82, 50.52, 2, "veteran"),
 ("a-dk-68di", "68e DI (Fagalde's XVI Corps)", "allied", "infantry", 2.128, 50.986, 2, "regular"),
 ("a-dk-sff", "Flanders Fortified Sector (Bergues)", "allied", "fortress", 2.43, 50.97, 2, "regular"),
 ("a-dk-abrial", "Admiral Nord (Abrial), Dunkirk", "allied", "hq", 2.38, 51.03, None, "regular"),
 # Belgian
 ("a-dk-be1", "Belgian army: the Lys at Courtrai", "allied", "infantry", 3.30, 50.86, 2, "regular"),
 ("a-dk-be2", "Belgian army: the Lys at Deinze", "allied", "infantry", 3.52, 50.98, 2, "regular"),
 ("a-dk-be3", "Belgian army: reserves at Roulers", "allied", "infantry", 3.12, 50.95, 2, "green"),
 # German, Army Group A
 ("g-dk-1pz", "1st Panzer Division", "german", "armor", 2.13, 50.90, 3, "veteran"),
 ("g-dk-10pz", "10th Panzer Division", "german", "armor", 1.98, 50.88, 2, "veteran"),
 ("g-dk-lssah", "Leibstandarte SS Adolf Hitler (regiment)", "german", "motorized", 2.21, 50.83, 1, "regular"),
 ("g-dk-6pz", "6th Panzer Division", "german", "armor", 2.252, 50.750, 3, "veteran"),
 ("g-dk-8pz", "8th Panzer Division", "german", "armor", 2.40, 50.60, 3, "regular"),
 ("g-dk-ssv", "SS-Verfügungsdivision", "german", "motorized", 2.52, 50.56, 2, "regular"),
 ("g-dk-tk", "SS-Totenkopf Division", "german", "motorized", 2.62, 50.46, 2, "green"),
 ("g-dk-3pz", "3rd Panzer Division", "german", "armor", 2.76, 50.47, 3, "veteran"),
 ("g-dk-4pz", "4th Panzer Division", "german", "armor", 2.85, 50.40, 3, "veteran"),
 ("g-dk-7pz", "7th Panzer Division (Rommel)", "german", "armor", 2.98, 50.40, 3, "veteran"),
 ("g-dk-5pz", "5th Panzer Division", "german", "armor", 3.12, 50.40, 3, "veteran"),
 ("g-dk-kleist", "Panzergruppe Kleist HQ", "german", "hq", 2.05, 50.55, None, "regular"),
 # German, Army Group B
 ("g-dk-iv", "IV Corps (18th, 31st, 61st Infantry)", "german", "infantry", 3.32, 50.74, 3, "regular"),
 ("g-dk-xi", "XI Corps", "german", "infantry", 3.45, 50.83, 3, "regular"),
 ("g-dk-xxvii", "XXVII Corps (Wäger)", "german", "infantry", 3.40, 50.58, 3, "regular"),
 ("g-dk-ix", "IX Corps", "german", "infantry", 3.65, 50.95, 3, "regular"),
 ("g-dk-xxvi", "XXVI Corps (256th Infantry)", "german", "infantry", 3.65, 51.12, 3, "regular"),
 ("g-dk-6a", "Sixth Army HQ (Reichenau)", "german", "hq", 3.70, 50.80, None, "regular"),
]
DK_UNITS = []
for _id, _name, _side, _type, _lon, _lat, _steps, _q in DK_ROWS:
    _u = U(_id, _name, _side, _type, (_lon, _lat), _q, steps=_steps)
    if _id in ("a-dk-1div", "a-dk-42div", "a-dk-3div", "a-dk-4div", "a-dk-5div", "a-dk-50div", "a-dk-2div", "a-dk-44div",
               "a-dk-48div", "a-dk-46div", "a-dk-30bde", "a-dk-gort"):
        _u["nation"] = "uk"
    if _id.startswith("a-dk-be"):
        _u["nation"] = "be"
    DK_UNITS.append(_u)
DK_UNITS += [
    U("g-dk-xiv", "XIV Corps (20th Motorised Division)", "german", "motorized", (2.20, 50.62), steps=2, turn=3),
    U("g-dk-x", "X Corps", "german", "infantry", (3.55, 51.10), steps=3, turn=4),
]
for _u in DK_UNITS:
    if _u["id"] == "a-dk-gort": _u["leavesTurn"] = 4   # new field: Gort is ordered home on 31 May; Alexander takes over
DK_PLACES = [  # owner on 24 May; vp 0 = engine to set
    {"name": "Dunkirk", "vp": 0, "owner": "allied"},
    {"name": "La Panne", "hex": H(2.592, 51.098), "vp": 0, "owner": "allied"},
    {"name": "Nieuport", "hex": H(2.751, 51.130), "vp": 0, "owner": "allied"},
    {"name": "Furnes", "hex": H(2.662, 51.072), "vp": 0, "owner": "allied"},
    {"name": "Bergues", "hex": H(2.433, 50.968), "vp": 0, "owner": "allied"},
    {"name": "Gravelines", "hex": H(2.128, 50.986), "vp": 0, "owner": "allied"},
    {"name": "Calais", "vp": 0, "owner": "allied"},
    {"name": "St Omer", "hex": H(2.252, 50.750), "vp": 0, "owner": "german"},
    {"name": "Wormhoudt", "hex": H(2.468, 50.882), "vp": 0, "owner": "allied"},
    {"name": "Cassel", "hex": H(2.486, 50.800), "vp": 0, "owner": "allied"},
    {"name": "Hazebrouck", "hex": H(2.538, 50.723), "vp": 0, "owner": "allied"},
    {"name": "Bethune", "hex": H(2.640, 50.530), "vp": 0, "owner": "allied"},
    {"name": "Lille", "vp": 0, "owner": "allied"},
    {"name": "Ypres", "hex": H(2.885, 50.851), "vp": 0, "owner": "allied"},
    {"name": "Poperinge", "hex": H(2.726, 50.855), "vp": 0, "owner": "allied"},
    {"name": "Dixmude", "hex": H(2.865, 51.033), "vp": 0, "owner": "allied"},
]
def DKO(label, blurb, proposal, historical=False):
    o = O(label, blurb, [], historical)
    o["proposal"] = proposal   # in words, for the engine to turn into effects
    return o
DK_CARDS = [
    C("dk-halt", DE, "The halt order", "24 May", [1, 1],
      "Rundstedt wants to rest the armour before the drive south. Göring promises the Luftwaffe can finish the pocket alone.",
      DKO("Halt on the canals", "Panzers rest on the canal line this turn. The Luftwaffe gets an extra strike.",
          "Panzer divisions cannot attack on T1; one extra German air strike on T1.", True),
      DKO("Push on", "The panzers attack now, but every panzer step lost counts against the battle for France that follows.",
          "No halt; panzer steps lost score double for the Allies."),
      "On 23 May Kluge and Rundstedt paused the armour to close up; on 24 May Rundstedt halted it on the canal line and Hitler upheld him. He lifted the halt at 15:30 on 26 May."),
    C("dk-gort", AL, "Gort's hunch", "25 May", [1, 1],
      "The Belgians are giving way on the Lys and a gap is opening north of Ypres. The 5th and 50th Divisions are ready to attack south.",
      DKO("Plug the gap", "The 5th and 50th Divisions move to the Ypres-Comines canal at once.",
          "a-dk-5div and a-dk-50div get a free move toward Ypres; no attack south.", True),
      DKO("Attack south", "The two divisions attack toward Arras with a bonus. The gap by Ypres stays open.",
          "Attack bonus for a-dk-5div and a-dk-50div this turn; German units near Ypres get a free move."),
      "At 6 p.m. on 25 May Gort cancelled the attack south without waiting for the French and sent both divisions north. Without them, he wrote, his last hope of reaching the coast would be gone."),
    C("dk-mole", AL, "The East Mole", "27 May", [2, 2],
      "The harbour is wrecked and burning, but Captain Tennant sees that destroyers could berth along the East Mole.",
      DKO("Berth at the mole", "Twice the lift from Dunkirk harbour, but a German air strike on Dunkirk sinks ships.",
          "Harbour lift doubles from T2; each German air strike on Dunkirk cuts next turn's lift.", True),
      DKO("Beaches only", "No ships lost at the mole, but a smaller lift.", "Harbour lift unchanged; no lift losses from air strikes on Dunkirk."),
      "Tennant began berthing ships at the East Mole on 27 May. In the end 239,555 of the 338,226 men left from the harbour."),
    C("dk-lille", AL, "Lille stands", "28 May", [3, 3],
      "Two French corps are almost surrounded at Lille. General Prioux can stand there or try to break out to the Lys.",
      DKO("Stand at Lille", "The French corps at Lille stay put, and the German units around Lille cannot leave for two turns.",
          "a-dk-iv and a-dk-v cannot move; German units within 1 hex of Lille are frozen for 2 turns.", True),
      DKO("Break out", "The French corps may move toward the coast. The Germans around Lille are free.",
          "No freeze; a-dk-iv and a-dk-v get a free move toward Dunkirk."),
      "Molinié's five divisions held Lille until midnight on 31 May and kept about seven German divisions away from Dunkirk. The Germans let the garrison march out with the honours of war."),
    C("dk-panzers", DE, "Release the panzers", "29 May", [3, 4],
      "The ground around Dunkirk is flooded and the attack on the rest of France is due in a week. The panzers are worn.",
      DKO("Send them south", "Panzer divisions leave the map. Each step that leaves scores for the battle that follows.",
          "Panzer divisions leave at the end of the turn; each step leaving scores for Germany.", True),
      DKO("Keep them in", "The panzers fight on here and score nothing for the next battle.", "No change."),
      "The panzers began leaving from 29 May. The Eighteenth Army's infantry took over the attack at 2 a.m. on 31 May."),
    C("dk-arm", AL, "Arm in arm", "31 May", [4, 4],
      "The French ask why British ships are taking mostly British troops. Churchill is in Paris for the Supreme War Council.",
      DKO("Equal shares", "French units may embark on the same terms as British units.", "No embark priority.", True),
      DKO("British first", "British units embark first. French units can only use the lift that is left.", "British units embark before French units each turn."),
      "On 31 May Churchill told the Supreme War Council that the French would leave with the British, arm in arm. About 140,000 French and other Allied troops were taken off."),
    C("dk-kuchler", DE, "Küchler's assault", "1 June", [5, 5],
      "Küchler has taken over the attack on Dunkirk and plans an all-out assault for 11:00 on 1 June.",
      DKO("All-out attack", "Every German attack this turn gets a bonus, but German losses are doubled.",
          "Attack bonus for all German attacks on T5; German step losses doubled on T5.", True),
      DKO("Steady pressure", "No bonus and normal losses.", "No change."),
      "Küchler planned an all-out attack for 11:00 on 1 June. The perimeter held that day, but the British pulled back to the frontier line that night."),
    C("dk-night", AL, "Night sailings only", "2 June", [5, 5],
      "Four destroyers were sunk off Dunkirk on 1 June. Admiral Ramsay must decide whether to sail by day.",
      DKO("Night only", "Half the lift, but German air strikes sink no ships.", "Lift halved on T5-T6; air strikes do not cut lift.", True),
      DKO("Sail by day", "Full lift, but every German air strike on Dunkirk sinks ships.", "Full lift; each German air strike on Dunkirk cuts next turn's lift."),
      "After the losses of 1 June, Ramsay stopped daylight sailings on 2 June. The last British troops left by about 3 a.m. on 3 June."),
]
DK_WHATIFS = [
    {"id": "dk-no-halt", "name": "No halt order", "side": DE, "effects": [],
     "text": "On 24 May Hitler halted the panzers on the canals for two days. Here they attack at once: the halt order card does not appear."},
    {"id": "dk-calais-out", "name": "Calais evacuated", "side": AL, "effects": [],
     "text": "Calais held out until 26 May, tying down the 10th Panzer Division. Here the 30th Brigade is taken off on 24 May and Calais falls at once."},
    {"id": "dk-belgians-hold", "name": "The Belgians hold on", "side": AL, "effects": [],
     "text": "Belgium surrendered on 28 May. Here King Leopold fights on until 30 May: the Belgian counters stay through turn 3."},
    {"id": "dk-clear-skies", "name": "Clear skies", "side": DE, "effects": [],
     "text": "Low cloud on 28 and 30 May kept many German bombers away. Here the skies stay clear: no weather relief on turns 3 and 4."},
    {"id": "dk-gale", "name": "Gale in the Channel", "side": DE, "effects": [],
     "text": "The sea stayed calm for most of the nine days. Here an onshore gale blows from 31 May: beach lift is halved on turns 4 and 5."},
]
DK_LIFT_BY_DAY = {"27 May": [7669, 0], "28 May": [11874, 5930], "29 May": [33558, 13752], "30 May": [24311, 29512],
                  "31 May": [45072, 22942], "1 Jun": [47081, 17348], "2 Jun": [19561, 6695], "3 Jun": [24876, 1870],
                  "4 Jun": [25553, 622]}   # [harbour, beaches], men landed in England (Ellis; Admiralty figures)
DK_DAY_TURN = {"27 May": 2, "28 May": 3, "29 May": 3, "30 May": 4, "31 May": 4, "1 Jun": 5, "2 Jun": 5, "3 Jun": 6, "4 Jun": 6}
_by_turn = {}
for _d, (_hb, _bc) in DK_LIFT_BY_DAY.items():
    _by_turn[str(DK_DAY_TURN[_d])] = _by_turn.get(str(DK_DAY_TURN[_d]), 0) + _hb + _bc
dunkirk = {
    "_readme": "Dunkirk, 24 May-4 June 1940: history lane draft, generated by tools/build_scenarios.py. Not in the battle picker. "
               "Placeholders for the engine: vp, scoring, commandPoints, card/what-if effects (see each option's proposal), lift per turn, "
               "surrender.turn and unit.leavesTurn (new fields). Brief: https://claude.ai/artifact/CA1JJQ5YMiik2u49LnHsxJ",
    "id": "dunkirk-1940", "name": "Dunkirk", "mapId": "france-1940", "draft": True,
    "description": "24 May 1940. The Allied armies in the north are cut off against the sea. Hold the canals, get the men to the beaches, and bring them home.",
    "turns": 6, "dates": ["24 May", "26 May", "28 May", "30 May", "1 Jun", "3 Jun"], "firstSide": "german", "supplyRange": 24,
    "focus": [2.65, 50.82],
    "sides": {
        "german": {"name": "Germany", "supplyEdge": ["south", "east"], "color": "#5b6b5a",
                   "goal": "Destroy or capture the armies in the pocket, take Dunkirk, and keep your panzers fit for the battle that follows."},
        "allied": {"name": "Allies", "supplyCities": ["Dunkirk"], "color": "#16306b",
                   "goal": "Hold the canals long enough to get the men away. Every division brought home by sea counts."},
    },
    "commandPoints": {"german": 3, "allied": 2},   # engine to tune
    "ports": ["Dunkirk"],
    "beaches": ["La Panne"],   # new: beach embarkation hexes besides the port (engine)
    "places": DK_PLACES,
    "units": DK_UNITS,
    "plans": {"german": [], "allied": []},
    "cards": DK_CARDS,
    "whatIfs": DK_WHATIFS,
    "surrender": [{"nation": "be", "name": "Belgium", "cities": [], "need": 99, "vp": 0, "turn": 3}],  # new: fixed-turn surrender, 28 May
    "scoring": {"germanPointsPerAlliedStep": 1, "germanVictoryAt": 0, "germanDecisiveAt": 0, "alliedVictoryAt": 0, "alliedDecisiveAt": 0,
                "_readme": "Placeholder: the engine sets the marks by sim. History suggests the 1940 result scores as a draw."},
    "history": {
        "taken": {"Calais": 2, "Bethune": 2, "Gravelines": 3, "Hazebrouck": 3, "Wormhoudt": 3, "Cassel": 3, "Ypres": 3, "Poperinge": 3,
                  "Dixmude": 3, "Lille": 4, "Furnes": 5, "La Panne": 5, "Nieuport": 5, "Bergues": 5, "Dunkirk": 6},
        "evacuated": {"Dunkirk": {"men": 338226, "turns": [2, 6], "byTurn": _by_turn, "byDay": DK_LIFT_BY_DAY,
                                  "harbour": 239555, "beaches": 98671, "british": 198365, "allied": 139911, "beforeDynamo": 27936}},
        "surrendered": {"be": 3},
        "losses": {
            "allied": {"prisoners": 74950},
            "text": "About 40,000 French troops were captured at Dunkirk on 4 June, and 34,950 at Lille on 1 June. 243 of the 861 ships were sunk; the RAF lost 145 aircraft and the Luftwaffe 156.",
        },
        "routes": {
            "g-dk-1pz": [[1, "Gravelines"], [3, "Gravelines"]], "g-dk-10pz": [[1, "Calais"], [2, "Calais"]],
            "g-dk-lssah": [[3, "Wormhoudt"]], "g-dk-6pz": [[2, "Cassel"], [3, "Poperinge"]], "g-dk-8pz": [[2, "Hazebrouck"], [3, "Hazebrouck"]],
            "g-dk-tk": [[2, "Bethune"]], "g-dk-3pz": [[2, "Bethune"]], "g-dk-7pz": [[3, "Lille"]], "g-dk-5pz": [[3, "Lille"]],
            "g-dk-iv": [[3, "Ypres"], [4, "Poperinge"]], "g-dk-xxvii": [[3, "Lille"], [4, "Lille"]],
            "g-dk-xxvi": [[3, "Nieuport"], [5, "Nieuport"]], "g-dk-xiv": [[3, "Bergues"], [5, "Bergues"]], "g-dk-x": [[5, "Dunkirk"], [6, "Dunkirk"]],
            "a-dk-5div": [[1, "Ypres"], [3, "Poperinge"]], "a-dk-50div": [[1, "Ypres"], [3, "Poperinge"]],
            "a-dk-48div": [[2, "Cassel"], [3, "Cassel"], [4, "Dunkirk"]], "a-dk-44div": [[2, "Hazebrouck"], [4, "Dunkirk"]],
            "a-dk-2div": [[2, "Bethune"], [3, "Dunkirk"]], "a-dk-1div": [[3, "Dunkirk"], [6, "Dunkirk"]],
            "a-dk-3div": [[2, "Ypres"], [3, "Furnes"], [4, "Furnes"]], "a-dk-4div": [[3, "Nieuport"], [4, "Nieuport"]],
            "a-dk-46div": [[3, "Bergues"]], "a-dk-iv": [[3, "Lille"], [4, "Lille"]], "a-dk-v": [[3, "Lille"], [4, "Lille"]],
            "a-dk-iii": [[3, "Dunkirk"], [6, "Dunkirk"]], "a-dk-cc": [[3, "Dunkirk"]], "a-dk-68di": [[1, "Gravelines"], [3, "Bergues"], [6, "Dunkirk"]],
            "a-dk-sff": [[1, "Bergues"], [5, "Bergues"]], "a-dk-30bde": [[1, "Calais"], [2, "Calais"]],
        },
        "fate": {"a-dk-30bde": [2, "surrendered"], "a-dk-gort": [4, "evacuated"], "a-dk-iv": [4, "surrendered"], "a-dk-v": [4, "surrendered"],
                 "a-dk-1div": [6, "evacuated"], "a-dk-iii": [6, "surrendered"], "a-dk-68di": [6, "surrendered"], "a-dk-sff": [6, "surrendered"]},
        "notes": "On 27 May men of the 2nd Royal Norfolks who had surrendered at Le Paradis were murdered by the SS-Totenkopf Division, and on 28 May prisoners were murdered at Wormhoudt by the Leibstandarte. These are told in the history notes only, never as cards or scores.",
    },
}
_seen = set()
for _u in DK_UNITS:
    _c, _r = to_hex(*_u["at"])
    assert MAP["terrain"][_r][_c] != "S", f"{_u['id']} is at sea"
    assert (_c, _r) not in _seen, f"{_u['id']} shares a hex"
    _seen.add((_c, _r))
_dk_places = {p["name"] for p in DK_PLACES}
for _uid, _route in dunkirk["history"]["routes"].items():
    assert any(u["id"] == _uid for u in DK_UNITS), _uid
    assert all(_pl in _dk_places for _, _pl in _route), _uid
assert sum(a + b for a, b in DK_LIFT_BY_DAY.values()) == 338226
for _w in DK_WHATIFS: assert len(_w["text"]) < 170, _w["id"]
with open("src/data/dunkirk-1940.json", "w") as f:
    json.dump(dunkirk, f, indent=1)
print("Dunkirk draft", len(DK_UNITS), "units,", len(DK_CARDS), "cards")
