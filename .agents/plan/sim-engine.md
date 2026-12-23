# Sim engine: scheduled systems

Goal: split the prototype sim into systems with their own rates/triggers over one plain-data state (design: gameplan.md §7 "Simulation architecture"). Concepts must carry over to UE C++.

## Decisions (owner, 2026-12-16)

- Single thread, worker-ready (systems = read state → write own section). No Web Worker yet.
- Demand in use eases to target in the sim (gameplay change: routes ramp up over ~1 game day).
- Debug: timings + per-system ring logs in the sim; `window.sim` in browser; simtest prints the scheduler report. No UI overlay.

## Layout (src/sim)

- `state.ts`: types, `World` (static), `SimState` (dynamic, plain data; Maps/Sets ok = structuredClone-able).
- `rules.ts`: pure helpers shared by facade and systems (fare, planeStats, fees, demandMult, ...).
- `scheduler.ts`: generic scheduler (signals, periods, slices, stats, logs). No game knowledge.
- `systems/*.ts`: one file per system; `systems/index.ts` = run order.
- `sim.ts`: `Sim` facade, unchanged public API for UI and simtest; commands raise signals.

## Evidence

- Baseline before refactor: `simtest DE 1500` 1000 hourly ticks = 48 ms (0.05 ms/tick). Gain is about future growth, not current cost.
- Ownership note: per-route stats are merged by `economy` from `capacity` + `flow` sections, so each section has one writer.

## Status (2026-12-16)

- Implemented. Build passes. simtest DE 1500 matches baseline (day 1500 cash -$3.94M vs -$3.91M, pax 7,027 vs 7,026); `check` identical. 1000 hourly ticks: 48 ms -> ~10 ms.
- Fixed during testing: demandEase skipped sub-eps drift forever (flow went stale); it now compares against `demandAnnounced`.
- Review (subagent): no correctness bugs. Commands while paused now refresh stats: `Sim.flush()` (step with dt 0) is called once from the UI's `act()`, not from `changed()`, so nested/batched commands recompute once.
- Not checked in the browser yet.

## Next

- Later: routing to a worker when profiling warrants; debug inspector UI; seed + command log replay.

## Update (2026-12-23)

The pipeline changed to discrete passengers; see "Discrete passengers and spreading world" in browser-prototype.md. `previewShare` and the demand/flow systems are gone. The architecture (scheduler, signals, plain state) is unchanged.
