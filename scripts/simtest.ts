// Headless smoke test + rough balance probe: a simple bot plays N days, with checks that no passenger or money gets lost.
// Usage: npm run simtest -- [countryCode] [days]     Any run also takes: a balance value to try, e.g. spawnK=40; seed=2;
//        bot=1..5 (default 5, see bots.ts); order=heron,punch,... or order=none: what it researches, nothing else
//        world=80: only the 80 airports nearest to the start country, for a win (80% open) within minutes instead of hours
//        npm run simtest -- check                             (profit of one plane per type and distance)
//        npm run simtest -- survey [days] [cc,cc,...]         (bot on every start country)
//        npm run simtest -- bench [days] [seeds=13,14] [save=base.json] [vs=base.json|base] [all] [workers=4]
//          Fast paired balance check (defaults: 200 days, world=80, 12 countries). Save before editing balance.ts, then
//          compare with vs=base.json; or pass a balance override with vs=base to A/B in one command.
import { readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { AIRCRAFT, B, RESEARCH } from '../src/sim/balance.ts';
import * as R from '../src/sim/rules.ts';
import { Sim } from '../src/sim/sim.ts';
import { Bot, BRAIN } from './bots.ts';
import { bySize, pickAirports } from '../src/sim/subset.ts';
import { distanceKm, money, num, type Airport, type Country } from '../src/sim/types.ts';

const STEP = 1 / 48; // half a game hour; the browser uses 1/192
const BENCH_COUNTRIES = ['DE', 'US', 'JP', 'FR', 'CN', 'BR', 'IN', 'GB', 'AU', 'ZA', 'EG', 'ES'];
const NON_BALANCE = new Set(['bot', 'seed', 'seeds', 'world', 'order', 'cc', 'workers', 'save', 'vs']);
const parseOverrides = (argv: string[]) => {
  const b: Record<string, number> = {}, brain: Record<string, number> = {};
  for (const a of argv) {
    const bm = /^bot\.(\w+)=([\d.]+)$/.exec(a);
    if (bm) { brain[bm[1]] = Number(bm[2]); continue; }
    const m = /^(\w+)=([\d.]+)$/.exec(a);
    if (m && !NON_BALANCE.has(m[1])) b[m[1]] = Number(m[2]);
  }
  return { b, brain };
};
const applyOverrides = ({ b, brain }: { b: Record<string, number>; brain: Record<string, number> }) => {
  for (const [k, v] of Object.entries(brain)) (BRAIN as Record<string, number>)[k] = v;
  for (const [k, v] of Object.entries(b)) (B as unknown as Record<string, number>)[k] = v;
};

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

interface BenchRow {
  cc: string; seed: number; bot: number; win: boolean; over: boolean; day: number;
  unlocked: number; research: number; minRep: number; cumProfit: number; avgMaxFill: number; overDays: number; drainDays: number;
}
interface BenchFile { days: number; world: number; bot: number; countries: string[]; seeds: number[]; rows: BenchRow[] }

const load = (f: string) => JSON.parse(readFileSync(new URL(`../public/data/${f}`, import.meta.url), 'utf-8'));

function makeWorld(airports: Airport[], countries: Country[], cc: string, seed: number, near: number, picked?: Airport[]) {
  const list = picked ?? (() => { const on = new Set(pickAirports(airports, seed)); return airports.filter(a => on.has(a.iata)); })();
  const home = list.filter(a => a.cc === cc).sort(bySize);
  // The start airports are in one country, so all of it comes first
  const far = (a: Airport) => (!home.length ? 0 : a.cc === cc ? 0 : 1e5 + distanceKm(home[0], a));
  return new Sim({ airports, countries }, { seed, airports: near < list.length ? [...list].sort((x, y) => far(x) - far(y)).slice(0, near).map(a => a.iata) : list.map(a => a.iata) });
}

function play(sim: Sim, cc: string, days: number, verbose: boolean, botLevel: number, order?: string[], fullVerify = true): BenchRow {
  const err = sim.startGame(cc, sim.startAirports(cc));
  if (verbose) console.log('start', err ?? 'ok', sim.startAirports(cc).map(i => sim.airports[i].iata).join(' '));
  const player = new Bot(sim, botLevel, sim.seed * 7919 + cc.charCodeAt(0) * 31 + cc.charCodeAt(1), order);
  const total = [...sim.airportsByCountry.values()].reduce((t, l) => t + l.length, 0);
  let low = sim.reputation, reached = Infinity, win = false;
  let cumProfit = 0, sumMaxFill = 0, overDays = 0, drainDays = 0, daysAlive = 0;
  for (let d = 0; d < days && !sim.over && !win; d++) {
    for (let k = 0; k < 48; k++) { player.play(); sim.tick(STEP); }
    if (fullVerify || d % 25 === 24) verify(sim);
    daysAlive++;
    low = Math.min(low, sim.reputation);
    cumProfit += sim.profitPerDay;
    let maxFill = 0;
    for (const q of sim.state.queues.values()) { const f = q.pax.length / sim.queueSoft(q.at); if (f > maxFill) maxFill = f; }
    for (const q of sim.state.unrouted.values()) { const f = q.pax.length / sim.queueSoft(q.at); if (f > maxFill) maxFill = f; }
    sumMaxFill += maxFill;
    const ov = sim.overflowing();
    for (const v of ov.values()) { overDays++; if (v === 'drain') drainDays++; }
    if (sim.unlocked.size >= WIN_SHARE * total) reached = Math.min(reached, sim.day);
    win = !sim.over && sim.day >= reached + WIN_DAYS;
    if (verbose && (d % 50 === 49 || (d < 100 && d % 20 === 19))) {
      const waiting = [...sim.state.queues.values(), ...sim.state.unrouted.values()].reduce((t, q) => t + q.pax.length, 0);
      console.log(`day ${String(d + 1).padStart(4)} cash ${money(sim.cash).padStart(7)} income ${money(sim.daily.revenue)}/d cost ${money(sim.daily.cost)}/d arrived ${num(sim.state.delivered.rate)}/d waiting ${num(waiting)} `
        + `load ${(100 * sim.state.measured.pax / Math.max(1, sim.routes.reduce((t, r) => t + 2 * (sim.routeStats.get(r.id)?.capacity ?? 0), 0))).toFixed(0)}% legs/person ${(sim.state.measured.pax / sim.state.delivered.rate).toFixed(1)} rep ${sim.reputation.toFixed(0)} overflow ${ov.size} score ${sim.connected}/${sim.unlocked.size} routes ${sim.routes.length} planes ${sim.planes.length} gates ${[...sim.unlocked].reduce((t, i) => t + sim.gates(i).total, 0)} countries ${sim.ownedCountries.size} research ${sim.researched.size}`);
    }
  }
  if (!fullVerify) verify(sim);
  if (verbose) console.log(sim.over ? `GAME OVER on day ${sim.day.toFixed(0)}, ${sim.unlocked.size}/${total} airports open` : `${win ? 'WIN' : 'no win'} on day ${sim.day.toFixed(0)}, ${sim.unlocked.size}/${total} airports open`);
  return {
    cc, seed: sim.seed, bot: botLevel, win, over: sim.over, day: +sim.day.toFixed(1),
    unlocked: sim.unlocked.size, research: sim.researched.size, minRep: +low.toFixed(1),
    cumProfit: Math.round(cumProfit), avgMaxFill: +(sumMaxFill / Math.max(1, daysAlive)).toFixed(3), overDays, drainDays,
  };
}

function pairedT(diffs: number[]) {
  const n = diffs.length;
  if (!n) return { n: 0, mean: 0, t: 0, pos: 0, neg: 0 };
  const mean = diffs.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(diffs.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, n - 1));
  return { n, mean, t: sd > 0 ? mean / (sd / Math.sqrt(n)) : 0, pos: diffs.filter(x => x > 0).length, neg: diffs.filter(x => x < 0).length };
}

function summarizeBench(rows: BenchRow[], base?: BenchRow[], quiet = false) {
  const wins = rows.filter(r => r.win).length, alive = rows.filter(r => !r.over).length;
  const avg = (f: (r: BenchRow) => number, list = rows) => list.length ? list.reduce((t, r) => t + f(r), 0) / list.length : 0;
  const live = rows.filter(r => !r.over);
  if (!quiet) console.log(`  ${rows.length} games: alive ${alive}/${rows.length}${wins ? `, wins ${wins}/${rows.length}` : ''} | avg profit ${money(avg(r => r.cumProfit, live))} | avg peakQ ${avg(r => r.avgMaxFill, live).toFixed(3)} | avg overD ${avg(r => r.overDays, live).toFixed(1)} | avg drainD ${avg(r => r.drainDays, live).toFixed(2)}`);
  if (!base) return { decisive: false, verdict: '' };
  const byKey = new Map(base.map(r => [`${r.cc}:${r.seed}:${r.bot}`, r]));
  const aliveD: number[] = [], winD: number[] = [], dayD: number[] = [], profD: number[] = [], fillD: number[] = [], overD: number[] = [], drainD: number[] = [];
  for (const r of rows) {
    const b = byKey.get(`${r.cc}:${r.seed}:${r.bot}`);
    if (!b) continue;
    aliveD.push((r.over ? 0 : 1) - (b.over ? 0 : 1));
    winD.push((r.win ? 1 : 0) - (b.win ? 1 : 0));
    dayD.push(r.day - b.day);
    if (!r.over && !b.over) {
      profD.push((r.cumProfit - b.cumProfit) / Math.max(1, Math.abs(b.cumProfit)) * 100);
      fillD.push(r.avgMaxFill - b.avgMaxFill);
      overD.push(r.overDays - b.overDays);
      drainD.push(r.drainDays - b.drainDays);
    }
  }
  const sp = pairedT(profD), sf = pairedT(fillD), so = pairedT(overD), sd = pairedT(drainD), sa = pairedT(aliveD), sw = pairedT(winD), sday = pairedT(dayD);
  const fmt = (v: number, d = 1, s = '') => `${v >= 0 ? '+' : ''}${v.toFixed(d)}${s}`;
  if (!quiet) {
    console.log(`  Paired vs baseline (${aliveD.length} pairs, ${sp.n} both alive):`);
    console.log(`    alive  ${fmt(sa.pos - sa.neg, 0)} (+${sa.pos}/-${sa.neg})   day ${fmt(sday.mean, 1)}d (t=${sday.t.toFixed(1)})${sw.pos || sw.neg ? `   wins ${fmt(sw.pos - sw.neg, 0)} (+${sw.pos}/-${sw.neg})` : ''}`);
    console.log(`    profit ${fmt(sp.mean, 1, '%')} (t=${sp.t.toFixed(1)}, ${sp.pos} up / ${sp.neg} down)   peakQ ${fmt(sf.mean, 3)} (t=${sf.t.toFixed(1)}, ${sf.pos}/${sf.neg})   overD ${fmt(so.mean, 1)} (t=${so.t.toFixed(1)})   drainD ${fmt(sd.mean, 2)} (t=${sd.t.toFixed(1)})`);
  }
  // Higher profit + lower queue pressure = easier; lower profit + higher pressure = harder.
  const harderSig = (sp.t <= -3.5 && sf.t >= -1.5) || (sf.t >= 3.5 && sp.t <= 1.5);
  const easierSig = (sp.t >= 3.5 && sf.t <= 1.5) || (sf.t <= -3.5 && sp.t >= -1.5);
  const consistent = (sp.t * sf.t <= 0) || Math.abs(sp.t) < 2 || Math.abs(sf.t) < 2;
  const decisive = sp.n >= 8 && consistent && (harderSig || easierSig);
  const verdict = !consistent ? 'MIXED (profit and queue pressure moved in opposite directions)'
    : harderSig || (sp.t <= -2.2 && sf.t >= 0) || (sf.t >= 2.2 && sp.t <= 0) ? 'HARDER'
    : easierSig || (sp.t >= 2.2 && sf.t <= 0) || (sf.t <= -2.2 && sp.t >= 0) ? 'EASIER'
    : 'NO CLEAR DIFFERENCE';
  return { decisive, verdict };
}

if (!isMainThread) {
  const { jobs, days, near, overrides, order } = workerData as { jobs: { cc: string; seed: number; bot: number }[]; days: number; near: number; overrides: { b: Record<string, number>; brain: Record<string, number> }; order?: string[] };
  applyOverrides(overrides);
  const airports: Airport[] = load('airports.json'), countries: Country[] = load('countries.json');
  const picked = new Map<number, Airport[]>();
  const rows: BenchRow[] = [];
  for (const { cc, seed, bot } of jobs) {
    let list = picked.get(seed);
    if (!list) { const on = new Set(pickAirports(airports, seed)); picked.set(seed, list = airports.filter(a => on.has(a.iata))); }
    rows.push(play(makeWorld(airports, countries, cc, seed, near, list), cc, days, false, bot, order, false));
  }
  parentPort!.postMessage(rows);
} else {
  const overrides = parseOverrides(process.argv.slice(2));
  applyOverrides(overrides);
  const bot = Number(process.argv.find(a => a.startsWith('bot='))?.slice(4) ?? 5);
  const wish = process.argv.find(a => a.startsWith('order='))?.slice(6).split(',');
  const order = wish?.flatMap(needs);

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

  if (process.argv[2] === 'bench') {
    const args = process.argv.slice(3);
    const vsArg = args.find(a => a.startsWith('vs='))?.slice(3);
    const saveArg = args.find(a => a.startsWith('save='))?.slice(5);
    const runAll = args.includes('all');
    const savedBase: BenchFile | undefined = vsArg && vsArg !== 'base' ? JSON.parse(readFileSync(vsArg, 'utf-8')) : undefined;
    const daysArg = args.find(a => /^\d+$/.test(a));
    const days = daysArg ? Number(daysArg) : (savedBase?.days ?? 200);
    const nearArg = args.find(a => a.startsWith('world='))?.slice(6);
    const near = nearArg ? Number(nearArg) : (savedBase?.world ?? 80);
    const botLvl = args.some(a => a.startsWith('bot=')) ? bot : (savedBase?.bot ?? 5);
    const ccArg = args.find(a => a.startsWith('cc='))?.slice(3);
    const countries = ccArg ? ccArg.split(',').filter(Boolean) : (savedBase?.countries ?? BENCH_COUNTRIES);
    const seedsArg = args.find(a => a.startsWith('seeds='))?.slice(6);
    const seeds = seedsArg ? seedsArg.split(',').map(Number) : (savedBase?.seeds ?? [13, 14]);
    const workers = Math.max(1, Math.min(8, Number(args.find(a => a.startsWith('workers='))?.slice(8) ?? Math.min(4, availableParallelism()))));

    const runBatch = async (jobs: { cc: string; seed: number; bot: number }[], ov: { b: Record<string, number>; brain: Record<string, number> }) => {
      const buckets = Array.from({ length: Math.min(workers, jobs.length) }, () => [] as typeof jobs);
      jobs.forEach((j, idx) => buckets[idx % buckets.length].push(j));
      const parts = await Promise.all(buckets.map(b => new Promise<BenchRow[]>((res, rej) => {
        const w = new Worker(new URL(import.meta.url), { workerData: { jobs: b, days, near, overrides: ov, order } });
        w.on('message', res); w.on('error', rej);
      })));
      return parts.flat();
    };

    const cpu0 = process.cpuUsage(), t0 = performance.now();
    const rows: BenchRow[] = [], inlineBase: BenchRow[] = [];
    const inlineAB = vsArg === 'base';
    let last = { decisive: false, verdict: '' };
    for (let si = 0; si < seeds.length; si++) {
      const seed = seeds[si], jobs = countries.map(cc => ({ cc, seed, bot: botLvl }));
      if (inlineAB) inlineBase.push(...await runBatch(jobs, { b: {}, brain: {} }));
      rows.push(...await runBatch(jobs, overrides));
      const baseRows = inlineAB ? inlineBase : savedBase?.rows;
      if (baseRows && si < seeds.length - 1 && !runAll && summarizeBench(rows, baseRows, true).decisive) {
        console.log(`  Early stop after ${si + 1}/${seeds.length} seeds (${rows.length} pairs).`);
        break;
      }
    }
    const cpu = process.cpuUsage(cpu0);
    const totalCpuS = (cpu.user + cpu.system) / 1e6, wallS = (performance.now() - t0) / 1000;
    const baseRows = inlineAB ? inlineBase : savedBase?.rows;
    console.log(`\nBench (${days}d, world=${near}, bot=${botLvl}, ${countries.length} countries, ${rows.length / countries.length} seed(s)):`);
    last = summarizeBench(rows, baseRows);
    if (baseRows) console.log(`  Verdict: ${last.verdict}`);
    const totalGames = rows.length + inlineBase.length;
    console.log(`  Time: ${wallS.toFixed(1)}s wall, ${totalCpuS.toFixed(1)}s CPU (${(totalCpuS / totalGames).toFixed(2)}s CPU/game)`);
    if (saveArg) {
      const usedSeeds = [...new Set(rows.map(r => r.seed))];
      writeFileSync(saveArg, JSON.stringify({ days, world: near, bot: botLvl, countries, seeds: usedSeeds, rows } satisfies BenchFile, null, 2));
      console.log(`  Saved baseline to ${saveArg}`);
    }
    process.exit(0);
  }

  const airports: Airport[] = load('airports.json'), countries: Country[] = load('countries.json');
  const seed = Number(process.argv.find(a => a.startsWith('seed='))?.slice(5) ?? 1);
  const near = Number(process.argv.find(a => a.startsWith('world='))?.slice(6) ?? Infinity);
  const world = (cc: string) => makeWorld(airports, countries, cc, seed, near);

  if (process.argv[2] === 'survey') {
    console.log('cc   cash@end  profit/d  score/open  routes planes countries  rep(low)  over');
    for (const c of /^[A-Z,]+$/.test(process.argv[4] ?? '') ? process.argv[4].split(',').filter(Boolean) : world('').startCountries()) {
      const sim = world(c), r = play(sim, c, Number(process.argv[3] ?? 365), false, bot, order);
      console.log(`${c.padEnd(4)} ${money(sim.cash).padStart(8)} ${money(sim.profitPerDay).padStart(9)}  ${`${sim.connected}/${sim.unlocked.size}`.padStart(10)}  ${String(sim.routes.length).padStart(6)} ${String(sim.planes.length).padStart(6)} ${String(sim.ownedCountries.size).padStart(9)}  ${`${sim.reputation.toFixed(0)} (${r.minRep.toFixed(0)})`.padStart(8)}  ${sim.over ? sim.day.toFixed(0) : ''}`);
    }
    process.exit(0);
  }

  const sim = world(process.argv[2] ?? 'DE');
  console.log(`start countries: ${sim.startCountries().length}`);
  play(sim, process.argv[2] ?? 'DE', Number(process.argv[3] ?? 500), true, bot, order);
  const t1 = performance.now();
  for (let i = 0; i < 1000; i++) sim.tick(1 / 192);
  console.log(`1000 browser ticks: ${(performance.now() - t1).toFixed(0)} ms`);
  console.log(sim.scheduler.report());
}
