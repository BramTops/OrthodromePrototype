"""Downloads the raw geodata for the 3D world into data-raw/world3d (about 700 MB, resumable, standard library only).

Usage: python scripts/fetch_world.py [landcover|elevation]
Land cover first: it decides which elevation tiles contain land. Needs Pillow for that check.
"""
import sys, math, time, http.client, threading, queue
from pathlib import Path

RAW = Path(__file__).resolve().parent.parent / 'data-raw' / 'world3d'
WORKERS = 48


def fetch_all(host, jobs):
    """jobs: [(url path, file)]. Keeps one HTTPS connection per worker."""
    q = queue.Queue()
    todo = [j for j in jobs if not j[1].exists()]
    for j in todo: q.put(j)
    failed = []

    def work():
        con = None
        while True:
            try: path, out = q.get_nowait()
            except queue.Empty: return
            for attempt in range(4):
                try:
                    con = con or http.client.HTTPSConnection(host, timeout=30)
                    con.request('GET', path, headers={'User-Agent': 'world-data-build'})
                    r = con.getresponse(); data = r.read()
                    if r.status == 200:
                        tmp = out.with_suffix('.part'); tmp.write_bytes(data); tmp.replace(out)
                        break
                    if r.status == 404: failed.append(path); break
                except Exception:
                    con = None
                time.sleep(0.5 * (attempt + 1))
            else: failed.append(path)

    threads = [threading.Thread(target=work) for _ in range(WORKERS)]
    t0 = time.time()
    for t in threads: t.start()
    for t in threads: t.join()
    print(f'{host}: {len(todo)} requested, {len(failed)} failed, {time.time() - t0:.0f} s', failed[:3])


def landcover():
    d = RAW / 'lc'; d.mkdir(parents=True, exist_ok=True)
    fetch_all('gibs.earthdata.nasa.gov', [
        (f'/wmts/epsg4326/best/MODIS_Combined_L3_IGBP_Land_Cover_Type_Annual/default/2020-01-01/500m/6/{r}/{c}.png', d / f'{r}_{c}.png')
        for r in range(40) for c in range(80)])


def elevation():
    from PIL import Image
    d = RAW / 'elev'; d.mkdir(parents=True, exist_ok=True)
    land = set()  # z7 mercator tiles touching land
    lat2y = lambda lat: (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * 128
    for r in range(40):
        for c in range(80):
            f = RAW / 'lc' / f'{r}_{c}.png'
            if not f.exists(): continue
            im = Image.open(f).convert('RGBA').resize((16, 16), Image.NEAREST)
            for k, (R, G, B, A) in enumerate(im.get_flattened_data()):
                if A == 0 or (R, G, B) in ((134, 202, 227), (100, 100, 100)): continue
                n, w = 90 - (r + (k // 16) / 16) * 4.5, -180 + (c + (k % 16) / 16) * 4.5
                if n > 85 or n < -80: continue
                for y in range(int(lat2y(min(85, n + .1))), int(lat2y(n - .4)) + 1):
                    for x in range(int((w + 179.95) / 360 * 128), int((w + 180.35) / 360 * 128) + 1): land.add((x % 128, y))
    print('land tiles z7:', len(land))
    fetch_all('s3.amazonaws.com', [(f'/elevation-tiles-prod/terrarium/5/{x}/{y}.png', d / f'5_{x}_{y}.png') for x in range(32) for y in range(32)]
              + [(f'/elevation-tiles-prod/terrarium/7/{x}/{y}.png', d / f'7_{x}_{y}.png') for x, y in sorted(land)])


for step in sys.argv[1:] or ['landcover', 'elevation']: globals()[step]()
