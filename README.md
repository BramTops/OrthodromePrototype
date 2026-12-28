# Orthodrome browser prototype

Throwaway prototype to test whether the network puzzle is fun and the UI works. Spec: `gameplan.md` section 11.

## Run

Press **F3** to toggle the performance overlay. Each sample covers roughly one second. Browser FPS counts animation callbacks, globe FPS counts actual draws, and stalls count callback gaps over 50 ms. Render time measures CPU work submitting each draw, excluding GPU completion. Sim time covers the game clock and ticks per second of real time. Measure with the tab in the foreground.

```
npm install
npm run dev        # open the printed URL
```

- `?demo=DE` (any country that can start) skips the start screen with 3 airports and 2 routes.
- `?seed=123` replays a world (default: time-based; shown in the tooltip of the date). One seed drives all sim randomness (`rules.random`, state in `SimState.rng`); `new Sim(data, { seed, airports })` also takes the list of IATA codes that exist in the run.
- New connection: drag from one of your airports (open or announced) to another. It snaps at 34 px and lets go again at 64 px (`SNAP_PX`, `UNSNAP_PX` in `Globe.ts`), further when zoomed in on larger airport models; the wheel still zooms while dragging.
- Demand: every open airport generates single passengers for every other open airport, connected or not. They hop towards it by the earliest expected arrival; without a connection they wait at the reachable airport closest to it (`passengers.ts`, `systems/routing.ts`). The UI only shows passengers that really appeared (`Sim.appearing`), never the potential of an airport.
- World: airports are invisible until announced. Those in your countries are announced and open by themselves 3 days later (`systems/worldGrowth.ts`); until then their model is a construction site in 3 phases (`Sim.buildPhase`). Once all are open, the game is paused until you pick the next country, for free. Buying a country earlier costs money (the Expand dialog lists the 5 nearest, the map offers all in reach). The Expand dialog can also open the next airport at once, for free. Connections to an announced airport can be bought ahead.
- Losing: a queue above its limit for more than `overflowGraceDays` costs reputation, 0 = game over. Each airport starts at `repDrainStart` of the full speed and reaches it after `repRampDays`; airports add up (`rep*` in `balance.ts`). Everybody who arrives with a fair number of layovers for the distance raises it, extra layovers lower it (`fairLayoverKm`, `repFair`, `repLayover`); nothing else makes it recover; the statistics show what each pair, hub and connection costs.
- Notifications (top left, `ui/Notifications.tsx`): announced airports, open airports without any connection (just opened, or their last one was closed), and airports with a queue over its limit or costing reputation. They stay until the trigger is over (queues: a little longer) or they are dismissed; those about queues pulse while the queue is over its limit; a new one selects its airport when nothing is selected. The circle around the icon, also on the ground around the airport, fills until the opening, the start of the loss, or the full loss speed; without connections it shows how full the busiest queue is (`Sim.countdown`).
- Gates: the number of planes that can be at an airport at the same time (`gatesStart`, `gateCost` in `balance.ts`). A connection uses at most one gate per airport, even when others are free. A plane that finds no gate flies rounds in a holding pattern just before the airport until there is one, first come, first served (`systems/ops.ts`). A plane waiting for another one of its own connection joins that line only when the other has left, so bunched planes spread out. A gate is yellow when a plane of its own connection waits for it; the others turn red when there is no gate left for another connection.
- Score: open airports in the largest connected network. The drag popup and closing a connection preview the change; the best per seed is kept in the browser.
- Graphs: the travellers, reputation, profit and cash buttons in the bottom bar each toggle their line in one frame (`ui/Graph.tsx`), with an own y-axis. The time frame (7 days to 5 years) counts for all. The figures are kept in the save (`systems/history.ts`): every 2 hours for the last 30 days, daily for 5 years.
- Statistics: the button in the bottom bar opens tabs about how people travel (`ui/stats.tsx`, figures in `sim/stats.ts`): travel time compared with direct, share flying direct, journeys and their paths, missing direct flights, hubs, connections, records. Passengers carry their path; arrivals are counted per path (`SimState.journeys`). Clicking a row shows it on the globe. People from saves of before this are not counted.
- Saving: automatic, one save per run in the browser, at most 5 (every 30 s and when the tab is hidden or closed; not with `?demo`), continued or deleted on the start screen, removed at game over. When the structure of saved state changes, add a migration in `src/sim/save.ts`.
- Sound: effects are synthesized in the browser (`ui/sound.ts`), no audio files. The map options switch them on or off (stored in the browser).
- Keys: WASD moves the map (`MOVE_*` in `Globe.ts`), Space pause, 1-6 = 1×/2×/5×/10×/30×/60×, Esc closes the dialog, then the selection, then the open list. Pacing: 1× = 1 game hour per 4 real seconds (a ~150 km Sparrow round trip takes ~15 s). Faster speeds fall back to 1× when an airport is announced, opens without connections, loses its last one, or starts to overflow or to cost reputation. While any airport costs reputation (red notification, dismissed or not), they are not available (`redAlert` in `ui/triggers.ts`).
- Camera: selecting a route/airport/country frames it between the panels; nothing selected frames all unlocked airports.
- `npm run simtest -- DE 500`: headless bot for balance probing that also checks that no passenger gets lost (`bot=1`..`5` = how sensible it plays, see `scripts/bots.ts`; `world=80` = only the 80 nearest airports, so that a win takes minutes; `seed=2`; `order=heron,stands,...` or `order=none` = what it researches, `spawnK=40` = try a balance value, `survey 150 DE,FR` = one line per country, `check` = plane economics); stops at a win (80% of the airports open and still alive 7 days later) and ends with the per-system timing report.
- Balance check (`npm run simtest -- bench`): fast paired A/B check in one process (4 workers, defaults: 200 days, `world=80`, `bot=5`, 12 countries × seeds `13,14`). Reports paired cumulative profit, peak queue fill, overflow/drain days and survival on the same `(country, seed)` pairs, and stops early after 1 seed if the verdict is already clear (pass `all` to force all seeds, `700` when testing late-game tech or full-game win rate).
  - Across code edits: `npm run simtest -- bench save=base.json`, edit `balance.ts`, then `npm run simtest -- bench vs=base.json`.
  - Quick parameter tweak: `npm run simtest -- bench farePerKm=0.135 vs=base`.
- Browser console: `sim.state`, `sim.scheduler.report()`, `sim.scheduler.logs('routing')`.
- `npm run build`: type-check + production build.

## Layout

| Path | Contents |
|---|---|
| `src/sim/balance.ts` | All balance numbers, aircraft and research. Tune here |
| `src/sim/sim.ts` | Sim facade: world, queries, player commands. No rendering code |
| `src/sim/state.ts`, `rules.ts` | Plain-data sim state and types; pure shared game rules |
| `src/sim/save.ts` | Save format, its version and the migrations of older saves |
| `src/sim/passengers.ts` | What one passenger does: choose a flight, queue, pay, arrive |
| `src/sim/scheduler.ts` | Multi-rate scheduler in game time: signals, periods, slices, timings, per-system logs |
| `src/sim/systems/` | One file per sim system; `index.ts` sets the run order (design: `gameplan.md` §7) |
| `src/globe/` | Three.js globe, arcs, planes, picking |
| `src/globe/world/` | Drawn 3D world: `World.ts` terrain levels of detail, trees, buildings; `shaders.ts` all colours, water, clouds, air; `models.ts` plane and airport models, `Symbols.ts` draws them; `fx.ts` effect switches |
| `src/ui/` | React panels, cards and dialogs |
| `src/ui/TechTree.tsx`, `techArt.tsx` | The drawn tech tree (data: `RESEARCH` in `balance.ts`) and its pictograms |
| `src/ui/sound.ts` | Sound effects: their notes, playback, and the default sound of every control |
| `src/ui/saves.ts` | The saved runs in the browser's storage |
| `scripts/build_data.py` | Converts raw data into `public/data/` |
| `scripts/fetch_world.py`, `build_world.py` | Download and bake the terrain data of the 3D world |

## Data

**3D world**: no photos. `public/data/world/` holds measurements (slope, height, water, trees, urban, dryness, crops, ice) that the shaders turn into a picture, about 170 MB, loaded per visible tile and usable offline. Mountains are drawn 9x too high (`RELIEF`), trees and buildings are symbols of about 8 km. They move aside for airport models (`makeRoom` in `World.ts` picks a place on land, `away` in `PROP_VERT` keeps them clear at every zoom). Close up, planes (one model per aircraft type) and airports (a model per number of gates, in six families of runway layouts and building styles: `LAYOUTS` and `STYLES` in `models.ts`) are not to scale: airports grow and shrink somewhat slower than the zoom (`modelScale` in `Globe.ts`), planes stop growing at the closest automatic zoom. From far away both are flat icons. Locked countries are darker, greyer and less detailed, without trees and buildings; a status texture (`drawStatus` in `Globe.ts`) tells the shaders which land is yours. The effects can be switched one by one in the map options, or all at once with the Low and High presets (`world/fx.ts`); they only move while frames are drawn anyway. Sources: MODIS land cover (NASA GIBS), Terrain Tiles on AWS (elevation, see their attribution list before release), Natural Earth rivers and places. To rebuild (`pip install numpy scipy pillow`): `python scripts/fetch_world.py`, put Natural Earth `ne_10m_rivers_lake_centerlines.geojson` in `data-raw/world3d/rivers.geojson`, then `python scripts/build_world.py <temp dir>` (about 9 GB temporary, 2-3 minutes).

**Satellite imagery** (removed 2026-12-28, not used): if the world ever needs real photos, these are the sources.
- The old code and base texture are in git: `git show 57329c8:src/globe/tiles.ts` (tile streaming) and `57329c8:public/data/earth.jpg` (NASA Blue Marble, 3840×1920).
- NASA GIBS tiles, no key needed, usable straight from the browser (CORS). Pattern: `https://gibs.earthdata.nasa.gov/wmts/epsg4326/best/<layer>/default/<set>/<level>/<row>/<col>.jpeg`; the grid is explained in the old `tiles.ts`.
  - Whole world, 500 m: layer `BlueMarble_NextGeneration`, set `500m`, up to level 7.
  - Land, 31 m: layer `Landsat_WELD_CorrectedReflectance_TrueColor_Global_Annual`, set `31.25m`, up to level 11.
  - All layers: `https://gibs.earthdata.nasa.gov/wmts/epsg4326/best/1.0.0/WMTSCapabilities.xml`
- One large image of the world: [21600×10800](https://commons.wikimedia.org/wiki/File:Land_shallow_topo_2048.jpg) or [43200×21600](https://commons.wikimedia.org/wiki/File:Blue_Marble_2002.png) on Wikimedia Commons.

Public domain: OurAirports (airports, runways), Natural Earth 50m countries and 10m populated places.
To rebuild: download the raw files into `data-raw/` (see the script's file names), then `npm run data`.
