import { useState, type ReactNode } from 'react';
import { B, RESEARCH, type UpgradeId } from '../sim/balance';
import { Sim } from '../sim/sim';
import type { Plane } from '../sim/state';
import { money, num } from '../sim/types';
import { airportBars, airportGatesBar, airportPaxBar, Bar, FLOOR, levelTone, planeBars, routeBars, scale, SpecBar, type Spec } from './Bar';
import type { Selection } from '../globe/Globe';
import { airportModel } from '../globe/world/models';
import { AirportPreview } from './AirportPreview';
import { useGame } from './ctx';
import { airportsDelta } from './dialogs';
import { AirportIcon, PlaneIcon, RouteIcon } from './icons';
import { cur } from './metrics';

/** Right column: the selected item (with its actions) on top; below a connection its two airports (stats only; clicking one selects it). */
export function DetailPanel() {
  const { sim, sel } = useGame();
  if (!sel) return null;
  let main: ReactNode, related: ReactNode[] = [];
  if (sel.kind === 'airport') {
    main = <AirportItem i={sel.i} main />;
  } else if (sel.kind === 'route') {
    const r = sim.routes.find(x => x.id === sel.id);
    if (!r) return null;
    main = <RouteItem id={r.id} />;
    related = [<AirportItem key="a" i={r.a} />, <AirportItem key="b" i={r.b} />];
  } else main = <CountryItem cc={sel.cc} />;
  return (
    <div className="panel right glass detail">
      {sel.kind === 'airport' && <AirportPreview step={airportModel(sim.gates(sel.i).total, sel.i)} />}
      {main}
      {related.length > 0 && <><h4 className="related-head">Related</h4>{related}</>}
    </div>
  );
}

/** One item in the detail panel: the title card (icon, name, bars) is the same for main and related items. The main
 *  item carries the actions and details; a related item is a link that selects it. */
function Item({ main, to, icon, title, bars, children }: { main?: boolean; to: Selection; icon?: ReactNode; title: ReactNode; bars?: Spec[]; children?: ReactNode }) {
  const { select } = useGame();
  return (
    <section className={'item ' + (main ? 'main' : 'related')} onClick={main ? undefined : () => select(to)} title={main ? undefined : 'Select'}>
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
  return <button className="icon close" title="Close (Esc)" onClick={() => select(null, false)}>✕</button>;
}

function AirportItem({ i, main }: { i: number; main?: boolean }) {
  const { sim, act, setDialog, select } = useGame();
  const a = sim.airports[i];
  const unlocked = sim.unlocked.has(i);
  const lvl = sim.capLevel.get(i) ?? 1, gates = sim.gates(i).total, gateCost = sim.gateCost(i);
  const level = sim.overflowing().get(i), opens = sim.upcoming.find(u => u.i === i)?.day;
  const out = unlocked ? sim.outgoing(i) : [];
  const stranded = sim.stranded(i), soft = sim.queueSoft(i);
  const dests = main && unlocked ? [...sim.unlocked].filter(o => o !== i)
    .map(o => ({ o, demand: sim.appearing(i, o) })).sort((x, y) => y.demand - x.demand).slice(0, 3) : [];
  const dScale = scale([...out.map(o => cur(`c${o.route}.${i}.demand`, o.demand)), ...dests.map(x => x.demand)], FLOOR.destDemand);
  const row = (o: number, bars: ReactNode, to: Selection = { kind: 'airport', i: o }) => (
    <div key={o} className="drow" onClick={() => select(to)}>
      <span className="row-label">{sim.airports[o].iata} <span className="dim">{sim.airports[o].shortName}</span></span>{bars}
    </div>
  );
  return (
    <Item main={main} to={{ kind: 'airport', i }} icon={<AirportIcon />} title={<>{a.iata} <span className="dim">{a.shortName}</span></>}
      bars={!unlocked ? undefined : main ? [airportPaxBar(sim, i), airportGatesBar(sim, i)] : airportBars(sim, i, level)}>
      {level && <p className={'alarm ' + level}>{level === 'drain' ? 'Overflowing for too long: this costs reputation' : 'A queue is over its limit. This costs reputation if it lasts'}
        {main && '. Add planes to the full connection, or open one that lets people skip it'}.</p>}
      {stranded.n > 0 && (main ? <>
        <h4>Waiting for a connection <span className="dim">{num(stranded.n)} people, room for {num(soft)}</span></h4>
        <div className="demand">{stranded.to.slice(0, 8).map(x => row(x.dest, <b className={levelTone(stranded.level)}>{num(x.n)}</b>))}</div>
      </> : <small className="dim">{num(stranded.n)} people wait here for a connection that does not exist yet</small>)}
      {main && (unlocked ? (
        <div className="actions">
          <button className="btn primary" onClick={() => setDialog({ kind: 'connection', from: i })}>＋ New connection</button>
          {gateCost !== null && <button className="btn" title={`Gates ${gates} → ${gates + 1}: planes that can be here at the same time, at most one per connection. The others hold in front of the airport until one leaves`}
            onClick={() => act(() => sim.addGate(i))}>＋ Gate ({gates + 1}) · {money(gateCost)}</button>}
          {lvl < 3 && <button className="btn" title={`Room per queue ${soft} → ${B.queueSoft[a.large ? 'L' : 'M'][lvl]}`}
            onClick={() => act(() => sim.upgradeAirport(i))}>Longer queues (level {lvl + 1}) · {money(B.capUpgrade[lvl - 1])}</button>}
        </div>
      ) : opens !== undefined ? (
        <p>Opens on <b>{sim.dateText(opens)}</b>. Connect it now by dragging from one of your airports; the planes start flying when it opens.</p>
      ) : null)}
      {main && unlocked && (
        <>
          <h4>Connections <span className="dim">people joining / day, queue with room for {num(soft)}</span></h4>
          <div className="demand">
            {out.length ? [...out].sort((x, y) => y.demand - x.demand).map(o => {
              const d = cur(`c${o.route}.${i}.demand`, o.demand), q = o.queue, planes = sim.landed(o.route, i), holding = sim.gates(i, o.route).holding; // the live queue, so it moves together with the people on the plane
              return row(o.to, <>
                <Bar v={d} of={dScale} fmt={v => `${num(v)}/d`} k={`c${o.route}.${i}.demand`} title="People a day joining this queue (transfers included, average of the last 5 days), relative to the other connections" />
                <Bar v={q} of={soft} fmt={num} k={`c${o.route}.${i}.queue`} tone={levelTone(o.level)} title={`${num(q)} waiting, room for ${soft}${o.level === 'drain' ? '. Overflowing for too long: costs reputation' : o.level === 'over' ? '. Overflowing: costs reputation if it lasts' : ''}`} />
                <span className={'gate' + (planes.length || holding ? '' : ' none')}>
                  <PlaneIcon />
                  {planes.slice(0, 2).map(p => <Bar key={p.id} v={p.load} of={p.seats} fmt={v => `${v}/${p.seats}`} label={p.mode === 'deboard' ? 'Deboarding' : 'Boarding'} title="People on board now / seats" />)}
                  {planes.length > 2 && <span className="dim">+{planes.length - 2}</span>}
                  {holding > 0 && <b className="warn" title="Flying rounds in front of the airport until a gate is free and no other plane of this connection is there">{holding} holding</b>}
                  {!planes.length && !holding && 'No plane here'}
                </span>
              </>, { kind: 'route', id: o.route });
            }) : <span className="dim">None yet.</span>}
          </div>
          {dests.length > 0 && <>
            <h4>Demand per destination <span className="dim">top 3, new passengers / day</span></h4>
            <div className="demand">
              {dests.map(x => row(x.o, <Bar v={x.demand} of={dScale} fmt={v => `${num(v)}/d`} title="New passengers a day here who want to go there, connected or not (average of the last 5 days)" />))}
            </div>
          </>}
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
      <BuyRow key={id} id={id} />
    </Item>
  );
}

/** Placeholder for the next plane, as large as a PlaneRow: the newest type that can fly here, or another one from the dropdown. */
function BuyRow({ id }: { id: number }) {
  const { sim, act } = useGame();
  const [pick, setPick] = useState('');
  const r = sim.routes.find(x => x.id === id)!;
  const runway = Math.min(sim.airports[r.a].runway, sim.airports[r.b].runway);
  const types = sim.unlockedTypes(), offers = types.map(t => ({ t, o: sim.offer(t, r.dist, runway) })).reverse();
  const { t, o } = offers.find(x => x.t.id === pick) ?? offers.find(x => typeof x.o !== 'string') ?? offers[0];
  const why = sim.canBuyFor(t.id, id), included = typeof o === 'string' ? [] : o.upgrades;
  const upgrades = RESEARCH.filter(u => u.upgrade && sim.researched.has(u.id));
  return (
    <div className="plane new">
      <div className="row-main">
        <span className="row-label"><PlaneIcon />
          <select className="btn small" aria-label="Plane to buy" value={t.id} onChange={e => setPick(e.target.value)}>
            {offers.map(x => <option key={x.t.id} value={x.t.id} disabled={typeof x.o === 'string'}>{x.t.name}{typeof x.o === 'string' ? ` · ${x.o}` : ''}</option>)}
          </select>
        </span>
        <button className="btn small primary" disabled={!!why} title={why ?? 'Adds this plane to the connection'} onClick={() => act(() => sim.buyPlane(t.id, id))}>Buy · {money(typeof o === 'string' ? t.price : o.price)}</button>
      </div>
      <div className="card-bars">
        <Bar label="Seats" v={t.seats} of={Math.max(...types.map(x => x.seats))} fmt={num} title="Relative to your other plane types" />
        <Bar label="Speed" v={t.speed} of={Math.max(...types.map(x => x.speed))} fmt={v => `${num(v)} km/h`} title="Relative to your other plane types" />
      </div>
      {upgrades.length > 0 && (
        <div className="chips">{upgrades.map(u => included.includes(u.upgrade!)
          ? <span key={u.id} className="chip on" title="Included: needed for this distance">{u.name}</span>
          : <button key={u.id} className="chip" disabled title="Available once bought">+ {u.name} {money(sim.upgradeCost({ type: t.id }))}</button>)}</div>
      )}
    </div>
  );
}

/** One plane of the selected connection. */
function PlaneRow({ p, last, loss }: { p: Plane; last: boolean; loss: number }) {
  const { sim, act, select } = useGame();
  const upgrades = RESEARCH.filter(u => u.upgrade && sim.researched.has(u.id));
  const next = sim.replacement(p), lost = upgrades.filter(u => p.upgrades.includes(u.upgrade!) && !next?.upgrades.includes(u.upgrade!));
  return (
    <div className="plane">
      <div className="row-main">
        <span className="row-label"><PlaneIcon />{Sim.type(p.type).name} <span className="dim">#{p.id}</span></span>
        {next && <button className="btn small" disabled={sim.cash < next.price}
          title={`${sim.cash < next.price ? 'Not enough cash. ' : ''}Replaces it with a ${next.type.name} (${next.type.seats} seats, ${next.type.speed} km/h) on the spot, passengers included. Price of the new plane minus the sale of this one${lost.length ? `. Not carried over: ${lost.map(u => u.name).join(', ')}` : ''}`}
          onClick={() => act(() => sim.replacePlane(p.id))}>Upgrade · {money(next.price)}</button>}
        <button className="btn small danger" title={last ? `Last plane: selling it closes the connection${loss < 0 ? ` (${airportsDelta(loss)} connected airports)` : ''}` : '50% of its price'}
          onClick={() => { act(() => sim.sellPlane(p.id)); if (last) select(null, false); }}>Sell · +{money(sim.sellValue(p))}</button>
      </div>
      <div className="card-bars">{planeBars(sim, p).map(b => <SpecBar key={b.id} s={b} />)}</div>
      {upgrades.length > 0 && (
        <div className="chips">{upgrades.map(u => p.upgrades.includes(u.upgrade!)
          ? <span key={u.id} className="chip on">{u.name}</span>
          : <button key={u.id} className="chip" onClick={() => act(() => sim.applyUpgrade(p.id, u.upgrade as UpgradeId))}>+ {u.name} {money(sim.upgradeCost(p))}</button>)}</div>
      )}
    </div>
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
        {st === 'available' && list.length > 0 && <button className="btn primary" onClick={() => act(() => sim.unlockCountry(cc))}>Unlock country · {price(sim.countryPrice(cc))}</button>}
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
