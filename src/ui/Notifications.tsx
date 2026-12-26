import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { allQueues } from '../sim/rules';
import type { Sim } from '../sim/sim';
import { useGame } from './ctx';
import { AirportIcon, ThoughtIcon, TrashIcon } from './icons';
import type { useThoughts } from './thoughts';

/** What a notification is about: an announced airport, an open one without connections, or an airport with a queue over its limit ('drain' = costs reputation). */
interface Trigger { kind: 'soon' | 'unconnected' | 'over' | 'drain'; i: number; day?: number }
interface Item extends Trigger { id: number; leaving?: boolean }
/** `at` = game day the trigger was last active. */
interface Known extends Trigger { at: number; dismissed?: boolean }

const HOLD_DAYS = 1 / 4; // a queue around its limit crosses it with every departure: its notification stays this long after the last time
const keyOf = (t: Trigger) => `${t.kind}.${t.i}`;

/** Airports whose overflow clocks have not run back to 0 yet: overflowing there again is not news. */
export const unsettledAirports = (sim: Sim) => new Set(allQueues(sim.state).filter(q => q.over > 0).map(q => q.at));

/** Below the map button: one notification per active trigger, the newest at the bottom, and below those what passengers think. */
export function Notifications({ thoughts, leave, remove, running }: ReturnType<typeof useThoughts> & { running: boolean }) {
  const { sim, sel, select } = useGame();
  const [items, setItems] = useState<Item[]>([]);
  const nextId = useRef(0);
  const known = useRef<Map<string, Known> | null>(null); // triggers that are not over yet, so a dismissed one stays away

  // Runs after every render: the sim is mutable and Game re-renders when it changed
  useEffect(() => {
    const first = !known.current, seen = (known.current ??= new Map());
    const active: Trigger[] = [
      ...sim.upcoming.map(u => ({ kind: 'soon' as const, i: u.i, day: u.day })),
      ...sim.unconnected().map(i => ({ kind: 'unconnected' as const, i })),
      ...[...sim.overflowing()].map(([i, kind]) => ({ kind, i })),
    ];
    const activeKeys = new Set(active.map(keyOf)), unsettled = unsettledAirports(sim);
    let news: Trigger | undefined;
    for (const t of active) {
      const k = seen.get(keyOf(t));
      if (k) { k.at = sim.day; continue; }
      seen.set(keyOf(t), { ...t, at: sim.day });
      news ??= t;
      const over: Trigger = { kind: 'over', i: t.i };
      if (t.kind === 'drain' && !seen.has(keyOf(over))) seen.set(keyOf(over), { ...over, at: sim.day }); // easing back to a warning is not news
    }
    for (const [key, k] of seen) if (!activeKeys.has(key) && (k.kind === 'soon' || k.kind === 'unconnected' || !unsettled.has(k.i))) seen.delete(key);

    const stays = (n: Item) => {
      const k = seen.get(keyOf(n));
      if (!k || (n.kind === 'over' && activeKeys.has(`drain.${n.i}`))) return false; // the red one takes over
      return sim.day - k.at < HOLD_DAYS;
    };
    const next = items.map(n => (n.leaving || stays(n) ? n : { ...n, leaving: true }));
    for (const t of active) {
      const shown = next.some(n => !n.leaving && n.i === t.i && (n.kind === t.kind || (n.kind === 'drain' && t.kind === 'over')));
      if (!shown && !seen.get(keyOf(t))!.dismissed) next.push({ ...t, id: nextId.current++ });
    }
    if (next.length !== items.length || next.some((n, x) => n !== items[x])) setItems(next);
    if (news && !sel && !first) select({ kind: 'airport', i: news.i, auto: true }); // not for what was already going on in a loaded game
  });

  const dismiss = (n: Item) => {
    for (const kind of n.kind === 'drain' ? ['drain', 'over'] as const : [n.kind]) {
      const k = known.current?.get(keyOf({ kind, i: n.i }));
      if (k) k.dismissed = true;
    }
    setItems(list => list.map(x => (x.id === n.id ? { ...x, leaving: true } : x)));
  };

  const over = sim.overflowing();
  return (
    <ul className="notifications" aria-live="polite">
      {items.map(n => {
        const a = sim.airports[n.i];
        return (
          <li key={n.id} className={n.leaving ? 'leaving' : ''} inert={n.leaving}
            onAnimationEnd={e => { if (n.leaving && e.target === e.currentTarget) setItems(list => list.filter(x => x.id !== n.id)); }}>
            <div className={'notification ' + n.kind + ((n.kind === 'over' || n.kind === 'drain') && over.has(n.i) ? ' pulse' : '')}>
              <button className="open" data-tip={`Select ${a.name}`} onClick={() => select({ kind: 'airport', i: n.i })}>
                <span className="ring" style={{ '--share': sim.countdown(n.i, n.kind) } as CSSProperties}><AirportIcon /></span><b>{a.iata}</b> {a.shortName}{' '}
                {n.kind === 'soon' ? <>opens {sim.dateText(n.day!)} <span className="dim">in {Math.max(1, Math.ceil(n.day! - sim.day))} d</span></>
                  : n.kind === 'unconnected' ? 'has no connections'
                  : n.kind === 'over' ? 'has a queue over its limit' : 'is losing you reputation'}
              </button>
              <button className="icon" data-tip="Dismiss" aria-label={`Dismiss notification for ${a.name}`} onClick={() => dismiss(n)}><TrashIcon /></button>
            </div>
          </li>
        );
      })}
      {thoughts.map(t => {
        const { to } = t, r = to.kind === 'route' ? sim.routes.find(x => x.id === to.id) : undefined;
        const ends = to.kind === 'airport' ? [to.i] : to.kind === 'journey' ? [to.path[0], to.path[to.path.length - 1]] : r ? [r.a, r.b] : []; // none: closed since
        return (
          <li key={`thought${t.id}`} className={t.leaving ? 'leaving' : ''} inert={t.leaving} aria-live="off"
            onAnimationEnd={e => { if (t.leaving && e.target === e.currentTarget) remove(t.id); }}>
            <div className={'notification thought' + (running ? '' : ' paused')}>
              <button className="open" data-tip="A passenger's thought. Click to go there" onClick={() => { if (ends.length) select(to); }}>
                {/* The circle is the timer: the thought leaves when it is empty */}
                <span className="ring" onAnimationEnd={() => leave(t.id)}><ThoughtIcon /></span>
                <span><b>{ends.map(i => sim.airports[i].iata).join(' – ')}</b> <i>{t.text}</i></span>
              </button>
              <button className="icon" data-tip="Dismiss" aria-label="Dismiss thought" onClick={() => leave(t.id)}><TrashIcon /></button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
