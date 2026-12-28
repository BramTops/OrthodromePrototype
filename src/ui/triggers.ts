// What there is to notify about, shared by the game loop (slowing down, sounds) and the notification panel.
import { allQueues } from '../sim/rules';
import type { Sim } from '../sim/sim';

/** An announced airport, an open one without connections, or an airport with a queue over its limit ('drain' = costs reputation). */
export type Kind = 'soon' | 'unconnected' | 'over' | 'drain';
export interface Trigger { kind: Kind; i: number; day?: number }
/** `at` = game day the trigger was last active. */
interface Known extends Trigger { at: number; dismissed?: boolean }
/** `known`: triggers that are not over yet, so a dismissed one stays away. `news`: new ones the game loop has not handled yet. */
export interface Tracker { known: Map<string, Known>; news: Trigger[]; primed?: boolean }

/** `slows`: a new one puts a faster game back to 1x. Only `redAlert` also keeps it there. */
export const KINDS: Record<Kind, { slows: boolean }> = {
  soon: { slows: true },
  unconnected: { slows: true },
  over: { slows: true },
  drain: { slows: true },
};

export const HOLD_DAYS = 1 / 4; // a queue around its limit crosses it with every departure: its notification stays this long after the last time

export const keyOf = (t: Trigger) => `${t.kind}.${t.i}`;

/** Whether an airport is costing reputation: the game cannot go faster than 1x. As long as its red notification stays, also when that is dismissed. */
export const redAlert = (sim: Sim, { known }: Tracker) => [...known.values()].some(k => k.kind === 'drain' && sim.day - k.at < HOLD_DAYS);

/** Airports whose overflow clocks have not run back to 0 yet: overflowing there again is not news. */
const unsettledAirports = (sim: Sim) => new Set(allQueues(sim.state).filter(q => q.over > 0).map(q => q.at));

export const activeTriggers = (sim: Sim): Trigger[] => [
  ...sim.upcoming.map(u => ({ kind: 'soon' as const, i: u.i, day: u.day })),
  ...sim.unconnected().map(i => ({ kind: 'unconnected' as const, i })),
  ...[...sim.overflowing()].map(([i, kind]) => ({ kind, i })),
];

/** Brings the tracker up to date; calling it again for the same state changes nothing. */
export function track(sim: Sim, tracker: Tracker) {
  const { known, news } = tracker;
  const active = activeTriggers(sim), activeKeys = new Set(active.map(keyOf)), unsettled = unsettledAirports(sim);
  for (const a of active) {
    const k = known.get(keyOf(a));
    if (k) { k.at = sim.day; continue; }
    known.set(keyOf(a), { ...a, at: sim.day });
    if (tracker.primed) news.push(a); // not for what was already going on in a loaded game
    const over: Trigger = { kind: 'over', i: a.i };
    if (a.kind === 'drain' && !known.has(keyOf(over))) known.set(keyOf(over), { ...over, at: sim.day }); // easing back to a warning is not news
  }
  // An alarm ends once the overflow clocks have run back to 0: a queue around its limit crosses it with every departure
  for (const [key, k] of known) if (!activeKeys.has(key) && (k.kind === 'soon' || k.kind === 'unconnected' || !unsettled.has(k.i))) known.delete(key);
  tracker.primed = true;
}
