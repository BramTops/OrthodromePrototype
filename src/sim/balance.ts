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
  boardingH: 2, // ground time per stop, at least: half to deboard, half to board, one by one (8 real seconds at 1x)
  boardingSeatH: 0.012, // extra per seat above 60 (the Titan: 4.9 h), so big planes lose their time on short connections
  layoverH: 6, // inconvenience of one layover, in hours of travel time, on top of the real wait for the next flight
  queueWeight: 0.3, // share of the real queueing time people count on when choosing a flight; too low on purpose: they assume management will fix it soon
  flyingHoursPerDay: 16,
  crewShiftH: 8, // a flight that takes longer needs a relief crew: makes slow planes earn less on long connections (owner), without touching short ones
  crewPerSeatH: 40, // $ per seat for every hour above that
  sellFactor: 0.65,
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
  repFair: 1, // points/day gained when everybody who arrives had a fair number of layovers or fewer; the only way to recover (owner: good and bad journeys have to balance)
  fairLayoverKm: 1500, // fair is 1 layover, and 1 more for every so many km of direct distance
  repLayover: 1, // points/day lost when everybody who arrives had 1 layover more than that; 2 more cost twice as much
  upgradeApplyFactor: 0.1, // per plane, share of plane price
};

export interface AircraftType {
  id: string; name: string; seats: number; speed: number; range: number; runway: number;
  costPerKm: number; price: number;
  landingFee: number; // per flight. Rises much faster than the seats: on short connections it eats all the income of the largest, also when full (owner). None for small planes: with fees the first months are lost far more often
}

/** In the order planes are upgraded in; the runway they need must never go down (Sim.runwayExtension). Each needs a model in globe/world/models.ts. */
export const AIRCRAFT: AircraftType[] = [
  { id: 'sparrow', name: 'Sparrow 21', seats: 21, speed: 280, range: 1100, runway: 900, costPerKm: 1.45, landingFee: 0, price: 30_000 },
  { id: 'heron', name: 'Heron 32', seats: 32, speed: 330, range: 1800, runway: 1200, costPerKm: 2.1, landingFee: 0, price: 60_000 },
  { id: 'pelican', name: 'Pelican 44', seats: 44, speed: 430, range: 2100, runway: 1400, costPerKm: 2.9, landingFee: 0, price: 95_000 },
  { id: 'albatross', name: 'Albatross 60', seats: 60, speed: 480, range: 4100, runway: 1800, costPerKm: 4.0, landingFee: 450, price: 150_000 },
  { id: 'kestrel', name: 'Kestrel 70', seats: 70, speed: 600, range: 2300, runway: 1800, costPerKm: 4.2, landingFee: 600, price: 200_000 },
  { id: 'condor', name: 'Condor 95', seats: 95, speed: 600, range: 6000, runway: 2100, costPerKm: 6.3, landingFee: 1_500, price: 275_000 },
  { id: 'swift', name: 'Swift 100', seats: 100, speed: 650, range: 3400, runway: 2100, costPerKm: 6.0, landingFee: 1_600, price: 340_000 },
  { id: 'arrow', name: 'Arrow 110', seats: 110, speed: 850, range: 5300, runway: 2500, costPerKm: 7.2, landingFee: 2_000, price: 480_000 },
  { id: 'dart', name: 'Dart 150', seats: 150, speed: 850, range: 3800, runway: 2500, costPerKm: 8.7, landingFee: 4_000, price: 760_000 },
  { id: 'titan', name: 'Titan 300', seats: 300, speed: 900, range: 8300, runway: 2500, costPerKm: 16.5, landingFee: 30_000, price: 1_700_000 },
];

export type UpgradeId = 'cabin' | 'tuning' | 'tanks'; // 'tanks' = the long-range kit, an id from before fuel was dropped: saves hold it

/** What research makes better by itself, for everything the player has: each a multiplier (see rules.perk). */
export type Perk = 'cost' | 'turnaround' | 'holding' | 'queue' | 'grace' | 'drain' | 'planePrice' | 'retrofit' | 'routePrice' | 'runwayPrice' | 'gatePrice';

/** What can be improved at an airport: number of gates, queue level (1-3), runway in metres. None of it without research. */
export type AirportUpgrade = 'gates' | 'queue' | 'runway';

/** Rows of the tree, two per tract (see TRACTS in ui/TechTree.tsx). In a row, technologies stand in the order of RESEARCH. */
export type Lane = 'planes' | 'science' | 'advertising' | 'comfort' | 'terminals' | 'runways';

/** One technology: it unlocks a plane, or an upgrade for planes or airports, or raises demand everywhere (`demand`, a share) together
 *  with something that helps to carry it. No single one may be the obvious choice, or a shock. Few links to other tracts, and only
 *  ones that explain themselves (a jet needs a long runway): about six choices at a time, one or two per tract. */
export interface Research {
  id: string; lane: Lane; name: string; cost: number; desc: string;
  year?: number; // when it reached the airlines in reality; only shown
  requires: string[];
  opens?: Partial<Record<AirportUpgrade, number>>; // airport upgrades it makes possible, up to this value
  unlocksType?: string; upgrade?: UpgradeId; demand?: number; perks?: Partial<Record<Perk, number>>; // a perk can also be a drawback
}

export const RESEARCH: Research[] = [
  // Technology: science is the trunk, the planes branch off from it, so each plane is a choice
  { id: 'heron', lane: 'planes', name: "Heron 32", cost: 220_000, requires: [], unlocksType: 'heron', desc: "A bigger twin with more range." },
  { id: 'cabin', lane: 'planes', name: "More seats", cost: 230_000, requires: ['heron'], upgrade: 'cabin', desc: "The same cabin, with the chairs closer together." },
  { id: 'pelican', lane: 'planes', name: "Pelican 44", cost: 500_000, requires: ['pressure'], unlocksType: 'pelican', desc: "The first pressurised plane: quick, and happy on short runways." },
  { id: 'albatross', lane: 'planes', name: "Albatross 60", cost: 1_100_000, requires: ['radio'], unlocksType: 'albatross', desc: "Four engines, made to cross oceans." },
  { id: 'kestrel', lane: 'planes', name: "Kestrel 70", cost: 1_250_000, requires: ['turbine'], unlocksType: 'kestrel', desc: "The first turboprop. An economical shuttle for busy routes with short runways." },
  { id: 'condor', lane: 'planes', name: "Condor 95", cost: 2_300_000, requires: ['tanks'], unlocksType: 'condor', desc: "The last great piston airliner. No propeller plane flies further." },
  { id: 'swift', lane: 'planes', name: "Swift 100", cost: 2_100_000, requires: ['turbine'], unlocksType: 'swift', desc: "As fast as propellers get, and cheap to run. Not for the longest routes." },
  { id: 'jet', lane: 'planes', name: "Arrow 110", cost: 5_500_000, requires: ['swept', 'longrunway'], unlocksType: 'arrow', desc: "The first jet airliner. Fast but costly to run, and it needs long runways." },
  { id: 'dart', lane: 'planes', name: "Dart 150", cost: 5_500_000, requires: ['bypass', 'longrunway'], unlocksType: 'dart', desc: "A twin jet that makes money on short hops." },
  { id: 'winglets', lane: 'planes', name: "Winglets", year: 1989, cost: 2_500_000, requires: ['dart'], demand: 0.03, perks: { cost: 0.88 }, desc: "Bent wingtips cut drag, and look good on posters." },
  { id: 'titan', lane: 'planes', name: "Titan 300", cost: 9_000_000, requires: ['winglets', 'halls'], unlocksType: 'titan', desc: "Two aisles. Wonderful when it is full, ruinous when it is not or when the flight is short. Three hundred people at once need a big hall." },
  { id: 'composites', lane: 'planes', name: "Carbon-fibre planes", year: 2011, cost: 5_000_000, requires: ['titan'], demand: 0.06, perks: { cost: 0.87 }, desc: "Baked, not riveted. Light, and it never rusts." },
  { id: 'tuning', lane: 'science', name: "Engine tuning", cost: 180_000, requires: [], upgrade: 'tuning', desc: "More speed. On short hops that hardly gives extra flights, but it does attract people." },
  { id: 'pressure', lane: 'science', name: "Pressurised cabin", year: 1940, cost: 300_000, requires: ['tuning'], demand: 0.06, desc: "Strong engines pump air into the cabin: fly above the weather, without sore ears." },
  { id: 'alloys', lane: 'science', name: "Light alloys", cost: 350_000, requires: ['pressure'], perks: { planePrice: 0.95 }, desc: "Lighter sheets need fewer ribs and rivets. The factory passes on the savings." },
  { id: 'radio', lane: 'science', name: "Radio beacons", year: 1946, cost: 250_000, requires: ['pressure'], perks: { routePrice: 0.85 }, desc: "New connections are quick to set up when radio marks the way." },
  { id: 'tanks', lane: 'science', name: "Long-range kit", cost: 600_000, requires: ['radio'], upgrade: 'tanks', desc: "Now that planes find their way, they can go further." },
  { id: 'turbine', lane: 'science', name: "Turboprop engines", year: 1953, cost: 900_000, requires: ['tanks'], demand: 0.04, perks: { cost: 0.92 }, desc: "Fewer moving parts, hardly any vibration." },
  { id: 'heat', lane: 'science', name: "Superalloys", cost: 450_000, requires: ['alloys', 'turbine'], perks: { retrofit: 0.85 }, desc: "Heat-resistant parts survive an overhaul. Workshops can reuse more of the old engine." },
  { id: 'swept', lane: 'science', name: "Swept wings", year: 1958, cost: 2_000_000, requires: ['turbine'], demand: 0.04, perks: { cost: 0.93 }, desc: "Made for the speed of jets, and the older planes borrow the smooth lines." },
  { id: 'microchip', lane: 'science', name: "Computers", year: 1964, cost: 1_200_000, requires: ['swept'], demand: 0.03, perks: { turnaround: 0.95, cost: 0.96 }, desc: "As big as a room. Plans crews, gates and bags overnight." },
  { id: 'bypass', lane: 'science', name: "Turbofan engines", year: 1970, cost: 2_800_000, requires: ['microchip'], demand: 0.05, perks: { cost: 0.87 }, desc: "A fan as wide as a cabin: quieter and thriftier." },
  { id: 'recorder', lane: 'science', name: "Black box", year: 1975, cost: 800_000, requires: ['bypass'], demand: 0.06, perks: { drain: 0.75 }, desc: "Every accident happens only once. Travellers notice that flying became safer." },
  { id: 'simulator', lane: 'science', name: "Flight simulator", year: 1980, cost: 1_000_000, requires: ['recorder'], demand: 0.04, perks: { drain: 0.73 }, desc: "Crews practise the bad days on the ground." },
  { id: 'gps', lane: 'science', name: "GPS navigation", year: 1994, cost: 3_000_000, requires: ['simulator'], demand: 0.03, perks: { cost: 0.92, routePrice: 0.77 }, desc: "Straight from A to B instead of from beacon to beacon." },
  // Demand. Advertising: a lot of it for little money and nothing to carry it with (owner: the player has to find the balance)
  { id: 'ads', lane: 'advertising', name: "Newspaper ads", cost: 100_000, requires: [], demand: 0.06, desc: "Tells everybody that you exist." },
  { id: 'agents', lane: 'advertising', name: "Travel agents", cost: 220_000, requires: ['ads'], demand: 0.08, desc: "A shop in every town that sells your seats." },
  { id: 'television', lane: 'advertising', name: "Television ads", cost: 400_000, requires: ['agents'], demand: 0.1, desc: "Blue skies in every living room." },
  { id: 'packages', lane: 'advertising', name: "Package holidays", cost: 600_000, requires: ['television', 'tourist'], demand: 0.12, desc: "Flight, hotel and sunburn for one price." },
  { id: 'jetset', lane: 'advertising', name: "World campaign", cost: 1_300_000, requires: ['packages'], demand: 0.14, desc: "Film stars on your stairs, posters on every continent." },
  { id: 'booking', lane: 'advertising', name: "Computer booking", year: 1964, cost: 1_200_000, requires: ['jetset', 'microchip'], demand: 0.1, perks: { queue: 1.15 }, desc: "Any travel agent can book any seat within seconds." },
  { id: 'yield', lane: 'advertising', name: "Last-minute deals", year: 1985, cost: 950_000, requires: ['booking'], demand: 0.09, desc: "The last seats are cheap, so none stay empty." },
  { id: 'internet', lane: 'advertising', name: "Online booking", year: 1996, cost: 2_500_000, requires: ['booking'], demand: 0.15, desc: "Everybody is a travel agent now. Be ready for them." },
  { id: 'alliance', lane: 'advertising', name: "Airline alliance", year: 1997, cost: 4_000_000, requires: ['internet', 'terminals'], demand: 0.15, perks: { gatePrice: 0.8 }, desc: "Partners on every continent sell your seats, and move into your new terminal." },
  // Comfort can cost time or money
  { id: 'meals', lane: 'comfort', name: "Hot meals", cost: 90_000, requires: [], demand: 0.05, perks: { cost: 1.02 }, desc: "Roast beef at 5,000 metres. Everybody talks about it, and somebody has to carry the oven." },
  { id: 'tourist', lane: 'comfort', name: "Economy class", year: 1952, cost: 360_000, requires: ['meals', 'cabin'], demand: 0.07, perks: { queue: 1.08 }, desc: "Flying is no longer only for the rich. Cheap tickets need more seats." },
  { id: 'movies', lane: 'comfort', name: "In-flight films", year: 1961, cost: 450_000, requires: ['tourist'], demand: 0.06, perks: { cost: 1.01 }, desc: "A projector in the aisle." },
  { id: 'lounges', lane: 'comfort', name: "Airport lounges", cost: 550_000, requires: ['movies', 'waiting'], demand: 0.04, perks: { grace: 1.25 }, desc: "A good chair in the waiting hall makes a long wait shorter." },
  { id: 'piano', lane: 'comfort', name: "Piano bar", year: 1971, cost: 700_000, requires: ['lounges'], demand: 0.1, perks: { turnaround: 1.02 }, desc: "Cocktails upstairs. It fills posters more than seats, and somebody has to load the piano." },
  { id: 'club', lane: 'comfort', name: "Frequent flyers", year: 1981, cost: 1_100_000, requires: ['lounges'], demand: 0.11, perks: { grace: 1.17 }, desc: "Who comes back gets a card, a seat in the lounge and a little more patience." },
  { id: 'mobile', lane: 'comfort', name: "Mobile boarding pass", year: 2007, cost: 1_800_000, requires: ['internet'], demand: 0.05, perks: { turnaround: 0.85 }, desc: "No paper, no counter, no queue at the counter." },
  // Buildings: what these open also has to be built, airport by airport
  { id: 'stands', lane: 'terminals', name: "Extra gates", cost: 40_000, requires: [], opens: { gates: 4 }, desc: "Paint, lights and stairs for more planes at once." },
  { id: 'waiting', lane: 'terminals', name: "Waiting hall", cost: 70_000, requires: ['stands'], opens: { queue: 2 }, desc: "A roof over people who used to queue outside." },
  { id: 'handling', lane: 'terminals', name: "Baggage belts", cost: 180_000, requires: ['waiting'], perks: { turnaround: 0.88 }, desc: "Carts and belts instead of carrying." },
  { id: 'piers', lane: 'terminals', name: "Bigger terminal", cost: 250_000, requires: ['handling'], opens: { gates: 6 }, desc: "A long building with planes on both sides." },
  { id: 'jetbridge', lane: 'terminals', name: "Jet bridges", year: 1959, cost: 750_000, requires: ['piers'], demand: 0.04, perks: { turnaround: 0.86 }, desc: "Walk on board with dry feet." },
  { id: 'halls', lane: 'terminals', name: "Departure hall", cost: 650_000, requires: ['jetbridge', 'tourist'], opens: { queue: 3 }, desc: "Built for the crowds of economy class, with a counter for every flight." },
  { id: 'terminals', lane: 'terminals', name: "Second terminal", cost: 1_200_000, requires: ['halls'], opens: { gates: 8 }, desc: "Planes all around." },
  { id: 'containers', lane: 'terminals', name: "Baggage containers", year: 1970, cost: 950_000, requires: ['handling', 'microchip'], perks: { turnaround: 0.92 }, desc: "The bags are sorted and packed before the plane reaches the gate." },
  { id: 'peoplemover', lane: 'terminals', name: "Airport train", year: 1971, cost: 1_500_000, requires: ['terminals'], perks: { queue: 1.1 }, desc: "A little train between the terminals." },
  { id: 'concrete', lane: 'runways', name: "Paved runways", cost: 80_000, requires: [], opens: { runway: 1800 }, desc: "Concrete instead of grass and gravel." },
  { id: 'lighting', lane: 'runways', name: "Runway lights", year: 1949, cost: 160_000, requires: ['concrete'], perks: { holding: 0.95 }, desc: "A row of lamps shows the way down." },
  { id: 'ils', lane: 'runways', name: "Instrument landing", year: 1949, cost: 320_000, requires: ['lighting', 'radio'], perks: { holding: 0.9 }, desc: "Two radio beams guide pilots down through fog, saving a trip around the airport." },
  { id: 'longrunway', lane: 'runways', name: "Long runways", cost: 500_000, requires: ['lighting'], opens: { runway: 2500 }, perks: { runwayPrice: 0.85 }, desc: "Thick enough for heavy planes, and proof against jet exhaust." },
  { id: 'radar', lane: 'runways', name: "Radar", year: 1952, cost: 480_000, requires: ['longrunway'], perks: { holding: 0.85 }, desc: "Lines planes up closer together." },
  { id: 'atc', lane: 'runways', name: "Air traffic control", year: 1958, cost: 1_100_000, requires: ['radar'], perks: { holding: 0.85 }, desc: "One controlled sky, with take-off and landing to the minute." },
  { id: 'autoland', lane: 'runways', name: "Automatic landing", year: 1965, cost: 1_300_000, requires: ['atc', 'microchip'], perks: { holding: 0.8 }, desc: "A computer puts the wheels down before the pilots see the runway." },
];

export const UPGRADE_EFFECT: Record<UpgradeId, { seats?: number; speed?: number; range?: number }> = {
  cabin: { seats: 1.15 },
  tuning: { speed: 1.15 },
  tanks: { range: 1.25 },
};
