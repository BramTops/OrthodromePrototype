// A run as text and back. The save holds its own airports, because the state refers to them by index: a changed
// airports.json or pickAirports never breaks a save.
import { RESEARCH } from './balance.ts';
import { missingTech } from './rules.ts';
import { Sim } from './sim.ts';
import type { PlaneOp, Queue, SimState } from './state.ts';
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
  ({ state: s }) => { // the tech tree replaced eras: what was researched brings everything it needs now. Demand goes on from where it was
    for (const id of ['stands', 'waiting', 'concrete']) s.researched.add(id); // airport upgrades needed no research
    for (const [kind, built] of [['gates', s.gates], ['queue', s.capLevel], ['runway', s.runways]] as const) for (const v of built.values()) { // what was built brings the technology that opens it
      const tech = missingTech(s, kind, v); if (tech) s.researched.add(tech.id);
    }
    for (const id of s.researched) for (const q of RESEARCH.find(r => r.id === id)?.requires ?? []) s.researched.add(q); // a Set also visits what is added on the way
    s.appeal = 1.005 ** (s.day / 30) * (s.era === 2 ? 2.5 : 1);
    delete s.era;
    // Room to get used to the new balance (owner): one in four travellers stays, waiting and on board
    const thin = (x: Queue | PlaneOp) => { const n = x.pax.length; x.pax = x.pax.filter((_, k) => k % 4 === 0); s.spawned -= n - x.pax.length; };
    for (const q of [...s.queues.values(), ...s.unrouted.values()]) thin(q);
    for (const op of s.planeOps.values()) { const n = op.pax.length; thin(op); if (n) op.load *= op.pax.length / n; }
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
