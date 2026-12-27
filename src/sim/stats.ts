// Figures for the statistics screen, worked out from the measured journeys (SimState.journeys). Only people who arrived count.
import { AIRCRAFT, B } from './balance.ts';
import { distance, fare, pairKey, roundTrips } from './rules.ts';
import { Sim } from './sim.ts';

export interface Path { path: number[]; rate: number }
/** Everybody between two airports, both directions together. Rates and income per day. */
export interface JourneyRow {
  key: number; a: number; b: number; km: number; rate: number;
  paths: Path[]; // most used first
  seats: number; // seats taken per day: one per leg
  layovers: number; hours: number; // average per person
  income: number; perSeat: number;
}

export function journeys(sim: Sim): JourneyRow[] {
  const rows = new Map<number, JourneyRow>(), { journeys: all, day } = sim.state;
  for (const [id, [n, sum, at]] of all) {
    const path = id.split('-').map(Number), a = path[0], b = path[path.length - 1], key = pairKey(a, b), fade = Math.exp((at - day) / B.rateDays);
    let r = rows.get(key);
    if (!r) rows.set(key, r = { key, a, b, km: distance(sim.world, a, b), rate: 0, paths: [], seats: 0, layovers: 0, hours: 0, income: 0, perSeat: 0 });
    const rate = n * fade;
    r.paths.push({ path, rate });
    r.rate += rate; r.seats += rate * (path.length - 1); r.hours += sum * fade;
  }
  for (const r of rows.values()) {
    r.paths.sort((x, y) => y.rate - x.rate);
    r.layovers = r.seats / r.rate - 1; r.hours /= r.rate;
    r.income = r.rate * fare(r.km); r.perSeat = r.income / r.seats; // everybody pays the direct fare, see payLeg
  }
  return [...rows.values()];
}

// Fixed on purpose: with the player's own planes as the measure, researching a faster one would make the figure worse
const TOP_SPEED = Math.max(...AIRCRAFT.map(t => t.speed));

/** `vsDirect` = travel time compared with direct flights at TOP_SPEED without waiting; `by` = travellers per day per number of layovers (index), up to the most anybody has, at least 3; `layoverSeats` = share of the taken seats used by people with a layover. */
export function overview(rows: JourneyRow[]) {
  const by = [0, 0, 0, 0];
  let rate = 0, seats = 0, hours = 0, best = 0;
  for (const r of rows) {
    rate += r.rate; seats += r.seats; hours += r.rate * r.hours; best += r.rate * 12 / roundTrips(TOP_SPEED, r.km);
    for (const p of r.paths) {
      const k = p.path.length - 2;
      while (by.length <= k) by.push(0);
      by[k] += p.rate;
    }
  }
  return { rate, by, vsDirect: rate ? hours / best : 0, direct: rate ? by[0] / rate : 0, layovers: rate ? seats / rate - 1 : 0, hours: rate ? hours / rate : 0, layoverSeats: seats ? 1 - by[0] / seats : 0 };
}

/** Pairs without a connection, by the seats per day a direct flight would free; without `all` only those a plane can fly now. `needed` = travellers per day that pay for
 *  the first plane; null when no plane can fly it. */
export function missingDirect(sim: Sim, rows: JourneyRow[], all: boolean, max: number) {
  const linked = new Set(sim.routes.map(r => pairKey(r.a, r.b)));
  return rows.filter(r => !linked.has(r.key) && (all || sim.routeCheck(r.a, r.b).plane)).map(r => ({ ...r, freed: r.seats - r.rate })).sort((x, y) => y.freed - x.freed).slice(0, max).map(r => {
    const { plane, cost, reason } = sim.routeCheck(r.a, r.b);
    if (!plane) return { ...r, cost, reason, needed: null };
    const s = sim.planeStats({ type: plane.type.id, upgrades: plane.upgrades });
    return { ...r, cost, reason, needed: sim.roundTrips(s.speed, r.km) * 2 * r.km * s.costPerKm * sim.perk('cost') / fare(r.km) };
  });
}

/** Per open airport: people per day whose journey starts or ends there, and who change planes there. */
export function hubs(sim: Sim, rows: JourneyRow[]) {
  const by = new Map([...sim.unlocked].map(i => [i, { i, ends: 0, changing: 0 }]));
  for (const r of rows) for (const { path, rate } of r.paths) path.forEach((i, k) => { by.get(i)![k && k < path.length - 1 ? 'changing' : 'ends'] += rate; });
  return [...by.values()];
}

/** Per connection: people per day on it, and how many of them have it as one leg of a longer journey. */
export function connectionUse(sim: Sim, rows: JourneyRow[]) {
  const by = new Map(sim.routes.map(r => [pairKey(r.a, r.b), { r, all: 0, through: 0 }]));
  for (const { paths } of rows) for (const { path, rate } of paths) for (let k = 1; k < path.length; k++) {
    const u = by.get(pairKey(path[k - 1], path[k]));
    if (!u) continue; // closed since
    u.all += rate;
    if (path.length > 2) u.through += rate;
  }
  return [...by.values()].map(u => {
    const res = sim.routeResult(u.r.id), seats = 2 * (sim.routeStats.get(u.r.id)?.capacity ?? 0);
    return { ...u, pax: res.pax, profit: res.profit, load: seats ? res.pax / seats : 0, share: u.all ? u.through / u.all : 0 };
  });
}
