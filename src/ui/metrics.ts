// Real-time values of the bars, with their lowest and highest value over the last minutes and a 60-second trend. UI only;
// the sim keeps just the company figures (systems/history.ts). Sampled from the game loop, also while paused (values then hold steady).
import type { Sim } from '../sim/sim';

export const SAMPLE_MS = 200;
const RANGE_MS = 180_000; // owner: 3 real minutes
const QUEUE_RANGE_MS = 60_000; // owner: the marks of queue bars must let go of an old peak sooner
const TREND_MS = 60_000;
const RECENT_MS = 5_000; // "now" side of the trend, smoothed over a few samples
const BUCKET_MS = 1_000; // samples are merged per second, keeping their extremes

const STRIDE = 4; // start time, min, max, last
const hist = new Map<string, number[]>(); // flat buckets, oldest first
let lastSeen = 0;

function push(key: string, now: number, v: number) {
  let h = hist.get(key);
  if (!h) hist.set(key, h = []);
  const b = h.length - STRIDE;
  if (b >= 0 && now - h[b] < BUCKET_MS) {
    h[b + 1] = Math.min(h[b + 1], v); h[b + 2] = Math.max(h[b + 2], v); h[b + 3] = v;
    return;
  }
  h.push(now, v, v, v);
  let cut = 0;
  while (h[cut] < now - RANGE_MS) cut += STRIDE;
  if (cut) h.splice(0, cut);
}

/** Records the current raw value of every bar. */
export function sample(sim: Sim, now: number) {
  lastSeen = now;
  push('reputation', now, sim.reputation);
  for (const r of sim.routes) {
    const m = sim.routeResult(r.id);
    push(`r${r.id}.thr`, now, m.pax);
    push(`r${r.id}.profit`, now, m.profit);
  }
  for (const i of sim.unlocked) {
    const alone = sim.stranded(i).n, soft = sim.queueSoft(i);
    let q = alone, max = alone ? soft : 0, demand = 0, pax = 0;
    for (const o of sim.outgoing(i)) {
      q += o.queue; max += soft; demand += o.demand; pax += sim.routeResult(o.route).pax;
      push(`c${o.route}.${i}.queue`, now, o.queue);
    }
    push(`u${i}.queue`, now, alone);
    push(`a${i}.queue`, now, q);
    push(`a${i}.max`, now, max);
    push(`a${i}.demand`, now, demand);
    push(`a${i}.pax`, now, pax);
  }
  for (const p of sim.planes) {
    const m = sim.planeResult(p.id);
    push(`p${p.id}.load`, now, m.load * sim.planeStats(p).seats); // travellers per departure
    push(`p${p.id}.profit`, now, m.profit);
  }
  for (const [k, h] of hist) if (h[h.length - STRIDE] < now - RANGE_MS) hist.delete(k); // gone entities
}

/** Latest value; `fallback` before the first sample. */
export function cur(key: string, fallback = 0): number {
  const h = hist.get(key);
  return h ? h[h.length - 1] : fallback;
}

/** Lowest and highest value over the last `minutes`. Queues: shorter, and `min` is the average of the lowest quarter,
 *  because every boarding empties the queue and the true minimum would stay at 0 (owner). */
export function range(key: string): { min: number; max: number; minutes: number } | null {
  const h = hist.get(key);
  if (!h) return null;
  const queue = key.endsWith('.queue'), ms = queue ? QUEUE_RANGE_MS : RANGE_MS, lows: number[] = [];
  let max = -Infinity;
  for (let k = h.length - STRIDE; k >= 0 && (max === -Infinity || h[k] >= lastSeen - ms); k -= STRIDE) { lows.push(h[k + 1]); max = Math.max(max, h[k + 2]); }
  const low = lows.sort((a, b) => a - b).slice(0, queue ? Math.ceil(lows.length / 4) : 1), min = low.reduce((t, x) => t + x, 0) / low.length;
  return { min, max, minutes: ms / 60_000 };
}

/** -1 / 0 / 1: shrinking, steady or growing over the last 60 seconds. Steady = moved less than 2% of the bar's scale. */
export function trend(key: string, scale: number): -1 | 0 | 1 {
  const h = hist.get(key);
  if (!h) return 0;
  let old = 0, s = 0, n = 0;
  while (old < h.length - STRIDE && h[old] < lastSeen - TREND_MS) old += STRIDE;
  for (let k = h.length - STRIDE; k >= 0 && (!n || h[k] >= lastSeen - RECENT_MS); k -= STRIDE) { s += h[k + 3]; n++; }
  const d = s / n - h[old + 3];
  return Math.abs(d) < 0.02 * Math.max(scale, 1e-9) ? 0 : d > 0 ? 1 : -1;
}
