"""Convert raw OurAirports + Natural Earth downloads into compact game JSON.

Usage: python -I scripts/build_data.py <raw_dir> <out_dir>
"""
import csv, json, math, os, shutil, sys
from collections import defaultdict

RAW, OUT = sys.argv[1], sys.argv[2]
MAX_AIRPORTS = 1400  # gameplan: major + regional, about 1,000-1,500
CATCHMENT_KM = 100
MIN_POP_M = 0.05  # floor so remote airports still have some demand


def hav(lat1, lon1, lat2, lon2):
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 6371 * 2 * math.asin(math.sqrt(a))


# Runways: longest open runway per airport, metres
runway = defaultdict(float)
with open(os.path.join(RAW, 'runways.csv'), encoding='utf-8') as f:
    for r in csv.DictReader(f):
        if r['closed'] == '1' or not r['length_ft']:
            continue
        try:
            runway[r['airport_ref']] = max(runway[r['airport_ref']], float(r['length_ft']) * 0.3048)
        except ValueError:
            pass

# Airports: scheduled large + medium with IATA code
cands = []
with open(os.path.join(RAW, 'airports.csv'), encoding='utf-8') as f:
    for r in csv.DictReader(f):
        if r['type'] not in ('large_airport', 'medium_airport') or r['scheduled_service'] != 'yes' or not r['iata_code']:
            continue
        cands.append({
            'iata': r['iata_code'], 'name': r['name'], 'city': r['municipality'] or '',
            'cc': r['iso_country'], 'lat': round(float(r['latitude_deg']), 4), 'lon': round(float(r['longitude_deg']), 4),
            'large': r['type'] == 'large_airport', 'runway': round(runway.get(r['id'], 0)) or 2000,
        })

# Catchment: each populated place splits its population equally over airports within CATCHMENT_KM
grid = defaultdict(list)
for i, a in enumerate(cands):
    grid[(int(a['lat']), int(a['lon']))].append(i)
pop = [0.0] * len(cands)
with open(os.path.join(RAW, 'places.geojson'), encoding='utf-8') as f:
    places = json.load(f)['features']
for p in places:
    pr = {k.lower(): v for k, v in p['properties'].items()}
    lat, lon, pm = pr['latitude'], pr['longitude'], pr.get('pop_max') or 0
    if pm <= 0:
        continue
    near = []
    for dy in (-1, 0, 1):
        for dx in (-2, -1, 0, 1, 2):
            for i in grid.get((int(lat) + dy, int(lon) + dx), ()):
                d = hav(lat, lon, cands[i]['lat'], cands[i]['lon'])
                if d <= CATCHMENT_KM:
                    # Closer and OurAirports-'large' airports get a bigger share (equal split overrated small fields)
                    near.append((i, (3 if cands[i]['large'] else 1) / (d + 20) ** 1.5))
    total = sum(w for _, w in near)
    for i, w in near:
        pop[i] += pm * w / total
for i, a in enumerate(cands):
    a['pop'] = round(max(MIN_POP_M, pop[i] / 1e6), 3)

# OurAirports marks most scheduled airports 'large'; game size class also needs a big catchment
LARGE_MIN_POP_M = 1.5

# Selection: all large, the biggest airport of every country, then medium by catchment
chosen = {i for i, a in enumerate(cands) if a['large']}
best = {}
for i, a in enumerate(cands):
    if a['cc'] not in best or a['pop'] > cands[best[a['cc']]]['pop']:
        best[a['cc']] = i
chosen |= set(best.values())
for i in sorted(range(len(cands)), key=lambda i: -cands[i]['pop']):
    if len(chosen) >= MAX_AIRPORTS:
        break
    chosen.add(i)
airports = sorted((cands[i] for i in chosen), key=lambda a: a['iata'])
for a in airports:
    a['large'] = a['large'] and a['pop'] >= LARGE_MIN_POP_M

# Countries: Natural Earth 50m, coordinates rounded to 2 decimals
with open(os.path.join(RAW, 'countries.geojson'), encoding='utf-8') as f:
    feats = json.load(f)['features']
countries = {}
for ft in feats:
    pr = ft['properties']
    cc = pr.get('ISO_A2_EH') if pr.get('ISO_A2_EH') not in (None, '-99') else pr.get('ISO_A2')
    if not cc or cc == '-99':
        continue
    g = ft['geometry']
    polys = g['coordinates'] if g['type'] == 'MultiPolygon' else [g['coordinates']]
    rings = [[[round(x, 2), round(y, 2)] for x, y in ring] for poly in polys for ring in poly]
    c = countries.setdefault(cc, {'cc': cc, 'name': pr.get('NAME') or cc, 'pop': 0, 'rings': []})
    c['pop'] = round(c['pop'] + (pr.get('POP_EST') or 0) / 1e6, 2)
    c['rings'] += rings
for a in airports:  # territories without a Natural Earth shape still need an entry
    if a['cc'] not in countries:
        countries[a['cc']] = {'cc': a['cc'], 'name': a['cc'], 'pop': 0.1, 'rings': []}

os.makedirs(OUT, exist_ok=True)
with open(os.path.join(OUT, 'airports.json'), 'w', encoding='utf-8') as f:
    json.dump(airports, f, ensure_ascii=False, separators=(',', ':'))
with open(os.path.join(OUT, 'countries.json'), 'w', encoding='utf-8') as f:
    json.dump(list(countries.values()), f, ensure_ascii=False, separators=(',', ':'))
shutil.copyfile(os.path.join(RAW, 'earth.jpg'), os.path.join(OUT, 'earth.jpg'))
print(f'candidates {len(cands)}, airports {len(airports)} (large {sum(a["large"] for a in airports)}), countries {len(countries)}')
