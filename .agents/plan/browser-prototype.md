# Browser prototype

Goal: playable throwaway prototype (gameplan.md section 11) to test fun and UI before Unreal work.

## Status (2026-12-15)

Built at the project root. Type-checks, builds, headless sim test runs; verified in headless Chrome (start screen, live panels, route card, connection and research dialogs). Not yet played by the owner.

## Decisions and deviations from the spec

- Country price factor lowered from $250K to $100K × sqrt(population M): at $250K the start cash could not buy any large neighbour.
- Domestic airport pairs are always in the demand list (top-20 alone left start airports with no demand between them, e.g. NL).
- Catchment split is weighted by distance and OurAirports size, not equal (equal split overrated small fields near cities).
- Game size class "large" = OurAirports large and catchment ≥ 1.5M (OurAirports marks most airports large).
- Earth texture is 3840×1920 (NASA host unreachable; Wikimedia thumbnail limit).
- Capacity allocation on full legs is a single proportional pass; slight under-use of spare seats.

## Open / next

- Owner playtest, then M4-style fun check; decide win/loss.
- Known rough edges: overlapping labels for nearby airports; demand numbers untuned.

## Playtest 1 follow-up (2026-12-15)

- Clock: 1x = 1 game hour per 8 s (NL Sparrow round trip ~30 s); speeds 1/5/20/60/240x; sim.tick(dtDays) fractional.
- Camera: frameSelection() fits route/airport/country/unlocked airports into the free area between panels (setViewOffset).
- Ground: NASA GIBS tiles streamed at runtime (BMNG z4-7, Landsat WELD z8-11), src/globe/tiles.ts. Needs internet. Atmosphere hidden when camera < 1.15.
- Perf: render on demand, no per-frame allocations/layout reads, React refresh max 5/s, no backdrop blur, pixel ratio 1.5.
- Balance: start cash $500K, fare $25 + $0.10/km, demand (Pa*Pb)^0.35, higher cost/km. Sparrow breaks even at 47-57% load, payback ~4 weeks at full load.
- Demand curve retuned on owner request: 70 * ((Pa+1.5)(Pb+1.5))^0.585, short-haul ramp 250 km. ~75/104 start countries now have a profitable domestic first route; the rest (NL, DK, BE, IE, HU, ...) are compact countries whose domestic hops are too short; NL works by buying a neighbour. Country overlay blurry close up; far-side airports cannot all be framed; tiles pop in without fade.

## Gameplan additions (2026-12-16)

- Owner scope: prep items, score display, bar ratings. Not now: seeded airport subset, events (M3).
- Sim: `new Sim(data, { seed, airports })`, mulberry32 `rules.random(state)` (unused), `sim.served/total/share`, `sim.previewShare(cmd)` (clone state + fresh scheduler, demand settled to target; ~0.6-0.9 ms each).
- UI: share stat in top bar (tooltip: served/total, seed); "Share with 1 plane" column in connection dialog; delta on route-card buy buttons; `src/ui/Bar.tsx` 10-segment bars (aircraft vs unlocked types, routes vs own routes, airports vs unlocked airports) + separate Loss tag.
- Cost bar rates cost per seat-km (owner choice). Open: no preview on "assign from hangar"; not yet checked in a browser.

## Interface rework (2026-12-16)

- Left column (`Sidebar` in panels.tsx): Routes / Airports / Planes panes, 1/3 height each; header click expands one (others header-only), ☰ restores. Each pane is a `SortTable` (dialogs.tsx, now exported) with all former tab metrics as sortable columns; row order freezes while hovered.
- Right column (`DetailPanel` in cards.tsx): full-height, width = `--side`. Main item (accent, "Selected", actions) + "Related" items (stats only, click = select). Airport -> its routes; route -> 2 airports + planes; plane -> route + 2 airports.
- New selection kind `plane` (`Sel` in ctx.ts); globe shows it as its route.
- Plane actions (assign/hangar, upgrade, sell) moved from route card to plane item; airport-row "+" quick action removed. Fleet dialog unchanged.
- Verified in headless Chrome (route + plane selection).

## Queues + bar rework (2026-12-16)

- Fees and airport cost/revenue removed (crowding cost too; crowding still drives reputation). Income = routes only.
- New `ops` system (every tick): per route direction a gate queue (max `B.queueMax` by size x capacity level: M 30/60/120, L 60/120/240) filled at leg demand, overflow turned away. Landing plane takes min(seats, queue) over `B.boardingH` = 1 game h (8 s at 1x; owner doubled the 4 s; game-time, so it scales with speed), then departs. Revenue booked at departure; cost continuous. Leg time stretched so round trips match the 16 h/day formula. `capacity` caps seats at queue size (steady-state estimate for flow/share).
- App ticks in 1/192 day steps. Measured rates (`routeOps`, `planeOps.revenue`, `measured`) EMA tau `B.rateDays` = 1 day; top-bar profit = measured.
- Airport subset per run: `sim/subset.ts` (subagent): largest + seeded random with 350 km spacing per country, min 3 (owner said min 2; 3 keeps every start country startable). ~682 of 1400.
- Start: country only, gets its 3 largest (`sim.startAirports`), shown on globe only.
- UI: `ui/metrics.ts` (real-time samples, 2-min avg, 60-s trend), `Bar` = progress bar + value + trend, floors in `Bar.tsx FLOOR`. Title cards (main = related): airport queue/demand, route throughput/profit, plane load/profit. Left panes: toggle which bar. Icons in `ui/icons.tsx`. Out-of-reach ('locked') country airports hidden after start.
- Planes of the same speed are spaced evenly over their round trip whenever a route's fleet changes (state.rosters); different speeds are left as they are (owner). Planes are only drawn while flying (hidden while boarding, owner). Map: airports = tower icons, planes = heading-rotated plane icons (icon point sprites, Globe.pointMaterial).

## Zoom limit + airport spacing (2026-12-22)

- Owner goal: detailed, stylised Unreal globe, recognizable when zoomed in (cities, forests, mountains). Closest zoom = Germany-sized view, so 500 m ground data is enough.
- `MIN_DIST` 1.18 in Globe.ts; Landsat tiles removed (supersedes the z8-11 notes above).
- `sim/subset.ts`: min 75 km between all airports in a run, across borders. Overrides the 3-per-country floor; countries with fewer than 3 cannot be a start country (list, globe click and ?demo).
- `HUBS` in `sim/subset.ts`: hand-picked hubs that remove other airports within 75 km (catchment alone prefers RTM over AMS, ORY over CDG).
- Open: tile loading still hitches (upload 1-2 per frame, fade in, preload fly-to target); Unreal look test of one region.

## Drawn 3D world (2026-12-22)

- 2026-12-28, owner: satellite imagery removed completely (style toggle, `tiles.ts`, `earth.jpg`); the 3D world is the only map. Supersedes the satellite notes in this file.
- Owner asked for the best-looking world without satellite photos, with an in-game toggle. `src/globe/world/`, data in `public/data/world` (~170 MB), rebuild steps in README.
- `new Globe(..., assets, from)`: assets = 3D world, null = satellite. Switching rebuilds the Globe (MSAA is fixed per WebGL context) and keeps the camera.
- 3D only: camera leans back up to 36 degrees close up (`rig` = untilted camera for controls and fly-to, `camera` = drawn). Terrain depth is replaced by a smooth sphere before borders/routes/airports, so mountains never hide them.
- Tiles: 4 levels, 36 to 4.5 degrees, 9 grey planes in one webp. Trees/buildings only on the finest level.
- Open: not tested on a weak GPU; tile detail swaps without fade.

## 3D planes and airports (2026-12-22)

- 3D world only. `world/models.ts`: aircraft by type id (a new type in balance.ts needs a model there, otherwise it is not drawn close up); airports in 4 steps by capacity (500 / 1,000-1,500 / 2,000-3,000 / 6,000), so every upgrade changes the model.
- Rim colour = status (white in service, yellow selected, blue owned country, orange in reach, dark out of reach).
- Icons take over between camera distance 1.66 and 1.8; before that the models shrink to half size. Closer than 1.18 airports grow with the zoom, up to 2.5x (`modelScale`, 2026-12-24). Owner: trees and buildings under an airport move around it, never disappear. Planes on the ground stay hidden (earlier owner choice).
- Fixed: zooming with the mouse wheel did not always refresh the view (`Globe.moved`).

## Bottom bar layout (2026-12-22)

- Owner: screen cluttered; bar to the bottom, organised like Cities: Skylines 2 (first said Planet Coaster 2, then corrected). Inspiration for organisation only, do not copy the look.
- Replaces the top bar and the left column of "Interface rework". `BottomBar` (panels.tsx): one bar (owner: buttons inside the bar, icon left of the text). Left to right: Routes / Airports / Planes, one list open at a time (`ListPopout`, closed at start); Expand / Fleet / Research dialogs; company figures; date; speed. Button names hide below 1580 px, the bar wraps below 1240 px.
- `MapMenu`: layers icon top left, opens route colours + map style. Legend always visible next to it (owner).
- Detail panel: only as tall as its content, flat sections, no "Selected" tag.
- A dialog hides the open list; closing it brings the list back. The bar stays usable while a dialog is open.
- Verified in headless Chrome, 800-1920 px wide.

## Darker world, soft shadows (2026-12-22)

- Owner: 3D world looked flat, airports and routes hard to make out. Chose "darker, more relief" + fake shadows + dark route edge; no realtime shadows (the sun is fixed to the screen, so they would need recalculating on every camera move).
- `backdrop()` in `world/shaders.ts` = strength of the darkening (0.52) and saturation (0.88) for terrain, props and clouds; planes, airports and routes do not use it. Less sky light in the terrain shader = more relief.
- Shadows: `SOFT_SHADOW_FRAG` (strength), airports via `Symbols` batches, routes via `Symbols.routeShadow`. 3D world only; satellite is unchanged.

## Connections own their planes, reputation can end the run (2026-12-23)

Supersedes the hangar, plane list/card, Fleet dialog, hovering "New connection" button and 2-minute averages above.

- Owner: several planes per connection (mixed types); drag onto a locked airport in an owned country unlocks it too; first plane = cheapest that can fly it, any era; selling the last plane closes the connection; planes sell at 65%.
- `sim.routeCheck` / `connectionCost` = total price; `openRoute` buys airport + connection + plane. `offer` adds Extra tanks when needed (there is no hangar to upgrade in first).
- Reputation target = 75 - 120 x share turned away (`turnedAway`, measured in ops). Airport crowding by throughput removed; `B.capacity` only picks the airport model. simtest: careful bot stays at 64-76 in 12 countries over 500 days; `careless` bot loses in US, IN, BR, CN.
- "Turning away" stays on for 6 game hours after the last person turned away (`turnedHoldDays`), so it does not flicker at every landing.
- Bars: live values, band + marks = min/max of the last 3 real minutes (`metrics.ts`, one bucket per second).
- Checked in headless Chrome (drag, snap, unsnap, locked target, buy/sell, alert, game over). Not checked: satellite style, touch.
- Open: level 1 queues at medium airports hold 30, so Albatross (60) and Arrow (110) fly half empty there; `simtest check arrow` loses money at every distance on medium airports. Existed before, matters more now.

- Airport spacing within a country (`MIN_KM`) lowered from 350 to 200 km (owner: too few airports, 2026-12-23): seed 1 has 840 airports instead of 652, DE 6 instead of 3. The 75 km minimum between all airports is unchanged.

## Discrete passengers and spreading world (2026-12-23)

Implements gameplan.md sections 3-7; supersedes "Queues + bar rework", share of demand/previews, airport prices and turning people away above.

- Owner: main network = largest connected group.
- Systems: worldGrowth, capacity, routing, reroute, demand, spawn, ops, economy, reputation, ledger. `passengers.ts` = choice of flight, queueing, paying, arriving.
- Loop-free: each hop must lower the scheduled (queue-free) time to the target, plus `B.layoverH` per layover; within that the earliest expected arrival wins, using the live queues at the airport where the choice is made. Owner: people count only `B.queueWeight` of the queueing time, they assume management will fix it soon.
- Waiting time uses scheduled seats instead of measured throughput (deviation from the plan): a quiet connection has low throughput but is not slow.
- Time stops while a free country has to be picked. Airports no unlocked aircraft can serve do not count as "left to open". Countries with exactly 3 airports therefore get a free second country at once.
- Reputation no longer changes demand. Start airports must be linkable by a Sparrow.
- Balance: fare $60 + $0.15/km, spawnK 30. A tree of connections (~3 legs per person) goes broke, shortcuts keep it profitable. Bot with shortcuts survives 150 days in 85 of 93 start countries; `careless` loses in 3-8 weeks.
- Owner: airports stay invisible (map and country card) until announced; country cards and the Expand dialog only give the total.
- Not built: events, medals (targets undecided).
- Checked in headless Edge: forced country, announcement, connecting ahead, stranded list, dialogs, game over.

## Visible (de)boarding, airport panel (2026-12-24)

- Owner: queues must visibly grow while a plane deboards and shrink while it boards. `ops` has a `deboard` mode; ground time is unchanged (`boardingH`: half deboarding, half boarding), so capacity and costs are too.
- Airport panel: passengers/day (boarding + getting off) instead of queue and demand, a reserved line per connection for landed planes (on board / seats), top 3 destinations, no related connections. Clicking a connection row opens the connection.
- Queues over their limit pulse yellow (list rows, map halo) before they turn red.

## Gates and holding pattern (2026-12-24)

- Owner: adding planes to a connection was too easy an answer to demand. Airports have gates; a plane needs a free one shortly before landing (`holdKm`), otherwise it flies full rounds of `holdH`. FIFO: one gate stays reserved for every plane that holds longer.
- Owner: separate from the queue upgrade, medium starts with 1 gate and large with 2, max 8. `boardingH` doubled to 2.
- Owner: at most one plane per connection at an airport, even with free gates; the next ones hold. Blocked planes do not reserve a gate from other connections (`hasGate` in `rules.ts`).
- Owner (2026-12-26): a blocked plane joins the line only when the other plane of its connection has left (`since` in `ops.ts`), to spread bunched planes. No starvation: planes that start holding after that are behind it.
- Gate count picks the airport model (`LAYOUTS`: 3 families x 1-4 runways); `B.capacity` is gone.
- A new or re-spaced plane that would stand at a full airport holds there instead. Buying planes does not move holding ones.
- Routing, capacity and cost still use the schedule without holding: passengers do not avoid a congested airport, and holding planes cost the same per day.
- Owner: operating cost per km raised (about +10%), because longer boarding means fewer flights and so lower cost per day. Bot over 20 countries, 250 days: loses 8 instead of 4, but which ones is noisy (12 at exactly +10%). Routing keeps ignoring holding on purpose.

## Statistics screen (2026-12-26)

- Owner (2026-12-27): the goal is a short travel time. Headline = travel time compared with a direct flight in the fastest plane of the game without waiting (fixed measure: distance hardly matters and research never makes it worse), shown next to connected airports (a tiny network easily scores well). Was: share flying direct. No bonus in money: freed seats are the reward. Since 2026-12-28 too many layovers cost reputation, see below.
- Income per seat used instead of profit per journey: plane costs do not depend on load, so splitting them over journeys would be arbitrary.
- Break-even of a missing direct flight = travellers whose fares pay for one plane. They already pay now, so it only adds income when the freed seats get filled.
- Measured on arrival, so people still waiting or stranded are not in it. `simtest DE 500`: journeys take about 280 KB of a 1.25 MB save (rounded tuples, dropped 10 days after the last arrival).

## Richer own world, dimmed locked countries (2026-12-27)

- Owner: locked countries a bit darker and with less detail, own world more detailed; bigger and more varied airports, construction smoke, lights. No day/night cycle. Wants to decide per effect what is worth its cost.
- Status texture (4096x2048, one channel, `Globe.drawStatus`) drives dimming, blur, sea light and trees/buildings; only own land is planted, spread over frames (`PLANT_MS`).
- Airports about their original size again (20% larger was too big for the owner), 6 layout families (was 3); an existing save can show another layout for the same airport. Planes on the ground stay hidden (earlier owner choice).
- Shadows are fake (outlines on the ground, flattened airport models), because the sun is fixed to the screen.
- Second round by Astra (GPT-6.3) at the owner's request, art direction followed: much softer route shadows, quieter runway lights and ground, smaller smoke, locked land muted instead of blurred, fields and hedges, towns with streets (same curve in `BAKE_FRAG` and `World.plant`), embankments below airports. The title screen keeps the older landscape (`uIntro`).
- Third round (Astra models, Neon performance audit): detached towers, hangars, cargo sheds and fuel farms with a site plan per family; wind in trees and windsocks; softer forest edges; switches for trees, buildings, wind and clouds. The owner wants to keep the switches.
- Performance: `makeRoom` skips what does not move, open-sea tiles are not split (`finer`), noise without trilinear filter, two-ring tree crowns. RX 7900 XTX, 1600x900: 0.18-0.25 ms GPU per frame (original 0.13-0.19). Not tested on a weak GPU.
- Fourth round, the ground (Astra's direction, built by Claude, refined by Astra): regional colours, field districts, rock, scree and snow by slope direction, scrub at forest edges, coasts and towns; all in `BAKE_FRAG`, so no cost per frame. The title screen bakes its old ground (`uIntro`). Trees and buildings fade out before the coarser tiles start (`uPropRange`).
- Low preset: anti-aliasing and most effects off, coarser terrain (`ROUGH_TEXEL_PX`); keeps trees, buildings and dimming. About 20-30% less GPU time on an RX 7900 XTX.
- Neon's larger ideas, not built: merge route shadows and airport models into fewer draw calls, status texture baked on the GPU (now 13 ms per country bought).

## Landing fees and layover reputation (2026-12-28)

- Owner: the largest planes must not be viable on short connections, even when full. `landingFee` per type plus ground time per seat (`boardingSeatH`). `simtest check`: a full Titan loses money at 300 km, breaks even at 89% load at 600 km and 52% at 3,000 km.
- Sparrow, Heron and Pelican pay no fee: fees of $50-200 made the bot lose 14 of 27 games instead of 5 (9 countries, 3 seeds, 250 days). Without them it is 5 again.
- Layovers: 1 is fair, plus 1 per `fairLayoverKm`. Owner: journeys at or below that count as positive, bad ones only have to be balanced. Average per traveller of `repFair` (fair) and -`repLayover` per extra layover, so it does not grow with the network. This replaced the fixed recovery of 1 a day.
- Planes on one connection are only spaced evenly when their round trips take equally long (speed and seats).
