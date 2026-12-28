// What a single passenger does: choose the next flight, queue, pay and arrive. Used by the systems that move passengers.
import { B } from './balance.ts';
import { distance, extraLayovers } from './rules.ts';
import type { Edge, Passenger, Queue, RecordId, SimState, World } from './state.ts';

/** Expected hours until boarding when joining this queue now: half the time between departures, plus B.queueWeight of
 *  the time the scheduled seats need to clear the people ahead. (Seats, not measured passengers: a quiet connection is not a slow one.) */
export function waitHours(s: SimState, e: Edge): number {
  return 12 / e.freq + B.queueWeight * 24 * (s.queues.get(e.key)?.pax.length ?? 0) / e.seats;
}

/** Index of `at` and the airport to head for, in the routing tables. */
function lookup(s: SimState, at: number, dest: number) {
  const r = s.routing, node = r.index.get(at)!, d = r.index.get(dest)!;
  return { node, d, target: r.target[d * r.nodes.length + node] };
}

/** The next flight with the earliest expected arrival, using the queues here as they are now; null = wait here. */
function choose(s: SimState, at: number, dest: number): Edge | null {
  const r = s.routing, { node, target } = lookup(s, at, dest), row = target * r.nodes.length;
  let best: Edge | null = null, h = Infinity;
  if (target !== node) for (const e of r.out[node]) {
    const y = r.index.get(e.to)!;
    if (r.base[row + y] >= r.base[row + node]) continue;
    const v = waitHours(s, e) + e.h + r.eta[row + y];
    if (v < h) { h = v; best = e; }
  }
  return best;
}

/** Joins the queue for the next flight, or the one without a connection. */
export function enqueue(w: World, s: SimState, at: number, p: Passenger): Queue {
  const e = choose(s, at, p.dest);
  let q = e ? s.queues.get(e.key) : s.unrouted.get(at);
  if (!q) s.unrouted.set(at, q = { at, pax: [], joined: 0, over: 0 });
  q.pax.push(p);
  return q;
}
/** As enqueue, for somebody new at this airport: also counts towards the queue's measured arrivals. */
export function join(w: World, s: SimState, at: number, p: Passenger) { enqueue(w, s, at, p).joined += 1 / B.rateDays; }

/** What the passenger pays for the leg at -> to: the unpaid fare in proportion to the leg's share of the way left. The
 *  last leg takes all of it, so everybody pays exactly the direct fare and detours earn nothing. */
export function payLeg(w: World, s: SimState, p: Passenger, at: number, to: number, km: number): number {
  let part = 1;
  if (to !== p.dest) {
    const r = s.routing, { d, target } = lookup(s, at, p.dest);
    const rest = r.km[target * r.nodes.length + r.index.get(to)!] + (target === d ? 0 : distance(w, r.nodes[target], p.dest));
    part = km / (km + rest);
  }
  const paid = p.fare * part;
  p.fare -= paid;
  return paid;
}

/** Adds a finished journey to the statistics. */
function record(w: World, s: SimState, path: number[], born: number) {
  const end = path.length - 1, hours = (s.day - born) * 24, direct = distance(w, path[0], path[end]);
  let km = 0;
  for (let k = 0; k < end; k++) km += distance(w, path[k], path[k + 1]);
  s.flown += km;
  const extra = extraLayovers(end - 1, direct);
  if (extra) s.extraLayovers += extra / B.rateDays; else s.fairJourneys += 1 / B.rateDays;
  const key = (path[0] < path[end] ? path : [...path].reverse()).join('-'), j = s.journeys.get(key);
  const [rate, sum, day] = j ?? [0, 0, s.day], fade = Math.exp((day - s.day) / B.rateDays);
  s.journeys.set(key, [+(rate * fade + 1 / B.rateDays).toFixed(4), +(sum * fade + hours / B.rateDays).toFixed(2), +s.day.toFixed(3)]);
  const best = (id: RecordId, v: number) => { if (v > (s.records[id]?.v ?? 0)) s.records[id] = { v, path, day: s.day }; };
  best('km', km); best('layovers', end - 1); best('hours', hours);
  if (end > 1) best('detour', km / direct);
}

/** Everybody gets off: gone when this is their destination, otherwise back in a queue. */
export function deboard(w: World, s: SimState, at: number, pax: Passenger[]) {
  for (const p of pax) {
    if (p.path && p.path.at(-1) !== at) p.path.push(at); // the same airport: their plane was moved or sold before it left
    if (p.dest === at) {
      s.delivered.total++; s.delivered.rate += 1 / B.rateDays;
      if (p.path) record(w, s, p.path, p.born!);
      continue;
    }
    p.queuedAt = s.day;
    join(w, s, at, p);
  }
}
