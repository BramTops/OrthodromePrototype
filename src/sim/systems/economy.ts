// Money rates per day and the published per-route stats. Airports have no costs or income of their own; only routes do.
import type { SystemDef } from '../scheduler.ts';
import type { Env, RouteStats } from '../state.ts';

export const economy: SystemDef<Env> = {
  id: 'economy',
  on: ['capacity'],
  every: 1 / 24,
  run({ state: s }) {
    const routeStats = new Map<number, RouteStats>();
    let cost = 0;
    for (const r of s.routes) {
      const cap = s.routeCap.get(r.id)!, m = s.routeOps.get(r.id);
      const desired = (s.queues.get(r.id * 2)?.joined ?? 0) + (s.queues.get(r.id * 2 + 1)?.joined ?? 0);
      routeStats.set(r.id, { ...cap, desired, carried: m?.pax ?? 0, revenue: m?.revenue ?? 0 });
      cost += cap.cost;
    }
    s.routeStats = routeStats;
    s.daily = { revenue: s.measured.revenue, cost };
  },
};
