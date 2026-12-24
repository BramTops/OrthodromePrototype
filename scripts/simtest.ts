// Headless smoke test + rough balance probe: a simple bot plays N days, with checks that no passenger or money gets lost.
// Usage: npm run simtest -- [countryCode] [days] [careless]     Any run also takes balance values to try, e.g. spawnK=40
//        (careless: connects airports but ignores overflowing queues)
//        npm run simtest -- check                             (profit of one plane per type and distance)
//        npm run simtest -- survey [days] [cc,cc,...]         (bot on every start country)
import { readFileSync } from 'node:fs';
import { AIRCRAFT, B, RESEARCH } from '../src/sim/balance.ts';
import * as R from '../src/sim/rules.ts';
import { Sim } from '../src/sim/sim.ts';
import { pickAirports } from '../src/sim/subset.ts';
import { money, num } from '../src/sim/types.ts';

const STEP = 1 / 48; // half a game hour; the browser uses 1/192
const careful = !process.argv.includes('careless');
for (const a of process.argv) { const m = /^(\w+)=([\d.]+)$/.exec(a); if (m) (B as unknown as Record<string, number>)[m[1]] = Number(m[2]); } // e.g. spawnK=40: try a balance value

if (process.argv[2] === 'check') {
  console.log('type       km    seats/day  profit/day full  break-even load  payback days (people flying direct)');
  for (const t of AIRCRAFT) for (const km of [300, 600, 1000, 1500, 3000, 5000]) {
    if (km > t.range) continue;
    const s = R.planeStats({ type: t.id, upgrades: [] }), trips = R.roundTrips(s.speed, km), seats = 2 * trips * s.seats;
    const cost = trips * 2 * km * s.costPerKm, income = seats * R.fare(km);
    console.log(`${t.id.padEnd(10)} ${String(km).padEnd(5)} ${num(seats).padStart(9)}  ${money(income - cost).padStart(15)}  ${(100 * cost / income).toFixed(0).padStart(14)}%  ${(t.price / (income - cost)).toFixed(0).padStart(12)}`);
  }
  process.exit(0);
}

/** Every passenger is waiting, on board or delivered; the network tables never leave somebody in a wrong queue; no airport has more planes than gates, or two of one connection. */
function verify(sim: Sim) {
  const s = sim.state;
  let n = s.delivered.total;
  const bad = (msg: string) => { throw new Error(`day ${s.day.toFixed(2)}: ${msg}`); };
  for (const q of [...s.queues.values(), ...s.unrouted.values()]) {
    n += q.pax.length;
    q.pax.forEach((p, k) => {
      if (p.dest === q.at) bad('waiting at the destination');
      if (p.fare < 0 || !Number.isFinite(p.fare)) bad(`fare ${p.fare}`);
      if (k && p.queuedAt < q.pax[k - 1].queuedAt - 1e-9) bad('queue out of order');
    });
  }
  for (const [at, q] of s.unrouted) for (const p of q.pax) if (s.groups.of.get(at) === s.groups.of.get(p.dest)) bad('stranded although connected');
  for (const o of s.planeOps.values()) {
    n += o.pax.length;
    for (const p of o.pax) if (p.dest === (o.dir ? o.a : o.b) && p.fare > 1e-6) bad('last leg not fully paid');
  }
  for (const i of s.unlocked) { const g = sim.gates(i); if (g.used > g.total) bad(`${g.used} planes at ${g.total} gates`); }
  const taken = new Set<string>();
  for (const o of s.planeOps.values()) {
    const at = R.gateAt(o), k = `${o.route}@${at}`;
    if (at >= 0 && taken.has(k)) bad(`two planes of connection ${o.route} at airport ${at}`);
    taken.add(k);
  }
  if (n !== s.spawned) bad(`${s.spawned} passengers appeared, ${n} accounted for`);
}

function play(sim: Sim, cc: string, days: number, verbose: boolean) {
  const err = sim.startGame(cc, sim.startAirports(cc));
  if (verbose) console.log('start', err ?? 'ok', sim.startAirports(cc).map(i => sim.airports[i].iata).join(' '));
  const order = ['heron', 'albatross', 'cabin', 'tuning', 'efficiency', 'tanks', 'jet'];
  let forced = 0, bought = 0, low = sim.reputation;
  const reserve = 150_000;
  const pull = (c: string) => sim.airportsByCountry.get(c)!.reduce((t, a) => t + a.pop, 0);
  const country = () => [...sim.airportsByCountry.keys()].filter(c => sim.countryStatus(c) === 'available').sort((x, y) => pull(y) - pull(x))[0];
  /** Connection that joins airport i to the main network, where most of its people want to go. */
  const link = (i: number) => [...sim.unlocked].filter(o => o !== i && sim.routeCheck(i, o).ok && sim.previewConnect(i, o) > 0)
    .map(o => ({ o, v: sim.potential(i, o) })).sort((x, y) => y.v - x.v)[0];

  for (let d = 0; d < days && !sim.over; d++) {
    if (sim.mustExpand) { sim.unlockCountry(country()); forced++; }
    // 1. Connect every open airport, where most of its people want to go
    const main = [...sim.state.groups.size].sort((x, y) => y[1] - x[1])[0]?.[0];
    for (const i of [...sim.unlocked]) {
      if (sim.connected && sim.state.groups.of.get(i) === main) continue;
      const l = link(i);
      if (l) { sim.openRoute(i, l.o); sim.flush(); }
    }
    // 2. Worst overflow: a bigger or extra plane there, or a direct connection for most of the people in that queue
    if (careful) for (const q of [...sim.state.queues].sort((x, y) => y[1].pax.length - x[1].pax.length).slice(0, 4)) {
      const r = sim.routes.find(x => x.id === Math.floor(q[0] / 2)), soft = R.queueSoft(sim.world, sim.state, q[1].at);
      if (!r || q[1].pax.length <= soft) continue;
      const by = new Map<number, number>();
      for (const p of q[1].pax) by.set(p.dest, (by.get(p.dest) ?? 0) + 1);
      const [dest, n] = [...by].sort((x, y) => y[1] - x[1])[0];
      if (dest !== r.a && dest !== r.b && n > soft / 3 && sim.routeCheck(q[1].at, dest).ok) { sim.openRoute(q[1].at, dest); sim.flush(); continue; }
      const st = sim.routeStats.get(r.id);
      if (st && st.desired < st.capacity * 1.6 && q[1].over < 1) continue; // a surge, not a shortage
      const t = sim.unlockedTypes().filter(x => !sim.canBuyFor(x.id, r.id)).at(-1);
      if (t) { sim.buyPlane(t.id, r.id); sim.flush(); }
    }
    // 3. One more gate where most planes are holding, if all are taken (a connection uses only one)
    if (careful) {
      const i = [...sim.unlocked].filter(x => sim.gates(x).used === sim.gates(x).total).sort((x, y) => sim.gates(y).holding - sim.gates(x).holding)[0], cost = i === undefined ? null : sim.gateCost(i);
      if (cost !== null && sim.gates(i).holding && sim.cash > cost + reserve / 3) sim.addGate(i);
    }
    if (d % 10 === 0) {
      for (const r of sim.routes) {
        const st = sim.routeStats.get(r.id);
        if (st && r.planes.length > 1 && st.carried < 0.35 * st.capacity * 2) { sim.sellPlane(r.planes[0]); sim.flush(); }
      }
      const next = order.find(r => !sim.researched.has(r))!;
      if (next && !sim.researchCheck(next) && sim.cash > RESEARCH.find(r => r.id === next)!.cost + reserve) sim.research(next);
      else if (d > 60 && country() && sim.cash > sim.countryPrice(country()) + 500_000 && !sim.overflowing().size) { sim.unlockCountry(country()); bought++; }
    }
    // 4. Shortcut that saves the people waiting now the most kilometres
    if (careful && d % 3 === 0 && sim.cash > reserve) {
      const r = sim.state.routing, n = r.nodes.length;
      const way = (at: number, dest: number) => { const row = r.index.get(dest)! * n + r.index.get(at)!; return Number.isFinite(r.eta[row]) ? r.km[row] : Infinity; };
      const saved = new Map<string, number>();
      for (const q of sim.state.queues.values()) for (const p of q.pax) for (const o of sim.unlocked) {
        const gain = way(q.at, p.dest) - R.distance(sim.world, q.at, o) - way(o, p.dest);
        if (o !== q.at && gain > 100 && Number.isFinite(gain)) { const k = [q.at, o].sort((x, y) => x - y).join(); saved.set(k, (saved.get(k) ?? 0) + gain); }
      }
      const best = [...saved].filter(([, v]) => v > 3000).sort((x, y) => y[1] - x[1]).map(([k]) => k.split(',').filter(Boolean).map(Number)).find(([x, y]) => sim.routeCheck(x, y).ok);
      if (best) { sim.openRoute(best[0], best[1]); sim.flush(); }
    }
    for (let k = 0; k < 48; k++) sim.tick(STEP);
    verify(sim);
    low = Math.min(low, sim.reputation);
    if (verbose && (d % 100 === 99 || (d < 100 && d % 20 === 19))) {
      const waiting = [...sim.state.queues.values(), ...sim.state.unrouted.values()].reduce((t, q) => t + q.pax.length, 0);
      console.log(`day ${String(d + 1).padStart(4)} cash ${money(sim.cash).padStart(7)} income ${money(sim.daily.revenue)}/d cost ${money(sim.daily.cost)}/d arrived ${num(sim.state.delivered.rate)}/d waiting ${num(waiting)} `
        + `load ${(100 * sim.state.measured.pax / Math.max(1, sim.routes.reduce((t, r) => t + 2 * (sim.routeStats.get(r.id)?.capacity ?? 0), 0))).toFixed(0)}% legs/person ${(sim.state.measured.pax / sim.state.delivered.rate).toFixed(1)} rep ${sim.reputation.toFixed(0)} overflow ${sim.overflowing().size} score ${sim.connected}/${sim.unlocked.size} routes ${sim.routes.length} planes ${sim.planes.length} gates ${[...sim.unlocked].reduce((t, i) => t + sim.gates(i).total, 0)} countries ${sim.ownedCountries.size}`);
    }
  }
  if (verbose && sim.over) console.log(`GAME OVER on day ${sim.day.toFixed(0)}`);
  return { forced, bought, low };
}

const load = (f: string) => JSON.parse(readFileSync(new URL(`../public/data/${f}`, import.meta.url), 'utf-8'));
const airports = load('airports.json'), countries = load('countries.json');
const world = () => new Sim({ airports, countries }, { seed: 1, airports: pickAirports(airports, 1) });

if (process.argv[2] === 'survey') {
  console.log('cc   cash@end  profit/d  score/open  routes planes countries(free,paid)  rep(low)  over');
  for (const c of /^[A-Z,]+$/.test(process.argv[4] ?? '') ? process.argv[4].split(',').filter(Boolean) : world().startCountries()) {
    const sim = world(), r = play(sim, c, Number(process.argv[3] ?? 365), false);
    console.log(`${c.padEnd(4)} ${money(sim.cash).padStart(8)} ${money(sim.profitPerDay).padStart(9)}  ${`${sim.connected}/${sim.unlocked.size}`.padStart(10)}  ${String(sim.routes.length).padStart(6)} ${String(sim.planes.length).padStart(6)} ${`${sim.ownedCountries.size} (${r.forced},${r.bought})`.padStart(20)}  ${`${sim.reputation.toFixed(0)} (${r.low.toFixed(0)})`.padStart(8)}  ${sim.over ? sim.day.toFixed(0) : ''}`);
  }
  process.exit(0);
}

const sim = world();
console.log(`start countries: ${sim.startCountries().length}`);
play(sim, process.argv[2] ?? 'DE', Number(process.argv[3] ?? 500), true);
const t1 = performance.now();
for (let i = 0; i < 1000; i++) sim.tick(1 / 192);
console.log(`1000 browser ticks: ${(performance.now() - t1).toFixed(0)} ms`);
console.log(sim.scheduler.report());
