// Sim facade: static world, queries and player commands. The simulation itself runs as scheduled systems
// (systems/) over one plain-data state (state.ts); see gameplan.md §7 "Simulation architecture".
// No rendering or DOM code here. tick(dtDays) advances a fraction of a day; rates are per day.
import { AIRCRAFT, B, RESEARCH, UPGRADE_EFFECT, type AircraftType, type AirportUpgrade, type Perk, type UpgradeId } from './balance.ts';
import { deboard } from './passengers.ts';
import * as R from './rules.ts';
import { Scheduler } from './scheduler.ts';
import { createState, type Env, type Plane, type PlaneStats, type Queue, type Route, type SimState, type World } from './state.ts';
import { bySize } from './subset.ts';
import { SYSTEMS } from './systems/index.ts';
import { distanceKm, type WorldData } from './types.ts';

/** A plane as sold for a certain distance. */
export interface Offer { type: AircraftType; upgrades: UpgradeId[]; price: number }
export type CountryStatus = 'owned' | 'available' | 'locked';
type Result = string | null; // null = ok, otherwise reason

export class Sim {
  readonly world: World;
  readonly state: SimState;
  readonly scheduler = new Scheduler<Env>(SYSTEMS);
  private readonly env: Env;
  version = 0; // bumps on every change so the UI can re-render

  private availCache: { key: string; set: Set<string> } | null = null;
  private routePairsCache: { ver: number; set: Set<number> } | null = null;

  /** `airports`: IATA codes that exist in this run (default all). */
  constructor(data: WorldData, opts: { seed?: number; airports?: string[] } = {}) {
    const keep = opts.airports && new Set(opts.airports);
    const airports = data.airports.filter(a => !keep || keep.has(a.iata)).map((a, i) => ({ ...a, i }));
    this.world = { airports, countries: new Map(), airportsByCountry: new Map(), dist: new Float32Array(airports.length ** 2) };
    for (const c of data.countries) this.world.countries.set(c.cc, c);
    for (const a of airports) {
      if (!this.world.airportsByCountry.has(a.cc)) this.world.airportsByCountry.set(a.cc, []);
      this.world.airportsByCountry.get(a.cc)!.push(a);
    }
    for (const list of this.world.airportsByCountry.values()) list.sort(bySize);
    const n = airports.length;
    for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) this.world.dist[i * n + j] = this.world.dist[j * n + i] = distanceKm(airports[i], airports[j]);
    this.state = createState(B.startCash, B.repStart, (opts.seed ?? 1) >>> 0);
    this.env = { world: this.world, state: this.state };
  }

  // ---------- state access (UI and scripts read these; the state object itself is the source of truth) ----------

  get airports() { return this.world.airports; }
  get countries() { return this.world.countries; }
  get airportsByCountry() { return this.world.airportsByCountry; }
  get started() { return this.state.started; }
  get over() { return this.state.over; }
  get day() { return this.state.day; }
  get cash() { return this.state.cash; }
  set cash(v: number) { this.state.cash = v; } // debug/scripts
  get reputation() { return this.state.reputation; }
  set reputation(v: number) { this.state.reputation = v; this.changed('market'); } // debug/scripts
  get researched() { return this.state.researched; }
  get ownedCountries() { return this.state.ownedCountries; }
  /** Open airports. */
  get unlocked() { return this.state.unlocked; }
  get capLevel() { return this.state.capLevel; }
  get routes() { return this.state.routes; }
  get planes() { return this.state.planes; }
  get routeStats() { return this.state.routeStats; }
  get daily() { return this.state.daily; }
  get runId() { return this.state.runId; }
  get seed() { return this.state.seed; }
  /** Announced airports with their fixed opening day. */
  get upcoming() { return this.state.upcoming; }
  /** The player has to pick a country, for free. The UI pauses the game until then; tick() itself does not stop. */
  get mustExpand() { return this.state.mustExpand; }
  /** Score: airports in the largest connected group, and its highest value this run. */
  get connected() { return this.state.connected; }
  get best() { return this.state.best; }

  // ---------- static helpers ----------

  static fare = R.fare;
  static type = R.aircraftType;

  // ---------- queries ----------

  get date(): Date { return new Date(Date.UTC(1950, 0, 1) + this.state.day * 86_400_000); }
  /** A game day as a date, e.g. "12 Jan". */
  dateText(day: number): string { return new Date(Date.UTC(1950, 0, 1) + day * 86_400_000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }); }
  /** Passengers/day that really appeared at `from` for `to` lately. */
  appearing(from: number, to: number): number { return R.appearing(this.world, this.state, from, to); }
  /** Passengers/day between two airports, both directions, once the demand of both has built up. For scripts: hidden from the player. */
  potential(a: number, b: number): number {
    const one = (from: number, to: number) => {
      const w = R.pickWeight(this.world, this.state, from, to), d = this.state.spawn.get(from);
      let all = d?.cum.at(-1) ?? 0;
      if (!d) for (const o of this.unlocked) all += R.pickWeight(this.world, this.state, from, o);
      const now = d && this.unlocked.has(to) ? w * R.ramp(this.state, to) : 0; // its part of `all`
      return R.spawnRate(this.world, this.state, from) * w / (all - now + w);
    };
    return one(a, b) + one(b, a);
  }

  /** Speed of the planes at airport i as travellers know it, and the demand multiplier it gives. */
  airSpeed(i: number) { const speed = R.airSpeed(this.state, i); return { speed, demand: R.speedDemand(speed) }; }

  /** Expected change of demand over the next days at the airports that are open now (0.1 = +10%), and what causes it: the
   *  market, and what still has to build up at new airports, from research and from faster planes. */
  forecast(days: number) {
    const s = this.state, speeds = R.planeSpeeds(s), known = R.market(s.day) * R.researchDemand(s), left = 1 - Math.exp(-days / B.demandEaseDays);
    let now = 0, later = 0, soon = 0, full = 0;
    for (const i of this.unlocked) {
      const w = R.pull(this.airports[i]), v = R.airSpeed(s, i);
      soon += w * R.ramp(s, i); full += w * R.ramp(s, i, days);
      now += w * R.speedDemand(v); later += w * R.speedDemand(v + ((speeds.get(i) ?? B.baseSpeed) - v) * left);
    }
    const market = R.market(s.day + days) / R.market(s.day) - 1, research = (known / s.appeal - 1) * left, planes = now ? later / now - 1 : 0, airports = soon ? full / soon - 1 : 0;
    return { market, research, planes, airports, total: (1 + market) * (1 + research) * (1 + planes) * (1 + airports) - 1 };
  }
  /** Multiplier of research for one thing, see rules.perk. */
  perk(p: Perk): number { return R.perk(this.state, p); }
  price(t: AircraftType): number { return t.price * this.perk('planePrice'); }
  /** Price of an upgrade as a share of the plane's. */
  get retrofitShare() { return B.upgradeApplyFactor * this.perk('retrofit'); }
  /** Round trips per day with the ground time of now. */
  roundTrips(p: { speed: number; seats: number }, km: number): number { return R.roundTrips(p.speed, km, R.turnaround(this.state, p.seats)); }

  unlockedTypes(): AircraftType[] { return R.unlockedTypes(this.state); }
  planeStats(p: { type: string; upgrades: UpgradeId[] }): PlaneStats { return R.planeStats(p); }
  /** Best range among unlocked types, counting researched range upgrades. */
  reach(): number {
    const tanks = this.researched.has('tanks') ? UPGRADE_EFFECT.tanks.range! : 1;
    return Math.max(...this.unlockedTypes().map(t => t.range)) * tanks;
  }
  /** Gates of airport i, how many are taken, and how many planes are about to land (taken too) or holding for one (of one connection, when given).
   *  `taken`: per taken gate (one per connection) whether its plane is about to land, and its tone: 'warn' = a plane of the same connection waits for it, 'bad' = other connections wait for any gate.
   *  `short`: whether the given connection is one of those. */
  gates(i: number, route?: number) {
    const { used, routes, landing, holding } = R.gateUse(this.state, i), count = (ops: typeof holding) => ops.filter(o => route === undefined || o.route === route).length;
    const total = R.gates(this.world, this.state, i), short = new Set(holding.map(o => o.route).filter(r => !routes.has(r))).size > total - used;
    const taken = [...routes].map(r => ({ soon: landing.some(o => o.route === r), tone: holding.some(o => o.route === r) ? 'warn' : short ? 'bad' : '' })).sort((x, y) => +x.soon - +y.soon);
    return { total, used, taken, landing: count(landing), holding: count(holding), short: short && route !== undefined && !routes.has(route) };
  }
  /** Price of one more gate, null at the maximum. */
  gateCost(i: number): number | null { const c = B.gateCost[R.gates(this.world, this.state, i) - 1]; return c ? c * this.perk('gatePrice') : null; }
  /** Name of the technology without which airport i cannot get the next gate, queue level or longer runway. */
  airportLock(i: number, kind: AirportUpgrade): string | undefined {
    const next = kind === 'gates' ? R.gates(this.world, this.state, i) + 1 : kind === 'queue' ? (this.capLevel.get(i) ?? 1) + 1 : this.runwayExtension(i)?.type.runway ?? 0;
    return R.missingTech(this.state, kind, next)?.name;
  }
  /** Soft cap of each queue at airport i. */
  queueSoft(i: number): number { return R.queueSoft(this.world, this.state, i); }
  /** The same one queue level up. */
  queueSoftNext(i: number): number { return R.queueSoftAt(this.world, this.state, i, (this.capLevel.get(i) ?? 1) + 1); }
  /** Days a queue may overflow before it costs reputation. */
  get graceDays() { return R.graceDays(this.state); }
  queueLevel(q: Queue) { return R.queueLevel(this.state, q, this.queueSoft(q.at)); }
  /** Outgoing connections of airport i: the queue at i towards `to`, and how many people a day join it. */
  outgoing(i: number) {
    return this.routes.filter(r => r.a === i || r.b === i).map(r => {
      const dir = r.a === i ? 0 : 1, q = this.state.queues.get(r.id * 2 + dir);
      return { route: r.id, to: dir ? r.a : r.b, queue: q?.pax.length ?? 0, level: q ? this.queueLevel(q) : 'ok' as const, demand: q?.joined ?? 0 };
    });
  }
  /** Planes of a connection that are on the ground at airport `at`, with the people on board now. */
  landed(route: number, at: number) {
    return this.planes.flatMap(p => {
      const op = p.route === route ? this.state.planeOps.get(p.id) : undefined;
      return op && (op.mode === 'deboard' || op.mode === 'board') && R.origin(op) === at ? [{ id: p.id, mode: op.mode, load: op.pax.length, seats: R.planeStats(p).seats }] : [];
    });
  }
  /** People at airport i whose destination cannot be reached, by destination (most first). */
  stranded(i: number) {
    const q = this.state.unrouted.get(i), by = new Map<number, number>();
    for (const p of q?.pax ?? []) by.set(p.dest, (by.get(p.dest) ?? 0) + 1);
    return { n: q?.pax.length ?? 0, level: q ? this.queueLevel(q) : 'ok' as const, to: [...by].map(([dest, n]) => ({ dest, n })).sort((x, y) => y.n - x.n) };
  }
  /** Airports with a queue above its soft cap; 'drain' = for so long that it costs reputation. */
  overflowing(): Map<number, 'over' | 'drain'> {
    const map = new Map<number, 'over' | 'drain'>();
    for (const q of R.allQueues(this.state)) {
      const l = this.queueLevel(q);
      if (l === 'drain' || (l === 'over' && !map.has(q.at))) map.set(q.at, l);
    }
    return map;
  }
  /** Open airports without any connection. Start airports only count after losing one: at the start none has a connection yet. */
  unconnected(): number[] {
    const { opened, closedAt } = this.state, linked = new Set(this.routes.flatMap(r => [r.a, r.b]));
    return [...this.unlocked].filter(i => !linked.has(i) && (opened.get(i)! >= 0 || closedAt.has(i)));
  }
  /** Construction phase 0..2 of an announced airport; undefined for any other. */
  buildPhase(i: number): number | undefined {
    return this.upcoming.some(u => u.i === i) ? Math.min(2, Math.floor(this.countdown(i, 'soon') * 3)) : undefined;
  }
  /** Countdown circle of airport i, 0..1: full when it opens ('soon'), starts to cost reputation ('over') or does so at full speed ('drain').
   *  'unconnected' is no countdown: how full its busiest queue is. */
  countdown(i: number, kind: 'soon' | 'unconnected' | 'over' | 'drain'): number {
    if (kind === 'soon') {
      const u = this.upcoming.find(x => x.i === i);
      return u ? Math.max(0, Math.min(1, 1 - (u.day - this.day) / B.previewDays)) : 1;
    }
    const here = R.allQueues(this.state).filter(q => q.at === i);
    if (kind === 'unconnected') return Math.min(1, Math.max(0, ...here.map(q => q.pax.length)) / this.queueSoft(i));
    const active = here.filter(q => this.queueLevel(q) === kind);
    // A queue around its limit drops below it with every departure: its notification stays a while, so the circle does too
    return R.overflowShare(this.state, Math.max(0, ...(active.length ? active : here).map(q => q.over)), kind);
  }
  /** Change of the score when a and b get connected (an announced airport counts as open). */
  previewConnect(a: number, b: number): number {
    const { of, size } = this.state.groups, ga = of.get(a), gb = of.get(b);
    if (ga !== undefined && ga === gb) return 0;
    return Math.max(this.connected, (size.get(ga!) ?? 1) + (size.get(gb!) ?? 1)) - this.connected;
  }
  /** Change of the score when a connection closes. */
  previewClose(id: number): number {
    return R.mainSize(R.groups(this.unlocked, this.routes.filter(r => r.id !== id && R.operates(this.state, r))).size) - this.connected;
  }
  /** The connection of every leg of a path; undefined for one that has been closed. */
  routesOn(path: number[]): (Route | undefined)[] {
    return path.slice(1).map((b, k) => this.routes.find(r => R.pairKey(r.a, r.b) === R.pairKey(path[k], b)));
  }
  /** Measured travellers/day and profit/day of a route (from actual departures). */
  routeResult(id: number) {
    const m = this.state.routeOps.get(id), cost = this.state.routeCap.get(id)?.cost ?? 0;
    return { pax: m?.pax ?? 0, revenue: m?.revenue ?? 0, cost, profit: (m?.revenue ?? 0) - cost };
  }
  /** Load of the last departure (0..1) and measured profit/day of one plane. */
  planeResult(id: number) {
    const p = this.planes.find(x => x.id === id), op = this.state.planeOps.get(id);
    const r = p && this.routes.find(x => x.id === p.route);
    if (!p || !r || !op) return { load: 0, revenue: 0, cost: 0, profit: 0 };
    const s = R.planeStats(p), cost = this.roundTrips(s, r.dist) * 2 * R.flightCost(this.state, s, r.dist);
    return { load: op.load, revenue: op.revenue, cost, profit: op.revenue - cost };
  }
  /** Measured profit per day (ticket income from departures minus operating cost). */
  get profitPerDay() { return this.state.measured.revenue - this.state.daily.cost; }
  /** 0 when the player has to expand. */
  countryPrice(cc: string): number {
    return this.mustExpand ? 0 : Math.max(B.countryPriceMin, Math.round(B.countryPriceK * Math.sqrt(this.countries.get(cc)?.pop ?? 0.1) / 1000) * 1000);
  }
  routeCost(km: number): number { return Math.round((B.routeBase + B.routePerKm * km) * this.perk('routePrice') / 1000) * 1000; }

  /** 'available' = its main airport can be served by an unlocked aircraft from an open airport. */
  countryStatus(cc: string): CountryStatus {
    if (this.ownedCountries.has(cc)) return 'owned';
    const key = `${this.unlocked.size}|${this.researched.size}|${this.ownedCountries.size}|${[...this.state.runways.values()]}`; // these only ever grow
    if (this.availCache?.key !== key) this.availCache = { key, set: R.eligibleCountries(this.world, this.state) };
    return this.availCache.set.has(cc) ? 'available' : 'locked';
  }

  /** The n countries in reach closest to the open airports (km between nearest airports), nearest first. */
  nearestCountries(n: number): { cc: string; km: number }[] {
    const open = [...this.unlocked];
    return [...this.airportsByCountry].filter(([cc]) => this.countryStatus(cc) === 'available')
      .map(([cc, list]) => ({ cc, km: Math.min(...list.flatMap(a => open.map(o => R.distance(this.world, o, a.i)))) }))
      .sort((x, y) => x.km - y.km).slice(0, n);
  }
  /** Whether an airport in the player's countries is announced or can still be. */
  canOpenNext(): boolean { return this.upcoming.length > 0 || R.openable(this.world, this.state, this.ownedCountries).length > 0; }

  /** Countries that can start: 3 airports the first aircraft can link, and another country in its reach. */
  startCountries(): string[] {
    const types = [Sim.type('sparrow')];
    return [...this.airportsByCountry.keys()].filter(cc => {
      const start = this.startAirports(cc);
      return start.length === B.startAirports && [...this.airportsByCountry].some(([c, [main]]) => c !== cc && start.some(a => R.canServe(this.world, this.state, types, false, a, main.i)));
    });
  }

  /** The airports a start in `cc` gives: its main one, then the next largest the first aircraft can reach from those. */
  startAirports(cc: string): number[] {
    const list = this.airportsByCountry.get(cc) ?? [], types = [Sim.type('sparrow')], out: number[] = [];
    while (out.length < B.startAirports) {
      const next = list.find(a => !out.includes(a.i) && (!out.length || out.some(o => R.canServe(this.world, this.state, types, false, o, a.i))));
      if (!next) break;
      out.push(next.i);
    }
    return out;
  }

  /** Runway length of airport a, or the shortest of a and b. */
  runway(a: number, b = a): number { return Math.min(R.runway(this.world, this.state, a), R.runway(this.world, this.state, b)); }
  /** Extending the runway of airport i to what the next aircraft type needs, null when every type can land. */
  runwayExtension(i: number): { type: AircraftType; cost: number } | null {
    const type = AIRCRAFT.find(t => t.runway > this.runway(i)); // sorted by runway need
    return type ? { type, cost: (type.runway - this.runway(i)) * B.runwayPerM * this.perk('runwayPrice') } : null;
  }
  /** What a new plane for this distance costs: it comes with the extra tanks when it needs them and they are researched
   *  (planes belong to a connection, so they cannot be upgraded before they are put on it). A string says why not. */
  offer(t: AircraftType, km: number, runway: number): Offer | string {
    const tanks: UpgradeId[] = t.range < km && this.researched.has('tanks') ? ['tanks'] : [];
    if (this.planeStats({ type: t.id, upgrades: tanks }).range < km) return 'Out of range';
    if (t.runway > runway) return 'Runway too short';
    return { type: t, upgrades: tanks, price: this.price(t) + tanks.length * this.upgradeCost({ type: t.id }) };
  }
  /** Cost of a new connection with its first plane: the cheapest unlocked one that can fly it. */
  connectionCost(km: number, runway = Infinity) {
    let plane: Offer | null = null, shortRunway = false;
    for (const t of this.unlockedTypes()) {
      const o = this.offer(t, km, runway);
      if (typeof o === 'string') { if (o === 'Runway too short') shortRunway = true; }
      else if (!plane || o.price < plane.price) plane = o;
    }
    const route = this.routeCost(km);
    return { route, plane, total: route + (plane?.price ?? 0), reason: plane ? '' : shortRunway ? 'Runway too short' : 'Out of range' };
  }
  /** Whether airport i can get connections: open, or announced (they start operating when it opens). */
  connectable(i: number): boolean { return this.unlocked.has(i) || this.upcoming.some(u => u.i === i); }
  /** Everything opening a->b takes. */
  routeCheck(a: number, b: number) {
    const dist = R.distance(this.world, a, b), c = this.connectionCost(dist, this.runway(a, b));
    const cost = c.total;
    let reason = c.reason;
    if (this.routePairsCache?.ver !== this.version) this.routePairsCache = { ver: this.version, set: new Set(this.routes.map(r => R.pairKey(r.a, r.b))) };
    if (a === b) reason = 'Same airport';
    else if (this.routePairsCache.set.has(R.pairKey(a, b))) reason = 'Connection exists';
    else if (!this.connectable(a) || !this.connectable(b)) reason = 'Airport not open yet';
    else if (!reason && this.cash < cost) reason = 'Not enough cash';
    return { ok: !reason, reason, dist, cost, route: c.route, plane: c.plane };
  }
  canBuyFor(typeId: string, routeId: number): Result {
    const r = this.routes.find(x => x.id === routeId);
    if (!r) return 'Not found';
    const o = this.offer(Sim.type(typeId), r.dist, this.runway(r.a, r.b));
    return typeof o === 'string' ? o : this.cash < o.price ? 'Not enough cash' : null;
  }
  researchCheck(id: string): Result {
    const r = RESEARCH.find(x => x.id === id);
    if (!r) return 'Not found';
    if (this.researched.has(id)) return 'Done';
    const missing = r.requires.filter(q => !this.researched.has(q));
    if (missing.length) return 'Needs ' + missing.map(q => RESEARCH.find(x => x.id === q)!.name).join(', ');
    if (this.cash < r.cost) return 'Not enough cash';
    return null;
  }

  // ---------- commands (the only writers of player-owned state; signals tell systems what to redo) ----------

  private spend(cost: number): Result {
    if (cost > 0 && this.state.cash < cost) return 'Not enough cash';
    this.state.cash -= cost;
    return null;
  }
  private changed(...signals: string[]) { for (const s of signals) this.scheduler.signal(s); this.version++; }
  /** Run signalled systems now without advancing time (dt 0: nothing periodic, no cash, no easing), e.g. after a
   *  command while paused. Kept out of changed() so nested/batched commands recompute only once. */
  flush() { if (this.state.started) this.scheduler.step(this.env, this.state.day, 0); }

  /** Continues a saved run; the systems rebuild what the save leaves out (see save.ts). */
  restore(saved: Partial<SimState>) {
    Object.assign(this.state, saved);
    this.changed('countries', 'fleet', 'openings');
    this.flush();
  }
  startGame(cc: string, airportIds: number[]): Result {
    if (airportIds.length !== B.startAirports || airportIds.some(i => this.airports[i]?.cc !== cc)) return `Pick ${B.startAirports} airports in one country`;
    const s = this.state;
    s.ownedCountries.add(cc);
    for (const i of airportIds) { s.unlocked.add(i); s.capLevel.set(i, 1); s.opened.set(i, -1e9); } // finite: a save (JSON) cannot hold -Infinity
    s.started = true;
    this.changed('fleet', 'openings');
    return null;
  }
  unlockCountry(cc: string): Result {
    if (this.countryStatus(cc) !== 'available') return 'Not in reach';
    const e = this.spend(this.countryPrice(cc)); if (e) return e;
    this.state.ownedCountries.add(cc); this.state.mustExpand = false; this.changed('countries'); return null;
  }
  /** Opens the announced airport now; without one, the next airport is picked as usual and opens at once. Free. */
  openNextAirport(): number | string {
    const s = this.state;
    if (s.over || !this.canOpenNext()) return 'No airports left to open';
    if (!s.upcoming.length) { s.growth = 1; this.changed('countries'); this.flush(); } // worldGrowth announces one
    const next = s.upcoming[0];
    next.day = s.day; this.changed('countries'); return next.i;
  }
  upgradeAirport(i: number): Result {
    const lvl = this.capLevel.get(i) ?? 1;
    if (!this.unlocked.has(i) || lvl >= 3 || this.airportLock(i, 'queue')) return 'Not possible';
    const e = this.spend(B.capUpgrade[lvl - 1]); if (e) return e;
    this.state.capLevel.set(i, lvl + 1); this.changed(); return null;
  }
  addGate(i: number): Result {
    const cost = this.gateCost(i);
    if (!this.unlocked.has(i) || cost === null || this.airportLock(i, 'gates')) return 'Not possible';
    const e = this.spend(cost); if (e) return e;
    this.state.gates.set(i, R.gates(this.world, this.state, i) + 1); this.changed(); return null;
  }
  extendRunway(i: number): Result {
    const x = this.runwayExtension(i);
    if (!this.unlocked.has(i) || !x || this.airportLock(i, 'runway')) return 'Not possible';
    const e = this.spend(x.cost); if (e) return e;
    this.state.runways.set(i, x.type.runway); this.changed(); return null;
  }
  /** Opens a connection with its first plane. */
  openRoute(a: number, b: number): number | string {
    const c = this.routeCheck(a, b);
    if (!c.ok) return c.reason;
    this.state.cash -= c.route;
    const r: Route = { id: this.state.nextId++, a, b, dist: c.dist, planes: [] };
    this.state.routes.push(r);
    this.addPlane(c.plane!, r);
    return r.id;
  }
  sellValue(p: Plane): number { return this.price(Sim.type(p.type)) * B.sellFactor; }
  /** Closes the connection and sells its planes. */
  closeRoute(id: number): Result {
    const r = this.routes.find(x => x.id === id); if (!r) return 'Not found';
    this.state.closedAt.add(r.a).add(r.b);
    for (const p of this.planes) if (p.route === id) this.state.cash += this.sellValue(p);
    this.state.planes = this.planes.filter(p => p.route !== id);
    this.state.routes = this.routes.filter(x => x.id !== id); this.changed('fleet'); return null;
  }
  private addPlane(o: Offer, r: Route) {
    this.state.cash -= o.price;
    const p: Plane = { id: this.state.nextId++, type: o.type.id, upgrades: o.upgrades, route: r.id };
    this.state.planes.push(p); r.planes.push(p.id);
    this.changed('fleet');
  }
  buyPlane(typeId: string, routeId: number): Result {
    if (!this.unlockedTypes().some(t => t.id === typeId)) return 'Not researched';
    const why = this.canBuyFor(typeId, routeId); if (why) return why;
    const r = this.routes.find(x => x.id === routeId)!;
    this.addPlane(this.offer(Sim.type(typeId), r.dist, this.runway(r.a, r.b)) as Offer, r);
    return null;
  }
  /** Selling the last plane of a connection closes it. */
  sellPlane(planeId: number): Result {
    const p = this.planes.find(x => x.id === planeId); if (!p) return 'Not found';
    const r = this.routes.find(x => x.id === p.route)!;
    if (r.planes.length === 1) return this.closeRoute(r.id);
    r.planes = r.planes.filter(x => x !== planeId);
    this.state.planes = this.planes.filter(x => x.id !== planeId);
    this.state.cash += this.sellValue(p); this.changed('fleet'); return null;
  }
  /** Unlocked types above the plane's own, or below it with `down`, nearest first. */
  private otherTypes(p: Plane, down: boolean): AircraftType[] {
    const types = this.unlockedTypes(), k = types.findIndex(t => t.id === p.type);
    return down ? types.slice(0, k).reverse() : types.slice(k + 1);
  }
  /** The next unlocked type above the plane's own, or below it with `down` (one level at a time), that can fly its connection.
   *  `price` = new plane minus the sale of this one, negative when that pays out. */
  replacement(p: Plane, down = false): Offer | null {
    const r = this.routes.find(x => x.id === p.route)!;
    const o = this.otherTypes(p, down).map(t => this.offer(t, r.dist, this.runway(r.a, r.b))).filter(x => typeof x !== 'string')[0];
    if (!o) return null;
    const keep = p.upgrades.filter(u => !o.upgrades.includes(u)); // fitted to the new plane too, so an upgrade never has fewer seats or less speed
    return { ...o, upgrades: [...o.upgrades, ...keep], price: o.price + keep.length * this.upgradeCost({ type: o.type.id }) - this.sellValue(p) };
  }
  /** Why each unlocked type above (or below) the plane's own cannot fly its connection, for when there is no replacement. Empty = there is no such type. */
  replacementBlocks(p: Plane, down = false): string[] {
    const r = this.routes.find(x => x.id === p.route)!, m = (v: number) => `${v.toLocaleString('en-US')} m`;
    return this.otherTypes(p, down).flatMap(t => {
      const why = this.offer(t, r.dist, this.runway(r.a, r.b));
      if (typeof why !== 'string') return [];
      const short = [r.a, r.b].filter(i => this.runway(i) < t.runway).map(i => `${this.airports[i].iata} (${m(this.runway(i))})`);
      return [`${t.name}: ${why === 'Runway too short' ? `runway too short at ${short.join(' and ')}, needs ${m(t.runway)}` : why.toLowerCase()}`];
    });
  }
  /** Swaps the plane for its replacement on the spot. The id stays, so position, direction and passengers do too;
   *  those without a seat in a smaller plane get off as if it was sold. */
  replacePlane(planeId: number, down = false): Result {
    const p = this.planes.find(x => x.id === planeId); if (!p) return 'Not found';
    const o = this.replacement(p, down); if (!o) return down ? 'No smaller plane' : 'No newer plane';
    const e = this.spend(o.price); if (e) return e;
    const seats = this.planeStats(p).seats, op = this.state.planeOps.get(planeId);
    p.type = o.type.id; p.upgrades = o.upgrades;
    if (op) {
      const now = this.planeStats(p).seats;
      op.load = Math.min(1, op.load * seats / now); // same people, other number of seats
      deboard(this.world, this.state, op.mode === 'fly' || op.mode === 'hold' ? R.goal(op) : R.origin(op), op.pax.splice(now));
    }
    this.changed('fleet'); return null;
  }
  research(id: string): Result {
    const c = this.researchCheck(id); if (c) return c;
    const r = RESEARCH.find(x => x.id === id)!;
    this.state.cash -= r.cost; this.state.researched.add(id);
    this.changed('market', 'fleet'); return null;
  }
  upgradeCost(p: { type: string }): number { return this.price(Sim.type(p.type)) * this.retrofitShare; }
  applyUpgrade(planeId: number, u: UpgradeId): Result {
    const p = this.planes.find(x => x.id === planeId); if (!p) return 'Not found';
    if (!this.researched.has(u)) return 'Not researched';
    if (p.upgrades.includes(u)) return 'Already applied';
    const e = this.spend(this.upgradeCost(p)); if (e) return e;
    const seats = this.planeStats(p).seats, op = this.state.planeOps.get(planeId);
    p.upgrades.push(u);
    if (op) op.load *= seats / this.planeStats(p).seats; // same people, other number of seats
    this.changed('fleet'); return null;
  }
  /** Applies to as many planes as cash allows; returns how many were upgraded. */
  applyUpgradeFleet(u: UpgradeId): number {
    let n = 0;
    for (const p of this.planes) if (!this.applyUpgrade(p.id, u)) n++;
    return n;
  }

  // ---------- simulation ----------

  /** Advance dtDays (default 1 day); nothing happens once the run is over. Systems run when due (see systems/). Per-day rates do not depend on dtDays. */
  tick(dtDays = 1) {
    if (!this.state.started || this.state.over) return;
    this.state.day += dtDays;
    this.scheduler.step(this.env, this.state.day, dtDays);
    this.version++;
  }
}
