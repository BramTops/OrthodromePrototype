# Tech tree (2026-12-27, tracts 2026-12-28)

Goal and rules: gameplan.md, "Tech tree". Data `RESEARCH` in balance.ts, effects `perk()` / `missingTech()` in rules.ts, demand in systems/spawn.ts, view ui/TechTree.tsx.

## Decisions and evidence

- Cause of the old jet shock: era multipliers (spawn x2.5, distance x4) applied the moment the jet was researched, before owning one. Twin runs (CN, day 150): demand 1,295 -> 3,243 in one day; now identical with and without the jet.
- Demand of an airport x (mean speed of its planes / 280)^0.6, eased over 10 days. Plain mean, so swapping a plane for a faster one always raises it (weighting by departures or seats does not guarantee that).
- Starter airport technologies are cheap on purpose: big hubs (US, JP) need the Heron, a gate or longer queues within days.
- Second opinions: Astra (operational perks, market growth, shorter jet path, junctions, forecast) and Neon.
- View (owner, 2026-12-28): three tracts of two rows, each scrolls sideways by itself. Lines only inside a tract; what waits for another tract has a lock in its colour. Words instead of percentages (`WORDS`), figures in the tooltip.
- 54 technologies (was 78), 8 links between tracts. Science is the trunk, planes branch off and can be skipped. Effects of the removed ones moved to those that stayed: the totals of the whole tree are about the same, except plane and retrofit prices (dropped).
- 2026-12-30 (owner): no more fuel. Fuel-saving engines (flying costs -10%) is gone, what needed it needs Turboprop engines; Extra fuel tanks is now Long-range kit (id still `tanks`). All ranges about 25% shorter; relief crews on flights over 8 hours. The bot results below are from before.
- Era is only a label (`era()` in ui/panels.tsx).
- Old saves (version 1 and 2; owner): one in four travellers stays, waiting and on board. Old technologies keep their id and bring everything they need now; built gates, queue levels and runways bring the technology that opens them. Demand continues from its old level and eases to the new one.
- Loading never fails on something unknown (owner): `forget` in save.ts removes it. Tested with a save that had all 78 technologies.
- Win rule for the bots: 80% of the airports of the run open, then 7 days alive. The game does not show it. A full world is about 677 airports, too slow to repeat, so checks use `world=80` (64 airports).
- Bots (scripts/bots.ts): one way of thinking for all levels; a level is only the chance to do something random. Aim: level 4 wins 90%. Do not keep tuning the bot (owner); results below.
- Astra and Neon, last round: ready for a playtest.

## Bot results (world=80, 700 days, 12 countries x 2 seeds)

| Level | Random move per look | Wins |
|---|---|---|
| 5 | 0 | 18/24 |
| 4 | 2% | 18/24 |
| 3 | 8% | 10/24 |
| 2 | 30% | 0/24 |
| 1 | 100% | 0/24 |

Seeds 13 and 14. Just before (77 technologies, higher chances 5% / 20% / 50%; seeds 11 and 12): 5: 21/24, 4: 14/24, 3: 1/24. Level 4 cannot beat level 5, so 90% needs a better plan or an easier game, not fewer mistakes.

54 technologies against the 78 before, same seeds: level 5, seeds 21-26: 45/72 against 49/72; levels 5 and 4, seeds 13 and 14: 26/48 against 33/48. Maybe slightly harder, not significant; the extra losses are in the first 60 days. Less demand in the science row did not help (42/72).

## Open

- Perks `planePrice` and `retrofit` are no longer used by any technology.

- Playtest by the owner: pace and prices.
- Idea, not built: a marketing budget that can be turned down again instead of permanent technologies.
- Watch in the playtest: Titan 300 needs only about 15% of its seats filled with all perks (Astra: running cost 16.5 -> 21); Extra gates and More seats may be obvious picks (Neon: raise their price).
- Not built: a win screen in the game.
