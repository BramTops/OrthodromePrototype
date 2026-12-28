// Players for balance checks. All five levels think the same way (see play); the lower ones more often do something random
// instead: 1 always, 5 never. They only use commands and facts a player has too: no hidden demand (Sim.potential), no peeking
// at the random generator, no free money. Targets: 1 never wins, 3 about half of its games, 4 about 90%.
import { AIRCRAFT, B, RESEARCH, type UpgradeId } from '../src/sim/balance.ts';
import * as R from '../src/sim/rules.ts';
import { Sim } from '../src/sim/sim.ts';
import type { Queue, Route, RouteCap } from '../src/sim/state.ts';

const RESEARCH_BY_ID = new Map(RESEARCH.map(r => [r.id, r]));
const RESEARCH_BY_NAME = new Map(RESEARCH.map(r => [r.name, r]));
const AIRCRAFT_BY_ID = new Map(AIRCRAFT.map(a => [a.id, a]));
interface Trip { path: number[]; km: number; rate: number }

/** Chance per look at the game that it does something random instead of thinking. */
export const LEVELS: Record<number, number> = { 1: 1, 2: 0.3, 3: 0.08, 4: 0.02, 5: 0 };

/** How it judges things. Shared by all levels; simtest can try other values, e.g. bot.gates=0.6. */
export const BRAIN = {
  every: 0.25, // days between two looks
  full: 0.5, // a queue this full (share of its soft cap) is a problem, also when the seats seem to suffice
  busy: 0.85, // people per seat from which a connection is a problem
  ahead: 2.5, // days it looks ahead at queues that grow
  gates: 0.45, // how full the gates of an airport may be planned, see Bot.load
  early: 0.6, // share of the reserve that has to stay when it buys a gate
  buffer: 1, // share of the expected cost of the next new airport kept in cash
  fund: 250_000, // cash kept for emergencies: a gate or a waiting hall, and some planes
  direct: 1, // opens a direct connection when it saves this many times what it costs to fly
  patience: 8, // days it saves for a technology instead of spending on growth
  pace: 0.06, // opens airports early while fewer than this share of them are new (still getting busier)
};

export class Bot {
  private next = 0;
  private seed: number;
  private touched = new Map<number, number>(); // route -> day it last got more seats: the effect takes a while to show
  private short = new Map<number, number>(); // airport -> how often planes lately had to wait for a gate, 0..1
  private usual = new Map<number, number>(); // queue -> its average length over about a day, to see growth
  private crowded = 0; // the same for queues that overflow, over all airports
  private seen: { day: number; list: Trip[]; byEdge: Map<number, { trip: Trip; idx: number }[]> } = { day: -1, list: [], byEdge: new Map() }; // see trips
  private pathCache = new Map<string, { path: number[]; km: number }>();
  private cacheVer = -1;
  private cacheCap: Map<number, RouteCap> | null = null;
  private hours = new Map<number, number>();
  private mainGroup: number | undefined;
  private reserveVal: number | null = null;
  private looked = 0; // day of the last search for direct connections
  private saving = false; // for research that pays more than another airport
  readonly sim: Sim;
  readonly slip: number;
  readonly order?: string[];

  /** `order`: research exactly this, in this order, instead of deciding itself. */
  constructor(sim: Sim, level: number, seed = 1, order?: string[]) { this.sim = sim; this.slip = LEVELS[level]; this.seed = seed; this.order = order; }

  private rnd() { this.seed = (Math.imul(this.seed, 1664525) + 1013904223) | 0; return (this.seed >>> 0) / 4294967296; }
  private pick<T>(list: readonly T[]): T | undefined { return list[Math.floor(this.rnd() * list.length)]; }
  private dist(a: number, b: number) { return R.distance(this.sim.world, a, b); }

  /** Call every tick, or at least more often than BRAIN.every. */
  play() {
    const { sim } = this;
    if (sim.over || sim.day < this.next) return;
    this.next = sim.day + BRAIN.every;
    this.watch();
    if (this.rnd() < this.slip) return this.random();
    if (sim.mustExpand) this.expand();
    this.connect();
    this.relieve();
    this.addGates();
    this.grow();
    this.invest();
  }

  /** Anything a player can click, with no idea why. */
  random() {
    const { sim } = this, open = [...sim.unlocked], i = this.pick(open)!, r = this.pick(sim.routes), p = this.pick(sim.planes);
    const types = sim.unlockedTypes();
    const acts: (() => unknown)[] = [
      () => sim.openRoute(i, this.pick(open)!), () => sim.openRoute(i, this.pick(open)!),
      () => r && sim.buyPlane(this.pick(types)!.id, r.id), () => p && sim.replacePlane(p.id), () => p && sim.sellPlane(p.id),
      () => sim.addGate(i), () => sim.upgradeAirport(i), () => sim.extendRunway(i),
      () => !this.order && sim.research(this.pick(RESEARCH)!.id), () => p && sim.applyUpgrade(p.id, this.pick(['cabin', 'tuning', 'tanks', 'efficiency'] as UpgradeId[])!),
      () => sim.openNextAirport(),
      () => this.rnd() < 0.1 && sim.unlockCountry(this.pick([...sim.airportsByCountry.keys()].filter(c => sim.countryStatus(c) === 'available')) ?? ''),
    ];
    if (sim.mustExpand) sim.unlockCountry(this.pick([...sim.airportsByCountry.keys()].filter(c => sim.countryStatus(c) === 'available')) ?? '');
    this.pick(acts)!();
    sim.flush();
  }

  private ensureCache() {
    const { sim } = this;
    if (this.cacheVer === sim.version && this.cacheCap === sim.state.routeCap) return;
    this.cacheVer = sim.version;
    this.cacheCap = sim.state.routeCap;
    this.hours.clear();
    for (const r of sim.routes) {
      const rt = sim.state.routeCap.get(r.id)?.roundTrips ?? 0;
      if (rt) {
        const h = rt * this.stop(r);
        this.hours.set(r.a, (this.hours.get(r.a) ?? 0) + h);
        this.hours.set(r.b, (this.hours.get(r.b) ?? 0) + h);
      }
    }
    let bestG: number | undefined, bestSz = 1;
    for (const [g, sz] of sim.state.groups.size) if (sz > bestSz) { bestSz = sz; bestG = g; }
    this.mainGroup = bestG;
    this.reserveVal = null;
  }

  private watch() {
    const { sim } = this, k = Math.min(1, BRAIN.every / 4);
    const used = new Map<number, number>(), hold = new Map<number, number>();
    for (const op of sim.state.planeOps.values()) {
      const at = R.gateAt(op);
      if (at >= 0) used.set(at, (used.get(at) ?? 0) + 1);
      else if (op.mode === 'hold') { const g = R.goal(op); hold.set(g, (hold.get(g) ?? 0) + 1); }
    }
    for (const i of sim.unlocked) {
      const old = this.short.get(i) ?? 0;
      const busy = (used.get(i) ?? 0) >= R.gates(sim.world, sim.state, i) && (hold.get(i) ?? 0) > 0;
      this.short.set(i, old + ((busy ? 1 : 0) - old) * k);
    }
    for (const [key, q] of sim.state.queues) { const old = this.usual.get(key) ?? 0; this.usual.set(key, old + (q.pax.length - old) * Math.min(1, BRAIN.every)); }
    this.crowded += ((sim.overflowing().size ? 1 : 0) - this.crowded) * k;
  }

  /** Share of the time that the gates of airport i are taken by the schedule, with `extra` more landings a day. Above about a half planes start to wait. */
  private load(i: number, extra = 0) {
    this.ensureCache();
    return ((this.hours.get(i) ?? 0) + extra * R.turnaround(this.sim.state, 30)) / 24 / R.gates(this.sim.world, this.sim.state, i);
  }

  /** Hours the average plane of a connection stands at a gate. */
  private stop(r: Route) { const c = this.sim.state.routeCap.get(r.id); return R.turnaround(this.sim.state, c?.roundTrips ? c.capacity / c.roundTrips : 30); }
  /** Whether a plane earns money on this distance with 70% of its seats filled by people who travel two legs. */
  private pays(t: { type: string; upgrades: UpgradeId[] }, km: number) { const s = R.planeStats(t); return 0.7 * s.seats * R.fare(2 * km) / 2 > R.flightCost(this.sim.state, s, km); }

  // ---------- network ----------

  /** Guess of how many people want to go between two places, from their size and distance. */
  private attraction(a: number, b: number) {
    const d = this.dist(a, b);
    return R.pull(this.sim.airports[a]) * R.pull(this.sim.airports[b]) / (1 + d / B.decayKm) * Math.min(1, d / B.shortHaulKm);
  }
  /** What linking airport i to the network costs, and where to. `anyCash`: also when there is not enough. */
  private link(i: number, anyCash = false): { to: number; cost: number } | null {
    const { sim } = this, { of } = sim.state.groups, main = this.main();
    let best: { to: number; cost: number } | null = null, top = 0;
    for (const o of sim.unlocked) {
      if (o === i || (main !== undefined && of.get(o) !== main)) continue;
      const c = sim.connectionCost(this.dist(i, o), sim.runway(i, o));
      if (!c.plane || (!anyCash && c.total > sim.cash)) continue;
      const v = this.attraction(i, o) / c.total / (1 + 8 * Math.max(0, this.load(o, 3) - 0.4)); // short and useful; not into an airport without room
      if (v > top) { top = v; best = { to: o, cost: c.total }; }
    }
    return best;
  }
  /** The largest connected group, undefined while there is none. */
  private main() { this.ensureCache(); return this.mainGroup; }

  private connect() {
    const { sim } = this, soon = sim.upcoming.filter(u => u.day - sim.day < 0.6).map(u => u.i);
    for (let k = 0; k < 6; k++) {
      const main = this.main(), linked = new Set(sim.routes.flatMap(r => [r.a, r.b]));
      const alone = [...[...sim.unlocked].filter(i => main === undefined || sim.state.groups.of.get(i) !== main), ...soon.filter(i => !linked.has(i))];
      if (!alone.length) return;
      const waiting = (i: number) => sim.state.unrouted.get(i)?.pax.length ?? 0;
      const next = alone.sort((x, y) => waiting(y) - waiting(x)).map(i => ({ i, to: this.link(i) })).find(x => x.to); // the busiest one there is money for
      if (!next || typeof sim.openRoute(next.i, next.to!.to) === 'string') return;
      sim.flush();
    }
  }

  /** Cash to keep: what the next airports will need. */
  private reserve(): number {
    this.ensureCache();
    if (this.reserveVal !== null) return this.reserveVal;
    const { sim } = this, main = this.main();
    const now = [...sim.unlocked].filter(i => main !== undefined && sim.state.groups.of.get(i) !== main).concat(sim.upcoming.map(u => u.i).filter(i => !sim.routes.some(r => r.a === i || r.b === i)));
    const need = now.reduce((t, i) => t + (this.link(i, true)?.cost ?? 0), 0);
    const later = need ? [] : R.openable(sim.world, sim.state, sim.ownedCountries).map(i => this.link(i, true)?.cost ?? 0).sort((x, y) => x - y);
    return (this.reserveVal = BRAIN.buffer * Math.max(need, later[Math.floor(later.length * 0.8)] ?? 100_000) + this.fund());
  }

  /** Grows with the network; not in the first weeks, when all money is needed for the first connections. */
  private fund() { const { sim } = this; return 30_000 + BRAIN.fund * Math.min(1, sim.day / 30) * Math.max(1, sim.unlocked.size / 25); }

  /** The free country: easy to reach, with many airports that are not far from there. */
  private expand() {
    const { sim } = this;
    const cost = (cc: string) => {
      const list = sim.airportsByCountry.get(cc)!, main = this.link(list[0].i, true)?.cost ?? Infinity;
      return main + 40 * list.slice(1).reduce((t, a) => t + this.dist(list[0].i, a.i), 0) / list.length;
    };
    const cc = [...sim.airportsByCountry.keys()].filter(c => sim.countryStatus(c) === 'available').map(c => ({ c, v: cost(c) })).sort((x, y) => x.v - y.v)[0];
    if (cc) { sim.unlockCountry(cc.c); sim.flush(); }
  }

  /** Opens the next airport ahead of time when the network has room for it and there is money to link it. */
  private grow() {
    const { sim } = this, main = this.main();
    if (main === undefined || sim.overflowing().size || !sim.canOpenNext()) return;
    if ([...sim.unlocked].some(i => sim.state.groups.of.get(i) !== main)) return;
    const young = [...sim.unlocked].filter(i => sim.day - sim.state.opened.get(i)! < B.rampDays).length;
    if (young + 1 > BRAIN.pace * (this.saving ? 0.5 : 1) * sim.unlocked.size || sim.cash < this.reserve() - 0.5 * this.fund() + 60_000 * (young + 1)) return;
    let n = 0; for (const q of sim.state.queues.values()) if (q.pax.length > 0.6 * sim.queueSoft(q.at)) n++;
    if (n > 0.06 * sim.state.queues.size || [...this.short.values()].filter(x => x > 0.5).length > 0.05 * sim.unlocked.size) return; // also not while planes keep waiting for a gate
    sim.openNextAirport(); sim.flush(); this.connect();
  }

  // ---------- capacity ----------

  private seats(t: { type: string; upgrades: UpgradeId[] }, r: Route) { const s = R.planeStats(t); return s.seats * this.sim.roundTrips(s, r.dist); }

  /** Room for the planes of one more connection at both ends. */
  private fits(a: number, b: number, urgent = false) { return Math.max(this.load(a, 2), this.load(b, 2)) < BRAIN.gates * (urgent ? 1.6 : 1); }

  /** Queues that are filling up, the worst first, each solved with what gives the most seats per dollar. */
  private relieve() {
    const { sim } = this;
    const routeById = new Map(sim.routes.map(r => [r.id, r]));
    const todo: { q: Queue; r: Route; cap: number; grows: number; bad: number }[] = [];
    for (const [key, q] of sim.state.queues) {
      const r = routeById.get(key >> 1); if (!r) continue;
      const cap = sim.state.routeCap.get(r.id)?.capacity ?? 0, grows = Math.max(0, q.pax.length - this.usual.get(key)!), full = (q.pax.length + BRAIN.ahead * grows) / sim.queueSoft(q.at), busy = q.joined / Math.max(1, cap);
      if (full > BRAIN.full || (busy > BRAIN.busy && full > 0.25)) todo.push({ q, r, cap, grows, bad: full + busy + 2 * q.over });
    }
    todo.sort((x, y) => y.bad - x.bad);
    const keep = this.reserve();
    for (const { q, r, cap, grows } of todo) {
      const soft = sim.queueSoft(q.at), urgent = q.pax.length > 0.9 * soft || q.over > 0;
      if (sim.day - (this.touched.get(r.id) ?? -9) < (urgent ? 0.5 : 2)) continue;
      const budget = sim.cash - (urgent ? 0 : keep), left = Math.max(0.5, sim.graceDays - 0.5 - q.over);
      const need = Math.max(q.joined * 1.15 - cap + Math.max(0, q.pax.length - 0.6 * soft) / left, grows, 5);
      const options: { v: number; run(): unknown }[] = [];
      const offer = (cost: number, gain: number, run: () => unknown) => { if (cost <= budget && gain > 0) options.push({ v: Math.min(gain, need) / (cost + 10_000), run }); };
      // One gate per connection: more planes than about one per two gate times only wait for each other
      const trips = sim.state.routeCap.get(r.id)?.roundTrips ?? 0, room = trips < (urgent ? 0.7 : 0.4) * 24 / this.stop(r);
      const tight = [r.a, r.b].sort((x, y) => this.load(y) + this.short.get(y)! - this.load(x) - this.short.get(x)!)[0], jam = Math.max(this.short.get(r.a)!, this.short.get(r.b)!), enough = need <= 5 || q.joined < (jam > 0.25 ? 0.8 : 0.55) * cap; // enough seats, but they do not get to land
      const gate = sim.gateCost(tight);
      if (gate !== null && !sim.airportLock(tight, 'gates') && (this.load(tight) > 0.45 || this.short.get(tight)! > 0.3)) offer(gate, need, () => sim.addGate(tight));
      if (room && !enough) for (const t of sim.unlockedTypes()) {
        const o = sim.offer(t, r.dist, sim.runway(r.a, r.b)), trip = sim.roundTrips(t, r.dist);
        const flow = Math.min(1, 2 * (1.05 - this.load(tight, trip))); // the fuller the gates, the longer it circles
        if (typeof o !== 'string' && urgent && this.pays({ type: t.id, upgrades: o.upgrades }, r.dist)) offer(o.price, flow * this.seats({ type: t.id, upgrades: o.upgrades }, r), () => sim.buyPlane(t.id, r.id));
      }
      const old = sim.planes.filter(p => p.route === r.id).sort((x, y) => this.seats(x, r) - this.seats(y, r))[0], rep = old && sim.replacement(old);
      if (rep && !enough && this.pays({ type: rep.type.id, upgrades: rep.upgrades }, r.dist) && (urgent || q.joined > 0.7 * cap)) offer(rep.price, this.seats({ type: rep.type.id, upgrades: rep.upgrades }, r) - this.seats(old, r), () => sim.replacePlane(old.id));
      // A way around it takes people off this connection, and off the gates at both ends
      if (budget > 0 && (urgent || trips > 6 || this.load(tight) > 0.4)) for (const o of this.bypasses(r, (a, b, cost) => cost <= budget && this.fits(a, b, urgent))) {
        const t = Sim.type(o.type), seats = t.seats * sim.roundTrips(t, this.dist(o.a, o.b));
        offer(o.cost, 1.5 * Math.min(o.pax, 1.2 * seats), () => sim.openRoute(o.a, o.b));
      }
      const best = options.sort((x, y) => y.v - x.v)[0];
      if (best) { best.run(); this.touched.set(r.id, sim.day); sim.flush(); }
      if ((q.over > 1.2 || (urgent && !best)) && q.pax.length > soft) { sim.upgradeAirport(q.at); sim.flush(); }
    }
  }

  private addGates() {
    const { sim } = this;
    for (const [i, n] of [...this.short].sort((x, y) => this.load(y[0]) - this.load(x[0]))) {
      const cost = sim.airportLock(i, 'gates') ? null : sim.gateCost(i);
      if (n < 0.2 && this.load(i) < 0.75 * BRAIN.gates) continue;
      if (cost !== null && (!this.saving || n > 0.3 || this.load(i) > BRAIN.gates) && sim.cash - this.reserve() * BRAIN.early > cost && !sim.addGate(i)) { this.short.set(i, 0); sim.flush(); return; }
    }
  }

  // ---------- money ----------

  private invest() {
    const { sim } = this;
    // Seats that fly empty
    for (const r of [...sim.routes]) {
      const st = sim.routeStats.get(r.id), last = sim.planes.filter(p => p.route === r.id).sort((x, y) => this.seats(x, r) - this.seats(y, r))[0];
      if (!st || r.planes.length < 2 || sim.day - (this.touched.get(r.id) ?? 0) < 12) continue;
      const left = st.capacity - this.seats(last, r);
      if (st.desired < 1.4 * left && [0, 1].every(d => (sim.state.queues.get(r.id * 2 + d)?.joined ?? 0) < 0.85 * left) && [0, 1].every(d => (sim.state.queues.get(r.id * 2 + d)?.pax.length ?? 0) < 0.3 * sim.queueSoft(d ? r.b : r.a))) { sim.sellPlane(last.id); this.touched.set(r.id, sim.day); sim.flush(); }
    }
    const free = () => sim.cash - this.reserve();
    // Longer runways where bigger planes would replace many small ones
    for (const r of [...sim.routes].sort((x, y) => y.planes.length - x.planes.length).slice(0, 3)) if (r.planes.length > 3) {
      const type = sim.unlockedTypes().filter(t => t.range >= r.dist && t.runway > sim.runway(r.a, r.b)).pop(), ends = type ? [r.a, r.b].filter(i => sim.runway(i) < type.runway) : [];
      const cost = ends.reduce((t, i) => t + (type!.runway - sim.runway(i)) * B.runwayPerM * sim.perk('runwayPrice'), 0);
      if (ends.length && cost < 0.5 * free() && ends.every(i => !sim.airportLock(i, 'runway'))) { for (const i of ends) while (sim.runway(i) < type!.runway && !sim.extendRunway(i)); sim.flush(); break; }
    }
    // Better cabins and engines in the planes there are
    for (const u of ['cabin', 'efficiency', 'tuning'] as UpgradeId[]) if (sim.researched.has(u)) {
      const todo = sim.planes.filter(p => !p.upgrades.includes(u)), cost = todo.reduce((t, p) => t + sim.upgradeCost(p), 0);
      if (todo.length && cost < 0.5 * free()) { sim.applyUpgradeFleet(u); sim.flush(); }
    }
    const goal = this.goal(), airport = 120_000 * sim.unlocked.size / Math.max(2_000, sim.profitPerDay); // days in which one more airport pays itself back
    this.saving = false;
    if (goal && goal.days < airport) {
      const step = this.path(goal.id).find(id => [null, 'Not enough cash'].includes(sim.researchCheck(id)))!, spare = sim.cash - this.reserve() + 0.5 * this.fund(), cost = RESEARCH_BY_ID.get(step)!.cost;
      if (spare > cost) { sim.research(step); sim.flush(); }
      else this.saving = cost - spare < BRAIN.patience * sim.profitPerDay;
    }
    if (!this.saving && free() > 100_000) this.shortcut(free());
  }

  /** A technology and everything it still needs, in order. */
  private path(id: string): string[] {
    const out: string[] = [], add = (x: string) => { if (this.sim.researched.has(x) || out.includes(x)) return; const r = RESEARCH_BY_ID.get(x)!; r.requires.forEach(add); out.push(x); };
    add(id);
    return out;
  }
  /** What to research next: what pays itself back first, all requirements included; and in how many days. */
  private goal(): { id: string; days: number } | undefined {
    const { sim } = this;
    if (this.order) { const id = this.order.find(x => !sim.researched.has(x)); return id ? { id, days: 0 } : undefined; }
    // An airport that is full and may not grow: nothing else helps there for long
    for (const kind of ['gates', 'queue'] as const) {
      const stuck = [...sim.unlocked].find(i => sim.airportLock(i, kind) && (kind === 'gates' ? this.short.get(i)! > 0.3 || this.load(i) > 0.55 : sim.overflowing().has(i)));
      if (stuck !== undefined) return { id: RESEARCH_BY_NAME.get(sim.airportLock(stuck, kind)!)!.id, days: 0 };
    }
    const income = Math.max(10_000, sim.state.measured.revenue), cost = sim.daily.cost, profit = Math.max(2_000, sim.profitPerDay), n = Math.max(1, sim.routes.length);
    const types = sim.unlockedTypes(), size = Math.max(...types.map(t => t.seats * t.speed)), perSeat = Math.min(...types.map(t => t.costPerKm / t.seats));
    const gates = Math.max(0, ...this.short.values()), open = [...sim.unlocked], share = (f: (i: number) => boolean) => open.filter(f).length / open.length;
    const full = Math.min(1, 0.4 * open.filter(i => sim.airportLock(i, 'gates') && this.load(i) > 0.4).length), stuck = share(i => !!sim.airportLock(i, 'queue'));
    const thick = Math.min(1, 0.2 * sim.routes.filter(r => r.planes.length > 3).length); // these need bigger planes, not more of them
    const short = sim.routes.filter(r => sim.runway(r.a, r.b) < 1800).length / n;
    const load = sim.state.measured.pax / Math.max(1, sim.routes.reduce((t, r) => t + 2 * (sim.routeStats.get(r.id)?.capacity ?? 0), 0));
    const calm = !sim.overflowing().size && this.crowded < 0.15 && load < 0.65 && gates < 0.4;
    /** Dollars a day it saves or earns, roughly. */
    const worthOf = new Map<string, number>();
    const worth = (r: (typeof RESEARCH)[number]): number => {
      let cached = worthOf.get(r.id);
      if (cached !== undefined) return cached;
      const t = r.unlocksType ? AIRCRAFT_BY_ID.get(r.unlocksType) : undefined;
      let v = 0;
      if (t) {
        const usable = sim.routes.filter(x => x.dist <= t.range && sim.runway(x.a, x.b) >= t.runway).length / n;
        v += usable * (0.5 * cost * Math.max(0, 1 - t.costPerKm / t.seats / perSeat) + income * (0.12 + 0.1 * gates + 0.2 * thick) * Math.min(2, Math.max(0, t.seats * t.speed / size - 1)));
      }
      if (r.upgrade) v += { cabin: 0.08 * cost + 0.02 * income, tuning: 0.03 * income, efficiency: 0.08 * cost, tanks: 0.002 * income }[r.upgrade];
      if (r.opens?.gates) v += income * (0.005 + 0.15 * full);
      if (r.opens?.queue) v += income * (0.01 + 0.15 * this.crowded) * stuck + 2_000 * stuck; // also an insurance
      if (r.opens?.runway) v += income * 0.02 * short;
      const parts = { cost, turnaround: income * (0.2 + 0.4 * gates), queue: 0.1 * income, grace: 0.05 * income, drain: 0.05 * income, holding: 0.1 * gates * income, planePrice: 0.4 * profit, gatePrice: 0.2 * profit, routePrice: 0.3 * profit, runwayPrice: 0, retrofit: 0.05 * profit };
      for (const [k, m] of Object.entries(r.perks ?? {})) v += (k === 'queue' || k === 'grace' ? m - 1 : 1 - m) * parts[k as keyof typeof parts];
      worthOf.set(r.id, cached = v + (r.demand ?? 0) * income * (calm ? 0.4 : -0.3)); // more people pay only while there are seats for them
      return cached;
    };
    let best: { id: string; days: number } | undefined;
    for (const r of RESEARCH) if (!sim.researched.has(r.id)) {
      const all = this.path(r.id).map(id => RESEARCH_BY_ID.get(id)!), days = all.reduce((t, x) => t + x.cost, 0) / Math.max(1, all.reduce((t, x) => t + worth(x), 0));
      if (days < (best?.days ?? Infinity)) best = { id: r.id, days };
    }
    return best;
  }

  /** Journeys lately (statistics screen): airports on the way and travellers a day in both directions. */
  private trips() {
    const { sim } = this;
    if (this.seen.day === sim.day) return this.seen;
    const list: Trip[] = [], byEdge = new Map<number, { trip: Trip; idx: number }[]>();
    const dayNow = sim.day, rateDays = B.rateDays;
    for (const [key, [rate, , day]] of sim.state.journeys) {
      const first = key.indexOf('-');
      if (first === key.lastIndexOf('-')) continue; // 2-airport direct flight: path.length <= 2
      const r = rate * Math.exp((day - dayNow) / rateDays);
      if (r <= 0.05) continue;
      let parsed = this.pathCache.get(key);
      if (!parsed) {
        const path = key.split('-').map(Number);
        let km = 0;
        for (let k = 1; k < path.length; k++) km += this.dist(path[k - 1], path[k]);
        this.pathCache.set(key, parsed = { path, km });
      }
      const trip: Trip = { path: parsed.path, km: parsed.km, rate: r };
      list.push(trip);
      for (let k = 0; k < parsed.path.length - 1; k++) {
        const ek = R.pairKey(parsed.path[k], parsed.path[k + 1]);
        let bucket = byEdge.get(ek);
        if (!bucket) byEdge.set(ek, bucket = []);
        const prev = bucket[bucket.length - 1];
        if (prev && prev.trip === trip) prev.idx = -1; // rare backtracking path uses the same edge twice
        else bucket.push({ trip, idx: k });
      }
    }
    this.seen = { day: sim.day, list, byEdge };
    return this.seen;
  }
  /** Possible new connections that would take people off connection `r`, or off any (null), and how many a day per direction: everybody
   *  whose journey gets faster by the timetable. `km` = what they fly less. */
  private bypasses(r: Route | null, accept?: (a: number, b: number, cost: number) => boolean) {
    const { sim } = this, { base, nodeOf, nodes } = sim.state.routing, n = nodes.length, seen = this.trips(), pairs = new Map<number, { a: number; b: number; rate: number }>();
    let list: Trip[];
    if (r) {
      const entries = seen.byEdge.get(R.pairKey(r.a, r.b)) ?? [];
      list = entries.map(e => e.trip);
      for (let ei = 0; ei < entries.length; ei++) {
        const { trip: { path, rate }, idx } = entries[ei];
        if (idx >= 0) {
          for (let x = 0; x <= idx; x++) for (let y = Math.max(x + 2, idx + 1); y < path.length; y++) {
            const p = path[x], q = path[y], a = p < q ? p : q, b = p < q ? q : p, k = a * 100000 + b, old = pairs.get(k);
            if (old) old.rate += rate; else pairs.set(k, { a, b, rate });
          }
        } else {
          for (let x = 0; x < path.length - 2; x++) for (let y = x + 2; y < path.length; y++) {
            let hit = false;
            for (let m = x; m < y; m++) if ((path[m] === r.a && path[m + 1] === r.b) || (path[m] === r.b && path[m + 1] === r.a)) { hit = true; break; }
            if (!hit) continue;
            const p = path[x], q = path[y], a = p < q ? p : q, b = p < q ? q : p, k = a * 100000 + b, old = pairs.get(k);
            if (old) old.rate += rate; else pairs.set(k, { a, b, rate });
          }
        }
      }
    } else {
      list = seen.list;
      for (let li = 0; li < list.length; li++) {
        const { path, rate } = list[li];
        for (let x = 0; x < path.length - 2; x++) for (let y = x + 2; y < path.length; y++) {
          const p = path[x], q = path[y], a = p < q ? p : q, b = p < q ? q : p, k = a * 100000 + b, old = pairs.get(k);
          if (old) old.rate += rate; else pairs.set(k, { a, b, rate });
        }
      }
    }
    const out: { a: number; b: number; cost: number; type: string; pax: number; km: number }[] = [];
    for (const { a, b } of [...pairs.values()].sort((x, y) => y.rate - x.rate).slice(0, 25)) {
      const c = sim.routeCheck(a, b), t = c.plane?.type, ia = nodeOf[a], ib = nodeOf[b];
      if (!t || ia < 0 || ib < 0 || (!c.ok && c.reason !== 'Not enough cash') || (accept && !accept(a, b, c.cost))) continue;
      const h = 24 / sim.roundTrips(t, c.dist) + B.layoverH; // half its round trip, plus the wait
      let pax = 0, km = 0;
      const rowA = ia * n, rowB = ib * n;
      for (let li = 0; li < list.length; li++) {
        const { path, km: pathKm, rate } = list[li];
        const p0 = path[0], pEnd = path[path.length - 1];
        const s = nodeOf[p0], e = nodeOf[pEnd]; if (s < 0 || e < 0) continue;
        const ab = base[rowA + s] + base[rowB + e], ba = base[rowB + s] + base[rowA + e];
        if (Math.min(ab, ba) + h >= base[e * n + s]) continue;
        const p = ab < ba ? a : b, q = ab < ba ? b : a;
        const d1 = p0 === p ? 0 : this.dist(p0, p) * 1.1;
        const d2 = q === pEnd ? 0 : this.dist(q, pEnd) * 1.1;
        pax += rate / 2; km += rate * (pathKm - d1 - d2);
      }
      out.push({ a, b, cost: c.cost, type: t.id, pax, km });
    }
    return out;
  }
  /** A direct connection earns nothing extra (the fare is the same) but frees the seats of the detour: worth it when that saves more than its plane costs. */
  private shortcut(budget: number) {
    const { sim } = this;
    if (sim.day < this.looked + 1) return;
    this.looked = sim.day;
    let best: { a: number; b: number } | undefined, top = BRAIN.direct;
    for (const o of this.bypasses(null, (a, b, cost) => cost < budget && this.fits(a, b))) {
      const t = Sim.type(o.type), d = this.dist(o.a, o.b), v = o.km / 0.65 / (2 * sim.roundTrips(t, d) * d * t.seats);
      if (v > top) { top = v; best = o; }
    }
    if (best) { sim.openRoute(best.a, best.b); sim.flush(); }
  }
}
