"""Bakes the raw geodata (scripts/fetch_world.py) into the 3D world's terrain tiles in public/data/world.

Usage: python scripts/build_world.py <work dir for ~9 GB of temporary arrays>     needs numpy, scipy, pillow and ~16 GB RAM

Tiles hold measurements, not colours; src/globe/world/terrain.ts turns them into a picture. Level 0 has 36 degree tiles, each
level halves that. A tile is a grey 3x3 atlas of 512 px planes with a GUTTER px border:
  slope east | slope north | height      water | trees | urban      dryness | crops | ice
"""
import sys, json, math
from pathlib import Path
from concurrent.futures import ProcessPoolExecutor
import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import gaussian_filter, map_coordinates

ROOT = Path(__file__).resolve().parent.parent
RAW, OUT = ROOT / 'data-raw' / 'world3d', ROOT / 'public' / 'data' / 'world'
T, GUTTER, LEVELS = 512, 4, 4
QUALITY = 78
SLOPE_K = 0.12  # keep in sync with terrain.ts
WATER = (0, 17)
size = lambda z: (5 * T << z, 10 * T << z)
#           class: 0   1   2   3    4    5    6    7    8    9    10  11   12  13  14   15 16 17
TREE = np.array([0,  1,  1,  .9,  .95, .95, .2,  0,   .55, .22, 0,  .2,  0,  0,  .3,  0, 0, 0])
DRY = np.array([0,   0,  0,  0,   0,   0,   .55, .75, .15, .38, .5, .05, .2, .3, .15, 0, 1, 0])
CROP = np.array([0,  0,  0,  0,   0,   0,   0,   0,   0,   0,   0,  0,   1,  0,  .6,  0, 0, 0])
RGB = {(33,138,33): 1, (49,204,49): 2, (152,204,49): 3, (150,250,150): 4, (141,186,141): 5, (186,141,141): 6, (245,222,179): 7,
       (218,235,157): 8, (255,213,0): 9, (240,185,103): 10, (71,131,181): 11, (250,239,115): 12, (255,0,0): 13, (153,147,86): 14,
       (255,255,255): 15, (191,191,189): 16}


def arr(work, name, dtype=None, shape=None):
    f = Path(work) / f'{name}.npy'
    return np.lib.format.open_memmap(f, 'w+', dtype, shape) if shape else np.load(f, mmap_mode='r+')


def crop(a, r, c, m):
    """Tile (r, c) of a global array with a margin: wraps in longitude, clamps at the poles."""
    H, W = a.shape[-2:]
    y0, y1 = max(0, r * T - m), min(H, r * T + T + m)
    x = c * T - m
    if x >= 0 and x + T + 2 * m <= W: out = np.array(a[..., y0:y1, x:x + T + 2 * m])
    else: out = np.array(a[..., y0:y1, :][..., np.arange(x, x + T + 2 * m) % W])
    pad = (r * T - m < 0) * m, (r * T + T + m > H) * m
    return np.pad(out, [(0, 0)] * (out.ndim - 2) + [pad, (0, 0)], 'edge') if any(pad) else out


def mosaic(job):
    work, r, c = job
    im = np.array(Image.open(RAW / 'lc' / f'{r}_{c}.png').convert('RGBA')).astype(np.uint32)
    key = im[..., 0] << 16 | im[..., 1] << 8 | im[..., 2]
    cls = np.zeros((T, T), np.uint8)
    for (a, b, d), k in RGB.items(): cls[key == (a << 16 | b << 8 | d)] = k
    cls[im[..., 3] == 0] = 0
    deg = 4.5 / T
    lat = 90 - (r * T + np.arange(T) + .5) * deg
    if r >= 38: cls[:] = 15  # no MODIS data near the south pole
    arr(work, 'lc')[r * T:r * T + T, c * T:c * T + T] = cls
    lon = -180 + (c * T + np.arange(T) + .5) * deg
    px = (lon + 180) / 360 * 32768 - .5
    py = (1 - np.arcsinh(np.tan(np.radians(np.clip(lat, -85, 85)))) / math.pi) / 2 * 32768 - .5
    x0, y0 = int(px[0]) // 256 - 1, max(0, int(py[0]) // 256)
    nx, ny = int(px[-1]) // 256 + 2 - x0, min(127, int(py[-1] + 1) // 256) + 1 - y0
    buf = np.zeros((ny * 256, nx * 256), np.float32)
    dec = lambda f: (lambda q: q[..., 0] * 256 + q[..., 1] + q[..., 2] / 256 - 32768)(np.array(Image.open(f).convert('RGB')).astype(np.float32))
    for j in range(ny):
        for i in range(nx):
            x, y = (x0 + i) % 128, y0 + j
            f = RAW / 'elev' / f'7_{x}_{y}.png'
            if f.exists(): d = dec(f)
            else:
                big = dec(RAW / 'elev' / f'5_{x >> 2}_{y >> 2}.png')[(y & 3) * 64:(y & 3) * 64 + 64, (x & 3) * 64:(x & 3) * 64 + 64]
                d = np.array(Image.fromarray(big).resize((256, 256), Image.BICUBIC))
            buf[j * 256:j * 256 + 256, i * 256:i * 256 + 256] = d
    sy = max(0.0, (py[-1] - py[0]) / T * .4)  # high latitudes are oversampled in Mercator
    if sy > .5: buf = gaussian_filter(buf, (sy, .3))
    yy, xx = np.meshgrid(py - y0 * 256, px - x0 * 256, indexing='ij')
    arr(work, 'elev3')[r * T:r * T + T, c * T:c * T + T] = map_coordinates(buf, [yy, xx], order=1, mode='nearest')


def planes(job):
    work, r, c = job
    m = 6
    lc, riv = crop(arr(work, 'lc'), r, c, m), crop(arr(work, 'rivers'), r, c, m)
    water = np.maximum(np.isin(lc, WATER) * 255., riv)
    fields = [(water, .6), (TREE[lc] * 255, 1.1), ((lc == 13) * 255., .8), (DRY[lc] * 255, 2.5), (CROP[lc] * 255, 1.5), ((lc == 15) * 255., 1.)]
    # Water has no land properties of its own: divide by the land share so forests and fields do not fade out along coasts
    land = (~np.isin(lc, WATER)).astype(np.float32)
    out = arr(work, 'p3')
    for k, (f, s) in enumerate(fields):
        b = gaussian_filter(f.astype(np.float32), s)
        if k: b /= np.maximum(gaussian_filter(land, s), .05)
        out[k, r * T:r * T + T, c * T:c * T + T] = np.clip(b, 0, 255)[m:-m, m:-m]


def shrink(job):
    work, z, r, c = job  # one tile of level z from level z + 1
    for name in ('elev', 'p'):
        a, b = arr(work, f'{name}{z + 1}'), arr(work, f'{name}{z}')
        s = np.array(a[..., r * 2 * T:(r + 1) * 2 * T, c * 2 * T:(c + 1) * 2 * T], np.float32)
        b[..., r * T:(r + 1) * T, c * T:(c + 1) * T] = (s[..., ::2, ::2] + s[..., 1::2, ::2] + s[..., ::2, 1::2] + s[..., 1::2, 1::2]) / 4


def height_code(h, water):
    h = np.where((h < 0) & (water < 100), 0, h)  # polders and depressions are land, not sea
    return np.where(h < 0, .3 - .3 * np.sqrt(np.clip(-h / 8000, 0, 1)), .3 + .7 * np.sqrt(np.clip(h / 8500, 0, 1))) * 255


def tile(job):
    work, z, r, c = job
    p = crop(arr(work, f'p{z}'), r, c, GUTTER + 1)
    if z >= 2 and p[0].min() > 200: return None  # open sea: the parent tile is sharp enough
    h = crop(arr(work, f'elev{z}'), r, c, GUTTER + 1).astype(np.float32)
    deg = 36 / 2 ** z / T
    lat = 90 - (r * T + np.arange(-GUTTER - 1, T + GUTTER + 1) + .5) * deg
    dy = deg * 111195
    dx = dy * np.maximum(.12, np.cos(np.radians(lat)))[:, None]
    gain = [2.6, 1.9, 1.35, 1][z]  # averaging flattens slopes; keep mountains visible from far
    land = np.where(p[0] > 128, np.maximum(h, 0), h)  # no relief shading on the sea floor
    enc = lambda s: 127.5 + 127.5 * s / np.sqrt(s * s + SLOPE_K ** 2)
    sx = enc(np.gradient(land, axis=1) / dx * gain)
    sy = enc(-np.gradient(land, axis=0) / dy * gain)
    pl = [sx, sy, height_code(h, p[0]), *p]
    n = T + 2 * GUTTER
    atlas = np.zeros((3 * n, 3 * n), np.uint8)
    for k, a in enumerate(pl): atlas[k // 3 * n:k // 3 * n + n, k % 3 * n:k % 3 * n + n] = np.clip(np.round(a[1:-1, 1:-1]), 0, 255)
    f = OUT / str(z) / f'{r}_{c}.webp'; f.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(atlas).save(f, quality=QUALITY, method=4)
    return z, r, c


def rivers(work):
    H, W = size(3)
    im = Image.new('L', (W, H)); d = ImageDraw.Draw(im)
    for f in json.load(open(RAW / 'rivers.geojson', encoding='utf8'))['features']:
        g, rank = f['geometry'], f['properties']['scalerank']
        if not g or rank > 7: continue
        for line in g['coordinates'] if g['type'] == 'MultiLineString' else [g['coordinates']]:
            d.line([((x + 180) / 360 * W, (90 - y) / 180 * H) for x, y, *_ in line], fill=255 if rank < 6 else 200, width=2 if rank < 4 else 1)
    arr(work, 'rivers', np.uint8, (H, W))[:] = np.array(im)


def small_files(work):
    # Low-resolution map read on the CPU (height, trees, water): places trees and drapes borders and airports
    lvl, step = 1, 5  # 10240 x 5120 -> 2048 x 1024
    e = np.array(arr(work, f'elev{lvl}'), np.float32); p = np.array(arr(work, f'p{lvl}'), np.float32)
    H, W = e.shape
    mean = lambda a: a.reshape(H // step, step, W // step, step).mean((1, 3))
    w = mean(p[0])
    rgb = np.stack([height_code(np.maximum(0, mean(np.maximum(e, 0))), w), mean(p[1]), w], -1)
    Image.fromarray(np.round(rgb).astype(np.uint8)).save(OUT / 'ground.png', optimize=True)
    # Cities with at least 200,000 people: lon, lat, population in thousands
    cities = [[round(f['geometry']['coordinates'][0], 2), round(f['geometry']['coordinates'][1], 2), round(f['properties']['pop_max'] / 1000)]
              for f in json.load(open(ROOT / 'data-raw' / 'places.geojson', encoding='utf8'))['features'] if f['properties']['pop_max'] >= 200_000]
    (OUT / 'cities.json').write_text(json.dumps(sorted(cities, key=lambda c: -c[2]), separators=(',', ':')))
    print('cities', len(cities))


if __name__ == '__main__':
    work = sys.argv[1]; Path(work).mkdir(parents=True, exist_ok=True); OUT.mkdir(parents=True, exist_ok=True)
    cells = lambda z: [(work, z, r, c) for r in range(5 << z) for c in range(10 << z)]
    with ProcessPoolExecutor(20) as ex:
        if '--tiles-only' not in sys.argv:
            arr(work, 'lc', np.uint8, size(3)); arr(work, 'elev3', np.int16, size(3)); arr(work, 'p3', np.uint8, (6, *size(3)))
            rivers(work)
            list(ex.map(mosaic, [(work, r, c) for _, _, r, c in cells(3)], chunksize=8)); print('mosaic', flush=True)
            list(ex.map(planes, [(work, r, c) for _, _, r, c in cells(3)], chunksize=8)); print('planes', flush=True)
            for z in (2, 1, 0):
                arr(work, f'elev{z}', np.int16, size(z)); arr(work, f'p{z}', np.uint8, (6, *size(z)))
                list(ex.map(shrink, cells(z)))
        small_files(work)
        done = [t for t in ex.map(tile, [j for z in range(LEVELS) for j in cells(z) if z < 3 or j[2] < 34], chunksize=4) if t]
    (OUT / 'tiles.json').write_text(json.dumps([[r * (10 << z) + c for y, r, c in done if y == z] for z in range(LEVELS)], separators=(',', ':')))
    print([sum(t[0] == z for t in done) for z in range(LEVELS)], 'tiles')
