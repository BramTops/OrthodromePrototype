import type { ReactNode } from 'react';
import { B, RESEARCH, type UpgradeId } from '../sim/balance';
import { Sim } from '../sim/sim';
import type { Plane } from '../sim/state';
import { money, num } from '../sim/types';
import { airportBars, airportPaxBar, Bar, FLOOR, levelTone, planeBars, routeBars, scale, SpecBar, type Spec } from './Bar';
import type { Selection } from '../globe/Globe';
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
  const lvl = sim.capLevel.get(i) ?? 1;
  const level = sim.overflowing().get(i), opens = sim.upcoming.find(u => u.i === i)?.day;
  const out = unlocked ? sim.outgoing(i) : [];
  const stranded = sim.stranded(i), soft = sim.queueSoft(i);
  const dests = main && unlocked ? [...sim.unlocked].filter(o => o !== i)
    .map(o => ({ o, demand: sim.appearing(i, o) })).sort((x, y) => y.demand - x.demand).slice(0, 3) : [];
  const dScale = scale([...out.map(o => cur(`c${o.route}.${i}.demand`, o.demand)), ...dests.map(x => x.demand)], FLOOR.destDemand);
  const row = (o: number, bars: ReactNode, to: Selection = { kind: 'airport', i: o }) => (
    <div key={o} className="drow" onClick={() => select(to)}>
      <span className="row-label">{sim.airports[o].iata} <span className="dim">{sim.airports[o].city}</span></span>{bars}
    </div>
  );
  return (
    <Item main={main} to={{ kind: 'airport', i }} icon={<AirportIcon />} title={<>{a.iata} <span className="dim">{a.city}</span></>}
      bars={!unlocked ? undefined : main ? [airportPaxBar(sim, i)] : airportBars(sim, i, level)}>
      {level && <p className={'alarm ' + level}>{level === 'drain' ? 'Overflowing for too long: this costs reputation' : 'A queue is over its limit. This costs reputation if it lasts'}
        {main && '. Add planes to the full connection, or open one that lets people skip it'}.</p>}
      {stranded.n > 0 && (main ? <>
        <h4>Waiting for a connection <span className="dim">{num(stranded.n)} people, room for {num(soft)}</span></h4>
        <div className="demand">{stranded.to.slice(0, 8).map(x => row(x.dest, <b className={levelTone(stranded.level)}>{num(x.n)}</b>))}</div>
      </> : <small className="dim">{num(stranded.n)} people wait here for a connection that does not exist yet</small>)}
      {main && (unlocked ? (
        <div className="actions">
          <button className="btn primary" onClick={() => setDialog({ kind: 'connection', from: i })}>＋ New connection</button>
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
              const d = cur(`c${o.route}.${i}.demand`, o.demand), q = o.queue, planes = sim.landed(o.route, i); // the live queue, so it moves together with the people on the plane
              return row(o.to, <>
                <Bar v={d} of={dScale} fmt={v => `${num(v)}/d`} k={`c${o.route}.${i}.demand`} title="People a day joining this queue (transfers included, average of the last 5 days), relative to the other connections" />
                <Bar v={q} of={soft} fmt={num} k={`c${o.route}.${i}.queue`} tone={levelTone(o.level)} title={`${num(q)} waiting, room for ${soft}${o.level === 'drain' ? '. Overflowing for too long: costs reputation' : o.level === 'over' ? '. Overflowing: costs reputation if it lasts' : ''}`} />
                <span className={'gate' + (planes.length ? '' : ' none')}>
                  <PlaneIcon />
                  {planes.slice(0, 2).map(p => <Bar key={p.id} v={p.load} of={p.seats} fmt={v => `${v}/${p.seats}`} label={p.mode === 'deboard' ? 'Deboarding' : 'Boarding'} title="People on board now / seats" />)}
                  {planes.length > 2 && <span className="dim">+{planes.length - 2}</span>}
                  {!planes.length && 'No plane here'}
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
  const { sim, act, select } = useGame();
  const r = sim.routes.find(x => x.id === id);
  const types = sim.unlockedTypes().map(t => ({ t, why: sim.canBuyFor(t.id, id) }));
  if (!r) return null;
  const A = sim.airports[r.a], Bp = sim.airports[r.b];
  const planes = sim.planes.filter(p => p.route === id);
  const waits = [r.a, r.b].filter(i => !sim.unlocked.has(i)), loss = sim.previewClose(id);
  return (
    <Item main to={{ kind: 'route', id }} icon={<RouteIcon />} title={<>{A.iata} <span className="dim">–</span> {Bp.iata}</>} bars={routeBars(sim, id)}>
      {waits.length > 0 && <p className="dim">Starts operating when {waits.map(i => sim.airports[i].iata).join(' and ')} opens. Until then it costs nothing.</p>}
      <h4>Planes <span className="dim">{planes.length}</span></h4>
      {planes.map(p => <PlaneRow key={p.id} p={p} last={planes.length === 1} loss={loss} />)}
      <div className="actions">
        {types.map(({ t, why }) => {
          const o = sim.offer(t, r.dist, Math.min(A.runway, Bp.runway)), extra = typeof o !== 'string' && o.upgrades.length ? ' with extra tanks' : '';
          return <button key={t.id} className="btn" disabled={!!why} title={why ?? `${t.seats} seats, ${t.speed} km/h`} onClick={() => act(() => sim.buyPlane(t.id, id))}>
            Buy {t.name}{extra} · {money(typeof o === 'string' ? t.price : o.price)}</button>;
        })}
        <button className="btn danger" title="Sells its planes at 50% of their price" onClick={() => { act(() => sim.closeRoute(id)); select(null, false); }}>Close connection · +{money(planes.reduce((s, p) => s + sim.sellValue(p), 0))}{loss < 0 && <span className="bad"> · {airportsDelta(loss)} connected airports</span>}</button>
      </div>
    </Item>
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
        <button className="btn small danger" title={last ? `Last plane: selling it closes the connection${loss < 0 ? ` (${airportsDelta(loss)} connected airports)` : ''}` : '50% of its price'}
          onClick={() => { act(() => sim.sellPlane(p.id)); if (last) select(null, false); }}>Sell{last ? ' and close' : ''} · +{money(sim.sellValue(p))}</button>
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
              <span>{a.iata} <span className="dim">{a.city}</span></span>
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
