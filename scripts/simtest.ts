// Headless smoke test + rough balance probe: a simple bot plays N days, with checks that no passenger or money gets lost.
// Usage: npm run simtest -- [countryCode] [days]     Any run also takes: a balance value to try, e.g. spawnK=40; seed=2;
//        bot=1..5 (default 5, see bots.ts); order=heron,punch,... or order=none: what it researches, nothing else
//        world=80: only the 80 airports nearest to the start country, for a win (80% open) within minutes instead of hours
//        npm run simtest -- check                             (profit of one plane per type and distance)
//        npm run simtest -- survey [days] [cc,cc,...]         (bot on every start country)
import { readFileSync } from 'node:fs';
import { AIRCRAFT, B, RESEARCH } from '../src/sim/balance.ts';
import * as R from '../src/sim/rules.ts';
import { Sim } from '../src/sim/sim.ts';
import { Bot, BRAIN } from './bots.ts';
import { bySize, pickAirports } from '../src/sim/subset.ts';
import { distanceKm, money, num, type Airport } from '../src/sim/types.ts';

const STEP = 1 / 48; // half a game hour; the browser uses 1/192
const bot = Number(process.argv.find(a => a.startsWith('bot='))?.slice(4) ?? 5);
for (const a of process.argv) { const m = /^bot\.(\w+)=([\d.]+)$/.exec(a); if (m) (BRAIN as Record<string, number>)[m[1]] = Number(m[2]); } // e.g. bot.gates=0.5: try a value of the bot
for (const a of process.argv) { const m = /^(\w+)=([\d.]+)$/.exec(a); if (m) (B as unknown as Record<string, number>)[m[1]] = Number(m[2]); } // e.g. spawnK=40: try a balance value

if (process.argv[2] === 'check') {
  const sim = new Sim({ airports: [], countries: [] });
  console.log('type       km    seats/day  profit/day full  break-even load  payback days (people flying direct)');
  for (const t of AIRCRAFT) for (const km of [300, 600, 1000, 1500, 3000, 5000]) {
    if (km > t.range) continue;
    const s = R.planeStats({ type: t.id, upgrades: [] }), trips = sim.roundTrips(s, km), seats = 2 * trips * s.seats;
    const cost = trips * 2 * R.flightCost(sim.state, s, km), income = seats * R.fare(km);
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

/** A technology after everything it requires. */
const needs = (id: string): string[] => { const r = RESEARCH.find(x => x.id === id); return r ? [...r.requires.flatMap(needs), id] : []; };

const WIN_SHARE = 0.8, WIN_DAYS = 7; // win: this share of all airports of the run open, and still alive so many days later

function play(sim: Sim, cc: string, days: number, verbose: boolean) {
  const err = sim.startGame(cc, sim.startAirports(cc));
  if (verbose) console.log('start', err ?? 'ok', sim.startAirports(cc).map(i => sim.airports[i].iata).join(' '));
  const wish = process.argv.find(a => a.startsWith('order='))?.slice(6).split(',');
  const order = wish?.flatMap(needs);
  const player = new Bot(sim, bot, sim.seed * 7919 + cc.charCodeAt(0) * 31 + cc.charCodeAt(1), order);
  const total = [...sim.airportsByCountry.values()].reduce((t, l) => t + l.length, 0);
  let low = sim.reputation, reached = Infinity, win = false;
  for (let d = 0; d < days && !sim.over && !win; d++) {
    for (let k = 0; k < 48; k++) { player.play(); sim.tick(STEP); }
    verify(sim);
    low = Math.min(low, sim.reputation);
    if (sim.unlocked.size >= WIN_SHARE * total) reached = Math.min(reached, sim.day);
    win = !sim.over && sim.day >= reached + WIN_DAYS;
    if (verbose && (d % 50 === 49 || (d < 100 && d % 20 === 19))) {
      const waiting = [...sim.state.queues.values(), ...sim.state.unrouted.values()].reduce((t, q) => t + q.pax.length, 0);
      console.log(`day ${String(d + 1).padStart(4)} cash ${money(sim.cash).padStart(7)} income ${money(sim.daily.revenue)}/d cost ${money(sim.daily.cost)}/d arrived ${num(sim.state.delivered.rate)}/d waiting ${num(waiting)} `
        + `load ${(100 * sim.state.measured.pax / Math.max(1, sim.routes.reduce((t, r) => t + 2 * (sim.routeStats.get(r.id)?.capacity ?? 0), 0))).toFixed(0)}% legs/person ${(sim.state.measured.pax / sim.state.delivered.rate).toFixed(1)} rep ${sim.reputation.toFixed(0)} overflow ${sim.overflowing().size} score ${sim.connected}/${sim.unlocked.size} routes ${sim.routes.length} planes ${sim.planes.length} gates ${[...sim.unlocked].reduce((t, i) => t + sim.gates(i).total, 0)} countries ${sim.ownedCountries.size} research ${sim.researched.size}`);
    }
  }
  if (verbose) console.log(sim.over ? `GAME OVER on day ${sim.day.toFixed(0)}, ${sim.unlocked.size}/${total} airports open` : `${win ? 'WIN' : 'no win'} on day ${sim.day.toFixed(0)}, ${sim.unlocked.size}/${total} airports open`);
  return { low, win };
}

const load = (f: string) => JSON.parse(readFileSync(new URL(`../public/data/${f}`, import.meta.url), 'utf-8'));
const airports = load('airports.json'), countries = load('countries.json');
const seed = Number(process.argv.find(a => a.startsWith('seed='))?.slice(5) ?? 1);
const near = Number(process.argv.find(a => a.startsWith('world='))?.slice(6) ?? Infinity);
const world = (cc: string) => {
  const on = new Set(pickAirports(airports, seed)), list = (airports as Airport[]).filter(a => on.has(a.iata)), home = list.filter(a => a.cc === cc).sort(bySize);
  // The start airports are in one country, so all of it comes first
  const far = (a: Airport) => (!home.length ? 0 : a.cc === cc ? 0 : 1e5 + distanceKm(home[0], a));
  return new Sim({ airports, countries }, { seed, airports: near < list.length ? list.sort((x, y) => far(x) - far(y)).slice(0, near).map(a => a.iata) : [...on] });
};

if (process.argv[2] === 'survey') {
  console.log('cc   cash@end  profit/d  score/open  routes planes countries  rep(low)  over');
  for (const c of /^[A-Z,]+$/.test(process.argv[4] ?? '') ? process.argv[4].split(',').filter(Boolean) : world('').startCountries()) {
    const sim = world(c), r = play(sim, c, Number(process.argv[3] ?? 365), false);
    console.log(`${c.padEnd(4)} ${money(sim.cash).padStart(8)} ${money(sim.profitPerDay).padStart(9)}  ${`${sim.connected}/${sim.unlocked.size}`.padStart(10)}  ${String(sim.routes.length).padStart(6)} ${String(sim.planes.length).padStart(6)} ${String(sim.ownedCountries.size).padStart(9)}  ${`${sim.reputation.toFixed(0)} (${r.low.toFixed(0)})`.padStart(8)}  ${sim.over ? sim.day.toFixed(0) : ''}`);
  }
  process.exit(0);
}

const sim = world(process.argv[2] ?? 'DE');
console.log(`start countries: ${sim.startCountries().length}`);
play(sim, process.argv[2] ?? 'DE', Number(process.argv[3] ?? 500), true);
const t1 = performance.now();
for (let i = 0; i < 1000; i++) sim.tick(1 / 192);
console.log(`1000 browser ticks: ${(performance.now() - t1).toFixed(0)} ms`);
console.log(sim.scheduler.report());
