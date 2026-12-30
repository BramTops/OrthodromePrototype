// Pure game rules shared by the Sim facade and the systems. No state of their own.
import { AIRCRAFT, B, RESEARCH, UPGRADE_EFFECT, type AircraftType, type AirportUpgrade, type Perk, type UpgradeId } from './balance.ts';
import type { PlaneOp, PlaneStats, Queue, Route, SimState, World } from './state.ts';
import type { Airport } from './types.ts';

export function pairKey(a: number, b: number) { return a < b ? a * 100000 + b : b * 100000 + a; }

export function distance(w: World, a: number, b: number): number { return w.dist[a * w.airports.length + b]; }

/** How strongly an airport's catchment generates and attracts passengers. */
export function pull(a: Airport): number { return Math.pow(a.pop + B.popFloor, B.demandPopExp); }
/** 0..1: demand builds up after an airport opens, both outbound and inbound. */
export function ramp(s: SimState, i: number, ahead = 0): number {
  return Math.min(1, B.rampStart + (1 - B.rampStart) * Math.max(0, s.day + ahead - (s.opened.get(i) ?? s.day)) / B.rampDays);
}
/** Passengers/day an airport generates once its demand has built up. */
export function spawnRate(w: World, s: SimState, i: number): number {
  return B.spawnK * pull(w.airports[i]) * s.appeal * speedDemand(airSpeed(s, i));
}
/** Speed of the planes at airport i as travellers know it. */
export function airSpeed(s: SimState, i: number): number { return s.airSpeed.get(i) ?? B.baseSpeed; }
/** Demand multiplier of planes that fly this fast. */
export function speedDemand(speed: number): number { return Math.pow(speed / B.baseSpeed, B.speedExp); }
/** Average speed of the planes operating at each airport. Every plane counts the same, so swapping one for a faster one always raises it. */
export function planeSpeeds(s: SimState): Map<number, number> {
  const planes = new Map(s.planes.map(p => [p.id, p])), sum = new Map<number, [speed: number, n: number]>();
  for (const r of s.routes) if (operates(s, r)) for (const id of r.planes) for (const i of [r.a, r.b]) {
    const x = sum.get(i) ?? [0, 0];
    sum.set(i, [x[0] + planeStats(planes.get(id)!).speed, x[1] + 1]);
  }
  return new Map([...sum].map(([i, [v, n]]) => [i, v / n]));
}
/** Demand multiplier of everything researched. */
export function researchDemand(s: SimState): number { return RESEARCH.reduce((t, r) => t + (s.researched.has(r.id) ? r.demand ?? 0 : 0), 1); }
/** Demand multiplier of the market on a day. */
export function market(day: number): number { const [rise, days, slope] = B.market; return 1 + rise * (1 - Math.exp(-day / days)) + slope * day; }

const perks = new WeakMap<Set<string>, { n: number; by: Partial<Record<Perk, number>> }>(); // asked for every queue and plane every tick
/** Multiplier that research gives for one thing. */
export function perk(s: SimState, p: Perk): number {
  let c = perks.get(s.researched);
  if (c?.n !== s.researched.size) { // research is never lost
    perks.set(s.researched, c = { n: s.researched.size, by: {} });
    for (const r of RESEARCH) if (s.researched.has(r.id)) for (const [k, v] of Object.entries(r.perks ?? {}) as [Perk, number][]) c.by[k] = (c.by[k] ?? 1) * v;
  }
  return c.by[p] ?? 1;
}
const OPENS: Record<AirportUpgrade, (typeof RESEARCH)[number][]> = {
  gates: RESEARCH.filter(r => r.opens?.gates).sort((x, y) => x.opens!.gates! - y.opens!.gates!),
  queue: RESEARCH.filter(r => r.opens?.queue).sort((x, y) => x.opens!.queue! - y.opens!.queue!),
  runway: RESEARCH.filter(r => r.opens?.runway).sort((x, y) => x.opens!.runway! - y.opens!.runway!),
};
/** The technology still needed to improve an airport up to `value`; undefined when it is possible now. */
export function missingTech(s: SimState, kind: AirportUpgrade, value: number) {
  if (value <= 0) return undefined;
  let need: (typeof RESEARCH)[number] | undefined;
  for (const r of OPENS[kind]) {
    if (r.opens![kind]! < value) continue;
    if (s.researched.has(r.id)) return undefined;
    need ??= r;
  }
  return need;
}
/** Hours a plane with this many seats stands at a gate. */
export function turnaround(s: SimState, seats: number): number { return (B.boardingH + B.boardingSeatH * Math.max(0, seats - 60)) * perk(s, 'turnaround'); }
/** Relief crew of one flight; 0 when it fits in one shift. */
export function crewCost(p: { seats: number; speed: number }, km: number): number { return B.crewPerSeatH * p.seats * Math.max(0, km / p.speed - B.crewShiftH); }
/** What one flight costs: flying, the landing fee and the relief crew. */
export function flightCost(s: SimState, p: { seats: number; speed: number; costPerKm: number; landingFee: number }, km: number): number { return km * p.costPerKm * perk(s, 'cost') + p.landingFee + crewCost(p, km); }
/** Days a queue may overflow before it costs reputation. */
export function graceDays(s: SimState): number { return B.overflowGraceDays * perk(s, 'grace'); }
/** Passengers/day that really appeared at `from` for `to` lately (measured; fades between passengers). */
export function appearing(w: World, s: SimState, from: number, to: number): number {
  const m = s.appeared.get(from * w.airports.length + to);
  return m ? m.rate * Math.exp((m.day - s.day) / B.rateDays) : 0;
}
/** How often `to` is picked as a destination from `from`, relative to other destinations. */
export function pickWeight(w: World, s: SimState, from: number, to: number): number {
  const d = distance(w, from, to);
  return pull(w.airports[to]) / (1 + d / (B.decayKm * airSpeed(s, from) / B.baseSpeed)) * Math.min(1, d / B.shortHaulKm);
}
export function fare(km: number): number { return B.fareBase + B.farePerKm * km; }
/** Per day; `ground` = hours per stop. */
export function roundTrips(speed: number, km: number, ground = B.boardingH): number {
  return B.flyingHoursPerDay / (2 * (km / speed + ground));
}
const AIRCRAFT_BY_ID = new Map(AIRCRAFT.map(t => [t.id, t]));
export function aircraftType(id: string): AircraftType { return AIRCRAFT_BY_ID.get(id)!; }

const STATS_CACHE = new Map<string, PlaneStats[]>();
const UPGRADE_BIT: Record<UpgradeId, number> = { cabin: 1, tuning: 2, tanks: 4 };
export function planeStats(p: { type: string; upgrades: UpgradeId[] }): PlaneStats {
  let mask = 0;
  for (let i = 0; i < p.upgrades.length; i++) mask |= UPGRADE_BIT[p.upgrades[i]];
  let table = STATS_CACHE.get(p.type);
  if (!table) STATS_CACHE.set(p.type, table = new Array(8));
  let s = table[mask];
  if (!s) {
    const t = AIRCRAFT_BY_ID.get(p.type)!;
    s = { seats: t.seats, speed: t.speed, range: t.range, costPerKm: t.costPerKm, landingFee: t.landingFee, runway: t.runway };
    if (mask & 1) s.seats *= UPGRADE_EFFECT.cabin.seats!;
    if (mask & 2) s.speed *= UPGRADE_EFFECT.tuning.speed!;
    if (mask & 4) s.range *= UPGRADE_EFFECT.tanks.range!;
    s.seats = Math.round(s.seats);
    table[mask] = s;
  }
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
const _gateRoutes = new Set<number>(), _gateBefore = new Set<number>();
/** Whether airport i has a gate for a plane that wants to land. A connection uses at most one gate per airport, even when
 *  others are free. First come, first served: one gate stays free for every other connection without a gate that has a
 *  plane longer in line (`since`; it may still have to finish its round). */
export function hasGate(w: World, s: SimState, i: number, op: PlaneOp): boolean {
  const since = op.mode === 'hold' ? op.since! : Infinity;
  let used = 0;
  _gateRoutes.clear();
  _gateBefore.clear();
  for (const o of s.planeOps.values()) {
    if (gateAt(o) === i) {
      if (o.route === op.route) return false;
      used++;
      _gateRoutes.add(o.route);
    } else if (o.mode === 'hold' && goal(o) === i && o.since! < since) {
      if (o.route === op.route) return false;
      _gateBefore.add(o.route);
    }
  }
  const free = gates(w, s, i) - used;
  if (free <= 0) return false;
  if (_gateBefore.size === 0) return true;
  let wait = 0;
  for (const r of _gateBefore) if (!_gateRoutes.has(r)) wait++;
  return free > wait;
}
/** Share of a leg left at the holding pattern. */
export function holdShare(km: number): number { return Math.min(B.holdMaxShare, B.holdKm / km); }
export function queueSoft(w: World, s: SimState, i: number): number { return queueSoftAt(w, s, i, s.capLevel.get(i) ?? 1); }
/** The same at queue level `level`. */
export function queueSoftAt(w: World, s: SimState, i: number, level: number): number { return Math.round(B.queueSoft[size(w, i)][level - 1] * perk(s, 'queue')); }

/** Some unlocked aircraft can fly a-b: range (with researched tanks) and both runways. */
export function canServe(w: World, s: SimState, types: AircraftType[], tanks: boolean, a: number, b: number): boolean {
  const d = distance(w, a, b), len = Math.min(runway(w, s, a), runway(w, s, b));
  return types.some(t => t.range * (tanks ? UPGRADE_EFFECT.tanks.range! : 1) >= d && t.runway <= len);
}
const types = new WeakMap<Set<string>, { n: number; list: AircraftType[] }>(); // as `perks`
export function unlockedTypes(s: SimState): AircraftType[] {
  let c = types.get(s.researched);
  if (c?.n !== s.researched.size) types.set(s.researched, c = { n: s.researched.size, list: AIRCRAFT.filter(t => t.id === 'sparrow' || RESEARCH.some(r => r.unlocksType === t.id && s.researched.has(r.id))) });
  return c.list;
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
export function queueLevel(s: SimState, q: Queue, soft: number): 'ok' | 'over' | 'drain' {
  return q.pax.length <= soft ? 'ok' : q.over < graceDays(s) ? 'over' : 'drain';
}
/** How far an overflow clock is towards costing reputation ('over'), or from there towards the full loss speed ('drain'), 0..1. */
export function overflowShare(s: SimState, over: number, level: 'over' | 'drain'): number {
  return Math.max(0, Math.min(1, level === 'over' ? over / graceDays(s) : (over - graceDays(s)) / B.repRampDays));
}
/** Layovers more than travellers accept for this direct distance. */
export function extraLayovers(layovers: number, km: number): number { return Math.max(0, layovers - 1 - Math.floor(km / B.fairLayoverKm)); }
/** Reputation gained by journeys with a fair number of layovers, and lost to those with more, points/day. */
export function journeyRep(s: SimState): { gain: number; loss: number } {
  const n = Math.max(1, s.delivered.rate);
  return { gain: B.repFair * s.fairJourneys / n, loss: B.repLayover * perk(s, 'drain') * s.extraLayovers / n };
}
/** Reputation lost to sustained overflow, points/day per airport, and the queue that has lasted longest (its connection; undefined = people without one). */
export function queueLoss(w: World, s: SimState): Map<number, { loss: number; route?: number }> {
  const worst = new Map<number, { over: number; route?: number }>();
  const add = (q: Queue, route?: number) => { if (queueLevel(s, q, queueSoft(w, s, q.at)) === 'drain' && q.over > (worst.get(q.at)?.over ?? 0)) worst.set(q.at, { over: q.over, route }); };
  for (const [key, q] of s.queues) add(q, key >> 1);
  for (const q of s.unrouted.values()) add(q);
  return new Map([...worst].map(([i, { over, route }]) => [i, { route, loss: B.repDrain * perk(s, 'drain') * (B.repDrainStart + (1 - B.repDrainStart) * overflowShare(s, over, 'drain')) }]));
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
