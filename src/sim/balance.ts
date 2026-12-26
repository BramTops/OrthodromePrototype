// All placeholder balance values from gameplan.md section 11. Tune here, never in logic.
export const B = {
  startCash: 750_000, // ~3 routes with a plane each, or 2 routes plus a buffer before the first income decides
  startAirports: 3,
  // Demand: an airport generates spawnK x (catchment + floor)^exp passengers/day, each picking a destination weighted by
  // its (catchment + floor)^exp and the distance
  spawnK: 30,
  shortHaulKm: 250, // destinations closer than this are picked less (road and rail)
  popFloor: 1.5, // added to every catchment (millions): gives small cities a base demand
  demandPopExp: 0.585, // owner: a city twice the size gives ~50% more demand (2^0.585 = 1.5), not 1:1
  decayKm: [1000, 4000], // per era: distance at which a destination is picked half as often
  eraSpawn: [1, 2.5], // per era: spawn speed multiplier
  growthPerMonth: 0.005,
  // New airports: previewed, opened on a fixed date, then demand builds up in both directions
  previewDays: 3, // one construction model per third (Sim.buildPhase)
  rampStart: 0.2, // share of spawn speed and desirability on opening day
  rampDays: 10,
  previewEvery: [9, 27], // days between previews: with healthy queues, and under full pressure
  pressureShare: 0.25, // pressure is full when this share of all queues has sustained overflow
  fareBase: 60, // high fares on purpose (1950s): 1,000 km = $210. Has to cover ~2 legs per person; a bare tree of connections should still lose money
  farePerKm: 0.15,
  boardingH: 2, // ground time per stop: half to deboard, half to board, one by one (8 real seconds at 1x)
  layoverH: 6, // inconvenience of one layover, in hours of travel time, on top of the real wait for the next flight
  queueWeight: 0.3, // share of the real queueing time people count on when choosing a flight; too low on purpose: they assume management will fix it soon
  flyingHoursPerDay: 16,
  sellFactor: 0.5,
  countryPriceK: 100_000, // spec had 250K: start cash could not buy any large neighbour
  countryPriceMin: 100_000,
  routeBase: 20_000,
  routePerKm: 50,
  gatesStart: { M: 1, L: 2 }, // planes that can be at an airport at the same time
  gateCost: [100_000, 200_000, 350_000, 550_000, 800_000, 1_100_000, 1_500_000], // price of the 2nd, 3rd, ... gate; the length sets the maximum
  holdH: 1, // one round of the holding pattern in front of a full airport
  holdKm: 45, // the holding pattern starts this far before the airport (at most holdMaxShare of the connection)
  holdMaxShare: 0.4,
  capUpgrade: [200_000, 500_000],
  runwayPerM: 1_000, // price per metre of runway extension
  queueSoft: { M: [50, 100, 200], L: [100, 200, 400] }, // soft cap per queue (each connection, and the one without a connection), per queue level; more can wait, but that is overflow
  rateDays: 2.5, // time constant of all measured rates (travellers, demand, revenue per day); owner: average of the last 5 days (an exponential average is as smooth as a plain one over twice its time constant)
  repStart: 50,
  overflowGraceDays: 2, // a queue may overflow this long before it costs reputation; the clock runs back at the same speed below the cap
  repDrain: 48, // points/day per airport at full speed (100 to 0 in 20 real seconds at 10x); airports add up without a maximum (owner)
  repDrainStart: 0.1, // share of repDrain when the loss starts
  repRampDays: 2, // from there to full speed
  repRecover: 1, // points/day while no queue has sustained overflow
  upgradeApplyFactor: 0.1, // per plane, share of plane price
};

export interface AircraftType {
  id: string; name: string; seats: number; speed: number; range: number; runway: number;
  costPerKm: number; price: number; jet?: boolean;
}

export const AIRCRAFT: AircraftType[] = [
  { id: 'sparrow', name: 'Sparrow 20', seats: 21, speed: 280, range: 1500, runway: 900, costPerKm: 1.45, price: 30_000 },
  { id: 'heron', name: 'Heron 28', seats: 32, speed: 330, range: 2400, runway: 1200, costPerKm: 2.1, price: 60_000 },
  { id: 'albatross', name: 'Albatross 60', seats: 60, speed: 480, range: 5500, runway: 1800, costPerKm: 4.0, price: 150_000 },
  { id: 'arrow', name: 'Arrow 100', seats: 110, speed: 850, range: 7000, runway: 2500, costPerKm: 7.2, price: 480_000, jet: true },
];

export type UpgradeId = 'cabin' | 'tuning' | 'tanks' | 'efficiency';

export interface Research {
  id: string; name: string; cost: number; desc: string;
  requires: string[]; requiresUpgrades?: number;
  unlocksType?: string; upgrade?: UpgradeId; era?: number;
}

export const RESEARCH: Research[] = [
  { id: 'heron', name: 'Heron 28', cost: 300_000, desc: 'Unlocks the Heron 28: 32 seats, 2,400 km.', requires: [], unlocksType: 'heron' },
  { id: 'albatross', name: 'Albatross 60', cost: 1_500_000, desc: 'Unlocks the Albatross 60: 60 seats, 5,500 km.', requires: ['heron'], unlocksType: 'albatross' },
  { id: 'cabin', name: 'Cabin layout', cost: 400_000, desc: '+25% seats.', requires: [], upgrade: 'cabin' },
  { id: 'tuning', name: 'Engine tuning', cost: 500_000, desc: '+15% speed.', requires: [], upgrade: 'tuning' },
  { id: 'tanks', name: 'Extra tanks', cost: 600_000, desc: '+25% range.', requires: [], upgrade: 'tanks' },
  { id: 'efficiency', name: 'Efficiency', cost: 800_000, desc: '-10% operating cost.', requires: [], upgrade: 'efficiency' },
  {
    id: 'jet', name: 'Jet engine', cost: 8_000_000, desc: 'Starts the jet age: Arrow 100, demand x2.5 and more long-distance travel.',
    requires: ['albatross'], requiresUpgrades: 2, unlocksType: 'arrow', era: 2,
  },
];

export const UPGRADE_EFFECT: Record<UpgradeId, { seats?: number; speed?: number; range?: number; cost?: number }> = {
  cabin: { seats: 1.25 },
  tuning: { speed: 1.15 },
  tanks: { range: 1.25 },
  efficiency: { cost: 0.9 },
};
