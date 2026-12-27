// The tech tree, seen from where the player is: what can be researched now, what led there, and what it opens up next.
// The rest stays hidden. Researching one makes the cards slide along.
import { useState, type CSSProperties } from 'react';
import { AIRCRAFT, B, RESEARCH, UPGRADE_EFFECT, type AirportUpgrade, type Lane, type Perk, type Research } from '../sim/balance';
import type { Sim } from '../sim/sim';
import { money, num } from '../sim/types';
import { useGame } from './ctx';
import { ART } from './techArt';

/** Columns: x, width and height of a card, distance between two. px */
const COLS = { done: { x: 0, w: 220, h: 38, gap: 46 }, now: { x: 306, w: 384, h: 49, gap: 56 }, next: { x: 790, w: 350, h: 47, gap: 55 } };
type Col = keyof typeof COLS;
const WIDTH = COLS.next.x + COLS.next.w, TOP = 30; // TOP: room for the names of the columns

const LANES: Record<Lane, { name: string; color: string }> = {
  aircraft: { name: 'Aircraft', color: '#5ccbf5' }, engines: { name: 'Engines', color: '#ffa35c' }, airframe: { name: 'Airframe', color: '#b9a4ff' },
  safety: { name: 'Safety', color: '#5fdcae' }, computers: { name: 'Computers', color: '#7fa6ff' }, cabin: { name: 'Cabin', color: '#ff94b8' },
  marketing: { name: 'Marketing', color: '#ff7a6b' }, airports: { name: 'Airports', color: '#e6c558' },
};
const ORDER = Object.keys(LANES);

const START: Research = { id: 'sparrow', lane: 'aircraft', name: 'Sparrow 20', cost: 0, desc: 'Your first plane.', requires: [], unlocksType: 'sparrow' };
const byId = new Map([START, ...RESEARCH].map(n => [n.id, n]));
/** Drawn links: the first plane leads to the next one, although nothing has to be researched for it. */
const links = (n: Research) => (n.id === 'heron' ? [START] : n.requires.map(id => byId.get(id)!));

/** Everything `id` needs, itself included. */
function needs(id: string, out = new Set<string>()): Set<string> {
  if (!out.has(id)) { out.add(id); for (const p of byId.get(id)!.requires) needs(p, out); }
  return out;
}

interface Place { r: Research; col: Col; y: number } // y: middle of the card
/** The visible part of the tree. The choices in the order of their fields; the others as close as possible to what they are linked with. */
function layout(has: (id: string) => boolean): Place[] {
  const now = RESEARCH.filter(r => !has(r.id) && r.requires.every(has)).sort((a, b) => ORDER.indexOf(a.lane) - ORDER.indexOf(b.lane));
  const open = new Set(now.map(r => r.id));
  const next = RESEARCH.filter(r => !has(r.id) && !open.has(r.id) && r.requires.every(q => has(q) || open.has(q)));
  const done = [...new Set(now.flatMap(links))];
  const at = new Map(now.map((r, k) => [r.id, k * COLS.now.gap]));
  const near = (ids: string[]) => { const ys = ids.flatMap(id => at.get(id) ?? []); return ys.reduce((t, y) => t + y, 0) / Math.max(1, ys.length); };
  const stack = (list: Research[], col: Col, linked: (r: Research) => string[]): Place[] => {
    const wish = list.map(r => ({ r, col, y: near(linked(r)) })).sort((a, b) => a.y - b.y), gap = COLS[col].gap;
    for (let k = 1; k < wish.length; k++) wish[k].y = Math.max(wish[k].y, wish[k - 1].y + gap);
    const end = Math.max((now.length - 1) * COLS.now.gap, (wish.length - 1) * gap); // back up when the last ones got pushed below the end
    for (let k = wish.length - 1, max = end; k >= 0; k--, max -= gap) wish[k].y = Math.min(wish[k].y, max);
    return wish;
  };
  const all = [...now.map(r => ({ r, col: 'now' as const, y: at.get(r.id)! })), ...stack(next, 'next', r => r.requires), ...stack(done, 'done', d => now.filter(r => links(r).includes(d)).map(r => r.id))];
  return all.map(p => ({ ...p, y: p.y + TOP + COLS.now.gap / 2 }));
}

/** Round prices only, so no decimals to spare. */
const price = (c: number) => (c >= 1e6 ? `$${c / 1e6}M` : `$${c / 1e3}K`);
const pct = (v: number) => { const n = Math.round(v * 100); return `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n)}%`; };
/** `short` on the card, `long` in the tooltip. */
const PERKS: Record<Perk, { short: string; long: string }> = {
  cost: { short: 'running cost', long: 'running cost of all planes' }, turnaround: { short: 'gate time', long: 'time at the gate, so every plane makes more trips' },
  holding: { short: 'holding time', long: 'length of a holding round, so waiting planes land sooner' }, queue: { short: 'queue room', long: 'room in every queue' },
  grace: { short: 'overflow time', long: 'time a queue may overflow before it costs reputation' }, drain: { short: 'rep. loss', long: 'speed at which overflowing queues cost reputation' },
  planePrice: { short: 'plane price', long: 'price of all planes' }, retrofit: { short: 'upgrade price', long: 'price of upgrades for planes' }, routePrice: { short: 'route price', long: 'price of new connections' },
  runwayPrice: { short: 'runway price', long: 'price of longer runways' }, gatePrice: { short: 'gate price', long: 'price of extra gates' },
};
const OPENS: Record<AirportUpgrade, (v: number) => string> = { gates: v => `Up to ${v} gates`, queue: v => (v > 2 ? 'Largest queues' : 'Longer queues'), runway: v => `Runway ${num(v)} m` };
const SAVES: Perk[] = ['cost', 'planePrice', 'retrofit', 'routePrice', 'runwayPrice', 'gatePrice'];
const GROWS: Perk[] = ['queue', 'grace']; // more is better
/** What a technology does, with the kind of help it is (its colour). */
function effects(r: Research): { text: string; kind: 'more' | 'save' | 'demand' | 'worse' }[] {
  const t = AIRCRAFT.find(a => a.id === r.unlocksType), u = r.upgrade && UPGRADE_EFFECT[r.upgrade], list: ReturnType<typeof effects> = [];
  if (t) list.push({ text: `${t.seats} seats, ${t.speed} km/h`, kind: 'more' });
  if (u) for (const [k, name] of [['seats', 'seats'], ['speed', 'speed'], ['range', 'range'], ['cost', 'running cost']] as const) if (u[k]) list.push({ text: `${pct(u[k] - 1)} ${name}`, kind: k === 'cost' ? 'save' : 'more' });
  for (const [k, v] of Object.entries(r.opens ?? {}) as [AirportUpgrade, number][]) list.push({ text: OPENS[k](v), kind: 'more' });
  for (const [k, v] of Object.entries(r.perks ?? {}) as [Perk, number][]) list.push({ text: `${pct(v - 1)} ${PERKS[k].short}`, kind: v > 1 !== GROWS.includes(k) ? 'worse' : SAVES.includes(k) ? 'save' : 'more' });
  if (r.demand) list.push({ text: `${pct(r.demand)} demand`, kind: 'demand' });
  return list;
}

function tip(sim: Sim, r: Research): string {
  const t = AIRCRAFT.find(a => a.id === r.unlocksType), after = RESEARCH.filter(q => q.requires.includes(r.id)).map(q => q.name);
  const done = r.id === START.id || sim.researched.has(r.id), todo = [...needs(r.id)].map(id => byId.get(id)!).filter(n => n.id !== START.id && !sim.researched.has(n.id));
  const direct = t || r.upgrade;
  return [
    r.desc + (r.year ? ` (${r.year})` : '') + '\n',
    t && `Plane: ${t.seats} seats, ${t.speed} km/h, ${num(t.range)} km range, needs ${num(t.runway)} m of runway. ${money(sim.price(t))} each`,
    r.upgrade && `Planes: ${effects(r)[0].text}. Fitted per plane, for ${+(sim.retrofitShare * 100).toFixed(1)}% of its price`,
    ...Object.entries(r.opens ?? {}).map(([k, v]) => `Airports: ${{ gates: `can be extended to ${v} gates`, queue: `queues can be made longer (step ${v - 1} of 2)`, runway: `runways can be extended to ${num(v)} m` }[k as AirportUpgrade]}, paid per airport`),
    ...Object.entries(r.perks ?? {}).map(([k, v]) => `Everywhere, at once: ${pct(v - 1)} ${PERKS[k as Perk].long}`),
    !direct && !r.opens && !r.perks && 'Carries nobody by itself: check that your connections and queues have room. It cannot be undone',
    !direct && !r.opens && 'Planes: no faster or bigger by themselves',
    r.demand ? `Demand: ${pct(r.demand)} at all airports, builds up over about ${3 * B.demandEaseDays} days`
      : `Demand: ${t || (r.upgrade && UPGRADE_EFFECT[r.upgrade].speed) ? 'unchanged by the research. It grows at the airports where faster planes fly' : 'unchanged'}`,
    r.requires.length > 0 && `\nNeeds ${r.requires.length > 1 ? 'all of ' : ''}${r.requires.map(q => `${sim.researched.has(q) ? '✓' : '✗'} ${byId.get(q)!.name}`).join('  ')}`,
    !done && todo.length > 1 && `Everything still needed for it: ${money(todo.reduce((sum, n) => sum + n.cost, 0))} for ${todo.length} technologies`,
    after.length > 0 && `${r.requires.length ? '' : '\n'}Leads to ${after.join(', ')}`,
  ].filter(l => typeof l === 'string').join('\n');
}

export function TechTree() {
  const { sim, act } = useGame();
  const [hover, setHover] = useState<string | null>(null);
  const has = (id: string) => id === START.id || sim.researched.has(id);
  const places = layout(has), at = new Map(places.map(p => [p.r.id, p])), f = sim.forecast(90);
  const edges = places.filter(p => p.col !== 'done').flatMap(to => links(to.r).flatMap(l => { const from = at.get(l.id); return from && from.col === (to.col === 'now' ? 'done' : 'now') ? [{ from, to }] : []; }));
  const near = new Set(hover && at.has(hover) ? [hover, ...edges.flatMap(({ from, to }) => (from.r.id === hover ? [to.r.id] : to.r.id === hover ? [from.r.id] : []))] : []); // gone from sight = nothing to light up
  const height = Math.max(...places.map(p => p.y + COLS[p.col].gap / 2), 120);
  return (
    <>
      <div className="tech-head">
        <span data-tip="At the airports that are open now. The market grows by itself, whatever you research. Research and faster planes build up slowly on top of it">
          Expected demand in 90 days <b className="fx-demand">{pct(f.total)}</b> <span className="dim">market {pct(f.market)} · research {pct(f.research)} · faster planes {pct(f.planes)}{f.airports > 0.005 && <> · new airports {pct(f.airports)}</>}</span></span>
        <span className="kinds"><span className="dim">{sim.researched.size} of {RESEARCH.length} researched</span><i className="fx-more">Does more</i><i className="fx-save">Costs less</i><i className="fx-demand">Attracts travellers</i><i className="fx-worse">Drawback</i></span>
      </div>
      <div className="techtree"><div className={'canvas' + (near.size ? ' focus' : '')} style={{ width: WIDTH, height }}>
        <div className="cols"><h4 style={{ left: COLS.done.x, width: COLS.done.w }}>Led here</h4>
        <h4 style={{ left: COLS.now.x, width: COLS.now.w }}>Your choices now</h4>
        <h4 style={{ left: COLS.next.x, width: COLS.next.w }}>One step further</h4></div>
        <svg width="100%" height="100%" aria-hidden>
          {edges.map(({ from, to }) => {
            const x1 = COLS[from.col].x + COLS[from.col].w, x2 = COLS[to.col].x, m = (x1 + x2) / 2;
            return <path key={from.r.id + to.r.id} d={`M${x1},${from.y}C${m},${from.y} ${m},${to.y} ${x2},${to.y}`} className={from.col + (near.has(from.r.id) && near.has(to.r.id) && (from.r.id === hover || to.r.id === hover) ? ' lit' : '')} style={{ '--c': LANES[from.r.lane].color } as CSSProperties} />;
          })}
        </svg>
        {[...places].sort((a, b) => (a.r.id < b.r.id ? -1 : 1)).map(({ r, col, y }) => { // fixed order: a card that moves to another column stays the same element, so it slides
          const c = COLS[col], why = col === 'now' ? sim.researchCheck(r.id) : null, does = effects(r), wait = r.requires.filter(q => !has(q)).map(q => byId.get(q)!.name);
          return (
            // Not `disabled`: then hovering and focusing it would not work. A click that is not possible says why
            <button key={r.id} data-tip={tip(sim, r)} aria-disabled={col !== 'now' || !!why}
              aria-label={`${r.name}, ${does.map(e => e.text).join(', ')}, ${col === 'done' ? 'researched' : col === 'next' ? `needs ${wait.join(' and ')} first` : why ?? money(r.cost)}`}
              className={`tech ${col}${why ? ' poor' : ''}${near.size && !near.has(r.id) ? ' off' : ''}`}
              style={{ left: c.x, top: y - c.h / 2, width: c.w, height: c.h, '--c': LANES[r.lane].color } as CSSProperties}
              onPointerEnter={() => setHover(r.id)} onPointerLeave={() => setHover(null)} onFocus={() => setHover(r.id)} onBlur={() => setHover(null)}
              onClick={() => { if (col !== 'done') act(() => sim.research(r.id), 'research'); }}>
              <span className="art">{ART[r.id]}</span>
              <span className="text"><b>{r.name}{col === 'now' && <span className="lane">{LANES[r.lane].name}</span>}</b>
                {col !== 'done' && <small>{does.map(e => <span key={e.text} className={'fx-' + e.kind}>{e.text}</span>)}</small>}</span>
              <span className="price">{col === 'done' ? '✓' : price(r.cost)}</span>
            </button>
          );
        })}
        {!places.length && <p className="empty">Everything is researched.</p>}
      </div></div>
    </>
  );
}
