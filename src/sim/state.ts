// Sim data. World = static after load; SimState = everything that changes. Both plain data (Maps/Sets are fine:
// structuredClone and postMessage copy them), so the state can be copied, saved, inspected or sent to a worker.
import type { UpgradeId } from './balance.ts';
import type { Airport, Country } from './types.ts';

export interface Route { id: number; a: number; b: number; dist: number; planes: number[] }
export interface Plane { id: number; type: string; upgrades: UpgradeId[]; route: number }
export interface PlaneStats { seats: number; speed: number; range: number; costPerKm: number; landingFee: number; runway: number }
export interface RouteCap { capacity: number; roundTrips: number; speed: number; cost: number } // seats per direction/day; cost/day
/** Published per-route view: RouteCap plus measured passengers/day (both directions) that joined its queues and boarded, and income/day. */
export interface RouteStats extends RouteCap { desired: number; carried: number; revenue: number }
/** One direction of an operating connection. `h` = boarding and flying, plus B.layoverH (also on the first flight, which is the same for every path), `freq` = departures/day, `seats` = seats/day. */
export interface Edge { from: number; to: number; route: number; key: number; km: number; h: number; freq: number; seats: number }
/** One passenger. `fare` = part of the direct origin-destination fare still to be paid. `path` = airports so far, from the origin,
 *  `born` = day they appeared; both are missing for people from saves of before the statistics (they are not counted there). */
export interface Passenger { dest: number; fare: number; queuedAt: number; path?: number[]; born?: number }
/** Arrivals over one path, both directions together: people per day (measured) and their summed hours from appearing to arriving, as of `day`.
 *  A rounded tuple, because a big network has thousands of them and a save has to stay small. */
export type Journey = [rate: number, hours: number, day: number];
/** Highest value of this run (km, layovers, times the direct distance, hours) and the journey that set it. */
export type RecordId = 'km' | 'layovers' | 'detour' | 'hours';
export interface JourneyRecord { v: number; path: number[]; day: number }
/** People waiting at airport `at`, longest first. `joined` = arrivals per day (measured), `over` = overflow clock in days. */
export interface Queue { at: number; pax: Passenger[]; joined: number; over: number }
/** A plane on a route: deboards (people from the previous leg) and boards at the origin of leg `dir` (0 = a->b, 1 = b->a), then flies that leg.
 *  Without a free gate at the end of the leg it flies rounds there first ('hold'). `left` = days left of the mode, `dur` = length of the mode
 *  (holding: of the whole leg). `cleared` = flying with a gate reserved, `since` = day it joined the line for a gate: when it started holding, or when the last plane of its own connection left. `rounds` = rounds flown so far while holding. */
export interface PlaneOp { route: number; a: number; b: number; dir: 0 | 1; mode: 'deboard' | 'board' | 'fly' | 'hold'; left: number; dur: number; cleared?: boolean; since?: number; rounds?: number; pax: Passenger[]; revenue: number; newRevenue: number; load: number }
/** Measured from actual boardings, per day: averaged twice over half of B.rateDays. `new...` = after the first average only (jumps at every departure). */
export interface Measured { pax: number; revenue: number; newPax: number; newRevenue: number }
/** Company figures at one moment: day, travellers/day, reputation, profit/day, cash. */
export type Figures = [day: number, travellers: number, reputation: number, profit: number, cash: number];
/** Travel tables between the n open airports; arrays are indexed [target * n + node], both positions in `nodes`. */
export interface Routing {
  nodes: number[]; index: Map<number, number>; nodeOf: Int32Array;
  out: Edge[][]; // per node
  outTo: number[][]; // destination node index per edge, parallel to `out`
  outQueue: (Queue | undefined)[][]; // queue per edge, parallel to `out`
  target: Int32Array; // [destination * n + node]: where to head for: the destination, or the reachable airport closest to it (the node itself = wait here)
  base: Float32Array; // hours to the target on schedule, without queues; every hop must lower it, so nobody travels in circles
  eta: Float32Array; // expected hours to the target, with queues
  km: Float32Array; // length of the path behind `eta`
  order: Int32Array; // per target: its reachable nodes by rising `base`, then -1
}
/** Per open airport: passengers/day it generates now, and its destinations with cumulative pick weights. */
export interface Spawn { rate: number; dest: number[]; cum: number[] }

export interface World {
  airports: Airport[];
  countries: Map<string, Country>;
  airportsByCountry: Map<string, Airport[]>; // main airport first, then by size
  dist: Float32Array; // km, [a * airports.length + b]
}

export interface SimState {
  runId: string; // stable UUID for this run (scoreboard key; never changes once created)
  playtime: number; // real seconds this run was running, or paused in a visible tab (added up by the UI clock)
  seed: number; // the run's seed (all randomness derives from it)
  rng: number; // PRNG state, advanced by rules.random
  // Player-owned: changed only by commands (Sim methods), between ticks
  started: boolean;
  day: number;
  cash: number; // also written by the ledger system
  researched: Set<string>;
  ownedCountries: Set<string>;
  unlocked: Set<number>; // open airports; also written by worldGrowth
  capLevel: Map<number, number>; // queue level
  gates: Map<number, number>; // only airports that got extra ones, see rules.gates
  runways: Map<number, number>; // metres; only airports that extended theirs, see rules.runway
  routes: Route[];
  closedAt: Set<number>; // airports that ever had a connection closed, see Sim.unconnected
  planes: Plane[];
  nextId: number;
  // System-owned sections (owner in brackets)
  opened: Map<number, number>; // [worldGrowth] airport -> day it opened (start airports: long ago)
  upcoming: { i: number; day: number }[]; // [worldGrowth] announced airports and their fixed opening day
  growth: number; // [worldGrowth] progress towards the next preview, 0..1
  mustExpand: boolean; // [worldGrowth] no airports left to open: a country has to be picked (free)
  routeCap: Map<number, RouteCap>; // [capacity]
  edges: Edge[]; // [capacity] operating connections, both directions
  groups: { of: Map<number, number>; size: Map<number, number> }; // [capacity] connected groups of open airports
  connected: number; // [capacity] score: airports in the largest group
  best: number; // [capacity] highest score so far
  routing: Routing; // [routing]
  airSpeed: Map<number, number>; // [demand] airport -> average speed of its planes that demand has got used to, km/h
  appeal: number; // [demand] demand multiplier of the market and research, eased like airSpeed
  spawn: Map<number, Spawn>; // [demand]
  spawnLeft: Map<number, number>; // [spawn] airport -> expected passengers until the next one appears
  queues: Map<number, Queue>; // [reroute, spawn, ops] route id * 2 + dir -> queue at that leg's origin; `over` by reputation
  unrouted: Map<number, Queue>; // [reroute, spawn, ops] airport -> people whose destination cannot be reached from here
  spawned: number; // [spawn] passengers so far
  appeared: Map<number, { rate: number; day: number }>; // [spawn] from * airports + to -> new passengers per day (measured), as of `day`
  delivered: { total: number; rate: number }; // [ops] passengers that reached their destination, and per day (measured)
  fairJourneys: number; // [ops] people who arrive per day without extra layovers (measured)
  extraLayovers: number; // [ops] layovers above what is fair (rules.extraLayovers), of everybody who arrives per day (measured)
  journeys: Map<string, Journey>; // [ops, pruned by history] airports of the path joined by '-', lowest end first
  records: Partial<Record<RecordId, JourneyRecord>>; // [ops]
  flown: number; // [ops] km travelled by everybody who arrived
  routeStats: Map<number, RouteStats>; // [economy] published per-route view
  daily: { revenue: number; cost: number }; // [economy] rates per day; revenue is measured
  planeOps: Map<number, PlaneOp>; // [ops] plane id -> where it is
  routeOps: Map<number, Measured>; // [ops]
  measured: Measured; // [ops] all routes
  earned: number; // [ops] ticket income of the last tick; the ledger books it
  rosters: Map<number, string>; // [ops] route id -> its plane ids as last spaced out
  reputation: number; // [reputation]
  repRate: number; // [reputation] points/day now
  over: boolean; // [reputation] reputation reached 0: the run is lost
  history: { recent: Figures[]; daily: Figures[] }; // [history] oldest first
  shown: Record<string, unknown>; // [the UI, see useShown] what the player last had on screen: sort orders, tabs. The sim never reads it
}

function newRunId(): string {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const b = new Uint8Array(16);
  globalThis.crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function createState(startCash: number, repStart: number, seed: number): SimState {
  return {
    runId: newRunId(), playtime: 0, seed, rng: seed,
    started: false, day: 0, cash: startCash,
    researched: new Set(), ownedCountries: new Set(), unlocked: new Set(), capLevel: new Map(), gates: new Map(), runways: new Map(),
    routes: [], closedAt: new Set(), planes: [], nextId: 1,
    opened: new Map(), upcoming: [], growth: 0, mustExpand: false,
    routeCap: new Map(), edges: [], groups: { of: new Map(), size: new Map() }, connected: 0, best: 0,
    routing: { nodes: [], index: new Map(), nodeOf: new Int32Array(), out: [], outTo: [], outQueue: [], target: new Int32Array(), base: new Float32Array(), eta: new Float32Array(), km: new Float32Array(), order: new Int32Array() },
    airSpeed: new Map(), appeal: 1, spawn: new Map(), spawnLeft: new Map(), queues: new Map(), unrouted: new Map(), spawned: 0, appeared: new Map(), delivered: { total: 0, rate: 0 },
    fairJourneys: 0, extraLayovers: 0, journeys: new Map(), records: {}, flown: 0,
    routeStats: new Map(), daily: { revenue: 0, cost: 0 },
    planeOps: new Map(), routeOps: new Map(), measured: { pax: 0, revenue: 0, newPax: 0, newRevenue: 0 }, earned: 0, rosters: new Map(),
    reputation: repStart, repRate: 0, over: false, history: { recent: [], daily: [] }, shown: {},
  };
}

/** What every system receives: the static world and the shared state. */
export interface Env { world: World; state: SimState }
