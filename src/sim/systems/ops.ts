// Planes, every tick. A landed plane first lets people off one by one (arrivals leave, transfers queue for their next
// flight), then boards the longest waiting people for its next stop, and leaves. Each takes half of B.boardingH. Everybody
// pays for the leg when boarding (the ledger adds it to cash); measured rates feed the UI. Shortly before landing a plane
// needs a free gate, and no other plane of its connection at that airport. Otherwise it flies rounds of B.holdH until there is, first come, first served,
// but a plane that waits for another one of its own connection only joins that line once the other has left. This spreads bunched planes.
// Connections advance one after another within a tick, so a gate can change hands up to one tick early or late.
import { B } from '../balance.ts';
import { deboard, payLeg } from '../passengers.ts';
import { gateAt, gates, goal, hasGate, holdShare, operates, origin, perk, planeStats, roundTrips, turnaround } from '../rules.ts';
import type { SystemDef } from '../scheduler.ts';
import type { Env, Measured, Plane, PlaneOp, PlaneStats, Queue, Route, RouteCap, SimState, World } from '../state.ts';

/** Days a plane stands at a gate, half of them to deboard and half to board. */
const groundDays = (s: SimState, seats: number) => turnaround(s, seats) / 24;
/** Length of one round of the holding pattern. */
export const holdDays = (s: SimState) => B.holdH * perk(s, 'holding') / 24;
const MOVING = 0.75; // share of both halves in which people move: the full load stays visible just after landing and before take-off
/** Share of the people still on board of a plane that takes `half` days to deboard. */
const aboard = (left: number, half: number) => Math.min(1, left / (MOVING * half));

/** Flight time per leg. Planes fly B.flyingHoursPerDay, so the leg is stretched to keep the round trips per day that
 *  capacity, cost and demand are based on (the plane looks slower than its cruise speed, as before). */
function legDays(s: SimState, p: PlaneStats, km: number) { return 1 / (2 * roundTrips(p.speed, km, turnaround(s, p.seats))) - groundDays(s, p.seats); }

/** Position in a plane's round trip, 0..1: deboard and board at a, fly to b, deboard and board at b, fly to a. */
function phaseOf(op: PlaneOp, leg: number, ground: number) {
  const half = ground + leg, after = op.mode === 'deboard' ? ground / 2 + leg : op.mode === 'board' ? leg : 0;
  return (op.dir * half + half - after - op.left) / (2 * half);
}
function place(op: PlaneOp, leg: number, phase: number, ground: number) {
  const half = ground + leg, stop = ground / 2;
  let x = (((phase % 1) + 1) % 1) * 2 * half;
  op.dir = x >= half ? 1 : 0;
  x -= op.dir * half;
  if (x < stop) { op.mode = 'deboard'; op.left = stop - x; op.dur = stop; }
  else if (x < ground) { op.mode = 'board'; op.left = ground - x; op.dur = stop; }
  else { op.mode = 'fly'; op.left = half - x; op.dur = leg; }
}

/** One tick of the second averaging: the shown rates follow the first average, so a departure does not make them jump. `k` = decay of each. */
function average(m: Measured, k: number) {
  m.pax += (m.newPax - m.pax) * (1 - k); m.newPax *= k;
  m.revenue += (m.newRevenue - m.revenue) * (1 - k); m.newRevenue *= k;
}

/** `stop` = days to deboard, or to board. */
interface Unit { op: PlaneOp; seats: number; leg: number; stop: number }
interface CachedRoute { r: Route; m: Measured; on: boolean; fix: number; q0?: Queue; q1?: Queue; units: Unit[] }
interface OpsCache { cap: Map<number, RouteCap>; turnPerk: number; routes: CachedRoute[] }

const _opsCache = new WeakMap<SimState, OpsCache>();
const _planes = new Map<number, Plane>();
const _live = new Set<number>();
const _routeIds = new Set<number>();
const _gateRoutes = new Set<number>(), _gateBefore = new Set<number>();

function hasGateFrom(w: World, s: SimState, list: PlaneOp[], i: number, op: PlaneOp): boolean {
  const since = op.mode === 'hold' ? op.since! : Infinity;
  let used = 0;
  _gateRoutes.clear(); _gateBefore.clear();
  for (let k = 0; k < list.length; k++) {
    const o = list[k];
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

export const ops: SystemDef<Env> = {
  id: 'ops',
  every: 0,
  run({ world, state: s }, ctx) {
    const round = holdDays(s), turnPerk = perk(s, 'turnaround');
    const dt = ctx.dt, decay = Math.exp(-dt / B.rateDays), half = B.rateDays / 2, k = Math.exp(-dt / half); // two averages of half the time: same delay as one
    s.earned = 0;
    average(s.measured, k); s.delivered.rate *= decay; s.fairJourneys *= decay; s.extraLayovers *= decay;
    for (const q of s.queues.values()) q.joined *= decay;
    for (const q of s.unrouted.values()) q.joined *= decay;
    const start = ctx.day - dt;
    const hold = (op: PlaneOp, leg: number, now: number) => { op.rounds = op.mode === 'hold' ? (op.rounds ?? 0) + 1 : 0; op.mode = 'hold'; op.left = round; op.dur = leg; op.since = now; op.cleared = false; };
    /** `before` = op.left at the start of this step. */
    const letOff = ({ op, stop }: Unit, before: number) => {
      if (!op.pax.length) return;
      const n = Math.ceil(op.pax.length * (1 - aboard(op.left, stop) / aboard(before, stop)) - 1e-6);
      if (n <= 0) return;
      if (n >= op.pax.length) { const out = op.pax; op.pax = []; deboard(world, s, origin(op), out); }
      else deboard(world, s, origin(op), op.pax.splice(0, n));
    };

    let cache = _opsCache.get(s);
    const rebuild = !cache || cache.cap !== s.routeCap || cache.turnPerk !== turnPerk;
    let opsAt: PlaneOp[][] | null = null;
    const buildOpsAt = () => {
      const arr: PlaneOp[][] = new Array(world.airports.length);
      for (const o of s.planeOps.values()) {
        const a = gateAt(o);
        if (a >= 0) (arr[a] ??= []).push(o);
        else if (o.mode === 'hold') { const g = goal(o); (arr[g] ??= []).push(o); }
      }
      return arr;
    };
    const addAt = (a: number, o: PlaneOp) => {
      if (!opsAt) return;
      const l = opsAt[a];
      if (!l) opsAt[a] = [o];
      else if (!l.includes(o)) l.push(o);
    };
    const remAt = (a: number, o: PlaneOp) => {
      if (!opsAt) return;
      const l = opsAt[a];
      if (!l) return;
      const idx = l.indexOf(o);
      if (idx >= 0) { l[idx] = l[l.length - 1]; l.pop(); }
    };

    if (rebuild) {
      const put = ({ op, leg }: Unit, { dir, mode, left, dur, cleared }: PlaneOp) => {
        const at = gateAt({ ...op, dir, mode, cleared }), ok = at < 0 || at === gateAt(op) || hasGate(world, s, at, op);
        Object.assign(op, { dir, mode, left, dur, cleared });
        opsAt = null;
        if (ok) return;
        if (mode !== 'fly') op.dir = dir ? 0 : 1;
        hold(op, leg, start);
      };
      _planes.clear();
      for (let i = 0; i < s.planes.length; i++) { const p = s.planes[i]; _planes.set(p.id, p); }
      _live.clear();
      const routes: CachedRoute[] = [];
      for (let ri = 0; ri < s.routes.length; ri++) {
        const r = s.routes[ri];
        let m = s.routeOps.get(r.id);
        if (!m) s.routeOps.set(r.id, m = { pax: 0, revenue: 0, newPax: 0, newRevenue: 0 });
        const on = operates(s, r);
        const fix = holdShare(r.dist);
        const units: Unit[] = [];
        const entry: CachedRoute = { r, m, on, fix, q0: on ? s.queues.get(r.id * 2) : undefined, q1: on ? s.queues.get(r.id * 2 + 1) : undefined, units };
        routes.push(entry);
        average(m, k);
        if (!on) continue;
        let fresh: Set<PlaneOp> | null = null;
        for (let pi = 0; pi < r.planes.length; pi++) {
          const id = r.planes[pi], p = _planes.get(id)!, st = planeStats(p);
          const leg = legDays(s, st, r.dist), ground = groundDays(s, st.seats), stop = ground / 2;
          let op = s.planeOps.get(id);
          if (op) {
            if (op.mode === 'fly' && op.dur !== leg) { op.left *= leg / op.dur; op.dur = leg; } // new speed in mid-air: same place on the way
            if (op.mode === 'hold') op.dur = leg;
          } else {
            op = { route: r.id, a: r.a, b: r.b, dir: 0, mode: 'fly', left: leg, dur: leg, pax: [], revenue: 0, newRevenue: 0, load: 0 };
            s.planeOps.set(id, op);
            (fresh ??= new Set()).add(op);
          }
          op.revenue += (op.newRevenue - op.revenue) * (1 - k); op.newRevenue *= k;
          _live.add(id);
          const u = { op, seats: st.seats, leg, stop };
          units.push(u);
          if (fresh?.has(op)) put(u, { ...op, mode: 'board', left: stop, dur: stop });
        }
        // Fleet on the route changed: space planes with equally long round trips evenly over them, keeping their order and
        // the first one's position. Others are not spaced against each other (they would drift apart
        // anyway). People on a plane that is moved to another leg, or back to the gate, are let off where they were going
        // (where the plane is when it was already deboarding). Holding planes keep their place in the line.
        const roster = r.planes.join();
        if (s.rosters.get(r.id) !== roster) {
          s.rosters.set(r.id, roster);
          const phase = new Map<PlaneOp, number>();
          for (let i = 0; i < units.length; i++) {
            const u = units[i];
            if (!fresh?.has(u.op)) phase.set(u.op, phaseOf(u.op, u.leg, 2 * u.stop));
          }
          const halfLen = (u: Unit) => u.leg + 2 * u.stop;
          for (const length of new Set(units.map(halfLen))) {
            const order = units.filter(u => halfLen(u) === length && (u.op.mode !== 'hold' || fresh?.has(u.op)))
              .sort((x, y) => (phase.get(x.op) ?? Infinity) - (phase.get(y.op) ?? Infinity) || 0);
            if (order.length < 2) continue;
            const anchor = phase.get(order[0].op) ?? 0;
            const old = order.map(({ op }) => ({ ...op }));
            const next = order.map(({ op, leg, stop }, j) => {
              const to = { ...op };
              place(to, leg, anchor + j / order.length, 2 * stop);
              to.cleared = to.mode === 'fly' && to.left <= fix * to.dur;
              return to;
            });
            order.forEach(({ op }, j) => { if (gateAt(op) !== gateAt(next[j])) { op.mode = 'fly'; op.cleared = false; } }); // free their gates before taking new ones
            order.forEach((u, j) => {
              const op = u.op, was = old[j];
              put(u, next[j]);
              // Same leg and not back to the gate: everybody stays on board
              if (op.dir === was.dir && (op.mode === was.mode || (was.mode !== 'deboard' && (op.mode === 'fly' || op.mode === 'hold')))) return;
              op.pax = [];
              deboard(world, s, was.mode === 'deboard' ? origin(was) : goal(was), was.pax);
            });
          }
        }
        advanceRoute(entry);
      }
      // Sold planes: whoever was on board gets off at the gate, or where they were flying to
      for (const [id, op] of s.planeOps) if (!_live.has(id)) {
        s.planeOps.delete(id);
        deboard(world, s, op.mode === 'fly' || op.mode === 'hold' ? goal(op) : origin(op), op.pax);
      }
      _routeIds.clear();
      for (let i = 0; i < s.routes.length; i++) _routeIds.add(s.routes[i].id);
      for (const key of s.routeOps.keys()) if (!_routeIds.has(key)) s.routeOps.delete(key);
      for (const key of s.rosters.keys()) if (!_routeIds.has(key)) s.rosters.delete(key);
      _planes.clear(); _live.clear(); _routeIds.clear();
      _opsCache.set(s, { cap: s.routeCap, turnPerk, routes });
    } else {
      const routes = cache!.routes;
      for (let ri = 0; ri < routes.length; ri++) {
        const entry = routes[ri];
        average(entry.m, k);
        if (!entry.on) continue;
        const units = entry.units;
        for (let i = 0; i < units.length; i++) {
          const op = units[i].op;
          op.revenue += (op.newRevenue - op.revenue) * (1 - k); op.newRevenue *= k;
        }
        advanceRoute(entry);
      }
    }

    function advanceRoute(entry: CachedRoute) {
      const { r, m, fix, q0, q1, units } = entry;
      // Advance in steps that end at the next landing or departure, so a plane never skips one
      for (let t = 0; t < dt;) {
        let step = dt - t;
        for (let i = 0; i < units.length; i++) {
          const op = units[i].op;
          const rem = op.left - (op.mode === 'fly' && !op.cleared ? fix * op.dur : 0);
          if (rem < step) step = rem > 0 ? rem : 0;
        }
        t += step;
        for (let i = 0; i < units.length; i++) {
          const u = units[i], op = u.op, before = op.left;
          op.left -= step;
          if (op.left <= 1e-12) op.left = 0;
          if (op.mode === 'deboard') {
            letOff(u, before);
            if (op.left === 0) { op.mode = 'board'; op.left = op.dur = u.stop; }
          } else if (op.mode === 'board') {
            const want = Math.floor(u.seats * Math.min(1, (1 - op.left / u.stop) / MOVING) + 1e-6) - op.pax.length;
            if (want > 0) {
              const q = op.dir ? q1! : q0!;
              if (q.pax.length) {
                let rev = 0, count = 0;
                const from = origin(op), to = goal(op);
                if (want >= q.pax.length) {
                  count = q.pax.length;
                  for (let j = 0; j < count; j++) { const p = q.pax[j]; rev += payLeg(world, s, p, from, to, r.dist); op.pax.push(p); }
                  q.pax.length = 0;
                } else {
                  const on = q.pax.splice(0, want);
                  count = on.length;
                  for (let j = 0; j < count; j++) { const p = on[j]; rev += payLeg(world, s, p, from, to, r.dist); op.pax.push(p); }
                }
                s.earned += rev;
                const dp = count / half, dr = rev / half;
                m.newPax += dp; m.newRevenue += dr;
                s.measured.newPax += dp; s.measured.newRevenue += dr;
                op.newRevenue += dr;
              }
            }
            if (op.left > 0) continue;
            op.load = op.pax.length / u.seats;
            remAt(origin(op), op);
            op.mode = 'fly'; op.left = op.dur = u.leg; op.cleared = false;
          } else if (op.mode === 'hold' ? op.left === 0 : !op.cleared && op.left <= fix * op.dur + 1e-12) {
            const g = goal(op);
            opsAt ??= buildOpsAt();
            const atG = opsAt[g];
            const ok = !atG || !atG.length ? gates(world, s, g) > 0 : hasGateFrom(world, s, atG, g, op);
            if (ok) {
              const wasFly = op.mode === 'fly';
              op.mode = 'fly'; op.cleared = true; op.dur = u.leg; op.left = fix * u.leg;
              if (wasFly) addAt(g, op);
            } else {
              const wasFly = op.mode === 'fly';
              hold(op, u.leg, op.mode === 'hold' ? op.since! : start + t);
              if (wasFly) addAt(g, op);
            }
          } else if (op.left === 0) {
            op.dir = op.dir ? 0 : 1; op.cleared = false;
            op.mode = 'deboard'; op.left = op.dur = u.stop;
          }
        }
      }
      // Waiting for a plane of the same connection: not in line yet, so other connections go first. The tiny steps keep their own order.
      if (units.length > 1) {
        let anyHold = false;
        for (let i = 0; i < units.length; i++) if (units[i].op.mode === 'hold') { anyHold = true; break; }
        if (anyHold) {
          units.filter(({ op }) => op.mode === 'hold' && units.some(x => gateAt(x.op) === goal(op)))
            .sort((x, y) => x.op.since! - y.op.since!).forEach(({ op }, j) => { op.since = ctx.day + j * 1e-9; });
        }
      }
    }
  },
};
