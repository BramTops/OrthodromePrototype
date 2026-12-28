// The tech tree: three tracts that each scroll sideways on their own, because a player can be far in one and at the start of another.
// Lines only run inside a tract. What waits for another tract carries a lock in the colour of that tract; a click on it goes there.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { AIRCRAFT, B, RESEARCH, UPGRADE_EFFECT, type AirportUpgrade, type Lane, type Perk, type Research } from '../sim/balance';
import type { Sim } from '../sim/sim';
import { money, num } from '../sim/types';
import { useGame } from './ctx';
import { AirportIcon, DestinationIcon, PlaneIcon } from './icons';
import { ART } from './techArt';

const TRACTS: { id: string; name: string; about: string; color: string; icon: ReactNode; lanes: [Lane, Lane] }[] = [
  { id: 'technology', name: 'Technology', about: 'Fly further, faster and cheaper', color: '#5ccbf5', icon: <PlaneIcon />, lanes: ['planes', 'science'] },
  { id: 'demand', name: 'Demand', about: 'Make people want to fly', color: '#ff8fa8', icon: <DestinationIcon />, lanes: ['advertising', 'comfort'] },
  { id: 'buildings', name: 'Buildings', about: 'Give planes and crowds room', color: '#e6c558', icon: <AirportIcon />, lanes: ['terminals', 'runways'] },
];
const tractOf = (r: Research) => TRACTS.find(t => t.lanes.includes(r.lane))!;
const byId = new Map(RESEARCH.map(r => [r.id, r]));
const inside = (r: Research) => r.requires.map(id => byId.get(id)!).filter(q => tractOf(q) === tractOf(r));
const across = (r: Research) => r.requires.map(id => byId.get(id)!).filter(q => tractOf(q) !== tractOf(r));

/** Card, distance between two, and the room above the first row (for its lock). px */
const W = 244, H = 66, DX = 298, DY = 92, TOP = 16, END = 1000; // END: empty room, so that the last cards can also be at the left
/** Column: right of the one before it in the row and of everything it needs in its own tract. */
const cols = new Map<string, number>();
function col(r: Research): number {
  let c = cols.get(r.id);
  if (c === undefined) {
    const before = RESEARCH.filter(q => q.lane === r.lane), last = before[before.indexOf(r) - 1];
    cols.set(r.id, c = 1 + Math.max(-1, ...[...inside(r), ...(last ? [last] : [])].map(col)));
  }
  return c;
}
const left = (r: Research) => 4 + col(r) * DX, row = (r: Research) => tractOf(r).lanes.indexOf(r.lane), middle = (r: Research) => TOP + row(r) * DY + H / 2;
/** From card to card: straight on when they are neighbours, otherwise through the space between the rows. */
function rail(from: Research, to: Research): string {
  const x1 = left(from) + W, x2 = left(to), y1 = middle(from), y2 = middle(to), a = x1 + 14, b = x2 - 32, q = 9;
  if (y1 === y2 && col(to) === col(from) + 1) return `M${x1},${y1}H${x2}`;
  const turn = (x: number, from: number, to: number) => { const s = Math.sign(to - from) * q; return `H${x - q}q${q},0 ${q},${s}V${to - s}q0,${s} ${q},${s}`; };
  if (col(to) === col(from) + 1) return `M${x1},${y1}${turn(b, y1, y2)}H${x2}`;
  const between = TOP + H + (DY - H) / 2;
  return `M${x1},${y1}${turn(a, y1, between)}${turn(b, between, y2)}H${x2}`;
}

/** Everything `id` needs, itself included. */
function needs(id: string, out = new Set<string>()): Set<string> {
  if (!out.has(id)) { out.add(id); for (const p of byId.get(id)!.requires) needs(p, out); }
  return out;
}

/** Round prices only, so no decimals to spare. */
const price = (c: number) => (c >= 1e6 ? `$${c / 1e6}M` : `$${c / 1e3}K`);
const pct = (v: number) => { const n = Math.round(v * 100); return `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n)}%`; };
/** Size of a change in words (owner: "+2%" feels dismissive, also when it matters). */
const WORDS: [from: number, word: string][] = [[0.25, 'massively'], [0.13, 'greatly'], [0.08, 'moderately'], [0.04, 'noticeably'], [0, 'slightly']];
const word = (v: number) => WORDS.find(([from]) => Math.abs(v) >= from - 1e-9)![1];
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

/** What the word goes in front of, when it helps and when it is a drawback; `exact` = name of the figure in the tooltip. */
const PERKS: Record<Perk, { good: string; bad: string; exact: string }> = {
  cost: { good: 'lowers flying costs', bad: 'raises flying costs', exact: 'flying costs' },
  turnaround: { good: 'speeds up boarding', bad: 'slows down boarding', exact: 'time at the gate' },
  holding: { good: 'shortens circling', bad: 'lengthens circling', exact: 'circling before landing' },
  queue: { good: 'adds waiting room', bad: 'takes waiting room', exact: 'room in every queue' },
  grace: { good: 'calms waiting people', bad: 'annoys waiting people', exact: 'time a queue may overflow' },
  drain: { good: 'protects reputation', bad: 'hurts reputation', exact: 'reputation loss' },
  planePrice: { good: 'cuts plane prices', bad: 'raises plane prices', exact: 'plane prices' },
  retrofit: { good: 'cuts upgrade prices', bad: 'raises upgrade prices', exact: 'price of plane upgrades' },
  routePrice: { good: 'cuts connection prices', bad: 'raises connection prices', exact: 'price of connections' },
  runwayPrice: { good: 'cuts runway prices', bad: 'raises runway prices', exact: 'price of runways' },
  gatePrice: { good: 'cuts gate prices', bad: 'raises gate prices', exact: 'price of gates' },
};
const GROWS: Perk[] = ['queue', 'grace']; // more is better
const UPGRADES = { seats: 'adds seats', speed: 'raises speed', range: 'extends range', cost: 'lowers flying costs' };
const OPENS: Record<AirportUpgrade, (v: number) => string> = { gates: v => `Up to ${v} gates per airport`, queue: v => (v > 2 ? 'Doubles waiting room again' : 'Doubles waiting room'), runway: v => `Runways up to ${num(v)} m` };
/** Extra demand compared with the least that everything it needs has already brought: demand adds up, so later on the same step means less. */
const demandGrowth = (r: Research) => r.demand! / [...needs(r.id)].reduce((t, id) => t + (id === r.id ? 0 : byId.get(id)!.demand ?? 0), 1);

/** What a technology does, in words, and the same in figures where words hide them. */
function effects(r: Research): { text: string; exact?: string; bad?: boolean }[] {
  const t = AIRCRAFT.find(a => a.id === r.unlocksType), u = r.upgrade && UPGRADE_EFFECT[r.upgrade], list: ReturnType<typeof effects> = [];
  if (t) list.push({ text: `${t.seats} seats · ${t.speed} km/h` }, { text: `Flies ${num(t.range)} km` });
  if (u) for (const [k, does] of Object.entries(UPGRADES) as [keyof typeof UPGRADES, string][]) if (u[k]) list.push({ text: `${cap(word(u[k] - 1))} ${does}`, exact: `${k === 'cost' ? 'flying costs' : k} ${pct(u[k] - 1)}` });
  for (const [k, v] of Object.entries(r.opens ?? {}) as [AirportUpgrade, number][]) list.push({ text: OPENS[k](v) });
  if (r.demand) list.push({ text: `${cap(word(demandGrowth(r)))} raises demand`, exact: `demand ${pct(demandGrowth(r))}` });
  for (const [k, v] of Object.entries(r.perks ?? {}) as [Perk, number][]) {
    const bad = v > 1 !== GROWS.includes(k);
    list.push({ text: `${cap(word(v - 1))} ${PERKS[k][bad ? 'bad' : 'good']}`, exact: `${PERKS[k].exact} ${pct(v - 1)}`, bad });
  }
  return list;
}

function tip(sim: Sim, r: Research): string {
  const t = AIRCRAFT.find(a => a.id === r.unlocksType), after = RESEARCH.filter(q => q.requires.includes(r.id)).map(q => q.name);
  const todo = [...needs(r.id)].map(id => byId.get(id)!).filter(n => !sim.researched.has(n.id)), does = effects(r), exact = does.flatMap(e => e.exact ?? []);
  return [
    r.desc + (r.year ? ` (${r.year})` : '') + '\n',
    t ? `${t.seats} seats, ${t.speed} km/h, ${num(t.range)} km range, needs ${num(t.runway)} m of runway. ${money(sim.price(t))} each` : does.map(e => e.text).join('\n'),
    r.upgrade && `Fitted per plane, for ${+(sim.retrofitShare * 100).toFixed(1)}% of its price`,
    r.opens && 'Has to be built and paid per airport',
    r.demand && `Demand builds up over about ${3 * B.demandEaseDays} days. Check that you have room: it cannot be undone`,
    r.requires.length > 0 && `\nNeeds ${r.requires.map(q => `${sim.researched.has(q) ? '✓' : '✗'} ${byId.get(q)!.name}`).join('  ')}`,
    todo.length > 1 && `All that is still needed for it: ${money(todo.reduce((sum, n) => sum + n.cost, 0))}`,
    after.length > 0 && `${r.requires.length ? '' : '\n'}Leads to ${after.join(', ')}`,
    exact.length > 0 && `\nIn figures: ${exact.join(', ')}`,
  ].filter(l => typeof l === 'string').join('\n');
}

const Lock = () => <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden><path d="M3.700 5.500V3.800a2.300 2.300 0 0 1 4.600 0v1.700" fill="none" stroke="currentColor" strokeWidth="1.500" /><rect x="2.200" y="5.300" width="7.600" height="5.200" rx="1.200" fill="currentColor" /></svg>;

function Tract({ tract, focus, hover, setHover, goTo }: { tract: (typeof TRACTS)[number]; focus: { id: string } | null; hover: string | null; setHover(id: string | null): void; goTo(id: string): void }) {
  const { sim, act } = useGame();
  const el = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ from: 0, to: Infinity });
  const has = (id: string) => sim.researched.has(id), list = RESEARCH.filter(r => tractOf(r) === tract);
  const open = list.filter(r => !has(r.id) && r.requires.every(has));
  // Where each row goes on: skipped ones further back do not count. The view starts at the row that is least far, with what led there on its left
  const front = tract.lanes.map(l => { const own = list.filter(r => r.lane === l), k = own.map(r => has(r.id)).lastIndexOf(true); return col(own[Math.min(k + 1, own.length - 1)]); });
  const now = Math.min(...front), start = Math.max(0, (now - 1) * DX - 46), width = (Math.max(...list.map(col)) + 1) * DX + END;
  const seen = () => { const e = el.current!; setView({ from: e.scrollLeft, to: e.scrollLeft + e.clientWidth }); };
  const slide = (x: number, smooth = true) => el.current!.scrollTo({ left: x, behavior: smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'instant' });

  const first = useRef(true);
  useLayoutEffect(() => { slide(start, !first.current); first.current = false; seen(); }, [start]);
  useEffect(() => { if (focus) slide(left(byId.get(focus.id)!) - (el.current!.clientWidth - W) / 2); }, [focus]);
  useEffect(() => { // the wheel moves sideways, until the end: then the window scrolls as usual
    const e = el.current!, wheel = (w: WheelEvent) => {
      if (w.ctrlKey || Math.abs(w.deltaX) > Math.abs(w.deltaY)) return;
      const to = Math.max(0, Math.min(e.scrollWidth - e.clientWidth, e.scrollLeft + w.deltaY));
      if (Math.abs(to - e.scrollLeft) >= 1) { w.preventDefault(); e.scrollLeft = to; }
    };
    const size = new ResizeObserver(seen);
    e.addEventListener('wheel', wheel, { passive: false }); size.observe(e);
    return () => { e.removeEventListener('wheel', wheel); size.disconnect(); };
  }, []);

  const hidden = (side: -1 | 1) => open.filter(r => (side < 0 ? left(r) + W / 2 < view.from : left(r) + W / 2 > view.to)).length;
  const more = (side: -1 | 1) => {
    const n = hidden(side), end = side < 0 ? view.from < 2 : view.to > width - END + 200;
    return !end && <button className={`more ${side < 0 ? 'back' : 'on'}${n ? ' has' : ''}`} aria-label={`${side < 0 ? 'Earlier' : 'Later'} in ${tract.name}`} onClick={() => slide(el.current!.scrollLeft + side * 2 * DX)}>{side < 0 ? '‹' : '›'}{n > 0 && <small>{n} to choose</small>}</button>;
  };
  return (
    <section className={`tract ${tract.id}`} style={{ '--c': tract.color } as CSSProperties} aria-label={tract.name}>
      <header>{tract.icon}<h3>{tract.name}</h3><p>{tract.about}</p>
        {Math.abs(view.from - start) > DX && <button className="btn small" onClick={() => slide(start)}>Back to now</button>}</header>
      <div className="trail" ref={el} onScroll={seen}>
        <div className="canvas" style={{ width, height: TOP + DY + H + 18 }}>
          <svg width="100%" height="100%" aria-hidden>
            {list.flatMap(r => inside(r).map(q => <path key={q.id + r.id} d={rail(q, r)} className={has(q.id) ? (has(r.id) ? 'done' : 'now') : ''} />))}
          </svg>
          {list.map(r => {
            const done = has(r.id), can = open.includes(r), why = can ? sim.researchCheck(r.id) : null, does = effects(r), locks = done ? [] : across(r).filter(q => !has(q.id));
            const opens = done ? [] : RESEARCH.filter(q => q.requires.includes(r.id) && tractOf(q) !== tract), ahead = col(r) - Math.max(...front); // steps into the future
            const state = done ? 'done' : can ? 'now' + (why ? ' poor' : '') : ahead > 2 ? 'later far' : 'later';
            const x = left(r), y = TOP + row(r) * DY, linked = hover && (r.id === hover || r.requires.includes(hover) || byId.get(hover)!.requires.includes(r.id));
            return (
              <div key={r.id} className={`node ${state}${locks.length ? ' locked' : ''}${linked ? ' lit' : ''}${focus?.id === r.id ? ' found' : ''}`} style={{ left: x, top: y, width: W, height: H }}
                onPointerEnter={() => setHover(r.id)} onPointerLeave={() => setHover(null)} onFocus={() => setHover(r.id)} onBlur={() => setHover(null)}>
                {/* Not `disabled`: then hovering and focusing it would not work. A click that is not possible says why */}
                <button id={`tech-${r.id}`} className="tech" data-tip={tip(sim, r)} aria-disabled={!can || !!why}
                  aria-label={`${r.name}, ${does.map(e => e.text).join(', ')}, ${done ? 'researched' : can ? why ?? money(r.cost) : `needs ${r.requires.filter(q => !has(q)).map(q => byId.get(q)!.name).join(' and ')} first`}`}
                  onClick={() => { if (!done) act(() => sim.research(r.id), 'research'); }}>
                  <span className="art">{ART[r.id]}</span>
                  <span className="text"><b>{r.name}</b>{does.slice(0, 2).map(e => <small key={e.text} className={e.bad ? 'worse' : ''}>{e.text}</small>)}</span>
                  <span className="price">{done ? '✓' : price(r.cost)}</span>
                </button>
                {locks.map(q => <button key={q.id} className="lock" style={{ '--c': tractOf(q).color } as CSSProperties} data-tip={`First research ${q.name} in ${tractOf(q).name}. Click to go there`} onClick={() => goTo(q.id)}><Lock />Needs {q.name}</button>)}
                {opens.length > 0 && <span className="opens" style={{ '--c': tractOf(opens[0]).color } as CSSProperties}>Unlocks {opens[0].name}{opens.length > 1 && ` +${opens.length - 1}`}</span>}
              </div>
            );
          })}
        </div>
      </div>
      {more(-1)}{more(1)}
    </section>
  );
}

/** Lines between the tracts, only for the technology under the pointer. One that is out of sight is pointed at from the edge. */
function CrossLinks({ hover }: { hover: string | null }) {
  const { sim } = useGame();
  const el = useRef<SVGSVGElement>(null);
  const [lines, setLines] = useState<{ d: string; color: string; id: string }[]>([]);
  useLayoutEffect(() => {
    const r = hover && byId.get(hover), box = el.current!.getBoundingClientRect();
    if (!r) return setLines([]);
    const links = [...across(r).map(q => [q, r]), ...RESEARCH.filter(q => across(q).includes(r)).map(q => [r, q])];
    setLines(links.filter(([, to]) => !sim.researched.has(to.id)).map(([from, to]) => {
      const spot = (t: Research) => { const e = document.getElementById(`tech-${t.id}`)!, b = e.getBoundingClientRect(), v = e.closest('.trail')!.getBoundingClientRect(); return { x: Math.max(v.left + 8, Math.min(v.right - 8, b.left + b.width / 2)) - box.left, top: b.top - box.top, bottom: b.bottom - box.top }; };
      const a = spot(from), b = spot(to), down = a.top < b.top, y1 = down ? a.bottom : a.top, y2 = down ? b.top : b.bottom, m = (y1 + y2) / 2;
      return { id: from.id + to.id, color: tractOf(from).color, d: `M${a.x},${y1}C${a.x},${m} ${b.x},${m} ${b.x},${y2}` };
    }));
  }, [hover]);
  return <svg className="tract-links" ref={el} aria-hidden>{lines.map(l => <path key={l.id} d={l.d} style={{ stroke: l.color }} />)}</svg>;
}

export function TechTree() {
  const { sim } = useGame();
  const [hover, setHover] = useState<string | null>(null);
  const [focus, setFocus] = useState<{ id: string } | null>(null); // an object, so that going to the same one again works
  const f = sim.forecast(90), parts = ([['the market', f.market], ['research', f.research], ['faster planes', f.planes], ['new airports', f.airports]] as const).filter(([, v]) => v > 0.005).sort((a, b) => b[1] - a[1]);
  return (
    <>
      <p className="tech-head" data-tip="At the airports that are open now. The market grows by itself, whatever you research. Research and faster planes build up slowly on top of it">
        In 90 days, demand will {Math.abs(f.total) < 0.005 ? <b>stay the same</b> : <b>{f.total < 0 ? 'shrink' : 'grow'} {word(f.total)}</b>}
        {parts.length > 0 && <span className="dim"> · mostly from {parts.slice(0, 2).map(([name]) => name).join(' and ')}</span>}
      </p>
      <div className={'tracts' + (hover ? ' focus' : '')}>
        {TRACTS.map(t => <Tract key={t.id} tract={t} focus={focus && tractOf(byId.get(focus.id)!) === t ? focus : null} hover={hover} setHover={setHover} goTo={id => { setHover(null); setFocus({ id }); }} />)}
        <CrossLinks hover={hover} />
      </div>
    </>
  );
}
