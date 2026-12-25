// A run as text and back. The save holds its own airports, because the state refers to them by index: a changed
// airports.json or pickAirports never breaks a save.
import { Sim } from './sim.ts';
import type { SimState } from './state.ts';
import type { Airport, WorldData } from './types.ts';

/** `savedAt` (ms) is missing in older saves. */
interface Save { version: number; savedAt?: number; airports: Airport[]; state: Partial<SimState> }

/** MIGRATIONS[n] changes a save of version n + 1 into version n + 2, in place. Append one whenever the structure of a
 *  saved part changes, or an id in it (aircraft, upgrade, research) disappears. It only has to make the save loadable, not
 *  fair: remove what is gone, add what is new with a default. Not needed for a new top-level field of SimState (gets its
 *  value from createState) or for the DERIVED ones. */
const MIGRATIONS: ((save: any) => void)[] = [
  ({ state: s }) => { // rates are averaged twice: start the first average at the shown value
    for (const m of [s.measured, ...s.routeOps.values()]) { m.newPax = m.pax; m.newRevenue = m.revenue; }
    for (const op of s.planeOps.values()) op.newRevenue = op.revenue;
  },
];
const VERSION = MIGRATIONS.length + 1;

/** Not saved: Sim.restore lets the systems rebuild these. */
const DERIVED = new Set<string>(['routeCap', 'edges', 'groups', 'connected', 'routing', 'spawn', 'routeStats', 'daily'] satisfies (keyof SimState)[]);

export function serialize(sim: Sim): string {
  const state = Object.fromEntries(Object.entries(sim.state).filter(([k]) => !DERIVED.has(k)));
  return JSON.stringify({ version: VERSION, savedAt: Date.now(), airports: sim.airports, state } satisfies Save,
    (_, v) => (v instanceof Map ? { $map: [...v] } : v instanceof Set ? { $set: [...v] } : v));
}

/** Throws when the save is damaged or comes from a newer version of the game. */
export function deserialize(text: string, { airports, countries }: WorldData): { sim: Sim; savedAt?: number } {
  const save: Save = JSON.parse(text, (_, v) => (v?.$map ? new Map(v.$map) : v?.$set ? new Set(v.$set) : v));
  if (!(save.version >= 1 && save.version <= VERSION)) throw new Error(`Unknown save version ${save.version}`);
  for (const migrate of MIGRATIONS.slice(save.version - 1)) migrate(save);
  // Older saves embed airport records without display labels. Keep their order and simulation data.
  const labels = new Map(airports.map(a => [a.iata, a.shortName]));
  for (const a of save.airports) a.shortName = labels.get(a.iata) ?? (a.shortName || a.city || a.name);
  const sim = new Sim({ airports: save.airports, countries });
  sim.restore(save.state);
  return { sim, savedAt: save.savedAt };
}
