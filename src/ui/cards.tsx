import { useEffect, useRef, useState, type ReactNode } from 'react';
import { B, RESEARCH, type UpgradeId } from '../sim/balance';
import { crewCost, distance, goal, hasGate, holdShare, turnaround } from '../sim/rules';
import { Sim } from '../sim/sim';
import type { Plane, Route } from '../sim/state';
import { money, num } from '../sim/types';
import { airportGatesBar, airportPaxBar, Bar, destinationBars, levelTone, Num, planeBars, routeBars, SpecBar, type Spec } from './Bar';
import type { Selection } from '../globe/Globe';
import type { SoundName } from './sound';
import { airportModel } from '../globe/world/models';
import { AirportScene, RouteScene, type NearbyPlane } from './Scenes';
import { useGame } from './ctx';
import { airportsDelta } from './dialogs';
import { BuildDirect, perDay } from './stats';
import { journeys } from '../sim/stats';
import { AirportIcon, PlaneIcon, RouteIcon } from './icons';
import { range } from './metrics';

/** Right column: the selected item (with its actions) on top; below a connection its two airports, each in a frame (stats only; clicking one selects it). */
export function DetailPanel() {
  const { sim, sel } = useGame();
  if (!sel) return null;
  let hero: ReactNode, main: ReactNode, related: ReactNode[] = [];
  if (sel.kind === 'airport') {
    hero = <AirportHero key={`hero${sel.i}`} i={sel.i} />;
    main = <AirportItem key={sel.i} i={sel.i} />;
  } else if (sel.kind === 'route') {
    const r = sim.routes.find(x => x.id === sel.id);
    if (!r) return null;
    hero = <RouteHero key={r.id} r={r} />;
    main = <RouteItem id={r.id} />;
    related = [r.a, r.b].map(i => <AirportItem key={i} i={i} route={r.id} />);
  } else if (sel.kind === 'journey') main = <JourneyItem path={sel.path} />;
  else main = <CountryItem cc={sel.cc} />;
  return (
    <div className="panel right detail">
      <div className="glass">{hero}{main}</div>
      {related.map((x, k) => <div key={k} className="glass">{x}</div>)}
    </div>
  );
}

/** One item in the detail panel: the title card (icon, name, bars) is the same for main and related items. The main
 *  item carries the actions and details; a related item is a link that selects it. */
function Item({ main, to, icon, title, bars, children }: { main?: boolean; to: Selection; icon?: ReactNode; title: ReactNode; bars?: Spec[]; children?: ReactNode }) {
  const { select } = useGame();
  return (
    <section className={'item ' + (main ? 'main' : 'related')} onClick={main ? undefined : () => select(to)} data-tip={main ? undefined : 'Select'}>
      <div className="card-head">
        <h2>{icon}{title}</h2>
        {main ? <Close /> : <span className="icon">›</span>}
      </div>
      {bars && <div className="card-bars">{bars.map(b => <SpecBar key={b.id} s={b} />)}</div>}
      {children}
    </section>
  );
}

/** A country's price: the next one is free when every airport of the owned ones is open. */
const price = (v: number) => v ? money(v) : 'free';

function Close() {
  const { select } = useGame();
  return <button className="icon close" data-tip="Close (Esc)" aria-label="Close" onClick={() => select(null, false)}>✕</button>;
}

type Buy = (name: string, fn: () => unknown, sound: SoundName) => void;

/** Button in the banner that opens the list of upgrades, left of the panel. Buying one closes it. `children` draws the list, with the button `pressed` held down. */
function Upgrades({ children }: { children: (buy: Buy, pressed?: string) => ReactNode }) {
  const { act } = useGame();
  const [open, show] = useState(false);
  const [bought, setBought] = useState<ReactNode>(null); // the list as it was when buying: the button may be gone or show the next level already
  const timer = useRef(0);
  const setOpen = (v: boolean) => { clearTimeout(timer.current); timer.current = 0; setBought(null); show(v); };
  const buy: Buy = (name, fn, sound) => {
    if (timer.current) return; // one purchase each time it is opened
    const list = children(buy, name);
    if (!act(fn, sound)) return;
    setBought(list);
    timer.current = window.setTimeout(() => setOpen(false), 500); // outlasts the sound and a double click
  };
  return <>
    <button className={'btn primary' + (open ? ' on' : '')} aria-expanded={open} onClick={() => setOpen(!open)}>Upgrades</button>
    {open && <div className={'upgrades pane' + (bought ? ' bought' : '')}>
      <div className="panel-head"><h3>Upgrades</h3><button className="icon" data-tip="Close" aria-label="Close" onClick={() => setOpen(false)}>✕</button></div>
      {bought ?? children(buy)}
    </div>}
  </>;
}

const NEARBY_KM = 200; // planes come into view this far from the airport

/** Banner of an airport: its model with the planes that are there or close by. */
function AirportHero({ i }: { i: number }) {
  const { sim, planeAt } = useGame();
  const nearby = () => {
    const routes = new Map(sim.routes.filter(r => r.a === i || r.b === i).map(r => [r.id, r])), since = (id: number) => sim.state.planeOps.get(id)!.since!;
    return sim.planes.flatMap((p): NearbyPlane[] => {
      const r = routes.get(p.route), o = r && sim.state.planeOps.get(p.id), spot = o && planeAt(o, r.dist);
      if (!spot) return [];
      const view = Math.min(0.9, Math.max(NEARBY_KM / r.dist, holdShare(r.dist) * 1.5)), far = Math.abs(spot.at - (r.a === i ? 0 : 1)) / view, arriving = goal(o) === i;
      if (far > 1) return [];
      const east = ((sim.airports[r.a === i ? r.b : r.a].lon - sim.airports[i].lon + 540) % 360) >= 180;
      const loop = arriving ? spot.loop : undefined, fix = holdShare(r.dist) / view;
      return [{ id: p.id, type: p.type, side: east ? 1 : -1, arriving, far, fix, loop, gate: spot.gate, hold: loop !== undefined || (arriving && !o.cleared && far > fix && !hasGate(sim.world, sim.state, i, o)) }];
    }).sort((x, y) => (x.loop === undefined ? Infinity : since(x.id)) - (y.loop === undefined ? Infinity : since(y.id)) || 0); // the first in line keeps the lowest place
  };
  const gates = sim.gates(i).total, gateCost = sim.gateCost(i), lvl = sim.capLevel.get(i) ?? 1, ext = sim.runwayExtension(i);
  const upgrades = [
    { name: 'Extra gate', lock: sim.airportLock(i, 'gates'), from: gates, to: gates + 1, cost: gateCost, buy: () => sim.addGate(i),
      desc: 'Planes that can be here at the same time, at most one per connection. The others hold in front of the airport.' },
    { name: 'Longer queues', lock: sim.airportLock(i, 'queue'), from: sim.queueSoft(i), to: sim.queueSoftNext(i), cost: B.capUpgrade[lvl - 1] ?? null, buy: () => sim.upgradeAirport(i),
      desc: 'People that can wait for each connection before the queue overflows.' },
    { name: 'Extend runway', lock: sim.airportLock(i, 'runway'), from: sim.runway(i), to: ext?.type.runway ?? 0, cost: ext?.cost ?? null, buy: () => sim.extendRunway(i),
      desc: ext ? `In metres. Long enough for the ${(sim.unlockedTypes().find(t => t.runway === ext.type.runway) ?? ext.type).name}${sim.unlockedTypes().some(t => t.runway === ext.type.runway) ? '' : ' (not researched yet)'}. A connection needs it at both airports.` : '' },
  ].flatMap(u => (u.cost === null ? [] : [{ ...u, cost: u.cost }]));
  return (
    <div className="hero">
      <AirportScene step={airportModel(gates, i, sim.buildPhase(i))} gates={gates} nearby={nearby} />
      {sim.unlocked.has(i) && <Upgrades>{(buy, pressed) => <>
        {upgrades.map(u => (
          <button key={u.name} className={'btn' + (pressed === u.name ? ' on' : '')} disabled={!!u.lock || sim.cash < u.cost} data-tip={!u.lock && sim.cash < u.cost ? 'Not enough cash' : undefined} onClick={() => buy(u.name, u.buy, 'upgrade')}>
            <b>{u.name} <span className="dim">{num(u.from)} → {num(u.to)}</span></b><b className={u.lock ? 'warn' : undefined}>{u.lock ? `Research ${u.lock} first` : money(u.cost)}</b><small>{u.desc}</small>
          </button>
        ))}
        {!upgrades.length && <div className="empty">Fully upgraded</div>}
      </>}</Upgrades>}
    </div>
  );
}

/** `route`: shown below this connection, with its queue. */
function AirportItem({ i, route }: { i: number; route?: number }) {
  const main = route === undefined;
  const { sim, select } = useGame();
  const a = sim.airports[i];
  const unlocked = sim.unlocked.has(i);
  const opens = sim.upcoming.find(u => u.i === i)?.day;
  const out = unlocked ? sim.outgoing(i) : [];
  const stranded = sim.stranded(i), soft = sim.queueSoft(i);
  const queueMax = (o: { route: number; queue: number }) => range(`c${o.route}.${i}.queue`)?.max ?? o.queue; // the peak mark on the bar
  const row = (o: number, bars: ReactNode, to: Selection = { kind: 'airport', i: o }) => (
    <div key={o} className="drow" onClick={() => select(to)}>
      <span className="row-label">{sim.airports[o].iata} <span className="dim">{sim.airports[o].shortName}</span></span>{bars}
    </div>
  );
  return (
    <Item main={main} to={{ kind: 'airport', i }} icon={<AirportIcon />} title={<>{a.iata} <span className="dim">{a.shortName}</span></>}
      bars={!unlocked ? undefined : main ? [airportPaxBar(sim, i), airportGatesBar(sim, i)]
        : [...out.filter(o => o.route === route).flatMap(o => destinationBars(sim, { ...o, from: i })), airportGatesBar(sim, i)]}>
      {stranded.n > 0 && (main ? <>
        <h4>Waiting for a connection <span className="dim"><Num v={stranded.n} /> people, room for {num(soft)}</span></h4>
        <div className="demand">{stranded.to.slice(0, 8).map(x => row(x.dest, <b className={levelTone(stranded.level)}><Num v={x.n} /></b>))}</div>
      </> : <small className="dim"><Num v={stranded.n} /> people wait here for a connection that does not exist yet</small>)}
      {main && !unlocked && opens !== undefined && (
        <p>Opens on <b>{sim.dateText(opens)}</b>. Connect it now by dragging between it and another airport; the planes start flying when it opens.</p>
      )}
      {main && unlocked && (
        <>
          <h4>Connections <span className="dim">queue with room for {num(soft)}</span></h4>
          <div className="demand">
            {out.length ? [...out].sort((x, y) => queueMax(y) - queueMax(x)).map(o => {
              const q = o.queue, planes = sim.landed(o.route, i), { landing, holding, short } = sim.gates(i, o.route); // the live queue, so it moves together with the people on the plane
              return row(o.to, <>
                {holding > 0 && <b className={short ? 'bad' : 'warn'} data-tip={`Flying rounds in front of the airport: ${short ? 'no gate left for this connection' : 'waiting for another plane of this connection to leave, or about to land'}`}>{holding} holding</b>}
                <span className="gate queue"><Bar v={q} of={soft} fmt={num} label="Queue" k={`c${o.route}.${i}.queue`} tone={levelTone(o.level)} title={`${num(q)} waiting, room for ${soft}${o.level === 'drain' ? '. Overflowing for too long: costs reputation' : o.level === 'over' ? '. Overflowing: costs reputation if it lasts' : ''}`} /></span>
                <span className={'gate' + (planes.length ? '' : ' none')}>
                  <PlaneIcon />
                  {planes.slice(0, 2).map(p => <Bar key={p.id} v={p.load} of={p.seats} fmt={v => `${num(v)}/${p.seats}`} label={p.mode === 'deboard' ? 'Deboarding' : 'Boarding'} title="People on board now / seats" />)}
                  {planes.length > 2 && <span className="dim">+{planes.length - 2}</span>}
                  {!planes.length && (landing ? 'On final...' : 'No plane here')}
                </span>
              </>, { kind: 'route', id: o.route });
            }) : <span className="dim">None yet.</span>}
          </div>
        </>
      )}
    </Item>
  );
}

function RouteItem({ id }: { id: number }) {
  const { sim } = useGame();
  const r = sim.routes.find(x => x.id === id);
  if (!r) return null;
  const A = sim.airports[r.a], Bp = sim.airports[r.b];
  const planes = sim.planes.filter(p => p.route === id);
  const waits = [r.a, r.b].filter(i => !sim.unlocked.has(i)), loss = sim.previewClose(id);
  return (
    <Item main to={{ kind: 'route', id }} icon={<RouteIcon />} title={<>{A.iata} <span className="dim">–</span> {Bp.iata}</>} bars={routeBars(sim, id)}>
      {waits.length > 0 && <p className="dim">Starts operating when {waits.map(i => sim.airports[i].iata).join(' and ')} opens. Until then it costs nothing.</p>}
      <h4>Planes <span className="dim">{planes.length}{planes.length === 1 && ' · selling the last one closes the connection'}</span></h4>
      {planes.map(p => <PlaneRow key={p.id} p={p} last={planes.length === 1} loss={loss} />)}
    </Item>
  );
}

/** Upgrade that adds a plane to the connection: the newest type that can fly here, or another one from the dropdown. */
function BuyRow({ id, buy, pressed }: { id: number; buy: Buy; pressed: boolean }) {
  const { sim } = useGame();
  const [pick, setPick] = useState('');
  const r = sim.routes.find(x => x.id === id)!;
  const runway = sim.runway(r.a, r.b);
  const types = sim.unlockedTypes(), offers = types.map(t => ({ t, o: sim.offer(t, r.dist, runway) })).reverse();
  const { t, o } = offers.find(x => x.t.id === pick) ?? offers.find(x => typeof x.o !== 'string') ?? offers[0];
  const why = pressed ? null : sim.canBuyFor(t.id, id), included = typeof o === 'string' ? [] : o.upgrades;
  const upgrades = RESEARCH.filter(u => u.upgrade && sim.researched.has(u.id));
  return (
    <div className="plane">
      <h4>Add plane to this connection</h4>
      <div className="row-main">
        <span className="row-label"><PlaneIcon />
          <select className="btn small" aria-label="Plane to buy" value={t.id} onChange={e => setPick(e.target.value)}>
            {offers.map(x => <option key={x.t.id} value={x.t.id} disabled={typeof x.o === 'string'}>{x.t.name}{typeof x.o === 'string' ? ` · ${x.o}` : ''}</option>)}
          </select>
        </span>
        <button className={'btn small primary' + (pressed ? ' on' : '')} disabled={!!why} data-tip={why ?? `Adds this plane to the connection. ${t.landingFee ? `Landing fee ${money(t.landingFee)} per flight, ` : ''}${crewCost(t, r.dist) ? `Relief crew ${money(crewCost(t, r.dist))} per flight: ${(r.dist / t.speed).toFixed(0)} h in the air is long for this plane, ` : ''}${turnaround(sim.state, t.seats).toFixed(1)} h at the gate per stop`} onClick={() => buy('plane', () => sim.buyPlane(t.id, id), 'buy')}>Buy · {money(typeof o === 'string' ? sim.price(t) : o.price)}</button>
      </div>
      <div className="card-bars">
        <Bar label="Seats" v={t.seats} of={Math.max(...types.map(x => x.seats))} fmt={num} title="Relative to your other plane types" />
        <Bar label="Speed" v={t.speed} of={Math.max(...types.map(x => x.speed))} fmt={v => `${num(v)} km/h`} title="Relative to your other plane types" />
      </div>
      {upgrades.length > 0 && (
        <div className="chips">{upgrades.map(u => included.includes(u.upgrade!)
          ? <span key={u.id} className="chip on" data-tip="Included: needed for this distance">{u.name}</span>
          : <button key={u.id} className="chip" disabled data-tip="Available once bought">+ {u.name} {money(sim.upgradeCost({ type: t.id }))}</button>)}</div>
      )}
    </div>
  );
}

/** Calls `draw` every frame, without rendering React. */
function useFrame(draw: () => void) {
  const latest = useRef(draw);
  useEffect(() => { latest.current = draw; });
  useEffect(() => {
    let raf = 0;
    const loop = () => { raf = requestAnimationFrame(loop); latest.current(); };
    loop();
    return () => cancelAnimationFrame(raf);
  }, []);
}

/** Banner of a connection: its airports (a left, b right) and every plane at its live place. */
function RouteHero({ r }: { r: Route }) {
  const { sim, planeAt } = useGame();
  const [a, b] = [r.a, r.b].map(i => airportModel(sim.gates(i).total, i, sim.buildPhase(i)));
  const spots = () => sim.planes.flatMap(p => {
    const o = p.route === r.id ? sim.state.planeOps.get(p.id) : undefined, spot = o && planeAt(o, r.dist);
    return spot ? [{ id: p.id, type: p.type, dir: o.dir, ...spot }] : [];
  });
  return (
    <div className="hero">
      <RouteScene steps={[a, b]} spots={spots} />
      <Upgrades>{(buy, pressed) => <BuyRow id={r.id} buy={buy} pressed={!!pressed} />}</Upgrades>
    </div>
  );
}

/** The connection as a line with the plane at its live place, nose in the direction of travel, or an airport icon while at a gate. Moves every frame without rendering React. */
function PlaneTrack({ p }: { p: Plane }) {
  const { sim, planeAt } = useGame();
  const r = sim.routes.find(x => x.id === p.route)!, op = sim.state.planeOps.get(p.id);
  const mark = useRef<HTMLElement>(null);
  useFrame(() => {
    const o = sim.state.planeOps.get(p.id), at = o && planeAt(o, r.dist)?.at;
    if (!o || at === undefined || !mark.current) return;
    mark.current.style.left = `${at * 100}%`;
    const ground = at === 0 || at === 1; // as in Scenes.tsx
    mark.current.toggleAttribute('data-ground', ground);
    mark.current.style.transform = `translate(-50%, -50%) rotate(${ground ? 0 : o.dir ? -90 : 90}deg)`;
  });
  const a = sim.airports[r.a].iata, b = sim.airports[r.b].iata, [from, to] = op?.dir ? [b, a] : [a, b];
  const status = !op ? 'Not operating yet' : op.mode === 'fly' ? `Flying from ${from} to ${to}` : op.mode === 'hold' ? `Holding before ${to} until a gate is free`
    : `${op.mode === 'board' ? 'Boarding' : 'Deboarding'} at ${from}`;
  return (
    <div className="track" data-tip={status}>
      <small>{a}</small>
      <span className="line">{op && <i ref={mark} className={op.mode === 'hold' ? 'hold' : ''}><PlaneIcon /><AirportIcon /></i>}</span>
      <small>{b}</small>
    </div>
  );
}

/** Swaps the plane for the next type up or down; disabled with the reasons when none can fly here. */
function SwapButton({ p, down = false }: { p: Plane; down?: boolean }) {
  const { sim, act } = useGame();
  const o = sim.replacement(p, down), name = down ? 'Downgrade' : 'Upgrade', sign = down ? '↓' : '↑';
  if (!o) {
    const blocks = sim.replacementBlocks(p, down);
    return blocks.length > 0 && <button className="btn small sym" aria-label={name} disabled data-tip={`No ${name.toLowerCase()} possible. ${blocks.join('. ')}`}>{sign}</button>;
  }
  const s = sim.planeStats({ type: o.type.id, upgrades: o.upgrades }), poor = o.price > 0 && sim.cash < o.price;
  return (
    <button className="btn small sym" aria-label={name} disabled={poor}
      data-tip={`${poor ? 'Not enough cash. ' : ''}${name} for ${o.price < 0 ? '+' : ''}${money(Math.abs(o.price))}: replaces it with a ${o.type.name} (${s.seats} seats, ${num(s.speed)} km/h) on the spot, passengers included${down ? ' as far as they fit' : ''}. The price is the new plane${p.upgrades.length ? ' with the same upgrades' : ''} minus the sale of this one${o.price < 0 ? ', so you get money back' : ''}`}
      onClick={() => act(() => sim.replacePlane(p.id, down), down ? 'sell' : 'upgrade')}>{sign}</button>
  );
}

/** One plane of the selected connection. */
function PlaneRow({ p, last, loss }: { p: Plane; last: boolean; loss: number }) {
  const { sim, act, select } = useGame();
  const upgrades = RESEARCH.filter(u => u.upgrade && sim.researched.has(u.id));
  return (
    <div className="plane">
      <div className="row-main">
        <span className="row-label"><PlaneIcon />{Sim.type(p.type).name} <span className="dim">#{p.id}</span></span>
        <SwapButton p={p} />
        <SwapButton p={p} down />
        <button className="btn small danger sym" aria-label="Sell" data-tip={`Sell for +${money(sim.sellValue(p))} (${B.sellFactor * 100}% of its price)${last ? `. Last plane: selling it closes the connection${loss < 0 ? ` (${airportsDelta(loss)} connected airports)` : ''}` : ''}`}
          onClick={() => { act(() => sim.sellPlane(p.id), 'sell'); if (last) select(null, false); }}>$</button>
      </div>
      <PlaneTrack p={p} />
      <div className="card-bars">{planeBars(sim, p).map(b => <SpecBar key={b.id} s={b} />)}</div>
      {upgrades.length > 0 && (
        <div className="chips">{upgrades.map(u => p.upgrades.includes(u.upgrade!)
          ? <span key={u.id} className="chip on">{u.name}</span>
          : <button key={u.id} className="chip" onClick={() => act(() => sim.applyUpgrade(p.id, u.upgrade as UpgradeId), 'upgrade')}>+ {u.name} {money(sim.upgradeCost(p))}</button>)}</div>
      )}
    </div>
  );
}

/** A journey picked in the statistics: its connections, and the direct one when there is none yet. */
function JourneyItem({ path }: { path: number[] }) {
  const { sim, select, setDialog } = useGame();
  const iata = (i: number) => sim.airports[i].iata, a = path[0], b = path[path.length - 1];
  const all = journeys(sim).find(j => (j.a === a && j.b === b) || (j.a === b && j.b === a));
  const routes = sim.routesOn(path), km = (x: number, y: number) => distance(sim.world, x, y);
  const flown = path.slice(1).reduce((t, x, k) => t + km(path[k], x), 0), stops = path.length - 2;
  return (
    <Item main to={{ kind: 'journey', path }} icon={<RouteIcon />} title={<>{iata(a)} <span className="dim">–</span> {iata(b)}</>}>
      <div className="kvs">
        <div className="kv"><small>Travellers, all paths</small><b>{perDay(all?.rate ?? 0)}/d</b></div>
        <div className="kv"><small>Layovers on this path</small><b>{stops}</b></div>
        <div className="kv"><small>Flown</small><b>{num(flown)} km</b></div>
        <div className="kv"><small>Direct distance</small><b>{num(km(a, b))} km</b></div>
      </div>
      <h4>Connections used</h4>
      <div className="demand">
        {routes.map((r, k) => (
          <div key={k} className="drow" onClick={() => r && select({ kind: 'route', id: r.id })}>
            <span className="row-label">{iata(path[k])} <span className="dim">–</span> {iata(path[k + 1])}</span>
            {r ? <SpecBar s={routeBars(sim, r.id).find(s => s.id === 'thr')!} label={false} /> : <span className="dim">closed</span>}
          </div>
        ))}
      </div>
      <div className="actions">
        {stops > 0 && <BuildDirect a={a} b={b} />}
        <button className="btn small" onClick={() => setDialog({ kind: 'stats' })}>Statistics</button>
      </div>
    </Item>
  );
}

function CountryItem({ cc }: { cc: string }) {
  const { sim, act, select } = useGame();
  const c = sim.countries.get(cc);
  const list = sim.airportsByCountry.get(cc) ?? [], shown = list.filter(a => sim.connectable(a.i)); // the others stay a surprise
  const st = sim.countryStatus(cc);
  return (
    <Item main to={{ kind: 'country', cc }} title={c?.name ?? cc}>
      <small className="dim">{num((c?.pop ?? 0) * 1e6)} people · {list.length} airport{list.length === 1 ? '' : 's'} · {st === 'owned' ? 'unlocked' : st === 'available' ? 'in reach' : 'out of reach'}</small>
      <div className="actions">
        {st === 'available' && list.length > 0 && <button className="btn primary" onClick={() => act(() => sim.unlockCountry(cc), 'unlock')}>Unlock country · {price(sim.countryPrice(cc))}</button>}
        {st === 'locked' && <span className="dim">Research aircraft with more range to reach this country.</span>}
        {!list.length && <span className="dim">No airports in this prototype’s data.</span>}
      </div>
      {shown.length > 0 && (
        <div className="demand">
          {shown.map(a => (
            <div key={a.i} className="drow" onClick={() => select({ kind: 'airport', i: a.i })}>
              <span>{a.iata} <span className="dim">{a.shortName}</span></span>
              <span className="dim">{a.large ? 'Large' : 'Medium'}</span>
              <span className="dim">{a.pop.toFixed(1)}M</span>
              <span>{sim.unlocked.has(a.i) ? <span className="good">open</span>
                : <span className="dim">opens {sim.dateText(sim.upcoming.find(u => u.i === a.i)!.day)}</span>}</span>
            </div>
          ))}
        </div>
      )}
    </Item>
  );
}
