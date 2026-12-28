// Passenger thoughts: now and then somebody somewhere thinks something. Flavour only: reads the sim, never changes it, and
// uses Math.random on purpose (the sim's own generator would make thoughts change the run).
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Bubble, Selection } from '../globe/Globe';
import { distance, gateUse, goal, origin, pairKey, planeStats } from '../sim/rules';
import type { Sim } from '../sim/sim';
import { num } from '../sim/types';
import { MEANINGS, THOUGHTS, type Occasion } from './thoughtTexts';

/** `to` = what a click on it selects, `meaning` = what is going on in the game, for thoughts that are about something. */
export interface Thought extends Bubble { to: NonNullable<Selection>; meaning?: string; leaving?: boolean }
interface Idea { at: Bubble['at']; to: Thought['to']; words?: Record<string, string> }

const FIRST_S = 20, GAP_S = [60, 150]; // real seconds before the first thought, and between two (random)
const AGAIN_MS = 5 * 60_000; // the same occasion at the same place stays quiet this long
const FRESH_MS = 4 * 60_000; // how long something the player did is new
/** How often an occasion is picked, relative to the others that are possible at that moment. */
const WEIGHT: Record<Occasion, number> = {
  plane: 4, direct: 6, opened: 4, gate: 3, behind: 3, detour: 3, wait: 3, stranded: 2, crowd: 2, alone: 5, empty: 2, full: 1, landed: 1, air: 3, ground: 3,
};
const COUNT = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];

const pick = <T,>(list: T[]): T => list[Math.floor(Math.random() * list.length)];

/** Remembers what is new and what has been said lately. */
class Mind {
  private seen = new Map<string, number>(); // airport, connection or plane -> when it was first seen; 0 = already there
  private quiet = new Map<string, number>(); // occasion at a place -> when it was thought
  private unused = new Map<Occasion, string[]>(); // every text is used once before any returns
  private recent: Occasion[] = [];
  private nextId = 0;

  constructor(private sim: Sim) { this.watch(true); }

  /** Notes what was added since the last call. */
  watch(first = false) {
    const { sim } = this, at = first || !sim.started ? 0 : performance.now();
    for (const key of [...[...sim.unlocked].map(i => `airport${i}`), ...sim.routes.map(r => `route${r.id}`), ...sim.planes.map(p => `plane${p.id}${p.type}`)]) {
      if (!this.seen.has(key)) this.seen.set(key, at);
    }
  }
  private fresh(key: string) { const at = this.seen.get(key); return !!at && performance.now() - at < FRESH_MS; }

  /** Everything somebody could think about now. `follow` = bubbles in the air move along with their plane. */
  private ideas(follow: boolean): Map<Occasion, Idea[]> {
    const { sim } = this, s = sim.state, out = new Map<Occasion, Idea[]>(), city = (i: number) => sim.airports[i].shortName;
    const add = (o: Occasion, idea: Idea) => { const list = out.get(o); if (list) list.push(idea); else out.set(o, [idea]); };
    const alarmed = sim.overflowing(); // these airports have a notification already

    for (const p of sim.planes) {
      const op = s.planeOps.get(p.id);
      if (!op?.pax.length) continue;
      const at = { plane: p.id, follow }, to = { kind: 'route' as const, id: op.route }, end = goal(op);
      if (op.mode === 'deboard') add('landed', { at: { i: origin(op) }, to: { kind: 'airport', i: origin(op) }, words: { city: city(origin(op)) } });
      if (op.mode === 'hold' && (op.rounds ?? 0) >= 3) {
        const words = { n: String(op.rounds), city: city(end) };
        if (gateUse(s, end).routes.has(op.route)) add('behind', { at, to, words });
        else add('gate', { at, to: { kind: 'airport', i: end }, words });
      }
      if (op.mode !== 'fly') continue;
      const load = op.pax.length / planeStats(p).seats;
      add('air', { at, to, words: { to: city(end) } });
      if (load <= 0.2 && op.pax.length > 1) add('empty', { at, to, words: { n: String(op.pax.length) } });
      if (load >= 0.95) add('full', { at, to });
      if (this.fresh(`plane${p.id}${p.type}`)) add('plane', { at, to });
    }

    const usual = sim.routes.reduce((t, r) => t + r.dist, 0) / sim.routes.length; // average length of a connection
    for (const [key, q] of s.queues) {
      if (!q.pax.length) continue;
      const i = q.at, here: Idea = { at: { i }, to: { kind: 'airport', i }, words: { city: city(i) } };
      add('ground', here);
      if (this.fresh(`airport${i}`) && s.opened.get(i)! >= 0) add('opened', here);
      const r = sim.routes.find(x => x.id === key >> 1);
      // Also for queues over their limit: this is about the cause
      if (r?.planes.length === 1 && r.dist > usual && q.pax.length > sim.queueSoft(i) * 0.6) add('alone', { at: { i }, to: { kind: 'route', id: r.id }, words: { from: city(i), to: city(r.a === i ? r.b : r.a), n: num(q.pax.length), km: num(r.dist) } });
      if (alarmed.has(i)) continue;
      const hours = (s.day - q.pax[0].queuedAt) * 24; // longest waiting first
      if (r && hours >= 36) add('wait', { at: { i }, to: { kind: 'route', id: r.id }, words: { from: city(i), hours: num(hours), to: city(r.a === i ? r.b : r.a) } });
      if (q.pax.length > sim.queueSoft(i) * 0.6) add('crowd', here);
    }
    for (const [i, q] of s.unrouted) if (q.pax.length > 2 && !alarmed.has(i)) add('stranded', { at: { i }, to: { kind: 'airport', i }, words: { from: city(i), to: city(pick(q.pax).dest) } });

    for (const [id, [, , day]] of s.journeys) {
      const path = id.split('-').map(Number), a = path[0], b = path[path.length - 1], flights = path.length - 1;
      if (flights < 2 || s.day - day > 3) continue;
      const km = distance(sim.world, a, b), direct = sim.routes.find(r => pairKey(r.a, r.b) === pairKey(a, b));
      if (direct) { // somebody had to change planes here lately
        if (this.fresh(`route${direct.id}`) && s.journeys.has(`${a}-${b}`)) add('direct', { at: { i: b }, to: { kind: 'route', id: direct.id }, words: { from: city(a), to: city(b) } });
        continue;
      }
      const flown = path.slice(1).reduce((t, x, k) => t + distance(sim.world, path[k], x), 0);
      if (flown > km * (flights > 2 ? 1.5 : 2)) add('detour', { at: { i: path[flights - 1] }, to: { kind: 'journey', path }, words: { n: COUNT[flights] ?? String(flights), km: num(km), from: city(a), to: city(b) } });
    }
    return out;
  }

  think(follow: boolean): Thought | null {
    const now = performance.now(), key = (o: Occasion, { to }: Idea) => `${o}.${JSON.stringify(to)}`;
    const options = [...this.ideas(follow)].map(([o, list]) => ({ o, list: list.filter(x => now - (this.quiet.get(key(o, x)) ?? -Infinity) > AGAIN_MS) }))
      .filter(x => x.list.length && !this.recent.includes(x.o));
    let left = Math.random() * options.reduce((t, { o }) => t + WEIGHT[o], 0);
    const chosen = options.find(({ o }) => (left -= WEIGHT[o]) <= 0);
    if (!chosen) return null;
    const { o, list } = chosen, idea = pick(list);
    if (!this.unused.get(o)?.length) this.unused.set(o, [...THOUGHTS[o]]);
    const texts = this.unused.get(o)!, [text] = texts.splice(Math.floor(Math.random() * texts.length), 1);
    this.quiet.set(key(o, idea), now);
    this.recent = [...this.recent, o].slice(-2);
    const fill = (s: string) => s.replace(/\{(\w+)\}/g, (_, w) => idea.words?.[w] ?? '').replace(/^./, c => c.toUpperCase()), meaning = MEANINGS[o];
    return { id: this.nextId++, at: idea.at, to: idea.to, text: fill(text), meaning: meaning && fill(meaning) };
  }
}

/** The thoughts shown now. They have to be taken away with `leave` (starts the animation) and then `remove`. */
export function useThoughts(sim: Sim, running: boolean, follow: boolean) {
  const [thoughts, setThoughts] = useState<Thought[]>([]);
  const live = useRef({ running, follow, shown: false });
  live.current = { running, follow, shown: thoughts.length > 0 };
  useEffect(() => {
    setThoughts([]);
    const mind = new Mind(sim);
    let wait = FIRST_S;
    const timer = setInterval(() => {
      const { running, follow, shown } = live.current;
      mind.watch();
      if (!running || document.hidden || shown || --wait > 0) return;
      const t = mind.think(follow);
      if (!t) return; // nobody has anything to say: tries again in a second
      wait = GAP_S[0] + Math.random() * (GAP_S[1] - GAP_S[0]);
      setThoughts(list => [...list, t]);
    }, 1000);
    return () => clearInterval(timer);
  }, [sim]);
  const leave = useCallback((id: number) => setThoughts(list => list.map(t => (t.id === id ? { ...t, leaving: true } : t))), []);
  const remove = useCallback((id: number) => setThoughts(list => list.filter(t => t.id !== id)), []);
  return { thoughts, leave, remove };
}
