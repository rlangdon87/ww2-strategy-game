"""Build the real-map base under the battle and the land around it (shaded relief + land cover).

Usage (the game uses the calm look): python3 -I tools/build_atlas_base.py <dem-tiles-dir> <worldcover-dir> <natural-earth-dir> <out-dir> [look ...]
Env: TIER=outer (default: 330 km round the battle, 0.6 km/px, zoom-8 DEM, WorldCover 1:32)
     TIER=inner (the battle box + 20 km, 0.25 km/px, zoom-9 DEM, WorldCover 1:16)

Sources (all open data):
- Elevation: Mapzen/Tilezen terrain tiles (terrarium PNG, zoom 8) from s3.amazonaws.com/elevation-tiles-prod.
- Land cover: ESA WorldCover 2021 v200 (CC BY 4.0), read at its 1:32 overview with rasterio.
- Coast, lakes and rivers: Natural Earth 10m (public domain).
The image uses the battle map's flat km projection (see tools/build_map.py), so it lines up with the hexes.
"""
import glob, json, math, os, sys
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

DEM, WC, NE, OUT = sys.argv[1:5]
LON_MIN, LAT_MAX, LAT0 = 1.55, 52.45, 50.5
KM_LAT = 111.2
KM_LON = 111.32 * math.cos(math.radians(LAT0))
TIER = os.environ.get('TIER', 'outer')
X0, Y0, X1, Y1 = (-330.0, -330.0, 695.0, 758.0) if TIER == 'outer' else (-20.0, -20.0, 385.0, 448.0)
RES = float(os.environ.get('RES', 0.6 if TIER == 'outer' else 0.25))  # km per pixel
Z = 8 if TIER == 'outer' else 9
W, H = int(round((X1 - X0) / RES)), int(round((Y1 - Y0) / RES))

xs = X0 + (np.arange(W) + 0.5) * RES
ys = Y0 + (np.arange(H) + 0.5) * RES
LON = LON_MIN + xs / KM_LON
LAT = LAT_MAX - ys / KM_LAT
lon2, lat2 = np.meshgrid(LON, LAT)

# Elevation: mosaic the zoom-8 terrarium tiles and sample them in Web Mercator.
tiles = {}
for p in glob.glob(f'{DEM}/t_*_*.png'):
    _, tx, ty = os.path.basename(p)[:-4].split('_'); tiles[(int(tx), int(ty))] = p
txs = sorted({k[0] for k in tiles}); tys = sorted({k[1] for k in tiles})
mos = np.zeros((len(tys) * 256, len(txs) * 256), np.float32)
for (tx, ty), p in tiles.items():
    a = np.asarray(Image.open(p).convert('RGB'), np.float32)
    mos[(ty - tys[0]) * 256:(ty - tys[0] + 1) * 256, (tx - txs[0]) * 256:(tx - txs[0] + 1) * 256] = a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768
mx = ((lon2 + 180) / 360 * 2 ** Z - txs[0]) * 256 - 0.5
r = np.radians(lat2)
my = ((1 - np.log(np.tan(r) + 1 / np.cos(r)) / math.pi) / 2 * 2 ** Z - tys[0]) * 256 - 0.5
elev = ndimage.map_coordinates(mos, [my, mx], order=1, mode='nearest')

# Land cover: 3-degree WorldCover tiles (whichever were fetched), all at the same overview size.
wtiles = {}
for p in glob.glob(f'{WC}/N*.npy'):
    b = os.path.basename(p)[:-4]
    wtiles[(int(b[1:3]), (-1 if b[3] == 'W' else 1) * int(b[4:7]))] = p
wlat = sorted({k[0] for k in wtiles}); wlon = sorted({k[1] for k in wtiles})
N = np.load(next(iter(wtiles.values())), mmap_mode='r').shape[0]
lc = np.zeros((len(wlat) * N, len(wlon) * N), np.uint8)
for i, la in enumerate(reversed(wlat)):
    for j, lo in enumerate(wlon):
        if (la, lo) in wtiles: lc[i * N:(i + 1) * N, j * N:(j + 1) * N] = np.load(wtiles[(la, lo)])
top = wlat[-1] + 3
ri = np.clip(((top - lat2) / 3 * N).astype(int), 0, lc.shape[0] - 1)
ci = np.clip(((lon2 - wlon[0]) / 3 * N).astype(int), 0, lc.shape[1] - 1)
cls = lc[ri, ci]

# Land and lakes from Natural Earth, rasterised in the same pixels as the image.
def px(lon, lat):
    return (((lon - LON_MIN) * KM_LON - X0) / RES, ((LAT_MAX - lat) * KM_LAT - Y0) / RES)
def draw_polys(name, img, fill_ext, fill_hole):
    d = ImageDraw.Draw(img)
    for f in json.load(open(f'{NE}/{name}.geojson'))['features']:
        g = f['geometry']
        if not g: continue
        ps = [g['coordinates']] if g['type'] == 'Polygon' else g['coordinates'] if g['type'] == 'MultiPolygon' else []
        for poly in ps:
            ext = poly[0]
            lo = [c[0] for c in ext]; la = [c[1] for c in ext]
            if max(lo) < LON[0] - 1 or min(lo) > LON[-1] + 1 or max(la) < LAT[-1] - 1 or min(la) > LAT[0] + 1: continue
            d.polygon([px(*c[:2]) for c in ext], fill=fill_ext)
            for hole in poly[1:]: d.polygon([px(*c[:2]) for c in hole], fill=fill_hole)
mimg = Image.new('L', (W, H), 0)
draw_polys('ne_10m_land', mimg, 255, 0)
draw_polys('ne_10m_lakes', mimg, 0, 255)
if os.path.exists(f'{NE}/ne_10m_lakes_europe.geojson'): draw_polys('ne_10m_lakes_europe', mimg, 0, 255)
land = np.asarray(mimg, np.float32) / 255
# A thin coastline, so land tinted blue never melts into the sea.
coast = np.clip(ndimage.gaussian_gradient_magnitude(land, 0.7) * 2.2, 0, 1)
land = ndimage.gaussian_filter(land, 0.6)

# Rivers (outer tier only: inside the battle the game draws its own rivers on hex edges). Drawn 3x and shrunk, so
# they are smooth, and faded out just outside the battle box.
riv = np.zeros((H, W), np.float32)
if TIER == 'outer':
    SS = 3
    rimg = Image.new('L', (W * SS, H * SS), 0)
    d = ImageDraw.Draw(rimg)
    for name, top_rank in (('ne_10m_rivers_lake_centerlines', 8), ('ne_10m_rivers_europe', 9)):
        p = f'{NE}/{name}.geojson'
        if not os.path.exists(p): continue
        for f in json.load(open(p))['features']:
            g = f['geometry']; sr = f['properties'].get('scalerank') or 99
            if not g or sr > top_rank: continue
            ls = [g['coordinates']] if g['type'] == 'LineString' else g['coordinates'] if g['type'] == 'MultiLineString' else []
            wpx = (1.6 if sr <= 4 else 1.15 if sr <= 7 else 0.8) * SS
            for line in ls:
                pts = [tuple(v * SS for v in px(*c[:2])) for c in line]
                if len(pts) > 1: d.line(pts, fill=255, width=max(1, int(round(wpx))), joint='curve')
    riv = np.asarray(rimg.resize((W, H), Image.LANCZOS), np.float32) / 255
    bx = np.maximum(np.maximum(-xs, xs - 365) , 0)[None, :]; by = np.maximum(np.maximum(-ys, ys - 428), 0)[:, None]
    riv *= np.clip((np.hypot(bx, by) - 2) / 14, 0, 1)

# Shaded relief (light from the north-west), exaggerated so the Ardennes and Vosges read at this scale.
EXAG = float(os.environ.get('EXAG', 4.5))
gy, gx = np.gradient(ndimage.gaussian_filter(elev, float(os.environ.get("SMOOTH", 1.8)) * (0.4 / RES)) * EXAG, RES * 1000)
slope = np.arctan(np.hypot(gx, gy)); aspect = np.arctan2(-gx, gy)
az, alt = math.radians(315), math.radians(45)
hs = np.sin(alt) * np.cos(slope) + np.cos(alt) * np.sin(slope) * np.cos(az - aspect - math.pi / 2)
shade = np.clip(hs / math.sin(alt), 0.2, 1.4)

def hexc(s):
    s = s.lstrip('#'); return np.array([int(s[i:i + 2], 16) for i in (0, 2, 4)], np.float32)

def build(pal, sea_near, sea_far, relief, tint, seaw, coastc, soft=1.0):
    rgb = np.zeros((H, W, 3), np.float32)
    for k, c in pal.items():
        rgb[cls == k] = hexc(c)
    rgb[(cls == 0) | (cls == 50)] = hexc(pal[40])     # 1940: no modern sprawl; no-data inland reads as farmland
    for c in range(3): rgb[..., c] = ndimage.gaussian_filter(rgb[..., c], soft * 1.1 * (0.4 / RES) ** 0.5)
    t = np.clip((elev - 250) / 1300, 0, 1)[..., None]
    rgb = rgb * (1 - tint[1] * t) + hexc(tint[0]) * tint[1] * t
    hi = np.clip((elev - 1900) / 900, 0, 1)[..., None]
    rgb = rgb * (1 - hi) + hexc('#f3f1ec') * hi
    rgb = rgb * (1 + relief * (shade[..., None] - 1))
    sea_d = ndimage.distance_transform_edt(land < 0.5) * RES
    k = np.clip(sea_d / seaw, 0, 1)[..., None]
    sea = hexc(sea_near) * (1 - k) + hexc(sea_far) * k
    rgb = rgb * (1 - riv[..., None] * 0.85) + hexc(pal[80]) * riv[..., None] * 0.85
    lakes = (cls == 80) & (land > 0.5)
    rgb[lakes] = rgb[lakes] * 0.25 + hexc(pal[80]) * 0.75
    a = land[..., None]
    out = rgb * a + sea * (1 - a)
    out = out * (1 - coast[..., None] * 0.45) + hexc(coastc) * coast[..., None] * 0.45
    return np.clip(out, 0, 255).astype(np.uint8)

looks = {
    # Calm (the default since 7 Dec): forests and fields in close, quiet tones and softer relief, so hexes, units and
    # the game's own terrain marks read clearly on top.
    'calm': dict(pal={10: '#c9d4b0', 20: '#dcdfc1', 30: '#e6e8cf', 40: '#efecdb', 60: '#ece6d8', 70: '#f4f4f2', 80: '#b4d0e0', 90: '#d6e0d0', 95: '#d6e0d0', 100: '#e2e3d2'},
                 sea_near='#c9dee8', sea_far='#b3cfdd', relief=0.38, tint=('#ddd0b0', 0.35), seaw=25, coastc='#5b8199', soft=2.6),
    'natural': dict(pal={10: '#a7bd8f', 20: '#cdd3a6', 30: '#dfe5c2', 40: '#eeead3', 60: '#e8e1d1', 70: '#f4f4f2', 80: '#a9cbe0', 90: '#c6d8c8', 95: '#c6d8c8', 100: '#dadcc8'},
                    sea_near='#c3dbe6', sea_far='#a8c9da', relief=0.55, tint=('#d9c9a2', 0.45), seaw=25, coastc='#4f7790'),
    'paper': dict(pal={10: '#cfd0a8', 20: '#e2dcbc', 30: '#ebe4c8', 40: '#f1e9d2', 60: '#ece3cd', 70: '#f6f2e8', 80: '#b9cfd2', 90: '#d9ddc6', 95: '#d9ddc6', 100: '#e8e2cb'},
                  sea_near='#a9c2c8', sea_far='#d3dfdb', relief=0.6, tint=('#cdb68a', 0.4), seaw=14, coastc='#5d7478'),
}
os.makedirs(OUT, exist_ok=True)
for name in (sys.argv[5:] or looks):
    img = Image.fromarray(build(**looks[name]))
    if TIER == 'inner':
        # Feather the inner tier's edge over its 20 km margin, so it melts into the outer one with no seam.
        fx = np.minimum(np.arange(W), np.arange(W)[::-1]) * RES / 18.0
        fy = np.minimum(np.arange(H), np.arange(H)[::-1]) * RES / 18.0
        a = np.clip(np.minimum(fx[None, :], fy[:, None]), 0, 1)
        img.putalpha(Image.fromarray((a * a * (3 - 2 * a) * 255).astype(np.uint8)))
    p = f'{OUT}/atlas-{name}' + ('' if TIER == 'outer' else '-inner') + '.webp'
    img.save(p, 'WEBP', quality=int(os.environ.get('Q', 80)), method=6)
    print(p, img.size, os.path.getsize(p) // 1024, 'KB')
print('extent km', X0, Y0, X1, Y1)
