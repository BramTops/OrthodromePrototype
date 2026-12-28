// A run as text and back. The save holds its own airports, because the state refers to them by index: a changed
// airports.json or pickAirports never breaks a save.
import { AIRCRAFT, RESEARCH, UPGRADE_EFFECT } from './balance.ts';
import { missingTech } from './rules.ts';
import { Sim } from './sim.ts';
import type { PlaneOp, Queue, SimState } from './state.ts';
import type { Airport, WorldData } from './types.ts';

/** `savedAt` (ms) is missing in older saves. */
interface Save { version: number; savedAt?: number; airports: Airport[]; state: Partial<SimState> }

/** MIGRATIONS[n] changes a save of version n + 1 into version n + 2, in place. Append one whenever the structure of a
 *  saved part changes. It only has to make the save loadable, not fair: add what is new with a default. Not needed for a new
 *  top-level field of SimState (gets its value from createState), for the DERIVED ones, or for what disappears (see forget). */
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
    s.appeal = 1.005 ** (s.day / 30) * (s.era === 2 ? 2.5 : 1);
    delete s.era;
    // Room to get used to the new balance (owner): one in four travellers stays, waiting and on board
    const thin = (x: Queue | PlaneOp) => { const n = x.pax.length; x.pax = x.pax.filter((_, k) => k % 4 === 0); s.spawned -= n - x.pax.length; };
    for (const q of [...s.queues.values(), ...s.unrouted.values()]) thin(q);
    for (const op of s.planeOps.values()) { const n = op.pax.length; thin(op); if (n) op.load *= op.pax.length / n; }
  },
  ({ state: s }) => { // Keep existing research when prerequisites change, including Long runways for the Dart.
    for (const id of s.researched) for (const q of RESEARCH.find(r => r.id === id)?.requires ?? []) s.researched.add(q); // a Set also visits what is added on the way
  },
];
const VERSION = MIGRATIONS.length + 1;

/** Loading a save never fails on something this version does not know (owner): it is removed, without compensation. */
function forget(s: SimState, known: SimState) {
  for (const k of Object.keys(s)) if (!(k in known)) delete (s as any)[k];
  for (const id of s.researched) if (!RESEARCH.some(r => r.id === id)) s.researched.delete(id);
  for (const p of s.planes) p.upgrades = p.upgrades.filter(u => u in UPGRADE_EFFECT);
  const gone = new Set(s.planes.filter(p => !AIRCRAFT.some(t => t.id === p.type)).map(p => p.id));
  if (!gone.size) return;
  s.planes = s.planes.filter(p => !gone.has(p.id));
  for (const r of s.routes) r.planes = r.planes.filter(id => !gone.has(id));
  for (const id of gone) { s.spawned -= s.planeOps.get(id)?.pax.length ?? 0; s.planeOps.delete(id); } // with everybody on board
}

/** Not saved: Sim.restore lets the systems rebuild these. */
const DERIVED = new Set<string>(['routeCap', 'edges', 'groups', 'connected', 'routing', 'spawn', 'routeStats', 'daily'] satisfies (keyof SimState)[]);

export function serialize(sim: Sim): string {
  const state = Object.fromEntries(Object.entries(sim.state).filter(([k]) => !DERIVED.has(k)));
  return JSON.stringify({ version: VERSION, savedAt: Date.now(), airports: sim.airports, state } satisfies Save,
    (_, v) => (v instanceof Map ? { $map: [...v] } : v instanceof Set ? { $set: [...v] } : v));
}

/** Throws only when the text is damaged. A save from a newer version loads too, without what is unknown here. */
export function deserialize(text: string, { airports, countries }: WorldData): { sim: Sim; savedAt?: number } {
  const save: Save = JSON.parse(text, (_, v) => (v?.$map ? new Map(v.$map) : v?.$set ? new Set(v.$set) : v));
  for (const migrate of MIGRATIONS.slice(save.version - 1)) migrate(save);
  // Older saves embed airport records without display labels. Keep their order and simulation data.
  const labels = new Map(airports.map(a => [a.iata, a.shortName]));
  for (const a of save.airports) a.shortName = labels.get(a.iata) ?? (a.shortName || a.city || a.name);
  const sim = new Sim({ airports: save.airports, countries });
  forget(save.state as SimState, sim.state);
  sim.restore(save.state);
  return { sim, savedAt: save.savedAt };
}
