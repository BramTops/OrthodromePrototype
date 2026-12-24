// Expected travel times between all open airports. The schedule part and the targets only change with the network; the
// estimates with queues are refreshed round-robin. Waiting people only choose again when the network changes.
import { distance } from '../rules.ts';
import { enqueue, waitHours } from '../passengers.ts';
import type { SystemDef } from '../scheduler.ts';
import type { Edge, Env, Passenger, Routing, SimState } from '../state.ts';

/** Expected hours and km to target `t` for every node that can reach it, from the target outwards. */
function refresh(s: SimState, r: Routing, t: number) {
  const n = r.nodes.length, row = t * n;
  for (let k = 0; k < n; k++) {
    const x = r.order[row + k];
    if (x < 0) break;
    if (x === t) { r.eta[row + x] = r.km[row + x] = 0; continue; }
    let best = Infinity, km = 0;
    for (const e of r.out[x]) {
      const y = r.index.get(e.to)!;
      if (r.base[row + y] >= r.base[row + x]) continue;
      const h = waitHours(s, e) + e.h + r.eta[row + y];
      if (h < best) { best = h; km = e.km + r.km[row + y]; }
    }
    r.eta[row + x] = best; r.km[row + x] = km;
  }
}

/** Dijkstra from target `t` (both directions of a connection take equally long). */
function schedule(r: Routing, t: number) {
  const n = r.nodes.length, row = t * n, done = new Uint8Array(n);
  const heap: [number, number][] = [[0, t]];
  r.base[row + t] = 0;
  let count = 0;
  while (heap.length) {
    const [h, x] = heap[0], last = heap.pop()!;
    if (heap.length) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= heap.length) break;
        if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++;
        if (heap[c][0] >= last[0]) break;
        heap[i] = heap[c]; i = c;
      }
      heap[i] = last;
    }
    if (done[x]) continue;
    done[x] = 1;
    r.order[row + count++] = x;
    for (const e of r.out[x]) {
      const y = r.index.get(e.to)!, v = h + e.h + 12 / e.freq;
      if (v >= r.base[row + y]) continue;
      r.base[row + y] = v;
      let i = heap.length;
      heap.push([v, y]);
      while (i) {
        const p = (i - 1) >> 1;
        if (heap[p][0] <= v) break;
        heap[i] = heap[p]; i = p;
      }
      heap[i] = [v, y];
    }
  }
}

export const routing: SystemDef<Env> = {
  id: 'routing',
  on: ['graph'],
  every: 0.25,
  slices: 6,
  run({ world, state: s }, ctx) {
    if (ctx.slice !== null) {
      for (let t = ctx.slice; t < s.routing.nodes.length; t += ctx.slices) refresh(s, s.routing, t);
      return;
    }
    const nodes = [...s.unlocked], n = nodes.length;
    const r: Routing = s.routing = {
      nodes, index: new Map(nodes.map((a, k) => [a, k])), out: nodes.map((): Edge[] => []),
      target: new Int32Array(n * n), base: new Float32Array(n * n).fill(Infinity),
      eta: new Float32Array(n * n).fill(Infinity), km: new Float32Array(n * n), order: new Int32Array(n * n).fill(-1),
    };
    for (const e of s.edges) r.out[r.index.get(e.from)!].push(e);
    for (let t = 0; t < n; t++) { schedule(r, t); refresh(s, r, t); }
    // No connection to the destination: head for the airport of the own group that lies closest to it
    const group = nodes.map(a => s.groups.of.get(a)!);
    for (let d = 0; d < n; d++) {
      const near = new Map<number, number>([[group[d], d]]);
      const km = (x: number) => distance(world, nodes[x], nodes[d]);
      for (let x = 0; x < n; x++) {
        const f = near.get(group[x]);
        if (f === undefined || (f !== d && km(x) < km(f))) near.set(group[x], x);
      }
      for (let x = 0; x < n; x++) r.target[d * n + x] = near.get(group[x])!;
    }
    ctx.emit('network');
    ctx.log(`${n} airports, ${s.edges.length / 2} operating connections, ${s.groups.size.size} groups`);
  },
};

/** The network changed: everybody waiting chooses again, longest waiting first, keeping their waiting time. */
export const reroute: SystemDef<Env> = {
  id: 'reroute',
  on: ['network'],
  run({ world, state: s }, ctx) {
    const all: { at: number; p: Passenger }[] = [];
    const ends = new Map(s.edges.map(e => [e.key, e.from]));
    for (const [key, q] of s.queues) {
      for (const p of q.pax) all.push({ at: q.at, p });
      q.pax = [];
      if (!ends.has(key)) s.queues.delete(key);
    }
    for (const [at, q] of s.unrouted) { for (const p of q.pax) all.push({ at, p }); q.pax = []; }
    // Every operating connection has its queues, so new ones show up at once
    for (const [key, at] of ends) if (!s.queues.has(key)) s.queues.set(key, { at, pax: [], joined: 0, over: 0 });
    all.sort((x, y) => x.p.queuedAt - y.p.queuedAt);
    for (const { at, p } of all) enqueue(world, s, at, p);
    ctx.log(`${all.length} waiting people chose again`);
  },
};
