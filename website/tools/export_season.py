"""Makes the data behind the homepage's scroll story, from the science fair files.

    python website/tools/export_season.py <ember-v2 folder> <California boundary .geojson> <folder for downloaded tiles>

Reads data/test_2021.csv and the CAL FIRE perimeters without changing them, and writes to website/data/season/:
  points.pack   every 2021 detection: place, day, fire power, and whether it was real and kept by DBSCAN
  season.json  counts per day, every mapped fire, and the outlines
  relief.jpg, height.jpg           shaded relief and elevation for all of California
  dixie.jpg, dixie-height.jpg      the same for the Dixie Fire, in more detail
  shapes.json                      the real outline of every mapped fire
  sensors.webp                     ground under the MODIS and VIIRS comparison
  place.json, place.webp, start.webp  one real area (Yosemite, summer 2021) for the DBSCAN lesson

DBSCAN here uses the final settings from dbscan.py (eps 2000, min_samples 10).
Elevation: Terrain Tiles on AWS (USGS 3DEP, SRTM, GMTED2010, ETOPO1). Aerial photos: USGS The National Map.
"""
import json, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np, pandas as pd, geopandas as gpd
from PIL import Image
from scipy.ndimage import gaussian_filter, map_coordinates
from sklearn.cluster import DBSCAN

SRC, BOUNDARY, CACHE = map(Path, sys.argv[1:4])
OUT = Path(__file__).parent.parent / "data/season"
CACHE.mkdir(parents=True, exist_ok=True)

# Spherical Albers, the same as the Mac app. Map units are km, centred near 120 W, 37 N.
R = 6371.0
p1, p2, p0 = np.radians([34.0, 40.5, 37.0])
n = (np.sin(p1) + np.sin(p2)) / 2
c = np.cos(p1) ** 2 + 2 * n * np.sin(p1)
rho0 = R * np.sqrt(c - 2 * n * np.sin(p0)) / n
def project(lon, lat):
    rho = R * np.sqrt(c - 2 * n * np.sin(np.radians(lat))) / n
    th = n * np.radians(np.asarray(lon) + 120)
    return rho * np.sin(th), rho0 - rho * np.cos(th)
def unproject(x, y):
    rho = np.hypot(x, rho0 - y)
    return -120 + np.degrees(np.arctan2(x, rho0 - y) / n), np.arcsin((c - (rho * n / R) ** 2) / (2 * n))   # lat in radians

# ---------------------------------------------------------------- detections
d = pd.read_csv(SRC / "data/test_2021.csv", low_memory=False)
t = pd.to_datetime(d.acq_datetime_utc)
hours = (t - t.min()).dt.total_seconds() / 3600
kept = DBSCAN(eps=2000, min_samples=10, algorithm="kd_tree").fit_predict(np.c_[d.x, d.y, hours * 1000 / 24]) != -1
real = (d.label == 1).to_numpy()
day = (pd.to_datetime(d.acq_date) - pd.Timestamp("2021-06-01")).dt.days.to_numpy()
x, y = project(d.longitude.to_numpy(), d.latitude.to_numpy())
X0, Y0, SPAN = -500.0, -650.0, 1310.72           # km; 16 bits over the span is 20 m
qx, qy = np.round((x - X0) / SPAN * 65535), np.round((y - Y0) / SPAN * 65535)
assert qx.min() >= 0 and qy.min() >= 0 and qx.max() < 65536 and qy.max() < 65536
power = np.clip(np.round(np.log2(1 + d.frp.to_numpy()) * 18), 0, 255)
flags = real * 1 + kept * 2 + (d.sensor == "VIIRS").to_numpy() * 4
order = np.lexsort((qx, qy, day))
def split(a):                                      # low bytes then high bytes compress better
    a = a[order].astype(np.uint16); return (a & 255).astype(np.uint8).tobytes() + (a >> 8).astype(np.uint8).tobytes()
raw = np.uint32(len(d)).tobytes() + split(qx) + split(qy) + b"".join(a[order].astype(np.uint8).tobytes() for a in (day, power, flags))
import gzip; (OUT / "points.pack").write_bytes(gzip.compress(raw, 9, mtime=0))

# ---------------------------------------------------------------- fires
F = gpd.read_file(SRC / "data/frap_perimeters_2020_2021.geojson")
col = lambda s: [k for k in F.columns if s in k.upper()][0]
F = F[F[col("YEAR")].astype(float) == 2021].reset_index(drop=True)
def dates(s): return (pd.to_datetime(s, unit="ms", utc=True) if np.issubdtype(s.dtype, np.number) else pd.to_datetime(s, utc=True)).dt.tz_localize(None).dt.normalize()
F["a"], F["c"] = dates(F[col("ALARM")]), dates(F[col("CONT_D")]).fillna(pd.Timestamp("2021-12-31"))
U = F.to_crs(32611); one = pd.Timedelta(days=1); found = []
for sensor, buffer in (("MODIS", 1000), ("VIIRS", 375)):      # label rule, version 2
    q = d[real & (d.sensor == sensor)]
    pts = gpd.GeoDataFrame({"date": pd.to_datetime(q.acq_date), "k": kept[q.index]}, geometry=gpd.points_from_xy(q.x, q.y), crs=32611)
    f = U[["a", "c", "geometry"]].copy(); f["geometry"] = f.buffer(buffer); f["i"] = f.index
    j = gpd.sjoin(pts, f, predicate="within"); found.append(j[(j.date >= j.a - one) & (j.date <= j.c + one)])
g = pd.concat(found).groupby("i").k.agg(["size", "sum"])
fires = []
for i, r in g.iterrows():
    m = F.geometry[i].representative_point(); fx, fy = project(m.x, m.y)
    name = str(F[col("FIRE_NAME")][i]).strip().title().replace("Knp", "KNP")
    if name.startswith("Mc"): name = "Mc" + name[2:].capitalize()
    fires.append([name, round(float(F[col("ACRES")][i])), int(r["size"]), int(r["sum"]), round(float(fx), 1), round(float(fy), 1)])
fires.sort(key=lambda f: -f[1])

def rings(geom, tolerance, smallest):
    out = []
    for part in getattr(geom, "geoms", [geom]):
        px, py = project(*np.array(part.exterior.coords)[:, :2].T)
        line = gpd.GeoSeries(gpd.points_from_xy(px, py))
        from shapely.geometry import Polygon
        p = Polygon(np.c_[px, py])
        if p.area < smallest: continue
        p = p.simplify(tolerance); out.append([round(float(v), 2) for xy in p.exterior.coords for v in xy])
    return out
B = gpd.read_file(BOUNDARY).to_crs(4326)
name = [k for k in B.columns if k.upper() in ("STUSPS", "NAME")]
if len(B) > 1: B = B[(B[name].isin(["CA", "California"])).any(axis=1)]
dixie = F[F[col("FIRE_NAME")].str.upper().eq("DIXIE")].geometry.iloc[0]
daily = np.stack([np.bincount(day, minlength=183), np.bincount(day[~real], minlength=183)]).tolist()
(OUT / "season.json").write_text(json.dumps({"origin": [X0, Y0], "span": SPAN, "start": "2021-06-01", "days": 183, "daily": daily[0], "dailyFalse": daily[1],
    "total": len(d), "false": int((~real).sum()), "removedFalse": int((~real & ~kept).sum()), "lostReal": int((real & ~kept).sum()),
    "fires": fires, "outline": rings(B.geometry.iloc[0], 0.8, 40), "dixie": rings(dixie, 0.15, 2)}, separators=(",", ":")))
print(len(d), "detections,", len(fires), "fires,", sum(f[3] > 0 for f in fires), "caught; Dixie", [f for f in fires if f[0] == "Dixie"])
print("dixie box", project(*np.array(dixie.bounds).reshape(2, 2).T))

# ---------------------------------------------------------------- terrain
def fetch(job):
    z, i, j = job; path = CACHE / f"{z}_{i}_{j}.png"
    if not path.exists(): path.write_bytes(urllib.request.urlopen(f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{i}/{j}.png", timeout=60).read())
    a = np.asarray(Image.open(path).convert("RGB"), np.float32); return i, j, a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768
def terrain(x0, x1, y0, y1, step, z):
    xx, yy = np.meshgrid(np.arange(x0, x1, step) + step / 2, np.arange(y1, y0, -step) - step / 2)
    lon, lat = unproject(xx, yy); size = 256 * 2 ** z
    px, py = (lon + 180) / 360 * size, (1 - np.arcsinh(np.tan(lat)) / np.pi) / 2 * size
    i0, i1, j0, j1 = int(px.min() // 256), int(px.max() // 256), int(py.min() // 256), int(py.max() // 256)
    m = np.zeros(((j1 - j0 + 1) * 256, (i1 - i0 + 1) * 256), np.float32)
    with ThreadPoolExecutor(24) as pool:
        for i, j, a in pool.map(fetch, [(z, i, j) for i in range(i0, i1 + 1) for j in range(j0, j1 + 1)]): m[(j - j0) * 256:(j - j0 + 1) * 256, (i - i0) * 256:(i - i0 + 1) * 256] = a
    return map_coordinates(m, [py - j0 * 256 - .5, px - i0 * 256 - .5], order=1, mode="nearest")
def shade(h, step, k):
    gy, gx = np.gradient(h, step * 1000); gx, gy = gx * k, -gy * k
    return (.55 * gx - .55 * gy + .63) / np.sqrt(gx ** 2 + gy ** 2 + 1)
def save(h, step, name, height_name, height_size, fine, broad):
    s = np.clip((.6 * shade(h, step, fine) + .4 * shade(gaussian_filter(h, 8), step, broad) - .25) / .75, 0, 1)
    v = 14 + 88 * s ** 1.45 * (.66 + .5 * np.clip(h / 3600, 0, 1))
    v = np.where(h <= 0.5, 7 + 5 * np.clip(1 + h / 3000, 0, 1), v)
    Image.fromarray(np.clip(v, 0, 255).astype(np.uint8)).save(OUT / name, quality=80, optimize=True, progressive=True)
    e = Image.fromarray(np.clip(h, 0, 4400).astype(np.float32)).resize(height_size, Image.BILINEAR)
    Image.fromarray((np.asarray(e) / 4400 * 255).round().astype(np.uint8)).save(OUT / height_name, quality=92)
AREA, DIXIE = (-900, 1000, -800, 850), (-205, 65, 275, 470)       # km: west, east, south, north
save(terrain(*AREA, .6, 8), .6, "relief.jpg", "height.jpg", (760, 660), 3.2, 7)
save(terrain(*DIXIE, .1, 11), .1, "dixie.jpg", "dixie-height.jpg", (1080, 780), 1.7, 3.2)

def ground(box, step, name, fine=1.25):                        # shaded relief only, a little brighter, for the flat maps
    h = terrain(*box, step, 12); s = np.clip((.55 * shade(gaussian_filter(h, 1), step, fine) + .45 * shade(gaussian_filter(h, .5 / step), step, 2.6) - .25) / .75, 0, 1)
    v = 10 + 78 * s ** 1.5 * (.7 + .45 * np.clip(h / 3600, 0, 1))
    Image.fromarray(np.clip(v, 0, 255).astype(np.uint8)).convert("RGB").save(OUT / name, quality=74, method=6)
SENSORS, PLACE, START = (-190, -30, 312, 420), (-46, 90, 46, 152), (4, 39, 100, 119)
ground(SENSORS, .05, "sensors.webp")

def fetch_photo(job):
    z, i, j = job; path = CACHE / f"photo_{z}_{i}_{j}.jpg"
    if not path.exists(): path.write_bytes(urllib.request.urlopen(f"https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{j}/{i}", timeout=60).read())
    return i, j, np.asarray(Image.open(path).convert("RGB"), np.float32)
def photo(box, step, name, z, relief, light, quality):   # USGS aerial photos, darkened so the detections stand out
    x0, x1, y0, y1 = box; xx, yy = np.meshgrid(np.arange(x0, x1, step) + step / 2, np.arange(y1, y0, -step) - step / 2)
    lon, lat = unproject(xx, yy); size = 256 * 2 ** z
    px, py = (lon + 180) / 360 * size, (1 - np.arcsinh(np.tan(lat)) / np.pi) / 2 * size
    i0, i1, j0, j1 = int(px.min() // 256), int(px.max() // 256), int(py.min() // 256), int(py.max() // 256)
    m = np.zeros(((j1 - j0 + 1) * 256, (i1 - i0 + 1) * 256, 3), np.float32)
    with ThreadPoolExecutor(12) as pool:
        for i, j, a in pool.map(fetch_photo, [(z, i, j) for i in range(i0, i1 + 1) for j in range(j0, j1 + 1)]): m[(j - j0) * 256:(j - j0 + 1) * 256, (i - i0) * 256:(i - i0 + 1) * 256] = a
    a = np.stack([map_coordinates(m[..., c], [py - j0 * 256 - .5, px - i0 * 256 - .5], order=1, mode="nearest") for c in range(3)], -1) / 255
    a = a.mean(-1, keepdims=True) * .55 + a * .45                                   # less color
    h = gaussian_filter(terrain(*box, step, 12), .06 / step); s = np.clip(shade(h, step, 1.5), 0, 1.1)[..., None]
    a = np.clip(a, 0, .8) ** 1.2 * light * (1 - relief + relief * 1.5 * s)
    Image.fromarray(np.clip(a * 255, 0, 255).astype(np.uint8)).save(OUT / name, quality=quality, method=6)
photo(PLACE, .038, "place.webp", 12, .7, .68, 60)
photo(START, .008, "start.webp", 14, .3, .95, 45)         # close-up of where the lesson starts

# ---------------------------------------------------------------- the DBSCAN lesson: real detections around Yosemite
hit = {}                                            # detection -> which fire it belongs to
for k, i in pd.concat(found).groupby(level=0).i.first().items(): hit[k] = i
d0, d1 = (pd.Timestamp(v) for v in ("2021-07-19", "2021-08-17"))
date = pd.to_datetime(d.acq_date)
use = np.flatnonzero((x > 0) & (x < 60) & (y > 78) & (y < 122) & (date >= d0) & (date <= d1))
h0 = hours[use].min(); names = {}
title = lambda i: str(F[col("FIRE_NAME")][i]).strip().title()
pts = []
for i in use:
    f = -1 if i not in hit else names.setdefault(title(hit[i]), len(names))
    pts.append([round(float(x[i]), 3), round(float(y[i]), 3), round(float(hours[i] - h0), 1), int(real[i]), int(kept[i]), f, int(power[i])])
(OUT / "place.json").write_text(json.dumps({"box": PLACE, "from": "2021-07-19", "to": "2021-08-17", "fires": list(names), "points": pts}, separators=(",", ":")))
print("place:", len(pts), "detections", names, "false", sum(not p[3] for p in pts), "kept", sum(p[4] for p in pts))

# ---------------------------------------------------------------- the outline of every fire, in the same order as season.json
from shapely.geometry import Polygon
from shapely.ops import transform
shapes = {}
for i, r in g.iterrows():
    m = F.geometry[i].representative_point(); fx, fy = project(m.x, m.y)
    q = transform(lambda a, b, c=None: project(np.asarray(a), np.asarray(b)), F.geometry[i]).buffer(0)
    size = float(np.sqrt(q.area)); parts = sorted(getattr(q, "geoms", [q]), key=lambda a: -a.area)
    parts = [a.simplify(size / 70) for a in parts if a.area > q.area * .004][:12]
    shapes[(round(float(F[col("ACRES")][i])), round(float(fx), 1), round(float(fy), 1))] = [round(size, 4), [[int(round((v - o) / size * 1000)) for xy in a.exterior.coords for v, o in zip(xy, (fx, fy))] for a in parts]]
(OUT / "shapes.json").write_text(json.dumps([shapes[(f[1], f[4], f[5])] for f in fires], separators=(",", ":")))

for f in sorted(OUT.iterdir()): print(f"{f.name:18} {f.stat().st_size // 1024:6} KB")
