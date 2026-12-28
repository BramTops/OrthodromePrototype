// What a single passenger does: choose the next flight, queue, pay and arrive. Used by the systems that move passengers.
import { B } from './balance.ts';
import { distance, extraLayovers } from './rules.ts';
import type { Edge, Passenger, Queue, SimState, World } from './state.ts';

/** Expected hours until boarding when joining this queue now: half the time between departures, plus B.queueWeight of
 *  the time the scheduled seats need to clear the people ahead. (Seats, not measured passengers: a quiet connection is not a slow one.) */
export function waitHours(s: SimState, e: Edge): number {
  return 12 / e.freq + B.queueWeight * 24 * (s.queues.get(e.key)?.pax.length ?? 0) / e.seats;
}

/** The next flight with the earliest expected arrival, using the queues here as they are now; null = wait here. */
function choose(s: SimState, at: number, dest: number): Edge | null {
  const r = s.routing, n = r.nodes.length, node = r.nodeOf[at], d = r.nodeOf[dest], target = r.target[d * n + node];
  if (target === node) return null;
  const row = target * n, baseNode = r.base[row + node], edges = r.out[node], toIdx = r.outTo[node], queues = r.outQueue[node];
  const qw24 = B.queueWeight * 24;
  let best: Edge | null = null, h = Infinity;
  for (let j = 0; j < edges.length; j++) {
    const y = toIdx[j];
    if (r.base[row + y] >= baseNode) continue;
    const e = edges[j], q = queues[j];
    const v = 12 / e.freq + qw24 * (q ? q.pax.length : 0) / e.seats + e.h + r.eta[row + y];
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
    const r = s.routing, n = r.nodes.length, node = r.nodeOf[at], d = r.nodeOf[p.dest], target = r.target[d * n + node];
    const rest = r.km[target * n + r.nodeOf[to]] + (target === d ? 0 : distance(w, r.nodes[target], p.dest));
    part = km / (km + rest);
  }
  const paid = p.fare * part;
  p.fare -= paid;
  return paid;
}

let _recDay = NaN, _recDayR = 0, _recSameFade = 1, _recRateDays = 0;
const round4 = (x: number) => { const y = x * 1e4, r = Math.round(y); return Math.abs(y - r) < 0.499 ? r / 1e4 : +x.toFixed(4); };
const round2 = (x: number) => { const y = x * 1e2, r = Math.round(y); return Math.abs(y - r) < 0.499 ? r / 1e2 : +x.toFixed(2); };

/** Adds a finished journey to the statistics. */
function record(w: World, s: SimState, path: number[], born: number) {
  const end = path.length - 1, hours = (s.day - born) * 24, direct = distance(w, path[0], path[end]);
  let km = 0;
  for (let k = 0; k < end; k++) km += distance(w, path[k], path[k + 1]);
  s.flown += km;
  const rateDays = B.rateDays, extra = extraLayovers(end - 1, direct);
  if (extra) s.extraLayovers += extra / rateDays; else s.fairJourneys += 1 / rateDays;
  let key: string;
  if (end === 1) {
    const a = path[0], b = path[1];
    key = a < b ? `${a}-${b}` : `${b}-${a}`;
  } else if (end === 2) {
    const a = path[0], b = path[1], c = path[2];
    key = a < c ? `${a}-${b}-${c}` : `${c}-${b}-${a}`;
  } else if (path[0] < path[end]) {
    key = path.join('-');
  } else {
    key = String(path[end]);
    for (let k = end - 1; k >= 0; k--) key += '-' + path[k];
  }
  if (s.day !== _recDay || rateDays !== _recRateDays) {
    _recDay = s.day; _recRateDays = rateDays;
    _recDayR = +s.day.toFixed(3);
    _recSameFade = Math.exp((_recDayR - s.day) / rateDays);
  }
  const invRate = 1 / rateDays, j = s.journeys.get(key);
  if (j) {
    const fade = j[2] === _recDayR ? _recSameFade : Math.exp((j[2] - s.day) / rateDays);
    j[0] = round4(j[0] * fade + invRate);
    j[1] = round2(j[1] * fade + hours / rateDays);
    j[2] = _recDayR;
  } else {
    s.journeys.set(key, [round4(invRate), round2(hours / rateDays), _recDayR]);
  }
  const rec = s.records;
  if (km > (rec.km?.v ?? 0)) rec.km = { v: km, path, day: s.day };
  if (end - 1 > (rec.layovers?.v ?? 0)) rec.layovers = { v: end - 1, path, day: s.day };
  if (hours > (rec.hours?.v ?? 0)) rec.hours = { v: hours, path, day: s.day };
  if (end > 1) {
    const detour = km / direct;
    if (detour > (rec.detour?.v ?? 0)) rec.detour = { v: detour, path, day: s.day };
  }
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
