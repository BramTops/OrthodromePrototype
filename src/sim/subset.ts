// Per-run airport subset: each country gets its main airport (the first that fits) plus a seeded, spaced-out selection of the rest.
import { distanceKm, type Airport } from './types.ts';

// Up to 3 airports per country get the looser ANY_KM spacing, so more countries can hand out the 3 starting airports.
// ANY_KM holds between all airports, also across borders, so map icons never overlap at the closest zoom. It wins over the 3:
// small countries can end up with fewer airports, or none.
const MIN_KM = 200, MIN_PER_COUNTRY = 3, ANY_KM = 75;
// Well-known hubs replace every other airport within ANY_KM. Hand-picked where catchment alone favours a lesser neighbour (RTM over AMS).
const HUBS = new Set(['AMS', 'BKK', 'CDG', 'CGK', 'DFW', 'DTW', 'EZE', 'GIG', 'GRU', 'IAD', 'IAH', 'ICN', 'IKA', 'IST', 'JFK', 'KIX', 'LAX', 'MAN', 'ORD', 'PVG', 'SFO', 'SVO', 'TPE']);
// The airport a country opens first: its capital's, listed where that is not the one with the largest catchment (NAP over FCO). At most one per country; also a hub.
// Capitals without an airport in airports.json (Canberra, Bern) or too close to another capital (Brazzaville) fall back to the largest.
const MAIN = new Set(['ABV', 'AMM', 'AUH', 'BER', 'BSB', 'CMB', 'DAM', 'DEL', 'ESB', 'FCO', 'FIH', 'GCM', 'HAN', 'IAD', 'ISB', 'JUB', 'KEF', 'KUL', 'LCA', 'NOU', 'NQZ', 'NSI', 'NYT', 'OTP', 'PBM', 'PEK', 'PLS', 'PRG', 'RBA', 'ROB', 'SDQ', 'SUV', 'SVO', 'TRW', 'UIO', 'VLI', 'WAW', 'WDH', 'WLG', 'YOW']);
// Too well known to leave to chance: in every run, although the country's capital opens first.
const ALWAYS = new Set(['AKL', 'ALA', 'CMN', 'DLA', 'DXB', 'FRA', 'GRU', 'IST', 'JFK', 'KHI', 'LOS', 'NAN', 'RGN', 'SGN', 'YYZ']);
const isHub = (a: Airport) => HUBS.has(a.iata) || MAIN.has(a.iata);

/** Main airport of a country first, then by size. */
export const bySize = (a: Airport, b: Airport) => +MAIN.has(b.iata) - +MAIN.has(a.iata) || b.pop - a.pop || +b.large - +a.large || (a.iata < b.iata ? -1 : 1);

/** Returns the IATA codes enabled for this run; deterministic from seed (mulberry32, same as rules.ts random). */
export function pickAirports(airports: Airport[], seed: number): string[] {
  let rng = seed | 0;
  const rand = () => {
    let t = (rng = (rng + 0x6D2B79F5) | 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const hubs = airports.filter(isHub);
  const pool = airports.filter(a => isHub(a) || hubs.every(h => distanceKm(a, h) >= ANY_KM)).sort(bySize);
  const byCc = new Map<string, Airport[]>();
  for (const a of pool) byCc.set(a.cc, [...(byCc.get(a.cc) ?? []), a]);
  const all: Airport[] = [];
  const fits = (a: Airport) => all.every(b => distanceKm(a, b) >= ANY_KM);
  // Main airports first, so a neighbour's minor airport never blocks a country's main one.
  const main = new Map<string, Airport>();
  for (const a of pool) if (!main.has(a.cc) && fits(a)) { main.set(a.cc, a); all.push(a); }
  const always = pool.filter(a => ALWAYS.has(a.iata) && fits(a));
  all.push(...always);
  for (const cc of [...byCc.keys()].sort()) {
    const top = main.get(cc);
    if (!top) continue;
    const rest = byCc.get(cc)!.filter(a => a !== top), on = [top, ...always.filter(a => a.cc === cc)];
    const add = (a: Airport) => { on.push(a); all.push(a); };
    // Fisher-Yates over the size-sorted list, so the order only depends on the seed.
    for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
    for (const a of rest) if (on.every(b => distanceKm(a, b) >= MIN_KM) && fits(a)) add(a);
    for (const a of byCc.get(cc)!) if (on.length < MIN_PER_COUNTRY && !on.includes(a) && fits(a)) add(a);
  }
  return all.map(a => a.iata);
}
