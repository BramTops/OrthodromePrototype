import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useGame } from './ctx';
import { AirportIcon, TrashIcon } from './icons';
import { activeTriggers, keyOf, track, type Tracker, type Trigger } from './triggers';

interface Item extends Trigger { id: number; leaving?: boolean }

const HOLD_DAYS = 1 / 4; // a queue around its limit crosses it with every departure: its notification stays this long after the last time

/** Below the map button: one notification per active trigger, the newest at the bottom. */
export function Notifications({ tracker }: { tracker: Tracker }) {
  const { sim, select } = useGame();
  const [items, setItems] = useState<Item[]>([]);
  const nextId = useRef(0);

  // Runs after every render: the sim is mutable and Game re-renders when it changed
  useEffect(() => {
    track(sim, tracker);
    const active = activeTriggers(sim), activeKeys = new Set(active.map(keyOf));
    const stays = (n: Item) => {
      const k = tracker.known.get(keyOf(n));
      if (!k || (n.kind === 'over' && activeKeys.has(`drain.${n.i}`))) return false; // the red one takes over
      return sim.day - k.at < HOLD_DAYS;
    };
    const next = items.map(n => (n.leaving || stays(n) ? n : { ...n, leaving: true }));
    for (const t of active) {
      const shown = next.some(n => !n.leaving && n.i === t.i && (n.kind === t.kind || (n.kind === 'drain' && t.kind === 'over')));
      if (!shown && !tracker.known.get(keyOf(t))!.dismissed) next.push({ ...t, id: nextId.current++ });
    }
    if (next.length !== items.length || next.some((n, x) => n !== items[x])) setItems(next);
  });

  const dismiss = (n: Item) => {
    for (const kind of n.kind === 'drain' ? ['drain', 'over'] as const : [n.kind]) {
      const k = tracker.known.get(keyOf({ kind, i: n.i }));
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
            <div className={'notification ' + n.kind + (n.kind === 'unconnected' || ((n.kind === 'over' || n.kind === 'drain') && over.has(n.i)) ? ' pulse' : '')}>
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
    </ul>
  );
}
