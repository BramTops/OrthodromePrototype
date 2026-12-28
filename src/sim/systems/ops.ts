// Planes, every tick. A landed plane first lets people off one by one (arrivals leave, transfers queue for their next
// flight), then boards the longest waiting people for its next stop, and leaves. Each takes half of B.boardingH. Everybody
// pays for the leg when boarding (the ledger adds it to cash); measured rates feed the UI. Shortly before landing a plane
// needs a free gate, and no other plane of its connection at that airport. Otherwise it flies rounds of B.holdH until there is, first come, first served,
// but a plane that waits for another one of its own connection only joins that line once the other has left. This spreads bunched planes.
// Connections advance one after another within a tick, so a gate can change hands up to one tick early or late.
import { B } from '../balance.ts';
import { deboard, payLeg } from '../passengers.ts';
import { gateAt, goal, hasGate, holdShare, operates, origin, perk, planeStats, roundTrips, turnaround } from '../rules.ts';
import type { SystemDef } from '../scheduler.ts';
import type { Env, Measured, PlaneOp, PlaneStats, SimState } from '../state.ts';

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

export const ops: SystemDef<Env> = {
  id: 'ops',
  every: 0,
  run({ world, state: s }, ctx) {
    const round = holdDays(s);
    const dt = ctx.dt, decay = Math.exp(-dt / B.rateDays), half = B.rateDays / 2, k = Math.exp(-dt / half); // two averages of half the time: same delay as one
    const planes = new Map(s.planes.map(p => [p.id, p]));
    const live = new Set<number>();
    s.earned = 0;
    average(s.measured, k); s.delivered.rate *= decay; s.fairJourneys *= decay; s.extraLayovers *= decay;
    for (const q of s.queues.values()) q.joined *= decay;
    for (const q of s.unrouted.values()) q.joined *= decay;
    const start = ctx.day - dt;
    const hold = (op: PlaneOp, leg: number, now: number) => { op.rounds = op.mode === 'hold' ? (op.rounds ?? 0) + 1 : 0; op.mode = 'hold'; op.left = round; op.dur = leg; op.since = now; op.cleared = false; };
    /** `before` = op.left at the start of this step. */
    const letOff = ({ op, stop }: Unit, before: number) =>
      deboard(world, s, origin(op), op.pax.splice(0, Math.ceil(op.pax.length * (1 - aboard(op.left, stop) / aboard(before, stop)) - 1e-6)));
    for (const r of s.routes) {
      let m = s.routeOps.get(r.id);
      if (!m) s.routeOps.set(r.id, m = { pax: 0, revenue: 0, newPax: 0, newRevenue: 0 });
      average(m, k);
      if (!operates(s, r)) continue;
      const board = ({ op, seats, stop }: Unit) => {
        const want = Math.floor(seats * Math.min(1, (1 - op.left / stop) / MOVING) + 1e-6) - op.pax.length;
        const q = s.queues.get(r.id * 2 + op.dir)!;
        if (want <= 0 || !q.pax.length) return;
        let rev = 0;
        const on = q.pax.splice(0, want);
        for (const p of on) { rev += payLeg(world, s, p, origin(op), goal(op), r.dist); op.pax.push(p); }
        s.earned += rev;
        for (const x of [m, s.measured]) { x.newPax += on.length / half; x.newRevenue += rev / half; }
        op.newRevenue += rev / half;
      };
      const fix = holdShare(r.dist);
      /** At the holding pattern, on arrival or after a round: on to the airport, or (another) round. */
      const arrive = ({ op, leg }: Unit, now: number) => {
        if (hasGate(world, s, goal(op), op)) { op.mode = 'fly'; op.cleared = true; op.dur = leg; op.left = fix * leg; }
        else hold(op, leg, op.mode === 'hold' ? op.since! : now);
      };
      /** Moves a plane to a new place in its round trip. When that takes a gate that is not free, it holds at that airport. */
      const put = ({ op, leg }: Unit, { dir, mode, left, dur, cleared }: PlaneOp) => {
        const at = gateAt({ ...op, dir, mode, cleared }), ok = at < 0 || at === gateAt(op) || hasGate(world, s, at, op);
        Object.assign(op, { dir, mode, left, dur, cleared });
        if (ok) return;
        if (mode !== 'fly') op.dir = dir ? 0 : 1;
        hold(op, leg, start);
      };
      const units: Unit[] = [], fresh = new Set<PlaneOp>();
      const phase = new Map<PlaneOp, number>();
      for (const id of r.planes) {
        const p = planes.get(id)!, st = planeStats(p), leg = legDays(s, st, r.dist), ground = groundDays(s, st.seats), stop = ground / 2;
        let op = s.planeOps.get(id);
        if (op) {
          if (op.mode === 'fly' && op.dur !== leg) { op.left *= leg / op.dur; op.dur = leg; } // new speed in mid-air: same place on the way
          if (op.mode === 'hold') op.dur = leg;
          phase.set(op, phaseOf(op, leg, ground));
        } else {
          op = { route: r.id, a: r.a, b: r.b, dir: 0, mode: 'fly', left: leg, dur: leg, pax: [], revenue: 0, newRevenue: 0, load: 0 };
          s.planeOps.set(id, op);
          fresh.add(op);
        }
        op.revenue += (op.newRevenue - op.revenue) * (1 - k); op.newRevenue *= k;
        live.add(id);
        const u = { op, seats: st.seats, leg, stop };
        units.push(u);
        if (fresh.has(op)) put(u, { ...op, mode: 'board', left: stop, dur: stop });
      }
      // Fleet on the route changed: space planes with equally long round trips evenly over them, keeping their order and
      // the first one's position. Others are not spaced against each other (they would drift apart
      // anyway). People on a plane that is moved to another leg, or back to the gate, are let off where they were going
      // (where the plane is when it was already deboarding). Holding planes keep their place in the line.
      const roster = r.planes.join();
      if (s.rosters.get(r.id) !== roster) {
        s.rosters.set(r.id, roster);
        const half = (u: Unit) => u.leg + 2 * u.stop;
        for (const length of new Set(units.map(half))) {
          const order = units.filter(u => half(u) === length && (u.op.mode !== 'hold' || fresh.has(u.op)))
            .sort((x, y) => (phase.get(x.op) ?? Infinity) - (phase.get(y.op) ?? Infinity) || 0);
          if (order.length < 2) continue;
          const anchor = phase.get(order[0].op) ?? 0;
          const old = order.map(({ op }) => ({ ...op }));
          const next = order.map(({ op, leg, stop }, k) => {
            const to = { ...op };
            place(to, leg, anchor + k / order.length, 2 * stop);
            to.cleared = to.mode === 'fly' && to.left <= fix * to.dur;
            return to;
          });
          order.forEach(({ op }, k) => { if (gateAt(op) !== gateAt(next[k])) { op.mode = 'fly'; op.cleared = false; } }); // free their gates before taking new ones
          order.forEach((u, k) => {
            const op = u.op, was = old[k];
            put(u, next[k]);
            // Same leg and not back to the gate: everybody stays on board
            if (op.dir === was.dir && (op.mode === was.mode || (was.mode !== 'deboard' && (op.mode === 'fly' || op.mode === 'hold')))) return;
            op.pax = [];
            deboard(world, s, was.mode === 'deboard' ? origin(was) : goal(was), was.pax);
          });
        }
      }
      // Advance in steps that end at the next landing or departure, so a plane never skips one
      for (let t = 0; t < dt;) {
        let step = dt - t;
        for (const { op } of units) step = Math.min(step, Math.max(0, op.left - (op.mode === 'fly' && !op.cleared ? fix * op.dur : 0)));
        t += step;
        for (const u of units) {
          const op = u.op, before = op.left;
          op.left -= step;
          if (op.left <= 1e-12) op.left = 0;
          if (op.mode === 'deboard') {
            letOff(u, before);
            if (op.left === 0) { op.mode = 'board'; op.left = op.dur = u.stop; }
          } else if (op.mode === 'board') {
            board(u);
            if (op.left > 0) continue;
            op.load = op.pax.length / u.seats;
            op.mode = 'fly'; op.left = op.dur = u.leg; op.cleared = false;
          } else if (op.mode === 'hold' ? op.left === 0 : !op.cleared && op.left <= fix * op.dur + 1e-12) {
            arrive(u, start + t);
          } else if (op.left === 0) {
            op.dir = op.dir ? 0 : 1; op.cleared = false;
            op.mode = 'deboard'; op.left = op.dur = u.stop;
          }
        }
      }
      // Waiting for a plane of the same connection: not in line yet, so other connections go first. The tiny steps keep their own order.
      units.filter(({ op }) => op.mode === 'hold' && units.some(x => gateAt(x.op) === goal(op)))
        .sort((x, y) => x.op.since! - y.op.since!).forEach(({ op }, k) => { op.since = ctx.day + k * 1e-9; });
    }
    // Sold planes: whoever was on board gets off at the gate, or where they were flying to
    for (const [id, op] of s.planeOps) if (!live.has(id)) {
      s.planeOps.delete(id);
      deboard(world, s, op.mode === 'fly' || op.mode === 'hold' ? goal(op) : origin(op), op.pax);
    }
    const routes = new Set(s.routes.map(r => r.id));
    for (const k of s.routeOps.keys()) if (!routes.has(k)) s.routeOps.delete(k);
    for (const k of s.rosters.keys()) if (!routes.has(k)) s.rosters.delete(k);
  },
};
