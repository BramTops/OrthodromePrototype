# Orthodrome (working title) - Game Plan

Status: updated concept, 2026-12-23 (discrete passenger demand & spreading world). Browser prototype at the project root runs this model (not yet: events, medals); no Unreal project yet.

Nothing is final: everything can be refined or overhauled, suggestions are always welcome, and alternatives may end up as options.

**Current choice** = the owner's present choice; open to suggestions and alternatives, but agents still ask the owner before changing one. **Proposed** = suggestion, not yet chosen.

## 1. Vision

A network puzzle on a 3D globe: move passengers where they want to go by building and reshaping an airline network, from the 1950s into the future. Credible, readable and elegant; few levers, deep consequences.

- Easy to learn, impossible to master. Closer to Mini Motorways than to a management sim: the pull is "just one more optimisation".
- Every replay is different.
- (Proposed) How we differ: eras that upset the network, warned events with counterplay, simple bar ratings. Puffin Planes already has a globe, random airport bonuses and crash risk, so those alone do not set us apart.

## 2. Reference

Closest reference: [Puffin Planes](https://store.steampowered.com/app/2897240/Puffin_Planes), but with less depth and less spreadsheet. Feel reference: Mini Motorways.

Loosely based on [Fly Corp](https://store.steampowered.com/app/1372530/Fly_Corp/) (KishMish Games). The game is original: own name, rules tuning, aircraft designs, art, UI and music. Copy no assets, text, levels or scenarios from Fly Corp or Puffin Planes.

| Weakness to beat | Our answer |
|---|---|
| Weak graphics and UI | Realistic globe, designed UI |
| Unbalanced, shallow (extra planes carry little penalty) | Operating costs, data-driven balancing |
| Missing interesting mechanics | Eras reshape the network; demand reacts |
| Flat map (long routes go the wrong way) | Globe with great-circle routes |
| Lag late in a game | Lightweight event-driven passenger records and cached next-hop routing, never one actor per passenger or per-tick passenger loops |
| Little replay value; updates break saves | Scenarios; versioned save format |

Sources: owner's assessment, plus a small sample of Steam reviews. The game is still rated mostly positive; players like that it is relaxing and satisfying. Keep that.

## 3. Current choices

| Topic | Choice |
|---|---|
| Core | Pure passenger-network puzzle with minimal finance |
| Signature mechanics | Eras reshape the network; demand reacts |
| Fares | Automatic by distance; the player sets no prices. Paid on boarding per leg as a proportional slice of the direct origin-destination fare (no detour profit) |
| Depth | Credible, few levers: real geography, range, speed, operating cost. No loans, staff or stock screens |
| Failing | Sustained queue overflow drains reputation, and so do too many layovers for the distance; good journeys raise it. At zero the run ends |
| Score | Number of open airports connected to the main network (the largest connected group) by operational routes |
| Winning | For now: 80% of the airports of the run open, then still alive 7 days later (owner, 2026-12-27). Only the bots check it, the game does not show it yet. Opening everything at once does not work: it ends the run in about 4 days |
| Run length | 1-2 hours, all eras. Other lengths become selectable game modes later (conflict: section 11 pacing is 1x = 1 game hour per 4 real seconds, max 60x. One real hour is then ~38 game days at 1x or ~6 game years at 60x, while a Sparrow pays back in ~4 game weeks. A 1-2 hour run through all eras needs pacing, balance or era triggers re-tuned; decide after playtesting) |
| Run end | The player decides; medals depend on how early each target is reached |
| Money | One cash balance, no financial sheets |
| Ratings | Values show as a live bar, relative to the available others of the same type, with marks for the lowest and highest value of the last 3 minutes. Reputation is a bar too |
| Events | Random events change play. They are warned ahead, then hit |
| Crowding | Each outgoing connection has its own queue per airport (plus an unrouted queue for passengers waiting on an unconnected destination). A queue can overflow its soft cap — e.g. when a large plane lands and deboards transfers — while other queues at the same airport remain underused |
| Planes | A plane belongs to its connection (no hangar, no moving). A connection has one or more planes, mixed types allowed. A plane sells for 65% of its price; selling the last one closes the connection. Upgrading swaps a plane on the spot for the next type up that can fly there, for the price of the new plane minus the sale of the old one; position, direction and passengers stay. Downgrading does the same with the next type down; people who no longer fit get off as when a plane is sold |
| New connection | Drag from an own airport to another; it snaps to airports and shows the total cost. Comes with the cheapest unlocked plane that can fly it |
| Rivals | Optional, later. None in the prototype |
| Engine | Unreal Engine 5.9 |
| Pacing | Real-time with pause and selectable speeds |
| View | 3D globe + management UI (no airport building, no walkable characters) |
| Visuals | Realistic, not to scale (planes and airports enlarged for readability) |
| Numbers | Aircraft seat counts are real; demand, money and fleet size are balanced around them to stay small and readable (not real-world totals) |
| Era | 1950s to future; eras advance by player progress, not by calendar |
| Aircraft progression | A research tree, paid with money, unlocks types and upgrades; upgrades apply per plane or fleet-wide |
| Era trigger | None: an era is only a label. Faster planes raise demand where they fly, whatever their type (owner, 2026-12-27) |
| Ageing | None: old planes are only outclassed |
| Cargo | Out for now; passengers only |
| World | Realistic Earth; real airports at their real locations (major + regional, about 1,000-1,500). Each run uses a seeded subset: not all airports exist in every run |
| Start | Start of the flying era: almost no airports exist yet; a small starter cluster (e.g. 3 airports in a chosen country/region) |
| Expansion | Players can pay to unlock countries early. When the last airport in owned countries opens, the player must choose the next eligible country for free |
| Airports and eras | Network health sets the pace of airport announcements. Each opening is previewed, then demand builds gradually |
| Demand | Every unlocked airport spawns discrete passengers at its spawn rate toward any other unlocked airport (connected or not), weighted by destination desirability and distance decay (which flattens in later eras). Passengers wait until carried and are never silently dropped |
| Costs | Airports charge landing fees that rise much faster than the seats of the plane (none for the smallest), and large planes stand at the gate longer, so the largest do not pay on short connections, even when full (owner, 2026-12-28); aircraft have operating costs, so each route has a break-even passenger count |
| Frequency | Follows from the planes assigned to a route; no timetables |
| Unconnected demand | Passengers bound for an unconnected airport hop as close as possible along existing routes and wait at the nearest reachable airport until connected |
| Players | Single-player |
| Ambition | Hobby project, small playable prototype first, PC only |
| UI process | Agents propose mockups, owner reviews |

## 4. Core loop (Proposed)

1. Preview the next airport and its opening date. Once it opens, its passenger spawn rate and desirability gradually rise.
2. Player opens routes and assigns aircraft to connect new airports on time and serve busy queues.
3. Passengers choose the earliest expected arrival or head toward the nearest reachable airport if disconnected. Planes deboard arrivals and transfers before boarding the longest-waiting passengers for the next stop.
4. Watch for sustained overflow, transfer surges, loss-making routes and events that shift passenger demand.
5. Grow the connected network by investing in routes, aircraft, queue upgrades, research or early country access. Choose a free country when expansion becomes mandatory.

## 5. Mechanics (Proposed)

| Mechanic | Rules |
|---|---|
| Demand | Two knobs per airport: **spawn speed** (how fast it generates passengers) and **desirability** (how often other airports pick it as a destination), multiplied by a distance decay curve that flattens in later eras. World events can shift either knob independently |
| Routing & hopping | Choose the path with the earliest expected arrival, where every layover also counts as extra hours for the inconvenience (`B.layoverH`). Add flight time and the expected wait for each flight from its frequency and queue. Travellers always underestimate queues (`B.queueWeight`, 30% of the real queueing time): they assume management will fix them soon. If disconnected, route to the reachable airport geographically closest to the destination and wait there. Choose on spawn and transfer. Reconsider waiting passengers when the network changes, preserving their waiting time |
| Boarding & deboarding | Everyone deboards first. Final arrivals leave the simulation and transfers join their next queue. Board longest-waiting passengers for the next stop first. A large arrival can briefly overwhelm an outgoing queue |
| Queues & overflow | One queue per outgoing flight at each airport (plus an unrouted queue for passengers stranded at a frontier airport). Soft cap per queue (upgradable via airport queue level): queues can exceed their cap into red-zone overflow and passengers wait until resolved — one queue can overflow while other queues at the same airport stay underused |
| Routes | Cost to open grows with distance; assigned planes set frequency. No timetables |
| Aircraft | Fictional types with realistic seats, range, speed, operating cost and runway need, unlocked by research. No fuel. A flight of more than 8 hours needs a relief crew, paid per seat and extra hour (owner, 2026-12-30) |
| Airports | Three separate upgrades: queue level (soft cap of each queue), runway length (to what the next aircraft type needs, $1K per metre) and gates (planes at the airport at the same time: medium starts with 1, large with 2, max 8). At most one plane per connection at an airport, even with free gates. One runway per gate up to 4; the gates pick the 3D model. A plane without a free gate flies full rounds in a holding pattern before the airport; first come, first served, but a plane waiting for another one of its own connection goes behind the other connections |
| Money | Paid on boarding per leg as a proportional slice of the direct origin-destination fare (`remainingFare × legKm / remainingPathKm`, estimating remaining straight-line distance when unconnected — zero detour profit), minus operating costs, landing fees and relief crews. Prototype: cash may go negative, which only blocks purchases |
| Reputation | One company value (0–100). Sustained overflow drains it. Brief surges are harmless. Fair is 1 layover plus 1 per 1,500 km of direct distance. Averaged over everybody who arrives, a journey with that or fewer earns 1 point per day and every layover above it costs 1, so bad journeys are fine as long as good ones balance them. There is no other recovery (owner, 2026-12-28). Zero ends the run |

### World and unlocking

- Start: pick a starting country/region with a small starter cluster (e.g. 3 airports).
- Airports in a run are at least 200 km apart within a country (closer only to give a start country its first 3) and 75 km apart across borders, so icons stay separate at the closest zoom (about 950 km top to bottom, the size of Germany). Well-known hubs win over their neighbours (Amsterdam over Rotterdam).
- Players choose countries within range of unlocked aircraft. Early access costs money. When the last airport in owned countries opens, choosing another eligible country is mandatory and free. Routes and aircraft still cost money. If none is eligible, defer the choice until one becomes available. Expansion ends when all countries are owned.
- The first airport of a country is always its main one: the capital's airport, or the largest when the capital has none in the game. A country is in range when that airport is. After that its large airports open before its medium ones, in random order within a size.
- Airports open automatically inside owned countries. Airports are invisible until announced. Preview the location and opening date before demand starts. Only announce airports that unlocked aircraft can serve given range and runway requirements.
- Schedule the next preview sooner when queues are healthy and later under sustained pressure. Bound the delay so growth cannot stall indefinitely. Keep announced dates fixed.
- From opening day, gradually raise both outbound spawn rate and inbound desirability to their normal levels. Previewed airports generate and attract no passengers before opening.
- (Proposed) Only a seeded subset of the real airports can appear in each run (see "A different world each run").
- Passengers for disconnected airports gather at the nearest reachable frontier. The player can see where a connection is needed.

### Eras

The network that works in one era should be wrong in the next.

| Era | Effect on the network |
|---|---|
| 1950s | Slow, short-range propellers: chains of stopovers, small hubs |
| 1960s-70s | Jets and wide-bodies: longer legs, big hubs |
| 1980s-90s | Mass travel: hubs overflow, point-to-point pays off |
| 2000s-20s | Very long range: hubs can be bypassed; demand shocks |
| Future | Electric (short range), supersonic, emission rules |

### Geographic coverage and medals

- Score one point per open airport with an operational connection to the main network, directly or via other airports. Count each airport once. Isolated groups, planned routes and routes without aircraft do not qualify.
- No passenger minimum or queue check applies. Losing a link can remove a whole branch from the current score. Reconnecting it restores those points.
- (Proposed) Award medals for reaching connected-airport targets by specific game dates. Pausing is free.
- Keep the highest simultaneous connected-airport count per world seed as the personal best.
- Preview the change in connected airports before confirming route or fleet changes.
- The player decides when a run ends, unless reputation hits 0.

### Ratings (Proposed)

- "Same type": aircraft against unlocked aircraft, routes against own routes, airports against unlocked airports.
- More segments is always better (a cheap plane has a full cost bar).
- A relative bar cannot show that something loses money: mark loss separately, not by colour alone.
- Cash and prices stay plain numbers.
- An older plane's bars shrink when a better type unlocks. Intended: it shows it is outclassed.

### A different world each run (Proposed)

- A seed picks which real airports exist, and varies demand per airport.
- Guaranteed: the start country has at least 3 airports, and another country is in range of the first aircraft.
- The same seed gives the same world and event schedule, which allows shared or daily challenges later.

### Events (Proposed)

| Event | Warning | Effect | Counterplay |
|---|---|---|---|
| Crash | Risk marker on an overworked plane | Plane lost; demand on that route falls for a while | Lighten its schedule or replace it |
| Bomb threat | Short | Airport closed for days | Route transfers elsewhere |
| War or unrest | Long | Country and its airspace closed; outbound spawn surge, collapsed desirability | Move hubs, fly around, handle outbound wave |
| World's Fair / Olympics | Long | Massive desirability spike into the host city, followed by an outbound spawn wave afterward | Add temporary capacity, upgrade hub queues |

- Events can interrupt connections and cost money. They impose no separate score deduction or instant loss. Limit simultaneous events.
- A player with negative cash must always have a way back (sell planes, close routes).
- Keep texts neutral ("airspace closed"): real countries are on the map.

## 6. Interface

### Current choice

- Every action works from the globe or from menus; the globe is a visual aid that is also fully usable.
- Routes are arcs across the globe. The selected route glows. A toggle sets arc colour: saturation, profit or demand.
- Show live connection and airport lists. Flag overflowing queues on the map and in the list. Distinguish brief overflow from active reputation loss. Show upcoming airports with their opening dates.
- Hovering a list freezes only that list (no updates or re-sorting); the game keeps running.
- Clicking a list item moves the globe to it and highlights it. Long arcs zoom out far enough to show space.
- A new connection is dragged on the globe. "New connection" on the airport card opens a dialog of destinations with distance, demand and total cost, as the menu alternative.

### Proposed

- Panels are sortable and filterable; bulk actions keep the late game manageable.
- Arc colour modes also work without relying on colour alone (width, legend).
- Mockups first; build in UMG after owner approval.
- Bar ratings: 10 segments, relative to the available others of the same type (see "Ratings"); hover shows the actual number. Loss is marked separately, not by colour alone. Cash and prices stay plain numbers.
- Event warnings are visible ahead of the event (risk marker on a plane, notice for an airport or country), with neutral wording.
- Show the connected-airport count, medal progress and personal best for the seed.
- Preview how many airports a route or aircraft change would connect or disconnect.

## 7. Technical direction (Proposed)

Agents can build assets through the editor, but `.uasset` files cannot be diffed or merged, so game logic stays in C++.

- **Simulation in plain C++**, in its own module, independent of rendering and actors. Deterministic so it can run headless and faster than real time: all randomness (world, demand variation, events) comes from one seed, so the same seed gives the same run. Small base tick; each system has its own rate (see "Simulation architecture").
- **Event-driven passengers** live in FIFO queues by airport and outgoing route, with a separate unrouted queue per airport. Each record holds `{ dest, remainingFare, queuedAt, hops }`. Cache frontier targets by network topology. Refresh expected journey times periodically from queue and service estimates for new routing decisions. Refreshing estimates alone does not move waiting passengers. Avoid per-tick passenger scans.
- **Data in CSV/JSON** (airports, countries, aircraft, events, balance values), loaded at runtime or imported into DataTables.
- World data candidates (verify licences before use): OurAirports (airports, runways), Natural Earth (borders, population centres). Filter and convert with a script, not by hand.
- Presentation (globe, flight arcs, plane models, camera) reads sim state; changes go through sim commands.
- UI in UMG with widget logic in C++ base classes; Blueprints only for layout and asset wiring. Agents build widgets, materials and the globe scene via Unreal MCP.
- Scale factors for demand and money are balance data, never hard-coded.
- Globe: textured sphere with our own lat/long mapping first. Consider Cesium for Unreal only if close-up terrain becomes necessary.
- Git with Git LFS for binary assets.

### Simulation architecture (Proposed; trial in the browser prototype)

Goals: keep sim CPU cost low as the sim grows, and later expose the full sim state and per-system logs for gameplay debugging (and possibly modding).

- **One sim state, plain data.** Everything the game is lives in one state object of plain data with stable IDs (no game state hidden in closures, actors or UI). It can be copied, saved, inspected and diffed. Static world data (airports, countries, demand pairs) is kept apart from the changing state.
- **Systems own sections.** Each system writes only its own section of the state and reads the rest. Player commands are the input phase: they change the player-owned sections (routes, planes, cash, unlocks) between ticks and raise signals.
- **Scheduler in game time.** A small base tick (prototype: 1 game hour). Each system declares when it runs:
  - on signals (event-driven: "the fleet changed"), and/or
  - periodically every N game days, optionally split into slices that are processed round-robin so the work is spread out and never spikes.
  A signal always runs the system in full on the next pass. Real time never drives the sim, so speed-ups and headless runs give the same result.
- **Fixed order = dependencies.** Systems run in a fixed order each tick. A signal reaches later systems in the same tick, and earlier systems on the next tick. The order plus the read/write declarations is the dependency graph.
- **Expensive rates, cheap integration.** Precompute static/network tables (`routeCap`, `nextHop`, spawn weights) only when their inputs change. Passenger queues and planes advance event-by-event on landings, departures and spawns.
- **Worker-ready, single-threaded first.** Each system is a function of (state it reads) → (its own section). That makes it safe to move a hot system (routing first) to a worker thread or UE Tasks later, reading the last committed state. Start single-threaded and deterministic; parallelise only when profiling says so.
- **Built-in observability.** The scheduler times every run (runs, last/avg/max ms, last run day) and gives each system a small ring-buffer log. Together with determinism (seed + command list = replay), this is the base for a later debug inspector.

Systems (target discrete-passenger pipeline, in run order):

| # | System | Writes | Runs |
|---|---|---|---|
| 1 | worldGrowth | adaptive preview schedule, announced openings, demand ramps and event modifiers | periodically |
| 2 | capacity | route speed, frequency, operating cost, operational graph and connected-airport count | on fleet or service changes |
| 3 | routing | expected arrival times, next hops, frontier targets and remaining path km | refresh estimates periodically, reroute waiting passengers on network changes |
| 4 | spawn | new passengers into origin queues (by `spawnRate`, `desirability`, distance decay) | every tick |
| 5 | ops | plane landings (deboard → arrive or requeue), FIFO boarding, per-leg ticket earnings, queue overflow | every tick |
| 6 | economy | published route stats, daily revenue/cost rates | on ops or capacity change |
| 7 | reputation | sustained overflow drain, good and bad journeys and game over | every 1 h |
| 8 | ledger | cash | every tick |

```
Source/OrthodromeSim/   demand, routing, economy, time
Source/Orthodrome/      globe, camera, UI, input
Data/                  CSV/JSON
Content/               Unreal assets
```

### Unreal MCP (Experimental in 5.9)

Setup:

1. Enable plugins **Unreal MCP** and **All Toolsets**, restart the editor.
2. Run `ModelContextProtocol.GenerateClientConfig ClaudeCode` in the editor console (writes `.mcp.json`).
3. Start the editor first, then the agent in the folder with `.mcp.json`.

Limits:

- The editor must be running; tool calls run one at a time, so only one agent should edit assets at once.
- No authentication: keep the server on localhost (`127.0.0.1:8000`).
- New `UFUNCTION`s need an editor restart; Live Coding only picks up changes to existing function bodies.

Docs: https://dev.epicgames.com/documentation/unreal-engine/unreal-mcp-in-unreal-editor

## 8. Milestones (Proposed)

| # | Goal | Done when |
|---|---|---|
| M0 | Setup | UE 5.9 installed, C++ project builds, git + LFS configured, agent connected through Unreal MCP |
| M1 | Headless sim | ~20 airports, adaptive openings and demand ramps, queue-aware passenger routing, fares, fees, sustained overflow, connected-airport count and daily profit/loss |
| M2 | Globe | Earth with airports, route arcs and moving planes; camera fly-to; pause and speed controls |
| M3 | Playable prototype | 1950s, one region. Preview openings, connect airports, assign planes, choose paid early or free mandatory expansion and manage overflow. Show coverage and reputation. (Proposed) Basic events and world seed |
| M4 | Fun check | Balance pass; owner confirms the puzzle is fun before adding content. (Proposed: includes events and the world seed, so the check covers replay variety) |
| M5 | Eras | Jet age onward, save/load, scenarios. (Proposed: events beyond the basics; basic events moved to M3) |
| M6 | Polish | Realistic visuals, audio, tutorial |
| Later | Extras | Rival airlines; "game director" that varies and randomises demand a bit so the game never gets too easy or too hard, while losing stays possible |

Prototype rule: build only 1950s content, but keep era-based values in data so later eras need no rewrite.

## 9. Open questions

- Game name.
- How long can a queue overflow before reputation drains? Tune drain and recovery rates through playtesting.
- Tune preview lead time, demand ramp duration, network health thresholds and minimum/maximum intervals between announcements.
- Medal targets and dates.
- Upgrades per plane (current choice) add clicking: keep, or fleet-wide only?
- Is losing a plane to a crash too harsh without a way to insure or replace it quickly?
- How disputed territories and borders are shown.
- Shape of the research tree, research costs, and whether the last era is endless.
- Art source: marketplace/free assets or custom models?
- Automated tests for the simulation: wanted or not?

### Alternatives and ideas (Proposed, none chosen)

| Idea | What it is | Why |
|---|---|---|
| Era report cards | Each era ends with a scored snapshot and medal | Gives peaks and pressure without failing |
| Ghost of your best | Show previous connected-airport counts over time when replaying a seed | Strong reason for one more run |
| Good events too | New tourist hotspot, world fair, oil find | Events create chances, not only damage |
| Plan while paused | Ghost routes, preview coverage changes, undo | Rewards optimising, keeps it easy to try |
| World traits | Each run has a twist, e.g. an island boom | Runs differ in strategy, not only in airports |
| Periodic picks (replaces money) | Choose a plane, route or upgrade every period | Simplest economy; possible later game mode |


## 10. Working rules for agents

- Read this file first; the project `AGENTS.md` rules apply.
- The owner is an experienced developer, UI/UX designer and product manager.
- Ask the owner before resolving an open question or changing a current choice.
- Put multi-session task notes in `.agents/plan/`.

## 11. Browser prototype spec

Status: built at the project root (see `README.md` and `.agents/plan/browser-prototype.md`). All numbers and names are **Proposed** placeholders; `src/sim/balance.ts` holds the live values.

> Historical prototype spec. Since 2026-12-23 the browser code follows sections 3–7: discrete passengers, airports that open by themselves, overflow and connected-airport scoring. Where this section says otherwise (demand and routing, airport prices, turning people away, share of demand, fares), it is outdated.

**Current choice:** playable core loop, 1950s up to researching the jet engine, whole world, throwaway code.

### Goal

Answer two questions: is routing travellers fun, and does the interface work? No medals, saves, events, seeded airport subset, sound, tutorial, rivals or cargo. It shows the share of demand served and 10-segment bar ratings.

### Tech

- TypeScript, Vite, React for panels, Three.js for the globe. Desktop browser, no backend.
- Simulation as a separate module without rendering code.
- Data: OurAirports (scheduled large + medium airports, runways), Natural Earth (borders, populated places). Converted by script; verify licences.

### Time and money

- Sim ticks hourly (`tick(1/24)`); systems run at their own rates (section 7, "Simulation architecture"). 1x = 1 game hour per 4 real seconds (a ~150 km Sparrow round trip ≈ 15 s); also pause, 2x, 5x, 10x, 30x, 60x.
- Start cash $500K. Negative cash only blocks purchases.

### Demand and routing

- Catchment `P` (millions): population within 100 km, split over nearby airports.
- Travellers per day between two airports (both directions): `70 * ((Pa + 1.5) * (Pb + 1.5))^0.585 / (1 + d/1000) * min(1, d/250)`, `d` in km. Owner rule: a city twice the size gives ~50% more demand (2^0.585 = 1.5), not 1:1; the +1.5M floor gives small cities enough demand for a profitable first route. A later "game director" will vary demand to keep difficulty in check.
- Each airport lists its top 20 destinations, plus all domestic airports.
- Actual demand = base * travel time * transfers (1, 0.7, 0.5; max 2) * frequency (`min(1, 0.5 + 0.25 * flights per day)`) * reputation (0.5 to 1.5).
- Travel time factor: best direct time / actual time.
- Travellers take the fastest path (+3 h per transfer). Full queues turn the rest away, which costs reputation.
- Demand in use eases towards this target (about 95% within a game day), so a new or improved route ramps up.
- Growth: `B.market`, +7% after 90 days, +23% after a year.

### Income and costs

- Fare: $25 + $0.10 per km of direct origin-destination distance, so detours earn nothing extra.
- Per one-way flight: operating cost per km, plus take-off fee (medium $50, large $100) and landing fee (medium $100, large $200).
- Round trips per plane per day: `16 h / (2 * (distance / speed + 0.75 h))`.
- Example: a Sparrow 20 on 1,000 km breaks even at about 55% load and earns about $4,350 per day at 100% (pays back in about 4 weeks); a Heron 28 breaks even at about 51% and earns about $5,000 per day at 80%.
- Intent: 1950s demand is low and fares are high; one plane on a good route between decent cities is about enough, and extra planes push load below break-even.
- The sim can tick fractions of a day (`tick(dtDays)`); money, reputation and growth scale with it.

### Aircraft

Current numbers: `AIRCRAFT` in `src/sim/balance.ts`. Seven propeller planes (Sparrow, Heron, Pelican, Albatross, Kestrel, Condor, Swift) and three jets (Arrow, Dart, Titan).

Planes stay on their connection and sell for 65%. A new plane includes the Long-range kit when the distance needs it.

### Tech tree

Current numbers: `RESEARCH` in `src/sim/balance.ts`. Rules (owner, 2026-12-27; tracts, fewer technologies and words 2026-12-28):

- The player decides how to expand: there are almost always several useful options, none of them obvious. Steps are small, sometimes substantial, never a shock.
- Three tabs: Technology (planes and what makes them possible), Demand (advertising and comfort) and Buildings (terminals and runways). About six choices at a time, a long way to go sideways.
- A few technologies wait for one in another tab. Only when that explains itself: a jet needs a long runway, computer booking needs computers.
- Every upgrade (planes, gates, queues, runways) has to be researched first.
- A technology unlocks something, or raises demand everywhere together with a small operational benefit. Marketing only raises demand: profitable, but too much of it overloads the network.
- No era effects. "Jet age" is only a label. Demand follows the average speed of the planes at an airport, the market (grows by itself) and research, all with a delay of about 30 days.
- Ignoring research or choosing badly makes the game much harder.
- The screen opens at what can be researched now; the future fades out to the right. At every step there are several choices, some smart, others less so.
- Technologies are real ones that ordinary people recognise (black box, jet bridges, GPS), translated to existing game mechanics.
- Effects are told in words (slightly, noticeably, moderately, greatly, massively, doubles), not percentages. Figures only in the tooltip, and for what people can picture: seats, speed, range, gates, runway metres.

### Unlocking and airports

- Start: the chosen country's 3 airports are free.
- Country in reach of the best unlocked type: $100K * sqrt(population in millions), minimum $100K.
- Airport: medium $150K, large $400K.
- Route: $20K + $50 per km.
- Capacity (travellers per day, levels 1/2/3): medium 500/1,000/2,000; large 1,500/3,000/6,000. Upgrades $200K, then $500K.
- Turning people away: reputation (0-100, starts at 50) drifts 2% per day towards 75 - 120 x the share of queuing travellers turned away. At 0 the run is lost.

### Interface

As in section 6, including the research screen and a start screen to pick country and airports.

### Done when

- A player can start in any eligible country, earn money, expand abroad and reach the jet age.
- All panels update live, lists freeze on hover, clicks fly the globe to the item.
- The globe stays smooth with 200 routes at 60x.

### Prepare for later (implemented 2026-12-16)

- All randomness comes from one seed (`SimState.seed`/`rng`, `?seed=` URL param); nothing consumes it yet.
- The set of airports is an input of a run (`new Sim(data, { airports })`); seeded subset selection is not built.
- Served (`daily.carried`) and total demand (all pairs in the run × era/growth) are tracked; the top bar shows the share, and the connection dialog and route card preview the share change.

(conflict: see the Run length row in section 3.)
