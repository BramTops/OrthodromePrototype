// Seats, frequency and operating cost per route, the network graph and the score. Only changes when the fleet changes or
// an airport opens.
import { B } from '../balance.ts';
import { flightCost, groups, mainSize, operates, planeStats, roundTrips, turnaround } from '../rules.ts';
import type { SystemDef } from '../scheduler.ts';
import type { Edge, Env, RouteCap } from '../state.ts';

export const capacity: SystemDef<Env> = {
  id: 'capacity',
  on: ['fleet', 'openings'],
  run({ state: s }, ctx) {
    const planes = new Map(s.planes.map(p => [p.id, p]));
    const caps = new Map<number, RouteCap>();
    const edges: Edge[] = [];
    for (const r of s.routes) {
      let capacity = 0, trips = 0, speedSum = 0, cost = 0;
      const on = operates(s, r); // a connection to an announced airport waits, free of charge, until it opens
      if (on) for (const pid of r.planes) {
        const ps = planeStats(planes.get(pid)!);
        const rt = roundTrips(ps.speed, r.dist, turnaround(s, ps.seats));
        capacity += ps.seats * rt; trips += rt; speedSum += ps.speed;
        cost += rt * 2 * flightCost(s, ps, r.dist);
      }
      caps.set(r.id, { capacity, roundTrips: trips, speed: on ? speedSum / r.planes.length : 0, cost });
      if (!on) continue;
      // Planes fly B.flyingHoursPerDay, so a leg takes half of a stretched round trip (see ops.legDays)
      const e = { route: r.id, km: r.dist, h: 12 * r.planes.length / trips + B.layoverH, freq: trips, seats: capacity };
      edges.push({ ...e, from: r.a, to: r.b, key: r.id * 2 }, { ...e, from: r.b, to: r.a, key: r.id * 2 + 1 });
    }
    s.routeCap = caps; s.edges = edges;
    s.groups = groups(s.unlocked, s.routes.filter(r => operates(s, r)));
    s.connected = mainSize(s.groups.size);
    s.best = Math.max(s.best, s.connected);
    ctx.emit('capacity'); ctx.emit('graph');
    ctx.log(`${caps.size} routes, ${s.planes.length} planes, ${s.connected} of ${s.unlocked.size} airports connected`);
  },
};
