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
  decayKm: 1000, // distance at which a destination is picked half as often, with planes of baseSpeed; in proportion to their speed
  // Faster planes attract more people, whatever their type: demand of an airport x (average speed of the planes flying there / baseSpeed)^speedExp
  baseSpeed: 280, // the Sparrow
  speedExp: 0.6, // well below 1: a faster plane has to add more seats per day than travellers
  demandEaseDays: 10, // time constant with which demand follows faster planes and research (95% after 3x)
  // The market grows by itself, also without research, so standing still gets harder: x 1 + market[0] * (1 - e^(-day / market[1])) + market[2] * day
  market: [0.45, 720, 0.00015], // +7% after 90 days, +13% after 180, +23% after a year, +39% after two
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
  holdKm: 63, // the holding pattern starts this far before the airport (at most holdMaxShare of the connection)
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
  costPerKm: number; price: number;
}

/** In the order planes are upgraded in; the runway they need must never go down (Sim.runwayExtension). Each needs a model in globe/world/models.ts. */
export const AIRCRAFT: AircraftType[] = [
  { id: 'sparrow', name: 'Sparrow 20', seats: 21, speed: 280, range: 1500, runway: 900, costPerKm: 1.45, price: 30_000 },
  { id: 'heron', name: 'Heron 28', seats: 32, speed: 330, range: 2400, runway: 1200, costPerKm: 2.1, price: 60_000 },
  { id: 'pelican', name: 'Pelican 44', seats: 44, speed: 430, range: 2800, runway: 1400, costPerKm: 2.9, price: 95_000 },
  { id: 'albatross', name: 'Albatross 60', seats: 60, speed: 480, range: 5500, runway: 1800, costPerKm: 4.0, price: 150_000 },
  { id: 'kestrel', name: 'Kestrel 70', seats: 70, speed: 540, range: 3000, runway: 1800, costPerKm: 4.6, price: 200_000 },
  { id: 'condor', name: 'Condor 95', seats: 95, speed: 560, range: 8000, runway: 2100, costPerKm: 6.3, price: 275_000 },
  { id: 'swift', name: 'Swift 100', seats: 100, speed: 650, range: 4500, runway: 2100, costPerKm: 6.0, price: 340_000 },
  { id: 'arrow', name: 'Arrow 110', seats: 110, speed: 850, range: 7000, runway: 2500, costPerKm: 7.2, price: 480_000 },
  { id: 'dart', name: 'Dart 150', seats: 150, speed: 830, range: 5000, runway: 2500, costPerKm: 8.7, price: 760_000 },
  { id: 'titan', name: 'Titan 300', seats: 300, speed: 900, range: 11000, runway: 2500, costPerKm: 16.5, price: 1_700_000 },
];

export type UpgradeId = 'cabin' | 'tuning' | 'tanks' | 'efficiency';

/** What research makes better by itself, for everything the player has: each a multiplier (see rules.perk). */
export type Perk = 'cost' | 'turnaround' | 'holding' | 'queue' | 'grace' | 'drain' | 'planePrice' | 'retrofit' | 'routePrice' | 'runwayPrice' | 'gatePrice';

/** What can be improved at an airport: number of gates, queue level (1-3), runway in metres. None of it without research. */
export type AirportUpgrade = 'gates' | 'queue' | 'runway';

/** Fields of technology, from top to bottom in the tree. */
export type Lane = 'aircraft' | 'engines' | 'airframe' | 'safety' | 'computers' | 'cabin' | 'marketing' | 'airports';

/** One technology: it unlocks a plane, or an upgrade for planes or airports, or raises demand everywhere (`demand`, a share) together
 *  with something that helps to carry it. Small steps on purpose: no single one may be the obvious choice, or a shock. */
export interface Research {
  id: string; lane: Lane; name: string; cost: number; desc: string;
  year?: number; // when it reached the airlines in reality; only shown
  requires: string[];
  opens?: Partial<Record<AirportUpgrade, number>>; // airport upgrades it makes possible, up to this value
  unlocksType?: string; upgrade?: UpgradeId; demand?: number; perks?: Partial<Record<Perk, number>>; // a perk can also be a drawback
}

export const RESEARCH: Research[] = [
  // Aircraft
  { id: 'heron', lane: 'aircraft', name: "Heron 28", cost: 220_000, requires: [], unlocksType: 'heron', desc: "A bigger twin with more range." },
  { id: 'pelican', lane: 'aircraft', name: "Pelican 44", cost: 500_000, requires: ['heron', 'pressure'], unlocksType: 'pelican', desc: "The first pressurised plane: quick, and happy on short runways." },
  { id: 'albatross', lane: 'aircraft', name: "Albatross 60", cost: 950_000, requires: ['pelican', 'radio'], unlocksType: 'albatross', desc: "Four engines, made to cross oceans." },
  { id: 'kestrel', lane: 'aircraft', name: "Kestrel 70", cost: 1_250_000, requires: ['pelican', 'turbine'], unlocksType: 'kestrel', desc: "The first turboprop: a fast shuttle for short and medium distances." },
  { id: 'condor', lane: 'aircraft', name: "Condor 95", cost: 1_900_000, requires: ['albatross', 'turbo', 'fatigue'], unlocksType: 'condor', desc: "The last great piston airliner. No propeller plane flies further." },
  { id: 'swift', lane: 'aircraft', name: "Swift 100", cost: 2_100_000, requires: ['kestrel', 'ils'], unlocksType: 'swift', desc: "As fast as propellers get, and cheap to run. Not for the longest routes." },
  { id: 'jet', lane: 'aircraft', name: "Arrow 110", cost: 4_500_000, requires: ['kestrel', 'swept', 'atc'], unlocksType: 'arrow', desc: "The first jet airliner. Fast and thirsty, and it needs long runways." },
  { id: 'dart', lane: 'aircraft', name: "Dart 150", cost: 5_500_000, requires: ['jet', 'bypass', 'supercrit'], unlocksType: 'dart', desc: "A twin jet that makes money on short hops." },
  { id: 'titan', lane: 'aircraft', name: "Titan 300", cost: 9_000_000, requires: ['dart', 'highbypass', 'inertial'], unlocksType: 'titan', desc: "Two aisles. Wonderful when it is full, ruinous when it is not." },
  // Engines
  { id: 'tuning', lane: 'engines', name: "Engine tuning", cost: 180_000, requires: [], upgrade: 'tuning', desc: "More speed. On short hops that hardly gives extra flights, but it does attract people." },
  { id: 'turbo', lane: 'engines', name: "Turbo-compound", year: 1950, cost: 380_000, requires: ['tuning'], demand: 0.01, perks: { cost: 0.96 }, desc: "Exhaust gas helps to drive the propeller." },
  { id: 'turbine', lane: 'engines', name: "Gas turbine", year: 1953, cost: 750_000, requires: ['tuning', 'heat'], demand: 0.02, perks: { cost: 0.97 }, desc: "Fewer moving parts, hardly any vibration." },
  { id: 'efficiency', lane: 'engines', name: "Lean combustion", cost: 650_000, requires: ['turbo', 'heat'], upgrade: 'efficiency', desc: "Hotter engines burn less fuel." },
  { id: 'bypass', lane: 'engines', name: "Turbofan", year: 1960, cost: 1_600_000, requires: ['swept', 'efficiency'], demand: 0.02, perks: { cost: 0.95 }, desc: "A big fan moves more air around the core: quieter and thriftier." },
  { id: 'highbypass', lane: 'engines', name: "High-bypass fan", year: 1970, cost: 2_600_000, requires: ['bypass', 'mainframe'], demand: 0.03, perks: { cost: 0.94 }, desc: "Fans as wide as a cabin." },
  { id: 'injection', lane: 'engines', name: "Digital engine control", year: 1984, cost: 2_200_000, requires: ['turbine', 'microchip'], demand: 0.01, perks: { cost: 0.92 }, desc: "A computer (FADEC) gives every engine exactly the fuel it needs." },
  { id: 'geared', lane: 'engines', name: "Geared fan", year: 2016, cost: 3_600_000, requires: ['highbypass', 'composites'], demand: 0.03, perks: { cost: 0.94 }, desc: "Fan and turbine each turn at their own best speed." },
  // Airframe and materials
  { id: 'alloys', lane: 'airframe', name: "Light alloys", cost: 150_000, requires: [], demand: 0.01, perks: { planePrice: 0.95 }, desc: "Lighter airframes with fewer parts." },
  { id: 'heat', lane: 'airframe', name: "Superalloys", cost: 320_000, requires: ['alloys'], demand: 0.01, perks: { retrofit: 0.88 }, desc: "Parts that survive the hot side of an engine." },
  { id: 'pressure', lane: 'airframe', name: "Pressurised cabin", year: 1940, cost: 300_000, requires: ['alloys'], demand: 0.03, perks: { grace: 1.08 }, desc: "Flies above the weather and climbs without sore ears." },
  { id: 'tanks', lane: 'airframe', name: "Extra tanks", cost: 400_000, requires: ['pressure'], upgrade: 'tanks', desc: "The sealant of pressurised cabins turns wings into tanks." },
  { id: 'fatigue', lane: 'airframe', name: "Fatigue testing", year: 1954, cost: 550_000, requires: ['alloys', 'checks'], demand: 0.02, perks: { drain: 0.92 }, desc: "Finds the cracks in a water tank, not in the air. Learned the hard way from the Comet." },
  { id: 'swept', lane: 'airframe', name: "Swept wings", year: 1958, cost: 1_200_000, requires: ['turbine', 'fatigue'], demand: 0.02, perks: { cost: 0.97 }, desc: "Made for high speed, and the older planes borrow the smooth lines." },
  { id: 'supercrit', lane: 'airframe', name: "Supercritical wing", year: 1974, cost: 1_700_000, requires: ['swept', 'mainframe'], demand: 0.01, perks: { cost: 0.96 }, desc: "A flat top keeps the shock wave small. Drawn by a computer." },
  { id: 'winglets', lane: 'airframe', name: "Winglets", year: 1989, cost: 1_500_000, requires: ['supercrit'], demand: 0.03, perks: { cost: 0.97 }, desc: "Bent wingtips save fuel, and look good on posters." },
  { id: 'composites', lane: 'airframe', name: "Carbon composites", year: 2011, cost: 3_200_000, requires: ['winglets', 'microchip'], demand: 0.04, perks: { cost: 0.95, retrofit: 0.9 }, desc: "Baked, not riveted. No rust, fewer inspections." },
  // Safety and navigation
  { id: 'checks', lane: 'safety', name: "Checklists", year: 1935, cost: 120_000, requires: [], demand: 0.01, perks: { grace: 1.1 }, desc: "Nothing forgotten, however long the day. Calms nervous travellers." },
  { id: 'radio', lane: 'safety', name: "VOR beacons", year: 1946, cost: 140_000, requires: [], demand: 0.01, perks: { routePrice: 0.9 }, desc: "New routes are quick to set up when radio marks the way." },
  { id: 'ils', lane: 'safety', name: "ILS", year: 1949, cost: 360_000, requires: ['checks', 'radio'], demand: 0.01, perks: { holding: 0.9 }, desc: "Instrument landing system: lands in fog instead of circling above it." },
  { id: 'radar', lane: 'safety', name: "Approach radar", year: 1952, cost: 480_000, requires: ['radio'], demand: 0.01, perks: { holding: 0.92 }, desc: "Lines planes up closer together." },
  { id: 'simulator', lane: 'safety', name: "Flight simulator", year: 1954, cost: 600_000, requires: ['checks', 'transistor'], demand: 0.02, perks: { drain: 0.93 }, desc: "Crews practise the bad days on the ground." },
  { id: 'atc', lane: 'safety', name: "Air traffic control", year: 1958, cost: 900_000, requires: ['radar', 'transistor', 'checks'], demand: 0.02, perks: { holding: 0.9 }, desc: "One controlled sky, with take-off and landing to the minute." },
  { id: 'recorder', lane: 'safety', name: "Flight recorder", year: 1958, cost: 420_000, requires: ['checks'], demand: 0.02, perks: { drain: 0.95 }, desc: "Every accident happens only once." },
  { id: 'autoland', lane: 'safety', name: "Autoland", year: 1965, cost: 950_000, requires: ['ils', 'transistor'], demand: 0.02, perks: { holding: 0.88 }, desc: "The wheels touch down before the pilots see the runway." },
  { id: 'inertial', lane: 'safety', name: "Inertial navigation", year: 1970, cost: 850_000, requires: ['radio', 'transistor'], demand: 0.01, perks: { routePrice: 0.92 }, desc: "Gyroscopes know the way across an ocean." },
  { id: 'gpws', lane: 'safety', name: "Ground proximity warning", year: 1974, cost: 700_000, requires: ['radar', 'recorder'], demand: 0.04, perks: { drain: 0.9 }, desc: "Pull up! Travellers notice that flying became safer." },
  { id: 'crm', lane: 'safety', name: "Crew resource management", year: 1981, cost: 900_000, requires: ['simulator', 'recorder'], demand: 0.02, perks: { drain: 0.9, grace: 1.1 }, desc: "The captain listens to the crew, so small problems stay small." },
  { id: 'etops', lane: 'safety', name: "ETOPS", year: 1985, cost: 1_900_000, requires: ['highbypass', 'crm'], demand: 0.03, perks: { cost: 0.97, routePrice: 0.92 }, desc: "Two reliable engines may cross oceans on the shortest way." },
  { id: 'tcas', lane: 'safety', name: "Collision avoidance", year: 1993, cost: 1_400_000, requires: ['atc', 'microchip'], demand: 0.03, perks: { drain: 0.9 }, desc: "TCAS: planes talk to each other, and the crew hears which way to turn." },
  { id: 'gps', lane: 'safety', name: "GPS navigation", year: 1994, cost: 2_000_000, requires: ['inertial', 'microchip'], demand: 0.02, perks: { cost: 0.95, routePrice: 0.9 }, desc: "Straight from A to B instead of from beacon to beacon." },
  // Computers
  { id: 'punch', lane: 'computers', name: "Punched cards", cost: 130_000, requires: [], demand: 0.01, perks: { turnaround: 0.96 }, desc: "Passenger lists without handwriting." },
  { id: 'transistor', lane: 'computers', name: "Transistors", year: 1954, cost: 300_000, requires: ['punch'], demand: 0.01, perks: { gatePrice: 0.92 }, desc: "Small and reliable electronics, also at the gate." },
  { id: 'mainframe', lane: 'computers', name: "Mainframe", year: 1964, cost: 700_000, requires: ['transistor'], demand: 0.02, perks: { turnaround: 0.95 }, desc: "Plans crews, fuel and bags overnight." },
  { id: 'booking', lane: 'computers', name: "Reservation system", year: 1964, cost: 1_100_000, requires: ['mainframe', 'tourist'], demand: 0.05, perks: { queue: 1.1 }, desc: "Any travel agent can book any seat within seconds." },
  { id: 'microchip', lane: 'computers', name: "Microchips", year: 1971, cost: 1_200_000, requires: ['mainframe'], demand: 0.01, perks: { retrofit: 0.85, gatePrice: 0.95 }, desc: "A whole computer on a fingernail." },
  { id: 'datalink', lane: 'computers', name: "ACARS datalink", year: 1978, cost: 1_000_000, requires: ['microchip', 'radio'], demand: 0.01, perks: { turnaround: 0.95 }, desc: "The plane texts ahead: the fuel truck is waiting when it lands." },
  { id: 'efis', lane: 'computers', name: "Glass cockpit", year: 1982, cost: 1_300_000, requires: ['microchip', 'checks'], demand: 0.01, perks: { cost: 0.96, grace: 1.05 }, desc: "Screens instead of dials: two people fly what used to take three." },
  { id: 'fms', lane: 'computers', name: "Flight management computer", year: 1982, cost: 1_700_000, requires: ['microchip', 'inertial'], demand: 0.01, perks: { cost: 0.95 }, desc: "Finds the cheapest speed and height for every flight." },
  { id: 'flybywire', lane: 'computers', name: "Fly-by-wire", year: 1988, cost: 2_300_000, requires: ['fms', 'efis', 'swept'], demand: 0.03, perks: { cost: 0.98, drain: 0.92 }, desc: "Wires replace cables, and the computer guards the limits." },
  { id: 'internet', lane: 'computers', name: "Online booking", year: 1996, cost: 1_700_000, requires: ['microchip', 'booking'], demand: 0.09, perks: { queue: 1.05 }, desc: "Everybody is a travel agent now. Be ready for them." },
  { id: 'mobile', lane: 'computers', name: "Mobile boarding pass", year: 2007, cost: 1_500_000, requires: ['internet', 'datalink'], demand: 0.02, perks: { turnaround: 0.95 }, desc: "No paper, no counter, no queue at the counter." },
  // Cabin and service. More comfort can cost time or money
  { id: 'cabin', lane: 'cabin', name: "Cabin layout", cost: 230_000, requires: [], upgrade: 'cabin', desc: "Fits more seats in the same cabin." },
  { id: 'meals', lane: 'cabin', name: "Hot meals", cost: 90_000, requires: [], demand: 0.04, perks: { cost: 1.02 }, desc: "Roast beef at 5,000 metres. Everybody talks about it, and somebody has to carry the oven." },
  { id: 'handling', lane: 'cabin', name: "Baggage belts", cost: 220_000, requires: ['cabin'], demand: 0.01, perks: { turnaround: 0.95 }, desc: "Carts and belts instead of carrying." },
  { id: 'tourist', lane: 'cabin', name: "Tourist class", year: 1952, cost: 360_000, requires: ['handling', 'punch'], demand: 0.04, perks: { queue: 1.08 }, desc: "Flying is no longer only for the rich, and they do not mind a wait." },
  { id: 'jetbridge', lane: 'cabin', name: "Jet bridges", year: 1959, cost: 750_000, requires: ['handling', 'piers'], demand: 0.02, perks: { turnaround: 0.94 }, desc: "Walk on board with dry feet." },
  { id: 'movies', lane: 'cabin', name: "In-flight films", year: 1961, cost: 450_000, requires: ['meals', 'tourist'], demand: 0.05, perks: { cost: 1.01 }, desc: "A projector in the aisle." },
  { id: 'lounges', lane: 'cabin', name: "Lounges", cost: 550_000, requires: ['tourist', 'waiting'], demand: 0.02, perks: { grace: 1.12 }, desc: "A good chair makes a long wait shorter." },
  { id: 'containers', lane: 'cabin', name: "Baggage containers", year: 1970, cost: 950_000, requires: ['handling', 'mainframe'], demand: 0.01, perks: { turnaround: 0.92 }, desc: "Packed before the plane arrives." },
  { id: 'piano', lane: 'cabin', name: "Piano bar", year: 1971, cost: 1_200_000, requires: ['lounges', 'movies'], demand: 0.08, perks: { turnaround: 1.02 }, desc: "Cocktails upstairs. It fills posters more than seats, and somebody has to load the piano." },
  // Marketing: a lot of demand for little money and nothing to carry it with (owner: the player has to find the balance)
  { id: 'ads', lane: 'marketing', name: "Newspaper ads", cost: 100_000, requires: [], demand: 0.06, desc: "Tells everybody that you exist." },
  { id: 'agents', lane: 'marketing', name: "Travel agents", cost: 220_000, requires: ['ads'], demand: 0.07, desc: "A shop in every town that sells your seats." },
  { id: 'television', lane: 'marketing', name: "Television ads", cost: 400_000, requires: ['agents', 'radio'], demand: 0.08, desc: "Blue skies in every living room." },
  { id: 'packages', lane: 'marketing', name: "Package holidays", cost: 600_000, requires: ['agents', 'tourist'], demand: 0.1, desc: "Flight, hotel and sunburn for one price." },
  { id: 'club', lane: 'marketing', name: "Frequent flyers", year: 1981, cost: 800_000, requires: ['television', 'mainframe'], demand: 0.09, desc: "The computer remembers who comes back, and rewards them." },
  { id: 'jetset', lane: 'marketing', name: "World campaign", cost: 1_300_000, requires: ['packages', 'club'], demand: 0.12, desc: "Film stars on your stairs, posters on every continent." },
  { id: 'yield', lane: 'marketing', name: "Yield management", year: 1985, cost: 1_400_000, requires: ['booking', 'club'], demand: 0.08, perks: { routePrice: 0.95 }, desc: "The last seats are cheap, so none stay empty." },
  { id: 'alliance', lane: 'marketing', name: "Airline alliance", year: 1997, cost: 2_600_000, requires: ['yield', 'jetset'], demand: 0.12, perks: { gatePrice: 0.9 }, desc: "Partners on every continent sell your seats and share their gates." },
  // Airports: these also have to be built, airport by airport
  { id: 'stands', lane: 'airports', name: "Extra stands", cost: 40_000, requires: [], opens: { gates: 4 }, demand: 0.01, desc: "Paint, lights and stairs for more planes at once." },
  { id: 'concrete', lane: 'airports', name: "Paved runways", cost: 80_000, requires: [], opens: { runway: 1800 }, demand: 0.01, desc: "Concrete instead of grass and gravel." },
  { id: 'waiting', lane: 'airports', name: "Waiting hall", cost: 70_000, requires: ['stands'], opens: { queue: 2 }, demand: 0.01, desc: "A roof over people who used to queue outside." },
  { id: 'lighting', lane: 'airports', name: "Approach lights", year: 1949, cost: 160_000, requires: ['concrete'], demand: 0.01, perks: { holding: 0.94 }, desc: "A row of lamps shows the way down." },
  { id: 'piers', lane: 'airports', name: "Pier terminal", cost: 300_000, requires: ['stands', 'concrete'], opens: { gates: 6 }, demand: 0.01, desc: "A long building with planes on both sides." },
  { id: 'halls', lane: 'airports', name: "Departure hall", cost: 650_000, requires: ['waiting', 'tourist'], opens: { queue: 3 }, demand: 0.01, desc: "Built for crowds, with a counter for every flight." },
  { id: 'longrunway', lane: 'airports', name: "Long runways", cost: 500_000, requires: ['lighting'], opens: { runway: 2500 }, demand: 0.01, perks: { runwayPrice: 0.85 }, desc: "Thick enough for heavy planes, and proof against jet exhaust." },
  { id: 'terminals', lane: 'airports', name: "Satellite terminal", cost: 1_000_000, requires: ['piers', 'mainframe'], opens: { gates: 8 }, demand: 0.01, desc: "Planes all around, with the gates assigned by computer." },
  { id: 'peoplemover', lane: 'airports', name: "People mover", year: 1971, cost: 1_300_000, requires: ['terminals', 'halls'], demand: 0.02, perks: { queue: 1.1 }, desc: "A little train between the gates." },
  { id: 'waves', lane: 'airports', name: "Hub waves", year: 1978, cost: 900_000, requires: ['piers', 'mainframe'], demand: 0.03, perks: { turnaround: 0.9, grace: 0.95 }, desc: "All planes arrive together and leave together. Quick changes, crowded halls." },
];

export const UPGRADE_EFFECT: Record<UpgradeId, { seats?: number; speed?: number; range?: number; cost?: number }> = {
  cabin: { seats: 1.15 },
  tuning: { speed: 1.15 },
  tanks: { range: 1.25 },
  efficiency: { cost: 0.9 },
};
