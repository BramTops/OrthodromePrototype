// Pure game rules shared by the Sim facade and the systems. No state of their own.
import { AIRCRAFT, B, RESEARCH, UPGRADE_EFFECT, type AircraftType, type UpgradeId } from './balance.ts';
import type { PlaneOp, PlaneStats, Queue, Route, SimState, World } from './state.ts';
import type { Airport } from './types.ts';

export function pairKey(a: number, b: number) { return a < b ? a * 100000 + b : b * 100000 + a; }

export function distance(w: World, a: number, b: number): number { return w.dist[a * w.airports.length + b]; }

/** How strongly an airport's catchment generates and attracts passengers. */
export function pull(a: Airport): number { return Math.pow(a.pop + B.popFloor, B.demandPopExp); }
/** 0..1: demand builds up after an airport opens, both outbound and inbound. */
export function ramp(s: SimState, i: number): number {
  return Math.min(1, B.rampStart + (1 - B.rampStart) * Math.max(0, s.day - (s.opened.get(i) ?? s.day)) / B.rampDays);
}
/** Passengers/day an airport generates once its demand has built up. */
export function spawnRate(w: World, s: SimState, i: number): number {
  return B.spawnK * pull(w.airports[i]) * Math.pow(1 + B.growthPerMonth, s.day / 30) * B.eraSpawn[s.era - 1];
}
/** Passengers/day that really appeared at `from` for `to` lately (measured; fades between passengers). */
export function appearing(w: World, s: SimState, from: number, to: number): number {
  const m = s.appeared.get(from * w.airports.length + to);
  return m ? m.rate * Math.exp((m.day - s.day) / B.rateDays) : 0;
}
/** How often `to` is picked as a destination from `from`, relative to other destinations. */
export function pickWeight(w: World, s: SimState, from: number, to: number): number {
  const d = distance(w, from, to);
  return pull(w.airports[to]) / (1 + d / B.decayKm[s.era - 1]) * Math.min(1, d / B.shortHaulKm);
}
export function fare(km: number): number { return B.fareBase + B.farePerKm * km; }
export function roundTrips(speed: number, km: number): number {
  return B.flyingHoursPerDay / (2 * (km / speed + B.boardingH));
}
export function aircraftType(id: string): AircraftType { return AIRCRAFT.find(t => t.id === id)!; }

export function planeStats(p: { type: string; upgrades: UpgradeId[] }): PlaneStats {
  const t = aircraftType(p.type);
  const s = { seats: t.seats, speed: t.speed, range: t.range, costPerKm: t.costPerKm, runway: t.runway };
  for (const u of p.upgrades) {
    const e = UPGRADE_EFFECT[u];
    s.seats *= e.seats ?? 1; s.speed *= e.speed ?? 1; s.range *= e.range ?? 1; s.costPerKm *= e.cost ?? 1;
  }
  s.seats = Math.round(s.seats);
  return s;
}

const size = (w: World, i: number) => (w.airports[i].large ? 'L' : 'M');
/** Planes that can be at airport i at the same time. */
export function gates(w: World, s: SimState, i: number): number { return s.gates.get(i) ?? B.gatesStart[size(w, i)]; }

/** Length of airport i's runway in metres. */
export function runway(w: World, s: SimState, i: number): number { return s.runways.get(i) ?? w.airports[i].runway; }

/** Where the current leg of a plane starts and ends. */
export const origin = (op: PlaneOp) => (op.dir ? op.b : op.a);
export const goal = (op: PlaneOp) => (op.dir ? op.a : op.b);
/** The airport where a plane takes a gate: where it stands, or where it is cleared to land. -1 = none. */
export const gateAt = (op: PlaneOp) => (op.mode === 'hold' ? -1 : op.mode !== 'fly' ? origin(op) : op.cleared ? goal(op) : -1);
/** Gates of airport i that are taken, by planes of which connections, the planes about to land on one (`used` includes them), and the planes holding for one. */
export function gateUse(s: SimState, i: number): { used: number; routes: Set<number>; landing: PlaneOp[]; holding: PlaneOp[] } {
  let used = 0;
  const routes = new Set<number>(), landing: PlaneOp[] = [], holding: PlaneOp[] = [];
  for (const op of s.planeOps.values()) {
    if (gateAt(op) === i) { used++; routes.add(op.route); if (op.mode === 'fly') landing.push(op); }
    else if (op.mode === 'hold' && goal(op) === i) holding.push(op);
  }
  return { used, routes, landing, holding };
}
/** Whether airport i has a gate for a plane that wants to land. A connection uses at most one gate per airport, even when
 *  others are free. First come, first served: one gate stays free for every other connection without a gate that has a
 *  plane longer in line (`since`; it may still have to finish its round). */
export function hasGate(w: World, s: SimState, i: number, op: PlaneOp): boolean {
  const { used, routes, holding } = gateUse(s, i), since = op.mode === 'hold' ? op.since! : Infinity;
  const before = new Set(holding.filter(o => o.since! < since).map(o => o.route));
  if (routes.has(op.route) || before.has(op.route)) return false;
  return gates(w, s, i) - used > [...before].filter(r => !routes.has(r)).length;
}
/** Share of a leg left at the holding pattern. */
export function holdShare(km: number): number { return Math.min(B.holdMaxShare, B.holdKm / km); }
export function queueSoft(w: World, s: SimState, i: number): number { return B.queueSoft[size(w, i)][(s.capLevel.get(i) ?? 1) - 1]; }

/** Some unlocked aircraft can fly a-b: range (with researched tanks) and both runways. */
export function canServe(w: World, s: SimState, types: AircraftType[], tanks: boolean, a: number, b: number): boolean {
  const d = distance(w, a, b), len = Math.min(runway(w, s, a), runway(w, s, b));
  return types.some(t => t.range * (tanks ? UPGRADE_EFFECT.tanks.range! : 1) >= d && t.runway <= len);
}
export function unlockedTypes(s: SimState): AircraftType[] {
  return AIRCRAFT.filter(t => t.id === 'sparrow' || RESEARCH.some(r => r.unlocksType === t.id && s.researched.has(r.id)));
}
/** Airports of these countries that are neither open nor announced and that an unlocked aircraft can reach from an open one.
 *  The first airport of a country is always its main one. */
export function openable(w: World, s: SimState, countries: Iterable<string>): number[] {
  const types = unlockedTypes(s), tanks = s.researched.has('tanks'), open = [...s.unlocked];
  const entered = new Set([...open, ...s.upcoming.map(u => u.i)].map(i => w.airports[i].cc));
  return [...countries].flatMap(cc => (w.airportsByCountry.get(cc) ?? []).slice(0, entered.has(cc) ? undefined : 1)).map(a => a.i)
    .filter(i => !s.unlocked.has(i) && !s.upcoming.some(u => u.i === i) && open.some(o => canServe(w, s, types, tanks, o, i)));
}
/** Countries the player can expand to now. */
export function eligibleCountries(w: World, s: SimState): Set<string> {
  return new Set(openable(w, s, [...w.airportsByCountry.keys()].filter(cc => !s.ownedCountries.has(cc))).map(i => w.airports[i].cc));
}

/** 'over' = above its soft cap, 'drain' = for so long that it costs reputation. */
export function queueLevel(q: Queue, soft: number): 'ok' | 'over' | 'drain' {
  return q.pax.length <= soft ? 'ok' : q.over < B.overflowGraceDays ? 'over' : 'drain';
}
/** How far an overflow clock is towards costing reputation ('over'), or from there towards the full loss speed ('drain'), 0..1. */
export function overflowShare(over: number, level: 'over' | 'drain'): number {
  return Math.max(0, Math.min(1, level === 'over' ? over / B.overflowGraceDays : (over - B.overflowGraceDays) / B.repRampDays));
}
/** Every queue, including the people waiting without a connection. */
export function allQueues(s: SimState): Queue[] { return [...s.queues.values(), ...s.unrouted.values()]; }

/** Connected groups of airports: airport -> group, and the size of each group. */
export function groups(open: Iterable<number>, links: { a: number; b: number }[]): { of: Map<number, number>; size: Map<number, number> } {
  const next = new Map<number, number[]>([...open].map(i => [i, []]));
  for (const l of links) { next.get(l.a)?.push(l.b); next.get(l.b)?.push(l.a); }
  const of = new Map<number, number>(), size = new Map<number, number>();
  for (const root of next.keys()) {
    if (of.has(root)) continue;
    const todo = [root];
    of.set(root, root);
    let n = 0;
    while (todo.length) {
      const x = todo.pop()!;
      n++;
      for (const y of next.get(x)!) if (next.has(y) && !of.has(y)) { of.set(y, root); todo.push(y); }
    }
    size.set(root, n);
  }
  return { of, size };
}
/** The score: airports in the largest connected group (owner: the main network is the largest one, not the home airport's). */
export function mainSize(size: Map<number, number>): number {
  let max = 0;
  for (const n of size.values()) max = Math.max(max, n);
  return max > 1 ? max : 0;
}
/** A connection operates when it has planes and both its airports are open. */
export function operates(s: SimState, r: Route): boolean { return r.planes.length > 0 && s.unlocked.has(r.a) && s.unlocked.has(r.b); }

/** The run's only source of randomness (mulberry32): seeded from SimState.seed, state kept in SimState.rng so copies and replays match. */
export function random(s: SimState): number {
  let t = (s.rng = (s.rng + 0x6D2B79F5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
