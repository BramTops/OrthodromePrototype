import { useState, type ReactNode } from 'react';
import { legendGradient, LEGEND, type ColorMode } from '../globe/colors';
import { journeyRep } from '../sim/rules';
import { money, num } from '../sim/types';
import type { Sim } from '../sim/sim';
import type { Route } from '../sim/state';
import { airportBars, Bar, BARS, destinationBars, Num, routeBars, SpecBar, type QueueRow, type Spec } from './Bar';
import { useGame, useShown } from './ctx';
import { Graph, SERIES } from './Graph';
import { FX, fxOn, isQuality, setFx, setQuality, type FxId } from '../globe/world/fx';
import { range } from './metrics';
import { SortTable, type Col } from './dialogs';
import { setSoundOn, soundOn } from './sound';
import { AirportIcon, DestinationIcon, ExpandIcon, LayersIcon, ResearchIcon, RouteIcon, StatsIcon } from './icons';

export const SPEEDS = [0, 1, 2, 5, 10, 30, 60]; // keys: Space pauses, 1-6 pick the non-zero speeds

export type ListId = 'routes' | 'airports' | 'destinations';
export const isList = (id: string) => id in KIND;
export type MapView = 'world' | 'satellite';
export type AaMode = 'off' | 'msaa' | 'smaa';

/** Name of the era, for the feeling only: nothing depends on it. */
const era = (sim: Sim) => [['gps', 'Satellite age'], ['titan', 'Wide-body age'], ['jet', 'Jet age']].find(([id]) => sim.researched.has(id) && sim.researched.has('jet'))?.[1] ?? 'Propeller era';

/** Bar along the bottom: lists (they pop out above the bar), management (dialogs), company figures, time. `slow`: no faster than 1x. */
export function BottomBar(p: { speed: number; slow: boolean; setSpeed(s: number): void; list: ListId | null; setList(l: ListId | null): void }) {
  const { sim, dialog, setDialog } = useGame();
  const list = dialog ? null : p.list; // a dialog hides the list, closing it brings the list back
  const lists = {
    routes: { icon: <RouteIcon />, title: 'Connections', count: sim.routes.length },
    airports: { icon: <AirportIcon />, title: 'Airports', count: sim.unlocked.size },
    destinations: { icon: <DestinationIcon />, title: 'Destinations', count: outgoingQueues(sim).length },
  };
  const manage = [
    { kind: 'expand', icon: <ExpandIcon />, title: 'Expand' },
    { kind: 'research', icon: <ResearchIcon />, title: 'Research' },
    { kind: 'stats', icon: <StatsIcon />, title: 'Statistics' },
  ] as const;
  const profit = sim.profitPerDay;
  const rep = journeyRep(sim.state);
  const [graphs, setGraphs] = useShown<number[]>(sim, 'graphs', [], g => g.every(i => SERIES[i])); // indices in SERIES
  const [days, setDays] = useShown(sim, 'graph.days', 30);
  const shown = dialog ? [] : graphs; // like the list
  const graph = (id: number) => ({
    color: SERIES[id].color, on: shown.includes(id),
    toggle: () => { setDialog(null); setGraphs(shown.includes(id) ? graphs.filter(g => g !== id) : [...new Set([...graphs, id])].sort()); },
  });
  return (
    <div className="bottombar">
      {list && <ListPopout key={list} id={list} {...lists[list]} onClose={() => p.setList(null)} />}
      {shown.length > 0 && <Graph shown={shown} days={days} setDays={setDays} onClose={() => setGraphs([])} />}
      <div className="strip">
        <nav className="tools" aria-label="Lists">
          {(Object.keys(lists) as ListId[]).map(id => (
            <button key={id} data-tip={lists[id].title} aria-label={`${lists[id].title} ${lists[id].count}`} className={`tool ${id}` + (list === id ? ' on' : '')} aria-expanded={list === id} onClick={() => { setDialog(null); p.setList(list === id ? null : id); }}>
              {lists[id].icon}<span className="name">{lists[id].title}</span><span className="dim">{lists[id].count}</span>
            </button>
          ))}
        </nav>
        <nav className="tools" aria-label="Management">
          {manage.map(m => (
            <button key={m.kind} data-tip={m.title} aria-label={m.title} className={`tool ${m.kind}` + (dialog?.kind === m.kind ? ' on' : '')} aria-expanded={dialog?.kind === m.kind} onClick={() => setDialog(dialog?.kind === m.kind ? null : { kind: m.kind })}>
              {m.icon}<span className="name">{m.title}</span>
            </button>
          ))}
        </nav>
        <span className="gap" />
        <Stat graph={graph(0)} label="Travellers" value={<Num v={sim.state.delivered.rate} fmt={v => `${num(v)}/d`} />} title={`Travellers reaching their destination per day (average of the last 5 days) · ${num(sim.state.delivered.total)} so far`} />
        <Stat graph={graph(1)} label="Reputation">
          <Bar v={sim.reputation} of={100} fmt={v => v.toFixed(0)} k="reputation" tone={sim.reputation < 25 ? 'bad' : sim.reputation < 45 ? 'warn' : 'ok'}
            title={`Rises with every journey that has few enough layovers for its distance, falls with those that have too many, and while a queue is over its limit for more than ${+sim.graceDays.toFixed(1)} days. At 0 the game is over.\nNow ${sim.state.repRate > 0 ? '+' : ''}${sim.state.repRate.toFixed(1)} a day: good journeys +${rep.gain.toFixed(1)}, too many layovers −${rep.loss.toFixed(1)}`} /></Stat>
        <Stat graph={graph(2)} label="Profit" value={<Num v={profit} fmt={v => `${money(v)}/d`} />} tone={profit < 0 ? 'bad' : 'good'} title="Profit per day (income averaged over the last 5 days)" />
        <Stat graph={graph(3)} label="Cash" value={<Num v={sim.cash} fmt={money} />} tone={sim.cash < 0 ? 'bad' : ''} />
        <Stat title={`World seed ${sim.seed}`} label={era(sim)} value={sim.date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })} />
        <div className="well speeds" data-tip={`Space: pause, 1-6: speed (1× = 1 game hour per 4 seconds)${p.slow ? '\nNo faster than 1× while an airport is losing you reputation' : ''}`}>
          {SPEEDS.map(s => (
            <button key={s} disabled={(s > 0 && sim.mustExpand) || (s > 1 && p.slow)} className={p.speed === s ? 'on' : ''} aria-label={s === 0 ? 'Pause' : undefined} onClick={() => p.setSpeed(s)}>{s === 0 ? '❚❚' : `${s}×`}</button>
          ))}
        </div>
      </div>
    </div>
  );
}

const bestKey = (sim: Sim) => `orthodrome.best.${sim.seed}`;
/** Highest number of connected airports ever reached on this world seed, on this computer. */
export function personalBest(sim: Sim): number {
  const old = Number(localStorage.getItem(bestKey(sim)) ?? 0);
  if (sim.best > old) localStorage.setItem(bestKey(sim), String(sim.best));
  return Math.max(old, sim.best);
}

/** Top centre: the country the player has to pick. Not a notification: it blocks the game, so it cannot be dismissed. */
export function Notices() {
  const { sim, setDialog } = useGame();
  if (!sim.mustExpand) return null;
  return (
    <div className="notices" role="status">
      <div className="notice must">
        <span><b>Your next country is free!</b> Choose a country to resume the game.</span>
        <button className="btn small primary" onClick={() => setDialog({ kind: 'expand' })}>Choose a country</button>
      </div>
    </div>
  );
}

/** Layers button in the top left corner: opens the route colours, the map style and the sound. The legend stays visible next to it; `children` go below. */
export function MapMenu(p: { mode: ColorMode; setMode(m: ColorMode): void; view: MapView; setView(v: MapView): void; aa: AaMode; setAa(m: AaMode): void; onFx(): void; started: boolean; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [sound, setSound] = useState(soundOn);
  const [, setFxCount] = useState(0);
  const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
  return (
    <div className="mapmenu">
      <button className={'mapmenu-btn' + (open ? ' on' : '')} aria-expanded={open} data-tip="Map options" aria-label="Map options" onClick={() => setOpen(!open)}>
        <LayersIcon />
      </button>
      {p.started && <div className="legend map-legend" data-tip="Route colours"><b>{cap(p.mode)}</b><span>{LEGEND[p.mode].labels[0]}</span><i style={{ background: legendGradient(p.mode) }} /><span>{LEGEND[p.mode].labels[1]}</span></div>}
      {open && (
        <div className="mapmenu-body">
          {p.started && <><small>Route colours</small>
            <div className="seg">{(['saturation', 'profit', 'demand'] as ColorMode[]).map(m => <button key={m} className={p.mode === m ? 'on' : ''} onClick={() => p.setMode(m)}>{cap(m)}</button>)}</div></>}
          <small>Map style</small>
          <div className="seg">{(['world', 'satellite'] as const).map(v => <button key={v} className={p.view === v ? 'on' : ''} onClick={() => p.setView(v)}>{v === 'world' ? '3D world' : 'Satellite'}</button>)}</div>
          {p.view === 'world' && <><small>Quality</small>
            <div className="seg">{([['low', 'Low', 'off'], ['high', 'High', 'msaa']] as const).map(([q, label, aa]) => <button key={q} className={isQuality(q) && p.aa === aa ? 'on' : ''} data-tip={q === 'low' ? 'For slow computers: effects and anti-aliasing off' : 'All effects and MSAA on'} onClick={() => { setQuality(q); setFxCount(n => n + 1); p.setAa(aa); p.onFx(); }}>{label}</button>)}</div>
            <small>Effects</small>
            <div className="seg fx">{(Object.keys(FX) as FxId[]).map(id => <button key={id} className={fxOn(id) ? 'on' : ''} aria-pressed={fxOn(id)} onClick={() => { setFx(id, !fxOn(id)); setFxCount(n => n + 1); p.onFx(); }}>{FX[id]}</button>)}</div></>}
          <small>Anti-aliasing</small>
          <div className="seg">{([['off', 'Off'], ['msaa', 'MSAA'], ['smaa', 'SMAA']] as const).map(([m, label]) => <button key={m} className={p.aa === m ? 'on' : ''} onClick={() => p.setAa(m)}>{label}</button>)}</div>
          <small>Sound</small>
          <div className="seg">{[true, false].map(v => <button key={String(v)} className={sound === v ? 'on' : ''} aria-pressed={sound === v} onClick={() => { setSoundOn(v); setSound(v); }}>{v ? 'On' : 'Off'}</button>)}</div>
        </div>
      )}
      {p.children}
    </div>
  );
}

/** Company figure; with `graph` a button that shows or hides its line in the graph. `children` replace the value. */
function Stat({ label, value, tone = '', title, graph, children }: { label: string; value?: ReactNode; tone?: string; title?: string; graph?: { color: string; on: boolean; toggle(): void }; children?: ReactNode }) {
  const body = <><small>{label}</small>{children ?? <b className={tone}>{value}</b>}</>;
  if (!graph) return <div className="well stat" data-tip={title}>{body}</div>;
  return <button className="well stat" data-tip={title} aria-pressed={graph.on} style={graph.on ? { boxShadow: `inset 0 -3px ${graph.color}, var(--sunk)` } : undefined} onClick={graph.toggle}>{body}</button>;
}

const KIND = { routes: 'route', airports: 'airport', destinations: 'destination' } as const;
const FIRST_BAR: Record<ListId, string> = { routes: 'thr', airports: 'queue', destinations: 'queue' };

/** One list, above its dock. Shows one of its title-card bars, picked with the toggle in the header. */
function ListPopout({ id, icon, title, count, onClose }: { id: ListId; icon: ReactNode; title: string; count: number; onClose(): void }) {
  const [bar, setBar] = useShown(useGame().sim, `bar.${id}`, FIRST_BAR[id], v => BARS[KIND[id]].some(b => b.id === v));
  const Table = { routes: RoutesTable, airports: AirportsTable, destinations: DestinationsTable }[id];
  return (
    <div className="panel left pane">
      <div className="panel-head">
        <h3>{icon}{title} <span className="dim">{count}</span></h3>
        <div className="seg mini" data-tip="Bar shown in the list">
          {BARS[KIND[id]].map(b => <button key={b.id} className={bar === b.id ? 'on' : ''} onClick={() => setBar(b.id)}>{b.label}</button>)}
        </div>
        <button className="icon" data-tip="Close" aria-label="Close" onClick={onClose}>✕</button>
      </div>
      <Table bar={bar} />
    </div>
  );
}

/** The picked title-card bar as a sortable column (sorted by its highest recent value (the right mark), as a share of the bar, so relative and absolute bars sort alike). */
function barCol<T>(bar: string, spec: (r: T) => Spec[]): Col<T> {
  const get = (r: T) => spec(r).find(s => s.id === bar)!;
  const label = Object.values(BARS).flat().find(b => b.id === bar)?.label ?? bar;
  return { key: 'bar', label, num: true, value: r => { const s = get(r); return s.of > 0 ? (range(s.k)?.max ?? s.v) / s.of : 0; }, render: r => <SpecBar s={get(r)} label={false} /> };
}

function RoutesTable({ bar }: { bar: string }) {
  const { sim, sel, select } = useGame();
  const ap = sim.airports;
  return <SortTable<Route> id="routes" rows={sim.routes} initial="bar" rowKey={r => r.id} empty="No connections yet. Drag from one airport to another on the map."
    active={r => sel?.kind === 'route' && sel.id === r.id} onRow={r => select({ kind: 'route', id: r.id })} cols={[
      { key: 'route', label: 'Connection', value: r => `${ap[r.a].iata}-${ap[r.b].iata}`, render: r => (
        <div className="row-label">{ap[r.a].iata} <span className="dim">–</span> {ap[r.b].iata}
          <small>{r.planes.length} plane{r.planes.length > 1 ? 's' : ''} · {num(r.dist)} km</small></div>) },
      barCol(bar, r => routeBars(sim, r.id)),
    ]} />;
}

function AirportsTable({ bar }: { bar: string }) {
  const { sim, sel, select } = useGame();
  const over = sim.overflowing(), opens = (i: number) => sim.upcoming.find(u => u.i === i)?.day;
  return <SortTable<number> id="airports" rows={[...sim.unlocked, ...sim.upcoming.map(u => u.i)]} initial="bar" rowKey={i => i} empty="No airports"
    active={i => sel?.kind === 'airport' && sel.i === i} alert={i => over.get(i)} onRow={i => select({ kind: 'airport', i })} cols={[
      { key: 'ap', label: 'Airport', value: i => sim.airports[i].iata, render: i => <div className="row-label" data-tip={sim.airports[i].name}>{sim.airports[i].iata} <span className="dim">{sim.airports[i].shortName}</span>{opens(i) !== undefined && <small>opens {sim.dateText(opens(i)!)}</small>}</div> },
      barCol(bar, i => airportBars(sim, i, over.get(i))),
    ]} />;
}

/** Every queue of every open airport: one per operating connection, and the people without a connection if there are any. */
const outgoingQueues = (sim: Sim): QueueRow[] => [...sim.unlocked].flatMap(from => {
  const { n, level } = sim.stranded(from);
  return [...sim.outgoing(from).filter(o => sim.unlocked.has(o.to)).map(o => ({ ...o, from })), ...(n ? [{ from, queue: n, level }] : [])];
});

/** One row per queue, so a single full one stands out (the airport list shows all queues of an airport together). */
function DestinationsTable({ bar }: { bar: string }) {
  const { sim, sel, select } = useGame();
  const ap = sim.airports, to = (r: QueueRow) => (r.to === undefined ? undefined : ap[r.to]);
  return <SortTable<QueueRow> id="destinations" rows={outgoingQueues(sim)} initial="bar" rowKey={r => `${r.route}.${r.from}`} empty="No connections yet. Drag from one airport to another on the map."
    active={r => (r.route === undefined ? sel?.kind === 'airport' && sel.i === r.from : sel?.kind === 'route' && sel.id === r.route)} alert={r => r.level}
    onRow={r => select(r.route === undefined ? { kind: 'airport', i: r.from } : { kind: 'route', id: r.route })} cols={[
      { key: 'dest', label: 'From → to', value: r => `${ap[r.from].iata}-${to(r)?.iata ?? ''}`, render: r => (
        <div className="row-label" data-tip={`${ap[r.from].name} → ${to(r)?.name ?? 'no connection to where these people want to go'}`}>{ap[r.from].iata} <span className="dim">→</span> {to(r)?.iata} <span className="dim">{to(r)?.shortName ?? 'no connection'}</span></div>) },
      barCol(bar, r => destinationBars(sim, r)),
    ]} />;
}
